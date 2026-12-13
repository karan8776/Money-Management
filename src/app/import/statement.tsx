import { router, Stack } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { FlatList, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Button, Checkbox, Chip, Dialog, HelperText, IconButton, Portal, SegmentedButtons, Snackbar, Text, TextInput, useTheme } from 'react-native-paper';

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
import { Card, Icon, Money, muted, useTone } from '@/ui/components';
import { useStore } from '@/ui/data';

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
const REQUIRED: ColumnField[] = ['date', 'description'];

export default function ImportStatement() {
  const store = useStore();
  const theme = useTheme();
  const [step, setStep] = useState<Step>('pick');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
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
  /** The layout before the AI's suggestion, to undo it. */
  const [beforeAi, setBeforeAi] = useState<{ opened: OpenedStatement; layout: StatementLayout } | null>(null);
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
      setBeforeAi({ opened, layout });
      setOpened(next);
      setLayout(next.layout);
      if (!name.trim() && result.bankName) setName(result.bankName);
      const c = next.check;
      setMessage(
        `AI read ${c.rows} transaction${c.rows === 1 ? '' : 's'}` +
          (c.balanceAgreement !== null ? `; balances add up on ${Math.round(c.balanceAgreement * 100)}% of rows.` : '.') +
          (result.note ? ` ${result.note}` : ''),
      );
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e));
    } finally {
      setAiBusy(false);
    }
  };

  const undoAi = () => {
    if (!beforeAi) return;
    setOpened(beforeAi.opened);
    setLayout(beforeAi.layout);
    setBeforeAi(null);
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
      setBeforeAi(null);
      setStep('map');
    } catch (e) {
      if (e instanceof PasswordError) {
        setLocked(file);
        setPasswordError(e.wrongPassword ? 'That password didn’t open it. Check the bank’s email for the format and try again.' : null);
      } else {
        setLocked(null);
        setMessage(e instanceof Error ? e.message : String(e));
      }
    }
  };

  const choose = async () => {
    setBusy(true);
    try {
      const file = await pickFile();
      if (file) await openFile(file);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e));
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
    if (!parsed.rows.length) return setMessage('No transactions found with these columns. Check the date and amount columns.');
    setItems(prepareImport(store, accountId, parsed.rows));
    setStep('review');
  };

  const commit = () => {
    if (!opened || !layout || !accountId) return;
    try {
      setOutcome(commitImport(store, { accountId, items, opened, layout, name }));
      setStep('done');
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e));
    }
  };

  const reset = () => {
    setStep('pick');
    setOpened(null);
    setItems([]);
    setOutcome(null);
  };

  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.background }}>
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
      <Snackbar
        visible={!!message}
        onDismiss={() => setMessage(null)}
        duration={8000}
        action={beforeAi && opened?.source === 'ai' ? { label: 'Undo', onPress: undoAi } : undefined}
      >
        {message}
      </Snackbar>
      <Portal>
        <Dialog visible={!!locked} onDismiss={() => setLocked(null)} style={styles.dialog}>
          <Dialog.Title>This PDF is locked</Dialog.Title>
          <Dialog.Content style={{ gap: 8 }}>
            <Text variant="bodyMedium" style={muted(theme)}>
              Banks protect e-statements with a password, often your customer ID, date of birth (DDMMYYYY) or the first letters
              of your name with it. The bank’s email says which. The password is only used to open the file and isn’t saved.
            </Text>
            <TextInput
              mode="outlined"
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
            />
            {passwordError ? (
              <HelperText type="error" style={styles.helper}>
                {passwordError}
              </HelperText>
            ) : null}
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={() => setLocked(null)}>Cancel</Button>
            <Button mode="contained" icon="lock-open-outline" onPress={unlock} loading={busy} disabled={busy || !password}>
              Open
            </Button>
          </Dialog.Actions>
        </Dialog>
        <Dialog visible={!!aiPreview} onDismiss={() => setAiPreview(null)} style={styles.dialog}>
          <Dialog.Title>Ask AI to read this file?</Dialog.Title>
          <Dialog.Content style={{ gap: 8 }}>
            <Text variant="bodySmall" style={muted(theme)}>
              {`This is sent to ${aiConfig ? `${preset(aiConfig.provider).label} (${aiConfig.model})` : 'the AI service'}, with instructions to find the columns. Only the column layout comes back; transactions are still read on this phone.`}
            </Text>
          </Dialog.Content>
          <Dialog.ScrollArea style={{ maxHeight: 300, paddingHorizontal: 16 }}>
            <ScrollView horizontal={false}>
              <Text variant="bodySmall" selectable style={styles.mono}>
                {aiPreview}
              </Text>
            </ScrollView>
          </Dialog.ScrollArea>
          <Dialog.Actions>
            <Button onPress={() => setAiPreview(null)}>Cancel</Button>
            <Button mode="contained" icon="send" onPress={sendToAi}>
              Send
            </Button>
          </Dialog.Actions>
        </Dialog>
      </Portal>
    </View>
  );
}

