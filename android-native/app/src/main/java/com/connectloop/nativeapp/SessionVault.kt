package com.connectloop.nativeapp

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import okhttp3.Cookie
import okhttp3.HttpUrl.Companion.toHttpUrl
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

internal class SessionVault(context: Context) {
    private val prefs = context.getSharedPreferences("session_vault", Context.MODE_PRIVATE)
    private val alias = "connectloop_session_v1"
    private fun key(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(alias, null) as? SecretKey)?.let { return it }
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").apply {
            init(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build())
        }.generateKey()
    }
    fun clear() { prefs.edit().remove("cookie").commit() }
    fun save(cookie: Cookie?) {
        if (cookie == null || !cookie.persistent || !cookie.secure || !cookie.httpOnly) { clear(); return }
        try {
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.ENCRYPT_MODE, key())
            val encoded = Base64.encodeToString(cipher.iv + cipher.doFinal(cookie.toString().toByteArray(Charsets.UTF_8)), Base64.NO_WRAP)
            if (!prefs.edit().putString("cookie", encoded).commit()) clear()
        } catch (_: Exception) { clear() }
    }
    fun load(): Cookie? {
        return try {
            val raw = prefs.getString("cookie", null) ?: return null
            val data = Base64.decode(raw, Base64.NO_WRAP)
            require(data.size > 28)
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, data.copyOfRange(0, 12)))
            val cookie = Cookie.parse("https://connectloop.onrender.com/".toHttpUrl(), String(cipher.doFinal(data.copyOfRange(12, data.size)), Charsets.UTF_8))
            if (cookie == null || cookie.name != "cl.sid" || !cookie.secure || !cookie.httpOnly || cookie.expiresAt <= System.currentTimeMillis()) { clear(); null } else cookie
        } catch (_: Exception) { clear(); null }
    }
}
