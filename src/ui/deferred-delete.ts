import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

/**
 * Delete with a grace period: the row hides at once and an Undo is offered, but the real delete only runs
 * when the toast times out, another delete starts, the screen loses focus, the app leaves the foreground, or
 * the screen unmounts. Nothing is lost if the person walks away mid-undo.
 */
export function useDeferredDelete(commit: (id: string) => void) {
  const [pendingId, setPendingId] = useState<string | null>(null);
  const pending = useRef<string | null>(null);
  const commitRef = useRef(commit);
  useEffect(() => {
    commitRef.current = commit;
  }, [commit]);

  const flush = useCallback(() => {
    const id = pending.current;
    pending.current = null;
    setPendingId(null);
    if (id) commitRef.current(id);
  }, []);

  const request = useCallback((id: string) => {
    const prev = pending.current;
    if (prev && prev !== id) commitRef.current(prev);
    pending.current = id;
    setPendingId(id);
  }, []);

  const undo = useCallback(() => {
    pending.current = null;
    setPendingId(null);
  }, []);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s !== 'active') flush();
    });
    return () => {
      sub.remove();
      flush();
    };
  }, [flush]);

  useFocusEffect(useCallback(() => flush, [flush]));

  return { pendingId, request, undo, flush };
}
