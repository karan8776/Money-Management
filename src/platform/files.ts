import * as DocumentPicker from 'expo-document-picker';
import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';

import { utf8Encode } from '@/lib/bytes';

/**
 * Saving and opening files. On phones, files are written to the app cache and
 * handed to the Android share sheet (WhatsApp, Nearby Share, Drive, Files...).
 * On the web preview they are downloaded by the browser.
 */

export async function shareFile(name: string, content: Uint8Array | string, mimeType: string, dialogTitle: string): Promise<void> {
  const bytes = typeof content === 'string' ? utf8Encode(content) : content;
  if (Platform.OS === 'web') {
    const blob = new Blob([bytes as BlobPart], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    return;
  }
  const dir = new Directory(Paths.cache, 'outbox');
  if (!dir.exists) dir.create({ intermediates: true });
  const file = new File(dir, name);
  if (file.exists) file.delete();
  file.create();
  file.write(bytes);
  if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing is not available on this device.');
  await Sharing.shareAsync(file.uri, { mimeType, dialogTitle });
}

/** Lets the user pick a file; returns its bytes and name, or null if cancelled. */
export async function pickFile(): Promise<{ name: string; bytes: Uint8Array } | null> {
  const res = await DocumentPicker.getDocumentAsync({ type: '*/*', copyToCacheDirectory: true, multiple: false });
  if (res.canceled || !res.assets?.length) return null;
  const asset = res.assets[0];
  if (Platform.OS === 'web') {
    const buf = asset.file ? await asset.file.arrayBuffer() : await (await fetch(asset.uri)).arrayBuffer();
    return { name: asset.name, bytes: new Uint8Array(buf) };
  }
  const bytes = await new File(asset.uri).bytes();
  return { name: asset.name, bytes };
}

/** Writes a file into the app's private documents folder (used for automatic backups). */
export function writePrivateFile(folder: string, name: string, bytes: Uint8Array): void {
  if (Platform.OS === 'web') return;
  const dir = new Directory(Paths.document, folder);
  if (!dir.exists) dir.create({ intermediates: true });
  const file = new File(dir, name);
  if (file.exists) file.delete();
  file.create();
  file.write(bytes);
  // Keep the 4 most recent.
  const files = dir
    .list()
    .filter((f): f is File => f instanceof File)
    .sort((a, b) => (a.name < b.name ? 1 : -1));
  for (const old of files.slice(4)) old.delete();
}

export function timestampForFile(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}
