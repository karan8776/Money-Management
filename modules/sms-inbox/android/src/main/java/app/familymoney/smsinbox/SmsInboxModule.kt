package app.familymoney.smsinbox

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.provider.Telephony
import androidx.core.content.ContextCompat
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Reads bank messages from the phone's SMS inbox and passes new ones to JavaScript as
 * they arrive: to the open app, or (app closed, auto-add on) to a headless JavaScript
 * task that saves them (SmsTaskService). Only messages from alphanumeric sender ids
 * (banks, "VM-HDFCBK") ever leave this module; messages from phone numbers are never
 * read past the sender. Parsing and saving happen in JavaScript, on the phone.
 */
class SmsInboxModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("SmsInbox")

    Events(EVENT_MESSAGE)

    /** Bank messages received after `after` (ms), oldest first, at most `limit`. */
    AsyncFunction("readInbox") { after: Double, limit: Int ->
      readInbox(context, after.toLong(), limit.coerceIn(1, 2000))
    }

    /** Settings the receiver needs while the app is closed. */
    Function("configure") { enabled: Boolean, notify: Boolean, hideText: Boolean, link: String ->
      SmsPrefs.get(context).edit()
        .putBoolean(SmsPrefs.ENABLED, enabled)
        .putBoolean(SmsPrefs.NOTIFY, notify)
        .putBoolean(SmsPrefs.HIDE_TEXT, hideText)
        .putString(SmsPrefs.LINK, link)
        .apply()
      if (!enabled || !notify) SmsNotifier.clear(context)
    }

    /** Auto-add on: messages arriving while the app is closed are saved in the background. */
    Function("setAutoAdd") { autoAdd: Boolean ->
      SmsPrefs.get(context).edit().putBoolean(SmsPrefs.AUTO_ADD, autoAdd).apply()
    }

    /**
     * From the background task: `added` transactions were saved and `review` messages wait for
     * a review. `text` describes the latest one; it is left out when amounts are hidden.
     */
    Function("notifyCaptured") { added: Int, review: Int, text: String ->
      SmsNotifier.captured(context, added, review, text)
    }

    /** The app is open and has read the inbox: the "detected" notification is done with. */
    Function("clearNotifications") {
      SmsNotifier.clear(context)
    }

    OnCreate {
      SmsBridge.foreground = true
    }

    OnStartObserving {
      SmsBridge.observer = { sms -> this@SmsInboxModule.sendEvent(EVENT_MESSAGE, sms) }
    }

    OnStopObserving {
      SmsBridge.observer = null
    }

    OnDestroy {
      SmsBridge.observer = null
    }

    OnActivityEntersForeground {
      SmsBridge.foreground = true
    }

    OnActivityEntersBackground {
      SmsBridge.foreground = false
    }
  }

  private val context: Context
    get() = requireNotNull(appContext.reactContext) { "React Application Context is null" }

  companion object {
    const val EVENT_MESSAGE = "onMessage"
  }
}

/** Reads the inbox from `after` on. `readTo` is where the next read should start. */
internal fun readInbox(context: Context, after: Long, limit: Int): Map<String, Any?> {
  val messages = ArrayList<Map<String, Any?>>()
  var readTo = after
  var done = true
  if (ContextCompat.checkSelfPermission(context, Manifest.permission.READ_SMS) != PackageManager.PERMISSION_GRANTED) {
    return mapOf("messages" to messages, "readTo" to after.toDouble(), "done" to true, "permission" to false)
  }
  val projection = arrayOf(Telephony.Sms.ADDRESS, Telephony.Sms.BODY, Telephony.Sms.DATE)
  context.contentResolver.query(
    Telephony.Sms.Inbox.CONTENT_URI,
    projection,
    "${Telephony.Sms.DATE} > ?",
    arrayOf(after.toString()),
    "${Telephony.Sms.DATE} ASC"
  )?.use { cursor ->
    val addressCol = cursor.getColumnIndexOrThrow(Telephony.Sms.ADDRESS)
    val bodyCol = cursor.getColumnIndexOrThrow(Telephony.Sms.BODY)
    val dateCol = cursor.getColumnIndexOrThrow(Telephony.Sms.DATE)
    while (cursor.moveToNext()) {
      if (messages.size >= limit) {
        done = false
        break
      }
      val date = cursor.getLong(dateCol)
      readTo = maxOf(readTo, date)
      val address = cursor.getString(addressCol) ?: continue
      if (!SmsFilter.isBankSender(address)) continue
      val body = cursor.getString(bodyCol) ?: continue
      messages.add(mapOf("sender" to address, "body" to body, "receivedAt" to date.toDouble()))
    }
  }
  return mapOf("messages" to messages, "readTo" to readTo.toDouble(), "done" to done, "permission" to true)
}

/** Hands messages from the receiver to JavaScript while the app is open. */
internal object SmsBridge {
  @Volatile
  var observer: ((Map<String, Any?>) -> Unit)? = null

  @Volatile
  var foreground = false

  /** True when JavaScript took the message (the app is open and listening). */
  fun deliver(sms: Map<String, Any?>): Boolean {
    val o = observer ?: return false
    if (!foreground) return false
    return try {
      o(sms)
      true
    } catch (e: Exception) {
      false
    }
  }
}

internal object SmsPrefs {
  const val ENABLED = "enabled"
  const val NOTIFY = "notify"
  const val HIDE_TEXT = "hideText"
  const val LINK = "link"
  const val AUTO_ADD = "autoAdd"
  const val COUNT = "count"
  const val ADDED = "added"

  fun get(context: Context) = context.getSharedPreferences("app.familymoney.smsinbox", Context.MODE_PRIVATE)
}

/** Cheap checks done in Kotlin; JavaScript reads the message properly. */
internal object SmsFilter {
  private val digitsOnly = Regex("^\\+?\\d[\\d\\s-]*$")
  private val amount = Regex("(?i)(\\brs\\.?|\\binr|₹)\\s*[0-9]")
  private val moved = Regex("(?i)\\b(debited|credited|spent|sent|received|withdrawn|paid|deposited|transferred|refunded|purchase)\\b")
  private val surelyMoved = Regex("(?i)\\b(debited|credited|spent|withdrawn)\\b")
  private val code = Regex("(?i)\\botp\\b|one[\\s-]*time[\\s-]*pass|verification\\s*code")
  private val notMoved = Regex(
    "(?i)will be (auto[\\s-]*)?(debited|deducted|charged|paid)|\\bis due\\b|has requested|collect request|\\b(declined|failed|unsuccessful)\\b"
  )

  /** Banks send from registered alphanumeric ids; people send from phone numbers. */
  fun isBankSender(sender: String): Boolean {
    val s = sender.trim()
    if (s.isEmpty() || s.contains('@')) return false
    return s.any { it.isLetter() } && !digitsOnly.matches(s)
  }

  /** Worth a notification: money already moved (not an OTP, reminder, request or failure). */
  fun looksLikeTransaction(body: String): Boolean {
    if (!amount.containsMatchIn(body) || !moved.containsMatchIn(body)) return false
    if (notMoved.containsMatchIn(body)) return false
    if (code.containsMatchIn(body) && !surelyMoved.containsMatchIn(body)) return false
    return true
  }
}
