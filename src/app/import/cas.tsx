import { router, Stack } from 'expo-router';
import { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { Dialog, Portal } from 'react-native-paper';

import { formatDate } from '@/domain/dates';
import { formatINR } from '@/domain/money';
import { readCas, type CasStatement } from '@/import/cas';
import { PasswordError } from '@/import/pdf';
import { pickFile } from '@/platform/files';
import { commitCasImport, fundAccountName, planCasImport, prepareCasImport, type CasItem, type CasOutcome, type CasPlanRow, type CasTarget } from '@/repos/cas-import';
import { listAccounts, listMembers } from '@/repos/setup';
import { Icon, Money } from '@/ui/components';
import { useHideAmounts, useQuery, useStore } from '@/ui/data';
import { maskAmounts } from '@/ui/format';
import { Button, Chip, Choices, Field, Hint, IconTile, ListGroup, ListRow, RadioRow, Section, Sheet, ToggleRow } from '@/ui/kit';
import { useTokens } from '@/ui/theme';
import { useToast } from '@/ui/toast';
import { layout as screen, space, type } from '@/ui/tokens';

type Step = 'pick' | 'review' | 'done';

export default function ImportCas() {
  const store = useStore();
  const p = useTokens();
  const { show, toast } = useToast({ duration: 8000, lines: 4 });
  const [step, setStep] = useState<Step>('pick');
  const [busy, setBusy] = useState(false);
  const [cas, setCas] = useState<CasStatement | null>(null);
  const [items, setItems] = useState<CasItem[]>([]);
  const [ownerId, setOwnerId] = useState<string | null>(null);
  const [isPrivate, setIsPrivate] = useState(false);
  const [outcome, setOutcome] = useState<CasOutcome | null>(null);
  const [locked, setLocked] = useState<{ name: string; bytes: Uint8Array } | null>(null);
  const [password, setPassword] = useState('');
  const [passwordError, setPasswordError] = useState<string | null>(null);

  const open = async (file: { name: string; bytes: Uint8Array }, pw?: string) => {
    // Let the spinner show before reading the PDF.
    await new Promise((r) => setTimeout(r, 30));
    try {
      const statement = readCas(file.bytes, pw);
      const prepared = prepareCasImport(store, statement);
      setLocked(null);
      setPassword('');
      setPasswordError(null);
      setCas(statement);
      setItems(prepared.items);
      setOwnerId(prepared.ownerId);
      setStep('review');
    } catch (e) {
      if (e instanceof PasswordError) {
        setLocked(file);
        setPasswordError(e.wrongPassword ? 'That password didn’t open it. It’s the one you typed when asking for the statement.' : null);
      } else {
        setLocked(null);
        show(e instanceof Error ? e.message : String(e));
      }
    }
  };

  const choose = async () => {
    setBusy(true);
    try {
      const file = await pickFile();
      if (file) await open(file);
    } catch (e) {
      show(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const unlock = async () => {
    if (!locked || !password) return;
    setBusy(true);
    try {
      await open(locked, password);
    } finally {
      setBusy(false);
    }
  };

  const commit = () => {
    if (!cas) return;
    try {
      setOutcome(commitCasImport(store, cas, items, { ownerId, isPrivate }));
      setStep('done');
    } catch (e) {
      show(e instanceof Error ? e.message : String(e));
    }
  };

  const reset = () => {
    setStep('pick');
    setCas(null);
    setItems([]);
    setOutcome(null);
  };

  return (
    <View style={{ flex: 1, backgroundColor: p.bg }}>
      <Stack.Screen options={{ title: step === 'review' ? 'Review funds' : 'Import mutual fund CAS' }} />
      {step === 'pick' ? <PickStep onPick={choose} busy={busy} /> : null}
      {step === 'review' && cas ? (
        <ReviewStep
          cas={cas}
          items={items}
          onItems={setItems}
          ownerId={ownerId}
          onOwner={setOwnerId}
          isPrivate={isPrivate}
          onPrivate={setIsPrivate}
          onImport={commit}
          onCancel={reset}
        />
      ) : null}
      {step === 'done' && outcome ? <DoneStep outcome={outcome} onAgain={reset} /> : null}
      {toast}

      <Portal>
        <Dialog visible={!!locked} onDismiss={() => setLocked(null)} style={styles.dialog}>
          <Dialog.Title>This CAS is locked</Dialog.Title>
          <Dialog.Content style={{ gap: space.md }}>
            <Text style={[type.bodySm, { color: p.inkMuted }]}>
              CAMS and KFintech lock the statement with the password you typed when asking for it. The password is only used to open the file and
              isn’t saved.
            </Text>
            <Field
              label="CAS password"
              value={password}
              onChangeText={(t) => {
                setPassword(t);
                setPasswordError(null);
              }}
              secureTextEntry
              autoFocus
              autoCapitalize="none"
              autoCorrect={false}
              onSubmitEditing={unlock}
              error={!!passwordError}
              style={{ backgroundColor: p.raised }}
            />
            <Hint error>{passwordError}</Hint>
          </Dialog.Content>
          <Dialog.Actions style={{ gap: space.sm }}>
            <Button onPress={() => setLocked(null)}>Cancel</Button>
            <Button mode="contained" icon="lock-open-outline" onPress={unlock} loading={busy} disabled={busy || !password}>
              Open
            </Button>
          </Dialog.Actions>
        </Dialog>
      </Portal>
    </View>
  );
}

// -- 1. pick ---------------------------------------------------------------------

const STEPS: [string, string][] = [
  ['web', 'On camsonline.com (Investors → Statements → CAS – CAMS+KFintech) or kfintech.com, ask for a Consolidated Account Statement.'],
  ['format-list-checks', 'Choose “Detailed”, the period “Since inception”, and type a password for the PDF.'],
  ['email-outline', 'It arrives by email in a few minutes. Save the PDF and choose it here.'],
];

const FEATURES: [string, string][] = [
  ['chart-areaspline', 'Every fund and folio becomes an investment, or updates the one it matches. Its value is the market value on the statement date.'],
  ['calendar-month-outline', 'A detailed statement brings every purchase, SIP, redemption and IDCW payout, so invested amount and XIRR are exact.'],
  ['swap-horizontal', 'Funds whose SIPs you already record from the bank only get their value updated: nothing is counted twice.'],
  ['cellphone-lock', 'Read on this phone. Nothing is uploaded.'],
];

function PickStep({ onPick, busy }: { onPick: () => void; busy: boolean }) {
  const p = useTokens();
  const accent = p.mode === 'dark' ? p.lime : p.link;
  return (
    <ScrollView contentContainerStyle={styles.screen}>
      <Section footnote="Funds held in a demat account are in the NSDL or CDSL statement instead, not in this one.">
        <View style={styles.row}>
          <IconTile icon="file-chart-outline" size={48} />
          <Text style={[type.title, { color: p.ink, flex: 1 }]}>Import your mutual funds</Text>
        </View>
        <Text style={[type.body, { color: p.inkMuted }]}>
          One statement from CAMS or KFintech lists every mutual fund you hold, from every fund house, with what you put in and what it’s worth.
        </Text>
        <View style={{ gap: space.md }}>
          {FEATURES.map(([icon, text]) => (
            <View key={icon} style={[styles.row, { alignItems: 'flex-start' }]}>
              <Icon name={icon} size={18} color={accent} />
              <Text style={[type.bodySm, { color: p.inkMuted, flex: 1 }]}>{text}</Text>
            </View>
          ))}
        </View>
        <Button mode="contained" icon="file-upload-outline" onPress={onPick} loading={busy} disabled={busy} style={styles.stretch}>
          Choose CAS PDF
        </Button>
      </Section>
      <Section title="Getting the statement">
        <View style={{ gap: space.md }}>
          {STEPS.map(([icon, text], i) => (
            <View key={icon} style={[styles.row, { alignItems: 'flex-start' }]}>
              <Text style={[type.titleSm, { color: accent, width: 18 }]}>{i + 1}</Text>
              <Text style={[type.bodySm, { color: p.inkMuted, flex: 1 }]}>{text}</Text>
            </View>
          ))}
        </View>
      </Section>
    </ScrollView>
  );
}

// -- 2. review -------------------------------------------------------------------

function targetLabel(t: CasTarget, accountName: (id: string) => string): string {
  if (t.kind === 'skip') return 'Not imported';
  if (t.kind === 'new') return 'New investment';
  return `Into ${accountName(t.accountId)}`;
}

function planLine(r: CasPlanRow, money: (v: number) => string): string {
  if (r.accountId === null) {
    return r.mode === 'history' ? `New. Invested ${money(r.investedAfter)}, with every purchase dated.` : `New. Invested ${money(r.investedAfter)} (cost of the units held).`;
  }
  if (r.mode === 'value') return 'Value only. It has its own transfers (SIPs from the bank), so what you put in stays as it is.';
  if (r.investedBefore === r.investedAfter) return `Invested ${money(r.investedAfter)}, unchanged.`;
  return `Invested ${money(r.investedBefore ?? 0)} → ${money(r.investedAfter)}, from the statement’s purchases.`;
}

function ReviewStep(props: {
  cas: CasStatement;
  items: CasItem[];
  onItems: (items: CasItem[]) => void;
  ownerId: string | null;
  onOwner: (id: string | null) => void;
  isPrivate: boolean;
  onPrivate: (v: boolean) => void;
  onImport: () => void;
  onCancel: () => void;
}) {
  const { cas, items } = props;
  const store = useStore();
  const p = useTokens();
  const hide = useHideAmounts();
  const members = useQuery((s) => listMembers(s), []);
  const accounts = useQuery((s) => listAccounts(s, true).filter((a) => a.type === 'investment'), []);
  const plan = useMemo(() => planCasImport(store, cas, items), [store, cas, items]);
  const [editing, setEditing] = useState<string | null>(null);
  const money = (v: number) => maskAmounts(formatINR(v), hide);
  const accountName = (id: string) => accounts.find((a) => a.id === id)?.name ?? 'an investment';
  const total = cas.funds.reduce((s, f) => s + f.value, 0);
  const anyNew = items.some((i) => i.target.kind === 'new');
  const chosen = items.filter((i) => i.target.kind !== 'skip').length;
  const current = items.find((i) => i.key === editing);
  const fundAccounts = accounts.filter((a) => !a.archived && (a.investKind === 'mutual_fund' || a.investKind === 'other' || a.investKind === null));
  const setTarget = (key: string, target: CasTarget) => {
    props.onItems(items.map((i) => (i.key === key ? { ...i, target, matchedBy: null } : i)));
    setEditing(null);
  };

  return (
    <View style={{ flex: 1 }}>
      <ScrollView contentContainerStyle={[styles.screen, { paddingBottom: 120 }]}>
        <Section>
          <View style={styles.row}>
            <IconTile icon="check-decagram" />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={[type.titleSm, { color: p.ink }]}>
                {cas.kind === 'detailed' && cas.from ? `Detailed statement, ${formatDate(cas.from)} to ${formatDate(cas.to)}` : `Holdings on ${formatDate(cas.to)}`}
              </Text>
              <Text style={[type.bodySm, { color: p.inkMuted }]}>
                {`${cas.funds.length} fund${cas.funds.length === 1 ? '' : 's'}${cas.investor ? ` held by ${cas.investor}` : ''}`}
              </Text>
            </View>
            <Money value={total} style={[type.amount, { color: p.ink }]} />
          </View>
          {cas.kind === 'summary' ? (
            <Hint>A summary has values but no purchases, so returns can’t be worked out. A detailed statement “since inception” gives them.</Hint>
          ) : null}
          {cas.funds.some((f) => f.unitsAgree === false) ? (
            <Hint error>Some lines of this statement couldn’t be read, so a fund’s units don’t add up. Values are still right; check the invested amounts.</Hint>
          ) : null}
        </Section>

        <ListGroup title="Funds">
          {items.map((i) => (
            <ListRow
              key={i.key}
              icon={i.target.kind === 'skip' ? 'minus-circle-outline' : i.target.kind === 'new' ? 'plus-circle-outline' : 'link-variant'}
              iconColor={i.target.kind === 'skip' ? p.inkMuted : undefined}
              title={fundAccountName(i.fund.name)}
              description={`Folio ${i.fund.folio} · ${targetLabel(i.target, accountName)}${i.matchedBy === 'name' ? ' (name matches)' : ''}${i.fund.value === 0 ? ' · nothing left' : ''}`}
              right={<Money value={i.fund.value} style={[type.amount, { color: i.target.kind === 'skip' ? p.inkMuted : p.ink }]} />}
              onPress={() => setEditing(i.key)}
            />
          ))}
        </ListGroup>

        {anyNew ? (
          <Section title="New investments" footnote="Private investments stay on this phone and aren’t sent to your partner. You can share one later, but not the other way.">
            <Choices label="Whose are they?">
              {members.map((m) => (
                <Chip key={m.id} selected={props.ownerId === m.id} onPress={() => props.onOwner(m.id)}>
                  {`${m.emoji} ${m.name}`}
                </Chip>
              ))}
              <Chip icon="account-multiple-outline" selected={props.ownerId === null} onPress={() => props.onOwner(null)}>
                Joint
              </Chip>
            </Choices>
            <ToggleRow title="Keep them private" value={props.isPrivate} onValueChange={props.onPrivate} />
          </Section>
        ) : null}

        {plan.length ? (
          <ListGroup title="What will change">
            {plan.map((r) => (
              <ListRow
                key={r.accountId ?? r.items[0].key}
                icon={r.accountId ? 'chart-areaspline' : 'plus'}
                title={r.name}
                description={`${planLine(r, money)} Value on ${formatDate(r.valueDate)}.${r.partial ? ' Units bought before the statement count at their value when it starts; a statement since inception makes returns exact.' : ''}`}
                right={<Money value={r.value} style={[type.amount, { color: p.ink }]} />}
              />
            ))}
          </ListGroup>
        ) : null}
      </ScrollView>

      <View style={[styles.bottomBar, { backgroundColor: p.bg, borderColor: p.hairline }]}>
        <Button onPress={props.onCancel}>Cancel</Button>
        <Button mode="contained" icon="check" onPress={props.onImport} disabled={!chosen} style={styles.grow}>
          {chosen ? `Import ${chosen} fund${chosen === 1 ? '' : 's'}` : 'Nothing to import'}
        </Button>
      </View>

      <Sheet visible={!!current} onDismiss={() => setEditing(null)} title={current?.fund.name} subtitle={current ? `Folio ${current.fund.folio}${current.fund.amc ? ` · ${current.fund.amc}` : ''}` : undefined}>
        {current ? (
          <View style={{ gap: space.xs }}>
            <RadioRow label="New investment" selected={current.target.kind === 'new'} onPress={() => setTarget(current.key, { kind: 'new' })} />
            {fundAccounts.map((a) => (
              <RadioRow
                key={a.id}
                label={a.name}
                description="Add to this investment (several funds can share one)"
                selected={current.target.kind === 'account' && current.target.accountId === a.id}
                onPress={() => setTarget(current.key, { kind: 'account', accountId: a.id })}
              />
            ))}
            <RadioRow label="Don’t import" selected={current.target.kind === 'skip'} onPress={() => setTarget(current.key, { kind: 'skip' })} />
          </View>
        ) : null}
      </Sheet>
    </View>
  );
}

// -- 3. done ---------------------------------------------------------------------

function DoneStep({ outcome, onAgain }: { outcome: CasOutcome; onAgain: () => void }) {
  const p = useTokens();
  const parts = [
    outcome.created ? `${outcome.created} new investment${outcome.created === 1 ? '' : 's'}` : null,
    outcome.updated ? `${outcome.updated} updated` : null,
  ].filter(Boolean);
  return (
    <ScrollView contentContainerStyle={styles.screen}>
      <Section>
        <View style={{ alignItems: 'center', gap: space.md, paddingVertical: space.sm }}>
          <IconTile icon="check" size={56} tone="positive" />
          <Text style={[type.title, { color: p.ink, textAlign: 'center' }]}>{parts.length ? `Imported: ${parts.join(', ')}` : 'Nothing imported'}</Text>
          <Text style={[type.bodySm, { color: p.inkMuted, textAlign: 'center' }]}>
            Values are as on the statement date. Import a new CAS now and then (a detailed one for the last few months is enough): the funds are
            recognized and their history carries on.
          </Text>
          {outcome.valueOnly ? (
            <Text style={[type.bodySm, { color: p.inkMuted, textAlign: 'center' }]}>
              {`${outcome.valueOnly} kept the transfers you record and only got a new value.`}
            </Text>
          ) : null}
        </View>
      </Section>
      <View style={{ gap: space.sm }}>
        <Button mode="contained" icon="chart-areaspline" onPress={() => router.replace('/networth')} style={styles.stretch}>
          See net worth
        </Button>
        <Button icon="file-upload-outline" onPress={onAgain} style={styles.stretch}>
          Import another statement
        </Button>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { padding: screen.screenMargin, gap: space.xxl, paddingBottom: 48, maxWidth: screen.maxWidth, width: '100%', alignSelf: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  stretch: { alignSelf: 'stretch' },
  grow: { flexGrow: 1, alignSelf: 'auto' },
  dialog: { maxWidth: 480, alignSelf: 'center', width: '92%' },
  bottomBar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: 'row',
    gap: space.sm,
    paddingHorizontal: screen.screenMargin,
    paddingTop: space.md,
    paddingBottom: space.xl,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
});
