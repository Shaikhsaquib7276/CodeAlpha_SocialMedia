package com.connectloop.nativeapp

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.border
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.foundation.pager.VerticalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.material.icons.filled.*
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.sp
import androidx.compose.foundation.Image
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import android.net.Uri
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.delay
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import io.socket.client.Socket
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.collect
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateContentSize
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.Email
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.ArrowBack
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Send
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.horizontalScroll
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
            val prefs = remember { getSharedPreferences("appearance", MODE_PRIVATE) }
            var appearance by remember { mutableStateOf(prefs.getString("theme", "System") ?: "System") }
            val dark = when (appearance) { "Dark" -> true; "Light" -> false; else -> isSystemInDarkTheme() }
            LoopTheme(dark) {
                ConnectLoop(api, appearance) { appearance = it; prefs.edit().putString("theme", it).apply() }
            }
        }
    }
}
@Composable
fun ConnectLoop(api: Api, appearance: String, onAppearance: (String) -> Unit) {
    val scope = rememberCoroutineScope()
    var user by remember { mutableStateOf<JSONObject?>(null) }
    var busy by remember { mutableStateOf(false) }
    var cachedContent by remember { mutableStateOf(false) }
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
    var pendingTexts by remember { mutableStateOf(emptyList<JSONObject>()) }
    var imageSendId by remember { mutableStateOf(UUID.randomUUID().toString()) }
    var uploadedImageId by remember { mutableStateOf<String?>(null) }
    var query by remember { mutableStateOf("") }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    var foreground by remember { mutableStateOf(lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) }
    DisposableEffect(lifecycle) {
        val observer = LifecycleEventObserver { _, _ -> foreground = lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED) }
        lifecycle.addObserver(observer)
        onDispose { lifecycle.removeObserver(observer) }
    }
    var connected by remember { mutableStateOf(false) }
    var refreshPending by remember { mutableStateOf(false) }
    val events = remember { MutableSharedFlow<String>(extraBufferCapacity = 16) }
    var activity by remember { mutableStateOf(JSONObject()) }
    var shareActivity by remember { mutableStateOf(false) }
    var markRead by remember { mutableStateOf(false) }
    var ownSeen by remember { mutableStateOf("") }
    val activityId = remember { UUID.randomUUID().toString() }
    var unreadChats by remember { mutableStateOf(0) }
    var commentPost by remember { mutableStateOf<JSONObject?>(null) }
    var comments by remember { mutableStateOf(emptyList<JSONObject>()) }
    var commentText by remember { mutableStateOf("") }
    var editingPost by remember { mutableStateOf<JSONObject?>(null) }
    var deletePost by remember { mutableStateOf<JSONObject?>(null) }
    var visibility by remember { mutableStateOf("public") }
    var feedMode by remember { mutableStateOf("discover") }
    var composing by remember { mutableStateOf(false) }
    var stories by remember { mutableStateOf(emptyList<JSONObject>()) }
    var viewingStory by remember { mutableStateOf<JSONObject?>(null) }
    var storyComposer by remember { mutableStateOf(false) }
    var storyText by remember { mutableStateOf("") }
    var storyPhoto by remember { mutableStateOf<Uri?>(null) }
    var explorePosts by remember { mutableStateOf(emptyList<JSONObject>()) }
    var selectedPost by remember { mutableStateOf<JSONObject?>(null) }
    var unreadOnly by remember { mutableStateOf(false) }
    var activityFilter by remember { mutableStateOf("All") }
    var profileFilter by remember { mutableStateOf("Posts") }
    var passwordVisible by remember { mutableStateOf(false) }
    var callHistory by remember { mutableStateOf(emptyList<JSONObject>()) }
    var historyContacts by remember { mutableStateOf(emptyList<JSONObject>()) }
    var photoSlot by remember { mutableStateOf<String?>(null) }
    var chatOptions by remember { mutableStateOf(false) }
    var profileStats by remember { mutableStateOf<JSONObject?>(null) }
    var profilePosts by remember { mutableStateOf(emptyList<JSONObject>()) }
    var chatSearch by remember { mutableStateOf("") }
    var nextCursor by remember { mutableStateOf<String?>(null) }
    var photo by remember { mutableStateOf<Uri?>(null) }
    var video by remember { mutableStateOf<Uri?>(null) }
    var playingPost by remember { mutableStateOf<String?>(null) }
    var editProfile by remember { mutableStateOf(false) }
    var profileName by remember { mutableStateOf("") }
    var profileBio by remember { mutableStateOf("") }
    var privateProfile by remember { mutableStateOf(false) }
    val context = LocalContext.current
    val pushPrefs = remember { context.getSharedPreferences("push_preferences", android.content.Context.MODE_PRIVATE) }
    var pushEnabled by remember { mutableStateOf(pushPrefs.getBoolean("enabled", false)) }
    var pushStatus by remember { mutableStateOf("") }
    val notificationPermission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted -> if (granted) { pushEnabled = true; pushPrefs.edit().putBoolean("enabled", true).apply() } else pushStatus = "Notification permission denied." }
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { if (it != null) { photo = it; video = null; imageSendId = UUID.randomUUID().toString(); uploadedImageId = null } }
    val videoPicker = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { if (it != null) { video = it; photo = null } }
    val storyPicker = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { storyPhoto = it }
    var profilePhoto by remember { mutableStateOf<Uri?>(null) }
    val profilePicker = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { profilePhoto = it }
    val listState = rememberLazyListState()
    var lastThread by remember { mutableStateOf("") }
    LaunchedEffect(thread?.optString("id"), rows.size) {
        val id = thread?.optString("id").orEmpty()
        if(id.isNotEmpty() && rows.isNotEmpty()) {
            val lastVisible = listState.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: 0
            if(lastThread != id || lastVisible >= rows.lastIndex - 2) listState.scrollToItem(rows.lastIndex)
            lastThread = id
        } else lastThread = ""
    }
    LaunchedEffect(tab, thread?.optString("id")) { if(thread == null) listState.scrollToItem(0) }
    fun run(block: suspend () -> Unit) {
        if (busy) return
        busy = true; error = ""; info = ""
        scope.launch {
            try { block() } catch (e: CancellationException) { throw e }
            catch (e: Exception) {
                if (e is ApiException && e.status == 401 && user != null) {
                    MeshRuntime.stop(context); MeshStore(context).setGateway(false); CallRuntime.endForLogout(); api.clearSession(); cachedContent = false; user = null; rows = emptyList(); thread = null; draft = ""; password = ""; mode = "Login"
                }
                error = e.message ?: "Connection failed. Try again."
            }
            finally { busy = false }
        }
    }
    LaunchedEffect(user?.optString("id"), thread?.optString("id")) {
        pendingTexts = emptyList()
        imageSendId = UUID.randomUUID().toString(); uploadedImageId = null
        val owner = user?.optString("id") ?: return@LaunchedEffect
        val id = thread?.optString("id") ?: return@LaunchedEffect
        try { pendingTexts = api.pendingText(owner,id) } catch (e: CancellationException) { throw e } catch (_: Exception) { error = "Pending messages could not be read." }
    }
    suspend fun load() {
        val id = thread?.optString("id")
        val path = when {
            id != null -> "/conversations/$id/messages"
            tab == "Feed" -> "/feed?mode=$feedMode"
            tab == "Chats" -> "/conversations"
            else -> null
        }
        if (path != null) {
            val owner = user?.optString("id") ?: return
            val (page, cached) = api.cachedPage(owner,path)
            cachedContent = cached
            if (id != null) {
                ownSeen = page.optString("ownLastSeenId").takeUnless { it == "null" }.orEmpty()
                rows = page.items().reversed()
            } else {
                if (tab == "Feed") { nextCursor = page.optString("nextCursor").takeIf { it.isNotBlank() && it != "null" && !cached }; if(!cached) try { stories = api.request("/stories").items() } catch(e:CancellationException){throw e} catch(_:Exception){} }
                rows = page.items()
            }
        } else {
            cachedContent = false
            rows = when(tab) {
                "Profile" -> { val id = user!!.getString("id"); profileStats = api.request("/users/$id"); profilePosts = api.request("/users/$id/posts").items(); stories=api.request("/stories").items(); emptyList() }
                "Activity" -> api.request("/notifications").items()
                "People" -> { val encoded=java.net.URLEncoder.encode(query.trim(),"UTF-8"); val people=api.request("/users?q=$encoded").items(); explorePosts = if(query.isBlank()) api.request("/feed?mode=discover").items() else api.request("/discover/posts?q=$encoded").items(); people }
                "Calls" -> { historyContacts = api.request("/conversations").items(); callHistory = api.request("/calls/history").items(); emptyList() }
                else -> emptyList()
            }
        }
    }
    LaunchedEffect(user?.optString("id")) { if(user==null){ stories=emptyList();profilePosts=emptyList();profileStats=null;explorePosts=emptyList();callHistory=emptyList();historyContacts=emptyList();viewingStory=null;selectedPost=null;storyPhoto=null;storyText="";storyComposer=false;composing=false;pendingTexts=emptyList();chatSearch="";query="" } }
    LaunchedEffect(profilePhoto) {
        val uri=profilePhoto ?: return@LaunchedEffect
        val slot=photoSlot ?: return@LaunchedEffect
        profilePhoto=null
        run { user=api.request("/profile-media","PUT",json("slot" to slot,"mediaId" to api.uploadImage(context,uri))).optJSONObject("user"); load() }
    }
    BackHandler(enabled = (composing || tab == "Settings" || tab == "Calls") && !busy && thread == null) {
        if(composing) { composing=false; editingPost=null; draft=""; photo=null; video=null } else { tab=if(tab=="Settings") "Profile" else "Chats"; run { load() } }
    }
    BackHandler(enabled = thread != null && !busy) { thread = null; draft = ""; photo = null; video = null; editingPost = null; rows = emptyList(); run { load() } }
    LaunchedEffect(Unit) { run { try { user = api.session().optJSONObject("user"); if (user != null) load() } finally { starting = false } } }
    DisposableEffect(user?.optString("id"), foreground) {
        val socket = if (user != null && foreground) api.realtime { events.tryEmit(it) } else null
        socket?.connect()
        onDispose { socket?.off(); socket?.disconnect(); connected = false }
    }
    LaunchedEffect(user?.optString("id"), foreground, pushEnabled) {
        if (user != null && foreground && pushEnabled) {
            try { PushSupport.register(context, api); pushStatus = "Device registered for push." } catch (e: CancellationException) { throw e } catch (e: Exception) { pushStatus = e.message ?: "Push unavailable." }
        }
    }
    LaunchedEffect(events) {
        events.collect { event ->
            when (event) {
                "connected" -> { connected = true; refreshPending = true }
                "disconnected" -> connected = false
                "refresh" -> refreshPending = true
            }
        }
    }
    LaunchedEffect(refreshPending, busy, foreground, tab) {
        if (refreshPending && !busy && foreground && user != null) {
            refreshPending = false
            run {
                if (tab == "Chats" || tab == "Activity") load()
                unreadChats = api.request("/push/unread").optInt("directChats")
            }
        }
    }
    LaunchedEffect(user?.optString("id"), foreground, connected) {
        if (user != null && foreground) {
            while (true) {
                delay(if (connected) 30000 else 8000)
                refreshPending = true
            }
        }
    }
    LaunchedEffect(thread?.optString("id"), foreground, shareActivity) {
        val id = thread?.optString("id") ?: return@LaunchedEffect
        activity = JSONObject()
        if (!foreground) return@LaunchedEffect
        while (true) {
            try {
                if (shareActivity) api.request("/conversations/$id/activity", "PUT", json("clientId" to activityId, "typing" to draft.isNotBlank()))
                activity = api.request("/conversations/$id/activity")
            } catch (e: CancellationException) { throw e } catch (_: Exception) { activity = JSONObject() }
            delay(4000)
        }
    }
    LaunchedEffect(thread?.optString("id"), rows, foreground, listState.layoutInfo.visibleItemsInfo.lastOrNull()?.index) {
        val id = thread?.optString("id") ?: return@LaunchedEffect
        if (cachedContent || !foreground || rows.isEmpty() || listState.layoutInfo.visibleItemsInfo.lastOrNull()?.index != rows.lastIndex) return@LaunchedEffect
        val latest = rows.lastOrNull { it.optString("senderId") != user?.optString("id") && !it.optBoolean("deleted") }?.optString("id") ?: return@LaunchedEffect
        if (latest <= ownSeen) return@LaunchedEffect
        try {
            api.request("/conversations/$id/seen", "PUT", json("messageId" to latest))
            ownSeen = latest
            unreadChats = api.request("/push/unread").optInt("directChats")
        } catch (e: CancellationException) { throw e } catch (_: Exception) {}
    }
    if (storyComposer && user != null) AlertDialog(onDismissRequest={if(!busy) storyComposer=false},title={Text("Create story")},text={
        Column(verticalArrangement=Arrangement.spacedBy(10.dp)) {
            OutlinedTextField(storyText,{storyText=it},placeholder={Text("Share a moment…")},supportingText={Text("${storyText.length}/500")},modifier=Modifier.fillMaxWidth())
            if(storyPhoto!=null) LocalPhotoPreview(storyPhoto!!,Modifier.fillMaxWidth().height(150.dp))
            OutlinedButton(onClick={storyPicker.launch("image/*")}) { Icon(Icons.Default.Image,null); Text("Choose photo") }
            Text("Visible to followers for 24 hours",style=MaterialTheme.typography.labelSmall)
        }
    },confirmButton={TextButton(enabled=!busy && storyText.length<=500 && (storyText.isNotBlank()||storyPhoto!=null),onClick={run{
        val payload=json("text" to storyText.trim(),"visibility" to "followers")
        storyPhoto?.let { payload.put("mediaId",api.uploadImage(context,it)) }
        api.request("/stories","POST",payload); storyComposer=false; storyText=""; storyPhoto=null; stories=api.request("/stories").items()
    }}){Text("Share story")}},dismissButton={TextButton(onClick={storyComposer=false}){Text("Cancel")}})
    viewingStory?.let { story ->
        val id=story.getString("id")
        androidx.compose.ui.window.Dialog(onDismissRequest={viewingStory=null},properties=androidx.compose.ui.window.DialogProperties(usePlatformDefaultWidth=false)) {
            Column(Modifier.fillMaxSize().background(Color(0xFF08141C)).safeDrawingPadding().padding(16.dp),verticalArrangement=Arrangement.spacedBy(12.dp)) {
                Row(verticalAlignment=Alignment.CenterVertically) { PersonAvatar(api,story.optJSONObject("author"),42); Spacer(Modifier.width(10.dp)); Text(story.optJSONObject("author")?.optString("displayName").orEmpty(),color=Color.White,modifier=Modifier.weight(1f)); IconButton(onClick={viewingStory=null}){Icon(Icons.Default.Close,"Close story",tint=Color.White)} }
                Box(Modifier.weight(1f).fillMaxWidth(),contentAlignment=Alignment.Center) {
                    if(story.optBoolean("hasMedia")) RemoteImage(api,"/stories/$id/media",Modifier.fillMaxSize(),ContentScale.Fit)
                    else Text(story.optString("text"),color=Color.White,style=MaterialTheme.typography.headlineMedium)
                }
                if(story.optBoolean("hasMedia")) Text(story.optString("text"),color=Color.White)
                if(story.optJSONObject("author")?.optString("id")==user?.optString("id")) Row {
                    TextButton(enabled=!busy,onClick={run { api.request("/stories/$id","PATCH",json("highlight" to !story.optBoolean("highlight"))); viewingStory=null; stories=api.request("/stories").items() }}){Text(if(story.optBoolean("highlight")) "Remove highlight" else "Highlight")}
                }
                Row(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.SpaceBetween) {
                    val index=stories.indexOfFirst{it.optString("id")==id}
                    TextButton(enabled=index>0,onClick={viewingStory=stories[index-1]}){Text("Previous")}
                    TextButton(enabled=index>=0 && index<stories.lastIndex,onClick={viewingStory=stories[index+1]}){Text("Next")}
                }
            }
        }
        LaunchedEffect(id){try{api.request("/stories/$id/view","PUT")}catch(e:CancellationException){throw e}catch(_:Exception){}}
    }
    selectedPost?.let { post -> AlertDialog(onDismissRequest={selectedPost=null},title={Text(post.optJSONObject("author")?.optString("displayName").orEmpty())},text={
        Column(Modifier.verticalScroll(rememberScrollState())) { PostMedia(api,post){playingPost=post.getString("id")}; Text(post.optString("text")); Text("${post.optInt("likes")} likes · ${post.optInt("comments")} comments",style=MaterialTheme.typography.labelSmall) }
    },confirmButton={TextButton(onClick={selectedPost=null}){Text("Close")}}) }
    if (playingPost != null) {
        val postId = playingPost!!
        AlertDialog(onDismissRequest = { playingPost = null }, title = { Text("Video") }, text = {
            NativeVideo(api, postId, foreground)
        }, confirmButton = { TextButton(onClick = { playingPost = null }) { Text("Close") } })
    }
    if (commentPost != null) AlertDialog(onDismissRequest = { if (!busy) commentPost = null }, title = { Text("Comments") }, text = {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            LazyColumn(Modifier.heightIn(max = 240.dp)) { items(comments) { c -> Text((c.optJSONObject("author")?.optString("displayName") ?: "") + ": " + c.optString("text"), Modifier.padding(vertical = 6.dp)) } }
            OutlinedTextField(commentText, { commentText = it }, label = { Text("Write a comment") })
        }
    }, confirmButton = { TextButton(enabled = !busy && commentText.isNotBlank() && commentText.length <= 500, onClick = { run {
        val id = commentPost?.getString("id") ?: return@run
        api.request("/posts/$id/comments", "POST", json("text" to commentText.trim()))
        commentText = ""; comments = api.request("/posts/$id/comments").items(); load()
    } }) { Text("Send") } }, dismissButton = { TextButton(enabled = !busy, onClick = { commentPost = null }) { Text("Close") } })
    if (deletePost != null) AlertDialog(onDismissRequest = { if (!busy) deletePost = null }, title = { Text("Delete post?") }, text = { Text("This removes your post from ConnectLoop.") }, confirmButton = { TextButton(enabled = !busy, onClick = { run { api.request("/posts/" + deletePost!!.getString("id"), "DELETE"); deletePost = null; load() } }) { Text("Delete") } }, dismissButton = { TextButton(enabled = !busy, onClick = { deletePost = null }) { Text("Cancel") } })
    if (editProfile) AlertDialog(onDismissRequest = { if (!busy) editProfile = false }, title = { Text("Edit profile") }, text = {
        Column {
            OutlinedTextField(profileName, { profileName = it }, label = { Text("Display name") })
            OutlinedTextField(profileBio, { profileBio = it }, label = { Text("Bio") })
            Row(verticalAlignment = Alignment.CenterVertically) { Text("Private account", Modifier.weight(1f)); Switch(privateProfile, { privateProfile = it }) }
        }
    }, confirmButton = { TextButton(enabled = !busy && profileName.isNotBlank() && profileName.length <= 60 && profileBio.length <= 300, onClick = { run {
        user = api.request("/auth/profile", "PATCH", json("displayName" to profileName.trim(), "bio" to profileBio.trim(), "privateAccount" to privateProfile)).optJSONObject("user"); editProfile = false
    } }) { Text("Save") } }, dismissButton = { TextButton(enabled = !busy, onClick = { editProfile = false }) { Text("Cancel") } })
    Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
        Column(Modifier.fillMaxSize().background(loopBackdrop()).safeDrawingPadding().imePadding(), verticalArrangement = Arrangement.spacedBy(0.dp)) {
            Column(Modifier.weight(1f).fillMaxWidth().padding(horizontal = 14.dp), verticalArrangement = Arrangement.spacedBy(7.dp)) {
            
            if (busy) LinearProgressIndicator(Modifier.fillMaxWidth().height(2.dp))
            if (cachedContent && user != null) Text("Offline snapshot — text messages can be saved for manual retry.", color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.labelMedium)
            AnimatedVisibility(error.isNotEmpty()) { Surface(color = MaterialTheme.colorScheme.errorContainer, shape = RoundedCornerShape(12.dp)) { Text(error, Modifier.padding(12.dp), color = MaterialTheme.colorScheme.onErrorContainer) } }
            if (info.isNotEmpty()) Text(info)
            if (starting) {
                Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(16.dp)) {
                        LoopBrand(86)
                        Text("ConnectLoop", style = MaterialTheme.typography.headlineLarge, fontWeight = FontWeight.ExtraBold)
                        CircularProgressIndicator(Modifier.size(26.dp), strokeWidth = 2.dp)
                        Text("Your world, connected.", color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
            } else if (user == null) {
                LoopTheme(true) {
                Column(Modifier.weight(1f).fillMaxWidth().background(Color(0xFF08141D)).verticalScroll(rememberScrollState()), horizontalAlignment=Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp)) {
                ReferenceLoginHero()
                TextButton(onClick={context.startActivity(android.content.Intent(context,MeshActivity::class.java))}){Text("LoopMesh · Offline chat")}
                Text(when (mode) { "Login" -> "Welcome Back 👋"; "Register" -> "Create Account"; "Forgot" -> "Recover your account"; else -> "Choose a new password" }, style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.ExtraBold, color=Color.White,textAlign=androidx.compose.ui.text.style.TextAlign.Center)
                Text(if(mode=="Login") "Rejoin your circle, share moments, and stay connected on ConnectLoop." else "Your circle. Your moments. Your ConnectLoop.", color=Color(0xFFB7C6D2),textAlign=androidx.compose.ui.text.style.TextAlign.Center,modifier=Modifier.padding(horizontal=10.dp),fontSize=14.sp)
                Spacer(Modifier.height(8.dp))
                Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(24.dp)).background(Brush.verticalGradient(listOf(Color(0xFF142331),Color(0xFF0A1822)))).border(1.dp,Brush.linearGradient(listOf(Color(0xFF40556A),Color(0xFF22665C),Color(0xFF564278))),RoundedCornerShape(24.dp)).padding(15.dp),verticalArrangement=Arrangement.spacedBy(8.dp)) {
                if (mode == "Register") {
                    OutlinedTextField(displayName, { displayName = it }, label = { Text("Display name") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                    OutlinedTextField(username, { username = it }, label = { Text("Username") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                }
                if (mode == "Reset") OutlinedTextField(resetLink, { resetLink = it }, label = { Text("Paste recovery link or token") }, modifier = Modifier.fillMaxWidth())
                if (mode != "Reset") OutlinedTextField(email, { email = it }, placeholder = { Text("Email address") }, leadingIcon={Icon(Icons.Default.Email,null)}, shape=RoundedCornerShape(18.dp),colors=referenceLoginFieldColors(), keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email), singleLine = true, modifier = Modifier.fillMaxWidth())
                if (mode != "Forgot") OutlinedTextField(password, { password = it }, placeholder = { Text("Password") }, colors=referenceLoginFieldColors(),visualTransformation = if(passwordVisible) androidx.compose.ui.text.input.VisualTransformation.None else PasswordVisualTransformation(), trailingIcon={IconButton(onClick={passwordVisible=!passwordVisible}){Icon(if(passwordVisible) Icons.Default.VisibilityOff else Icons.Default.Visibility,"Toggle password visibility")}}, leadingIcon={Icon(Icons.Default.Lock,null)}, singleLine = true, modifier = Modifier.fillMaxWidth(), shape=RoundedCornerShape(18.dp))
                if (mode == "Register" || mode == "Reset") OutlinedTextField(confirmPassword, { confirmPassword = it }, label = { Text("Confirm password (12+ characters)") }, visualTransformation = PasswordVisualTransformation(), singleLine = true, modifier = Modifier.fillMaxWidth())
                if(mode=="Login") Box(Modifier.fillMaxWidth(),contentAlignment=Alignment.CenterEnd){TextButton(onClick={mode="Forgot";password="";error="";info=""}){Text("Forgot password?")}}
                ReferenceLoginAction(when(mode){"Forgot"->"Send recovery email";"Register"->"Create account";"Reset"->"Reset password";else->"Sign In"},Modifier.fillMaxWidth(),!busy&&(if(mode=="Reset")resetLink.isNotBlank() else email.isNotBlank()),onClick = {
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
                })
                if(mode=="Login") OutlinedButton(enabled=!busy,onClick={mode="Register";password="";error="";info=""},modifier=Modifier.fillMaxWidth().height(48.dp),shape=RoundedCornerShape(20.dp)){Icon(Icons.Default.PersonAdd,null);Spacer(Modifier.width(8.dp));Text("Create Account",color=Color.White)}
                else TextButton(enabled=!busy,onClick={mode="Login";password="";confirmPassword="";resetLink="";error="";info=""},modifier=Modifier.fillMaxWidth()){Text("Back to sign in")}
                if(mode=="Forgot") TextButton(onClick={mode="Reset";error="";info=""},modifier=Modifier.fillMaxWidth()){Text("I have a recovery link")}
                if(mode=="Login") {
                    Row(Modifier.fillMaxWidth().padding(vertical=6.dp),verticalAlignment=Alignment.CenterVertically,horizontalArrangement=Arrangement.spacedBy(10.dp)){HorizontalDivider(Modifier.weight(1f),color=Color(0xFF425362));Text("Or continue with",color=Color(0xFFB7C6D2),fontSize=12.sp);HorizontalDivider(Modifier.weight(1f),color=Color(0xFF425362))}
                    OutlinedButton(onClick={info="Google sign-in is not configured yet."},modifier=Modifier.fillMaxWidth().height(48.dp),shape=RoundedCornerShape(24.dp),border=androidx.compose.foundation.BorderStroke(1.dp,Color(0xFF626B91))){Text("G",fontSize=23.sp,fontWeight=FontWeight.ExtraBold,color=Color(0xFF4285F4));Spacer(Modifier.width(10.dp));Text("Continue with Google",color=Color.White)}
                }
                }
                Spacer(Modifier.height(12.dp))
                }
                }
            } else {
                Row(Modifier.fillMaxWidth().padding(vertical = 7.dp), verticalAlignment = Alignment.CenterVertically) {
                    if (thread != null) {
                        IconButton(enabled = !busy, onClick = { thread = null; rows = emptyList(); draft = ""; photo = null; video = null; editingPost = null; run { load() } }) { Icon(Icons.Default.ArrowBack, "Back to chats") }
                        PersonAvatar(api,thread?.optJSONObject("other"),38)
                        Spacer(Modifier.width(6.dp))
                        Column(Modifier.weight(1f)) {
                            Text(thread?.optJSONObject("other")?.optString("displayName").orEmpty(), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Text(if (activity.optBoolean("typing")) "typing…" else if (activity.optBoolean("active")) "active in chat" else if (connected) "Connected" else "Reconnecting…", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.primary)
                        }
                        Box {
                            IconButton(onClick = { chatOptions = true }) { Icon(Icons.Default.MoreVert, "Chat settings") }
                            DropdownMenu(expanded = chatOptions, onDismissRequest = { chatOptions = false }) {
                                DropdownMenuItem(text = { Text(if (shareActivity) "Hide typing status" else "Share typing status") }, onClick = { shareActivity = !shareActivity; chatOptions = false })
                                DropdownMenuItem(text = { Text("Send read receipt") }, onClick = { chatOptions = false; run {
                                    val id = thread!!.getString("id")
                                    val latest = rows.lastOrNull { it.optString("senderId") != user?.optString("id") && !it.optBoolean("deleted") }
                                    if (latest != null) api.request("/conversations/$id/read","PUT",json("messageId" to latest.getString("id")))
                                    load()
                                } })
                                DropdownMenuItem(text = { Text("Refresh chat") }, onClick = { chatOptions = false; run { load() } })
                            }
                        }
                    } else {
                        if (!composing) { LoopBrand(34); Spacer(Modifier.width(8.dp)) }
                        Text(if(composing) "Create post" else when(tab) { "Feed" -> "ConnectLoop"; "People" -> "Explore"; "Activity" -> "Activity"; else -> tab }, modifier = Modifier.weight(1f), style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.ExtraBold, maxLines = 1)
                        if(composing) IconButton(onClick={composing=false;draft="";photo=null;video=null;editingPost=null}){Icon(Icons.Default.Close,"Close composer")}
                        else {
                            if(tab=="Profile") IconButton(enabled=!busy,onClick={tab="Settings"}){Icon(Icons.Default.Settings,"Settings")}
                            else if(tab=="Feed") IconButton(enabled=!busy,onClick={composing=true;editingPost=null;draft="";photo=null;video=null}){Icon(Icons.Default.AddCircle,"Create post",tint=MaterialTheme.colorScheme.primary)}
                            else if(tab=="Chats") IconButton(enabled=!busy,onClick={tab="People";query="";rows=emptyList();run{load()}}){Icon(Icons.Default.Edit,"New chat")}
                            if(tab!="Settings") IconButton(enabled=!busy,onClick={run{load()}}){Icon(Icons.Default.Refresh,"Refresh")}
                        }
                    }
                    key(user!!.optString("id")) { CallPanel(api, user!!.getString("id"), thread?.optString("id"), foreground, !cachedContent, thread?.optJSONObject("other")?.optString("displayName").orEmpty()) }
                }
                if(thread==null&&!composing&&tab!="Feed"){Text(when(tab){"People"->"Discover creators, content and communities";"Activity"->"Your notifications and updates";"Chats"->"Stay close to your circle";"Profile"->"Your moments, your world";else->""},color=MaterialTheme.colorScheme.onSurfaceVariant,style=MaterialTheme.typography.bodySmall)}
                if (thread == null && tab == "Chats") {
                    OutlinedTextField(chatSearch,{ chatSearch = it },singleLine = true,placeholder = { Text("Search conversations") },leadingIcon = { Icon(Icons.Default.Search,null) },shape = RoundedCornerShape(28.dp),modifier = Modifier.fillMaxWidth())
                }
                if (tab == "Activity" && thread == null) LoopTabs(listOf("All","Likes","Comments","Follows","Mentions"),activityFilter){activityFilter=it}
                if (tab == "Activity" && thread == null) TextButton(enabled = !busy, onClick = { run { api.request("/notifications/read-all", "PATCH"); load() } }) { Text("✓ Mark all as read") }
                if(thread==null && tab in listOf("Chats","Groups","Calls")) LoopTabs(listOf("All","Unread","Groups","Calls"),when(tab){"Groups"->"Groups";"Calls"->"Calls";else->if(unreadOnly) "Unread" else "All"}) { selection ->
                    if(!busy){ unreadOnly=selection=="Unread"; tab=when(selection){"Groups"->"Groups";"Calls"->"Calls";else->"Chats"}; rows=emptyList(); run{load()} }
                }
                if (tab == "People" && thread == null) {
                    OutlinedTextField(query,{query=it},placeholder={Text("Search people and posts")},leadingIcon={Icon(Icons.Default.Search,null)},trailingIcon={IconButton(enabled=!busy,onClick={run{load()}}){Icon(Icons.Default.ArrowForward,"Search")}},singleLine=true,shape=RoundedCornerShape(28.dp),modifier=Modifier.fillMaxWidth(),keyboardOptions=KeyboardOptions(imeAction=androidx.compose.ui.text.input.ImeAction.Search),keyboardActions=androidx.compose.foundation.text.KeyboardActions(onSearch={run{load()}}))
                }
                if (tab == "Profile" && thread == null) {
                    Column(Modifier.weight(1f).verticalScroll(rememberScrollState()),verticalArrangement=Arrangement.spacedBy(10.dp)) {
                        val self=user!!
                        Box(Modifier.fillMaxWidth().height(120.dp).clip(RoundedCornerShape(18.dp)).background(LoopGradient)) {
                            if(self.optBoolean("hasCover")) RemoteImage(api,"/users/"+self.getString("id")+"/profile-media/cover?v="+java.net.URLEncoder.encode(self.optString("photoVersion"),"UTF-8"),Modifier.fillMaxSize(),ContentScale.Crop)
                            IconButton(enabled=!busy,onClick={photoSlot="cover";profilePicker.launch("image/*")},modifier=Modifier.align(Alignment.TopEnd)){Icon(Icons.Default.PhotoCamera,"Change cover",tint=Color.White)}
                        }
                        Row(Modifier.fillMaxWidth(),verticalAlignment=Alignment.CenterVertically,horizontalArrangement=Arrangement.spacedBy(8.dp)) {
                            Box { PersonAvatar(api,self,76); IconButton(enabled=!busy,onClick={photoSlot="avatar";profilePicker.launch("image/*")},modifier=Modifier.align(Alignment.BottomEnd).size(32.dp).background(MaterialTheme.colorScheme.surface,CircleShape)){Icon(Icons.Default.PhotoCamera,"Change avatar",modifier=Modifier.size(17.dp))} }
                            Row(Modifier.weight(1f),horizontalArrangement=Arrangement.SpaceEvenly) {
                                ProfileStat(profilePosts.size.toString()+if(profilePosts.size>=30) "+" else "","Posts loaded")
                                ProfileStat(profileStats?.optInt("followers")?.toString()?:"—","Followers")
                                ProfileStat(profileStats?.optInt("following")?.toString()?:"—","Following")
                            }
                        }
                        Text(self.optString("displayName"),style=MaterialTheme.typography.titleLarge,fontWeight=FontWeight.Bold)
                        Text("@"+self.optString("username"),color=MaterialTheme.colorScheme.onSurfaceVariant)
                        if(self.optString("bio").isNotBlank())Text(self.optString("bio"))
                        Row(horizontalArrangement=Arrangement.spacedBy(8.dp)) {
                            GradientAction("Edit profile",Icons.Default.Edit,Modifier.weight(1f),!busy){profileName=self.optString("displayName");profileBio=self.optString("bio");privateProfile=self.optBoolean("privateAccount");editProfile=true}
                            OutlinedButton(onClick={shareText(context,"ConnectLoop • @"+self.optString("username"))},modifier=Modifier.weight(1f)){Text("Share profile")}
                        }
                        val highlights=stories.filter{it.optBoolean("highlight")&&it.optJSONObject("author")?.optString("id")==self.optString("id")}
                        StoryStrip(api,highlights,{storyComposer=true;storyText="";storyPhoto=null},{viewingStory=it},true)
                        LoopTabs(listOf("Posts","Reels"),profileFilter){profileFilter=it}
                        val shown=profilePosts.filter{profileFilter!="Reels"||it.optBoolean("hasVideo")}
                        if(shown.isEmpty()) LoopEmpty("Your moments will appear here",busy)
                        shown.chunked(3).forEach { line -> Row(horizontalArrangement=Arrangement.spacedBy(3.dp)) {
                            line.forEach { post -> Box(Modifier.weight(1f).aspectRatio(1f).clip(RoundedCornerShape(8.dp)).clickable{selectedPost=post}){PostTile(api,post)} }
                            repeat(3-line.size){Spacer(Modifier.weight(1f))}
                        } }
                    }
                } else if(tab=="Settings" && thread==null) {
                    Column(Modifier.weight(1f).verticalScroll(rememberScrollState()),verticalArrangement=Arrangement.spacedBy(14.dp)){
                        Text("Account & preferences",style=MaterialTheme.typography.titleLarge)
                        OutlinedButton(onClick={context.startActivity(android.content.Intent(context,MeshActivity::class.java))}){Text("LoopMesh · Offline chat")}
                    Text("Notifications", fontWeight = FontWeight.Bold)
                    Row(verticalAlignment = Alignment.CenterVertically) { Text("Device push notifications", Modifier.weight(1f)); Switch(pushEnabled, { enabled ->
                        if (!enabled) { pushEnabled = false; pushPrefs.edit().putBoolean("enabled", false).apply(); run { PushSupport.unregister(context, api); pushStatus = "Push disabled." } }
                        else if (!PushSupport.available(context)) pushStatus = "Android Firebase configuration missing."
                        else if (android.os.Build.VERSION.SDK_INT >= 33 && context.checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) != android.content.pm.PackageManager.PERMISSION_GRANTED) notificationPermission.launch(android.Manifest.permission.POST_NOTIFICATIONS)
                        else { pushEnabled = true; pushPrefs.edit().putBoolean("enabled", true).apply() }
                    }) }
                    if (pushStatus.isNotBlank()) Text(pushStatus, style = MaterialTheme.typography.labelSmall)
                    if (pushEnabled && PushSupport.available(context)) OutlinedButton(enabled = !busy, onClick = { run { pushStatus = "Sending test notification…"; try { PushSupport.test(context, api); pushStatus = "FCM accepted the test. Check your notification shade." } catch (e: CancellationException) { throw e } catch (e: Exception) { pushStatus = e.message ?: "Test notification failed." } } }) { Icon(Icons.Default.Notifications, null); Spacer(Modifier.width(8.dp)); Text("Send test notification") }
                    if(android.os.Build.VERSION.SDK_INT>=34) OutlinedButton(onClick={context.startActivity(android.content.Intent(android.provider.Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT,android.net.Uri.parse("package:"+context.packageName)))}){Text("Allow fullscreen call alerts")}
                    Text("Appearance", fontWeight = FontWeight.Bold)
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        listOf("System", "Light", "Dark").forEach { choice -> FilterChip(selected = appearance == choice, onClick = { onAppearance(choice) }, label = { Text(choice) }) }
                    }
                    Button(enabled = !busy, onClick = { run { MeshRuntime.stop(context); MeshStore(context).setGateway(false); CallRuntime.endForLogout(); api.request("/auth/logout", "POST"); api.clearSession(); cachedContent = false; (context.getSystemService(android.content.Context.NOTIFICATION_SERVICE) as android.app.NotificationManager).cancelAll(); user = null; rows = emptyList(); draft = ""; photo = null; video = null; editingPost = null; email = ""; password = ""; mode = "Login" } }) { Text("Log out") }

                    }
                } else if(tab=="Calls" && thread==null) {
                    LazyColumn(Modifier.weight(1f),verticalArrangement=Arrangement.spacedBy(8.dp)){
                        if(callHistory.isEmpty()) item{LoopEmpty("No calls yet",busy)}
                        items(callHistory){call->
                            val contact=historyContacts.firstOrNull{it.optString("id")==call.optString("conversationId")}
                            Row(Modifier.fillMaxWidth().padding(vertical=8.dp),verticalAlignment=Alignment.CenterVertically,horizontalArrangement=Arrangement.spacedBy(10.dp)){
                                PersonAvatar(api,contact?.optJSONObject("other"),44)
                                Column(Modifier.weight(1f)){Text(contact?.optJSONObject("other")?.optString("displayName")?:"Contact",fontWeight=FontWeight.Bold);Text(call.optString("direction")+" · "+call.optString("status")+" · "+localMessageTime(call.optString("createdAt")),style=MaterialTheme.typography.labelSmall)}
                                IconButton(enabled=contact!=null&&!busy,onClick={thread=contact;tab="Chats";rows=emptyList();run{load()}}){Icon(if(call.optString("kind")=="video") Icons.Default.Videocam else Icons.Default.Call,"Open conversation")}
                            }
                        }
                    }
                } else if(tab=="People" && thread==null) {
                    LazyColumn(Modifier.weight(1f),verticalArrangement=Arrangement.spacedBy(8.dp)){
                        item{Text("Discover people",style=MaterialTheme.typography.titleMedium,fontWeight=FontWeight.Bold)}
                        item { Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),horizontalArrangement=Arrangement.spacedBy(8.dp)) { rows.take(12).forEach { person -> Column(Modifier.width(110.dp).clip(RoundedCornerShape(16.dp)).background(MaterialTheme.colorScheme.surface).border(1.dp,MaterialTheme.colorScheme.outlineVariant,RoundedCornerShape(16.dp)).padding(9.dp),horizontalAlignment=Alignment.CenterHorizontally){PersonAvatar(api,person,52);Text(person.optString("displayName"),maxLines=1,overflow=TextOverflow.Ellipsis,fontSize=12.sp,fontWeight=FontWeight.Bold);TextButton(enabled=!busy,onClick={run{val conv=api.request("/conversations","POST",json("userId" to person.getString("id")));thread=json("id" to conv.getString("id"),"other" to person);tab="Chats";rows=emptyList();load()}}){Text("Message",fontSize=11.sp)}} } } }
                        items(rows){person ->
                            Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(MaterialTheme.colorScheme.surface).padding(horizontal=10.dp,vertical=8.dp),verticalAlignment=Alignment.CenterVertically,horizontalArrangement=Arrangement.spacedBy(9.dp)){
                                PersonAvatar(api,person,44)
                                Column(Modifier.weight(1f)){Text(person.optString("displayName"),fontWeight=FontWeight.SemiBold,maxLines=1,overflow=TextOverflow.Ellipsis);Text("@"+person.optString("username"),style=MaterialTheme.typography.labelSmall,color=MaterialTheme.colorScheme.onSurfaceVariant,maxLines=1)}
                                val following=person.optString("followStatus") in listOf("accepted","pending")
                                TextButton(enabled=!busy,onClick={run{api.request("/users/"+person.getString("id")+"/follow",if(following)"DELETE" else "PUT");load()}}){Text(if(following) "Following" else "Follow",fontSize=12.sp)}
                                IconButton(enabled=!busy,onClick={run{val conv=api.request("/conversations","POST",json("userId" to person.getString("id")));thread=json("id" to conv.getString("id"),"other" to person);tab="Chats";rows=emptyList();load()}}){Icon(Icons.Default.ChatBubbleOutline,"Message")}
                            }
                        }
                        item{Text("Discover posts",style=MaterialTheme.typography.titleMedium,fontWeight=FontWeight.Bold)}
                        items(explorePosts.chunked(2)){line->Row(horizontalArrangement=Arrangement.spacedBy(5.dp)){line.forEach{post->Box(Modifier.weight(1f).aspectRatio(1f).clip(RoundedCornerShape(12.dp)).clickable{selectedPost=post}){PostTile(api,post)}};repeat(2-line.size){Spacer(Modifier.weight(1f))}}}
                    }
                } else if (tab == "Groups" && thread == null) {
                    GroupsScreen(api, user!!.optString("id"), foreground, Modifier.weight(1f))
                } else {
                    if(tab=="Feed" && thread==null && !composing) {
                        if(feedMode!="reels") StoryStrip(api,stories,{storyComposer=true;storyText="";storyPhoto=null},{viewingStory=it})
                        val modes=linkedMapOf("For you" to "discover","Following" to "following","Saved" to "saved","Reels" to "reels")
                        LoopTabs(modes.keys.toList(),modes.entries.firstOrNull{it.value==feedMode}?.key?:"For you"){if(!busy){feedMode=modes.getValue(it);run{load()}}}
                    }
                    val visibleRows = when { tab=="Chats" && thread==null -> rows.filter{(!unreadOnly||it.optInt("unread")>0) && (chatSearch.isBlank() || it.optJSONObject("other")?.optString("displayName").orEmpty().contains(chatSearch,true)||it.optJSONObject("latest")?.optString("text").orEmpty().contains(chatSearch,true))}; tab=="Activity" && activityFilter!="All" -> rows.filter{it.optString("kind")==when(activityFilter){"Likes"->"like";"Comments"->"comment";"Follows"->"follow";else->"mention"}};else->rows }
                    if (composing && thread==null) { /* Dedicated composer below; feed is not visible. */ } else if (thread == null && tab == "Feed" && feedMode == "reels") {
                        ReelsScreen(api, rows.filter { it.optBoolean("hasVideo") }, foreground, Modifier.weight(1f), busy,
                            onLike = { item -> run { api.request("/posts/" + item.getString("id") + "/likes",if(item.optBoolean("liked")) "DELETE" else "PUT"); load() } },
                            onComment = { item -> run { comments = api.request("/posts/" + item.getString("id") + "/comments").items(); commentText = ""; commentPost = item } },
                            onSave = { item -> run { api.request("/posts/" + item.getString("id") + "/bookmarks",if(item.optBoolean("saved")) "DELETE" else "PUT"); load() } })
                    } else LazyColumn(Modifier.weight(1f).fillMaxWidth().then(if (thread != null) Modifier.background(loopBackdrop()) else Modifier), state = listState, verticalArrangement = Arrangement.spacedBy(if (thread != null) 4.dp else 7.dp), contentPadding = PaddingValues(vertical = 8.dp)) {
                        if (visibleRows.isEmpty()) item { LoopEmpty(if (busy) "Loading…" else when(tab) { "Chats" -> "Start a conversation"; "Activity" -> "You’re all caught up"; "People" -> "Find your people"; else -> "Nothing to show yet" }, busy) }
                        items(visibleRows, key = { it.optString("id") }) { item ->
                            val currentThread = thread
                            if (currentThread != null) {
                                val mine = item.optString("senderId") == user?.optString("id")
                                Row(Modifier.fillMaxWidth().padding(horizontal=8.dp), horizontalArrangement = if (mine) Arrangement.End else Arrangement.Start) {
                                    if(!mine){PersonAvatar(api,currentThread.optJSONObject("other"),28);Spacer(Modifier.width(5.dp))}
                                    Surface(shape = RoundedCornerShape(topStart = 18.dp, topEnd = 18.dp, bottomStart = if (mine) 18.dp else 4.dp, bottomEnd = if (mine) 4.dp else 18.dp), color = if (mine) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surface, border=androidx.compose.foundation.BorderStroke(0.7.dp,if(mine) MaterialTheme.colorScheme.primary.copy(alpha=0.48f) else MaterialTheme.colorScheme.outlineVariant)) { Column(Modifier.widthIn(max = 280.dp).padding(horizontal=10.dp,vertical=6.dp)) {
                                        Text(if (item.optBoolean("deleted")) "Message removed" else item.optString("text").ifBlank { if (item.optBoolean("hasImage")) "[Image]" else "" })
                                        if (item.optBoolean("hasImage") && !item.optBoolean("deleted")) RemoteImage(api, "/conversations/" + currentThread.getString("id") + "/messages/" + item.getString("id") + "/image")
                                        Row(Modifier.align(Alignment.End),verticalAlignment = Alignment.CenterVertically,horizontalArrangement = Arrangement.spacedBy(4.dp)) { Text(localMessageTime(item.optString("createdAt")),style = MaterialTheme.typography.labelSmall,color = MaterialTheme.colorScheme.onSurfaceVariant); if (mine && !item.optBoolean("deleted")) Text(if (item.optBoolean("read")) "✓✓" else "✓", color = if (item.optBoolean("read")) Color(0xFF1682DA) else MaterialTheme.colorScheme.onSurfaceVariant, fontSize = 12.sp) }
                                    } }
                                }
                            } else if (tab == "Chats") {
                                val other = item.optJSONObject("other")
                                val latest = item.optJSONObject("latest")
                                Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).clickable(enabled = !busy) { thread = item; rows = emptyList(); run { load() } }.padding(vertical=5.dp,horizontal=3.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                                    PersonAvatar(api,other,48)
                                    Column(Modifier.weight(1f),verticalArrangement = Arrangement.spacedBy(5.dp)) {
                                        Text(other?.optString("displayName").orEmpty(),fontWeight = FontWeight.Bold, maxLines = 1,overflow = TextOverflow.Ellipsis)
                                        Text(latest?.optString("text").orEmpty().ifBlank { if (latest?.optBoolean("hasImage") == true) "Photo" else "Start chatting" },style = MaterialTheme.typography.bodyMedium,color = MaterialTheme.colorScheme.onSurfaceVariant,maxLines=1,overflow=TextOverflow.Ellipsis)
                                    }
                                    Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                        Text(localMessageTime(latest?.optString("createdAt").orEmpty()),style = MaterialTheme.typography.labelSmall,color = MaterialTheme.colorScheme.primary)
                                        if (item.optInt("unread") > 0) Badge(containerColor = MaterialTheme.colorScheme.primary) { Text(item.optInt("unread").toString()) }
                                    }
                                }
                                HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant.copy(alpha=0.4f))
                            } else {
                                Card(Modifier.fillMaxWidth().animateContentSize(), shape = RoundedCornerShape(18.dp), colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface), elevation = CardDefaults.cardElevation(defaultElevation = 0.dp), border=androidx.compose.foundation.BorderStroke(1.dp,MaterialTheme.colorScheme.outlineVariant.copy(alpha=0.65f))) { Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                    when (tab) {
                                        "Feed" -> {
                                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) { PersonAvatar(api,item.optJSONObject("author"),42); Column { Text(item.optJSONObject("author")?.optString("displayName").orEmpty(), fontWeight = FontWeight.Bold); Text("@" + item.optJSONObject("author")?.optString("username").orEmpty(), style = MaterialTheme.typography.labelSmall) } }
                                            PostMedia(api,item){playingPost=item.getString("id")}
                                            if(item.optString("text").isNotBlank()) Text(item.optString("text"),style=MaterialTheme.typography.bodyMedium)
                                            Row(Modifier.fillMaxWidth(),verticalAlignment = Alignment.CenterVertically) {
                                                IconButton(enabled = !busy,onClick = { run { api.request("/posts/" + item.getString("id") + "/likes", if (item.optBoolean("liked")) "DELETE" else "PUT"); load() } }) { Icon(if(item.optBoolean("liked")) Icons.Default.Favorite else Icons.Default.FavoriteBorder,"Like",tint = if(item.optBoolean("liked")) Color(0xFFF05278) else MaterialTheme.colorScheme.onSurface) }
                                                Text(item.optInt("likes").toString(),style = MaterialTheme.typography.labelLarge)
                                                IconButton(enabled = !busy,onClick = { run { comments = api.request("/posts/" + item.getString("id") + "/comments").items(); commentText = ""; commentPost = item } }) { Icon(Icons.Default.ChatBubbleOutline,"Comments") }
                                                Text(item.optInt("comments").toString(),style = MaterialTheme.typography.labelLarge)
                                                IconButton(onClick={shareText(context,"See ConnectLoop · https://connectloop.onrender.com")}){Icon(Icons.Default.Share,"Share post")}
                                                Spacer(Modifier.weight(1f))
                                                IconButton(enabled = !busy,onClick = { run { api.request("/posts/" + item.getString("id") + "/bookmarks", if(item.optBoolean("saved")) "DELETE" else "PUT"); load() } }) { Icon(if(item.optBoolean("saved")) Icons.Default.Bookmark else Icons.Default.BookmarkBorder,"Save") }
                                            }
                                            if (item.optJSONObject("author")?.optString("id") == user?.optString("id")) Row {
                                                TextButton(enabled = !busy, onClick = { composing = true; editingPost = item; draft = item.optString("text"); visibility = item.optString("visibility", "public"); photo = null; video = null }) { Text("Edit") }
                                                TextButton(enabled = !busy, onClick = { deletePost = item }) { Text("Delete") }
                                            }
                                        }
                                        "Chats" -> {
                                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) { LoopAvatar(item.optJSONObject("other")?.optString("displayName").orEmpty(), 48); Text(item.optJSONObject("other")?.optString("displayName").orEmpty(), modifier = Modifier.weight(1f), fontWeight = FontWeight.Bold); if (item.optInt("unread") > 0) Badge { Text(item.optInt("unread").toString()) } }
                                            Text(item.optJSONObject("latest")?.optString("text").orEmpty() + if (item.optInt("unread") > 0) " · " + item.optInt("unread") + " unread" else "")
                                            TextButton(enabled = !busy, onClick = { thread = item; rows = emptyList(); run { load() } }) { Text("Open chat") }
                                        }
                                        "Activity" -> {
                                            Row(verticalAlignment = Alignment.CenterVertically,horizontalArrangement = Arrangement.spacedBy(12.dp)) { PersonAvatar(api,item.optJSONObject("actor"),42); Column(Modifier.weight(1f)) { Text(item.optJSONObject("actor")?.optString("displayName").orEmpty(),fontWeight = FontWeight.Bold); Text(when(item.optString("kind")) { "like" -> "Liked your post"; "comment" -> "Commented on your post"; "follow" -> "Followed you"; "mention" -> "Mentioned you"; else -> item.optString("kind") },color = MaterialTheme.colorScheme.onSurfaceVariant) }; if(!item.optBoolean("read")) Box(Modifier.size(8.dp).background(MaterialTheme.colorScheme.primary,CircleShape)) }
                                            Text(localMessageTime(item.optString("createdAt")),style=MaterialTheme.typography.labelSmall,color=MaterialTheme.colorScheme.onSurfaceVariant)
                                            if (!item.optBoolean("read")) TextButton(enabled = !busy, onClick = { run { api.request("/notifications/" + item.getString("id") + "/read", "PATCH"); load() } }) { Text("Mark read") }
                                        }
                                        "People" -> {
                                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) { LoopAvatar(item.optString("displayName"), 44); Text(item.optString("displayName"), fontWeight = FontWeight.Bold) }
                                            Text("@" + item.optString("username"))
                                            TextButton(enabled = !busy, onClick = { run { api.request("/users/" + item.getString("id") + "/follow", if (item.optString("followStatus") in listOf("accepted","pending")) "DELETE" else "PUT"); load() } }) { Text(when(item.optString("followStatus")) { "accepted" -> "Unfollow"; "pending" -> "Cancel request"; else -> "Follow" }) }
                                            TextButton(enabled = !busy, onClick = { run { val c = api.request("/conversations", "POST", json("userId" to item.getString("id"))); thread = json("id" to c.getString("id"), "other" to item); tab = "Chats"; rows = emptyList(); load() } }) { Text("Message") }
                                        }
                                    }
                                } }
                            }
                        }
                    }
                    if (tab == "Feed" && thread == null && !composing && nextCursor != null) TextButton(enabled = !busy, onClick = { run {
                        val page = api.request("/feed?mode=$feedMode&cursor=" + java.net.URLEncoder.encode(nextCursor!!, "UTF-8"))
                        rows = (rows + page.items()).distinctBy { it.optString("id") }; nextCursor = page.optString("nextCursor").takeIf { it.isNotBlank() && it != "null" }
                    } }) { Text("Load more") }
                    if (thread != null && pendingTexts.isNotEmpty()) {
                        Text("Pending messages · ${pendingTexts.size}", fontWeight = FontWeight.Bold)
                        Text("Retry after reconnecting. Deleting removes the local retry, not a message already received by the server.", style = MaterialTheme.typography.labelSmall)
                        LazyColumn(Modifier.heightIn(max = 130.dp)) {
                            items(pendingTexts, key = { it.getString("clientId") }) { item ->
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    Text(item.optString("text"), Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
                                    TextButton(enabled = !busy, onClick = { run {
                                        val owner = user!!.getString("id"); val id = thread!!.getString("id")
                                        try { api.sendPendingText(owner,id,item) } finally { pendingTexts = api.pendingText(owner,id) }
                                        load()
                                    } }) { Text("Retry") }
                                    TextButton(enabled = !busy, onClick = { run {
                                        val owner = user!!.getString("id"); api.removePendingText(owner,item.getString("clientId")); pendingTexts = api.pendingText(owner,thread!!.getString("id"))
                                    } }) { Text("Discard") }
                                }
                            }
                        }
                    }
                    if (thread != null || (tab == "Feed" && composing)) {
                        val sendEnabled = !busy && (draft.isNotBlank() || photo != null || (thread == null && video != null)) && draft.length <= 2000
                        val submit: () -> Unit = {
                            run {
                                val id = thread?.optString("id")
                                if (id != null && photo == null) {
                                    val owner = user!!.getString("id")
                                    val item = api.enqueueText(owner,id,draft.trim())
                                    draft = ""
                                    pendingTexts = api.pendingText(owner,id)
                                    try { api.sendPendingText(owner,id,item) }
                                    finally { pendingTexts = api.pendingText(owner,id) }
                                } else if (id != null) {
                                    val imageId = uploadedImageId ?: api.uploadImage(context,requireNotNull(photo)).also { uploadedImageId = it }
                                    api.request("/conversations/$id/messages","POST",json("clientId" to imageSendId,"text" to draft.trim(),"imageId" to imageId))
                                    uploadedImageId = null; imageSendId = UUID.randomUUID().toString()
                                } else {
                                    val imageId = photo?.let { api.uploadImage(context, it) }
                                    val payload = json("text" to draft.trim(), "visibility" to visibility)
                                    val edit = editingPost
                                    if (edit != null) api.request("/posts/" + edit.getString("id"), "PATCH", payload)
                                    else { imageId?.let { payload.put("mediaIds", org.json.JSONArray().put(it)) }; video?.let { payload.put("videoId", api.uploadVideo(context, it)) }; api.request("/posts", "POST", payload) }
                                }
                                draft = ""; photo = null; video = null; editingPost = null; composing = false; load()
                            }
                        }
                        if(thread != null) {
                            if(photo != null) Row(verticalAlignment = Alignment.CenterVertically) { Text("Photo attached",modifier=Modifier.weight(1f)); IconButton(onClick = { photo = null; uploadedImageId = null; imageSendId = UUID.randomUUID().toString() }) { Icon(Icons.Default.Close,"Remove image") } }
                            Row(Modifier.fillMaxWidth().padding(bottom=5.dp),verticalAlignment = Alignment.CenterVertically,horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                IconButton(enabled = !busy,onClick = { picker.launch("image/*") }) { Icon(Icons.Default.AddPhotoAlternate,"Attach photo",tint = MaterialTheme.colorScheme.primary) }
                                OutlinedTextField(draft,{ draft = it; imageSendId = UUID.randomUUID().toString() },enabled = !busy,placeholder = { Text("Message") },modifier = Modifier.weight(1f),shape = RoundedCornerShape(28.dp),maxLines=4)
                                FilledIconButton(enabled = sendEnabled,onClick = submit,modifier = Modifier.size(48.dp)) { Icon(Icons.Default.Send,"Send message") }
                            }
                        } else {
                            Column(Modifier.weight(1f).verticalScroll(rememberScrollState()),verticalArrangement=Arrangement.spacedBy(12.dp)){
                                Row(verticalAlignment=Alignment.CenterVertically,horizontalArrangement=Arrangement.spacedBy(10.dp)){PersonAvatar(api,user,46);Column{Text(user!!.optString("displayName"),fontWeight=FontWeight.Bold);Text("@"+user!!.optString("username"),style=MaterialTheme.typography.labelSmall)}}
                                OutlinedTextField(draft,{draft=it},enabled=!busy,placeholder={Text("What's on your mind?")},modifier=Modifier.fillMaxWidth(),shape=RoundedCornerShape(18.dp),minLines=4,maxLines=7,supportingText={Text("${draft.length}/2000")})
                                if(photo!=null)Box{LocalPhotoPreview(photo!!,Modifier.fillMaxWidth().height(200.dp));IconButton(onClick={photo=null},modifier=Modifier.align(Alignment.TopEnd).background(Color.Black.copy(alpha=0.6f),CircleShape)){Icon(Icons.Default.Close,"Remove photo",tint=Color.White)}}
                                if(video!=null)Row(verticalAlignment=Alignment.CenterVertically){Icon(Icons.Default.Videocam,null);Text("Video selected",Modifier.weight(1f));IconButton(onClick={video=null}){Icon(Icons.Default.Close,"Remove video")}}
                                if(editingPost==null)Row(horizontalArrangement=Arrangement.spacedBy(8.dp)){OutlinedButton(enabled=!busy,onClick={picker.launch("image/*")},modifier=Modifier.weight(1f)){Icon(Icons.Default.Image,null);Spacer(Modifier.width(5.dp));Text("Photo")};OutlinedButton(enabled=!busy,onClick={videoPicker.launch("video/*")},modifier=Modifier.weight(1f)){Icon(Icons.Default.Videocam,null);Spacer(Modifier.width(5.dp));Text("Video")}}
                                Text("Audience • Who can see this post?",fontWeight=FontWeight.Bold)
                                val audiences=linkedMapOf("Public" to "public","Followers" to "followers","Only me" to "only-me")
                                LoopTabs(audiences.keys.toList(),audiences.entries.firstOrNull{it.value==visibility}?.key?:"Public"){visibility=audiences.getValue(it)}
                                GradientAction(if(editingPost!=null)"Save changes" else "Share post",Icons.Default.Send,Modifier.fillMaxWidth(),sendEnabled,submit)
                            }
                        }
                    }
                }
            }
            }
            if (user != null && thread == null && !composing) {
                LoopNav(tab,unreadChats,!busy){target -> if(tab!=target){tab=target;composing=false;rows=emptyList();draft="";photo=null;video=null;editingPost=null;run{load()}}}
            }
        }
    }
}

