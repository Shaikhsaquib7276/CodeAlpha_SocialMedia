package com.connectloop.nativeapp
import android.app.*
import android.content.*
import android.os.*
import android.media.*
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import kotlinx.coroutines.*
import org.json.JSONObject

internal object IncomingAlerts {
 const val ID=47023
 fun show(context:Context,kind:String,sound:Boolean){
  if(CallRuntime.state.value.call!=null||CallRuntime.state.value.starting)return
  val manager=context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
  val channel=if(sound)"loop_calls_v2" else "loop_calls_silent_v2"
  if(Build.VERSION.SDK_INT>=26)manager.createNotificationChannel(NotificationChannel(channel,"Incoming calls",NotificationManager.IMPORTANCE_HIGH).apply{lockscreenVisibility=Notification.VISIBILITY_PRIVATE;enableVibration(sound);setSound(if(sound)RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)else null,AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE).build())})
  fun pending(action:String,code:Int)=PendingIntent.getActivity(context,code,Intent(context,IncomingCallActivity::class.java).putExtra("action",action).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP),PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
  val open=pending("open",47023)
  val builder=if(Build.VERSION.SDK_INT>=26)Notification.Builder(context,channel)else Notification.Builder(context)
  builder.setSmallIcon(android.R.drawable.sym_call_incoming).setContentTitle("ConnectLoop").setContentText("Incoming "+kind+" call").setCategory(Notification.CATEGORY_CALL).setVisibility(Notification.VISIBILITY_PRIVATE).setContentIntent(open).setOngoing(true)
  if(Build.VERSION.SDK_INT>=26)builder.setTimeoutAfter(30000L)
  if(Build.VERSION.SDK_INT<34||manager.canUseFullScreenIntent())builder.setFullScreenIntent(open,true)
  if(Build.VERSION.SDK_INT>=31)builder.setStyle(Notification.CallStyle.forIncomingCall(Person.Builder().setName("ConnectLoop contact").setImportant(true).build(),pending("decline",47024),pending("accept",47025)))
  else builder.addAction(Notification.Action.Builder(android.R.drawable.ic_menu_close_clear_cancel,"Decline",pending("decline",47024)).build()).addAction(Notification.Action.Builder(android.R.drawable.sym_call_incoming,"Accept",pending("accept",47025)).build()).setPriority(Notification.PRIORITY_MAX)
  manager.notify(ID,builder.build())
 }
 fun cancel(context:Context){(context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager).cancel(ID)}
}
class IncomingCallActivity:ComponentActivity(){
 private val api by lazy{Api(applicationContext)}
 override fun onCreate(savedInstanceState:Bundle?){
  super.onCreate(savedInstanceState)
  if(Build.VERSION.SDK_INT>=27){setShowWhenLocked(true);setTurnScreenOn(true)}
  else window.addFlags(android.view.WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or android.view.WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON)
  setContent{LoopTheme(true){
   var invite by remember{mutableStateOf<JSONObject?>(null)}
   var owner by remember{mutableStateOf("")}
   var message by remember{mutableStateOf("Checking incoming call…")}
   var busy by remember{mutableStateOf(false)}
   val scope=rememberCoroutineScope()
   fun close(){IncomingAlerts.cancel(this@IncomingCallActivity);finish()}
   fun accept(){
    val call=invite?:return
    IncomingAlerts.cancel(this@IncomingCallActivity)
    CallRuntime.start(this@IncomingCallActivity,CallStart(api,owner,call.optString("kind"),null,call.getString("id"),call.optJSONObject("caller")?.optString("displayName").orEmpty()))
    startActivity(Intent(this@IncomingCallActivity,MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP))
    finish()
   }
   val permissions=rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()){result->if(result.values.all{it})accept()else message="Allow microphone and camera to answer."}
   fun answer(){val required=if(invite?.optString("kind")=="video")arrayOf(android.Manifest.permission.RECORD_AUDIO,android.Manifest.permission.CAMERA)else arrayOf(android.Manifest.permission.RECORD_AUDIO);if(required.all{checkSelfPermission(it)==android.content.pm.PackageManager.PERMISSION_GRANTED})accept()else permissions.launch(required)}
   LaunchedEffect(Unit){
    try{owner=api.session().optJSONObject("user")?.optString("id").orEmpty();if(owner.isBlank()){close();return@LaunchedEffect}
     invite=api.request("/calls/incoming").items().firstOrNull()
     if(invite==null){close();return@LaunchedEffect}
     when(intent.getStringExtra("action")){"decline"->{api.request("/calls/"+invite!!.getString("id")+"/decline","PUT");close();return@LaunchedEffect};"accept"->answer()}
     while(true){delay(2500);if(api.request("/calls/incoming").items().none{it.optString("id")==invite?.optString("id")}){close();break}}
    }catch(e:CancellationException){throw e}catch(_:Exception){message="Call unavailable. Open ConnectLoop to retry.";IncomingAlerts.cancel(this@IncomingCallActivity)}
   }
   Column(Modifier.fillMaxSize().background(loopBackdrop()).safeDrawingPadding().padding(24.dp),horizontalAlignment=Alignment.CenterHorizontally,verticalArrangement=Arrangement.spacedBy(16.dp)){
    LoopBrand(52);Text("ConnectLoop",style=MaterialTheme.typography.headlineSmall);Spacer(Modifier.weight(1f))
    PersonAvatar(api,invite?.optJSONObject("caller"),112)
    Text(invite?.optJSONObject("caller")?.optString("displayName")?:"Incoming call",style=MaterialTheme.typography.headlineMedium)
    Text(if(invite==null)message else "Incoming "+invite!!.optString("kind")+" call",color=MaterialTheme.colorScheme.primary)
    Spacer(Modifier.weight(1f))
    Row(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.SpaceEvenly){
     FilledIconButton(enabled=!busy,onClick={busy=true;scope.launch{try{invite?.let{api.request("/calls/"+it.getString("id")+"/decline","PUT")}}finally{close()}}},modifier=Modifier.size(64.dp),colors=IconButtonDefaults.filledIconButtonColors(containerColor=Color(0xFFD83F57))){Icon(Icons.Default.CallEnd,"Decline",tint=Color.White)}
     FilledIconButton(enabled=invite!=null&&!busy,onClick={answer()},modifier=Modifier.size(64.dp),colors=IconButtonDefaults.filledIconButtonColors(containerColor=Color(0xFF078B71))){Icon(Icons.Default.Call,"Accept",tint=Color.White)}
    }
    TextButton(onClick={close()}){Text("Close")}
   }
  }}
 }
}
