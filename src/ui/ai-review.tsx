import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Portal } from 'react-native-paper';

import { preset } from '@/ai/providers';
import { activeAiConfig, getAiKey } from '@/ai/settings';
import { AI_BATCH, buildSmsPrompt, suggestWithAi, type AiPick, type AiProgress } from '@/import/ai-sms';
import { listAccounts, listCategories } from '@/repos/setup';
import { needsAi, type CaptureItem } from '@/repos/sms-capture';
import { runsInBackground, startBackgroundJob, type BackgroundJob } from '@/platform/background-work';
import { Icon, ProgressBar } from '@/ui/components';
import { useStore } from '@/ui/data';
import { Button, Callout, IconTile, Sheet } from '@/ui/kit';
import { useTokens } from '@/ui/theme';
import { Toast } from '@/ui/toast';
import { radius, space, type } from '@/ui/tokens';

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
  const p = useTokens();
  const [preview, setPreview] = useState<{ asked: CaptureItem[]; text: string } | null>(null);
  const [progress, setProgress] = useState<AiProgress | null>(null);
  const [message, setMessage] = useState<{ text: string; undo: boolean } | null>(null);
  const [stopping, setStopping] = useState(false);
  // The run in progress: stopped by the Stop button, or when the review screen closes (its list goes with it).
  const run = useRef<{ controller: AbortController; job: BackgroundJob | null } | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      run.current?.controller.abort();
      run.current?.job?.end();
    };
  }, []);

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
    setStopping(false);
    setProgress({ done: 0, total: asked.length });
    const current: { controller: AbortController; job: BackgroundJob | null } = { controller: new AbortController(), job: null };
    run.current = current;
    const { signal } = current.controller;
    try {
      // Keeps going with the screen off or in another app (Android), with progress in a notification.
      current.job = await startBackgroundJob('Filling in bank messages with AI', `0 of ${asked.length} done`);
      if (signal.aborted) return;
      const onProgress = (p: AiProgress) => {
        if (!mounted.current) return;
        setProgress(p);
        current.job?.update(p.waiting ? 'Free tier limit reached. Waiting, then going on…' : `${p.done} of ${p.total} done`, p.done, p.total);
      };
      const { picks, failed, error, stopped } = await suggestWithAi(
        config,
        await getAiKey(config.provider),
        asked.map(toInput),
        context(),
        onProgress,
        {
          signal,
        },
      );
      if (!mounted.current) return;
      if (picks.length) props.onPicks(asked, picks);
      const skipped = picks.filter((p) => p.skip).length;
      const summary = picks.length
        ? `AI filled in ${picks.length} of ${asked.length}${skipped ? ` · unticked ${skipped} that aren’t real payments` : ''}. Check them, then add.`
        : stopped
          ? 'Stopped before the AI answered.'
          : 'The AI gave no suggestions.';
      const rest =
        stopped && picks.length
          ? ' Stopped early; tap Fix with AI for the rest.'
          : failed
            ? ` ${failed} got no answer: ${error} Tap Fix with AI again for those.`
            : error
              ? ` ${error}`
              : '';
      setMessage({ text: summary + rest, undo: picks.length > 0 });
      current.job?.end(stopped ? undefined : { title: 'AI finished the bank messages', text: summary + rest });
    } catch (e) {
      const text = e instanceof Error ? e.message : String(e);
      if (mounted.current) setMessage({ text, undo: false });
      current.job?.end({ title: 'AI couldn’t fill in the bank messages', text });
    } finally {
      current.job?.end();
      if (run.current === current) run.current = null;
      if (mounted.current) {
        setProgress(null);
        setStopping(false);
      }
    }
  };

  const stop = () => {
    setStopping(true);
    run.current?.controller.abort();
  };

  const requests = preview ? Math.ceil(preview.asked.length / AI_BATCH) : 0;

  return (
    <>
      {progress ? (
        <View style={[styles.card, { backgroundColor: p.surface, borderColor: p.hairline }]}>
          <View style={styles.row}>
            <IconTile icon="robot-outline" size={36} />
            <Text style={[type.titleSm, { color: p.ink, flex: 1 }]}>AI is reading the messages…</Text>
            <Text style={[type.label, { color: p.inkMuted }]}>{`${progress.done} / ${progress.total}`}</Text>
          </View>
          <ProgressBar value={progress.total ? (progress.done / progress.total) * 100 : 0} color={p.mode === 'dark' ? p.lime : p.ink} />
          <Text style={[type.bodySm, { color: p.inkMuted }]}>
            {stopping
              ? 'Stopping after the current answer…'
              : progress.waiting
                ? 'The free tier allows a few requests a minute. Waiting, then going on…'
                : runsInBackground
                  ? 'It keeps going if you lock the phone or switch apps.'
                  : 'Keep this screen open.'}
          </Text>
          <Button mode="tonal" compact icon="stop" onPress={stop} disabled={stopping}>
            Stop
          </Button>
        </View>
      ) : (
        <Callout
          tone="brand"
          icon="robot-outline"
          title={`Let AI fill in ${pending.length} message${pending.length === 1 ? '' : 's'}`}
          body={
            config
              ? `${preset(config.provider).label} suggests the payee, account, category and transfers for the ones the app isn’t sure of. You see what is sent first; nothing is added until you check and tap Add.`
              : 'Set up the AI assistant (free Gemini or OpenRouter keys work) to have it suggest the payee, account, category and transfers for these.'
          }
          actions={
            <Button mode={config ? 'contained' : 'tonal'} compact icon={config ? 'auto-fix' : 'cog-outline'} onPress={open}>
              {config ? 'Fix with AI' : 'Set up AI assistant'}
            </Button>
          }
        />
      )}

      {config ? (
        <Sheet
          visible={!!preview}
          onDismiss={() => setPreview(null)}
          title="Send to AI?"
          subtitle={`${preset(config.provider).label} · ${config.model}`}
          footer={
            <>
              <Button onPress={() => setPreview(null)}>Cancel</Button>
              <Button mode="contained" icon="send" onPress={send}>
                Send
              </Button>
            </>
          }
        >
          {preview ? (
            <>
              <Text style={[type.body, { color: p.ink }]}>
                {`${preview.asked.length} message${preview.asked.length === 1 ? '' : 's'} in ${requests} request${requests === 1 ? '' : 's'}, with your account and category names (private accounts’ names left out).`}
              </Text>
              <View style={styles.promise}>
                <Icon name="eye-off-outline" size={18} color={p.mode === 'dark' ? p.lime : p.link} />
                <Text style={[type.bodySm, { color: p.inkMuted, flex: 1 }]}>
                  Account, card, reference and phone numbers are masked and balances hidden. Only suggestions come back.
                </Text>
              </View>
              <Text style={[type.overline, { color: p.inkMuted }]}>EXACTLY WHAT IS SENT</Text>
              <View style={[styles.sample, { backgroundColor: p.mode === 'dark' ? p.surface : p.sunken }]}>
                <Text style={[type.bodySm, { color: p.ink, fontFamily: 'monospace', fontSize: 12 }]} selectable>
                  {preview.text}
                </Text>
              </View>
            </>
          ) : null}
        </Sheet>
      ) : null}

      {message ? <Note message={message} onUndo={props.onUndo} onDismiss={() => setMessage(null)} /> : null}
    </>
  );
}

const toInput = (i: CaptureItem) => ({ message: i.message, date: i.date, merchant: i.merchant });

function Note(props: { message: { text: string; undo: boolean }; onUndo: () => void; onDismiss: () => void }) {
  return (
    <Portal>
      <Toast
        visible
        message={props.message.text}
        icon="robot-outline"
        onDismiss={props.onDismiss}
        duration={8000}
        lines={4}
        aboveTabBar={false}
        action={props.message.undo ? { label: 'Undo', onPress: props.onUndo } : undefined}
      />
    </Portal>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  card: { borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, padding: space.lg, gap: space.md },
  promise: { flexDirection: 'row', gap: space.sm, alignItems: 'flex-start' },
  sample: { borderRadius: radius.md, padding: space.md },
});
