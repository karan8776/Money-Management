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
 * Every incoming SMS. While the app is open, bank messages go straight to JavaScript.
 * Otherwise, with auto-add on, a bank transaction is handed to a background JavaScript
 * task that saves it and posts an "added" notification (SmsTaskService); if that can't
 * start, or auto-add is off, it posts a "tap to review" notification, and the app reads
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
      if (!SmsFilter.looksLikeTransaction(body)) continue
      if (SmsTaskService.start(context, sender, body, now)) continue
      SmsNotifier.show(context, body)
    }
  }
}

internal object SmsNotifier {
  private const val CHANNEL = "sms_capture"
  private const val NOTIFICATION_ID = 4711

  /** A bank transaction arrived and waits for the app to open: "tap to review". */
  fun show(context: Context, body: String) {
    val prefs = SmsPrefs.get(context)
    if (!prefs.getBoolean(SmsPrefs.ENABLED, false) || !prefs.getBoolean(SmsPrefs.NOTIFY, true)) return
    val count = prefs.getInt(SmsPrefs.COUNT, 0) + 1
    prefs.edit().putInt(SmsPrefs.COUNT, count).apply()
    val added = prefs.getInt(SmsPrefs.ADDED, 0)
    val text = if (prefs.getBoolean(SmsPrefs.HIDE_TEXT, false)) "Tap to review in Family Money." else body.take(240)
    post(context, title(added, count, detected = true), text, added + count)
  }

  /** The background task saved `added` transactions and kept `review` for a review. */
  fun captured(context: Context, added: Int, review: Int, text: String) {
    val prefs = SmsPrefs.get(context)
    if (!prefs.getBoolean(SmsPrefs.ENABLED, false) || !prefs.getBoolean(SmsPrefs.NOTIFY, true)) return
    if (added <= 0 && review <= 0) return
    val totalAdded = prefs.getInt(SmsPrefs.ADDED, 0) + maxOf(added, 0)
    val totalReview = prefs.getInt(SmsPrefs.COUNT, 0) + maxOf(review, 0)
    prefs.edit().putInt(SmsPrefs.ADDED, totalAdded).putInt(SmsPrefs.COUNT, totalReview).apply()
    val shown = if (prefs.getBoolean(SmsPrefs.HIDE_TEXT, false) || text.isBlank()) "Tap to see it in Family Money." else text.take(240)
    post(context, title(totalAdded, totalReview, detected = false), shown, totalAdded + totalReview)
  }

  private fun title(added: Int, review: Int, detected: Boolean): String {
    val parts = ArrayList<String>()
    if (added > 0) parts.add(if (added == 1) "Added from bank SMS" else "$added added from bank SMS")
    if (review > 0) {
      parts.add(
        when {
          added > 0 -> "$review to review"
          detected -> if (review == 1) "Bank transaction detected" else "$review bank transactions detected"
          else -> if (review == 1) "Bank SMS to review" else "$review bank SMS to review"
        }
      )
    }
    return parts.joinToString(" · ")
  }

  private fun post(context: Context, title: String, text: String, count: Int) {
    val prefs = SmsPrefs.get(context)
    val link = prefs.getString(SmsPrefs.LINK, null) ?: return
    val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      manager.createNotificationChannel(
        NotificationChannel(CHANNEL, "Bank SMS", NotificationManager.IMPORTANCE_DEFAULT).apply {
          description = "A bank, card or UPI transaction was added from an SMS, or waits for a review"
        }
      )
    }
    if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) return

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
      .setContentText("Tap to open Family Money.")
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
    SmsPrefs.get(context).edit().putInt(SmsPrefs.COUNT, 0).putInt(SmsPrefs.ADDED, 0).apply()
    (context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager)?.cancel(NOTIFICATION_ID)
  }
}
