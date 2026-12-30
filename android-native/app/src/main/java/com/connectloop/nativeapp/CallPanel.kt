package com.connectloop.nativeapp

import android.Manifest
import android.content.pm.PackageManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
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
fun CallPanel(api: Api, threadId: String?, foreground: Boolean, enabled: Boolean) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val clientId = remember { UUID.randomUUID().toString() }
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
    if (threadId != null && active == null && incoming == null) Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        TextButton(enabled = enabled && !busy && foreground, onClick = { ask(CallIntent("audio", threadId, null)) }) { Text("Audio call") }
        TextButton(enabled = enabled && !busy && foreground, onClick = { ask(CallIntent("video", threadId, null)) }) { Text("Video call") }
    }
    if (message.isNotBlank()) Text(message, color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.labelMedium)
    if (incoming != null && active == null && foreground) {
        val invite = incoming!!
        AlertDialog(onDismissRequest = {}, title = { Text("Incoming " + invite.optString("kind") + " call") }, text = { Text(invite.optJSONObject("caller")?.optString("displayName") ?: "ConnectLoop contact") },
            confirmButton = { TextButton(enabled = !busy, onClick = { ask(CallIntent(invite.optString("kind"), null, invite.getString("id"))) }) { Text("Accept") } },
            dismissButton = { TextButton(enabled = !busy, onClick = { action { api.request("/calls/" + invite.getString("id") + "/decline", "PUT"); incoming = null } }) { Text("Decline") } })
    }
    if (active != null && foreground) {
        val call = active!!
        val p = peer
        AlertDialog(onDismissRequest = {}, title = { Text(if (call.optString("status") == "ringing") "Ringing…" else "Call in progress") }, text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(if (p == null) call.optString("status") else p.connection)
                if (p != null && call.optString("kind") == "video") AndroidView(factory = { p.remoteView }, modifier = Modifier.fillMaxWidth().height(240.dp))
                if (p != null) {
                    Row { TextButton(onClick = { muted = !muted; p.mute(muted) }) { Text(if (muted) "Unmute" else "Mute") }
                        TextButton(onClick = { speaker = !speaker; p.speaker(speaker) }) { Text(if (speaker) "Earpiece" else "Speaker") } }
                    if (call.optString("kind") == "video") TextButton(onClick = { runCatching { cameraOff = !cameraOff; p.cameraOff(cameraOff) } }) { Text(if (cameraOff) "Camera on" else "Camera off") }
                }
            }
        }, confirmButton = { TextButton(onClick = {
            val callId = call.getString("id"); active = null
            scope.launch { try { api.request("/calls/$callId/end", "PUT", json("clientId" to clientId)) } catch (e: CancellationException) { throw e } catch (_: Exception) { message = "Call closed locally." } }
        }) { Text("End call") } })
    }
}
