package app.familymoney.backgroundwork

import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.util.Log
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat

/**
 * A foreground service that only shows progress and holds a partial wake lock: while it runs, Android
 * doesn't freeze the app when it goes to the background or the screen turns off, so the JavaScript job
 * and its network requests keep going. Everything is done on the main thread, so start, update and
 * stop arrive in order; a stop that comes before the service has started is handled when it starts.
 */
class WorkService : Service() {
  private var wakeLock: PowerManager.WakeLock? = null

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    instance = this
    val power = getSystemService(Context.POWER_SERVICE) as? PowerManager
    wakeLock = power?.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "FamilyMoney:backgroundWork")?.apply {
      setReferenceCounted(false)
      acquire(MAX_RUN_MS)
    }
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    // Android requires startForeground soon after startForegroundService, even if the job is already over.
    try {
      ServiceCompat.startForeground(
        this,
        WorkNotifier.PROGRESS_ID,
        WorkNotifier.progress(this, state),
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC else 0
      )
    } catch (e: Exception) {
      Log.w(TAG, "Could not run in the foreground", e)
      finish()
      return START_NOT_STICKY
    }
    if (!wanted) finish()
    return START_NOT_STICKY
  }

  /** Android 15+ limits how long a data sync may run; the job goes on only while the app is open. */
  override fun onTimeout(startId: Int, fgsType: Int) {
    finish()
  }

  override fun onDestroy() {
    if (instance === this) instance = null
    wakeLock?.let { if (it.isHeld) it.release() }
    wakeLock = null
    super.onDestroy()
  }

  private fun refresh() {
    WorkNotifier.show(this, WorkNotifier.PROGRESS_ID, WorkNotifier.progress(this, state))
  }

  private fun finish() {
    // A start that comes while this one is stopping starts a new service.
    if (instance === this) instance = null
    ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
    stopSelf()
  }

  data class State(val title: String, val text: String, val done: Int, val total: Int)

  companion object {
    private const val TAG = "BackgroundWork"
    /** The wake lock lets go by itself after this, in case the job never says it is over. */
    private const val MAX_RUN_MS = 30 * 60 * 1000L

    private val main = Handler(Looper.getMainLooper())
    private var instance: WorkService? = null
    private var wanted = false
    private var state = State("", "", 0, 0)

    fun start(context: Context, title: String, text: String) {
      val app = context.applicationContext
      main.post {
        wanted = true
        state = State(title, text, 0, 0)
        val running = instance
        if (running != null) {
          running.refresh()
          return@post
        }
        try {
          ContextCompat.startForegroundService(app, Intent(app, WorkService::class.java))
        } catch (e: Exception) {
          // Not allowed from the background (Android 12+); the job still runs while the app is open.
          Log.w(TAG, "Could not start", e)
          wanted = false
        }
      }
    }

    fun update(title: String, text: String, done: Int, total: Int) {
      main.post {
        state = State(title, text, done, total)
        instance?.refresh()
      }
    }

    fun stop() {
      main.post {
        wanted = false
        instance?.finish()
      }
    }
  }
}
