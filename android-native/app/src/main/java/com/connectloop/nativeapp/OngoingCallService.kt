package com.connectloop.nativeapp

import android.app.*
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.AudioManager
import android.media.ToneGenerator
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import org.json.JSONArray
import org.json.JSONObject
import org.webrtc.SessionDescription
import java.util.UUID

internal data class CallStart(val api: Api, val owner: String, val kind: String, val conversationId: String?, val incomingId: String?, val name: String)
internal data class CallSnapshot(
    val owner: String = "", val starting: Boolean = false, val call: JSONObject? = null,
    val name: String = "", val peer: NativePeer? = null, val connection: String = "",
    val remoteFrame: Boolean = false, val error: String = "", val muted: Boolean = false,
    val cameraOff: Boolean = false, val speaker: Boolean = false
)

/** Process-local UI bridge. The Service, not a screen or its coroutine, owns the media and lease. */
internal object CallRuntime {
    private val mutable = MutableStateFlow(CallSnapshot())
    val state = mutable.asStateFlow()
    internal var pending: CallStart? = null
    internal var service: OngoingCallService? = null
    internal fun update(next: CallSnapshot) { mutable.value = next }
    fun start(context: Context, request: CallStart) {
        if (mutable.value.starting || mutable.value.call != null || service != null) return
        pending = request
        update(CallSnapshot(owner=request.owner, starting=true, name=request.name, speaker=request.kind=="video"))
        try {
            val intent=Intent(context,OngoingCallService::class.java).setAction("start")
            if(Build.VERSION.SDK_INT>=26) context.startForegroundService(intent) else context.startService(intent)
        } catch(e:Exception) {
            pending=null;update(CallSnapshot(owner=request.owner,error="Unable to start call. Keep ConnectLoop open and allow microphone/camera."))
        }
    }
    fun hangUp() { service?.hangUp() ?: run { pending=null; update(CallSnapshot()) } }
    suspend fun endForLogout() { service?.endForLogout() ?: run { pending=null; update(CallSnapshot()) } }
    fun clearError() { update(mutable.value.copy(error="")) }
    fun toggleMute() { service?.toggleMute() }
    fun toggleSpeaker() { service?.toggleSpeaker() }
    fun toggleCamera() { service?.toggleCamera() }
    fun switchCamera() { service?.switchCamera() }
}

