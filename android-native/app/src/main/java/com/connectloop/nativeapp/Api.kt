package com.connectloop.nativeapp

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.*
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import org.json.JSONArray
import java.util.concurrent.TimeUnit

class Api {
    private val cookies = mutableMapOf<String, Cookie>()
    private val client = OkHttpClient.Builder()
        .followRedirects(false).followSslRedirects(false)
        .callTimeout(60, TimeUnit.SECONDS)
        .cookieJar(object : CookieJar {
            @Synchronized override fun saveFromResponse(url: HttpUrl, values: List<Cookie>) {
                values.forEach { if (it.expiresAt <= System.currentTimeMillis()) cookies.remove(it.name) else cookies[it.name] = it }
            }
            @Synchronized override fun loadForRequest(url: HttpUrl): List<Cookie> =
                cookies.values.filter { it.expiresAt > System.currentTimeMillis() && it.matches(url) }
        }).build()
    private var csrf = ""
    suspend fun request(path: String, method: String = "GET", body: JSONObject? = null): JSONObject =
        withContext(Dispatchers.IO) {
            require(path.startsWith("/") && !path.startsWith("//"))
            val b = Request.Builder().url("https://connectloop.onrender.com/api/v1" + path)
                .header("Accept", "application/json")
            if (method != "GET") b.header("X-CSRF-Token", csrf)
            val payload = if (method == "GET" || method == "DELETE") null else
                (body ?: JSONObject()).toString().toRequestBody("application/json".toMediaType())
            client.newCall(b.method(method, payload).build()).execute().use { response ->
                val raw = response.body?.string().orEmpty()
                val data = runCatching { JSONObject(raw) }.getOrElse { JSONObject() }
                if (!response.isSuccessful) error(data.optString("error", "Request failed (" + response.code + ")."))
                if (data.has("csrf")) csrf = data.getString("csrf")
                data
            }
        }
    suspend fun session() = request("/auth/session")
}
fun json(vararg pairs: Pair<String, Any>): JSONObject = JSONObject().apply { pairs.forEach { put(it.first, it.second) } }
fun JSONObject.items(): List<JSONObject> {
    val array = optJSONArray("items") ?: JSONArray()
    return (0 until array.length()).mapNotNull { array.optJSONObject(it) }
}
