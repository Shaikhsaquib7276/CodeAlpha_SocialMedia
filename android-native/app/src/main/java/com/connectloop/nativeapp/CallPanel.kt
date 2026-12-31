package com.connectloop.nativeapp

import android.Manifest
import android.content.pm.PackageManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.background
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject
import org.json.JSONArray
import org.webrtc.SessionDescription
import java.util.UUID

private data class CallIntent(val kind: String, val conversationId: String?, val incomingId: String?)
@Composable
fun CallPanel(api: Api, threadId: String?, foreground: Boolean, enabled: Boolean, contactName: String = "") {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val clientId = remember { UUID.randomUUID().toString() }
    var callerName by remember { mutableStateOf("") }
    var incoming by remember { mutableStateOf<JSONObject?>(null) }
    var active by remember { mutableStateOf<JSONObject?>(null) }
    var pending by remember { mutableStateOf<CallIntent?>(null) }
    var busy by remember { mutableStateOf(false) }
    var message by remember { mutableStateOf("") }
    var peer by remember { mutableStateOf<NativePeer?>(null) }
    var muted by remember { mutableStateOf(false) }
    var cameraOff by remember { mutableStateOf(false) }
    var speaker by remember { mutableStateOf(false) }
    fun action(block: suspend () -> Unit) {
        if (busy) return
        busy = true; message = ""
        scope.launch {
            try { block() } catch (e: CancellationException) { throw e } catch (e: Exception) { message = e.message ?: "Call request failed." }
            finally { busy = false }
        }
    }
    fun begin(request: CallIntent) {
        action {
            callerName = if(request.incomingId != null) incoming?.optJSONObject("caller")?.optString("displayName").orEmpty() else contactName
            active = if (request.incomingId != null)
                api.request("/calls/" + request.incomingId + "/accept", "PUT", json("clientId" to clientId))
            else api.request("/calls", "POST", json("conversationId" to requireNotNull(request.conversationId), "kind" to request.kind, "clientId" to clientId))
            incoming = null; muted = false; cameraOff = false; speaker = request.kind == "video"
        }
    }
    val permissions = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { granted ->
        val request = pending; pending = null
        if (request != null && granted.values.all { it }) begin(request) else message = "Microphone and camera permissions are required for this call."
    }
    fun ask(request: CallIntent) {
        val required = if (request.kind == "video") arrayOf(Manifest.permission.RECORD_AUDIO, Manifest.permission.CAMERA) else arrayOf(Manifest.permission.RECORD_AUDIO)
        if (required.all { context.checkSelfPermission(it) == PackageManager.PERMISSION_GRANTED }) begin(request)
        else { pending = request; permissions.launch(required) }
    }
    LaunchedEffect(foreground, active?.optString("id"), enabled) {
        if (!foreground || !enabled) return@LaunchedEffect
        if (active != null) return@LaunchedEffect
        while (true) {
            try { incoming = api.request("/calls/incoming").items().firstOrNull() } catch (e: CancellationException) { throw e } catch (_: Exception) {}
            delay(4000)
        }
    }
    val id = active?.optString("id")
    LaunchedEffect(id, foreground) {
        if (id == null) return@LaunchedEffect
        if (!foreground) {
            active = null; peer = null; message = "Call ended when app left the foreground."
            try { api.request("/calls/$id/end", "PUT", json("clientId" to clientId)) } catch (e: CancellationException) { throw e } catch (_: Exception) {}
            return@LaunchedEffect
        }
        var media: NativePeer? = null
        var epoch = -1
        var sent = false
        var remote = false
        var failures = 0
        val outgoing = active?.optString("direction") == "outgoing"
        val isVideo = active?.optString("kind") == "video"
        try {
            while (true) {
                try {
                    val state = api.request("/calls/$id/state", "PUT", json("clientId" to clientId))
                    val status = state.optString("status")
                    if (status !in listOf("ringing", "accepted")) { message = "Call $status."; active = null; break }
                    active = state
                    if (status == "accepted") {
                        val nextEpoch = state.optInt("epoch")
                        if (media == null || epoch != nextEpoch) {
                            media?.close()
                            peer = null
                            media = NativePeer(context, isVideo, state.optJSONArray("iceServers") ?: JSONArray())
                            peer = media; epoch = nextEpoch; sent = false; remote = false
                        }
                        val p = requireNotNull(media)
                        val remoteSdp = state.optString(if (outgoing) "answer" else "offer").takeUnless { it == "null" }.orEmpty()
                        if (!remote && remoteSdp.isNotBlank()) {
                            p.setDescription(SessionDescription(if (outgoing) SessionDescription.Type.ANSWER else SessionDescription.Type.OFFER, remoteSdp), false)
                            remote = true
                        }
                        if (!sent && (outgoing || remote)) {
                            val sdp = p.description(outgoing)
                            p.setDescription(sdp, true)
                            api.request("/calls/$id/signal", "PUT", json("clientId" to clientId, "epoch" to epoch, "type" to if (outgoing) "offer" else "answer", "sdp" to sdp.description))
                            sent = true
                        }
                        if (remote) p.remoteCandidates(state.optJSONArray("candidates") ?: JSONArray())
                        val batch = p.candidateBatch()
                        if (batch.isNotEmpty()) {
                            try {
                                val items = JSONArray()
                                batch.forEach { c -> items.put(json("candidate" to c.sdp, "sdpMid" to (c.sdpMid ?: ""), "sdpMLineIndex" to c.sdpMLineIndex)) }
                                api.request("/calls/$id/candidates", "PUT", json("clientId" to clientId, "epoch" to epoch, "candidates" to items))
                            } catch (e: Exception) { p.restoreCandidates(batch); throw e }
                        }
                    }
                    failures = 0
                } catch (e: CancellationException) { throw e } catch (e: Exception) {
                    failures++
                    if (failures >= 3 || e is ApiException && e.status in listOf(401,403,404)) {
                        message = "Call failed. Retry from the chat."
                        try { api.request("/calls/$id/end", "PUT", json("clientId" to clientId)) } catch (cancel: CancellationException) { throw cancel } catch (_: Exception) {}
                        active = null; break
                    }
                }
                delay(1500)
            }
        } finally { peer = null; media?.close() }
    }
    if (threadId != null && active == null && incoming == null) Row(horizontalArrangement = Arrangement.End) {
        IconButton(modifier=Modifier.size(40.dp),enabled = enabled && !busy && foreground,onClick = { ask(CallIntent("audio", threadId, null)) }) { Icon(Icons.Default.Call,"Audio call",tint=MaterialTheme.colorScheme.primary) }
        IconButton(modifier=Modifier.size(40.dp),enabled = enabled && !busy && foreground,onClick = { ask(CallIntent("video", threadId, null)) }) { Icon(Icons.Default.Videocam,"Video call",tint=MaterialTheme.colorScheme.primary) }
    }
    if(message.isNotBlank()) AlertDialog(onDismissRequest={message=""},title={Text("Call status")},text={Text(message)},confirmButton={TextButton(onClick={message=""}){Text("OK")}})
    if (incoming != null && active == null && foreground) {
        val invite = incoming!!
        Dialog(onDismissRequest = {},properties=DialogProperties(usePlatformDefaultWidth=false,dismissOnBackPress=false,dismissOnClickOutside=false)) {
            CallCanvas {
                Text("Incoming " + invite.optString("kind") + " call",color=Color(0xFF9EE6D0),style=MaterialTheme.typography.titleMedium)
                Spacer(Modifier.weight(1f))
                LoopBrand(96)
                Text(invite.optJSONObject("caller")?.optString("displayName") ?: "ConnectLoop contact",color=Color.White,style=MaterialTheme.typography.headlineMedium,fontWeight=FontWeight.Bold)
                Spacer(Modifier.weight(1f))
                Row(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.SpaceEvenly) {
                    CallControl("Decline",Icons.Default.CallEnd,Color(0xFFDD4962),!busy) { action { api.request("/calls/" + invite.getString("id") + "/decline","PUT"); incoming=null } }
                    CallControl("Accept",if(invite.optString("kind")=="video") Icons.Default.Videocam else Icons.Default.Call,Color(0xFF138C72),!busy) { ask(CallIntent(invite.optString("kind"),null,invite.getString("id"))) }
                }
            }
        }
    }
    if (active != null && foreground) {
        val call = active!!
        val p = peer
        Dialog(onDismissRequest={},properties=DialogProperties(usePlatformDefaultWidth=false,dismissOnBackPress=false,dismissOnClickOutside=false)) {
            CallCanvas {
                Text("CONNECTLOOP • " + call.optString("kind").uppercase(),color=Color(0xFF9EE6D0),style=MaterialTheme.typography.labelLarge)
                Spacer(Modifier.height(10.dp))
                Text(callerName.ifBlank { "ConnectLoop contact" },color=Color.White,style=MaterialTheme.typography.headlineMedium,fontWeight=FontWeight.Bold)
                Text(if(call.optString("status")=="ringing") "Ringing…" else p?.connection ?: "Connecting…",color=Color(0xFFB9D6D0))
                Box(Modifier.weight(1f).fillMaxWidth(),contentAlignment=Alignment.Center) {
                    if(p != null && call.optString("kind")=="video") key(p) { AndroidView(factory={p.remoteView},modifier=Modifier.fillMaxSize()); if(!cameraOff)AndroidView(factory={p.localView},modifier=Modifier.align(Alignment.TopEnd).padding(8.dp).size(width=100.dp,height=138.dp)); IconButton(onClick={p.switchCamera()},modifier=Modifier.align(Alignment.BottomEnd)){Icon(Icons.Default.Cameraswitch,"Switch camera",tint=Color.White)} }
                    else LoopBrand(104)
                }
                if(p != null) Row(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.SpaceEvenly) {
                    CallControl(if(muted) "Unmute" else "Mute",if(muted) Icons.Default.MicOff else Icons.Default.Mic,if(muted) Color(0xFF6256CE) else Color(0xFF314A50)) { muted = !muted; p.mute(muted) }
                    CallControl(if(speaker) "Earpiece" else "Speaker",Icons.Default.VolumeUp,if(speaker) Color(0xFF6256CE) else Color(0xFF314A50)) { speaker = !speaker; p.speaker(speaker) }
                    if(call.optString("kind")=="video") CallControl(if(cameraOff) "Camera on" else "Camera off",if(cameraOff) Icons.Default.VideocamOff else Icons.Default.Videocam,Color(0xFF314A50)) { runCatching { p.cameraOff(!cameraOff); cameraOff = !cameraOff } }
                }
                Spacer(Modifier.height(16.dp))
                CallControl("End call",Icons.Default.CallEnd,Color(0xFFDD4962)) {
                    val callId=call.getString("id"); active=null
                    scope.launch { try { api.request("/calls/$callId/end","PUT",json("clientId" to clientId)) } catch(e:CancellationException){throw e} catch(_:Exception){ message="Call closed locally." } }
                }
            }
        }
    }
}
@Composable private fun CallCanvas(content: @Composable ColumnScope.()->Unit) {
    Column(Modifier.fillMaxSize().background(Brush.verticalGradient(listOf(Color(0xFF0B2534),Color(0xFF08141D),Color(0xFF242039)))).safeDrawingPadding().padding(24.dp),horizontalAlignment=Alignment.CenterHorizontally,verticalArrangement=Arrangement.spacedBy(10.dp),content=content)
}
@Composable private fun CallControl(label:String,icon:androidx.compose.ui.graphics.vector.ImageVector,color:Color,enabled:Boolean=true,onClick:()->Unit) {
    Column(horizontalAlignment=Alignment.CenterHorizontally) {
        FilledIconButton(onClick=onClick,enabled=enabled,modifier=Modifier.size(60.dp),shape=CircleShape,colors=IconButtonDefaults.filledIconButtonColors(containerColor=color,contentColor=Color.White)) { Icon(icon,label,modifier=Modifier.size(28.dp)) }
        Text(label,color=Color.White,style=MaterialTheme.typography.labelSmall)
    }
}
