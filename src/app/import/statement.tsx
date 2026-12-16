import { router, Stack } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { FlatList, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Dialog, Portal } from 'react-native-paper';

import { preset } from '@/ai/providers';
import { activeAiConfig, getAiKey } from '@/ai/settings';
import type { TxKind } from '@/db/schema';
import { formatDate } from '@/domain/dates';
import { formatINR } from '@/domain/money';
import { buildAiPrompt, suggestLayoutWithAi } from '@/import/ai-layout';
import { PasswordError } from '@/import/pdf';
import { checkLayout, type LayoutCheck } from '@/import/detect';
import type { DateOrder, StatementLayout } from '@/import/statement';
import { pickFile } from '@/platform/files';
import { accountById } from '@/repos/reports';
import { listAccounts, listCategories } from '@/repos/setup';
import {
  adjustOpeningBalance,
  commitImport,
  openStatement,
  parseStatement,
  prepareImport,
  withAiLayout,
  withHeaderRow,
  type ImportItem,
  type ImportOutcome,
  type OpenedStatement,
} from '@/repos/statement-import';
import { Icon, Money } from '@/ui/components';
import { useHideAmounts, useStore } from '@/ui/data';
import {
  Button,
  Checkbox,
  CheckRow,
  Chip,
  Choices,
  Field,
  Hint,
  IconButton,
  IconTile,
  ListGroup,
  ListRow,
  Pressable,
  RadioRow,
  Section,
  SegmentedControl,
  Sheet,
} from '@/ui/kit';
import { useTokens } from '@/ui/theme';
import { useToast } from '@/ui/toast';
import { categoryTint, layout as screen, radius, space, type } from '@/ui/tokens';

type Step = 'pick' | 'map' | 'review' | 'done';
type ColumnField = 'date' | 'description' | 'debit' | 'credit' | 'amount' | 'drCr' | 'balance' | 'reference';

const FIELD_LABELS: Record<ColumnField, string> = {
  date: 'Date',
  description: 'Description / narration',
  debit: 'Withdrawal (money out)',
  credit: 'Deposit (money in)',
  amount: 'Amount',
  drCr: 'Dr / Cr',
  balance: 'Balance',
  reference: 'Reference no.',
};
const FIELD_ICONS: Record<ColumnField, string> = {
  date: 'calendar-blank-outline',
  description: 'text-short',
  debit: 'arrow-top-right',
  credit: 'arrow-bottom-left',
  amount: 'cash',
  drCr: 'swap-vertical',
  balance: 'scale-balance',
  reference: 'pound',
};
const REQUIRED: ColumnField[] = ['date', 'description'];

