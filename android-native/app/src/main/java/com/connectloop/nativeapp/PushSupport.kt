package com.connectloop.nativeapp

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.FirebaseMessaging
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import kotlinx.coroutines.tasks.await

object PushSupport {
    fun available(context: Context): Boolean = runCatching { FirebaseApp.getApps(context).isNotEmpty() || FirebaseApp.initializeApp(context) != null }.getOrDefault(false)
    suspend fun register(context: Context, api: Api) {
        check(available(context)) { "Configure Android Firebase first." }
        val token = FirebaseMessaging.getInstance().token.await()
        api.request("/push/device", "PUT", json("token" to token))
    }
    suspend fun test(context: Context, api: Api) {
        check(available(context)) { "Configure Android Firebase first." }
        check(Build.VERSION.SDK_INT < 33 || context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) { "Allow notification permission first." }
        val token = FirebaseMessaging.getInstance().token.await()
        api.request("/push/device", "PUT", json("token" to token))
        api.request("/push/test", "POST", json("token" to token))
    }
    suspend fun unregister(context: Context, api: Api) {
        if (available(context)) {
            try { val token = FirebaseMessaging.getInstance().token.await(); api.request("/push/device", "DELETE", json("token" to token)) }
            finally { FirebaseMessaging.getInstance().deleteToken().await() }
        }
        (context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager).cancelAll()
    }
}

class LoopMessagingService : FirebaseMessagingService() {
    override fun onMessageReceived(message: RemoteMessage) {
        if (!getSharedPreferences("push_preferences", MODE_PRIVATE).getBoolean("enabled", false)) return
        if (SessionVault(this).load() == null) return
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
        val kind = message.data["kind"] ?: return
        val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if(kind=="audio"||kind=="video"){IncomingAlerts.show(this,kind,message.data["sound"]!="0");return}
        if(kind=="missed")manager.cancel(IncomingAlerts.ID)
        // Generic notification text avoids exposing messages or account details on shared devices.
        val silent = message.data["sound"] == "0"
        val channel = if (silent) "connectloop_quiet" else "connectloop_updates"
        if (Build.VERSION.SDK_INT >= 26) manager.createNotificationChannel(NotificationChannel(channel, if (silent) "Quiet updates" else "ConnectLoop updates", if (silent) NotificationManager.IMPORTANCE_LOW else NotificationManager.IMPORTANCE_DEFAULT).apply { setShowBadge(true) })
        val intent = Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        val pending = PendingIntent.getActivity(this, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val builder = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, channel) else Notification.Builder(this)
        manager.notify((message.data["tag"] ?: kind).hashCode(), builder.setSmallIcon(android.R.drawable.ic_dialog_email).setContentTitle("ConnectLoop")
            .setContentText(when(kind) { "test" -> "Test notification received"; "message", "group" -> "New message"; "audio", "video" -> "Incoming call"; else -> "New activity" })
            .setVisibility(Notification.VISIBILITY_PRIVATE).setAutoCancel(true).setContentIntent(pending).setNumber(message.data["unread"]?.toIntOrNull()?.coerceAtLeast(0) ?: 0).build())
    }
}