// -- 1. pick ---------------------------------------------------------------------

function PickStep({ onPick, busy }: { onPick: () => void; busy: boolean }) {
  const theme = useTheme();
  return (
    <ScrollView contentContainerStyle={styles.screen}>
      <Card style={{ gap: 12 }}>
        <View style={styles.row}>
          <Icon name="bank-transfer-in" color={theme.colors.primary} size={28} />
          <Text variant="titleMedium" style={{ fontWeight: '700', flex: 1 }}>
            Import a bank or card statement
          </Text>
        </View>
        <Text variant="bodyMedium" style={muted(theme)}>
          Pick the statement from your bank, in any format: PDF (including password-protected e-statements), Excel (.xls / .xlsx)
          or CSV. The file is read on this phone; nothing is uploaded unless you choose to ask the AI assistant about an unusual file.
        </Text>
        <View style={{ gap: 6 }}>
          {[
            ['file-pdf-box', 'PDF statements: columns are rebuilt from the page, wrapped narrations joined, locked PDFs opened with your password.'],
            ['table-search', 'Any layout: title lines, odd column names and formats are worked out and checked against the balance.'],
            ['robot-outline', 'Unusual file? Ask AI (Gemini, Claude, free models…) to read the columns. Remembered for each bank.'],
            ['shape-outline', 'Categories are suggested from your own history and common merchants.'],
            ['content-duplicate', 'Rows you already entered, or imported before, are skipped.'],
            ['scale-balance', 'The closing balance is checked against the app.'],
          ].map(([icon, text]) => (
            <View key={icon} style={styles.row}>
              <Icon name={icon} size={18} color={theme.colors.onSurfaceVariant} />
              <Text variant="bodySmall" style={[muted(theme), { flex: 1 }]}>
                {text}
              </Text>
            </View>
          ))}
        </View>
        <Button mode="contained" icon="file-upload-outline" onPress={onPick} loading={busy} disabled={busy} contentStyle={styles.btn}>
          Choose statement file
        </Button>
        <Text variant="bodySmall" style={muted(theme)}>
          Scanned (photo) PDFs have no text to read; download the statement again from net banking instead.
        </Text>
      </Card>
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
  const theme = useTheme();
  const accounts = useMemo(() => listAccounts(store).filter((a) => a.type !== 'investment'), [store]);
  const [editing, setEditing] = useState<ColumnField | null>(null);
  const parsed = useMemo(() => parseStatement(opened, layout), [opened, layout]);
  const check = useMemo(() => checkLayout(opened.table, opened.headerRow, layout), [opened, layout]);
  const split = layout.amount === null;
  const sampleRow = opened.table[opened.headerRow + 1] ?? [];

  const set = (patch: Partial<StatementLayout>) => onLayout({ ...layout, ...patch });
  const fields: ColumnField[] = ['date', 'description', ...(split ? (['debit', 'credit'] as const) : (['amount', 'drCr'] as const)), 'balance', 'reference'];
  const ready = !!props.accountId && parsed.rows.length > 0;

  return (
    <ScrollView contentContainerStyle={styles.screen} keyboardShouldPersistTaps="handled">
      <Card style={{ gap: 6 }}>
        <View style={styles.row}>
          <Icon name={opened.recognized ? 'check-decagram' : 'file-table-outline'} color={theme.colors.primary} />
          <Text variant="titleSmall" style={{ flex: 1, fontWeight: '700' }} numberOfLines={1}>
            {props.fileName}
          </Text>
        </View>
        <Text variant="bodySmall" style={muted(theme)}>
          {opened.recognized
            ? `Recognized your saved “${props.name}” layout.`
            : opened.source === 'ai'
              ? `Columns suggested by AI${opened.headerRow >= 0 ? `, headings on row ${opened.headerRow + 1}` : ''}. Check them below.`
              : opened.headerRow >= 0
                ? `Found the column headings on row ${opened.headerRow + 1}. Check the columns below.`
                : 'No column headings found, so columns are numbered. Pick them below.'}
        </Text>
        <CheckLine check={check} />
        <View style={[styles.row, { gap: 0 }]}>
          <Text variant="bodySmall" style={[muted(theme), { flex: 1 }]}>
            Headings row: {opened.headerRow >= 0 ? opened.headerRow + 1 : 'none'}
          </Text>
          <IconButton icon="arrow-up" size={18} accessibilityLabel="Headings are higher up" onPress={() => props.onHeaderRow(opened.headerRow - 1)} />
          <IconButton icon="arrow-down" size={18} accessibilityLabel="Headings are further down" onPress={() => props.onHeaderRow(opened.headerRow + 1)} />
        </View>
        {check.confidence !== 'high' || props.aiProvider ? (
          <Button
            mode={check.confidence === 'high' ? 'text' : 'contained-tonal'}
            icon="robot-outline"
            onPress={props.onAskAi}
            loading={props.aiBusy}
            disabled={props.aiBusy}
            style={{ alignSelf: 'flex-start' }}
          >
            {props.aiBusy ? 'Asking AI…' : props.aiProvider ? `Ask AI to read the columns` : 'Set up AI help for unusual files'}
          </Button>
        ) : null}
      </Card>

      <Text variant="labelLarge" style={styles.label}>
        Import into
      </Text>
      <View style={styles.chips}>
        {accounts.map((a) => (
          <Chip key={a.id} selected={a.id === props.accountId} showSelectedCheck onPress={() => props.onAccount(a.id)}>
            {a.name}
          </Chip>
        ))}
      </View>
      {!accounts.length ? <HelperText type="error">Add an account first (More → Accounts).</HelperText> : null}

      <TextInput mode="outlined" label="Bank / statement name" placeholder="e.g. HDFC Savings" value={props.name} onChangeText={props.onName} dense />
      <HelperText type="info" style={styles.helper}>
        These column settings are saved under this name, so the next statement from this bank imports in one tap.
      </HelperText>

      <Text variant="labelLarge" style={styles.label}>
        Columns
      </Text>
      <SegmentedButtons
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
          { value: 'single', label: 'One amount column' },
        ]}
      />
      <Card padded={false}>
        {fields.map((f, i) => {
          const col = layout[f];
          return (
            <Pressable
              key={f}
              onPress={() => setEditing(f)}
              style={[styles.fieldRow, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.colors.outlineVariant }]}
            >
              <View style={{ flex: 1 }}>
                <Text variant="bodyMedium" style={{ fontWeight: '600' }}>
                  {FIELD_LABELS[f]}
                </Text>
                <Text variant="bodySmall" style={muted(theme)} numberOfLines={1}>
                  {col === null ? 'Not in this file' : `${opened.columns[col]}${sampleRow[col] ? ` · e.g. ${sampleRow[col]}` : ''}`}
                </Text>
              </View>
              <Icon name="chevron-down" color={theme.colors.onSurfaceVariant} />
            </Pressable>
          );
        })}
      </Card>

      <Text variant="labelLarge" style={styles.label}>
        Dates look like
      </Text>
      <View style={styles.chips}>
        {(
          [
            ['DMY', 'DD/MM/YYYY'],
            ['MDY', 'MM/DD/YYYY'],
            ['YMD', 'YYYY/MM/DD'],
          ] as [DateOrder, string][]
        ).map(([v, label]) => (
          <Chip key={v} selected={layout.dateOrder === v} showSelectedCheck onPress={() => set({ dateOrder: v })}>
            {label}
          </Chip>
        ))}
      </View>
      {!split && layout.drCr === null ? (
        <>
          <Text variant="labelLarge" style={styles.label}>
            Money going out is shown as
          </Text>
          <View style={styles.chips}>
            <Chip selected={layout.outflowSign === 'negative'} showSelectedCheck onPress={() => set({ outflowSign: 'negative' })}>
              Minus (−450)
            </Chip>
            <Chip selected={layout.outflowSign === 'positive'} showSelectedCheck onPress={() => set({ outflowSign: 'positive' })}>
              Plain number (card statements)
            </Chip>
          </View>
          <HelperText type="info" style={styles.helper}>
            Amounts marked “Dr” or “Cr” are always read correctly.
          </HelperText>
        </>
      ) : null}

      <Text variant="labelLarge" style={styles.label}>
        Preview · {parsed.rows.length} transactions
      </Text>
      <Card padded={false}>
        {parsed.rows.length ? (
          parsed.rows.slice(0, 5).map((r, i) => (
            <View key={r.line} style={[styles.previewRow, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.colors.outlineVariant }]}>
              <Text variant="bodySmall" style={[muted(theme), { width: 78 }]}>
                {formatDate(r.date)}
              </Text>
              <Text variant="bodySmall" style={{ flex: 1 }} numberOfLines={1}>
                {r.description || '—'}
              </Text>
              <Money value={r.amount} kind={r.direction === 'debit' ? 'expense' : 'income'} signed variant="bodySmall" />
            </View>
          ))
        ) : (
          <Text variant="bodySmall" style={[muted(theme), { padding: 16 }]}>
            Nothing could be read yet. Pick the date and amount columns, or move the headings row.
          </Text>
        )}
      </Card>
      {parsed.errors.length ? (
        <HelperText type="error" style={styles.helper}>
          {`${parsed.errors.length} row${parsed.errors.length > 1 ? 's' : ''} could not be read (row ${parsed.errors[0].line}: ${parsed.errors[0].message}). They will be left out.`}
        </HelperText>
      ) : null}

      <Button mode="contained" onPress={props.onNext} disabled={!ready} contentStyle={styles.btn} style={{ marginTop: 8 }}>
        {parsed.rows.length ? `Review ${parsed.rows.length} transactions` : 'Review'}
      </Button>
      <Button onPress={props.onCancel}>Choose a different file</Button>

      <ColumnDialog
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
  const theme = useTheme();
  const tone = useTone();
  const color = check.confidence === 'high' ? theme.colors.primary : check.confidence === 'medium' ? tone.transfer : theme.colors.error;
  const icon = check.confidence === 'high' ? 'check-decagram-outline' : check.confidence === 'medium' ? 'alert-circle-outline' : 'help-circle-outline';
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
    <View style={[styles.row, { gap: 6 }]}>
      <Icon name={icon} size={16} color={color} />
      <Text variant="bodySmall" style={{ color, flex: 1 }}>
        {text}
      </Text>
    </View>
  );
}