export default function ImportStatement() {
  const store = useStore();
  const p = useTokens();
  const [step, setStep] = useState<Step>('pick');
  const [busy, setBusy] = useState(false);
  const { show, toast } = useToast({ duration: 8000, lines: 4 });
  const [fileName, setFileName] = useState('');
  const [opened, setOpened] = useState<OpenedStatement | null>(null);
  const [layout, setLayout] = useState<StatementLayout | null>(null);
  const [accountId, setAccountId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [items, setItems] = useState<ImportItem[]>([]);
  const [outcome, setOutcome] = useState<ImportOutcome | null>(null);
  /** The AI prompt waiting for the person to confirm sending it. */
  const [aiPreview, setAiPreview] = useState<string | null>(null);
  const [aiBusy, setAiBusy] = useState(false);
  const aiConfig = activeAiConfig(store);
  /** A locked PDF waiting for its password. */
  const [locked, setLocked] = useState<{ name: string; bytes: Uint8Array } | null>(null);
  const [password, setPassword] = useState('');
  const [passwordError, setPasswordError] = useState<string | null>(null);

  const aiHints = () => ({ fileName, accountType: accountId ? accountById(store, accountId)?.type : undefined });

  const askAi = () => {
    if (!opened) return;
    if (!aiConfig) return router.push('/settings/ai');
    setAiPreview(buildAiPrompt(opened.table, aiHints()));
  };

  const sendToAi = async () => {
    if (!opened || !layout || !aiConfig) return;
    setAiPreview(null);
    setAiBusy(true);
    try {
      const result = await suggestLayoutWithAi(aiConfig, await getAiKey(aiConfig.provider), opened.table, aiHints());
      const next = withAiLayout(opened, result);
      setOpened(next);
      setLayout(next.layout);
      if (!name.trim() && result.bankName) setName(result.bankName);
      const c = next.check;
      // The layout before the AI's suggestion, for Undo.
      const before = { opened, layout };
      show(
        `AI read ${c.rows} transaction${c.rows === 1 ? '' : 's'}` +
          (c.balanceAgreement !== null ? `; balances add up on ${Math.round(c.balanceAgreement * 100)}% of rows.` : '.') +
          (result.note ? ` ${result.note}` : ''),
        { label: 'Undo', onPress: () => undoAi(before) },
      );
    } catch (e) {
      show(e instanceof Error ? e.message : String(e));
    } finally {
      setAiBusy(false);
    }
  };

  const undoAi = (before: { opened: OpenedStatement; layout: StatementLayout }) => {
    setOpened(before.opened);
    setLayout(before.layout);
  };

  /** Reads the file; a locked PDF opens the password dialog instead. */
  const openFile = async (file: { name: string; bytes: Uint8Array }, pw?: string) => {
    // Let the spinner show before reading a large PDF.
    await new Promise((r) => setTimeout(r, 30));
    try {
      const o = openStatement(store, file.bytes, file.name, pw);
      setLocked(null);
      setPassword('');
      setPasswordError(null);
      setFileName(file.name);
      setOpened(o);
      setLayout(o.layout);
      setAccountId(o.accountId);
      setName(o.name);
      setStep('map');
    } catch (e) {
      if (e instanceof PasswordError) {
        setLocked(file);
        setPasswordError(e.wrongPassword ? 'That password didn’t open it. Check the bank’s email for the format and try again.' : null);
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
      if (file) await openFile(file);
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
      await openFile(locked, password);
    } finally {
      setBusy(false);
    }
  };

  const review = () => {
    if (!opened || !layout || !accountId) return;
    const parsed = parseStatement(opened, layout);
    if (!parsed.rows.length) return show('No transactions found with these columns. Check the date and amount columns.');
    setItems(prepareImport(store, accountId, parsed.rows));
    setStep('review');
  };

  const commit = () => {
    if (!opened || !layout || !accountId) return;
    try {
      setOutcome(commitImport(store, { accountId, items, opened, layout, name }));
      setStep('done');
    } catch (e) {
      show(e instanceof Error ? e.message : String(e));
    }
  };

  const reset = () => {
    setStep('pick');
    setOpened(null);
    setItems([]);
    setOutcome(null);
  };

  return (
    <View style={{ flex: 1, backgroundColor: p.bg }}>
      <Stack.Screen options={{ title: step === 'review' ? 'Review transactions' : 'Import bank statement' }} />
      {step === 'pick' ? <PickStep onPick={choose} busy={busy} /> : null}
      {step === 'map' && opened && layout ? (
        <MapStep
          fileName={fileName}
          opened={opened}
          layout={layout}
          accountId={accountId}
          name={name}
          onName={setName}
          onAccount={(id) => {
            setAccountId(id);
            // Card statements usually show charges as plain numbers and payments with a minus or "Cr",
            // unless the file itself proves which way money moves (balances, Dr/Cr, separate columns).
            if (!opened.recognized && layout && !checkLayout(opened.table, opened.headerRow, layout).directionProven) {
              const type = accountById(store, id)?.type;
              setLayout((l) => (l ? { ...l, outflowSign: type === 'credit_card' ? 'positive' : 'negative' } : l));
            }
          }}
          onLayout={setLayout}
          onHeaderRow={(row) => {
            const o = withHeaderRow(opened, row);
            setOpened(o);
            setLayout(o.layout);
          }}
          aiProvider={aiConfig ? preset(aiConfig.provider).label : null}
          aiBusy={aiBusy}
          onAskAi={askAi}
          onNext={review}
          onCancel={reset}
        />
      ) : null}
      {step === 'review' && accountId ? (
        <ReviewStep items={items} accountId={accountId} onItems={setItems} onImport={commit} onBack={() => setStep('map')} />
      ) : null}
      {step === 'done' && outcome && accountId ? <DoneStep outcome={outcome} accountId={accountId} onAgain={reset} /> : null}
      {toast}

      <Portal>
        <Dialog visible={!!locked} onDismiss={() => setLocked(null)} style={styles.dialog}>
          <Dialog.Title>This PDF is locked</Dialog.Title>
          <Dialog.Content style={{ gap: space.md }}>
            <Text style={[type.bodySm, { color: p.inkMuted }]}>
              Banks protect e-statements with a password, often your customer ID, date of birth (DDMMYYYY) or the first letters of your name with it.
              The bank’s email says which. The password is only used to open the file and isn’t saved.
            </Text>
            <Field
              label="PDF password"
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

      <Sheet
        visible={!!aiPreview}
        onDismiss={() => setAiPreview(null)}
        title="Ask AI to read this file?"
        subtitle={aiConfig ? `${preset(aiConfig.provider).label} · ${aiConfig.model}` : undefined}
        footer={
          <>
            <Button onPress={() => setAiPreview(null)}>Cancel</Button>
            <Button mode="contained" icon="send" onPress={sendToAi}>
              Send
            </Button>
          </>
        }
      >
        <Text style={[type.body, { color: p.ink }]}>
          The top of the file goes with instructions to find the columns. Only the column layout comes back; transactions are still read on this
          phone.
        </Text>
        <Text style={[type.overline, { color: p.inkMuted }]}>EXACTLY WHAT IS SENT</Text>
        <View style={[styles.sample, { backgroundColor: p.mode === 'dark' ? p.surface : p.sunken }]}>
          <Text style={[type.bodySm, styles.mono, { color: p.ink }]} selectable>
            {aiPreview}
          </Text>
        </View>
      </Sheet>
    </View>
  );
}

// -- 1. pick ---------------------------------------------------------------------

const FEATURES: [string, string][] = [
  ['file-pdf-box', 'PDF statements: columns are rebuilt from the page, wrapped narrations joined, locked PDFs opened with your password.'],
  ['table-search', 'Any layout: title lines, odd column names and formats are worked out and checked against the balance.'],
  ['robot-outline', 'Unusual file? Ask AI (Gemini, Claude, free models…) to read the columns. Remembered for each bank.'],
  ['shape-outline', 'Categories are suggested from your own history and common merchants.'],
  ['content-duplicate', 'Rows you already entered, or imported before, are skipped.'],
  ['scale-balance', 'The closing balance is checked against the app.'],
];

function PickStep({ onPick, busy }: { onPick: () => void; busy: boolean }) {
  const p = useTokens();
  return (
    <ScrollView contentContainerStyle={styles.screen}>
      <Section footnote="Scanned (photo) PDFs have no text to read; download the statement again from net banking instead.">
        <View style={styles.row}>
          <IconTile icon="bank-transfer-in" size={48} />
          <Text style={[type.title, { color: p.ink, flex: 1 }]}>Import a bank or card statement</Text>
        </View>
        <Text style={[type.body, { color: p.inkMuted }]}>
          Pick the statement from your bank, in any format: PDF (including password-protected e-statements), Excel (.xls / .xlsx) or CSV. The file is
          read on this phone; nothing is uploaded unless you choose to ask the AI assistant about an unusual file.
        </Text>
        <View style={{ gap: space.md }}>
          {FEATURES.map(([icon, text]) => (
            <View key={icon} style={[styles.row, { alignItems: 'flex-start' }]}>
              <Icon name={icon} size={18} color={p.mode === 'dark' ? p.lime : p.link} />
              <Text style={[type.bodySm, { color: p.inkMuted, flex: 1 }]}>{text}</Text>
            </View>
          ))}
        </View>
        <Button mode="contained" icon="file-upload-outline" onPress={onPick} loading={busy} disabled={busy} style={styles.stretch}>
          Choose statement file
        </Button>
      </Section>
    </ScrollView>
  );
}

// -- 2. map columns ----------------------------------------------------------------

function MapStep(props: {
  fileName: string;
  opened: OpenedStatement;
  layout: StatementLayout;
  accountId: string | null;
  name: string;
  onName: (s: string) => void;
  onAccount: (id: string) => void;
  onLayout: (l: StatementLayout) => void;
  onHeaderRow: (row: number) => void;
  /** Name of the AI provider set up, or null when the assistant is off. */
  aiProvider: string | null;
  aiBusy: boolean;
  onAskAi: () => void;
  onNext: () => void;
  onCancel: () => void;
}) {
  const { opened, layout, onLayout } = props;
  const store = useStore();
  const p = useTokens();
  const accounts = useMemo(() => listAccounts(store).filter((a) => a.type !== 'investment'), [store]);
  const [editing, setEditing] = useState<ColumnField | null>(null);
  const parsed = useMemo(() => parseStatement(opened, layout), [opened, layout]);
  const check = useMemo(() => checkLayout(opened.table, opened.headerRow, layout), [opened, layout]);
  const split = layout.amount === null;
  const sampleRow = opened.table[opened.headerRow + 1] ?? [];

  const set = (patch: Partial<StatementLayout>) => onLayout({ ...layout, ...patch });
  const fields: ColumnField[] = [
    'date',
    'description',
    ...(split ? (['debit', 'credit'] as const) : (['amount', 'drCr'] as const)),
    'balance',
    'reference',
  ];
  const ready = !!props.accountId && parsed.rows.length > 0;

  return (
    <ScrollView contentContainerStyle={styles.screen} keyboardShouldPersistTaps="handled">
      <Section>
        <View style={styles.row}>
          <IconTile icon={opened.recognized ? 'check-decagram' : 'file-table-outline'} />
          <View style={{ flex: 1, gap: 2, minWidth: 0 }}>
            <Text style={[type.titleSm, { color: p.ink }]} numberOfLines={1}>
              {props.fileName}
            </Text>
            <Text style={[type.bodySm, { color: p.inkMuted }]}>
              {opened.recognized
                ? `Recognized your saved “${props.name}” layout.`
                : opened.source === 'ai'
                  ? `Columns suggested by AI${opened.headerRow >= 0 ? `, headings on row ${opened.headerRow + 1}` : ''}. Check them below.`
                  : opened.headerRow >= 0
                    ? `Found the column headings on row ${opened.headerRow + 1}. Check the columns below.`
                    : 'No column headings found, so columns are numbered. Pick them below.'}
            </Text>
          </View>
        </View>
        <CheckLine check={check} />
        <View style={[styles.headings, { backgroundColor: p.mode === 'dark' ? p.raised : p.sunken }]}>
          <Text style={[type.bodySm, { color: p.inkMuted, flex: 1 }]}>
            {`Headings row: ${opened.headerRow >= 0 ? opened.headerRow + 1 : 'none'}`}
          </Text>
          <IconButton icon="arrow-up" size={18} accessibilityLabel="Headings are higher up" onPress={() => props.onHeaderRow(opened.headerRow - 1)} />
          <IconButton
            icon="arrow-down"
            size={18}
            accessibilityLabel="Headings are further down"
            onPress={() => props.onHeaderRow(opened.headerRow + 1)}
          />
        </View>
        {check.confidence !== 'high' || props.aiProvider ? (
          <Button
            mode={check.confidence === 'high' ? 'text' : 'tonal'}
            icon="robot-outline"
            onPress={props.onAskAi}
            loading={props.aiBusy}
            disabled={props.aiBusy}
          >
            {props.aiBusy ? 'Asking AI…' : props.aiProvider ? 'Ask AI to read the columns' : 'Set up AI help for unusual files'}
          </Button>
        ) : null}
      </Section>

      <Section
        title="Import into"
        footnote="These column settings are saved under this name, so the next statement from this bank imports in one tap."
      >
        {accounts.length ? (
          <Choices>
            {accounts.map((a) => (
              <Chip key={a.id} icon="bank-outline" selected={a.id === props.accountId} onPress={() => props.onAccount(a.id)}>
                {a.name}
              </Chip>
            ))}
          </Choices>
        ) : (
          <Hint error>Add an account first (More → Accounts).</Hint>
        )}
        <Field dense label="Bank / statement name" placeholder="e.g. HDFC Savings" value={props.name} onChangeText={props.onName} />
      </Section>

      <Section title="How the file is laid out">
        <SegmentedControl
          value={split ? 'split' : 'single'}
          onValueChange={(v) =>
            set(
              v === 'split'
                ? { amount: null, drCr: null, debit: layout.debit ?? layout.amount ?? 0, credit: layout.credit }
                : { amount: layout.amount ?? layout.debit ?? layout.credit ?? 0, debit: null, credit: null },
            )
          }
          buttons={[
            { value: 'split', label: 'Withdrawal + deposit' },
            { value: 'single', label: 'One amount' },
          ]}
        />
        <Choices label="Dates look like">
          {(
            [
              ['DMY', 'DD/MM/YYYY'],
              ['MDY', 'MM/DD/YYYY'],
              ['YMD', 'YYYY/MM/DD'],
            ] as [DateOrder, string][]
          ).map(([v, label]) => (
            <Chip key={v} selected={layout.dateOrder === v} onPress={() => set({ dateOrder: v })}>
              {label}
            </Chip>
          ))}
        </Choices>
        {!split && layout.drCr === null ? (
          <>
            <Choices label="Money going out is shown as">
              <Chip selected={layout.outflowSign === 'negative'} onPress={() => set({ outflowSign: 'negative' })}>
                Minus (−450)
              </Chip>
              <Chip selected={layout.outflowSign === 'positive'} onPress={() => set({ outflowSign: 'positive' })}>
                Plain number (card statements)
              </Chip>
            </Choices>
            <Hint>Amounts marked “Dr” or “Cr” are always read correctly.</Hint>
          </>
        ) : null}
      </Section>

      <ListGroup title="Columns">
        {fields.map((f) => {
          const col = layout[f];
          return (
            <ListRow
              key={f}
              icon={FIELD_ICONS[f]}
              title={FIELD_LABELS[f]}
              description={col === null ? 'Not in this file' : `${opened.columns[col]}${sampleRow[col] ? ` · e.g. ${sampleRow[col]}` : ''}`}
              onPress={() => setEditing(f)}
            />
          );
        })}
      </ListGroup>

      <View>
        <Text style={[type.overline, styles.overline, { color: p.inkMuted }]} accessibilityRole="header">
          {`PREVIEW · ${parsed.rows.length} TRANSACTION${parsed.rows.length === 1 ? '' : 'S'}`}
        </Text>
        <View style={[styles.card, { backgroundColor: p.surface, borderColor: p.hairline }]}>
          {parsed.rows.length ? (
            parsed.rows.slice(0, 5).map((r, i) => (
              <View key={r.line} style={[styles.previewRow, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: p.hairline }]}>
                <Text style={[type.bodySm, { color: p.inkMuted, width: 78 }]}>{formatDate(r.date)}</Text>
                <Text style={[type.bodySm, { color: p.ink, flex: 1 }]} numberOfLines={1}>
                  {r.description || '—'}
                </Text>
                <Money
                  value={r.amount}
                  kind={r.direction === 'debit' ? 'expense' : 'income'}
                  signed
                  variant="bodySmall"
                  style={{ fontWeight: '600' }}
                />
              </View>
            ))
          ) : (
            <Text style={[type.bodySm, { color: p.inkMuted, padding: space.lg }]}>
              Nothing could be read yet. Pick the date and amount columns, or move the headings row.
            </Text>
          )}
        </View>
        {parsed.errors.length ? (
          <Hint error style={{ marginTop: space.sm }}>
            {`${parsed.errors.length} row${parsed.errors.length > 1 ? 's' : ''} could not be read (row ${parsed.errors[0].line}: ${parsed.errors[0].message}). They will be left out.`}
          </Hint>
        ) : null}
      </View>

      <View style={{ gap: space.sm }}>
        <Button mode="contained" icon="arrow-right" onPress={props.onNext} disabled={!ready} style={styles.stretch}>
          {parsed.rows.length ? `Review ${parsed.rows.length} transactions` : 'Review'}
        </Button>
        <Button icon="file-replace-outline" onPress={props.onCancel} style={styles.stretch}>
          Choose a different file
        </Button>
      </View>

      <ColumnSheet
        field={editing}
        columns={opened.columns}
        sample={sampleRow}
        value={editing ? layout[editing] : null}
        onDismiss={() => setEditing(null)}
        onPick={(col) => {
          if (editing) set({ [editing]: col } as Partial<StatementLayout>);
          setEditing(null);
        }}
      />
    </ScrollView>
  );
}

/** One line on how sure the column reading is, and why. */
function CheckLine({ check }: { check: LayoutCheck }) {
  const p = useTokens();
  const color = check.confidence === 'high' ? p.positive : check.confidence === 'medium' ? p.warning : p.danger;
  const icon =
    check.confidence === 'high' ? 'check-decagram-outline' : check.confidence === 'medium' ? 'alert-circle-outline' : 'help-circle-outline';
  const pct = check.balanceAgreement === null ? null : Math.round(check.balanceAgreement * 100);
  const text =
    check.rows === 0
      ? 'No transactions could be read with these columns.'
      : pct !== null && pct >= 90
        ? `Balances add up on ${pct}% of rows, so the columns look right.`
        : check.confidence === 'high'
          ? 'Column names and amounts match.'
          : pct !== null
            ? `Balances add up on only ${pct}% of rows. Check the amount columns.`
            : !check.directionProven
              ? 'Can’t tell from the file which amounts are money out. Check the sign setting below.'
              : `Read ${check.rows} of ${check.candidates} rows that look like transactions. Check the columns.`;
  return (
    <View style={[styles.row, { gap: space.sm, alignItems: 'flex-start' }]}>
      <Icon name={icon} size={16} color={color} />
      <Text style={[type.bodySm, { color, flex: 1 }]}>{text}</Text>
    </View>
  );
}

function ColumnSheet(props: {
  field: ColumnField | null;
  columns: string[];
  sample: string[];
  value: number | null;
  onDismiss: () => void;
  onPick: (col: number | null) => void;
}) {
  const optional = props.field !== null && !REQUIRED.includes(props.field);
  return (
    <Sheet
      visible={!!props.field}
      onDismiss={props.onDismiss}
      title={props.field ? FIELD_LABELS[props.field] : ''}
      subtitle="Which column of the file holds it?"
      footer={<Button onPress={props.onDismiss}>Cancel</Button>}
    >
      <View>
        {optional ? <RadioRow label="Not in this file" selected={props.value === null} onPress={() => props.onPick(null)} /> : null}
        {props.columns.map((c, i) => (
          <RadioRow
            key={i}
            label={c}
            description={props.sample[i] ? `e.g. ${props.sample[i]}` : undefined}
            selected={props.value === i}
            onPress={() => props.onPick(i)}
          />
        ))}
      </View>
    </Sheet>
  );
}

// -- 3. review -------------------------------------------------------------------

type Filter = 'all' | 'new' | 'duplicate' | 'imported';

function ReviewStep(props: { items: ImportItem[]; accountId: string; onItems: (i: ImportItem[]) => void; onImport: () => void; onBack: () => void }) {
  const { items, onItems } = props;
  const store = useStore();
  const p = useTokens();
  const [filter, setFilter] = useState<Filter>('all');
  const [editing, setEditing] = useState<string | null>(null);
  const categories = useMemo(() => new Map(listCategories(store).map((c) => [c.id, c])), [store]);
  const accounts = useMemo(() => new Map(listAccounts(store).map((a) => [a.id, a])), [store]);

  const counts = useMemo(
    () => ({
      new: items.filter((i) => i.status === 'new').length,
      duplicate: items.filter((i) => i.status === 'duplicate').length,
      imported: items.filter((i) => i.status === 'imported').length,
      selected: items.filter((i) => i.include).length,
    }),
    [items],
  );
  const shown = useMemo(() => (filter === 'all' ? items : items.filter((i) => i.status === filter)).slice().reverse(), [items, filter]);

  const update = useCallback(
    (id: string, patch: Partial<ImportItem>, sameMerchant = false) => {
      const target = items.find((i) => i.id === id);
      onItems(
        items.map((i) => {
          if (i.id === id) return { ...i, ...patch };
          // A category or kind chosen for one row also applies to the other rows from that merchant.
          if (sameMerchant && target && i.status === 'new' && i.merchant === target.merchant && i.row.direction === target.row.direction) {
            return { ...i, ...patch, merchant: i.merchant };
          }
          return i;
        }),
      );
    },
    [items, onItems],
  );

  const label = (item: ImportItem): string => {
    if (item.status === 'imported') return 'Imported before';
    if (item.kind === 'transfer') {
      const other = item.counterAccountId ? accounts.get(item.counterAccountId)?.name : null;
      return other ? `Transfer ${item.row.direction === 'debit' ? 'to' : 'from'} ${other}` : 'Transfer: pick account';
    }
    return item.categoryId ? (categories.get(item.categoryId)?.name ?? 'Uncategorized') : 'Uncategorized';
  };

  const current = editing ? items.find((i) => i.id === editing) : undefined;

  return (
    <View style={{ flex: 1 }}>
      <FlatList
        data={shown}
        keyExtractor={(i) => i.id}
        contentContainerStyle={[styles.screen, { gap: space.md, paddingBottom: 120 }]}
        initialNumToRender={20}
        ListHeaderComponent={
          <View style={{ gap: space.md, marginBottom: space.xs }}>
            <Text style={[type.body, { color: p.inkMuted }]}>
              {`${counts.new} new${counts.duplicate ? ` · ${counts.duplicate} look already added` : ''}${counts.imported ? ` · ${counts.imported} imported before` : ''}. Tap a row to change its category.`}
            </Text>
            <Choices>
              {(
                [
                  ['all', `All ${items.length}`],
                  ['new', `New ${counts.new}`],
                  ['duplicate', `Possible duplicates ${counts.duplicate}`],
                  ['imported', `Imported before ${counts.imported}`],
                ] as [Filter, string][]
              )
                .filter(([f]) => f === 'all' || counts[f as 'new' | 'duplicate' | 'imported'] > 0)
                .map(([f, text]) => (
                  <Chip key={f} selected={filter === f} onPress={() => setFilter(f)} compact>
                    {text}
                  </Chip>
                ))}
            </Choices>
          </View>
        }
        renderItem={({ item }) => {
          const cat = item.categoryId ? categories.get(item.categoryId) : undefined;
          const imported = item.status === 'imported';
          const uncategorized = item.kind !== 'transfer' && !item.categoryId && !imported;
          const name = item.merchant || item.row.description || 'Unnamed';
          return (
            <View style={[styles.item, { backgroundColor: p.surface, borderColor: p.hairline, opacity: item.include ? 1 : 0.6 }]}>
              <Pressable
                onPress={() => update(item.id, { include: !item.include })}
                disabled={imported}
                feedback="select"
                scaleTo={0.9}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: item.include, disabled: imported }}
                accessibilityLabel={`Include ${name}`}
                style={styles.tick}
              >
                <Checkbox status={item.include ? 'checked' : 'unchecked'} disabled={imported} />
              </Pressable>
              <Pressable
                onPress={() => setEditing(item.id)}
                disabled={imported}
                scaleTo={0.985}
                style={styles.body}
                accessibilityHint="Change category or payee"
              >
                <View style={{ flex: 1, gap: 2, minWidth: 0 }}>
                  <Text style={[type.titleSm, { color: p.ink, fontSize: 15 }]} numberOfLines={1}>
                    {name}
                  </Text>
                  <View style={[styles.row, { gap: 6 }]}>
                    {cat && item.kind !== 'transfer' ? <Icon name={cat.icon} size={14} color={categoryTint(cat.color, p.mode).fg} /> : null}
                    <Text style={[type.bodySm, { color: uncategorized ? p.warning : p.inkMuted, flexShrink: 1 }]} numberOfLines={1}>
                      {`${formatDate(item.row.date, false)} · ${label(item)}`}
                    </Text>
                  </View>
                  {item.status === 'duplicate' && item.duplicateOf ? (
                    <Text style={[type.bodySm, { color: p.transfer }]} numberOfLines={1}>
                      {`Already added: ${item.duplicateOf.merchant ?? 'transaction'} on ${formatDate(item.duplicateOf.date, false)}`}
                    </Text>
                  ) : null}
                </View>
                <Money
                  value={item.row.amount}
                  kind={item.kind === 'transfer' ? 'transfer' : item.row.direction === 'debit' ? 'expense' : 'income'}
                  signed={item.kind !== 'transfer'}
                  style={type.amount}
                />
              </Pressable>
            </View>
          );
        }}
      />
      <View style={[styles.bottomBar, { backgroundColor: p.bg, borderColor: p.hairline }]}>
        <Button mode="tonal" icon="arrow-left" onPress={props.onBack}>
          Back
        </Button>
        <Button mode="contained" icon="check" onPress={props.onImport} disabled={!counts.selected} style={styles.grow}>
          {counts.selected ? `Import ${counts.selected} transaction${counts.selected > 1 ? 's' : ''}` : 'Nothing selected'}
        </Button>
      </View>
      {current ? (
        <EditItemSheet
          item={current}
          accountId={props.accountId}
          onDismiss={() => setEditing(null)}
          onSave={(patch, all) => update(current.id, patch, all)}
        />
      ) : null}
    </View>
  );
}

