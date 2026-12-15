import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { useEffect, useState, type ReactNode } from 'react';
import { KeyboardAvoidingView, Linking, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { TextInput, ThemeProvider } from 'react-native-paper';
import Animated, { FadeIn, FadeInDown, FadeInRight, useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';

import type { AccountType } from '@/db/schema';
import { parseRupeesToPaise } from '@/domain/money';
import { deriveFamilyKey, rememberFamilyKey, storeFamilyKey } from '@/platform/family-key';
import { pickFile } from '@/platform/files';
import { ensureReminderPermission } from '@/platform/reminders';
import { smsCaptureAvailable, turnOnCapture } from '@/platform/sms';
import { runStartupTasks } from '@/platform/startup';
import { createFamily, DEVICE, listMembers } from '@/repos/setup';
import { pendingCount, type Backfill } from '@/repos/sms-inbox';
import { readEnvelopeHeader, type EnvelopeHeader } from '@/sync/envelope';
import { importFile } from '@/sync/family-sync';
import { BrandMark } from '@/ui/brand';
import { CategoryAvatar, Icon } from '@/ui/components';
import { useStore } from '@/ui/data';
import { haptic } from '@/ui/haptics';
import { Button, Callout, IconButton, Pressable, SegmentedControl, Toggle } from '@/ui/kit';
import { spring } from '@/ui/motion';
import { darkTheme, useTokens } from '@/ui/theme';
import { alpha, dark, layout, LIME, radius, space, type } from '@/ui/tokens';

/** Steps slide in from the right; on web the entering animation pins views, so it is skipped there. */
const stepIn = Platform.OS === 'web' ? undefined : FadeInRight.springify().damping(spring.gentle.damping).stiffness(spring.gentle.stiffness);
const STEP_NO: Partial<Record<string, number>> = { names: 1, cycle: 2, accounts: 3, passphrase: 4 };

type Step = 'welcome' | 'names' | 'cycle' | 'accounts' | 'passphrase' | 'join' | 'whoami' | 'sms';

interface AccountDraft {
  enabled: boolean;
  name: string;
  type: AccountType;
  balance: string;
  icon: string;
}

const EMOJIS = ['😀', '😊', '🧔', '👩', '👨', '👧', '👦', '🙂'];

export default function Onboarding() {
  const store = useStore();
  const p = useTokens();
  const [step, setStep] = useState<Step>('welcome');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // New family
  const [me, setMe] = useState('');
  const [meEmoji, setMeEmoji] = useState('😀');
  const [partner, setPartner] = useState('');
  const [partnerEmoji, setPartnerEmoji] = useState('😊');
  const [familyName, setFamilyName] = useState('');
  const [startDay, setStartDay] = useState(1);
  const [customDay, setCustomDay] = useState('');
  const [accounts, setAccounts] = useState<AccountDraft[]>([
    { enabled: true, name: 'Salary bank account', type: 'bank', balance: '', icon: 'bank' },
    { enabled: true, name: 'Cash', type: 'cash', balance: '', icon: 'cash' },
    { enabled: false, name: 'Credit card', type: 'credit_card', balance: '', icon: 'credit-card-outline' },
    { enabled: false, name: 'UPI wallet', type: 'wallet', balance: '', icon: 'wallet-outline' },
  ]);
  const [pass, setPass] = useState('');
  const [pass2, setPass2] = useState('');

  // Join / restore
  const [file, setFile] = useState<{ bytes: Uint8Array; header: EnvelopeHeader } | null>(null);

  // Bank SMS (Android)
  const [smsBackfill, setSmsBackfill] = useState<Backfill>('30d');
  const [smsProblem, setSmsProblem] = useState<'denied' | 'blocked' | null>(null);

  const fail = (e: unknown) => {
    haptic.error();
    setError(e instanceof Error ? e.message : String(e));
  };

  async function finishNewFamily() {
    setError(null);
    if (pass.length < 8) return setError('Use at least 8 characters.');
    if (pass !== pass2) return setError('The two passphrases do not match.');
    setBusy(true);
    try {
      const members = [{ name: me, emoji: meEmoji }];
      if (partner.trim()) members.push({ name: partner, emoji: partnerEmoji });
      const { familyId } = createFamily(store, {
        familyName: familyName || `${me.trim()}'s family`,
        members,
        monthStartDay: startDay,
        accounts: accounts
          .filter((a) => a.enabled && a.name.trim())
          .map((a) => ({
            name: a.name,
            type: a.type,
            // Card balances are amounts owed.
            openingBalance: (parseRupeesToPaise(a.balance) ?? 0) * (a.type === 'credit_card' ? -1 : 1),
            ownerIndex: a.type === 'credit_card' ? 0 : null,
          })),
      });
      store.setDevice(DEVICE.deviceName, `${me.trim()}'s phone`);
      await rememberFamilyKey(familyId, pass);
      await ensureReminderPermission().catch(() => false);
      await runStartupTasks(store);
      afterSetup();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  async function chooseFile() {
    setError(null);
    try {
      const picked = await pickFile();
      if (!picked) return;
      setFile({ bytes: picked.bytes, header: readEnvelopeHeader(picked.bytes) });
    } catch (e) {
      fail(e);
    }
  }

  async function importChosen() {
    if (!file) return;
    setError(null);
    setBusy(true);
    try {
      const key = await deriveFamilyKey(file.header.familyId, pass);
      importFile(store, file.bytes, key);
      await storeFamilyKey(file.header.familyId, key);
      setStep('whoami');
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  async function chooseMe(memberId: string, name: string) {
    store.batch(() => {
      store.setDevice(DEVICE.meMemberId, memberId);
      store.setDevice(DEVICE.deviceName, `${name}'s phone`);
      store.setDevice(DEVICE.onboarded, '1');
    });
    await ensureReminderPermission().catch(() => false);
    await runStartupTasks(store);
    afterSetup();
  }

  /** The family is set up: on Android, offer to sync with bank SMS first. */
  function afterSetup() {
    haptic.success();
    if (smsCaptureAvailable()) setStep('sms');
    else router.replace('/');
  }

  async function syncSms() {
    setError(null);
    setSmsProblem(null);
    setBusy(true);
    try {
      const res = await turnOnCapture(store, { backfill: smsBackfill, autoAdd: true, notify: true });
      if (res !== 'on') return setSmsProblem(res);
      router.replace('/');
      // Older messages always wait for a review.
      if (pendingCount(store)) router.push('/sms');
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  const input = {
    mode: 'outlined' as const,
    theme: { roundness: 16 },
    outlineColor: p.outline,
    activeOutlineColor: p.mode === 'dark' ? p.lime : p.ink,
  };
  const setAccount = (i: number, patch: Partial<AccountDraft>) => setAccounts((xs) => xs.map((x, j) => (j === i ? { ...x, ...patch } : x)));

  if (step === 'welcome') return <Welcome onStart={() => setStep('names')} onJoin={() => setStep('join')} />;

  let title = '';
  let lede: string | undefined;
  let content: ReactNode = null;
  let back: (() => void) | undefined;
  let action: ReactNode = null;

  switch (step) {
    case 'names':
      title = 'Who is in the family?';
      lede = 'Names and faces show who paid for what. Your partner can join from their own phone later.';
      back = () => setStep('welcome');
      content = (
        <>
          <TextInput {...input} label="Your name" value={me} onChangeText={setMe} autoFocus />
          <EmojiRow value={meEmoji} onChange={setMeEmoji} label="Your face" />
          <TextInput {...input} label="Partner's name (optional)" value={partner} onChangeText={setPartner} />
          {partner.trim() ? <EmojiRow value={partnerEmoji} onChange={setPartnerEmoji} label="Partner's face" /> : null}
          <TextInput
            {...input}
            label="Family name"
            placeholder={me ? `${me}'s family` : 'Our family'}
            value={familyName}
            onChangeText={setFamilyName}
          />
        </>
      );
      action = <Next onPress={() => setStep('cycle')} disabled={!me.trim()} />;
      break;

    case 'cycle':
      title = 'When does your month start?';
      lede = 'If salary arrives on the 25th, a month from the 25th to the 24th makes budgets match how money really flows.';
      back = () => setStep('names');
      content = (
        <>
          <View style={styles.dayGrid} accessibilityRole="radiogroup">
            {[
              { d: 1, label: '1st', hint: 'Calendar month' },
              { d: 25, label: '25th', hint: 'Salary on the 25th' },
              { d: 28, label: '28th', hint: 'Month-end salary' },
            ].map((o) => (
              <ChoiceTile
                key={o.d}
                selected={startDay === o.d}
                onPress={() => (setStartDay(o.d), setCustomDay(''))}
                title={o.label}
                caption={o.hint}
              />
            ))}
          </View>
          <TextInput
            {...input}
            label="Or another day (1–28)"
            keyboardType="number-pad"
            value={customDay}
            onChangeText={(v) => {
              setCustomDay(v);
              const n = Number(v);
              if (n >= 1 && n <= 28) setStartDay(n);
            }}
          />
        </>
      );
      action = <Next onPress={() => setStep('accounts')} />;
      break;

    case 'accounts':
      title = 'Where is your money?';
      lede = 'Turn on the accounts you use. Today’s balance is optional but makes net worth right. You can add more later.';
      back = () => setStep('cycle');
      content = accounts.map((a, i) => (
        <View key={a.type} style={[styles.account, { backgroundColor: p.surface, borderColor: a.enabled ? p.outline : p.hairline }]}>
          <View style={styles.row}>
            <CategoryAvatar icon={a.icon} color={a.type === 'credit_card' ? p.chartExpense : p.chartIncome} size={40} />
            <View style={{ flex: 1 }}>
              <TextInput
                dense
                mode="flat"
                value={a.name}
                onChangeText={(name) => setAccount(i, { name })}
                style={{ backgroundColor: 'transparent' }}
                underlineColor="transparent"
                accessibilityLabel="Account name"
              />
            </View>
            <Toggle value={a.enabled} onValueChange={(enabled) => setAccount(i, { enabled })} accessibilityLabel={`Use ${a.name}`} />
          </View>
          {a.enabled ? (
            <TextInput
              {...input}
              dense
              label={a.type === 'credit_card' ? 'Amount owed now (₹)' : 'Current balance (₹)'}
              keyboardType="decimal-pad"
              value={a.balance}
              onChangeText={(balance) => setAccount(i, { balance })}
            />
          ) : null}
        </View>
      ));
      action = <Next onPress={() => setStep('passphrase')} disabled={!accounts.some((a) => a.enabled)} />;
      break;

    case 'passphrase':
      title = 'Set a family passphrase';
      lede = 'It locks the sync files and backups you share between phones. Your partner enters the same one to join.';
      back = () => setStep('accounts');
      content = (
        <>
          <TextInput {...input} label="Passphrase" secureTextEntry value={pass} onChangeText={setPass} autoCapitalize="none" />
          <TextInput
            {...input}
            label="Repeat passphrase"
            secureTextEntry
            value={pass2}
            onChangeText={setPass2}
            autoCapitalize="none"
            right={
              pass2 ? (
                <TextInput.Icon icon={pass2 === pass ? 'check-circle' : 'close-circle-outline'} color={pass2 === pass ? p.positive : p.inkMuted} />
              ) : undefined
            }
          />
          <Strength length={pass.length} />
          <Callout
            tone="warning"
            icon="pencil-outline"
            title="Write it down"
            body="Without it, backups cannot be opened, not even by us. Four random words work well, like “mango river seven kite”."
          />
        </>
      );
      action = (
        <Button mode="contained" icon="shield-check-outline" onPress={finishNewFamily} loading={busy} disabled={busy} style={styles.wide}>
          Create family
        </Button>
      );
      break;

    case 'join':
      title = 'Join or restore';
      lede = 'Ask your partner to open Family Money → More → Family sync → “Send sync file” and share it here, or pick a backup (.fmbackup).';
      back = () => setStep('welcome');
      content = (
        <>
          <Button mode="tonal" icon="file-download-outline" onPress={chooseFile} style={styles.wide}>
            {file ? 'Choose a different file' : 'Choose file'}
          </Button>
          {file ? (
            <>
              <View style={[styles.fileCard, { backgroundColor: p.surface, borderColor: p.hairline }]}>
                <CategoryAvatar icon={file.header.kind === 'backup' ? 'backup-restore' : 'sync'} color={p.chartTransfer} size={40} />
                <View style={{ flex: 1 }}>
                  <Text style={[type.titleSm, { color: p.ink }]}>
                    {file.header.kind === 'backup' ? 'Backup' : 'Sync file'} from {file.header.from}
                  </Text>
                  <Text style={[type.bodySm, { color: p.inkMuted }]}>{new Date(file.header.createdAt).toLocaleString()}</Text>
                </View>
              </View>
              <TextInput {...input} label="Family passphrase" secureTextEntry value={pass} onChangeText={setPass} autoCapitalize="none" />
            </>
          ) : null}
        </>
      );
      action = <Next label="Import" onPress={importChosen} disabled={!file || !pass} busy={busy} />;
      break;

    case 'whoami':
      title = 'Which one is you?';
      lede = 'This phone will record spends as yours by default.';
      content = <WhoAmI onPick={chooseMe} />;
      break;

    case 'sms':
      title = 'Sync with bank SMS?';
      lede =
        'Family Money can read bank, card and UPI messages on this phone and add the spends for you. Only messages from banks (senders like VM-HDFCBK) are read, never ones from people. Nothing leaves this phone.';
      content = (
        <>
          <Text style={[type.overline, { color: p.inkMuted }]}>READ MESSAGES FROM</Text>
          <SegmentedControl
            value={smsBackfill}
            onValueChange={(v) => setSmsBackfill(v as Backfill)}
            buttons={[
              { value: 'none', label: 'From now' },
              { value: '30d', label: '30 days' },
              { value: '180d', label: '6 months' },
            ]}
          />
          <Text style={[type.bodySm, { color: p.inkMuted }]}>
            Older messages wait for a quick review instead of being added straight away. If the balances you entered already include them, untick them
            there. You can re-sync any time from More → Bank SMS.
          </Text>
          {smsProblem ? (
            <Callout
              tone="danger"
              icon="message-alert-outline"
              title={smsProblem === 'blocked' ? 'SMS access is turned off' : 'SMS access is needed'}
              body={
                smsProblem === 'blocked'
                  ? 'It was turned down before, so Android won’t ask again. Allow “SMS” in the app’s permissions, then try again.'
                  : 'Family Money needs SMS access to read bank messages.'
              }
              actions={
                smsProblem === 'blocked' ? (
                  <Button compact mode="outlined" icon="cog-outline" onPress={() => Linking.openSettings()}>
                    Open app settings
                  </Button>
                ) : null
              }
            />
          ) : null}
        </>
      );
      action = (
        <View style={{ gap: space.sm }}>
          <Button mode="contained" icon="message-text-lock-outline" onPress={syncSms} loading={busy} disabled={busy} style={styles.wide}>
            Allow SMS access and sync
          </Button>
          <Button onPress={() => router.replace('/')} disabled={busy} style={styles.wide}>
            Not now
          </Button>
        </View>
      );
      break;
  }

  const n = STEP_NO[step];
  return (
    <SafeAreaView style={[styles.flex, { backgroundColor: p.bg }]}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.flex}>
        <View style={styles.topBar}>
          {back ? <IconButton icon="arrow-left" onPress={back} disabled={busy} accessibilityLabel="Back" /> : <View style={{ width: 40 }} />}
          {n ? <Progress step={n} /> : <View style={{ flex: 1 }} />}
          <View style={{ width: 40 }} />
        </View>
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          <Animated.View key={step} entering={stepIn} style={styles.body}>
            <View style={{ gap: space.sm }}>
              {n ? <Text style={[type.overline, { color: p.mode === 'dark' ? p.lime : p.link }]}>STEP {n} OF 4</Text> : null}
              <Text style={[type.display, { color: p.ink }]} accessibilityRole="header">
                {title}
              </Text>
              {lede ? <Text style={[type.body, { color: p.inkMuted }]}>{lede}</Text> : null}
            </View>
            <View style={styles.fields}>{content}</View>
          </Animated.View>
        </ScrollView>
        {action || error || busy ? (
          <View style={[styles.actionBar, { borderTopColor: p.hairline, backgroundColor: p.bg }]}>
            {error ? (
              <View style={styles.errorRow} accessibilityLiveRegion="polite">
                <Icon name="alert-circle-outline" size={18} color={p.danger} />
                <Text style={[type.bodySm, { color: p.danger, flex: 1 }]}>{error}</Text>
              </View>
            ) : null}
            {busy ? (
              <Text style={[type.bodySm, { color: p.inkMuted, textAlign: 'center' }]}>
                {step === 'sms' ? 'Reading bank messages…' : 'Securing your keys… this takes a moment.'}
              </Text>
            ) : null}
            {action}
          </View>
        ) : null}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

/** The first screen: always ink, whatever the phone's theme, with the mark rising in. */
function Welcome({ onStart, onJoin }: { onStart: () => void; onJoin: () => void }) {
  const web = Platform.OS === 'web';
  return (
    <ThemeProvider theme={darkTheme}>
      <SafeAreaView style={[styles.flex, { backgroundColor: dark.bg }]}>
        <LinearGradient
          colors={[alpha(LIME, 0.22), alpha(LIME, 0)]}
          start={{ x: 0.5, y: 0 }}
          end={{ x: 0.5, y: 0.6 }}
          style={StyleSheet.absoluteFill}
          pointerEvents="none"
        />
        <ScrollView contentContainerStyle={styles.welcome}>
          <Animated.View entering={web ? undefined : FadeIn.duration(500)} style={{ gap: space.x3 }}>
            <BrandMark size={88} />
            <View style={{ gap: space.md }}>
              <Text style={[type.hero, { color: dark.ink }]}>
                Money,{'\n'}
                <Text style={{ color: LIME }}>together.</Text>
              </Text>
              <Text style={[type.body, { color: dark.inkMuted, fontSize: 17, lineHeight: 25 }]}>
                Track spending as a family, see where money goes, and grow your savings.
              </Text>
            </View>
            <View style={{ gap: space.md }}>
              {[
                { icon: 'lock-outline', text: 'Encrypted on your phones' },
                { icon: 'account-off-outline', text: 'No account, no cloud' },
                { icon: 'wifi-off', text: 'Works fully offline' },
              ].map((f, i) => (
                <Animated.View key={f.icon} entering={web ? undefined : FadeInDown.delay(200 + i * 80).springify()} style={styles.feature}>
                  <View style={[styles.featureIcon, { backgroundColor: alpha(LIME, 0.14) }]}>
                    <Icon name={f.icon} size={18} color={LIME} />
                  </View>
                  <Text style={[type.titleSm, { color: dark.ink }]}>{f.text}</Text>
                </Animated.View>
              ))}
            </View>
          </Animated.View>
        </ScrollView>
        <View style={styles.welcomeActions}>
          <Button mode="lime" icon="arrow-right" onPress={onStart} style={styles.wide}>
            Start a new family
          </Button>
          <Button mode="outlined" onPress={onJoin} style={styles.wide}>
            Join partner / restore backup
          </Button>
        </View>
      </SafeAreaView>
    </ThemeProvider>
  );
}

/** Four segments that fill as the steps go by. */
function Progress({ step }: { step: number }) {
  return (
    <View
      style={styles.progress}
      accessibilityRole="progressbar"
      accessibilityValue={{ min: 1, max: 4, now: step }}
      accessibilityLabel={`Step ${step} of 4`}
    >
      {[1, 2, 3, 4].map((i) => (
        <Segment key={i} on={i <= step} />
      ))}
    </View>
  );
}

function Segment({ on }: { on: boolean }) {
  const p = useTokens();
  const v = useSharedValue(on ? 1 : 0);
  useEffect(() => {
    v.set(withSpring(on ? 1 : 0, spring.ui));
  }, [on, v]);
  const fill = useAnimatedStyle(() => ({ width: `${v.get() * 100}%` }));
  return (
    <View style={[styles.segment, { backgroundColor: p.track }]}>
      <Animated.View style={[styles.segmentFill, { backgroundColor: p.mode === 'dark' ? p.lime : p.ink }, fill]} />
    </View>
  );
}

function Next({ onPress, disabled, busy, label = 'Next' }: { onPress: () => void; disabled?: boolean; busy?: boolean; label?: string }) {
  return (
    <Button mode="contained" icon="arrow-right" onPress={onPress} disabled={disabled || busy} loading={busy} style={styles.wide}>
      {label}
    </Button>
  );
}

function ChoiceTile({ selected, onPress, title, caption }: { selected: boolean; onPress: () => void; title: string; caption: string }) {
  const p = useTokens();
  const ring = p.mode === 'dark' ? p.lime : p.ink;
  return (
    <Pressable
      feedback="select"
      scaleTo={0.96}
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ checked: selected }}
      accessibilityLabel={`${title}, ${caption}`}
      style={[
        styles.choice,
        { backgroundColor: p.surface, borderColor: selected ? ring : p.hairline, borderWidth: selected ? 2 : StyleSheet.hairlineWidth },
      ]}
    >
      <Text style={[type.headline, { color: p.ink }]}>{title}</Text>
      <Text style={[type.bodySm, { color: p.inkMuted }]} numberOfLines={2}>
        {caption}
      </Text>
    </Pressable>
  );
}

function Strength({ length }: { length: number }) {
  const p = useTokens();
  const ok = length >= 8;
  const pct = Math.min(100, (length / 16) * 100);
  return (
    <View style={{ gap: space.xs }}>
      <View style={[styles.strength, { backgroundColor: p.track }]}>
        <View style={{ width: `${pct}%`, height: '100%', borderRadius: 3, backgroundColor: ok ? p.chartIncome : p.warning }} />
      </View>
      <Text style={[type.bodySm, { color: ok ? p.inkMuted : p.warning }]}>
        {ok ? 'Long enough. Longer is stronger.' : `At least 8 characters (${length} so far)`}
      </Text>
    </View>
  );
}

function WhoAmI({ onPick }: { onPick: (id: string, name: string) => void }) {
  const store = useStore();
  const p = useTokens();
  const members = listMembers(store);
  return (
    <View style={styles.dayGrid}>
      {members.map((m) => (
        <Pressable
          key={m.id}
          onPress={() => onPick(m.id, m.name)}
          scaleTo={0.96}
          style={[
            styles.choice,
            { backgroundColor: p.surface, borderColor: p.hairline, borderWidth: StyleSheet.hairlineWidth, alignItems: 'center' },
          ]}
          accessibilityLabel={m.name}
        >
          <Text style={{ fontSize: 40 }}>{m.emoji}</Text>
          <Text style={[type.titleSm, { color: p.ink }]}>{m.name}</Text>
        </Pressable>
      ))}
    </View>
  );
}

function EmojiRow({ value, onChange, label }: { value: string; onChange: (e: string) => void; label: string }) {
  const p = useTokens();
  const ring = p.mode === 'dark' ? p.lime : p.ink;
  return (
    <View style={styles.emojis} accessibilityRole="radiogroup" accessibilityLabel={label}>
      {EMOJIS.map((e) => (
        <Pressable
          key={e}
          feedback="select"
          scaleTo={0.9}
          onPress={() => onChange(e)}
          accessibilityRole="radio"
          accessibilityState={{ checked: value === e }}
          accessibilityLabel={e}
          style={[styles.emoji, { backgroundColor: value === e ? alpha(ring, 0.12) : p.surface, borderColor: value === e ? ring : p.hairline }]}
        >
          <Text style={{ fontSize: 20 }}>{e}</Text>
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  wide: { alignSelf: 'stretch' },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingHorizontal: space.md,
    height: 56,
    maxWidth: 560,
    width: '100%',
    alignSelf: 'center',
  },
  progress: { flex: 1, flexDirection: 'row', gap: 6 },
  segment: { flex: 1, height: 4, borderRadius: 2, overflow: 'hidden' },
  segmentFill: { height: '100%', borderRadius: 2 },
  scroll: { padding: layout.screenMargin + 4, paddingTop: space.lg, flexGrow: 1, maxWidth: 560, width: '100%', alignSelf: 'center' },
  body: { gap: space.xxl },
  fields: { gap: space.lg },
  actionBar: {
    paddingHorizontal: layout.screenMargin + 4,
    paddingTop: space.md,
    paddingBottom: space.lg,
    gap: space.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    maxWidth: 560,
    width: '100%',
    alignSelf: 'center',
  },
  errorRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  account: { borderWidth: 1, borderRadius: radius.lg, padding: space.md, gap: space.sm },
  dayGrid: { flexDirection: 'row', gap: space.sm },
  choice: { flex: 1, borderRadius: radius.lg, padding: space.lg, gap: space.xs, minHeight: 96 },
  emojis: { flexDirection: 'row', gap: 6 },
  emoji: { flex: 1, aspectRatio: 1, maxWidth: 52, borderRadius: radius.sm + 2, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  strength: { height: 6, borderRadius: 3, overflow: 'hidden' },
  fileCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    padding: space.lg,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
  },
  welcome: { flexGrow: 1, justifyContent: 'center', padding: space.x3, maxWidth: 560, width: '100%', alignSelf: 'center' },
  feature: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  featureIcon: { width: 36, height: 36, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center' },
  welcomeActions: {
    paddingHorizontal: space.x3,
    paddingBottom: space.xxl,
    paddingTop: space.md,
    gap: space.sm,
    maxWidth: 560,
    width: '100%',
    alignSelf: 'center',
  },
});
