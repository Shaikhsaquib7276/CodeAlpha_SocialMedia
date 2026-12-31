package com.connectloop.nativeapp

import android.content.Context
import android.media.AudioManager
import org.webrtc.*
import org.json.JSONArray
import org.json.JSONObject
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

internal class NativePeer(private val context: Context, private val video: Boolean, servers: JSONArray) {
    init { PeerConnectionFactory.initialize(PeerConnectionFactory.InitializationOptions.builder(context.applicationContext).createInitializationOptions()) }
    private val egl = EglBase.create()
    val remoteView = SurfaceViewRenderer(context)
    val localView = SurfaceViewRenderer(context)
    private val audioManager = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    private val oldMode = audioManager.mode
    private val oldSpeaker = audioManager.isSpeakerphoneOn
    private val queue = java.util.concurrent.ConcurrentLinkedQueue<IceCandidate>()
    private val remoteIds = mutableSetOf<String>()
    private var remoteTrack: VideoTrack? = null
    private var capturer: CameraVideoCapturer? = null
    private var helper: SurfaceTextureHelper? = null
    private var videoSource: VideoSource? = null
    private var videoTrack: VideoTrack? = null
    private var audioSource: AudioSource? = null
    private var audioTrack: AudioTrack? = null
    private var factory: PeerConnectionFactory? = null
    private var pc: PeerConnection? = null
    @Volatile var remoteFrame = false
        private set
    @Volatile var connection = "Connecting"
        private set
    @Volatile private var closed = false
    init {
        try {
            remoteView.init(egl.eglBaseContext, object : RendererCommon.RendererEvents {
                override fun onFirstFrameRendered() { remoteFrame = true }
                override fun onFrameResolutionChanged(width: Int, height: Int, rotation: Int) {}
            })
            remoteView.setMirror(false)
            remoteView.setScalingType(RendererCommon.ScalingType.SCALE_ASPECT_FIT)
            if(video){localView.init(egl.eglBaseContext,null);localView.setMirror(true);localView.setZOrderMediaOverlay(true)}
            audioManager.mode = AudioManager.MODE_IN_COMMUNICATION
            audioManager.isSpeakerphoneOn = video
            val f = PeerConnectionFactory.builder()
                .setVideoEncoderFactory(DefaultVideoEncoderFactory(egl.eglBaseContext, true, true))
                .setVideoDecoderFactory(DefaultVideoDecoderFactory(egl.eglBaseContext)).createPeerConnectionFactory()
            factory = f
            val ice = mutableListOf<PeerConnection.IceServer>()
            for (i in 0 until servers.length()) {
                val s = servers.optJSONObject(i) ?: continue
                val urls = s.optJSONArray("urls")?.let { list -> (0 until list.length()).map { list.getString(it) } } ?: listOf(s.optString("urls"))
                if (urls.any { it.isBlank() }) continue
                ice += PeerConnection.IceServer.builder(urls).setUsername(s.optString("username")).setPassword(s.optString("credential")).createIceServer()
            }
            val config = PeerConnection.RTCConfiguration(ice).apply { sdpSemantics = PeerConnection.SdpSemantics.UNIFIED_PLAN; continualGatheringPolicy = PeerConnection.ContinualGatheringPolicy.GATHER_CONTINUALLY }
            val peer = f.createPeerConnection(config, object : PeerConnection.Observer {
                override fun onSignalingChange(state: PeerConnection.SignalingState) {}
                override fun onIceConnectionChange(state: PeerConnection.IceConnectionState) { connection = state.name }
                override fun onIceConnectionReceivingChange(receiving: Boolean) {}
                override fun onIceGatheringChange(state: PeerConnection.IceGatheringState) {}
                override fun onIceCandidate(candidate: IceCandidate) { if (!closed) queue.add(candidate) }
                override fun onIceCandidatesRemoved(candidates: Array<out IceCandidate>) {}
                override fun onAddStream(stream: MediaStream) { stream.videoTracks.firstOrNull()?.let { attach(it) } }
                override fun onRemoveStream(stream: MediaStream) {}
                override fun onDataChannel(channel: DataChannel) {}
                override fun onRenegotiationNeeded() {}
                override fun onAddTrack(receiver: RtpReceiver, streams: Array<out MediaStream>) { attach(receiver.track()) }
                override fun onTrack(transceiver: RtpTransceiver) { attach(transceiver.receiver.track()) }
            }) ?: error("Unable to create peer connection.")
            pc = peer
            audioSource = f.createAudioSource(MediaConstraints())
            audioTrack = f.createAudioTrack("loop_audio", audioSource).also { peer.addTrack(it, listOf("loop")) }
            if (video) {
                val enumerator = Camera2Enumerator(context)
                val camera = enumerator.deviceNames.firstOrNull { enumerator.isFrontFacing(it) } ?: enumerator.deviceNames.firstOrNull() ?: error("Camera unavailable.")
                val capture = enumerator.createCapturer(camera, null) ?: error("Camera unavailable.")
                capturer = capture
                helper = SurfaceTextureHelper.create("LoopCamera", egl.eglBaseContext)
                val source = f.createVideoSource(false)
                videoSource = source
                capture.initialize(helper, context.applicationContext, source.capturerObserver)
                capture.startCapture(640, 480, 24)
                videoTrack = f.createVideoTrack("loop_video", source).also { it.addSink(localView); peer.addTrack(it, listOf("loop")) }
            }
        } catch (e: Throwable) {
            close()
            throw e
        }
    }
    @Synchronized private fun attach(track: MediaStreamTrack?) {
        if (closed || track !is VideoTrack || track == remoteTrack) return
        remoteTrack?.removeSink(remoteView)
        remoteTrack = track
        track.setEnabled(true)
        track.addSink(remoteView)
    }
    fun ensureRemoteVideo() {
        if (!video || closed || remoteTrack != null) return
        pc?.receivers?.firstOrNull { it.track() is VideoTrack }?.track()?.let { attach(it) }
    }
    fun switchCamera(){capturer?.switchCamera(null)}
    fun mute(muted: Boolean) { audioTrack?.setEnabled(!muted) }
    fun cameraOff(off: Boolean) { videoTrack?.setEnabled(!off); if (off) capturer?.stopCapture() else capturer?.startCapture(640,480,24) }
    fun speaker(enabled: Boolean) { audioManager.isSpeakerphoneOn = enabled }
    suspend fun description(offer: Boolean): SessionDescription = suspendCancellableCoroutine { continuation ->
        val observer = object : SdpObserver {
            override fun onCreateSuccess(sdp: SessionDescription) { if (continuation.isActive) continuation.resume(sdp) }
            override fun onCreateFailure(error: String) { if (continuation.isActive) continuation.resumeWithException(IllegalStateException("Unable to negotiate media.")) }
            override fun onSetSuccess() {}
            override fun onSetFailure(error: String) {}
        }
        val peer = requireNotNull(pc)
        val constraints = MediaConstraints().apply {
            mandatory.add(MediaConstraints.KeyValuePair("OfferToReceiveAudio", "true"))
            if (video) mandatory.add(MediaConstraints.KeyValuePair("OfferToReceiveVideo", "true"))
        }
        if (offer) peer.createOffer(observer, constraints) else peer.createAnswer(observer, constraints)
    }
    suspend fun setDescription(sdp: SessionDescription, local: Boolean): Unit = suspendCancellableCoroutine { continuation ->
        val observer = object : SdpObserver {
            override fun onSetSuccess() { if (continuation.isActive) continuation.resume(Unit) }
            override fun onSetFailure(error: String) { if (continuation.isActive) continuation.resumeWithException(IllegalStateException("Media negotiation failed.")) }
            override fun onCreateSuccess(sdp: SessionDescription) {}
            override fun onCreateFailure(error: String) {}
        }
        val peer = requireNotNull(pc)
        if (local) peer.setLocalDescription(observer, sdp) else peer.setRemoteDescription(observer, sdp)
    }
    fun candidateBatch(): List<IceCandidate> = (0 until 12).mapNotNull { queue.poll() }
    fun restoreCandidates(batch: List<IceCandidate>) { batch.forEach { queue.add(it) } }
    fun remoteCandidates(items: JSONArray) {
        for (i in 0 until items.length()) {
            val c = items.optJSONObject(i) ?: continue
            val value = c.optString("candidate")
            val mid = c.optString("sdpMid").takeUnless { it == "null" || it.isEmpty() }
            val index = c.optInt("sdpMLineIndex", 0)
            val key = "$mid:$index:$value"
            if (value.startsWith("candidate:") && key !in remoteIds && pc?.addIceCandidate(IceCandidate(mid, index, value)) == true) remoteIds.add(key)
        }
    }
    fun close() {
        synchronized(this){if(closed)return;closed=true}
        runCatching { capturer?.stopCapture() }; runCatching { capturer?.dispose() }
        runCatching { remoteTrack?.removeSink(remoteView) }; remoteTrack = null
        runCatching { videoTrack?.removeSink(localView) }
        runCatching { pc?.close() }; runCatching { pc?.dispose() }
        runCatching { videoTrack?.dispose() }; runCatching { audioTrack?.dispose() }
        runCatching { videoSource?.dispose() }; runCatching { audioSource?.dispose() }
        runCatching { helper?.dispose() }; runCatching { remoteView.release() }; if(video)runCatching { localView.release() }
        runCatching { factory?.dispose() }; runCatching { egl.release() }
        runCatching { audioManager.mode = oldMode; audioManager.isSpeakerphoneOn = oldSpeaker }
    }
}
