package app.familymoney.backgroundwork

import android.content.Context
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Keeps the app running while JavaScript finishes a long job (the AI assistant reading bank messages),
 * even with the screen off or another app open: a foreground service with a progress notification
 * and a wake lock, for as long as the job lasts. The job itself stays in JavaScript.
 */
class BackgroundWorkModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("BackgroundWork")

    /** Starts the service (or updates it if it is running). */
    Function("start") { title: String, text: String ->
      WorkService.start(context, title, text)
    }

    /** New progress for the notification; `total` 0 shows a moving bar. */
    Function("update") { title: String, text: String, done: Int, total: Int ->
      WorkService.update(title, text, done, total)
    }

    /** The job is over: the service and its notification go away. */
    Function("stop") {
      WorkService.stop()
    }

    /** A "finished" notification, for when the job ends while the app is in the background. */
    Function("notifyDone") { title: String, text: String ->
      WorkNotifier.done(context, title, text)
    }
  }

  private val context: Context
    get() = requireNotNull(appContext.reactContext) { "React Application Context is null" }
}
