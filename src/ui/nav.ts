import { router } from 'expo-router';

/** Back if there is a previous screen (e.g. opened from a link), otherwise Home. */
export function goBack(): void {
  if (router.canGoBack()) router.back();
  else router.replace('/');
}
