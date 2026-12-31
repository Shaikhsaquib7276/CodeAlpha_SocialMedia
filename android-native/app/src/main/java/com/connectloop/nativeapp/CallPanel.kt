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
fun CallPanel(api: Api, owner: String, threadId: String?, foreground: Boolean, enabled: Boolean, contactName: String = "") {
    val context=LocalContext.current
    val scope=rememberCoroutineScope()
    val snapshot by CallRuntime.state.collectAsState()
    val mine=snapshot.owner==owner
    val active=if(mine)snapshot.call else null
    val peer=if(mine)snapshot.peer else null
    val callerName=snapshot.name
    val muted=snapshot.muted
    val cameraOff=snapshot.cameraOff
    val speaker=snapshot.speaker
    var incoming by remember { mutableStateOf<JSONObject?>(null) }
    var pending by remember { mutableStateOf<CallIntent?>(null) }
    var busy by remember { mutableStateOf(false) }
    var message by remember { mutableStateOf("") }
    fun action(block:suspend()->Unit){
        if(busy)return
        busy=true;message=""
        scope.launch{try{block()}catch(e:CancellationException){throw e}catch(e:Exception){message=e.message?:"Call request failed."}finally{busy=false}}
    }
    fun begin(request:CallIntent){
        val name=if(request.incomingId!=null)incoming?.optJSONObject("caller")?.optString("displayName").orEmpty() else contactName
        CallRuntime.start(context,CallStart(api,owner,request.kind,request.conversationId,request.incomingId,name))
        incoming=null
    }
    val permissions=rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()){_ ->
        val request=pending;pending=null
        if(request!=null&&context.checkSelfPermission(Manifest.permission.RECORD_AUDIO)==PackageManager.PERMISSION_GRANTED&&(request.kind!="video"||context.checkSelfPermission(Manifest.permission.CAMERA)==PackageManager.PERMISSION_GRANTED))begin(request)
        else message="Microphone and camera permissions are required."
    }
    fun ask(request:CallIntent){
        val required=if(request.kind=="video")arrayOf(Manifest.permission.RECORD_AUDIO,Manifest.permission.CAMERA)else arrayOf(Manifest.permission.RECORD_AUDIO)
        if(required.all{context.checkSelfPermission(it)==PackageManager.PERMISSION_GRANTED})begin(request)
        else{pending=request;permissions.launch(required)}
    }
    LaunchedEffect(foreground,snapshot.starting,active?.optString("id"),enabled){
        if(!foreground||!enabled||snapshot.starting||active!=null){incoming=null;return@LaunchedEffect}
        while(true){try{incoming=api.request("/calls/incoming").items().firstOrNull()}catch(e:CancellationException){throw e}catch(_:Exception){};delay(2500)}
    }
    DisposableEffect(incoming?.optString("id"),foreground,active?.optString("id"),snapshot.starting){
        val ringtone=if(incoming!=null&&foreground&&active==null&&!snapshot.starting)runCatching{
            android.media.RingtoneManager.getRingtone(context,android.media.RingtoneManager.getDefaultUri(android.media.RingtoneManager.TYPE_RINGTONE))?.apply{
                if(android.os.Build.VERSION.SDK_INT>=28)isLooping=true
                play()
            }
        }.getOrNull()else null
        onDispose{ringtone?.stop()}
    }
    LaunchedEffect(snapshot.error){if(mine&&snapshot.error.isNotBlank()){message=snapshot.error;CallRuntime.clearError()}}
    if(snapshot.starting&&mine&&foreground) AlertDialog(onDismissRequest={},title={Text("Connecting…")},text={LinearProgressIndicator(Modifier.fillMaxWidth())},confirmButton={TextButton(onClick={CallRuntime.hangUp()}){Text("Cancel")}})
    if (threadId != null && active == null && incoming == null && !snapshot.starting) Row(horizontalArrangement = Arrangement.End) {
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
                Text(snapshot.connection.ifBlank { "Connecting…" },color=Color(0xFFB9D6D0))
                Box(Modifier.weight(1f).fillMaxWidth(),contentAlignment=Alignment.Center) {
                    if(p != null && call.optString("kind")=="video") key(p) { AndroidView(factory={ (p.remoteView.parent as? android.view.ViewGroup)?.removeView(p.remoteView);p.remoteView },modifier=Modifier.fillMaxSize()); if(!cameraOff)AndroidView(factory={ (p.localView.parent as? android.view.ViewGroup)?.removeView(p.localView);p.localView },modifier=Modifier.align(Alignment.TopEnd).padding(8.dp).size(width=100.dp,height=138.dp)); IconButton(onClick={CallRuntime.switchCamera()},modifier=Modifier.align(Alignment.BottomEnd)){Icon(Icons.Default.Cameraswitch,"Switch camera",tint=Color.White)} }
                    else LoopBrand(104)
                }
                if(p != null) Row(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.SpaceEvenly) {
                    CallControl(if(muted) "Unmute" else "Mute",if(muted) Icons.Default.MicOff else Icons.Default.Mic,if(muted) Color(0xFF6256CE) else Color(0xFF314A50)) { CallRuntime.toggleMute() }
                    CallControl(if(speaker) "Earpiece" else "Speaker",Icons.Default.VolumeUp,if(speaker) Color(0xFF6256CE) else Color(0xFF314A50)) { CallRuntime.toggleSpeaker() }
                    if(call.optString("kind")=="video") CallControl(if(cameraOff) "Camera on" else "Camera off",if(cameraOff) Icons.Default.VideocamOff else Icons.Default.Videocam,Color(0xFF314A50)) { CallRuntime.toggleCamera() }
                }
                Spacer(Modifier.height(16.dp))
                CallControl("End call",Icons.Default.CallEnd,Color(0xFFDD4962)) {
                    CallRuntime.hangUp()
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
