import { router } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView, Linking, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { Button, Chip, HelperText, SegmentedButtons, Switch, Text, TextInput, useTheme } from 'react-native-paper';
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
import { CategoryAvatar, Icon, muted } from '@/ui/components';
import { useStore } from '@/ui/data';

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
  const theme = useTheme();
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

  const fail = (e: unknown) => setError(e instanceof Error ? e.message : String(e));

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

  const body = (() => {
    switch (step) {
      case 'welcome':
        return (
          <View style={styles.center}>
            <View style={[styles.logo, { backgroundColor: theme.colors.primaryContainer }]}>
              <Icon name="piggy-bank-outline" size={56} color={theme.colors.primary} />
            </View>
            <Text variant="headlineMedium" style={styles.title}>
              Family Money
            </Text>
            <Text variant="bodyLarge" style={[styles.center, muted(theme)]}>
              Track spending together, see where money goes, and grow your savings. Everything stays encrypted on your phones,
              with no account and no cloud.
            </Text>
            <View style={{ height: 24 }} />
            <Button mode="contained" style={styles.wide} contentStyle={styles.btn} onPress={() => setStep('names')}>
              Start a new family
            </Button>
            <Button mode="outlined" style={styles.wide} contentStyle={styles.btn} onPress={() => setStep('join')}>
              Join partner / restore backup
            </Button>
          </View>
        );

      case 'names':
        return (
          <View style={styles.gap}>
            <StepTitle n={1} title="Who is in the family?" />
            <TextInput mode="outlined" label="Your name" value={me} onChangeText={setMe} autoFocus />
            <EmojiRow value={meEmoji} onChange={setMeEmoji} />
            <TextInput mode="outlined" label="Partner's name (optional)" value={partner} onChangeText={setPartner} />
            {partner.trim() ? <EmojiRow value={partnerEmoji} onChange={setPartnerEmoji} /> : null}
            <TextInput
              mode="outlined"
              label="Family name"
              placeholder={me ? `${me}'s family` : 'Our family'}
              value={familyName}
              onChangeText={setFamilyName}
            />
            <Nav back={() => setStep('welcome')} next={() => setStep('cycle')} nextDisabled={!me.trim()} />
          </View>
        );

      case 'cycle':
        return (
          <View style={styles.gap}>
            <StepTitle n={2} title="When does your month start?" />
            <Text variant="bodyMedium" style={muted(theme)}>
              If salary arrives on the 25th, a month from the 25th to the 24th makes budgets match how money really flows.
            </Text>
            <View style={styles.chips}>
              {[1, 25, 28].map((d) => (
                <Chip key={d} selected={startDay === d} onPress={() => setStartDay(d)} showSelectedCheck>
                  {d === 1 ? '1st (calendar month)' : `${d}th`}
                </Chip>
              ))}
            </View>
            <TextInput
              mode="outlined"
              label="Or another day (1–28)"
              keyboardType="number-pad"
              value={customDay}
              onChangeText={(v) => {
                setCustomDay(v);
                const n = Number(v);
                if (n >= 1 && n <= 28) setStartDay(n);
              }}
            />
            <Nav back={() => setStep('names')} next={() => setStep('accounts')} />
          </View>
        );

      case 'accounts':
        return (
          <View style={styles.gap}>
            <StepTitle n={3} title="Where is your money?" />
            <Text variant="bodyMedium" style={muted(theme)}>
              Add the accounts you use. Enter today’s balance (optional) so net worth is right. You can add more later.
            </Text>
            {accounts.map((a, i) => (
              <View key={a.type} style={[styles.accountRow, { borderColor: theme.colors.outlineVariant }]}>
                <View style={styles.row}>
                  <CategoryAvatar icon={a.icon} color={theme.colors.primary} size={36} />
                  <TextInput
                    dense
                    mode="flat"
                    style={styles.flex}
                    value={a.name}
                    onChangeText={(name) => setAccounts((xs) => xs.map((x, j) => (j === i ? { ...x, name } : x)))}
                  />
                  <Switch value={a.enabled} onValueChange={(enabled) => setAccounts((xs) => xs.map((x, j) => (j === i ? { ...x, enabled } : x)))} />
                </View>
                {a.enabled ? (
                  <TextInput
                    dense
                    mode="outlined"
                    label={a.type === 'credit_card' ? 'Amount owed now (₹)' : 'Current balance (₹)'}
                    keyboardType="decimal-pad"
                    value={a.balance}
                    onChangeText={(balance) => setAccounts((xs) => xs.map((x, j) => (j === i ? { ...x, balance } : x)))}
                  />
                ) : null}
              </View>
            ))}
            <Nav back={() => setStep('cycle')} next={() => setStep('passphrase')} nextDisabled={!accounts.some((a) => a.enabled)} />
          </View>
        );

      case 'passphrase':
        return (
          <View style={styles.gap}>
            <StepTitle n={4} title="Set a family passphrase" />
            <Text variant="bodyMedium" style={muted(theme)}>
              It encrypts the sync files and backups you share between phones. Your partner enters the same passphrase to join.
              Write it down: without it, backups cannot be opened.
            </Text>
            <TextInput mode="outlined" label="Passphrase" secureTextEntry value={pass} onChangeText={setPass} autoCapitalize="none" />
            <TextInput mode="outlined" label="Repeat passphrase" secureTextEntry value={pass2} onChangeText={setPass2} autoCapitalize="none" />
            <HelperText type="info">Tip: four random words, like “mango river seven kite”.</HelperText>
            <Nav back={() => setStep('accounts')} next={finishNewFamily} nextLabel="Create family" busy={busy} />
          </View>
        );

      case 'join':
        return (
          <View style={styles.gap}>
            <StepTitle title="Join or restore" />
            <Text variant="bodyMedium" style={muted(theme)}>
              Ask your partner to open Family Money → More → Family sync → “Send sync file”, and share it to this phone (WhatsApp,
              Nearby Share, email…). Or choose a backup file (.fmbackup) to restore.
            </Text>
            <Button mode="outlined" icon="file-download-outline" onPress={chooseFile}>
              {file ? 'Choose a different file' : 'Choose file'}
            </Button>
            {file ? (
              <>
                <Text variant="bodyMedium">
                  {file.header.kind === 'backup' ? 'Backup' : 'Sync file'} from <Text style={{ fontWeight: '700' }}>{file.header.from}</Text>,{' '}
                  {new Date(file.header.createdAt).toLocaleString()}
                </Text>
                <TextInput mode="outlined" label="Family passphrase" secureTextEntry value={pass} onChangeText={setPass} autoCapitalize="none" />
              </>
            ) : null}
            <Nav back={() => setStep('welcome')} next={importChosen} nextLabel="Import" nextDisabled={!file || !pass} busy={busy} />
          </View>
        );

      case 'whoami':
        return <WhoAmI onPick={chooseMe} />;

      case 'sms':
        return (
          <View style={styles.gap}>
            <StepTitle title="Sync with bank SMS?" />
            <Text variant="bodyMedium" style={muted(theme)}>
              Family Money can read bank, card and UPI messages on this phone and add the spends for you. Only messages from banks
              (senders like VM-HDFCBK) are read, never ones from people. Nothing leaves this phone.
            </Text>
            <Text variant="labelLarge">Read messages from</Text>
            <SegmentedButtons
              value={smsBackfill}
              onValueChange={(v) => setSmsBackfill(v as Backfill)}
              buttons={[
                { value: 'none', label: 'From now' },
                { value: '30d', label: '30 days' },
                { value: '180d', label: '6 months' },
              ]}
            />
            <HelperText type="info" style={{ paddingHorizontal: 0 }}>
              Older messages wait for a quick review instead of being added straight away. If the balances you entered already include
              them, untick them there. You can re-sync any time from More → Bank SMS.
            </HelperText>
            {smsProblem ? (
              <View style={{ gap: 8 }}>
                <Text variant="bodyMedium" style={{ color: theme.colors.error }}>
                  {smsProblem === 'blocked'
                    ? 'SMS access was turned down before, so Android won’t ask again. Allow “SMS” in the app’s permissions, then try again.'
                    : 'Family Money needs SMS access to read bank messages.'}
                </Text>
                {smsProblem === 'blocked' ? (
                  <Button mode="outlined" icon="cog-outline" onPress={() => Linking.openSettings()} style={{ alignSelf: 'flex-start' }}>
                    Open app settings
                  </Button>
                ) : null}
              </View>
            ) : null}
            <Button mode="contained" icon="message-text-lock-outline" onPress={syncSms} loading={busy} disabled={busy} contentStyle={styles.btn}>
              Allow SMS access and sync
            </Button>
            <Button onPress={() => router.replace('/')} disabled={busy}>
              Not now
            </Button>
          </View>
        );
    }
  })();

  return (
    <SafeAreaView style={[styles.flex, { backgroundColor: theme.colors.background }]}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.flex}>
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          {body}
          {error ? (
            <HelperText type="error" visible style={{ textAlign: 'center' }}>
              {error}
            </HelperText>
          ) : null}
          {busy ? (
            <Text variant="bodySmall" style={[muted(theme), { textAlign: 'center' }]}>
              {step === 'sms' ? 'Reading bank messages…' : 'Securing your keys… this takes a moment.'}
            </Text>
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function WhoAmI({ onPick }: { onPick: (id: string, name: string) => void }) {
  const store = useStore();
  const members = listMembers(store);
  return (
    <View style={styles.gap}>
      <StepTitle title="Which one is you?" />
      {members.map((m) => (
        <Button key={m.id} mode="outlined" contentStyle={styles.btn} onPress={() => onPick(m.id, m.name)}>
          {`${m.emoji}  ${m.name}`}
        </Button>
      ))}
    </View>
  );
}

function StepTitle({ n, title }: { n?: number; title: string }) {
  const theme = useTheme();
  return (
    <View style={{ gap: 4, marginBottom: 4 }}>
      {n ? (
        <Text variant="labelLarge" style={{ color: theme.colors.primary }}>
          Step {n} of 4
        </Text>
      ) : null}
      <Text variant="headlineSmall" style={styles.title}>
        {title}
      </Text>
    </View>
  );
}

function EmojiRow({ value, onChange }: { value: string; onChange: (e: string) => void }) {
  return (
    <View style={styles.chips}>
      {EMOJIS.map((e) => (
        <Chip key={e} selected={value === e} onPress={() => onChange(e)} compact>
          {e}
        </Chip>
      ))}
    </View>
  );
}

function Nav({
  back,
  next,
  nextLabel = 'Next',
  nextDisabled,
  busy,
}: {
  back: () => void;
  next: () => void;
  nextLabel?: string;
  nextDisabled?: boolean;
  busy?: boolean;
}) {
  return (
    <View style={[styles.row, { justifyContent: 'space-between', marginTop: 12 }]}>
      <Button onPress={back} disabled={busy}>
        Back
      </Button>
      <Button mode="contained" onPress={next} disabled={nextDisabled || busy} loading={busy} contentStyle={styles.btn}>
        {nextLabel}
      </Button>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  scroll: { padding: 24, gap: 16, flexGrow: 1, justifyContent: 'center', maxWidth: 560, width: '100%', alignSelf: 'center' },
  center: { alignItems: 'center', textAlign: 'center', gap: 12 },
  logo: { width: 104, height: 104, borderRadius: 52, alignItems: 'center', justifyContent: 'center', marginBottom: 8 },
  title: { fontWeight: '700' },
  wide: { alignSelf: 'stretch' },
  btn: { paddingVertical: 6 },
  gap: { gap: 12 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  accountRow: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 16, padding: 12, gap: 8 },
});
