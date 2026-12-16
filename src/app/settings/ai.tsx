import { Stack } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { complete, listModels, preset, PROVIDERS, type ModelInfo, type ProviderId } from '@/ai/providers';
import { aiSettings, deleteAiKey, getAiKey, saveAiSettings, setAiKey, withProvider, type AiSettings } from '@/ai/settings';
import { Icon } from '@/ui/components';
import { useStore } from '@/ui/data';
import { Button, Chip, Field, Hint, IconTile, Pressable, SearchField, Section, Sheet, Toggle } from '@/ui/kit';
import { useTokens } from '@/ui/theme';
import { useToast } from '@/ui/toast';
import { layout, radius, space, type } from '@/ui/tokens';

/** Settings → AI assistant: pick any provider and model, free ones first, and add the API key. */
export default function AiSettingsScreen() {
  const store = useStore();
  const t = useTokens();
  const [settings, setSettings] = useState<AiSettings>(() => aiSettings(store));
  const [key, setKey] = useState('');
  const [savedKey, setSavedKey] = useState<string | null>(null);
  const [showKey, setShowKey] = useState(false);
  const [busy, setBusy] = useState<'test' | 'models' | null>(null);
  const [models, setModels] = useState<ModelInfo[] | null>(null);
  const { show: setMessage, toast } = useToast({ duration: 6000 });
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
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <Stack.Screen options={{ title: 'AI assistant' }} />
      <ScrollView contentContainerStyle={styles.screen} keyboardShouldPersistTaps="handled">
        <View style={[styles.card, { backgroundColor: t.surface, borderColor: t.hairline }]}>
          <View style={styles.row}>
            <IconTile icon="robot-outline" size={48} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={[type.overline, { color: t.inkMuted }]}>{settings.enabled ? `ON · ${settings.model || p.label}` : 'OFF'}</Text>
              <Text style={[type.title, { color: t.ink }]}>AI help for imports and bank SMS</Text>
            </View>
            <Toggle value={settings.enabled} onValueChange={(v) => update({ ...settings, enabled: v })} accessibilityLabel="AI assistant" />
          </View>
          <Text style={[type.bodySm, { color: t.inkMuted }]}>
            Statements and bank SMS are read on this phone first. When a file has an unusual layout, an AI model can work out its columns; for bank
            messages the app isn’t sure of, it can suggest the payee, account, category and transfers.
          </Text>
          <View style={styles.promises}>
            {[
              ['eye-check-outline', 'You see exactly what is sent, with account, card and reference numbers, emails, balances and names hidden.'],
              ['hand-back-right-outline', 'Nothing is sent unless you tap Send, and nothing is added until you check it.'],
            ].map(([icon, text]) => (
              <View key={icon} style={styles.promise}>
                <Icon name={icon} size={18} color={t.mode === 'dark' ? t.lime : t.link} />
                <Text style={[type.bodySm, { color: t.ink, flex: 1 }]}>{text}</Text>
              </View>
            ))}
          </View>
        </View>

        <Section title="Provider" footnote={p.keyHelp}>
          <View style={styles.chips}>
            {PROVIDERS.map((x) => (
              <Chip
                key={x.id}
                selected={x.id === settings.provider}
                icon={x.free ? 'gift-outline' : undefined}
                onPress={() => {
                  setModels(null);
                  update(withProvider(settings, x.id as ProviderId));
                }}
              >
                {x.free ? `${x.label} · free` : x.label}
              </Chip>
            ))}
          </View>
        </Section>

        <Section title="Key & model">
          {settings.provider === 'custom' ? (
            <Field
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
          <View style={{ gap: space.xs }}>
            <Field
              dense
              label={p.needsKey ? 'API key' : 'API key (if the service needs one)'}
              autoCapitalize="none"
              autoCorrect={false}
              secureTextEntry={!showKey}
              value={key}
              onChangeText={setKey}
              onBlur={storeKey}
              right={<Field.Icon icon={showKey ? 'eye-off' : 'eye'} onPress={() => setShowKey(!showKey)} />}
            />
            <Hint>
              {savedKey ? 'Saved in this phone’s secure keystore. Not synced or backed up.' : 'Stored in this phone’s secure keystore only.'}
            </Hint>
          </View>
          <View style={{ gap: space.xs }}>
            <View style={styles.modelRow}>
              <Field
                dense
                label="Model"
                placeholder={p.defaultModel || 'Tap Choose'}
                autoCapitalize="none"
                autoCorrect={false}
                value={settings.model}
                onChangeText={(v) => update({ ...settings, model: v })}
                style={{ flex: 1 }}
              />
              <Button
                mode="tonal"
                icon="format-list-bulleted"
                onPress={chooseModel}
                loading={busy === 'models'}
                disabled={!!busy}
                style={{ marginTop: 6 }}
              >
                Choose
              </Button>
            </View>
            <Hint>Any model name the provider accepts works. “Choose” lists the models your key can use, free ones first.</Hint>
          </View>
        </Section>

        <View style={styles.actions}>
          <Button
            mode="contained"
            icon="check-network-outline"
            onPress={test}
            loading={busy === 'test'}
            disabled={!!busy || !settings.model.trim()}
            style={styles.grow}
          >
            Save & test
          </Button>
          {savedKey ? (
            <Button mode="text" icon="key-remove" danger onPress={removeKey}>
              Remove {p.label} key
            </Button>
          ) : null}
        </View>
      </ScrollView>

      <ModelSheet
        models={models}
        onDismiss={() => setModels(null)}
        onPick={(m) => {
          update({ ...settings, model: m });
          setModels(null);
        }}
      />
      {toast}
    </View>
  );
}

function ModelSheet({ models, onDismiss, onPick }: { models: ModelInfo[] | null; onDismiss: () => void; onPick: (id: string) => void }) {
  const t = useTokens();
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
    <Sheet visible={!!models} onDismiss={onDismiss} title="Choose a model" subtitle={models ? `${models.length} models your key can use` : undefined}>
      <SearchField value={query} onChangeText={setQuery} placeholder="Search models" />
      {hasFree ? (
        <View style={{ flexDirection: 'row' }}>
          <Chip selected={freeOnly} icon="gift-outline" onPress={() => setFreeOnly(!freeOnly)}>
            Free only
          </Chip>
        </View>
      ) : null}
      <View>
        {shown.map((m) => (
          <Pressable
            key={m.id}
            onPress={() => onPick(m.id)}
            feedback="select"
            scaleTo={0.985}
            accessibilityLabel={`${m.name ?? m.id}${m.free ? ', free' : ''}`}
            style={[styles.choice, { borderBottomColor: t.hairline }]}
          >
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={[type.titleSm, { color: t.ink, fontSize: 15 }]} numberOfLines={1}>
                {m.name && m.name !== m.id ? m.name : m.id}
              </Text>
              {m.name && m.name !== m.id ? (
                <Text style={[type.bodySm, { color: t.inkMuted }]} numberOfLines={1}>
                  {m.id}
                </Text>
              ) : null}
            </View>
            {m.free ? (
              <View style={[styles.free, { backgroundColor: t.lime }]}>
                <Text style={[type.overline, { color: t.onLime, letterSpacing: 0.4 }]}>FREE</Text>
              </View>
            ) : null}
          </Pressable>
        ))}
        {models && !shown.length ? (
          <Text style={[type.body, { color: t.inkMuted, padding: space.lg, textAlign: 'center' }]}>No models match.</Text>
        ) : null}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  screen: { padding: layout.screenMargin, gap: layout.sectionGap, paddingBottom: 96, maxWidth: layout.maxWidth, width: '100%', alignSelf: 'center' },
  card: { borderRadius: radius.xl, borderWidth: StyleSheet.hairlineWidth, padding: layout.cardPadding, gap: space.lg },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  promises: { gap: space.sm },
  promise: { flexDirection: 'row', gap: space.sm, alignItems: 'flex-start' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  modelRow: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm },
  grow: { flexGrow: 1, alignSelf: 'auto' },
  choice: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.md, borderBottomWidth: StyleSheet.hairlineWidth },
  free: { paddingHorizontal: 8, height: 22, borderRadius: radius.pill, justifyContent: 'center' },
});
