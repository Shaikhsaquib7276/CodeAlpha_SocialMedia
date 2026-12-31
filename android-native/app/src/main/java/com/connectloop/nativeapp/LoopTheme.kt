package com.connectloop.nativeapp

import androidx.compose.animation.core.*
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.material.icons.filled.ArrowForward
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.AutoAwesome
import androidx.compose.material.icons.filled.Forum
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

internal val LoopGradient = Brush.linearGradient(listOf(Color(0xFF086E60),Color(0xFF138D86),Color(0xFF6256CE)))
@Composable
fun LoopTheme(dark:Boolean,content:@Composable ()->Unit) {
    val scheme = if(dark) darkColorScheme(primary=Color(0xFF35E6C6),onPrimary=Color(0xFF00382D),primaryContainer=Color(0xFF07514A),onPrimaryContainer=Color(0xFFD3FFF0),secondary=Color(0xFFC9BAFF),background=Color(0xFF08141D),surface=Color(0xFF12212F),surfaceVariant=Color(0xFF1D3040),onSurface=Color(0xFFF2F6F5),onSurfaceVariant=Color(0xFFB7C6D2),outlineVariant=Color(0xFF34465B),secondaryContainer=Color(0xFF174F50),onSecondaryContainer=Color(0xFFBFFFEF)) else lightColorScheme(primary=Color(0xFF087E6B),onPrimary=Color.White,primaryContainer=Color(0xFFD2F4E7),onPrimaryContainer=Color(0xFF0B362D),secondary=Color(0xFF6556C6),background=Color(0xFFF7F9FA),surface=Color.White,surfaceVariant=Color(0xFFE9F0F0),onSurface=Color(0xFF16252A),onSurfaceVariant=Color(0xFF546B70))
    val base=Typography()
    MaterialTheme(colorScheme=scheme,typography=base.copy(
        headlineLarge=base.headlineLarge.copy(fontFamily=FontFamily.SansSerif,fontWeight=FontWeight.ExtraBold,letterSpacing=(-1).sp),
        headlineSmall=base.headlineSmall.copy(fontFamily=FontFamily.SansSerif,fontWeight=FontWeight.ExtraBold,letterSpacing=(-0.6).sp),
        titleLarge=base.titleLarge.copy(fontWeight=FontWeight.Bold,letterSpacing=(-0.4).sp),
        titleMedium=base.titleMedium.copy(fontWeight=FontWeight.SemiBold),
        bodyLarge=base.bodyLarge.copy(lineHeight=23.sp),
        bodyMedium=base.bodyMedium.copy(lineHeight=20.sp)
    ),shapes=Shapes(small=RoundedCornerShape(10.dp),medium=RoundedCornerShape(16.dp),large=RoundedCornerShape(24.dp)),content=content)
}
@Composable fun LoopBrand(size:Int) {
    Box(Modifier.size(size.dp).clip(RoundedCornerShape((size*0.28).dp)).background(LoopGradient),contentAlignment=Alignment.Center) {
        Icon(Icons.Default.Forum,contentDescription="ConnectLoop",tint=Color.White,modifier=Modifier.size((size*0.55).dp))
    }
}
@Composable fun AuthHero() {
    val transition=rememberInfiniteTransition(label="brand")
    val float by transition.animateFloat(initialValue=0f,targetValue=-5f,animationSpec=infiniteRepeatable(tween(1800,easing=FastOutSlowInEasing),RepeatMode.Reverse),label="float")
    Box(Modifier.fillMaxWidth().height(168.dp).clip(RoundedCornerShape(28.dp)).background(LoopGradient).padding(22.dp)) {
        Column(Modifier.align(Alignment.BottomStart)) {
            Text("ConnectLoop",color=Color.White,fontWeight=FontWeight.ExtraBold,fontSize=30.sp,letterSpacing=(-1).sp)
            Text("Life is better connected.",color=Color.White.copy(alpha=0.84f),fontSize=14.sp)
        }
        Icon(Icons.Default.AutoAwesome,null,Modifier.align(Alignment.TopEnd).graphicsLayer{ translationY=float }.size(60.dp),tint=Color.White.copy(alpha=.8f))
    }
}
@Composable fun ProfileStat(value:String,label:String) { Column(horizontalAlignment=Alignment.CenterHorizontally) { Text(value,fontWeight=FontWeight.ExtraBold,style=MaterialTheme.typography.titleLarge); Text(label,style=MaterialTheme.typography.labelSmall,color=MaterialTheme.colorScheme.onSurfaceVariant) } }
@Composable fun LoopEmpty(text:String,busy:Boolean) { Column(Modifier.fillMaxWidth().padding(36.dp),horizontalAlignment=Alignment.CenterHorizontally,verticalArrangement=Arrangement.spacedBy(12.dp)) { if(busy) CircularProgressIndicator(Modifier.size(26.dp),strokeWidth=2.dp) else Icon(Icons.Default.Forum,null,Modifier.size(42.dp),tint=MaterialTheme.colorScheme.primary); Text(text,style=MaterialTheme.typography.titleMedium,color=MaterialTheme.colorScheme.onSurfaceVariant) } }

