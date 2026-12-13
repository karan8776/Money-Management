package app.familymoney.smsinbox

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Telephony
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat

/**
 * Every incoming SMS. While the app is open, bank messages go straight to JavaScript;
 * otherwise a bank transaction posts a "tap to review" notification, and the app reads
 * the message from the inbox when it next opens.
 */
class SmsReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action != Telephony.Sms.Intents.SMS_RECEIVED_ACTION) return
    val parts = try {
      Telephony.Sms.Intents.getMessagesFromIntent(intent)
    } catch (e: Exception) {
      null
    } ?: return

    // A long SMS arrives in parts: join them per sender.
    val bySender = LinkedHashMap<String, StringBuilder>()
    for (part in parts) {
      if (part == null) continue
      val sender = part.displayOriginatingAddress ?: part.originatingAddress ?: continue
      bySender.getOrPut(sender) { StringBuilder() }.append(part.displayMessageBody ?: part.messageBody ?: "")
    }

    val now = System.currentTimeMillis()
    for ((sender, text) in bySender) {
      if (!SmsFilter.isBankSender(sender)) continue
      val body = text.toString().trim()
      if (body.isEmpty()) continue
      val sms = mapOf<String, Any?>("sender" to sender, "body" to body, "receivedAt" to now.toDouble())
      if (SmsBridge.deliver(sms)) continue
      if (SmsFilter.looksLikeTransaction(body)) SmsNotifier.show(context, body)
    }
  }
}

internal object SmsNotifier {
  private const val CHANNEL = "sms_capture"
  private const val NOTIFICATION_ID = 4711

  fun show(context: Context, body: String) {
    val prefs = SmsPrefs.get(context)
    if (!prefs.getBoolean(SmsPrefs.ENABLED, false) || !prefs.getBoolean(SmsPrefs.NOTIFY, true)) return
    val link = prefs.getString(SmsPrefs.LINK, null) ?: return
    val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      manager.createNotificationChannel(
        NotificationChannel(CHANNEL, "Bank SMS detected", NotificationManager.IMPORTANCE_DEFAULT).apply {
          description = "A bank, card or UPI message arrived: tap to review it"
        }
      )
    }
    if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) return

    val count = prefs.getInt(SmsPrefs.COUNT, 0) + 1
    prefs.edit().putInt(SmsPrefs.COUNT, count).apply()
    val title = if (count == 1) "Bank transaction detected" else "$count bank transactions detected"
    val text = if (prefs.getBoolean(SmsPrefs.HIDE_TEXT, false)) "Tap to review in Family Money." else body.take(240)

    val open = Intent(Intent.ACTION_VIEW, Uri.parse(link)).apply {
      setPackage(context.packageName)
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    }
    val pending = PendingIntent.getActivity(
      context,
      NOTIFICATION_ID,
      open,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )
    val icon = context.resources.getIdentifier("notification_icon", "drawable", context.packageName)
    // On the lock screen: only that something arrived, never the message.
    val lockScreen = NotificationCompat.Builder(context, CHANNEL)
      .setSmallIcon(if (icon != 0) icon else android.R.drawable.stat_notify_chat)
      .setContentTitle(title)
      .setContentText("Tap to review in Family Money.")
      .build()
    val notification = NotificationCompat.Builder(context, CHANNEL)
      .setSmallIcon(if (icon != 0) icon else android.R.drawable.stat_notify_chat)
      .setColor(0xFF0F766E.toInt())
      .setContentTitle(title)
      .setContentText(text)
      .setStyle(NotificationCompat.BigTextStyle().bigText(text))
      .setNumber(count)
      .setContentIntent(pending)
      .setAutoCancel(true)
      .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
      .setPublicVersion(lockScreen)
      .setCategory(NotificationCompat.CATEGORY_STATUS)
      .build()
    try {
      manager.notify(NOTIFICATION_ID, notification)
    } catch (e: SecurityException) {
      // Notifications not allowed: the app still reads the message when it opens.
    }
  }

  fun clear(context: Context) {
    SmsPrefs.get(context).edit().putInt(SmsPrefs.COUNT, 0).apply()
    (context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager)?.cancel(NOTIFICATION_ID)
  }
}
