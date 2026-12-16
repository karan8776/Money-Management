package app.familymoney.smsinbox

import android.content.Context
import android.content.Intent
import android.util.Log
import com.facebook.react.HeadlessJsTaskService
import com.facebook.react.bridge.Arguments
import com.facebook.react.jstasks.HeadlessJsTaskConfig

/**
 * Runs the JavaScript task that saves a bank SMS arriving while the app is closed
 * (registered in src/platform/sms-task.ts). React Native starts the JavaScript side
 * without any screen if it isn't running; the task opens the database on the phone,
 * adds the transaction and posts an "added" notification. Nothing leaves the phone.
 */
class SmsTaskService : HeadlessJsTaskService() {
  override fun getTaskConfig(intent: Intent?): HeadlessJsTaskConfig? {
    val extras = intent?.extras ?: return null
    val sender = extras.getString(EXTRA_SENDER) ?: return null
    val body = extras.getString(EXTRA_BODY) ?: return null
    val data = Arguments.createMap().apply {
      putString("sender", sender)
      putString("body", body)
      putDouble("receivedAt", extras.getLong(EXTRA_RECEIVED_AT, System.currentTimeMillis()).toDouble())
    }
    // Allowed in the foreground too: the app may be opened while the task is starting.
    return HeadlessJsTaskConfig(TASK, data, TIMEOUT_MS, true)
  }

  companion object {
    /** The name the task is registered with in JavaScript. */
    const val TASK = "FamilyMoneySmsCapture"
    private const val TAG = "SmsTaskService"
    private const val TIMEOUT_MS = 60_000L
    private const val EXTRA_SENDER = "sender"
    private const val EXTRA_BODY = "body"
    private const val EXTRA_RECEIVED_AT = "receivedAt"

    /**
     * Hands a bank message to the background task when auto-capture and auto-add are on.
     * False when it can't run (turned off, or Android refused to start it): the caller
     * falls back to a "tap to review" notification.
     */
    fun start(context: Context, sender: String, body: String, receivedAt: Long): Boolean {
      val prefs = SmsPrefs.get(context)
      if (!prefs.getBoolean(SmsPrefs.ENABLED, false) || !prefs.getBoolean(SmsPrefs.AUTO_ADD, false)) return false
      val intent = Intent(context, SmsTaskService::class.java)
        .putExtra(EXTRA_SENDER, sender)
        .putExtra(EXTRA_BODY, body)
        .putExtra(EXTRA_RECEIVED_AT, receivedAt)
      return try {
        // An app that has just received an SMS may start a service for a short while (Android 8+).
        context.startService(intent) ?: return false
        // Held until the task is over (released when the service stops).
        HeadlessJsTaskService.acquireWakeLockNow(context)
        true
      } catch (e: Exception) {
        Log.w(TAG, "Could not start the background task", e)
        false
      }
    }
  }
}
