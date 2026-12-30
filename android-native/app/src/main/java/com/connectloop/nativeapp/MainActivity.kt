package com.connectloop.nativeapp

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.Alignment
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import java.util.UUID

class MainActivity : ComponentActivity() {
    private val api by lazy { Api(applicationContext) }
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            MaterialTheme(colorScheme = lightColorScheme(primary = Color(0xFF087F69), secondary = Color(0xFF126B60))) {
                ConnectLoop(api)
            }
        }
    }
}
@Composable
fun ConnectLoop(api: Api) {
    val scope = rememberCoroutineScope()
    var user by remember { mutableStateOf<JSONObject?>(null) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf("") }
    var info by remember { mutableStateOf("") }
    var mode by remember { mutableStateOf("Login") }
    var resetLink by remember { mutableStateOf("") }
    var starting by remember { mutableStateOf(true) }
    var confirmPassword by remember { mutableStateOf("") }
    var email by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var username by remember { mutableStateOf("") }
    var displayName by remember { mutableStateOf("") }
    var tab by remember { mutableStateOf("Feed") }
    var rows by remember { mutableStateOf(emptyList<JSONObject>()) }
    var thread by remember { mutableStateOf<JSONObject?>(null) }
    var draft by remember { mutableStateOf("") }
    var query by remember { mutableStateOf("") }
    fun run(block: suspend () -> Unit) {
        if (busy) return
        busy = true; error = ""; info = ""
        scope.launch {
            try { block() } catch (e: CancellationException) { throw e }
            catch (e: Exception) {
                if (e is ApiException && e.status == 401 && user != null) {
                    api.clearSession(); user = null; rows = emptyList(); thread = null; draft = ""; password = ""; mode = "Login"
                }
                error = e.message ?: "Connection failed. Try again."
            }
            finally { busy = false }
        }
    }
    suspend fun load() {
        val id = thread?.optString("id")
        rows = when {
            id != null -> api.request("/conversations/$id/messages").items().reversed()
            tab == "Feed" -> api.request("/feed").items()
            tab == "Chats" -> api.request("/conversations").items()
            tab == "People" -> api.request("/users?q=" + java.net.URLEncoder.encode(query, "UTF-8")).items()
            else -> emptyList()
        }
    }
    BackHandler(enabled = thread != null && !busy) { thread = null; draft = ""; rows = emptyList(); run { load() } }
    LaunchedEffect(Unit) { run { try { user = api.session().optJSONObject("user"); if (user != null) load() } finally { starting = false } } }
    Surface(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize().safeDrawingPadding().imePadding().padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text("ConnectLoop", style = MaterialTheme.typography.headlineMedium, color = MaterialTheme.colorScheme.primary)
            if (busy) LinearProgressIndicator(Modifier.fillMaxWidth())
            if (error.isNotEmpty()) Text(error, color = MaterialTheme.colorScheme.error)
            if (info.isNotEmpty()) Text(info)
            if (starting) {
                Text("Connecting securely…")
            } else if (user == null) {
                Column(Modifier.weight(1f).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(mode, style = MaterialTheme.typography.headlineSmall)
                if (mode == "Register") {
                    OutlinedTextField(displayName, { displayName = it }, label = { Text("Display name") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                    OutlinedTextField(username, { username = it }, label = { Text("Username") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                }
                if (mode == "Reset") OutlinedTextField(resetLink, { resetLink = it }, label = { Text("Paste recovery link or token") }, modifier = Modifier.fillMaxWidth())
                if (mode != "Reset") OutlinedTextField(email, { email = it }, label = { Text("Email") }, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email), singleLine = true, modifier = Modifier.fillMaxWidth())
                if (mode != "Forgot") OutlinedTextField(password, { password = it }, label = { Text("Password") }, visualTransformation = PasswordVisualTransformation(), singleLine = true, modifier = Modifier.fillMaxWidth())
                if (mode == "Register" || mode == "Reset") OutlinedTextField(confirmPassword, { confirmPassword = it }, label = { Text("Confirm password (12+ characters)") }, visualTransformation = PasswordVisualTransformation(), singleLine = true, modifier = Modifier.fillMaxWidth())
                Button(enabled = !busy && (if (mode == "Reset") resetLink.isNotBlank() else email.isNotBlank()), modifier = Modifier.fillMaxWidth(), onClick = {
                    run {
                        if (mode == "Register" || mode == "Reset") {
                            require(password.length >= 12 && password.toByteArray().size <= 72) { "Use at least 12 characters and at most 72 bytes." }
                            require(password == confirmPassword) { "Passwords do not match." }
                        }
                        api.session()
                        if (mode == "Reset") {
                            val token = resetLink.trim().substringAfter("#reset=", resetLink.trim())
                            require(Regex("[a-f0-9]{64}").matches(token)) { "Invalid recovery link or token." }
                            api.request("/auth/reset", "POST", json("token" to token, "password" to password))
                            api.clearSession(); resetLink = ""; password = ""; confirmPassword = ""; mode = "Login"; info = "Password updated. Sign in again."
                        } else if (mode == "Forgot") {
                            api.request("/auth/forgot", "POST", json("email" to email.trim()))
                            info = "If eligible, a recovery email will be sent."
                        } else {
                            val payload = json("email" to email.trim(), "password" to password)
                            if (mode == "Register") { payload.put("username", username.trim()); payload.put("displayName", displayName.trim()) }
                            user = api.request(if (mode == "Register") "/auth/register" else "/auth/login", "POST", payload).optJSONObject("user")
                            password = ""; confirmPassword = ""; tab = "Feed"; load()
                        }
                    }
                }) { Text(if (mode == "Forgot") "Send reset email" else mode) }
                Row { listOf("Login", "Register", "Forgot", "Reset").filter { it != mode }.forEach { target ->
                    TextButton(enabled = !busy, onClick = { mode = target; password = ""; confirmPassword = ""; resetLink = ""; error = ""; info = "" }) { Text(target) }
                } }
                }
            } else {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    Text(thread?.optJSONObject("other")?.optString("displayName") ?: tab, style = MaterialTheme.typography.titleLarge)
                    TextButton(enabled = !busy, onClick = { run { load() } }) { Text("Refresh") }
                }
                if (thread != null) {
                    TextButton(enabled = !busy, onClick = { thread = null; rows = emptyList(); draft = ""; run { load() } }) { Text("Back to chats") }
                } else {
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        listOf("Feed", "Chats", "People", "Profile").forEach { target ->
                            TextButton(enabled = !busy && tab != target, onClick = { tab = target; rows = emptyList(); draft = ""; run { load() } }) { Text(target) }
                        }
                    }
                }
                if (tab == "People" && thread == null) {
                    OutlinedTextField(query, { query = it }, label = { Text("Search people") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                    Button(enabled = !busy, onClick = { run { load() } }) { Text("Search") }
                }
                if (tab == "Profile" && thread == null) {
                    Text(user!!.optString("displayName"), style = MaterialTheme.typography.headlineSmall)
                    Text("@" + user!!.optString("username"))
                    Text(user!!.optString("bio"))
                    Button(enabled = !busy, onClick = { run { api.request("/auth/logout", "POST"); api.clearSession(); user = null; rows = emptyList(); draft = ""; email = ""; password = ""; mode = "Login" } }) { Text("Log out") }
                } else {
                    LazyColumn(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        if (rows.isEmpty()) item { Text("Nothing to show yet.") }
                        items(rows) { item ->
                            val currentThread = thread
                            if (currentThread != null) {
                                val mine = item.optString("senderId") == user?.optString("id")
                                Row(Modifier.fillMaxWidth(), horizontalArrangement = if (mine) Arrangement.End else Arrangement.Start) {
                                    Card { Column(Modifier.widthIn(max = 280.dp).padding(12.dp)) {
                                        Text(if (item.optBoolean("deleted")) "Message removed" else item.optString("text").ifBlank { if (item.optBoolean("hasImage")) "[Image]" else "" })
                                        if (mine && !item.optBoolean("deleted")) Text(if (item.optBoolean("read")) "Seen" else "Sent", style = MaterialTheme.typography.labelSmall)
                                    } }
                                }
                            } else {
                                Card(Modifier.fillMaxWidth()) { Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                    when (tab) {
                                        "Feed" -> {
                                            Text(item.optJSONObject("author")?.optString("displayName").orEmpty(), style = MaterialTheme.typography.titleMedium)
                                            Text(item.optString("text"))
                                            if ((item.optJSONArray("mediaIds")?.length() ?: 0) > 0 || item.optBoolean("hasVideo")) Text("Media preview not yet supported")
                                            TextButton(enabled = !busy, onClick = { run { api.request("/posts/" + item.getString("id") + "/likes", if (item.optBoolean("liked")) "DELETE" else "PUT"); load() } }) { Text((if (item.optBoolean("liked")) "Unlike" else "Like") + " · " + item.optInt("likes")) }
                                        }
                                        "Chats" -> {
                                            Text(item.optJSONObject("other")?.optString("displayName").orEmpty(), style = MaterialTheme.typography.titleMedium)
                                            Text(item.optJSONObject("latest")?.optString("text").orEmpty() + if (item.optInt("unread") > 0) " · " + item.optInt("unread") + " unread" else "")
                                            TextButton(enabled = !busy, onClick = { thread = item; rows = emptyList(); run { load(); rows.lastOrNull { it.optString("senderId") != user?.optString("id") && !it.optBoolean("deleted") }?.let { api.request("/conversations/" + item.getString("id") + "/seen", "PUT", json("messageId" to it.getString("id"))) } } }) { Text("Open chat") }
                                        }
                                        "People" -> {
                                            Text(item.optString("displayName"), style = MaterialTheme.typography.titleMedium)
                                            Text("@" + item.optString("username"))
                                            TextButton(enabled = !busy, onClick = { run { val c = api.request("/conversations", "POST", json("userId" to item.getString("id"))); thread = json("id" to c.getString("id"), "other" to item); tab = "Chats"; rows = emptyList(); load() } }) { Text("Message") }
                                        }
                                    }
                                } }
                            }
                        }
                    }
                    if (thread != null || tab == "Feed") {
                        OutlinedTextField(draft, { draft = it }, label = { Text(if (thread != null) "Message" else "Write a post") }, modifier = Modifier.fillMaxWidth())
                        Button(enabled = !busy && draft.isNotBlank() && draft.length <= 2000, onClick = {
                            run {
                                val id = thread?.optString("id")
                                if (id != null) api.request("/conversations/$id/messages", "POST", json("clientId" to UUID.randomUUID().toString(), "text" to draft.trim()))
                                else api.request("/posts", "POST", json("text" to draft.trim(), "visibility" to "public"))
                                draft = ""; load()
                            }
                        }) { Text(if (thread != null) "Send" else "Post publicly") }
                    }
                }
            }
        }
    }
}
