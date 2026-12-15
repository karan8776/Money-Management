import * as SystemUI from 'expo-system-ui';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Appearance, Platform, useColorScheme } from 'react-native';

import type { Store } from '@/db/store';
import { DEVICE } from '@/repos/setup';

import { setHapticsEnabled } from './haptics';
import type { ThemeMode } from './theme';
import { palettes } from './tokens';

interface AppearanceState {
  mode: ThemeMode;
  /** The look in effect now. */
  dark: boolean;
  setMode: (mode: ThemeMode) => void;
  haptics: boolean;
  setHaptics: (on: boolean) => void;
}

const Ctx = createContext<AppearanceState | null>(null);

function readMode(store: Store | null): ThemeMode {
  const v = store?.getDevice(DEVICE.themeMode);
  return v === 'light' || v === 'dark' ? v : 'system';
}

function applyMode(mode: ThemeMode) {
  if (Platform.OS === 'web') return;
  Appearance.setColorScheme?.(mode === 'system' ? 'auto' : mode);
}

/**
 * Theme mode and haptics for this phone. Before the store opens it follows the system; once it
 * opens, the saved choice applies (to the native chrome too, so dialogs and the keyboard match).
 */
export function useAppearanceState(store: Store | null): AppearanceState {
  const scheme = useColorScheme();
  // What was changed in this session; otherwise what the store has saved.
  const [changed, setChanged] = useState<{ mode?: ThemeMode; haptics?: boolean }>({});
  const mode = changed.mode ?? readMode(store);
  const haptics = changed.haptics ?? store?.getDevice(DEVICE.haptics) !== '0';

  useEffect(() => {
    setHapticsEnabled(haptics);
  }, [haptics]);

  useEffect(() => {
    if (store) applyMode(mode);
  }, [store, mode]);

  const dark = mode === 'system' ? scheme === 'dark' : mode === 'dark';

  useEffect(() => {
    SystemUI.setBackgroundColorAsync(palettes[dark ? 'dark' : 'light'].bg).catch(() => undefined);
  }, [dark]);

  const setMode = useCallback(
    (m: ThemeMode) => {
      store?.setDevice(DEVICE.themeMode, m === 'system' ? null : m);
      setChanged((c) => ({ ...c, mode: m }));
    },
    [store],
  );

  const setHaptics = useCallback(
    (on: boolean) => {
      store?.setDevice(DEVICE.haptics, on ? null : '0');
      setChanged((c) => ({ ...c, haptics: on }));
    },
    [store],
  );

  return useMemo(() => ({ mode, dark, setMode, haptics, setHaptics }), [mode, dark, setMode, haptics, setHaptics]);
}

export function AppearanceProvider({ value, children }: { value: AppearanceState; children: ReactNode }) {
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAppearance(): AppearanceState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAppearance outside AppearanceProvider');
  return v;
}
