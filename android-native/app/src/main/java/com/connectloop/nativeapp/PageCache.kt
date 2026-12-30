package com.connectloop.nativeapp

import android.content.Context
import android.content.ContentValues
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import org.json.JSONObject

internal class PageCache(context: Context) : SQLiteOpenHelper(context, "connectloop_pages.db", null, 1) {
    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL("CREATE TABLE pages (owner TEXT NOT NULL, path TEXT NOT NULL, updated INTEGER NOT NULL, payload BLOB NOT NULL, PRIMARY KEY(owner,path))")
    }
    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        db.execSQL("DROP TABLE IF EXISTS pages"); onCreate(db)
    }
    private fun key(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        val alias = "connectloop_cache_v1"
        (store.getKey(alias, null) as? SecretKey)?.let { return it }
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").apply {
            init(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build())
        }.generateKey()
    }
    private fun aad(owner: String, path: String) = (owner + "\n" + path).toByteArray(Charsets.UTF_8)
    @Synchronized fun save(owner: String, path: String, value: JSONObject) {
        val raw = value.toString().toByteArray(Charsets.UTF_8)
        if (raw.size > 512 * 1024) return
        runCatching {
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.ENCRYPT_MODE, key())
            cipher.updateAAD(aad(owner,path))
            val now = System.currentTimeMillis()
            val values = ContentValues().apply { put("owner", owner); put("path", path); put("updated", now); put("payload", cipher.iv + cipher.doFinal(raw)) }
            val db = writableDatabase
            db.delete("pages", "owner != ? OR updated < ?", arrayOf(owner, (now - 3600000).toString()))
            db.insertWithOnConflict("pages", null, values, SQLiteDatabase.CONFLICT_REPLACE)
            db.execSQL("DELETE FROM pages WHERE rowid NOT IN (SELECT rowid FROM pages ORDER BY updated DESC LIMIT 30)")
        }
    }
    @Synchronized fun read(owner: String, path: String): JSONObject? = runCatching {
        readableDatabase.query("pages", arrayOf("updated","payload"), "owner=? AND path=?", arrayOf(owner,path), null,null,null).use { c ->
            if (!c.moveToFirst()) return@use null
            val age = System.currentTimeMillis() - c.getLong(0)
            if (age !in 0..3600000L) return@use null
            val bytes = c.getBlob(1)
            require(bytes.size > 28)
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, bytes.copyOfRange(0,12)))
            cipher.updateAAD(aad(owner,path))
            JSONObject(String(cipher.doFinal(bytes.copyOfRange(12,bytes.size)), Charsets.UTF_8))
        }
    }.getOrNull()
    @Synchronized fun wipe() { runCatching { writableDatabase.delete("pages", null, null) } }
}
