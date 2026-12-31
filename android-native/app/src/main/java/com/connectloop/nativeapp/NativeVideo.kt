package com.connectloop.nativeapp

import androidx.compose.runtime.*
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.Alignment
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.media3.common.MediaItem
import androidx.media3.common.Player
import androidx.media3.common.PlaybackException
import androidx.media3.datasource.okhttp.OkHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.ui.PlayerView
import androidx.media3.ui.AspectRatioFrameLayout
import kotlinx.coroutines.delay

@androidx.annotation.OptIn(markerClass = [androidx.media3.common.util.UnstableApi::class])
@Composable
fun NativeVideo(api: Api, postId: String, foreground: Boolean, modifier: Modifier = Modifier.fillMaxWidth().height(280.dp), autoplay: Boolean = false, sharedMuted: Boolean? = null, onMuteChanged: ((Boolean)->Unit)? = null) {
    val context=LocalContext.current
    var error by remember(postId){mutableStateOf("")}
    var rendered by remember(postId){mutableStateOf(false)}
    var buffering by remember(postId){mutableStateOf(true)}
    var playing by remember(postId){mutableStateOf(false)}
    var localMuted by remember(postId){mutableStateOf(autoplay)}
    val muted=sharedMuted ?: localMuted
    var progress by remember(postId){mutableFloatStateOf(0f)}
    val player=remember(api,postId){
        ExoPlayer.Builder(context).setMediaSourceFactory(DefaultMediaSourceFactory(OkHttpDataSource.Factory(api.mediaClient()))).build().apply{
            setMediaItem(MediaItem.fromUri("https://connectloop.onrender.com/api/v1/posts/$postId/video"))
            if(autoplay){repeatMode=Player.REPEAT_MODE_ONE;volume=if(muted)0f else 1f}
        }
    }
    DisposableEffect(player){
        val listener=object:Player.Listener{
            override fun onPlayerError(e:PlaybackException){error="Unable to play this video";buffering=false}
            override fun onRenderedFirstFrame(){rendered=true}
            override fun onPlaybackStateChanged(state:Int){buffering=state==Player.STATE_BUFFERING}
            override fun onIsPlayingChanged(value:Boolean){playing=value}
        }
        player.addListener(listener);player.prepare()
        onDispose{player.removeListener(listener);player.release()}
    }
    LaunchedEffect(player,muted){player.volume=if(muted)0f else 1f}
    LaunchedEffect(foreground){if(!foreground)player.pause()else if(autoplay)player.play()}
    LaunchedEffect(player,autoplay){if(autoplay)while(true){val duration=player.duration;if(duration>0)progress=(player.currentPosition.toFloat()/duration).coerceIn(0f,1f);delay(250)}}
    Box(modifier.background(Color.Black),contentAlignment=Alignment.Center){
        AndroidView(factory={ctx->PlayerView(ctx).apply{this.player=player;useController=!autoplay;resizeMode=if(autoplay)AspectRatioFrameLayout.RESIZE_MODE_ZOOM else AspectRatioFrameLayout.RESIZE_MODE_FIT}},update={it.player=player},modifier=Modifier.fillMaxSize())
        if(autoplay && !rendered)RemoteImage(api,"/posts/$postId/video/poster",Modifier.fillMaxSize(),ContentScale.Crop)
        if(autoplay)Box(Modifier.fillMaxSize().clickable{if(player.isPlaying)player.pause()else player.play()})
        if(buffering && error.isBlank())CircularProgressIndicator(Modifier.size(34.dp),color=Color.White,strokeWidth=2.dp)
        if(autoplay && !playing && !buffering && error.isBlank())Box(Modifier.size(64.dp).background(Color.Black.copy(alpha=0.5f),CircleShape),contentAlignment=Alignment.Center){Icon(Icons.Default.PlayArrow,"Paused",tint=Color.White,modifier=Modifier.size(32.dp))}
        if(error.isNotBlank())Column(Modifier.background(Color.Black.copy(alpha=0.65f)).padding(16.dp),horizontalAlignment=Alignment.CenterHorizontally){Text(error,color=Color.White);TextButton(onClick={error="";rendered=false;buffering=true;player.prepare();player.play()}){Text("Retry")}}
        if(autoplay){
            IconButton(onClick={val next=!muted;localMuted=next;onMuteChanged?.invoke(next);player.volume=if(next)0f else 1f},modifier=Modifier.align(Alignment.TopEnd).padding(8.dp).background(Color.Black.copy(alpha=0.45f),CircleShape)){Icon(if(muted)Icons.Default.VolumeOff else Icons.Default.VolumeUp,if(muted)"Unmute" else "Mute",tint=Color.White)}
            LinearProgressIndicator(progress={progress},modifier=Modifier.align(Alignment.BottomCenter).fillMaxWidth().height(3.dp),color=Color(0xFF35E6C6),trackColor=Color.White.copy(alpha=0.25f))
        }
    }
}
