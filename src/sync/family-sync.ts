import { eq } from 'drizzle-orm';

import { syncPeers } from '@/db/schema';
import type { Change, Knowledge, Store } from '@/db/store';
import { DEVICE, familyId as getFamilyId } from '@/repos/setup';

import { familyKdf, openJson, readEnvelopeHeader, sealJson, type EnvelopeHeader } from './envelope';

/**
 * Family sync and backup on top of the Store and the encrypted envelope.
 * These functions only deal with bytes; reading/sharing files is done by the UI layer.
 */

export interface SyncPayload {
  format: 'fmm-sync-1';
  fromNode: string;
  fromName: string;
  /** What the sender holds, so the receiver can reply with only what is new. */
  knowledge: Knowledge;
  changes: Change[];
}

export interface BackupPayload {
  format: 'fmm-backup-1';
  fromNode: string;
  changes: Change[];
}

export class WrongFamilyError extends Error {
  constructor() {
    super('This file belongs to a different family.');
    this.name = 'WrongFamilyError';
  }
}

/** What the partner phone(s) already have: per device, the lowest watermark across peers. */
export function peersKnowledge(store: Store): Knowledge {
  const peers = store.read.select().from(syncPeers).all();
  if (peers.length === 0) return {};
  const maps = peers.map((p) => JSON.parse(p.seen) as Knowledge);
  const nodes = new Set(maps.flatMap((m) => Object.keys(m)));
  const out: Knowledge = {};
  for (const n of nodes) {
    const values = maps.map((m) => m[n]);
    if (values.some((v) => !v)) continue; // some peer has nothing from n: send all of it
    out[n] = values.reduce((a, b) => (a < b ? a : b));
  }
  return out;
}

export interface FileMeta {
  deviceName: string;
  key: Uint8Array;
}

/** An encrypted file with the changes the partner has not seen yet. */
export async function buildSyncFile(store: Store, meta: FileMeta): Promise<{ bytes: Uint8Array; changeCount: number }> {
  const fam = getFamilyId(store);
  if (!fam) throw new Error('Set up the family first.');
  const changes = store.changesSince(peersKnowledge(store), { excludePrivate: true });
  const payload: SyncPayload = {
    format: 'fmm-sync-1',
    fromNode: store.node,
    fromName: meta.deviceName,
    knowledge: store.knowledge(),
    changes,
  };
  const bytes = await sealJson(payload, { kind: 'sync', familyId: fam, from: meta.deviceName }, meta.key, familyKdf(fam));
  const now = new Date().toISOString();
  for (const p of store.read.select().from(syncPeers).all()) {
    store.read.update(syncPeers).set({ lastSentAt: now }).where(eq(syncPeers.node, p.node)).run();
  }
  return { bytes, changeCount: changes.length };
}

/** A full encrypted backup, including private accounts. */
export async function buildBackup(store: Store, meta: FileMeta): Promise<Uint8Array> {
  const fam = getFamilyId(store);
  if (!fam) throw new Error('Set up the family first.');
  const payload: BackupPayload = { format: 'fmm-backup-1', fromNode: store.node, changes: store.changesSince({}, { excludePrivate: false }) };
  return sealJson(payload, { kind: 'backup', familyId: fam, from: meta.deviceName }, meta.key, familyKdf(fam));
}

export interface ImportResult {
  kind: EnvelopeHeader['kind'];
  from: string;
  applied: number;
  rows: number;
  familyId: string;
}

/**
 * Imports a sync file or a backup. Works on an empty phone too (joining the family
 * or restoring), in which case the family id is adopted from the file.
 */
export function importFile(store: Store, bytes: Uint8Array, key: Uint8Array): ImportResult {
  const header = readEnvelopeHeader(bytes);
  const ours = getFamilyId(store);
  if (ours && ours !== header.familyId) throw new WrongFamilyError();
  const { value } = openJson<SyncPayload | BackupPayload>(bytes, key);
  if (value.format !== 'fmm-sync-1' && value.format !== 'fmm-backup-1') throw new Error('Unsupported file format.');
  if (!Array.isArray(value.changes)) throw new Error('The file is damaged.');

  let res = { applied: 0, rows: 0 };
  store.batch(() => {
    res = store.applyChanges(value.changes);
    if (value.format === 'fmm-sync-1' && value.fromNode !== store.node) {
      const now = new Date().toISOString();
      const seen = JSON.stringify(value.knowledge ?? {});
      store.read
        .insert(syncPeers)
        .values({ node: value.fromNode, name: value.fromName || 'Partner', seen, lastReceivedAt: now })
        .onConflictDoUpdate({ target: syncPeers.node, set: { name: value.fromName || 'Partner', seen, lastReceivedAt: now } })
        .run();
    }
  });
  return { kind: header.kind, from: header.from, applied: res.applied, rows: res.rows, familyId: header.familyId };
}

export function listPeers(store: Store) {
  return store.read.select().from(syncPeers).all();
}

export function deviceName(store: Store): string {
  return store.getDevice(DEVICE.deviceName) ?? 'My phone';
}
