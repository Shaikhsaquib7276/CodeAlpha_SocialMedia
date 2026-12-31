package com.connectloop.nativeapp

import android.content.Context
import org.json.JSONObject
import org.json.JSONArray

/** Contains only signed ciphertext, public contact cards and delivery metadata. */
internal class MeshStore(context:Context){
    private val prefs=context.applicationContext.getSharedPreferences("loopmesh_v1",Context.MODE_PRIVATE)
    companion object { private val lock=Any() }
    private fun read(key:String)=runCatching{JSONArray(prefs.getString(key,"[]"))}.getOrDefault(JSONArray())
    private fun list(key:String)=read(key).let{a->(0 until a.length()).mapNotNull{a.optJSONObject(it)}}
    private fun write(key:String,rows:List<JSONObject>){prefs.edit().putString(key,JSONArray(rows).toString()).commit()}
    fun contacts()=synchronized(lock){list("contacts")}
    fun addContact(name:String,card:String)=synchronized(lock){
        MeshCrypto.validateCard(card);require(card!=MeshCrypto.card())
        val rows=contacts().filter{it.optString("card")!=card}
        require(rows.size<30)
        write("contacts",rows+json("name" to name.take(60),"card" to card))
    }
    fun packets()=synchronized(lock){
        val all=list("packets");val active=all.filter{it.optLong("expires")>System.currentTimeMillis()}
        if(active.size!=all.size)write("packets",active)
        active
    }
    fun put(p:JSONObject):Boolean=synchronized(lock){
        val rows=packets()
        if(rows.any{it.optString("id")==p.optString("id")} || rows.size>=128 || !MeshCrypto.valid(p))return@synchronized false
        write("packets",rows+p);true
    }
    fun clear()=synchronized(lock){prefs.edit().remove("packets").commit()}
    fun gatewayAllowed()=prefs.getBoolean("gateway",false)
    fun setGateway(value:Boolean){prefs.edit().putBoolean("gateway",value).apply()}
    fun meteredAllowed()=prefs.getBoolean("metered",false)
    fun setMetered(value:Boolean){prefs.edit().putBoolean("metered",value).apply()}
    fun reserveData(bytes:Int):Boolean=synchronized(lock){
        val day=System.currentTimeMillis()/86400000
        val used=if(prefs.getLong("day",-1)==day)prefs.getInt("data",0)else 0
        if(used+bytes>1024*1024)return@synchronized false
        prefs.edit().putLong("day",day).putInt("data",used+bytes).commit()
    }
}
