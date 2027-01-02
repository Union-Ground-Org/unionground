import { captureShare } from '../lib/coveredShares';
import { evidencePackCopy } from '../lib/evidencePackCopy';
import { READ_DEADLINE_MS } from '../lib/readDeadline';
import { buildEvidencePack, EvidencePackError } from '../../../../src/features/payProofLog/evidencePack.js';
import { sessionIDFromAccessToken } from '../lib/sessionLineage';
import { createCasePacketCacheFile, registerProtectedExportCleanup } from './attachments';
import { readMobileEvidenceLogFile, type EvidenceLogEntry } from './payProofLog';
import type { MobileSessionWriter } from './supabase';

// Bound the entire file, including the body and any quarantine recheck.
// Native reads can ignore abort: release the builder immediately so its
// finally wipes earlier files, and discard any bytes that arrive later.
async function readPackFile(signal: AbortSignal, read: (signal: AbortSignal) => Promise<ArrayBuffer>) {
  if (signal.aborted) throw new EvidencePackError('access');
  const transport = new AbortController();
  const cancel = () => transport.abort();
  signal.addEventListener('abort', cancel);
  const timer = setTimeout(cancel, READ_DEADLINE_MS);
  try {
    return await new Promise<ArrayBuffer>((resolve, reject) => {
      transport.signal.addEventListener('abort', () => {
        reject(new EvidencePackError(signal.aborted ? 'access' : 'timeout'));
      }, { once: true });
      void read(transport.signal).then(bytes => {
        if (transport.signal.aborted) new Uint8Array(bytes).fill(0);
        else resolve(bytes);
      }, reject);
    });
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', cancel);
  }
}

export async function shareEvidencePack(
  entries: EvidenceLogEntry[], writer: MobileSessionWriter, lang: 'en' | 'es', signal: AbortSignal,
) {
  const present = captureShare();
  const sharing = await import('expo-sharing');
  if (!await sharing.isAvailableAsync()) throw new EvidencePackError('share');
  const login = sessionIDFromAccessToken((await writer.session()).access_token);
  let closed = false;
  const current = () => !signal.aborted && !closed;
  const verify = async () => {
    const session = await writer.session();
    if (!current() || !login || sessionIDFromAccessToken(session.access_token) !== login
      || session.user.id !== entries[0]?.userId) throw new EvidencePackError('access');
  };
  await verify();
  const bytes = await buildEvidencePack(entries, lang, {
    current,
    read: (id: string) => readPackFile(signal, async transport => {
      await verify();
      return readMobileEvidenceLogFile(writer, id, transport);
    }),
    authorize: async (args: { p_entry_ids: string[]; p_file_ids: string[] }) => {
      await verify();
      return (await writer.client()).rpc('export_my_evidence_pack', args);
    },
  });
  let cache: Awaited<ReturnType<typeof createCasePacketCacheFile>> | undefined;
  let cleaning: Promise<void> | undefined;
  const purge = async () => {
    closed = true;
    if (cache) await (cleaning ??= cache.cleanup());
  };
  const cancel = () => { void purge().catch(() => undefined); }; // swallow-ok: awaited again in finally
  signal.addEventListener('abort', cancel);
  const unregister = registerProtectedExportCleanup(purge);
  try {
    await verify();
    cache = await createCasePacketCacheFile(current, lang === 'es' ? 'pruebas.zip' : 'evidence.zip');
    if (!current()) throw new EvidencePackError('access');
    cache.file.write(bytes);
    const uri = cache.file.uri;
    try {
      await present(() => sharing.shareAsync(uri, {
        mimeType: 'application/zip', UTI: 'public.zip-archive', dialogTitle: evidencePackCopy(lang).title,
      }), async () => { await verify(); return current(); });
    } catch (error) {
      if (error instanceof EvidencePackError) throw error;
      throw new EvidencePackError('share');
    }
  } finally {
    bytes.fill(0);
    signal.removeEventListener('abort', cancel);
    unregister();
    try { await purge(); } catch { throw new EvidencePackError('cleanup'); }
  }
}