function EditItemSheet(props: {
  item: ImportItem;
  accountId: string;
  onDismiss: () => void;
  onSave: (patch: Partial<ImportItem>, sameMerchant: boolean) => void;
}) {
  const { item } = props;
  const store = useStore();
  const p = useTokens();
  const hidden = useHideAmounts();
  const natural: TxKind = item.row.direction === 'debit' ? 'expense' : 'income';
  const [kind, setKind] = useState<TxKind>(item.kind);
  const [categoryId, setCategoryId] = useState<string | null>(item.categoryId);
  const [counter, setCounter] = useState<string | null>(item.counterAccountId);
  const [merchant, setMerchant] = useState(item.merchant);
  const [all, setAll] = useState(true);
  const categories = useMemo(() => listCategories(store, natural === 'income' ? 'income' : 'expense'), [store, natural]);
  const others = useMemo(() => listAccounts(store).filter((a) => a.id !== props.accountId), [store, props.accountId]);

  const save = () => {
    const merchantChanged = merchant.trim() !== item.merchant;
    props.onSave(
      {
        kind,
        categoryId: kind === 'transfer' ? null : categoryId,
        counterAccountId: kind === 'transfer' ? counter : null,
        include: true,
        ...(merchantChanged ? { merchant: merchant.trim() } : {}),
      },
      all && !merchantChanged,
    );
    props.onDismiss();
  };

  return (
    <Sheet
      visible
      onDismiss={props.onDismiss}
      title={`${item.row.direction === 'debit' ? '−' : '+'}${hidden ? '₹ ••••' : formatINR(item.row.amount)}`}
      subtitle={formatDate(item.row.date, false)}
      footer={
        <>
          <Button onPress={props.onDismiss}>Cancel</Button>
          <Button mode="contained" icon="check" onPress={save} disabled={kind === 'transfer' && !counter}>
            Done
          </Button>
        </>
      }
    >
      <View style={[styles.narration, { backgroundColor: p.mode === 'dark' ? p.surface : p.sunken }]}>
        <Icon name="text-short" size={16} color={p.inkMuted} />
        <Text style={[type.bodySm, { color: p.inkMuted, flex: 1 }]} selectable>
          {item.row.description}
        </Text>
      </View>
      <Field dense label="Merchant / payee" value={merchant} onChangeText={setMerchant} style={{ backgroundColor: p.raised }} />
      <SegmentedControl
        value={kind}
        onValueChange={setKind}
        buttons={[
          { value: natural, label: natural === 'expense' ? 'Expense' : 'Income' },
          { value: 'transfer', label: 'Transfer' },
        ]}
      />
      {kind === 'transfer' ? (
        <>
          <Choices label={item.row.direction === 'debit' ? 'Money went to' : 'Money came from'}>
            {others.map((a) => (
              <Chip key={a.id} icon="bank-outline" selected={counter === a.id} onPress={() => setCounter(a.id)}>
                {a.name}
              </Chip>
            ))}
          </Choices>
          <Hint>Use transfers for card bill payments, ATM cash and moving money between your own accounts. They don’t count as spending.</Hint>
        </>
      ) : (
        <Choices label="Category">
          {categories.map((c) => (
            <Chip key={c.id} icon={c.icon} selected={categoryId === c.id} onPress={() => setCategoryId(c.id)} compact>
              {c.name}
            </Chip>
          ))}
        </Choices>
      )}
      {merchant.trim() === item.merchant ? (
        <CheckRow label={`Same for every new row from ${item.merchant || 'this payee'}`} checked={all} onPress={() => setAll(!all)} />
      ) : null}
    </Sheet>
  );
}

