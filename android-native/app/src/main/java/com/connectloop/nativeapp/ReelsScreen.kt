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
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import org.json.JSONObject
@Composable
fun ReelsScreen(api:Api,items:List<JSONObject>,foreground:Boolean,modifier:Modifier,busy:Boolean,onLike:(JSONObject)->Unit,onComment:(JSONObject)->Unit,onSave:(JSONObject)->Unit){
    if(items.isEmpty()){Box(modifier.fillMaxWidth(),contentAlignment=Alignment.Center){LoopEmpty(if(busy)"Loading reels…" else "No reels yet",busy)};return}
    val pager=rememberPagerState(pageCount={items.size})
    val context=LocalContext.current
    val prefs=remember{context.getSharedPreferences("reels_audio",android.content.Context.MODE_PRIVATE)}
    var muted by remember{mutableStateOf(prefs.getBoolean("muted",true))}
    val call by CallRuntime.state.collectAsState()
    VerticalPager(state=pager,modifier=modifier.fillMaxWidth(),key={items[it].getString("id")}){page->
        val post=items[page];val id=post.getString("id")
        Box(Modifier.fillMaxSize().clip(RoundedCornerShape(17.dp)).background(Color.Black)){
            if(pager.settledPage==page)key(id){NativeVideo(api,id,foreground && call.call==null && !call.starting,Modifier.fillMaxSize(),autoplay=true,sharedMuted=muted,onMuteChanged={muted=it;prefs.edit().putBoolean("muted",it).apply()})}
            else RemoteImage(api,"/posts/$id/video/poster",Modifier.fillMaxSize(),ContentScale.Crop)
            Box(Modifier.align(Alignment.BottomCenter).fillMaxWidth().height(200.dp).background(Brush.verticalGradient(listOf(Color.Transparent,Color.Black.copy(alpha=0.82f)))))
            Column(Modifier.align(Alignment.BottomEnd).padding(end=5.dp,bottom=30.dp),horizontalAlignment=Alignment.CenterHorizontally,verticalArrangement=Arrangement.spacedBy(5.dp)){
                ReelAction(if(post.optBoolean("liked"))Icons.Default.Favorite else Icons.Default.FavoriteBorder,"Like",post.optInt("likes").toString(),if(post.optBoolean("liked"))Color(0xFF35E6C6)else Color.White,!busy){onLike(post)}
                ReelAction(Icons.Default.ChatBubbleOutline,"Comments",post.optInt("comments").toString(),Color.White,!busy){onComment(post)}
                ReelAction(Icons.Default.Share,"Share","",Color.White,true){shareText(context,"ConnectLoop · https://connectloop.onrender.com")}
                ReelAction(if(post.optBoolean("saved"))Icons.Default.Bookmark else Icons.Default.BookmarkBorder,"Save","",Color.White,!busy){onSave(post)}
            }
            Column(Modifier.align(Alignment.BottomStart).fillMaxWidth().padding(start=12.dp,end=68.dp,bottom=20.dp),verticalArrangement=Arrangement.spacedBy(8.dp)){
                Row(verticalAlignment=Alignment.CenterVertically,horizontalArrangement=Arrangement.spacedBy(8.dp)){PersonAvatar(api,post.optJSONObject("author"),42);Column{Text(post.optJSONObject("author")?.optString("displayName").orEmpty(),color=Color.White,fontWeight=FontWeight.Bold,maxLines=1,overflow=TextOverflow.Ellipsis);Text("@"+post.optJSONObject("author")?.optString("username").orEmpty(),color=Color.White.copy(alpha=0.8f),style=MaterialTheme.typography.labelSmall)}}
                Text(post.optString("text"),color=Color.White,maxLines=3,overflow=TextOverflow.Ellipsis,style=MaterialTheme.typography.bodyMedium)
                Text("Swipe up for next reel",color=Color.White.copy(alpha=0.7f),style=MaterialTheme.typography.labelSmall)
            }
        }
    }
}
@Composable private fun ReelAction(icon:ImageVector,label:String,count:String,tint:Color,enabled:Boolean,onClick:()->Unit){Column(horizontalAlignment=Alignment.CenterHorizontally){IconButton(enabled=enabled,onClick=onClick){Icon(icon,label,tint=tint,modifier=Modifier.size(28.dp))};if(count.isNotEmpty())Text(count,color=Color.White,style=MaterialTheme.typography.labelMedium)}}
