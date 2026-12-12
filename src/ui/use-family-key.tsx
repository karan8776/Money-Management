import { useRef, useState } from 'react';
import { Button, Dialog, HelperText, Portal, Text, TextInput } from 'react-native-paper';

import { getFamilyKey, rememberFamilyKey } from '@/platform/family-key';
import { familyId } from '@/repos/setup';

import { useStore } from './data';

/**
 * Returns `withKey(fn)`: runs fn with the cached family key, or first asks for
 * the family passphrase (e.g. on a phone restored without its secure storage).
 */
export function useFamilyKey() {
  const store = useStore();
  const [open, setOpen] = useState(false);
  const [pass, setPass] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pending = useRef<((key: Uint8Array) => void) | null>(null);

  async function withKey(fn: (key: Uint8Array) => Promise<void> | void) {
    const fam = familyId(store);
    if (!fam) throw new Error('Set up the family first.');
    const key = await getFamilyKey(fam);
    if (key) return fn(key);
    pending.current = (k) => void fn(k);
    setOpen(true);
  }

  async function submit() {
    const fam = familyId(store);
    if (!fam) return;
    setBusy(true);
    try {
      const key = await rememberFamilyKey(fam, pass);
      setOpen(false);
      setPass('');
      setError(null);
      pending.current?.(key);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const dialog = (
    <Portal>
      <Dialog visible={open} onDismiss={() => setOpen(false)} style={{ maxWidth: 480, alignSelf: 'center', width: '92%' }}>
        <Dialog.Title>Family passphrase</Dialog.Title>
        <Dialog.Content style={{ gap: 8 }}>
          <Text variant="bodyMedium">Enter the passphrase you chose when creating the family. It is needed once on this phone.</Text>
          <TextInput mode="outlined" label="Passphrase" secureTextEntry value={pass} onChangeText={setPass} autoCapitalize="none" />
          {error ? <HelperText type="error">{error}</HelperText> : null}
        </Dialog.Content>
        <Dialog.Actions>
          <Button onPress={() => setOpen(false)}>Cancel</Button>
          <Button mode="contained" loading={busy} disabled={!pass || busy} onPress={submit}>
            Continue
          </Button>
        </Dialog.Actions>
      </Dialog>
    </Portal>
  );

  return { withKey, dialog };
}
