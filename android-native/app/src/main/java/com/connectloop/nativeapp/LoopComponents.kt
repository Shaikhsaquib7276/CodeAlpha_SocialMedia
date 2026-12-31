package com.connectloop.nativeapp
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import androidx.compose.animation.animateColorAsState
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.*
import org.json.JSONObject

@Composable internal fun loopBackdrop():Brush {
    val dark=MaterialTheme.colorScheme.background.red<0.4f
    return Brush.linearGradient(if(dark)listOf(Color(0xFF12343C),Color(0xFF08141D),Color(0xFF08141D),Color(0xFF202039))else listOf(Color(0xFFEFFAF7),Color.White,Color(0xFFF0F2FE)))
}
@Composable internal fun rememberLoopBitmap(api:Api,path:String?):Bitmap? {
    var bitmap by remember(api,path){mutableStateOf<Bitmap?>(null)}
    LaunchedEffect(api,path){if(path!=null)try{bitmap=api.image(path)}catch(e:CancellationException){throw e}catch(_:Exception){}}
    return bitmap
}
@Composable fun PersonAvatar(api:Api,person:JSONObject?,size:Int){
    val name=person?.optString("displayName").orEmpty()
    val id=person?.optString("id").orEmpty()
    val path=if(id.isNotBlank() && person?.optBoolean("hasAvatar")==true) "/users/$id/profile-media/avatar?v="+java.net.URLEncoder.encode(person.optString("photoVersion"),"UTF-8") else null
    val bitmap=rememberLoopBitmap(api,path)
    Box(Modifier.size(size.dp).background(LoopGradient,CircleShape).padding(2.dp).background(MaterialTheme.colorScheme.background,CircleShape).padding(2.dp).clip(CircleShape).background(MaterialTheme.colorScheme.surfaceVariant),contentAlignment=Alignment.Center){
        if(bitmap!=null)Image(bitmap.asImageBitmap(),name,Modifier.fillMaxSize(),contentScale=ContentScale.Crop)
        else Text(name.trim().split(" ").filter{it.isNotBlank()}.take(2).joinToString(""){it.take(1).uppercase()}.ifBlank{"?"},fontWeight=FontWeight.Bold,fontSize=(size*0.32).sp)
    }
}
@Composable fun LoopTabs(options:List<String>,selected:String,onSelect:(String)->Unit){
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),horizontalArrangement=Arrangement.spacedBy(7.dp)){
        options.forEach { label ->
            val active=label==selected
            val tint by animateColorAsState(if(active) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outlineVariant,label="chip")
            Box(Modifier.clip(RoundedCornerShape(24.dp)).then(if(active)Modifier.background(Brush.verticalGradient(listOf(Color(0xFF0DAA91),Color(0xFF07514A))))else Modifier.background(MaterialTheme.colorScheme.surface.copy(alpha=0.7f))).border(1.dp,tint,RoundedCornerShape(24.dp)).clickable(role=Role.Tab){onSelect(label)}.padding(horizontal=15.dp,vertical=9.dp),contentAlignment=Alignment.Center){Text(label,color=if(active)Color.White else MaterialTheme.colorScheme.onSurface,fontSize=12.sp,fontWeight=if(active)FontWeight.Bold else FontWeight.Medium)}
        }
    }
}
@Composable fun GradientAction(label:String,icon:ImageVector,modifier:Modifier=Modifier,enabled:Boolean=true,onClick:()->Unit){
    val shape=RoundedCornerShape(20.dp)
    Row(modifier.heightIn(min=46.dp).clip(shape).then(if(enabled)Modifier.background(LoopGradient)else Modifier.background(MaterialTheme.colorScheme.surfaceVariant)).border(1.dp,MaterialTheme.colorScheme.primary.copy(alpha=if(enabled)0.65f else 0.15f),shape).clickable(enabled=enabled,role=Role.Button,onClick=onClick).padding(horizontal=12.dp,vertical=10.dp),horizontalArrangement=Arrangement.Center,verticalAlignment=Alignment.CenterVertically){
        Icon(icon,null,tint=if(enabled)Color.White else MaterialTheme.colorScheme.onSurfaceVariant,modifier=Modifier.size(18.dp));Spacer(Modifier.width(7.dp));Text(label,color=if(enabled)Color.White else MaterialTheme.colorScheme.onSurfaceVariant,fontWeight=FontWeight.SemiBold,fontSize=13.sp)
    }
}
@Composable fun LoopNav(tab:String,unread:Int,enabled:Boolean,onSelect:(String)->Unit){
    val active=when(tab){"Groups","Calls"->"Chats";"Settings"->"Profile";else->tab}
    val icons=listOf(Triple("Feed","Home",Icons.Outlined.Home),Triple("People","Explore",Icons.Outlined.Search),Triple("Chats","Chats",Icons.Outlined.ChatBubbleOutline),Triple("Activity","Activity",Icons.Outlined.Notifications),Triple("Profile","Profile",Icons.Outlined.Person))
    Row(Modifier.fillMaxWidth().padding(horizontal=8.dp,vertical=5.dp).clip(RoundedCornerShape(23.dp)).background(MaterialTheme.colorScheme.surface).border(1.dp,MaterialTheme.colorScheme.outlineVariant,RoundedCornerShape(23.dp)).padding(4.dp),horizontalArrangement=Arrangement.SpaceEvenly){
        icons.forEach{(key,label,icon)->
            val selected=key==active
            Column(Modifier.weight(1f).height(62.dp).clip(RoundedCornerShape(17.dp)).then(if(selected)Modifier.background(Brush.linearGradient(listOf(Color(0xFF087F69),Color(0xFF172D40),Color(0xFF39326A))))else Modifier).clickable(enabled=enabled,role=Role.Tab){onSelect(key)},horizontalAlignment=Alignment.CenterHorizontally,verticalArrangement=Arrangement.Center){
                BadgedBox(badge={if(key=="Chats"&&unread>0)Badge(containerColor=MaterialTheme.colorScheme.primary){Text(unread.coerceAtMost(99).toString())}}){Icon(icon,label,tint=if(selected)Color.White else MaterialTheme.colorScheme.onSurfaceVariant,modifier=Modifier.size(24.dp))}
                Text(label,fontSize=11.sp,color=if(selected)Color.White else MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
}
@Composable fun StoryStrip(api:Api,stories:List<JSONObject>,add:()->Unit,open:(JSONObject)->Unit,highlights:Boolean=false){
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(vertical=6.dp),horizontalArrangement=Arrangement.spacedBy(13.dp)){
        Column(Modifier.width(64.dp).clickable(onClick=add),horizontalAlignment=Alignment.CenterHorizontally){Box(Modifier.size(57.dp).background(LoopGradient,CircleShape),contentAlignment=Alignment.Center){Icon(Icons.Default.Add,if(highlights)"New story" else "Add story",tint=Color.White)};Text(if(highlights)"New" else "Add story",fontSize=11.sp,maxLines=1)}
        val shown=if(highlights)stories else stories.distinctBy{it.optJSONObject("author")?.optString("id")}
        shown.forEach{story->Column(Modifier.width(64.dp).clickable{open(story)},horizontalAlignment=Alignment.CenterHorizontally){PersonAvatar(api,story.optJSONObject("author"),57);Text(if(highlights)story.optString("text").ifBlank{"Highlight"}else story.optJSONObject("author")?.optString("displayName").orEmpty().substringBefore(" "),fontSize=11.sp,maxLines=1,overflow=TextOverflow.Ellipsis)}}
    }
}
@Composable fun PostMedia(api:Api,post:JSONObject,play:()->Unit){
    val id=post.getString("id")
    val media=post.optJSONArray("mediaIds")
    if(post.optBoolean("hasVideo"))Box(Modifier.fillMaxWidth().aspectRatio(1.2f).clip(RoundedCornerShape(14.dp)).clickable(onClick=play),contentAlignment=Alignment.Center){RemoteImage(api,"/posts/$id/video/poster",Modifier.fillMaxSize(),ContentScale.Crop);Box(Modifier.size(52.dp).background(Color.Black.copy(alpha=0.5f),CircleShape),contentAlignment=Alignment.Center){Icon(Icons.Default.PlayArrow,"Play video",tint=Color.White,modifier=Modifier.size(30.dp))}}
    else if(media!=null && media.length()>0){val pager=androidx.compose.foundation.pager.rememberPagerState(pageCount={media.length()});androidx.compose.foundation.pager.HorizontalPager(state=pager,modifier=Modifier.fillMaxWidth().aspectRatio(1f)){index->RemoteImage(api,"/posts/$id/media/"+media.getString(index),Modifier.fillMaxSize(),ContentScale.Crop)};if(media.length()>1)Text("${pager.currentPage+1} / ${media.length()}",style=MaterialTheme.typography.labelSmall)}
}
@Composable fun PostTile(api:Api,post:JSONObject){
    val id=post.getString("id");val media=post.optJSONArray("mediaIds")
    Box(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.surfaceVariant),contentAlignment=Alignment.Center){
        if(post.optBoolean("hasVideo")){RemoteImage(api,"/posts/$id/video/poster",Modifier.fillMaxSize(),ContentScale.Crop);Icon(Icons.Default.PlayCircle,"Video",tint=Color.White,modifier=Modifier.align(Alignment.TopEnd).padding(6.dp))}
        else if(media!=null&&media.length()>0)RemoteImage(api,"/posts/$id/media/"+media.getString(0),Modifier.fillMaxSize(),ContentScale.Crop)
        else Text(post.optString("text"),Modifier.padding(9.dp),maxLines=4,overflow=TextOverflow.Ellipsis,style=MaterialTheme.typography.bodySmall)
    }
}
@Composable fun LocalPhotoPreview(uri:Uri,modifier:Modifier){
    val context=LocalContext.current
    var image by remember(uri){mutableStateOf<Bitmap?>(null)}
    LaunchedEffect(uri){image=withContext(Dispatchers.IO){try{val bounds=BitmapFactory.Options().apply{inJustDecodeBounds=true};context.contentResolver.openInputStream(uri)?.use{BitmapFactory.decodeStream(it,null,bounds)};val opts=BitmapFactory.Options().apply{inSampleSize=1;while(maxOf(bounds.outWidth,bounds.outHeight)/inSampleSize>1024)inSampleSize*=2};context.contentResolver.openInputStream(uri)?.use{BitmapFactory.decodeStream(it,null,opts)}}catch(_:Exception){null}}}
    Box(modifier.clip(RoundedCornerShape(16.dp)).background(MaterialTheme.colorScheme.surfaceVariant),contentAlignment=Alignment.Center){if(image!=null)Image(image!!.asImageBitmap(),"Selected photo",Modifier.fillMaxSize(),contentScale=ContentScale.Crop)else Text("Photo selected")}
}
fun shareText(context:Context,text:String){context.startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).apply{type="text/plain";putExtra(Intent.EXTRA_TEXT,text)},null))}
