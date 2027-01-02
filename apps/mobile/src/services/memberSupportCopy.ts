import { assertStillOpening, captureShare } from '../lib/coveredShares';
import { StaleResponseError, type RequestTicket } from '../lib/requestGeneration';
import type { MobileSessionWriter } from './supabase';

export type SupportCopyFolder = {
  createFile: (name: string, mimeType: string) => {
    write: (bytes: Uint8Array) => void;
    delete: () => void;
  };
};

async function verifySupportCopyReader(
  ticket: RequestTicket,
  writer: MobileSessionWriter,
  canContinue: () => boolean,
): Promise<void> {
  const assertAllowed = () => {
    if (!canContinue()) throw new StaleResponseError();
    ticket.assertCurrent();
  };
  assertAllowed();
  if (await writer.check() !== 'current') throw new Error('Reader changed');
  assertAllowed();
}

export async function pickSupportCopyFolder(
  ticket: RequestTicket,
  writer: MobileSessionWriter,
  canContinue: () => boolean,
): Promise<SupportCopyFolder | null> {
  await verifySupportCopyReader(ticket, writer, canContinue);
  const { Directory } = await import('expo-file-system');
  await verifySupportCopyReader(ticket, writer, canContinue);
  return Directory.pickDirectoryAsync().catch((error: unknown) => {
    if (error instanceof Error && 'code' in error && error.code === 'ERR_PICKER_CANCELLED') return null;
    throw error;
  });
}

export async function writeSupportPdfToFolder(
  load: () => Promise<unknown>,
  render: (model: unknown) => Uint8Array | Promise<Uint8Array>,
  title: string,
  folder: SupportCopyFolder,
  ticket: RequestTicket,
  writer: MobileSessionWriter,
  canContinue: () => boolean,
): Promise<void> {
  const checkReader = () => verifySupportCopyReader(ticket, writer, canContinue);
  await checkReader();
  const model = await load();
  await checkReader();
  const bytes = await render(model);
  await checkReader();
  const file = folder.createFile(`${title}.pdf`, 'application/pdf');
  try {
    await checkReader();
    file.write(bytes);
  } catch (error) {
    file.delete();
    throw error;
  }
}

export async function shareSupportPdf(
  load: () => Promise<unknown>,
  render: (model: unknown) => Uint8Array | Promise<Uint8Array>,
  title: string,
  ticket: RequestTicket,
  writer: MobileSessionWriter,
  canContinue: () => boolean,
): Promise<void> {
  const present = captureShare();
  const checkReader = () => verifySupportCopyReader(ticket, writer, canContinue);
  await checkReader();
  const model = await load();
  await checkReader();
  const bytes = await render(model);
  // iOS offers Save to Files in the system sheet. Its return value doesn't
  // say whether a destination was picked. The sign-out purge owns this cache.
  const [cache, sharing] = await Promise.all([import('./attachments'), import('expo-sharing')]);
  await checkReader();
  if (!(await sharing.isAvailableAsync())) throw new Error('Files unavailable');
  await checkReader();
  const file = await cache.createOpaqueAttachmentCacheFile('copy.pdf', present.signal);
  try {
    await checkReader();
    assertStillOpening(present.signal);
    file.write(bytes);
    await present(() => sharing.shareAsync(file.uri, { mimeType: 'application/pdf', UTI: 'com.adobe.pdf', dialogTitle: title }), async () => { await checkReader(); return true; }, file.uri);
  } finally {
    await cache.cleanupLocalURI(file.uri);
  }
}

// BUG-UNIONGROUND-ANDROID-SUPPORT-COPY-LOST-ACROSS-RESUME-20261219: Android's
// folder picker backgrounds the app, and every resume clears protected state
// (`AppProvider` sets `booting`), which unmounts the route and Member support
// with it. A folder held in screen state was lost with no file and no message.
// The pick lives here instead, keyed to the reader scope that started it, so
// the remounted screen finishes the write once that same reader is eligible
// again, or shows the failure. Only the folder handle is kept, never bytes.
export const SUPPORT_COPY_HANDOFF_MAX_AGE_MS = 2 * 60 * 1000;

export type SupportCopyHandoff =
  | { scope: string; stage: 'picking' }
  | { scope: string; stage: 'picked'; folder: SupportCopyFolder; settledAt: number }
  | { scope: string; stage: 'failed' };

let handoff: SupportCopyHandoff | null = null;
let handoffPick = 0;
const handoffListeners = new Set<() => void>();

function setHandoff(next: SupportCopyHandoff | null): void {
  handoff = next;
  for (const listener of handoffListeners) listener();
}

export function subscribeSupportCopyHandoff(listener: () => void): () => void {
  handoffListeners.add(listener);
  return () => { handoffListeners.delete(listener); };
}

export function supportCopyHandoff(): SupportCopyHandoff | null {
  return handoff;
}

/** Starts a pick for `scope`, replacing any earlier one; returns its token. */
export function beginSupportCopyPick(scope: string): number {
  handoffPick += 1;
  setHandoff({ scope, stage: 'picking' });
  return handoffPick;
}

/** The picker's answer, mounted or not. A cancelled pick (null) leaves nothing. */
export function settleSupportCopyPick(pick: number, folder: SupportCopyFolder | null, now = Date.now()): void {
  if (pick !== handoffPick || handoff?.stage !== 'picking') return;
  setHandoff(folder ? { scope: handoff.scope, stage: 'picked', folder, settledAt: now } : null);
}

export function failSupportCopyPick(pick: number): void {
  if (pick !== handoffPick || handoff?.stage !== 'picking') return;
  setHandoff({ scope: handoff.scope, stage: 'failed' });
}

/** A lock retires a pick in flight or a chosen folder; its reader sees the retry failure. */
export function failPendingSupportCopy(): void {
  if (!handoff || handoff.stage === 'failed') return;
  handoffPick += 1;
  setHandoff({ scope: handoff.scope, stage: 'failed' });
}

/** Drops whatever is pending, for this scope only when one is given. */
export function discardSupportCopyHandoff(scope?: string): void {
  if (!handoff || (scope !== undefined && handoff.scope !== scope)) return;
  handoffPick += 1;
  setHandoff(null);
}

/**
 * Hands a settled pick to the screen of the same reader scope and clears it.
 * A chosen folder older than the limit is dropped without a write.
 */
export function takeSupportCopyHandoff(scope: string, now = Date.now()): Exclude<SupportCopyHandoff, { stage: 'picking' }> | null {
  const current = handoff;
  if (!current || current.scope !== scope || current.stage === 'picking') return null;
  setHandoff(null);
  if (current.stage === 'picked' && now - current.settledAt > SUPPORT_COPY_HANDOFF_MAX_AGE_MS) return null;
  return current;
}
