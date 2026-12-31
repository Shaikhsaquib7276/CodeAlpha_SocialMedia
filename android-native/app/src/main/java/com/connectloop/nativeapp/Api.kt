package com.connectloop.nativeapp

import android.content.Context
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.*
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import org.json.JSONArray
import java.util.concurrent.TimeUnit
import io.socket.client.IO
import io.socket.client.Socket

class Api(context: Context) {
    private val vault = SessionVault(context.applicationContext)
    private val pageCache = PageCache(context.applicationContext)
    private val cookies = mutableMapOf<String, Cookie>().apply { vault.load()?.let { put(it.name, it) } }
    private val client = OkHttpClient.Builder()
        .followRedirects(false).followSslRedirects(false)
        .callTimeout(60, TimeUnit.SECONDS)
        .cookieJar(object : CookieJar {
            @Synchronized override fun saveFromResponse(url: HttpUrl, values: List<Cookie>) {
                values.filter { it.name == "cl.sid" && it.secure && it.httpOnly }.forEach {
                    if (it.expiresAt <= System.currentTimeMillis()) cookies.remove(it.name) else cookies[it.name] = it
                    vault.save(cookies[it.name])
                }
            }
            @Synchronized override fun loadForRequest(url: HttpUrl): List<Cookie> =
                cookies.values.filter { it.expiresAt > System.currentTimeMillis() && it.matches(url) }
        }).build()
    @Volatile private var csrf = ""
    private val callClient = client.newBuilder().callTimeout(12, TimeUnit.SECONDS).build()
    suspend fun request(path: String, method: String = "GET", body: JSONObject? = null): JSONObject =
        withContext(Dispatchers.IO) {
            require(path.startsWith("/") && !path.startsWith("//"))
            val b = Request.Builder().url("https://connectloop.onrender.com/api/v1" + path)
                .header("Accept", "application/json")
            if (method != "GET") b.header("X-CSRF-Token", csrf)
            val payload = if (method == "GET" || (method == "DELETE" && body == null)) null else
                (body ?: JSONObject()).toString().toRequestBody("application/json".toMediaType())
            val transport = if (path == "/calls" || path.startsWith("/calls/")) callClient else client
            transport.newCall(b.method(method, payload).build()).execute().use { response ->
                val raw = response.body?.string().orEmpty()
                val data = runCatching { JSONObject(raw) }.getOrElse { JSONObject() }
                if (!response.isSuccessful) throw ApiException(response.code, data.optString("error", "Request failed (" + response.code + ")."))
                if (data.has("csrf")) csrf = data.getString("csrf")
                data
            }
        }
    suspend fun uploadImage(context: android.content.Context, uri: android.net.Uri): String = withContext(Dispatchers.IO) {
        val type = context.contentResolver.getType(uri)
        require(type in listOf("image/jpeg", "image/png", "image/webp")) { "Choose JPEG, PNG or WebP." }
        val bytes = context.contentResolver.openInputStream(uri)?.use { input ->
            val output = java.io.ByteArrayOutputStream()
            val buffer = ByteArray(8192)
            var total = 0
            while (true) { val n = input.read(buffer); if (n < 0) break; total += n; require(total <= 8 * 1024 * 1024) { "Image exceeds 8 MB." }; output.write(buffer, 0, n) }
            output.toByteArray()
        } ?: error("Cannot open image.")
        val request = Request.Builder().url("https://connectloop.onrender.com/api/v1/media")
            .header("X-CSRF-Token", csrf).post(bytes.toRequestBody(type!!.toMediaType())).build()
        client.newCall(request).execute().use { response ->
            val data = JSONObject(response.body?.string().orEmpty())
            if (!response.isSuccessful) throw ApiException(response.code, data.optString("error", "Upload failed."))
            data.getString("id")
        }
    }
    suspend fun image(path: String): android.graphics.Bitmap? = withContext(Dispatchers.IO) {
        require(path.startsWith("/posts/") || path.startsWith("/conversations/") || Regex("^/users/[a-fA-F0-9]{24}/profile-media/(avatar|cover)(\\?v=[A-Za-z0-9_.:%+\\-]*)?$").matches(path) || Regex("^/stories/[a-fA-F0-9]{24}/media$").matches(path))
        client.newCall(Request.Builder().url("https://connectloop.onrender.com/api/v1" + path).build()).execute().use { response ->
            if (!response.isSuccessful) return@use null
            val body = response.body ?: return@use null
            val max = 8L * 1024 * 1024
            if (body.contentLength() > max) return@use null
            val source = body.source()
            val buffer = okio.Buffer()
            while (buffer.size <= max) {
                val read = source.read(buffer, minOf(8192L, max + 1 - buffer.size))
                if (read == -1L) break
                if (buffer.size > max) return@use null
            }
            val bytes = buffer.readByteArray()
            val bounds = android.graphics.BitmapFactory.Options().apply { inJustDecodeBounds = true }
            android.graphics.BitmapFactory.decodeByteArray(bytes,0,bytes.size,bounds)
            if (bounds.outWidth <= 0 || bounds.outHeight <= 0 || bounds.outWidth.toLong() * bounds.outHeight > 20_000_000L) return@use null
            val options = android.graphics.BitmapFactory.Options().apply {
                inSampleSize = 1
                while (maxOf(bounds.outWidth,bounds.outHeight) / inSampleSize > 1024) inSampleSize *= 2
            }
            android.graphics.BitmapFactory.decodeByteArray(bytes,0,bytes.size,options)
        }
    }
    fun realtime(event: (String) -> Unit): Socket? {
        if (csrf.isBlank()) return null
        return runCatching {
            val options = IO.Options.builder().setAuth(mapOf<String, String>("csrf" to csrf))
                .setForceNew(true).setReconnection(true).build().apply { callFactory = client; webSocketFactory = client }
            IO.socket(java.net.URI.create("https://connectloop.onrender.com"), options).apply {
                on(Socket.EVENT_CONNECT) { event("connected") }
                on(Socket.EVENT_DISCONNECT) { event("disconnected") }
                on(Socket.EVENT_CONNECT_ERROR) { event("disconnected") }
                on("refresh") { event("refresh") }
            }
        }.getOrNull()
    }
    suspend fun uploadVideo(context: android.content.Context, uri: android.net.Uri): String = withContext(Dispatchers.IO) {
        val type = context.contentResolver.getType(uri)
        require(type in listOf("video/mp4", "video/webm")) { "Choose MP4 or WebM." }
        val temp = java.io.File.createTempFile("upload", ".video", context.cacheDir)
        try {
            context.contentResolver.openInputStream(uri)?.use { input -> temp.outputStream().use { output ->
                val buffer = ByteArray(8192); var total = 0L
                while (true) { val n = input.read(buffer); if (n < 0) break; total += n; require(total <= 30L * 1024 * 1024) { "Video too large." }; output.write(buffer, 0, n) }
            } } ?: error("Cannot open video.")
            require(temp.length() > 0) { "Empty video." }
            val body = object : RequestBody() {
                override fun contentType() = type!!.toMediaType()
                override fun contentLength() = temp.length()
                override fun writeTo(sink: okio.BufferedSink) { temp.inputStream().use { input -> val buffer = ByteArray(8192); while (true) { val n = input.read(buffer); if (n < 0) break; sink.write(buffer, 0, n) } } }
            }
            val req = Request.Builder().url("https://connectloop.onrender.com/api/v1/videos").header("X-CSRF-Token", csrf).post(body).build()
            client.newBuilder().callTimeout(180, TimeUnit.SECONDS).build().newCall(req).execute().use { response ->
                val data = runCatching { JSONObject(response.body?.string().orEmpty()) }.getOrElse { JSONObject() }
                if (!response.isSuccessful) throw ApiException(response.code, data.optString("error", "Video upload failed."))
                data.getString("id")
            }
        } finally { temp.delete() }
    }
    internal fun mediaClient(): OkHttpClient = client
    suspend fun cachedPage(owner: String, path: String): Pair<JSONObject, Boolean> {
        require(owner.isNotBlank())
        require(path.startsWith("/feed?") || path == "/conversations" || path.matches(Regex("/conversations/[a-fA-F0-9]{24}/messages")))
        return try {
            val fresh = request(path)
            withContext(Dispatchers.IO) { pageCache.save(owner,path,fresh) }
            fresh to false
        } catch (e: java.io.IOException) {
            val cached = withContext(Dispatchers.IO) { pageCache.read(owner,path) } ?: throw e
            cached to true
        }
    }
    suspend fun enqueueText(owner: String, thread: String, text: String): JSONObject = withContext(Dispatchers.IO) {
        val id = java.util.UUID.randomUUID().toString()
        pageCache.enqueue(owner,thread,id,text)
        json("clientId" to id,"text" to text)
    }
    suspend fun pendingText(owner: String, thread: String) = withContext(Dispatchers.IO) { pageCache.pending(owner,thread) }
    suspend fun removePendingText(owner: String, id: String) = withContext(Dispatchers.IO) { pageCache.removePending(owner,id) }
    suspend fun sendPendingText(owner: String, thread: String, item: JSONObject) {
        request("/conversations/$thread/messages","POST",item)
        removePendingText(owner,item.getString("clientId"))
    }
    suspend fun session() = request("/auth/session")
    suspend fun clearSession() = withContext(Dispatchers.IO) { cookies.clear(); vault.clear(); pageCache.wipe(); csrf = "" }
}
class ApiException(val status: Int, message: String) : Exception(message)
fun json(vararg pairs: Pair<String, Any>): JSONObject = JSONObject().apply { pairs.forEach { put(it.first, it.second) } }
fun JSONObject.items(): List<JSONObject> {
    val array = optJSONArray("items") ?: JSONArray()
    return (0 until array.length()).mapNotNull { array.optJSONObject(it) }
}
