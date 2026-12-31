package com.connectloop.nativeapp

import android.app.*
import android.content.Context
import android.content.Intent
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.Build
import android.os.IBinder
import com.google.android.gms.nearby.Nearby
import com.google.android.gms.nearby.connection.*
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.MutableStateFlow
import org.json.JSONArray
import org.json.JSONObject

internal object MeshRuntime {
    val running=MutableStateFlow(false)
    val status=MutableStateFlow("Stopped")
    val peers=MutableStateFlow(0)
    val revision=MutableStateFlow(0)
    var service:MeshService?=null
    fun stop(context:Context){context.stopService(Intent(context,MeshService::class.java))}
}
class MeshService:Service(){
    private val scope=CoroutineScope(SupervisorJob()+Dispatchers.Main.immediate)
    private val client by lazy{Nearby.getConnectionsClient(this)}
    private val store by lazy{MeshStore(this)}
    private val api by lazy{Api(applicationContext)}
    private val connected=mutableSetOf<String>()
    private val pending=mutableSetOf<String>()
    private val advertised=mutableMapOf<String,Long>()
    private val sent=mutableMapOf<String,MutableSet<String>>()
    private val uploaded=mutableSetOf<String>()
    private val routes=mutableMapOf<String,Pair<Long,Int>>()
    private val myCard by lazy{MeshCrypto.card()}
    private val myRoute by lazy{MeshCrypto.route(myCard)}
    private var loop:Job?=null
    private var sessionReady=false
    private var lastCloud=0L
    override fun onBind(intent:Intent?):IBinder?=null
    private val payloads=object:PayloadCallback(){
        override fun onPayloadReceived(endpointId:String,payload:Payload){
            if(endpointId !in connected)return
            val data=payload.asBytes()?:return
            if(data.size>8192)return
            scope.launch{runCatching{
                val p=JSONObject(String(data,Charsets.UTF_8))
                if(p.optString("type")=="routes"){
                    val a=p.optJSONArray("items")?:return@runCatching
                    val now=System.currentTimeMillis()
                    for(i in 0 until minOf(a.length(),16)){
                        val r=a.optJSONObject(i)?:continue
                        val id=r.optString("id");val expiry=r.optLong("expires");val depth=r.optInt("depth")
                        if(id!=myRoute && Regex("[a-f0-9]{64}").matches(id)&&expiry in (now+1)..(now+60000)&&depth in 0..3&&(routes.size<32||id in routes)){
                            val old=routes[id]
                            if(old==null||old.first<expiry)routes[id]=expiry to depth+1
                        }
                    }
                }else if(p.optString("type")=="packet"){
                    val packet=p.getJSONObject("packet")
                    if(store.put(packet))MeshRuntime.revision.value++
                }
            }}
        }
        override fun onPayloadTransferUpdate(endpointId:String,update:PayloadTransferUpdate){}
    }
    private val lifecycle=object:ConnectionLifecycleCallback(){
        override fun onConnectionInitiated(endpointId:String,info:ConnectionInfo){
            if(!MeshRuntime.running.value||connected.size+pending.size>=10){client.rejectConnection(endpointId);return}
            pending.add(endpointId)
            // Relay peers are untrusted. Only authenticated, encrypted envelopes are accepted as messages.
            client.acceptConnection(endpointId,payloads).addOnFailureListener{pending.remove(endpointId)}
        }
        override fun onConnectionResult(endpointId:String,result:ConnectionResolution){
            pending.remove(endpointId)
            if(result.status.isSuccess&&MeshRuntime.running.value){connected.add(endpointId);sent[endpointId]=mutableSetOf()}
            else if(result.status.isSuccess)client.disconnectFromEndpoint(endpointId)
            MeshRuntime.peers.value=connected.size
        }
        override fun onDisconnected(endpointId:String){connected.remove(endpointId);pending.remove(endpointId);sent.remove(endpointId);MeshRuntime.peers.value=connected.size}
    }
    private val discovery=object:EndpointDiscoveryCallback(){
        override fun onEndpointFound(id:String,info:DiscoveredEndpointInfo){
            if(!MeshRuntime.running.value||id in connected||id in pending||connected.size+pending.size>=8)return
            val now=System.currentTimeMillis();if(now-(advertised[id]?:0L)<15000)return
            if(advertised.size>=100)advertised.clear()
            advertised[id]=now;pending.add(id)
            client.requestConnection("LoopMesh",id,lifecycle).addOnFailureListener{pending.remove(id)}
        }
        override fun onEndpointLost(id:String){advertised.remove(id)}
    }
    override fun onStartCommand(intent:Intent?,flags:Int,startId:Int):Int {
        if(intent?.action=="stop"){stopSelf();return START_NOT_STICKY}
        if(loop!=null)return START_NOT_STICKY
        try{
            val manager=getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            if(Build.VERSION.SDK_INT>=26)manager.createNotificationChannel(NotificationChannel("loopmesh","LoopMesh relay",NotificationManager.IMPORTANCE_LOW))
            val stop=PendingIntent.getService(this,602,Intent(this,MeshService::class.java).setAction("stop"),PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
            val open=PendingIntent.getActivity(this,603,Intent(this,MeshActivity::class.java),PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
            val builder=if(Build.VERSION.SDK_INT>=26)Notification.Builder(this,"loopmesh")else Notification.Builder(this)
            startForeground(602,builder.setSmallIcon(android.R.drawable.stat_sys_data_bluetooth).setContentTitle("LoopMesh relay active").setContentText("Nearby devices may relay encrypted messages").setContentIntent(open).setOngoing(true).addAction(Notification.Action.Builder(android.R.drawable.ic_menu_close_clear_cancel,"Stop",stop).build()).build())
            MeshRuntime.running.value=true;MeshRuntime.service=this;MeshRuntime.status.value="Starting nearby discovery"
            loop=scope.launch{
                try{
                    withContext(Dispatchers.IO){myRoute}
                    client.startAdvertising("LoopMesh","com.connectloop.mesh.v1",lifecycle,AdvertisingOptions.Builder().setStrategy(Strategy.P2P_CLUSTER).build()).addOnFailureListener{MeshRuntime.status.value="Advertising unavailable; check permissions and radios"}
                    client.startDiscovery("com.connectloop.mesh.v1",discovery,DiscoveryOptions.Builder().setStrategy(Strategy.P2P_CLUSTER).build()).addOnFailureListener{MeshRuntime.status.value="Discovery unavailable; check Bluetooth/Wi-Fi"}
                    while(isActive){
                        runCatching{cycle()}.onFailure{if(it is CancellationException)throw it;MeshRuntime.status.value="Relay retrying"}
                        delay(5000)
                    }
                }catch(e:CancellationException){throw e}catch(_:Exception){MeshRuntime.status.value="Mesh unavailable on this device";stopSelf()}
            }
        }catch(_:Exception){MeshRuntime.status.value="Cannot start relay; grant permissions";stopSelf()}
        return START_NOT_STICKY
    }
    private fun send(peer:String,p:JSONObject,mark:String?=null){
        val bytes=p.toString().toByteArray(Charsets.UTF_8)
        if(bytes.size>8192)return
        if(mark!=null)sent[peer]?.add(mark)
        client.sendPayload(peer,Payload.fromBytes(bytes)).addOnFailureListener{if(mark!=null)sent[peer]?.remove(mark)}
    }
    private suspend fun cycle(){
        val now=System.currentTimeMillis()
        routes.entries.removeAll{it.value.first<=now}
        val rows=store.packets()
        val contacts=store.contacts().map{it.optString("card")}.toSet()
        // Generate encrypted receipts only for locally addressed, verified contacts.
        val own=rows.filter{it.optString("to")==myRoute&&it.optString("from") in contacts}
        val acked=mutableSetOf<String>()
        own.forEach{p->runCatching{val b=MeshCrypto.open(p);if(b.optString("kind")=="ack")acked.add(b.optString("id"))}}
        val already=rows.filter{it.optString("from")==myCard}.mapNotNull{p->
            // Receipt IDs are persisted locally, not in relay metadata.
            p.optString("id").takeIf{it.isNotBlank()}
        }.toSet()
        val receiptPrefs=getSharedPreferences("loopmesh_receipts",MODE_PRIVATE)
        own.forEach{p->
            val id=p.optString("id")
            if(receiptPrefs.getBoolean(id,false))return@forEach
            runCatching{
                val body=MeshCrypto.open(p)
                if(body.optString("kind")=="text"){
                    if(store.put(MeshCrypto.seal(p.getString("from"),json("kind" to "ack","id" to id))))receiptPrefs.edit().putBoolean(id,true).apply()
                }
            }
        }
        val list=store.packets()
        val hello=JSONArray().put(json("id" to myRoute,"expires" to now+45000,"depth" to 0))
        routes.entries.filter{it.value.second<=3}.take(15).forEach{(id,r)->hello.put(json("id" to id,"expires" to r.first,"depth" to r.second))}
        for(peer in connected.toList()){
            send(peer,json("type" to "routes","items" to hello))
            list.filter{it.optInt("hops")>0&&it.optString("id") !in (sent[peer]?:emptySet())}.take(8).forEach{p->
                val outgoing=JSONObject(p.toString()).put("hops",p.getInt("hops")-1)
                send(peer,json("type" to "packet","packet" to outgoing),p.getString("id"))
            }
        }
        if(store.gatewayAllowed()&&now-lastCloud>=30000){
            lastCloud=now
            val cm=getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
            val cap=cm.getNetworkCapabilities(cm.activeNetwork)
            if(cap?.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)==true&&(!cm.isActiveNetworkMetered||store.meteredAllowed())){
                val wants=(listOf(myRoute)+routes.keys).distinct().take(8)
                val batch=list.filter{it.optString("id") !in uploaded}.take(4)
                val request=json("packets" to JSONArray(batch),"wants" to JSONArray(wants),"seen" to JSONArray(list.map{it.optString("id")}))
                // Reserve a conservative per-request allowance, including response; daily budget is approximate.
                if(store.reserveData(100000)){
                    try{
                        if(!sessionReady){val s=api.session();require(s.optJSONObject("user")!=null){"Sign in first"};sessionReady=true}
                        val result=api.request("/mesh/exchange","POST",request)
                        val accepted=result.optJSONArray("accepted")?:JSONArray()
                        for(i in 0 until accepted.length())uploaded.add(accepted.optString(i))
                        val received=result.optJSONArray("packets")?:JSONArray()
                        for(i in 0 until received.length())received.optJSONObject(i)?.let{store.put(it)}
                        MeshRuntime.status.value="Cloud gateway available"
                    }catch(e:CancellationException){throw e}catch(_:Exception){sessionReady=false;MeshRuntime.status.value="Local relay active · cloud unavailable or sign-in required"}
                }else MeshRuntime.status.value="Local relay active · daily gateway budget reached"
            }else MeshRuntime.status.value="Local relay active · gateway waiting for allowed internet"
        }else if(!store.gatewayAllowed())MeshRuntime.status.value="Local relay active"
        MeshRuntime.revision.value++
    }
    override fun onDestroy(){
        MeshRuntime.running.value=false;MeshRuntime.service=null;MeshRuntime.peers.value=0
        scope.cancel();runCatching{client.stopAdvertising();client.stopDiscovery();client.stopAllEndpoints()}
        MeshRuntime.status.value="Stopped";super.onDestroy()
    }
}
