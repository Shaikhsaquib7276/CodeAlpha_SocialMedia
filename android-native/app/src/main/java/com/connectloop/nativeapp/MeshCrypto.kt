package com.connectloop.nativeapp

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import org.json.JSONObject
import java.security.*
import java.security.spec.X509EncodedKeySpec
import java.security.spec.MGF1ParameterSpec
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.OAEPParameterSpec
import javax.crypto.spec.PSource
import javax.crypto.spec.SecretKeySpec
import java.util.UUID

/** Experimental device-to-device envelope. Trust the full contact code out of band. */
internal object MeshCrypto {
    const val lifetime = 24 * 60 * 60 * 1000L
    private const val encAlias = "loopmesh-rsa-v1"
    private const val signAlias = "loopmesh-sign-v1"
    private fun ks() = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    private fun bytes(s:String) = s.toByteArray(Charsets.UTF_8)
    fun b64(b:ByteArray):String = Base64.encodeToString(b,Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
    fun un64(s:String):ByteArray = Base64.decode(s,Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
    fun route(card:String):String = MessageDigest.getInstance("SHA-256").digest(bytes(card)).joinToString("") { "%02x".format(it.toInt() and 255) }
    private fun publicKey(card:String,type:String):PublicKey {
        require(card.length in 50..1800 && Regex("[A-Za-z0-9_-]+").matches(card))
        val c=JSONObject(String(un64(card),Charsets.UTF_8))
        require(c.getInt("v")==1)
        return KeyFactory.getInstance(if(type=="e")"RSA" else "EC").generatePublic(X509EncodedKeySpec(un64(c.getString(type))))
    }
    fun validateCard(card:String) { publicKey(card,"e"); publicKey(card,"s") }
    @Synchronized fun card():String {
        val store=ks()
        if(!store.containsAlias(encAlias)){
            KeyPairGenerator.getInstance("RSA","AndroidKeyStore").apply {
                initialize(KeyGenParameterSpec.Builder(encAlias,KeyProperties.PURPOSE_DECRYPT)
                    .setKeySize(2048).setDigests(KeyProperties.DIGEST_SHA256,KeyProperties.DIGEST_SHA1)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_RSA_OAEP).build())
            }.generateKeyPair()
        }
        if(!store.containsAlias(signAlias)){
            KeyPairGenerator.getInstance("EC","AndroidKeyStore").apply {
                initialize(KeyGenParameterSpec.Builder(signAlias,KeyProperties.PURPOSE_SIGN)
                    .setAlgorithmParameterSpec(java.security.spec.ECGenParameterSpec("secp256r1"))
                    .setDigests(KeyProperties.DIGEST_SHA256).build())
            }.generateKeyPair()
        }
        val keys=ks()
        return b64(bytes(json("v" to 1,"e" to b64(keys.getCertificate(encAlias).publicKey.encoded),"s" to b64(keys.getCertificate(signAlias).publicKey.encoded)).toString()))
    }
    private fun rsa()=Cipher.getInstance("RSA/ECB/OAEPPadding")
    private fun oaep()=OAEPParameterSpec("SHA-256","MGF1",MGF1ParameterSpec.SHA1,PSource.PSpecified.DEFAULT)
    private fun signed(p:JSONObject)=listOf("id","from","to","created","expires","wrapped","iv","cipher").joinToString("|"){p.getString(it)}
    private fun aad(p:JSONObject)=bytes(listOf("id","from","to","created","expires").joinToString("|"){p.getString(it)})
    fun seal(target:String,body:JSONObject):JSONObject {
        validateCard(target)
        val now=System.currentTimeMillis()
        val p=json("id" to UUID.randomUUID().toString(),"from" to card(),"to" to route(target),"created" to now,"expires" to now+lifetime,"hops" to 8)
        val key=ByteArray(32).also{SecureRandom().nextBytes(it)}
        val iv=ByteArray(12).also{SecureRandom().nextBytes(it)}
        try {
            val c=Cipher.getInstance("AES/GCM/NoPadding")
            c.init(Cipher.ENCRYPT_MODE,SecretKeySpec(key,"AES"),GCMParameterSpec(128,iv));c.updateAAD(aad(p))
            val wrap=rsa();wrap.init(Cipher.ENCRYPT_MODE,publicKey(target,"e"),oaep())
            p.put("wrapped",b64(wrap.doFinal(key)));p.put("iv",b64(iv));p.put("cipher",b64(c.doFinal(bytes(body.toString()))))
            val sig=Signature.getInstance("SHA256withECDSA")
            sig.initSign(ks().getKey(signAlias,null) as PrivateKey);sig.update(bytes(signed(p)));p.put("sig",b64(sig.sign()))
            return p
        } finally { key.fill(0) }
    }
    fun valid(p:JSONObject):Boolean=runCatching {
        val now=System.currentTimeMillis()
        require(p.toString().length<=7000 && Regex("[a-f0-9-]{36}").matches(p.getString("id")))
        require(Regex("[a-f0-9]{64}").matches(p.getString("to")))
        require(p.getInt("hops") in 0..8)
        val created=p.getLong("created");val expires=p.getLong("expires")
        require(created>now-lifetime && created<=now+120000 && expires==created+lifetime && expires>now)
        require(un64(p.getString("iv")).size==12 && un64(p.getString("wrapped")).size==256 && un64(p.getString("cipher")).size in 16..4096)
        validateCard(p.getString("from"))
        val sig=Signature.getInstance("SHA256withECDSA");sig.initVerify(publicKey(p.getString("from"),"s"));sig.update(bytes(signed(p)))
        sig.verify(un64(p.getString("sig")))
    }.getOrDefault(false)
    fun open(p:JSONObject):JSONObject {
        require(valid(p) && p.getString("to")==route(card()))
        val wrap=rsa();wrap.init(Cipher.DECRYPT_MODE,ks().getKey(encAlias,null) as PrivateKey,oaep())
        val key=wrap.doFinal(un64(p.getString("wrapped")))
        try {
            val c=Cipher.getInstance("AES/GCM/NoPadding");c.init(Cipher.DECRYPT_MODE,SecretKeySpec(key,"AES"),GCMParameterSpec(128,un64(p.getString("iv"))));c.updateAAD(aad(p))
            return JSONObject(String(c.doFinal(un64(p.getString("cipher"))),Charsets.UTF_8))
        } finally { key.fill(0) }
    }
}
