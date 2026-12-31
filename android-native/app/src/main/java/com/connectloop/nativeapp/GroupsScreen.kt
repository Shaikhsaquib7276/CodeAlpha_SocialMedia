package com.connectloop.nativeapp

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.Alignment
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

@Composable
fun GroupsScreen(api: Api, userId: String, foreground: Boolean, modifier: Modifier = Modifier) {
    var groups by remember { mutableStateOf(emptyList<JSONObject>()) }
    var group by remember { mutableStateOf<JSONObject?>(null) }
    var messages by remember { mutableStateOf(emptyList<JSONObject>()) }
    var eligible by remember { mutableStateOf(emptyList<JSONObject>()) }
    var creating by remember { mutableStateOf(false) }
    var management by remember { mutableStateOf<JSONObject?>(null) }
    var rename by remember { mutableStateOf("") }
    var confirmAction by remember { mutableStateOf<Pair<String,String>?>(null) }
    var leaving by remember { mutableStateOf(false) }
    var selected by remember { mutableStateOf(emptySet<String>()) }
    var name by remember { mutableStateOf("") }
    var draft by remember { mutableStateOf("") }
    var sendId by remember { mutableStateOf(UUID.randomUUID().toString()) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf("") }
    val scope = rememberCoroutineScope()
    val messageList=rememberLazyListState()
    LaunchedEffect(group?.optString("id"),messages.size){if(group!=null && messages.isNotEmpty())messageList.scrollToItem(messages.lastIndex)}
    suspend fun refresh() {
        val current = group
        if (current == null) groups = api.request("/groups").items()
        else messages = api.request("/groups/" + current.getString("id") + "/messages").items().reversed()
    }
    fun action(block: suspend () -> Unit) {
        if (busy) return
        busy = true; error = ""
        scope.launch { try { block() } catch (e: CancellationException) { throw e } catch (e: Exception) { error = e.message ?: "Group request failed." } finally { busy = false } }
    }
    LaunchedEffect(group?.optString("id"), foreground, busy) {
        if (!foreground || busy) return@LaunchedEffect
        while (true) {
            try { refresh() } catch (e: CancellationException) { throw e } catch (e: Exception) { error = e.message ?: "Refresh failed." }
            delay(8000)
        }
    }
    BackHandler(group != null && !busy) { group = null; messages = emptyList(); draft = "" }
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (busy) LinearProgressIndicator(Modifier.fillMaxWidth())
        if (error.isNotEmpty()) Text(error, color = MaterialTheme.colorScheme.error)
        if (group == null) {
            GradientAction("New group",Icons.Default.GroupAdd,Modifier.fillMaxWidth(),!busy){action{eligible=api.request("/groups/eligible").items();selected=emptySet();name="";creating=true}}
            LazyColumn(Modifier.weight(1f)) {
                items(groups) { item ->
                    Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).clickable(enabled=!busy&&item.optBoolean("available")){messages=emptyList();group=item;draft="";sendId=UUID.randomUUID().toString()}.padding(vertical=9.dp),verticalAlignment=Alignment.CenterVertically,horizontalArrangement=Arrangement.spacedBy(10.dp)){Box(Modifier.size(48.dp).background(LoopGradient,CircleShape),contentAlignment=Alignment.Center){Icon(Icons.Default.Group,null,tint=Color.White)};Column(Modifier.weight(1f)){Text(item.optString("name"),fontWeight=FontWeight.Bold);Text((item.optJSONArray("members")?.length()?:0).toString()+" members",style=MaterialTheme.typography.labelSmall)};Icon(Icons.Default.ChevronRight,"Open group")};HorizontalDivider()
                }
            }
        } else {
            Text(group!!.optString("name"), style = MaterialTheme.typography.titleLarge)
            Row {
                if (group!!.optBoolean("isOwner")) TextButton(enabled = !busy, onClick = { action { management = api.request("/groups/" + group!!.getString("id") + "/management"); rename = management!!.optString("name") } }) { Text("Manage group") }
                TextButton(enabled = !busy, onClick = { leaving = true }) { Text("Leave group") }
            }
            TextButton(enabled = !busy, onClick = { group = null; messages = emptyList(); draft = "" }) { Text("All groups") }
            LazyColumn(Modifier.weight(1f),state=messageList) { items(messages) { item ->
                val mine = item.optString("senderId") == userId
                Row(Modifier.fillMaxWidth().padding(horizontal=5.dp,vertical=3.dp),horizontalArrangement=if(mine) Arrangement.End else Arrangement.Start) { Surface(shape=RoundedCornerShape(16.dp),color=if(mine) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surface) { Column(Modifier.widthIn(max=280.dp).padding(12.dp)) {
                    Text(if (item.optString("senderId") == userId) "You" else item.optString("sender"), style = MaterialTheme.typography.labelMedium)
                    Text(item.optString("text"))
                    if (item.optString("senderId") == userId) Text("Read by " + item.optInt("readBy"), style = MaterialTheme.typography.labelSmall)
                } } }
            } }
            TextButton(enabled = !busy && messages.isNotEmpty(), onClick = { action { api.request("/groups/" + group!!.getString("id") + "/read", "PUT", json("messageId" to messages.last().getString("id"))); refresh() } }) { Text("Mark read") }
            Row(verticalAlignment=Alignment.CenterVertically,horizontalArrangement=Arrangement.spacedBy(8.dp)) {
            OutlinedTextField(draft, { draft = it; sendId = UUID.randomUUID().toString() }, placeholder = { Text("Message") }, enabled = !busy, modifier = Modifier.weight(1f),shape=RoundedCornerShape(24.dp),maxLines=4)
            FilledIconButton(enabled = !busy && draft.isNotBlank() && draft.length <= 2000, onClick = { action {
                api.request("/groups/" + group!!.getString("id") + "/messages", "POST", json("clientId" to sendId, "text" to draft.trim()))
                draft = ""; sendId = UUID.randomUUID().toString(); refresh()
            } }) { Icon(Icons.Default.Send,"Send message") }
            }
        }
    }
    if (leaving) AlertDialog(onDismissRequest = { leaving = false }, title = { Text("Leave group?") }, text = { Text("Owners must transfer ownership first if the server requires it.") }, confirmButton = { TextButton(enabled = !busy, onClick = { action {
        api.request("/groups/" + group!!.getString("id") + "/membership","DELETE"); leaving = false; group = null; messages = emptyList(); refresh()
    } }) { Text("Leave") } }, dismissButton = { TextButton(onClick = { leaving = false }) { Text("Cancel") } })
    if (management != null) AlertDialog(onDismissRequest = { if (!busy) management = null }, title = { Text("Manage group") }, text = {
        Column {
            OutlinedTextField(rename,{ rename = it },label = { Text("Group name") })
            val members = management!!.optJSONArray("members") ?: JSONArray()
            LazyColumn(Modifier.heightIn(max = 240.dp)) {
                items((0 until members.length()).mapNotNull { members.optJSONObject(it) }) { member ->
                    Text(member.optString("displayName"))
                    if (member.optString("id") != userId) Row {
                        TextButton(enabled = !busy,onClick = { confirmAction = "remove" to member.getString("id") }) { Text("Remove") }
                        if (member.optBoolean("canTransfer")) TextButton(enabled = !busy,onClick = { confirmAction = "transfer" to member.getString("id") }) { Text("Transfer owner") }
                    }
                }
            }
        }
    }, confirmButton = { TextButton(enabled = !busy && rename.isNotBlank() && rename.length <= 60,onClick = { action {
        api.request("/groups/" + group!!.getString("id") + "/management","PATCH",json("action" to "rename","name" to rename.trim()))
        group = JSONObject(group.toString()).put("name",rename.trim()); management = null; refresh()
    } }) { Text("Rename") } }, dismissButton = { TextButton(onClick = { management = null }) { Text("Close") } })
    if (confirmAction != null) AlertDialog(onDismissRequest = { confirmAction = null }, title = { Text(if (confirmAction!!.first == "transfer") "Transfer ownership?" else "Remove member?") }, text = { Text("This changes group membership or ownership on the server.") }, confirmButton = { TextButton(enabled = !busy,onClick = { action {
        val (kind,target) = confirmAction!!
        api.request("/groups/" + group!!.getString("id") + "/management","PATCH",json("action" to kind,"userId" to target))
        confirmAction = null; management = null; group = null; messages = emptyList(); refresh()
    } }) { Text("Confirm") } }, dismissButton = { TextButton(onClick = { confirmAction = null }) { Text("Cancel") } })
    if (creating) AlertDialog(onDismissRequest = { if (!busy) creating = false }, title = { Text("Create group") }, text = {
        Column {
            OutlinedTextField(name, { name = it }, label = { Text("Group name") })
            Text("Select mutual contacts (up to 11).")
            LazyColumn(Modifier.heightIn(max = 240.dp)) { items(eligible) { person ->
                val id = person.getString("id")
                Row { Checkbox(id in selected, { checked -> if (!checked) selected = selected - id else if (selected.size < 11) selected = selected + id }); Text(person.optString("displayName"), Modifier.padding(top = 12.dp)) }
            } }
        }
    }, confirmButton = { TextButton(enabled = !busy && name.isNotBlank() && name.length <= 60 && selected.isNotEmpty(), onClick = { action {
        api.request("/groups", "POST", json("name" to name.trim(), "members" to JSONArray(selected.toList())))
        creating = false; refresh()
    } }) { Text("Create") } }, dismissButton = { TextButton(enabled = !busy, onClick = { creating = false }) { Text("Cancel") } })
}
