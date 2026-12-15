import '@/lib/polyfills';

import { router, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { AppState, Modal, StyleSheet, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { PaperProvider, Text, useTheme } from 'react-native-paper';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { openStore } from '@/db/client';
import type { Store } from '@/db/store';
import { unlock } from '@/platform/lock';
import { configureNotificationHandler } from '@/platform/reminders';
import { startSmsWatcher } from '@/platform/sms';
import { runStartupTasks } from '@/platform/startup';
import { DEVICE, isOnboarded } from '@/repos/setup';
import { AppearanceProvider, useAppearanceState } from '@/ui/appearance';
import { BrandMark, PulsingMark } from '@/ui/brand';
import { Icon } from '@/ui/components';
import { StoreProvider } from '@/ui/data';
import { registerFonts } from '@/ui/fonts';
import { haptic } from '@/ui/haptics';
import { Button } from '@/ui/kit';
import { darkTheme, lightTheme, navTheme } from '@/ui/theme';
import { Toast } from '@/ui/toast';

SplashScreen.preventAutoHideAsync().catch(() => undefined);
configureNotificationHandler();
registerFonts();

/** Lock again if the app was in the background longer than this. */
const RELOCK_AFTER_MS = 60_000;

export default function RootLayout() {
  const [store, setStore] = useState<Store | null>(null);
  const [error, setError] = useState<string | null>(null);
  const appearance = useAppearanceState(store);
  const dark = appearance.dark;
  const theme = dark ? darkTheme : lightTheme;

  useEffect(() => {
    openStore()
      .then(async (s) => {
        setStore(s);
        if (isOnboarded(s)) await runStartupTasks(s);
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => SplashScreen.hideAsync().catch(() => undefined));
  }, []);

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <AppearanceProvider value={appearance}>
          <PaperProvider theme={theme}>
            <ThemeProvider value={navTheme(theme, dark)}>
              <StatusBar style={dark ? 'light' : 'dark'} />
              {error ? (
                <Centered>
                  <Icon name="alert-circle-outline" size={40} color={theme.colors.error} />
                  <Text variant="headlineSmall">Could not open your data</Text>
                  <Text variant="bodyMedium" style={{ textAlign: 'center', color: theme.colors.onSurfaceVariant }}>
                    {error}
                  </Text>
                </Centered>
              ) : !store ? (
                <Centered>
                  <PulsingMark size={88} />
                </Centered>
              ) : (
                <StoreProvider store={store}>
                  <LockGate store={store}>
                    <Stack
                      screenOptions={{
                        headerShadowVisible: false,
                        headerStyle: {
                          backgroundColor: theme.colors.background,
                        },
                        headerTitleStyle: {
                          fontFamily: theme.fonts.titleLarge.fontFamily,
                          fontWeight: '700',
                          fontSize: 20,
                        },
                        contentStyle: {
                          backgroundColor: theme.colors.background,
                        },
                      }}
                    >
                      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
                      <Stack.Screen name="onboarding" options={{ headerShown: false }} />
                      <Stack.Screen
                        name="add"
                        options={{
                          presentation: 'modal',
                          title: 'Add transaction',
                        }}
                      />
                    </Stack>
                    <SmsCaptured store={store} />
                  </LockGate>
                </StoreProvider>
              )}
            </ThemeProvider>
          </PaperProvider>
        </AppearanceProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return <View style={styles.centered}>{children}</View>;
}

/** Bank SMS that arrive while the app is open, and on returning to it: a short note of what was captured. */
function SmsCaptured({ store }: { store: Store }) {
  const [note, setNote] = useState<string | null>(null);
  useEffect(
    () =>
      startSmsWatcher(store, ({ kept, autoAdded }) => {
        const waiting = kept - autoAdded;
        setNote([autoAdded ? `Added ${autoAdded} from bank SMS` : '', waiting ? `${waiting} bank SMS to review` : ''].filter(Boolean).join(' · '));
      }),
    [store],
  );
  return (
    <Toast
      visible={!!note}
      message={note ?? ''}
      icon="message-text-outline"
      onDismiss={() => setNote(null)}
      action={{ label: 'Open', onPress: () => router.push('/sms') }}
    />
  );
}

/**
 * Asks for fingerprint / PIN when the app lock is on: at start and after time in the background.
 * Once unlocked, the app stays mounted under the lock screen when it locks again, so work in progress
 * (a review being checked, the AI assistant filling it in) is still there after unlocking.
 */
function LockGate({ store, children }: { store: Store; children: React.ReactNode }) {
  const enabled = store.getDevice(DEVICE.lockEnabled) === '1';
  const [locked, setLocked] = useState(enabled);
  const [unlockedOnce, setUnlockedOnce] = useState(!enabled);

  useEffect(() => {
    let backgroundAt = 0;
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'background') backgroundAt = Date.now();
      if (state === 'active' && backgroundAt && Date.now() - backgroundAt > RELOCK_AFTER_MS) {
        if (store.getDevice(DEVICE.lockEnabled) === '1') setLocked(true);
      }
    });
    return () => sub.remove();
  }, [store]);

  const tryUnlock = () =>
    unlock().then((ok) => {
      if (!ok) {
        haptic.error();
        return;
      }
      haptic.success();
      setLocked(false);
      setUnlockedOnce(true);
    });

  useEffect(() => {
    if (locked) tryUnlock();
  }, [locked]);

  const lockScreen = <LockScreen onUnlock={tryUnlock} />;
  if (!unlockedOnce) return lockScreen;
  return (
    <>
      <View style={{ flex: 1 }} importantForAccessibility={locked ? 'no-hide-descendants' : 'auto'} aria-hidden={locked}>
        {children}
      </View>
      {locked ? <LockCover>{lockScreen}</LockCover> : null}
    </>
  );
}

function LockScreen({ onUnlock }: { onUnlock: () => void }) {
  const theme = useTheme();
  return (
    <View style={[styles.centered, { backgroundColor: theme.colors.background, gap: 20 }]}>
      <BrandMark size={96} />
      <View style={{ alignItems: 'center', gap: 6 }}>
        <Text variant="headlineMedium" style={{ textAlign: 'center' }}>
          Family Money is locked
        </Text>
        <Text variant="bodyMedium" style={{ textAlign: 'center', color: theme.colors.onSurfaceVariant }}>
          Use your fingerprint, face or screen lock to open it.
        </Text>
      </View>
      <Button mode="lime" icon="fingerprint" onPress={onUnlock} style={{ alignSelf: 'center', marginTop: 8 }}>
        Unlock
      </Button>
    </View>
  );
}

/** Covers the whole app while it is locked, dialogs and notes included (a window of its own). */
function LockCover({ children }: { children: React.ReactNode }) {
  const theme = useTheme();
  return (
    <Modal visible animationType="none" statusBarTranslucent navigationBarTranslucent onRequestClose={() => undefined}>
      <View style={{ flex: 1, backgroundColor: theme.colors.background }}>{children}</View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  centered: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    padding: 24,
  },
});
