package com.connectloop.nativeapp

import androidx.compose.runtime.*
import androidx.compose.foundation.layout.*
import androidx.compose.material3.Text
import androidx.compose.ui.Modifier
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

@androidx.annotation.OptIn(markerClass = [androidx.media3.common.util.UnstableApi::class])
@Composable
fun NativeVideo(api: Api, postId: String, foreground: Boolean, modifier: Modifier = Modifier.fillMaxWidth().height(280.dp), autoplay: Boolean = false) {
    val context = LocalContext.current
    var error by remember(postId) { mutableStateOf("") }
    val player = remember(postId) {
        ExoPlayer.Builder(context).setMediaSourceFactory(DefaultMediaSourceFactory(OkHttpDataSource.Factory(api.mediaClient()))).build().apply {
            setMediaItem(MediaItem.fromUri("https://connectloop.onrender.com/api/v1/posts/$postId/video"))
            addListener(object : Player.Listener {
                override fun onPlayerError(e: PlaybackException) { error = "Video unavailable. Close and retry." }
            })
            if(autoplay) { repeatMode = Player.REPEAT_MODE_ONE; volume = 0f }
            prepare()
        }
    }
    DisposableEffect(player) { onDispose { player.release() } }
    LaunchedEffect(foreground) { if (!foreground) player.pause() else if(autoplay) player.play() }
    Box(modifier) {
        AndroidView(factory = { PlayerView(it).apply { this.player = player } }, update = { it.player = player }, modifier = Modifier.fillMaxSize())
        if (error.isNotEmpty()) Text(error, color = androidx.compose.ui.graphics.Color.White, modifier=Modifier.align(androidx.compose.ui.Alignment.Center))
    }
}