function ColumnDialog(props: {
  field: ColumnField | null;
  columns: string[];
  sample: string[];
  value: number | null;
  onDismiss: () => void;
  onPick: (col: number | null) => void;
}) {
  const theme = useTheme();
  const optional = props.field !== null && !REQUIRED.includes(props.field);
  return (
    <Portal>
      <Dialog visible={!!props.field} onDismiss={props.onDismiss} style={styles.dialog}>
        <Dialog.Title>{props.field ? FIELD_LABELS[props.field] : ''}</Dialog.Title>
        <Dialog.ScrollArea style={{ maxHeight: 420, paddingHorizontal: 0 }}>
          <ScrollView>
            {optional ? (
              <ChoiceRow label="Not in this file" selected={props.value === null} onPress={() => props.onPick(null)} />
            ) : null}
            {props.columns.map((c, i) => (
              <ChoiceRow key={i} label={c} detail={props.sample[i]} selected={props.value === i} onPress={() => props.onPick(i)} />
            ))}
          </ScrollView>
        </Dialog.ScrollArea>
        <Dialog.Actions>
          <Button onPress={props.onDismiss} textColor={theme.colors.primary}>
            Cancel
          </Button>
        </Dialog.Actions>
      </Dialog>
    </Portal>
  );
}

function ChoiceRow({ label, detail, selected, onPress }: { label: string; detail?: string; selected: boolean; onPress: () => void }) {
  const theme = useTheme();
  return (
    <Pressable onPress={onPress} style={[styles.choice, selected && { backgroundColor: theme.colors.primaryContainer }]}>
      <Icon name={selected ? 'radiobox-marked' : 'radiobox-blank'} color={selected ? theme.colors.primary : theme.colors.onSurfaceVariant} size={20} />
      <View style={{ flex: 1 }}>
        <Text variant="bodyMedium">{label}</Text>
        {detail ? (
          <Text variant="bodySmall" style={muted(theme)} numberOfLines={1}>
            e.g. {detail}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}

// -- 3. review -------------------------------------------------------------------

type Filter = 'all' | 'new' | 'duplicate' | 'imported';

function ReviewStep(props: { items: ImportItem[]; accountId: string; onItems: (i: ImportItem[]) => void; onImport: () => void; onBack: () => void }) {
  const { items, onItems } = props;
  const store = useStore();
  const theme = useTheme();
  const tone = useTone();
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
    return item.categoryId ? categories.get(item.categoryId)?.name ?? 'Uncategorized' : 'Uncategorized';
  };

  const current = editing ? items.find((i) => i.id === editing) : undefined;

  return (
    <View style={{ flex: 1 }}>
      <FlatList
        data={shown}
        keyExtractor={(i) => i.id}
        contentContainerStyle={[styles.screen, { paddingBottom: 120 }]}
        initialNumToRender={20}
        ListHeaderComponent={
          <View style={{ gap: 10, marginBottom: 4 }}>
            <Text variant="bodyMedium" style={muted(theme)}>
              {`${counts.new} new${counts.duplicate ? ` · ${counts.duplicate} look already added` : ''}${counts.imported ? ` · ${counts.imported} imported before` : ''}. Tap a row to change its category.`}
            </Text>
            <View style={styles.chips}>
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
            </View>
          </View>
        }
        renderItem={({ item }) => {
          const cat = item.categoryId ? categories.get(item.categoryId) : undefined;
          const uncategorized = item.kind !== 'transfer' && !item.categoryId && item.status !== 'imported';
          return (
            <Pressable
              onPress={() => item.status !== 'imported' && setEditing(item.id)}
              style={[styles.item, { backgroundColor: theme.colors.surface, borderColor: theme.colors.outlineVariant, opacity: item.include ? 1 : 0.6 }]}
            >
              <Checkbox.Android
                status={item.include ? 'checked' : 'unchecked'}
                disabled={item.status === 'imported'}
                onPress={() => update(item.id, { include: !item.include })}
              />
              <View style={{ flex: 1, gap: 2 }}>
                <Text variant="bodyLarge" style={{ fontWeight: '600' }} numberOfLines={1}>
                  {item.merchant || item.row.description || 'Unnamed'}
                </Text>
                <View style={[styles.row, { gap: 6 }]}>
                  {cat ? <Icon name={cat.icon} size={14} color={cat.color} /> : null}
                  <Text variant="bodySmall" style={[uncategorized ? { color: tone.expense } : muted(theme), { flexShrink: 1 }]} numberOfLines={1}>
                    {`${formatDate(item.row.date, false)} · ${label(item)}`}
                  </Text>
                </View>
                {item.status === 'duplicate' && item.duplicateOf ? (
                  <Text variant="bodySmall" style={{ color: tone.transfer }} numberOfLines={1}>
                    {`Already added: ${item.duplicateOf.merchant ?? 'transaction'} on ${formatDate(item.duplicateOf.date, false)}`}
                  </Text>
                ) : null}
              </View>
              <Money
                value={item.row.amount}
                kind={item.kind === 'transfer' ? 'transfer' : item.row.direction === 'debit' ? 'expense' : 'income'}
                signed={item.kind !== 'transfer'}
                variant="bodyLarge"
                style={{ fontWeight: '600' }}
              />
            </Pressable>
          );
        }}
      />
      <View style={[styles.bottomBar, { backgroundColor: theme.colors.background, borderColor: theme.colors.outlineVariant }]}>
        <Button onPress={props.onBack}>Back</Button>
        <Button mode="contained" onPress={props.onImport} disabled={!counts.selected} contentStyle={styles.btn} style={{ flex: 1 }}>
          {counts.selected ? `Import ${counts.selected} transaction${counts.selected > 1 ? 's' : ''}` : 'Nothing selected'}
        </Button>
      </View>
      {current ? <EditItemDialog item={current} accountId={props.accountId} onDismiss={() => setEditing(null)} onSave={(patch, all) => update(current.id, patch, all)} /> : null}
    </View>
  );
}

function EditItemDialog(props: {
  item: ImportItem;
  accountId: string;
  onDismiss: () => void;
  onSave: (patch: Partial<ImportItem>, sameMerchant: boolean) => void;
}) {
  const { item } = props;
  const store = useStore();
  const theme = useTheme();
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
    <Portal>
      <Dialog visible onDismiss={props.onDismiss} style={styles.dialog}>
        <Dialog.Title numberOfLines={1}>{`${item.row.direction === 'debit' ? '−' : '+'}${formatINR(item.row.amount)} · ${formatDate(item.row.date, false)}`}</Dialog.Title>
        <Dialog.ScrollArea style={{ maxHeight: 480, paddingHorizontal: 16 }}>
          <ScrollView contentContainerStyle={{ gap: 10, paddingVertical: 12 }} keyboardShouldPersistTaps="handled">
            <Text variant="bodySmall" style={muted(theme)} selectable>
              {item.row.description}
            </Text>
            <TextInput mode="outlined" dense label="Merchant / payee" value={merchant} onChangeText={setMerchant} />
            <SegmentedButtons
              value={kind}
              onValueChange={(v) => setKind(v as TxKind)}
              buttons={[
                { value: natural, label: natural === 'expense' ? 'Expense' : 'Income' },
                { value: 'transfer', label: 'Transfer' },
              ]}
            />
            {kind === 'transfer' ? (
              <>
                <Text variant="labelLarge">{item.row.direction === 'debit' ? 'Money went to' : 'Money came from'}</Text>
                <View style={styles.chips}>
                  {others.map((a) => (
                    <Chip key={a.id} selected={counter === a.id} showSelectedCheck onPress={() => setCounter(a.id)}>
                      {a.name}
                    </Chip>
                  ))}
                </View>
                <HelperText type="info" style={styles.helper}>
                  Use transfers for card bill payments, ATM cash and moving money between your own accounts. They don’t count as spending.
                </HelperText>
              </>
            ) : (
              <>
                <Text variant="labelLarge">Category</Text>
                <View style={styles.chips}>
                  {categories.map((c) => (
                    <Chip key={c.id} icon={c.icon} selected={categoryId === c.id} onPress={() => setCategoryId(c.id)} compact>
                      {c.name}
                    </Chip>
                  ))}
                </View>
              </>
            )}
            {merchant.trim() === item.merchant ? (
              <Pressable style={styles.row} onPress={() => setAll(!all)}>
                <Checkbox.Android status={all ? 'checked' : 'unchecked'} onPress={() => setAll(!all)} />
                <Text variant="bodyMedium" style={{ flex: 1 }}>
                  Same for every new row from {item.merchant || 'this payee'}
                </Text>
              </Pressable>
            ) : null}
          </ScrollView>
        </Dialog.ScrollArea>
        <Dialog.Actions>
          <Button onPress={props.onDismiss}>Cancel</Button>
          <Button onPress={save} disabled={kind === 'transfer' && !counter}>
            Done
          </Button>
        </Dialog.Actions>
      </Dialog>
    </Portal>
  );
}

// -- 4. done ---------------------------------------------------------------------

function DoneStep({ outcome, accountId, onAgain }: { outcome: ImportOutcome; accountId: string; onAgain: () => void }) {
  const store = useStore();
  const theme = useTheme();
  const [adjusted, setAdjusted] = useState(false);
  const r = outcome.reconcile;
  const account = accountById(store, accountId);
  return (
    <ScrollView contentContainerStyle={styles.screen}>
      <Card style={{ gap: 8, alignItems: 'center' }}>
        <Icon name="check-circle" size={40} color={theme.colors.primary} />
        <Text variant="titleMedium" style={{ fontWeight: '700' }}>
          {`Imported ${outcome.imported} transaction${outcome.imported === 1 ? '' : 's'}`}
        </Text>
        <Text variant="bodySmall" style={[muted(theme), { textAlign: 'center' }]}>
          Into {account?.name ?? 'the account'}. They sync to your partner with the next sync file, and importing the same statement
          again won’t add them twice.
        </Text>
      </Card>
      {r ? (
        <Card style={{ gap: 8 }}>
          <View style={styles.row}>
            <Icon name="scale-balance" color={r.difference === 0 || adjusted ? theme.colors.primary : theme.colors.error} />
            <Text variant="titleSmall" style={{ fontWeight: '700', flex: 1 }}>
              {r.difference === 0 || adjusted ? 'Balance matches the bank' : 'Balance differs from the bank'}
            </Text>
          </View>
          <View style={styles.balanceRow}>
            <Text variant="bodyMedium" style={muted(theme)}>
              Statement on {formatDate(r.date)}
            </Text>
            <Money value={r.statement} variant="bodyMedium" />
          </View>
          <View style={styles.balanceRow}>
            <Text variant="bodyMedium" style={muted(theme)}>
              In the app
            </Text>
            <Money value={adjusted ? r.statement : r.app} variant="bodyMedium" />
          </View>
          {r.difference !== 0 && !adjusted ? (
            <>
              <Text variant="bodySmall" style={muted(theme)}>
                Usually the starting balance was a guess, or some transactions before this statement are missing.
              </Text>
              <Button
                mode="outlined"
                onPress={() => {
                  adjustOpeningBalance(store, accountId, r.difference);
                  setAdjusted(true);
                }}
              >
                {`Adjust starting balance by ${formatINR(r.difference, { showPlus: true })}`}
              </Button>
            </>
          ) : null}
        </Card>
      ) : null}
      <Button mode="contained" icon="format-list-bulleted" onPress={() => router.replace('/transactions')} contentStyle={styles.btn}>
        See transactions
      </Button>
      <Button icon="file-upload-outline" onPress={onAgain}>
        Import another statement
      </Button>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 16, gap: 10, paddingBottom: 48, maxWidth: 720, width: '100%', alignSelf: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  btn: { paddingVertical: 6 },
  label: { marginTop: 6 },
  helper: { paddingHorizontal: 0, marginTop: -6 },
  fieldRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 12, gap: 8 },
  previewRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 10, gap: 8 },
  dialog: { maxWidth: 560, alignSelf: 'center', width: '92%' },
  mono: { fontFamily: 'monospace', fontSize: 11, lineHeight: 15 },
  choice: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 24, paddingVertical: 10 },
  item: { flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, paddingVertical: 8, paddingRight: 14, paddingLeft: 4 },
  balanceRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  bottomBar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: 'row',
    gap: 8,
    padding: 12,
    paddingBottom: 20,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
});
