import { Stack } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Button, Chip, Dialog, HelperText, Portal, Searchbar, Snackbar, Switch, Text, TextInput, useTheme } from 'react-native-paper';

import { complete, listModels, preset, PROVIDERS, type ModelInfo, type ProviderId } from '@/ai/providers';
import { aiSettings, deleteAiKey, getAiKey, saveAiSettings, setAiKey, withProvider, type AiSettings } from '@/ai/settings';
import { Card, Icon, muted } from '@/ui/components';
import { useStore } from '@/ui/data';

/** Settings → AI assistant: pick any provider and model, free ones first, and add the API key. */
export default function AiSettingsScreen() {
  const store = useStore();
  const theme = useTheme();
  const [settings, setSettings] = useState<AiSettings>(() => aiSettings(store));
  const [key, setKey] = useState('');
  const [savedKey, setSavedKey] = useState<string | null>(null);
  const [showKey, setShowKey] = useState(false);
  const [busy, setBusy] = useState<'test' | 'models' | null>(null);
  const [models, setModels] = useState<ModelInfo[] | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const p = preset(settings.provider);

  useEffect(() => {
    let live = true;
    getAiKey(settings.provider).then((k) => {
      if (!live) return;
      setSavedKey(k);
      setKey(k ?? '');
    });
    return () => {
      live = false;
    };
  }, [settings.provider]);

  const update = (next: AiSettings) => {
    setSettings(next);
    saveAiSettings(store, next);
  };

  const storeKey = async (): Promise<string | null> => {
    const k = key.trim();
    if (k && k !== savedKey) {
      await setAiKey(settings.provider, k);
      setSavedKey(k);
    }
    return k || null;
  };

  const test = async () => {
    setBusy('test');
    try {
      const k = await storeKey();
      const reply = await complete({ provider: settings.provider, model: settings.model, baseUrl: settings.baseUrl }, k, {
        system: 'You answer with JSON only.',
        prompt: 'Reply with {"ok": true}',
        json: true,
        maxTokens: 2000,
      });
      setMessage(/ok/i.test(reply) ? `Working: ${settings.model} answered.` : `${settings.model} answered, but oddly: ${reply.slice(0, 80)}`);
      if (!settings.enabled) update({ ...settings, enabled: true });
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const chooseModel = async () => {
    setBusy('models');
    try {
      const k = await storeKey();
      setModels(await listModels({ provider: settings.provider, model: settings.model, baseUrl: settings.baseUrl }, k));
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const removeKey = async () => {
    await deleteAiKey(settings.provider);
    setSavedKey(null);
    setKey('');
    setMessage(`${p.label} key removed from this phone.`);
  };

  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.background }}>
      <Stack.Screen options={{ title: 'AI assistant' }} />
      <ScrollView contentContainerStyle={styles.screen} keyboardShouldPersistTaps="handled">
        <Card style={{ gap: 8 }}>
          <View style={styles.row}>
            <Icon name="robot-outline" color={theme.colors.primary} size={26} />
            <Text variant="titleMedium" style={{ fontWeight: '700', flex: 1 }}>
              AI help for imports and bank SMS
            </Text>
            <Switch value={settings.enabled} onValueChange={(v) => update({ ...settings, enabled: v })} />
          </View>
          <Text variant="bodySmall" style={muted(theme)}>
            Statements and bank SMS are read on this phone first. When a file has an unusual layout, an AI model can work out its
            columns; for bank messages the app isn’t sure of, it can suggest the payee, account, category and transfers. You see exactly
            what is sent before it goes, with account, card and reference numbers, emails, balances and name or address lines hidden.
            Nothing is sent unless you tap Send, and nothing is added until you check it.
          </Text>
        </Card>

        <Text variant="labelLarge" style={styles.label}>
          Provider
        </Text>
        <View style={styles.chips}>
          {PROVIDERS.map((x) => (
            <Chip
              key={x.id}
              selected={x.id === settings.provider}
              mode={x.id === settings.provider ? 'flat' : 'outlined'}
              icon={x.id === settings.provider ? 'check' : x.free ? 'gift-outline' : undefined}
              onPress={() => {
                setModels(null);
                update(withProvider(settings, x.id as ProviderId));
              }}
            >
              {x.free ? `${x.label} · free` : x.label}
            </Chip>
          ))}
        </View>
        <HelperText type="info" style={styles.helper}>
          {p.keyHelp}
        </HelperText>

        {settings.provider === 'custom' ? (
          <TextInput
            mode="outlined"
            dense
            label="API address"
            placeholder="https://api.mistral.ai/v1"
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            value={settings.baseUrl ?? ''}
            onChangeText={(v) => update({ ...settings, baseUrl: v })}
          />
        ) : null}

        <TextInput
          mode="outlined"
          dense
          label={p.needsKey ? 'API key' : 'API key (if the service needs one)'}
          autoCapitalize="none"
          autoCorrect={false}
          secureTextEntry={!showKey}
          value={key}
          onChangeText={setKey}
          onBlur={storeKey}
          right={<TextInput.Icon icon={showKey ? 'eye-off' : 'eye'} onPress={() => setShowKey(!showKey)} />}
        />
        <HelperText type="info" style={styles.helper}>
          {savedKey ? 'Saved in this phone’s secure keystore. Not synced or backed up.' : 'Stored in this phone’s secure keystore only.'}
        </HelperText>

        <View style={[styles.row, { alignItems: 'flex-start' }]}>
          <TextInput
            mode="outlined"
            dense
            label="Model"
            placeholder={p.defaultModel || 'Tap Choose'}
            autoCapitalize="none"
            autoCorrect={false}
            value={settings.model}
            onChangeText={(v) => update({ ...settings, model: v })}
            style={{ flex: 1 }}
          />
          <Button mode="outlined" onPress={chooseModel} loading={busy === 'models'} disabled={!!busy} style={{ marginTop: 6 }}>
            Choose
          </Button>
        </View>
        <HelperText type="info" style={styles.helper}>
          Any model name the provider accepts works. “Choose” lists the models your key can use, free ones first.
        </HelperText>

        <Button mode="contained" icon="check-network-outline" onPress={test} loading={busy === 'test'} disabled={!!busy || !settings.model.trim()} contentStyle={styles.btn}>
          Save & test
        </Button>
        {savedKey ? (
          <Button icon="key-remove" onPress={removeKey} textColor={theme.colors.error}>
            Remove {p.label} key
          </Button>
        ) : null}
      </ScrollView>

      <ModelDialog
        models={models}
        onDismiss={() => setModels(null)}
        onPick={(m) => {
          update({ ...settings, model: m });
          setModels(null);
        }}
      />
      <Snackbar visible={!!message} onDismiss={() => setMessage(null)} duration={6000}>
        {message}
      </Snackbar>
    </View>
  );
}

function ModelDialog({ models, onDismiss, onPick }: { models: ModelInfo[] | null; onDismiss: () => void; onPick: (id: string) => void }) {
  const theme = useTheme();
  const [query, setQuery] = useState('');
  const hasFree = !!models?.some((m) => m.free) && !!models?.some((m) => !m.free);
  const [freeOnly, setFreeOnly] = useState(true);
  const shown = useMemo(
    () =>
      (models ?? [])
        .filter((m) => !hasFree || !freeOnly || m.free)
        .filter((m) => !query || `${m.id} ${m.name ?? ''}`.toLowerCase().includes(query.toLowerCase()))
        .slice(0, 200),
    [models, query, freeOnly, hasFree],
  );
  return (
    <Portal>
      <Dialog visible={!!models} onDismiss={onDismiss} style={styles.dialog}>
        <Dialog.Title>Choose a model</Dialog.Title>
        <View style={{ paddingHorizontal: 16, gap: 8 }}>
          <Searchbar placeholder="Search" value={query} onChangeText={setQuery} style={{ height: 44 }} inputStyle={{ minHeight: 0 }} />
          {hasFree ? (
            <Chip selected={freeOnly} showSelectedCheck icon="gift-outline" onPress={() => setFreeOnly(!freeOnly)} style={{ alignSelf: 'flex-start' }}>
              Free only
            </Chip>
          ) : null}
        </View>
        <Dialog.ScrollArea style={{ maxHeight: 400, paddingHorizontal: 0, marginTop: 8 }}>
          <ScrollView>
            {models === null ? <ActivityIndicator style={{ margin: 24 }} /> : null}
            {shown.map((m) => (
              <Pressable key={m.id} onPress={() => onPick(m.id)} style={styles.choice}>
                <View style={{ flex: 1 }}>
                  <Text variant="bodyMedium">{m.name && m.name !== m.id ? m.name : m.id}</Text>
                  {m.name && m.name !== m.id ? (
                    <Text variant="bodySmall" style={muted(theme)}>
                      {m.id}
                    </Text>
                  ) : null}
                </View>
                {m.free ? (
                  <Text variant="labelSmall" style={{ color: theme.colors.primary }}>
                    FREE
                  </Text>
                ) : null}
              </Pressable>
            ))}
            {models && !shown.length ? (
              <Text variant="bodySmall" style={[muted(theme), { padding: 24 }]}>
                No models match.
              </Text>
            ) : null}
          </ScrollView>
        </Dialog.ScrollArea>
        <Dialog.Actions>
          <Button onPress={onDismiss}>Cancel</Button>
        </Dialog.Actions>
      </Dialog>
    </Portal>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 16, gap: 10, paddingBottom: 48, maxWidth: 720, width: '100%', alignSelf: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  label: { marginTop: 6 },
  helper: { paddingHorizontal: 0, marginTop: -6 },
  btn: { paddingVertical: 6 },
  dialog: { maxWidth: 560, alignSelf: 'center', width: '92%' },
  choice: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 24, paddingVertical: 10 },
});
