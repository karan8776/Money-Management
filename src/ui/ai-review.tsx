import { router } from 'expo-router';
import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { Button, Dialog, Portal, ProgressBar, Snackbar, Text, useTheme } from 'react-native-paper';

import { preset } from '@/ai/providers';
import { activeAiConfig, getAiKey } from '@/ai/settings';
import { AI_BATCH, buildSmsPrompt, suggestWithAi, type AiPick, type AiProgress } from '@/import/ai-sms';
import { listAccounts, listCategories } from '@/repos/setup';
import { needsAi, type CaptureItem } from '@/repos/sms-capture';
import { Card, Icon, muted } from '@/ui/components';
import { useStore } from '@/ui/data';

/**
 * "Fix with AI" for a list of bank messages under review: shows exactly what will be sent, sends it in
 * batches with progress, and hands the suggestions back. Nothing is added; the person still checks and taps Add.
 */
export function AiFixCard(props: {
  items: CaptureItem[];
  /** Apply the suggestions; `asked` are the items sent, which `picks[].index` points into. */
  onPicks: (asked: CaptureItem[], picks: AiPick[]) => void;
  onUndo: () => void;
}) {
  const store = useStore();
  const theme = useTheme();
  const [preview, setPreview] = useState<{ asked: CaptureItem[]; text: string } | null>(null);
  const [progress, setProgress] = useState<AiProgress | null>(null);
  const [message, setMessage] = useState<{ text: string; undo: boolean } | null>(null);

  const config = activeAiConfig(store);
  const pending = props.items.filter(needsAi);
  const context = () => ({ accounts: listAccounts(store), categories: listCategories(store) });
  if (!pending.length && !progress) return message ? <Note message={message} onUndo={props.onUndo} onDismiss={() => setMessage(null)} /> : null;

  const open = () => {
    if (!config) return router.push('/settings/ai');
    setPreview({ asked: pending, text: buildSmsPrompt(pending.map(toInput), context()) });
  };

  const send = async () => {
    if (!preview || !config) return;
    const { asked } = preview;
    setPreview(null);
    setProgress({ done: 0, total: asked.length });
    try {
      const { picks, failed, error } = await suggestWithAi(config, await getAiKey(config.provider), asked.map(toInput), context(), setProgress);
      if (picks.length) props.onPicks(asked, picks);
      const skipped = picks.filter((p) => p.skip).length;
      const summary = picks.length
        ? `AI filled in ${picks.length} of ${asked.length}${skipped ? ` · unticked ${skipped} that aren’t real payments` : ''}. Check them, then add.`
        : 'The AI gave no suggestions.';
      const rest = failed ? ` ${failed} got no answer: ${error} Tap Fix with AI again for those.` : error ? ` ${error}` : '';
      setMessage({ text: summary + rest, undo: picks.length > 0 });
    } catch (e) {
      setMessage({ text: e instanceof Error ? e.message : String(e), undo: false });
    } finally {
      setProgress(null);
    }
  };

  const requests = preview ? Math.ceil(preview.asked.length / AI_BATCH) : 0;

  return (
    <>
      <Card style={{ gap: 8 }}>
        <View style={styles.row}>
          <Icon name="robot-outline" size={22} color={theme.colors.primary} />
          <Text variant="titleSmall" style={{ fontWeight: '700', flex: 1 }}>
            {progress ? 'AI is reading the messages…' : `Let AI fill in ${pending.length} message${pending.length === 1 ? '' : 's'}`}
          </Text>
        </View>
        {progress ? (
          <>
            <ProgressBar progress={progress.total ? progress.done / progress.total : 0} />
            <Text variant="bodySmall" style={muted(theme)}>
              {progress.waiting
                ? 'The free tier allows a few requests a minute. Waiting, then going on…'
                : `${progress.done} of ${progress.total} done. Keep this screen open.`}
            </Text>
          </>
        ) : (
          <>
            <Text variant="bodySmall" style={muted(theme)}>
              {config
                ? `${preset(config.provider).label} suggests the payee, account, category and transfers for the ones the app isn’t sure of. You see what is sent first; nothing is added until you check and tap Add.`
                : 'Set up the AI assistant (free Gemini or OpenRouter keys work) to have it suggest the payee, account, category and transfers for these.'}
            </Text>
            <Button mode="contained-tonal" icon={config ? 'auto-fix' : 'cog-outline'} onPress={open} style={{ alignSelf: 'flex-start' }}>
              {config ? 'Fix with AI' : 'Set up AI assistant'}
            </Button>
          </>
        )}
      </Card>

      {preview && config ? (
        <Portal>
          <Dialog visible onDismiss={() => setPreview(null)} style={styles.dialog}>
            <Dialog.Title>Send to AI?</Dialog.Title>
            <Dialog.Content style={{ gap: 6 }}>
              <Text variant="bodySmall" style={muted(theme)}>
                {`${preview.asked.length} message${preview.asked.length === 1 ? '' : 's'} go to ${preset(config.provider).label} (${config.model}) in ${requests} request${requests === 1 ? '' : 's'}, with your account and category names (private accounts’ names left out). Account, card, reference and phone numbers are masked and balances hidden. Only suggestions come back.`}
              </Text>
            </Dialog.Content>
            <Dialog.ScrollArea style={{ maxHeight: 360, paddingHorizontal: 16 }}>
              <ScrollView contentContainerStyle={{ paddingVertical: 8 }}>
                <Text variant="bodySmall" selectable style={{ fontFamily: 'monospace' }}>
                  {preview.text}
                </Text>
              </ScrollView>
            </Dialog.ScrollArea>
            <Dialog.Actions>
              <Button onPress={() => setPreview(null)}>Cancel</Button>
              <Button mode="contained" icon="send" onPress={send}>
                Send
              </Button>
            </Dialog.Actions>
          </Dialog>
        </Portal>
      ) : null}

      {message ? <Note message={message} onUndo={props.onUndo} onDismiss={() => setMessage(null)} /> : null}
    </>
  );
}

const toInput = (i: CaptureItem) => ({ message: i.message, date: i.date, merchant: i.merchant });

function Note(props: { message: { text: string; undo: boolean }; onUndo: () => void; onDismiss: () => void }) {
  return (
    <Portal>
      <Snackbar
        visible
        onDismiss={props.onDismiss}
        duration={8000}
        action={props.message.undo ? { label: 'Undo', onPress: props.onUndo } : undefined}
      >
        {props.message.text}
      </Snackbar>
    </Portal>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  dialog: { maxWidth: 560, alignSelf: 'center', width: '92%' },
});
