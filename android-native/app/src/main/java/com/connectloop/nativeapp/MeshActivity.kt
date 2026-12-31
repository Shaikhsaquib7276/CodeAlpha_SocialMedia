package com.connectloop.nativeapp

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.ClipData
import android.content.ClipboardManager
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.Alignment
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject

class MeshActivity:ComponentActivity(){
    override fun onCreate(savedInstanceState:Bundle?){
        super.onCreate(savedInstanceState)
        setContent{LoopTheme(true){MeshScreen(this)}}
    }
}
private fun permissions():Array<String> = when{
    Build.VERSION.SDK_INT>=33->arrayOf(Manifest.permission.BLUETOOTH_SCAN,Manifest.permission.BLUETOOTH_CONNECT,Manifest.permission.BLUETOOTH_ADVERTISE,Manifest.permission.NEARBY_WIFI_DEVICES,Manifest.permission.POST_NOTIFICATIONS)
    Build.VERSION.SDK_INT>=31->arrayOf(Manifest.permission.BLUETOOTH_SCAN,Manifest.permission.BLUETOOTH_CONNECT,Manifest.permission.BLUETOOTH_ADVERTISE,Manifest.permission.ACCESS_FINE_LOCATION)
    else->arrayOf(Manifest.permission.ACCESS_COARSE_LOCATION,Manifest.permission.ACCESS_FINE_LOCATION)
}
@Composable private fun MeshScreen(activity:MeshActivity){
    val store=remember{MeshStore(activity)}
    val scope=rememberCoroutineScope()
    val running by MeshRuntime.running.collectAsState()
    val status by MeshRuntime.status.collectAsState()
    val peers by MeshRuntime.peers.collectAsState()
    val rev by MeshRuntime.revision.collectAsState()
    var card by remember{mutableStateOf("")}
    var error by remember{mutableStateOf("")}
    var name by remember{mutableStateOf("")}
    var code by remember{mutableStateOf("")}
    var selected by remember{mutableStateOf("")}
    var text by remember{mutableStateOf("")}
    var gateway by remember{mutableStateOf(store.gatewayAllowed())}
    var metered by remember{mutableStateOf(store.meteredAllowed())}
    var contacts by remember{mutableStateOf(emptyList<JSONObject>())}
    var inbox by remember{mutableStateOf(emptyList<String>())}
    var queue by remember{mutableStateOf(0)}
    var sent by remember{mutableStateOf(emptyList<String>())}
    var refresh by remember{mutableStateOf(0)}
    LaunchedEffect(Unit){
        try{card=withContext(Dispatchers.IO){MeshCrypto.card()}}catch(_:Exception){error="Device encryption keys unavailable"}
    }
    LaunchedEffect(rev,refresh,card){
        if(card.isBlank())return@LaunchedEffect
        val result=withContext(Dispatchers.IO){
            val cs=store.contacts();val rows=store.packets()
            val known=cs.associate{it.optString("card") to it.optString("name")}
            val mine=MeshCrypto.route(card)
            val received=rows.filter{it.optString("to")==mine&&it.optString("from") in known}.mapNotNull{p->runCatching{p to MeshCrypto.open(p)}.getOrNull()}
            val acks=received.filter{it.second.optString("kind")=="ack"}.associate{it.second.optString("id") to MeshCrypto.route(it.first.optString("from"))}
            val messages=received.filter{it.second.optString("kind")=="text"}.map{(p,b)->(known[p.optString("from")]?:"Contact")+": "+b.optString("text")}
            val outgoing=rows.filter{it.optString("from")==card}.map{p->
                val recipient=cs.firstOrNull{MeshCrypto.route(it.optString("card"))==p.optString("to")}?.optString("name")?:"Contact"
                recipient+" · "+if(acks[p.optString("id")]==p.optString("to"))"Delivered" else "Queued / relaying"
            }
            Triple(cs,messages,Pair(rows.size,outgoing))
        }
        contacts=result.first;inbox=result.second;queue=result.third.first;sent=result.third.second
    }
    fun start(){
        try{
            val i=Intent(activity,MeshService::class.java)
            if(Build.VERSION.SDK_INT>=26)activity.startForegroundService(i)else activity.startService(i)
        }catch(_:Exception){error="Unable to start relay"}
    }
    val request=rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()){
        if(permissions().all{activity.checkSelfPermission(it)==PackageManager.PERMISSION_GRANTED})start()
        else error="Nearby and notification permissions are required for active relay."
    }
    Scaffold{padding->
        Column(Modifier.fillMaxSize().padding(padding).padding(16.dp).verticalScroll(rememberScrollState()),verticalArrangement=Arrangement.spacedBy(12.dp)){
            Row(verticalAlignment=Alignment.CenterVertically){TextButton(onClick={activity.finish()}){Text("Back")};Text("LoopMesh",style=MaterialTheme.typography.headlineMedium)}
            Text("Experimental encrypted offline messaging · device identity, separate from your online account.")
            Text(status+" · "+peers+" nearby peers · "+queue+"/128 stored packets")
            Text("Enable relay only if you agree to carry encrypted packets for others. Connections to nearby relay peers are automatic; do not trust peer names.")
            Button(enabled=card.isNotBlank(),onClick={if(running)MeshRuntime.stop(activity)else if(permissions().all{activity.checkSelfPermission(it)==PackageManager.PERMISSION_GRANTED})start()else request.launch(permissions())}){Text(if(running)"Stop nearby relay" else "Enable nearby relay")}
            Row(verticalAlignment=Alignment.CenterVertically){Text("Allow internet gateway (requires online sign-in)",Modifier.weight(1f));Switch(gateway,{gateway=it;store.setGateway(it)})}
            if(gateway){Row(verticalAlignment=Alignment.CenterVertically){Text("Allow metered data · approx. 1 MB/day budget",Modifier.weight(1f));Switch(metered,{metered=it;store.setMetered(it)})};Text("Cloud relay requires a compatible backend deployment. Wi-Fi only by default.",style=MaterialTheme.typography.bodySmall)}
            HorizontalDivider()
            Text("Trusted contacts",style=MaterialTheme.typography.titleLarge)
            Text("Exchange and verify full contact codes in person or through a trusted channel on both devices. Never trust a code from an unknown relay.")
            OutlinedButton(enabled=card.isNotBlank(),onClick={(activity.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager).setPrimaryClip(ClipData.newPlainText("LoopMesh public contact code",card))}){Text("Copy my public contact code")}
            if(card.isNotBlank())Text("Device fingerprint: "+MeshCrypto.route(card).chunked(8).joinToString(" "),style=MaterialTheme.typography.bodySmall)
            OutlinedTextField(name,{name=it.take(60)},label={Text("Contact name")},modifier=Modifier.fillMaxWidth())
            OutlinedTextField(code,{code=it.take(1800)},label={Text("Verified contact code")},modifier=Modifier.fillMaxWidth(),maxLines=3)
            OutlinedButton(enabled=name.isNotBlank()&&code.isNotBlank(),onClick={scope.launch{
                try{withContext(Dispatchers.IO){store.addContact(name.trim(),code.trim())};selected=code.trim();name="";code="";refresh++;error=""}catch(_:Exception){error="Invalid contact code or contact limit reached"}
            }}){Text("Save verified contact")}
            contacts.forEach{c->FilterChip(selected==c.optString("card"),{selected=c.optString("card")},{Text(c.optString("name"))})}
            OutlinedTextField(text,{text=it.take(700)},label={Text("Offline text message")},modifier=Modifier.fillMaxWidth(),maxLines=4)
            Button(enabled=selected.isNotBlank()&&text.isNotBlank(),onClick={scope.launch{
                try{
                    val target=selected;val message=text
                    require(withContext(Dispatchers.IO){store.put(MeshCrypto.seal(target,json("kind" to "text","text" to message)))})
                    text="";refresh++;error="Encrypted message queued"
                }catch(_:Exception){error="Unable to queue message; check storage and contact"}
            }}){Text("Queue encrypted message")}
            if(error.isNotBlank())Text(error,color=MaterialTheme.colorScheme.onSurfaceVariant)
            Text("Received messages",style=MaterialTheme.typography.titleLarge)
            if(inbox.isEmpty())Text("No verified messages yet.")
            inbox.forEach{Text(it)}
            Text("Outgoing packets",style=MaterialTheme.typography.titleLarge)
            sent.forEach{Text(it)}
            OutlinedButton(onClick={scope.launch{withContext(Dispatchers.IO){store.clear()};refresh++}}){Text("Clear local packet history")}
            Text("Messages expire after 24 hours. Delivery is best-effort. This prototype has not been independently security-audited.",style=MaterialTheme.typography.bodySmall)
        }
    }
}