// -- 4. done ---------------------------------------------------------------------

function DoneStep({ outcome, accountId, onAgain }: { outcome: ImportOutcome; accountId: string; onAgain: () => void }) {
  const store = useStore();
  const p = useTokens();
  const [adjusted, setAdjusted] = useState(false);
  const r = outcome.reconcile;
  const account = accountById(store, accountId);
  const matches = !!r && (r.difference === 0 || adjusted);
  return (
    <ScrollView contentContainerStyle={styles.screen}>
      <Section>
        <View style={{ alignItems: 'center', gap: space.md, paddingVertical: space.sm }}>
          <IconTile icon="check" size={56} tone="positive" />
          <Text style={[type.title, { color: p.ink, textAlign: 'center' }]}>
            {`Imported ${outcome.imported} transaction${outcome.imported === 1 ? '' : 's'}`}
          </Text>
          <Text style={[type.bodySm, { color: p.inkMuted, textAlign: 'center' }]}>
            Into {account?.name ?? 'the account'}. They sync to your partner with the next sync file, and importing the same statement again won’t add
            them twice.
          </Text>
        </View>
      </Section>
      {r ? (
        <Section title="Balance check">
          <View style={styles.row}>
            <IconTile icon="scale-balance" tone={matches ? 'positive' : 'warning'} />
            <Text style={[type.titleSm, { color: p.ink, flex: 1 }]}>{matches ? 'Balance matches the bank' : 'Balance differs from the bank'}</Text>
          </View>
          <View style={styles.balanceRow}>
            <Text style={[type.body, { color: p.inkMuted }]}>Statement on {formatDate(r.date)}</Text>
            <Money value={r.statement} style={type.amount} />
          </View>
          <View style={styles.balanceRow}>
            <Text style={[type.body, { color: p.inkMuted }]}>In the app</Text>
            <Money value={adjusted ? r.statement : r.app} style={type.amount} />
          </View>
          {!matches ? (
            <>
              <Hint>Usually the starting balance was a guess, or some transactions before this statement are missing.</Hint>
              <Button
                mode="outlined"
                onPress={() => {
                  adjustOpeningBalance(store, accountId, r.difference);
                  setAdjusted(true);
                }}
                style={styles.stretch}
              >
                {`Adjust starting balance by ${formatINR(r.difference, { showPlus: true })}`}
              </Button>
            </>
          ) : null}
        </Section>
      ) : null}
      <View style={{ gap: space.sm }}>
        <Button mode="contained" icon="format-list-bulleted" onPress={() => router.replace('/transactions')} style={styles.stretch}>
          See transactions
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
  overline: { marginBottom: space.sm, marginLeft: space.xs },
  card: { borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  headings: { flexDirection: 'row', alignItems: 'center', borderRadius: radius.md, paddingLeft: space.md, paddingRight: space.xs },
  previewRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.lg, paddingVertical: space.md, gap: space.sm },
  dialog: { maxWidth: 480, alignSelf: 'center', width: '92%' },
  sample: { borderRadius: radius.md, padding: space.md },
  mono: { fontFamily: 'monospace', fontSize: 11, lineHeight: 15 },
  narration: { flexDirection: 'row', gap: space.sm, padding: space.md, borderRadius: radius.md, alignItems: 'flex-start' },
  item: { flexDirection: 'row', alignItems: 'stretch', borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  tick: { justifyContent: 'center', paddingLeft: space.lg, paddingRight: space.sm },
  body: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingVertical: space.md,
    paddingRight: space.lg,
    paddingLeft: space.xs,
  },
  balanceRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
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