class OngoingCallService : Service() {
    private val scope=CoroutineScope(SupervisorJob()+Dispatchers.Main.immediate)
    private var request: CallStart?=null
    private var task: Job?=null
    private var ringTask: Job?=null
    private var tone: ToneGenerator?=null
    private var wake: PowerManager.WakeLock?=null
    private var media: NativePeer?=null
    private var callId: String?=null
    private val clientId=UUID.randomUUID().toString()
    private var ending=false
    private var foregroundStarted=false
    private var lastNotification=""
    private var lastMessage=""
    private val channel="connectloop_ongoing_call"
    private val notificationId=47021
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if(intent?.action=="hangup"){hangUp();return START_NOT_STICKY}
        if(task!=null)return START_NOT_STICKY
        val req=CallRuntime.pending
        CallRuntime.pending=null
        if(req==null){stopSelf();return START_NOT_STICKY}
        request=req;CallRuntime.service=this
        try {
            val manager=getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            if(Build.VERSION.SDK_INT>=26)manager.createNotificationChannel(NotificationChannel(channel,"Ongoing calls",NotificationManager.IMPORTANCE_LOW).apply{setShowBadge(false);setSound(null,null)})
            val notification=notification("Connecting")
            if(Build.VERSION.SDK_INT>=30){
                val types=ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE or if(req.kind=="video")ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA else 0
                startForeground(notificationId,notification,types)
            }else startForeground(notificationId,notification)
            foregroundStarted=true
            wake=(getSystemService(Context.POWER_SERVICE) as PowerManager).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK,"ConnectLoop:ActiveCall").apply{setReferenceCounted(false);acquire(120000L)}
        }catch(e:Exception){
            CallRuntime.update(CallSnapshot(owner=req.owner,error="Call permissions or foreground service unavailable."));stopSelf();return START_NOT_STICKY
        }
        task=scope.launch { negotiate(req) }
        return START_NOT_STICKY
    }
    private fun notification(status:String):Notification {
        val open=PendingIntent.getActivity(this,47021,Intent(this,MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP),PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val end=PendingIntent.getService(this,47022,Intent(this,OngoingCallService::class.java).setAction("hangup"),PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val builder=if(Build.VERSION.SDK_INT>=26)Notification.Builder(this,channel)else Notification.Builder(this)
        return builder.setSmallIcon(android.R.drawable.sym_call_incoming).setContentTitle("ConnectLoop call")
            .setContentText(status+" · Tap to return").setVisibility(Notification.VISIBILITY_PRIVATE)
            .setCategory(Notification.CATEGORY_CALL).setOngoing(true).setOnlyAlertOnce(true).setContentIntent(open)
            .addAction(Notification.Action.Builder(android.R.drawable.ic_menu_close_clear_cancel,"End call",end).build()).build()
    }
    private fun refreshNotification(status:String){
        if(status==lastNotification || !foregroundStarted)return
        lastNotification=status
        runCatching{(getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager).notify(notificationId,notification(status))}
    }
    private fun ringing(enabled:Boolean){
        if(!enabled){ringTask?.cancel();ringTask=null;tone?.stopTone();tone?.release();tone=null;return}
        if(ringTask!=null)return
        ringTask=scope.launch{
            try{
                tone=ToneGenerator(AudioManager.STREAM_VOICE_CALL,65)
                while(isActive){tone?.startTone(ToneGenerator.TONE_SUP_RINGTONE,1800);delay(3600)}
            }catch(e:CancellationException){throw e}catch(_:Exception){}finally{tone?.stopTone();tone?.release();tone=null}
        }
    }
    private suspend fun negotiate(req:CallStart){
        var epoch=-1
        var localSdp:SessionDescription?=null
        var sent=false
        var remote=false
        var failures=0
        var lastSuccess=android.os.SystemClock.elapsedRealtime()
        var disconnectedAt=0L
        var resumeCount=0
        var wakeRefreshed=0L
        var outgoing=req.incomingId==null
        try {
            val first=if(req.incomingId!=null)req.api.request("/calls/"+req.incomingId+"/accept","PUT",json("clientId" to clientId))
                else req.api.request("/calls","POST",json("conversationId" to requireNotNull(req.conversationId),"kind" to req.kind,"clientId" to clientId))
            val id=first.getString("id");callId=id
            outgoing=first.optString("direction")=="outgoing"
            CallRuntime.update(CallRuntime.state.value.copy(starting=false,call=first,connection="Connecting"))
            ringing(outgoing && first.optString("status")=="ringing")
            while(currentCoroutineContext().isActive&&!ending){
                try{
                    val state=req.api.request("/calls/$id/state","PUT",json("clientId" to clientId))
                    val status=state.optString("status")
                    if(status !in listOf("ringing","accepted")){lastMessage="Call "+status+".";break}
                    lastSuccess=android.os.SystemClock.elapsedRealtime()
                    if(lastSuccess-wakeRefreshed>=60000){wake?.acquire(120000L);wakeRefreshed=lastSuccess}
                    var connection=if(status=="ringing")"Ringing…" else "Connecting…"
                    if(status=="accepted"){
                        val nextEpoch=state.optInt("epoch")
                        if(media==null||epoch!=nextEpoch){
                            val old=media;media=null
                            CallRuntime.update(CallRuntime.state.value.copy(peer=null,remoteFrame=false));old?.close()
                            media=NativePeer(applicationContext,req.kind=="video",state.optJSONArray("iceServers")?:JSONArray())
                            val ui=CallRuntime.state.value
                            media?.mute(ui.muted);media?.speaker(ui.speaker)
                            if(req.kind=="video"&&ui.cameraOff)media?.cameraOff(true)
                            epoch=nextEpoch;localSdp=null;sent=false;remote=false;disconnectedAt=0L
                        }
                        val p=requireNotNull(media)
                        val sdp=state.optString(if(outgoing)"answer" else "offer").takeUnless{it=="null"}.orEmpty()
                        // Offerer must have its own offer installed before applying the remote answer.
                        if(!remote&&sdp.isNotBlank()&&(!outgoing||localSdp!=null)){
                            withTimeout(8000){p.setDescription(SessionDescription(if(outgoing)SessionDescription.Type.ANSWER else SessionDescription.Type.OFFER,sdp),false)}
                            remote=true
                        }
                        if(!sent&&(outgoing||remote)){
                            if(localSdp==null){
                                val made=withTimeout(8000){p.description(outgoing)}
                                withTimeout(8000){p.setDescription(made,true)}
                                localSdp=made
                            }
                            // Retry the identical SDP on network failure; the server accepts idempotent signals.
                            req.api.request("/calls/$id/signal","PUT",json("clientId" to clientId,"epoch" to epoch,"type" to if(outgoing)"offer" else "answer","sdp" to requireNotNull(localSdp).description))
                            sent=true
                        }
                        if(remote){p.remoteCandidates(state.optJSONArray("candidates")?:JSONArray());p.ensureRemoteVideo()}
                        if(sent){
                            val batch=p.candidateBatch()
                            if(batch.isNotEmpty())try{
                                val items=JSONArray()
                                batch.forEach{candidate->items.put(json("candidate" to candidate.sdp,"sdpMid" to (candidate.sdpMid?:JSONObject.NULL),"sdpMLineIndex" to candidate.sdpMLineIndex))}
                                req.api.request("/calls/$id/candidates","PUT",json("clientId" to clientId,"epoch" to epoch,"candidates" to items))
                            }catch(e:Exception){p.restoreCandidates(batch);throw e}
                        }
                        val connected=p.connection in listOf("CONNECTED","COMPLETED")
                        connection=if(connected)"Connected" else if(p.connection in listOf("DISCONNECTED","FAILED"))"Reconnecting…" else "Connecting…"
                        if(connected){disconnectedAt=0L;ringing(false)}
                        else{
                            if(disconnectedAt==0L)disconnectedAt=android.os.SystemClock.elapsedRealtime()
                            if(outgoing&&resumeCount<2&&android.os.SystemClock.elapsedRealtime()-disconnectedAt>18000){
                                req.api.request("/calls/$id/resume","PUT",json("clientId" to clientId,"epoch" to epoch));resumeCount++;disconnectedAt=android.os.SystemClock.elapsedRealtime()
                            }
                        }
                    }
                    val ui=CallRuntime.state.value
                    CallRuntime.update(ui.copy(call=state,peer=media,connection=connection,remoteFrame=media?.remoteFrame==true))
                    refreshNotification(connection)
                    failures=0
                }catch(e:TimeoutCancellationException){failures++}
                 catch(e:CancellationException){throw e}
                 catch(e:Exception){
                    failures++
                    if(e is ApiException&&e.status in listOf(401,403,404)){lastMessage="Call unavailable or signed out.";break}
                }
                if(failures>=4||android.os.SystemClock.elapsedRealtime()-lastSuccess>40000){lastMessage="Call connection lost.";break}
                delay(1200)
            }
        }catch(e:CancellationException){throw e}
         catch(e:Exception){lastMessage=e.message?:"Unable to connect call."}
         catch(e:LinkageError){lastMessage="Media engine unavailable on this device."}
        finally{
            ringing(false)
            CallRuntime.update(CallRuntime.state.value.copy(peer=null))
            media?.close();media=null
            if(!ending){withContext(NonCancellable){callId?.let{id->try{req.api.request("/calls/$id/end","PUT",json("clientId" to clientId))}catch(_:Exception){}}}}
            finish()
        }
    }
    internal fun toggleMute(){val s=CallRuntime.state.value;val next=!s.muted;media?.mute(next);CallRuntime.update(s.copy(muted=next))}
    internal fun toggleSpeaker(){val s=CallRuntime.state.value;val next=!s.speaker;media?.speaker(next);CallRuntime.update(s.copy(speaker=next))}
    internal fun toggleCamera(){val s=CallRuntime.state.value;if(media==null)return;val next=!s.cameraOff;try{media?.cameraOff(next);CallRuntime.update(s.copy(cameraOff=next))}catch(_:Exception){CallRuntime.update(s.copy(error="Camera unavailable."))}}
    internal fun switchCamera(){runCatching{media?.switchCamera()}}
    internal fun hangUp(){if(ending)return;scope.launch{endForLogout()}}
    internal suspend fun endForLogout(){
        if(ending)return
        ending=true;ringing(false)
        val id=callId;val req=request
        try{
            // Stop media promptly; the server lease is the fallback if the network is unavailable.
            CallRuntime.update(CallRuntime.state.value.copy(peer=null))
            media?.close();media=null
            if(id!=null&&req!=null)try{req.api.request("/calls/$id/end","PUT",json("clientId" to clientId))}catch(e:CancellationException){throw e}catch(_:Exception){}
        }finally{task?.cancel();finish()}
    }
    private fun finish(){
        ringing(false);runCatching{if(wake?.isHeld==true)wake?.release()}
        if(CallRuntime.service===this){CallRuntime.service=null;CallRuntime.update(CallSnapshot(owner=request?.owner.orEmpty(),error=lastMessage))}
        if(foregroundStarted){stopForeground(STOP_FOREGROUND_REMOVE);foregroundStarted=false}
        stopSelf()
    }
    override fun onDestroy(){
        scope.cancel();ringing(false);media?.close();media=null
        runCatching{if(wake?.isHeld==true)wake?.release()}
        if(CallRuntime.service===this){CallRuntime.service=null;CallRuntime.update(CallSnapshot(owner=request?.owner.orEmpty(),error="Call ended."))}
        super.onDestroy()
    }
}