@Composable fun ReferenceLoginHero() {
    Column(Modifier.fillMaxWidth(),horizontalAlignment=Alignment.CenterHorizontally) {
        androidx.compose.foundation.Image(painter=androidx.compose.ui.res.painterResource(R.drawable.login_hero),contentDescription="ConnectLoop social connections illustration",modifier=Modifier.fillMaxWidth().aspectRatio(400f/181f),contentScale=androidx.compose.ui.layout.ContentScale.Fit)
        Row(Modifier.padding(vertical=5.dp),verticalAlignment=Alignment.CenterVertically,horizontalArrangement=Arrangement.Center){LoopBrand(35);Spacer(Modifier.width(9.dp));Text("ConnectLoop",fontSize=27.sp,fontWeight=FontWeight.ExtraBold,letterSpacing=(-0.8).sp,color=Color.White)}
    }
}
@Composable fun referenceLoginFieldColors()=OutlinedTextFieldDefaults.colors(
    focusedBorderColor=Color(0xFF35E6C6),unfocusedBorderColor=Color(0xFF475A72),
    focusedContainerColor=Color(0xFF0D1B28),unfocusedContainerColor=Color(0xFF0D1B28),
    focusedTextColor=Color.White,unfocusedTextColor=Color.White,
    focusedPlaceholderColor=Color(0xFFB7C6D2),unfocusedPlaceholderColor=Color(0xFFB7C6D2),
    focusedLeadingIconColor=Color.White,unfocusedLeadingIconColor=Color(0xFFE5EDF1)
)
@Composable fun ReferenceLoginAction(label:String,modifier:Modifier=Modifier,enabled:Boolean,onClick:()->Unit){
    val shape=RoundedCornerShape(28.dp)
    Box(modifier.height(50.dp).clip(shape).background(if(enabled)Brush.verticalGradient(listOf(Color(0xFF16B8A3),Color(0xFF07665F),Color(0xFF124E55))) else Brush.verticalGradient(listOf(Color(0xFF334B51),Color(0xFF263940)))).then(if(enabled)Modifier.border(1.5.dp,Brush.linearGradient(listOf(Color(0xFF58FFE2),Color(0xFF2CC6B5),Color(0xFF8776E6))),shape)else Modifier).clickable(enabled=enabled,onClick=onClick),contentAlignment=Alignment.Center){
        Row(verticalAlignment=Alignment.CenterVertically,horizontalArrangement=Arrangement.spacedBy(9.dp)){Text(label,fontSize=16.sp,fontWeight=FontWeight.Bold,color=Color.White);Icon(Icons.Default.ArrowForward,null,tint=Color.White,modifier=Modifier.size(22.dp))}
    }
}