@Composable
private fun LoopAvatar(name: String, size: Int) {
    val initials = name.trim().split(Regex("\\s+")).filter { it.isNotEmpty() }.take(2).joinToString("") { it.take(1).uppercase() }.ifEmpty { "?" }
    Box(Modifier.size(size.dp).background(LoopGradient, CircleShape), contentAlignment = Alignment.Center) {
        Text(initials, color = Color.White, fontWeight = FontWeight.Bold, style = if (size >= 70) MaterialTheme.typography.headlineMedium else MaterialTheme.typography.titleMedium)
    }
}

@Composable
internal fun RemoteImage(api:Api,path:String,modifier:Modifier=Modifier.fillMaxWidth().heightIn(min=100.dp,max=360.dp),scale:ContentScale=ContentScale.Fit) {
    val bitmap=rememberLoopBitmap(api,path)
    Box(modifier.clip(RoundedCornerShape(12.dp)).background(MaterialTheme.colorScheme.surfaceVariant),contentAlignment=Alignment.Center) {
        if(bitmap!=null) Image(bitmap.asImageBitmap(),"Attached image",Modifier.fillMaxSize(),contentScale=scale)
        else Icon(Icons.Default.Image,"Image loading or unavailable",tint=MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

private fun localMessageTime(value: String): String = try {
    val parser = java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", java.util.Locale.US).apply { timeZone = java.util.TimeZone.getTimeZone("UTC") }
    val date = parser.parse(value)
    if (date == null) "" else java.text.DateFormat.getTimeInstance(java.text.DateFormat.SHORT).format(date)
} catch (_: Exception) { "" }
