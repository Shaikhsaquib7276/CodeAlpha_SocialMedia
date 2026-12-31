package com.connectloop.nativeapp

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.pager.VerticalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import org.json.JSONObject

@Composable
fun ReelsScreen(api:Api,items:List<JSONObject>,foreground:Boolean,modifier:Modifier,busy:Boolean,onLike:(JSONObject)->Unit,onComment:(JSONObject)->Unit,onSave:(JSONObject)->Unit) {
    if(items.isEmpty()) { Box(modifier.fillMaxWidth(),contentAlignment=Alignment.Center) { LoopEmpty(if(busy) "Loading reels…" else "No reels yet",busy) }; return }
    val pager=rememberPagerState(pageCount={ items.size })
    VerticalPager(state=pager,modifier=modifier.fillMaxWidth(),key={items[it].getString("id")}) { page ->
        val post=items[page]
        val id=post.getString("id")
        Box(Modifier.fillMaxSize().clip(RoundedCornerShape(22.dp)).background(Color(0xFF10171B))) {
            Column(Modifier.fillMaxSize()) {
                Box(Modifier.weight(1f).fillMaxWidth(),contentAlignment=Alignment.Center) {
                    if(pager.settledPage == page) key(id) { NativeVideo(api,id,foreground,Modifier.fillMaxSize(),autoplay=true) }
                    else Icon(Icons.Default.PlayCircleOutline,"Video",tint=Color.White,modifier=Modifier.size(50.dp))
                }
                Column(Modifier.fillMaxWidth().padding(horizontal=15.dp,vertical=8.dp)) {
                    Text("@" + post.optJSONObject("author")?.optString("username").orEmpty(),color=Color.White,fontWeight=FontWeight.Bold)
                    Text(post.optString("text"),color=Color(0xFFD5E1E0),maxLines=2,overflow=TextOverflow.Ellipsis)
                    Row(Modifier.fillMaxWidth(),verticalAlignment=Alignment.CenterVertically) {
                        IconButton(enabled=!busy,onClick={onLike(post)}) { Icon(if(post.optBoolean("liked")) Icons.Default.Favorite else Icons.Default.FavoriteBorder,"Like",tint=if(post.optBoolean("liked")) Color(0xFFF05278) else Color.White) }
                        Text(post.optInt("likes").toString(),color=Color.White)
                        IconButton(enabled=!busy,onClick={onComment(post)}) { Icon(Icons.Default.ChatBubbleOutline,"Comments",tint=Color.White) }
                        Text(post.optInt("comments").toString(),color=Color.White)
                        Spacer(Modifier.weight(1f))
                        IconButton(enabled=!busy,onClick={onSave(post)}) { Icon(if(post.optBoolean("saved")) Icons.Default.Bookmark else Icons.Default.BookmarkBorder,"Save",tint=Color.White) }
                    }
                }
            }
        }
    }
}
