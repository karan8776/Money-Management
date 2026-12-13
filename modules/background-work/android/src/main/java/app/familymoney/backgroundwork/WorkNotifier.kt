package app.familymoney.backgroundwork

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat

/** The progress notification of a running job, and the one saying it finished. */
internal object WorkNotifier {
  const val PROGRESS_ID = 4721
  private const val DONE_ID = 4722
  private const val PROGRESS_CHANNEL = "background_work"
  private const val DONE_CHANNEL = "background_work_done"
  private const val COLOR = 0xFF0F766E.toInt()

  fun progress(context: Context, state: WorkService.State): Notification {
    channels(context)
    return NotificationCompat.Builder(context, PROGRESS_CHANNEL)
      .setSmallIcon(icon(context))
      .setColor(COLOR)
      .setContentTitle(state.title)
      .setContentText(state.text)
      .setProgress(state.total, state.done, state.total <= 0)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setSilent(true)
      .setContentIntent(openApp(context))
      .setCategory(NotificationCompat.CATEGORY_PROGRESS)
      .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
      .build()
  }

  fun done(context: Context, title: String, text: String) {
    channels(context)
    val notification = NotificationCompat.Builder(context, DONE_CHANNEL)
      .setSmallIcon(icon(context))
      .setColor(COLOR)
      .setContentTitle(title)
      .setContentText(text)
      .setStyle(NotificationCompat.BigTextStyle().bigText(text))
      .setContentIntent(openApp(context))
      .setAutoCancel(true)
      .setCategory(NotificationCompat.CATEGORY_STATUS)
      .build()
    show(context, DONE_ID, notification)
  }

  fun show(context: Context, id: Int, notification: Notification) {
    if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) return
    val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
    try {
      manager.notify(id, notification)
    } catch (_: SecurityException) {
      // Notifications not allowed: the job still runs.
    }
  }

  private fun channels(context: Context) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
    manager.createNotificationChannel(
      NotificationChannel(PROGRESS_CHANNEL, "Working in the background", NotificationManager.IMPORTANCE_LOW).apply {
        description = "Shown while the AI assistant reads bank messages, so it keeps going with the screen off"
        setShowBadge(false)
      }
    )
    manager.createNotificationChannel(
      NotificationChannel(DONE_CHANNEL, "Background work finished", NotificationManager.IMPORTANCE_DEFAULT).apply {
        description = "The AI assistant finished while the app was in the background"
      }
    )
  }

  private fun icon(context: Context): Int {
    val id = context.resources.getIdentifier("notification_icon", "drawable", context.packageName)
    return if (id != 0) id else android.R.drawable.stat_notify_sync
  }

  private fun openApp(context: Context): PendingIntent? {
    val launch = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return null
    launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED)
    return PendingIntent.getActivity(context, PROGRESS_ID, launch, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
  }
}
