import { requireOptionalNativeModule, type NativeModule } from 'expo';
import * as Notifications from 'expo-notifications';
import { AppState, Platform } from 'react-native';

/**
 * Keeps a long job (the AI assistant reading bank messages) going on Android with the screen off or
 * another app open, through the local `background-work` module (modules/background-work): a foreground
 * service with a progress notification. Elsewhere (iPhone, web, Expo Go) these do nothing, and the job
 * runs while the app is open.
 */

declare class BackgroundWorkModule extends NativeModule {
  start(title: string, text: string): void;
  update(title: string, text: string, done: number, total: number): void;
  stop(): void;
  notifyDone(title: string, text: string): void;
}

const native = Platform.OS === 'android' ? requireOptionalNativeModule<BackgroundWorkModule>('BackgroundWork') : null;

/** Long jobs keep going with the screen off or in another app. */
export const runsInBackground = !!native;

function safely(f: () => void): void {
  try {
    f();
  } catch {
    // The job goes on without the notification.
  }
}

export interface BackgroundJob {
  /** New progress for the notification. */
  update(text: string, done: number, total: number): void;
  /** The job is over. `finished` is shown as a notification if the app is in the background by then. */
  end(finished?: { title: string; text: string }): void;
}

/** Starts keeping the app running; call `end` when the job is over, however it ends. */
export async function startBackgroundJob(title: string, text: string): Promise<BackgroundJob> {
  if (!native) return { update: () => undefined, end: () => undefined };
  // Android 13+ hides the progress notification without this; the job runs either way.
  await Notifications.getPermissionsAsync()
    .then((p) => (p.granted || !p.canAskAgain ? p : Notifications.requestPermissionsAsync()))
    .catch(() => undefined);
  safely(() => native.start(title, text));
  let ended = false;
  return {
    update: (next, done, total) => {
      if (!ended) safely(() => native.update(title, next, done, total));
    },
    end: (finished) => {
      if (ended) return;
      ended = true;
      safely(() => native.stop());
      if (finished && AppState.currentState !== 'active') safely(() => native.notifyDone(finished.title, finished.text));
    },
  };
}
