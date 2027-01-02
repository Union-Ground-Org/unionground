import { captureShare } from '../lib/coveredShares';
import { organizationExportFile } from '../../../../src/lib/organizationExportFile.js';
import type { NativeLanguage } from '../lib/nativeUiCopy';
import { exportRpc } from './exportRpc';
import type { Approval } from './adminApprovals';
import type { MobileSessionWriter } from './supabase';

// The same protected cache and system save/share path as My reports. Prepare
// the destination BEFORE consuming the snapshot. Never retry this RPC.
// A stop before dispatch uses no copy. After dispatch, only a server
// receipt can confirm consumption; a lost reply must stay unconfirmed.
export async function downloadAdminApproval(
  writer: MobileSessionWriter, row: Approval, lang: NativeLanguage, timeZone: string,
  dialogTitle: string, ownsLogin: () => boolean,
) {
  const present = captureShare();
  const available = () => Date.parse(row.downloadExpiresAt ?? '') > Date.now();
  const stopped = (): 'stopped' | 'unavailable' => available() ? 'stopped' : 'unavailable';
  const directory = row.exportKind === 'member_directory_csv';
  if (!ownsLogin() || row.requestedBy !== writer.userId || row.status !== 'used'
    || !(directory || row.exportKind === 'filtered')) throw new Error('Unavailable download');
  const [sharing, cache] = await Promise.all([import('expo-sharing'), import('./attachments')]);
  if (present.signal.aborted) return stopped();
  const canShare = await sharing.isAvailableAsync();
  if (present.signal.aborted) return stopped();
  if (!canShare) return 'website';
  const ext = directory ? 'csv' : row.format;
  if (ext !== 'csv' && ext !== 'json' && ext !== 'xlsx') return 'website';
  let file: Awaited<ReturnType<typeof cache.createAdminExportCacheFile>>;
  try { file = await cache.createAdminExportCacheFile(ext, present.signal); }
  catch (error) { if (present.signal.aborted) return stopped(); throw error; }
  let sent = false;
  let consumed = false;
  try {
    if (!ownsLogin() || !available()) throw new Error('Unavailable download');
    const data = await exportRpc(writer, 'download_admin_approval_export', { p_request_id: row.id },
      present.signal, () => ownsLogin() && available(), () => { sent = true; }) as {
      csv?: string; format?: string; rows?: unknown[];
    };
    consumed = true;
    if (present.signal.aborted || !ownsLogin() || !await writer.isCurrent() || !ownsLogin() || present.signal.aborted) throw new Error('Reader changed');
    if (directory ? typeof data.csv !== 'string' : data.format !== ext || !Array.isArray(data.rows)) {
      throw new Error('Incomplete download');
    }
    const { body, type }: { body: string | Uint8Array; type: string } = directory
      ? { body: '\uFEFF' + data.csv, type: 'text/csv' }
      : organizationExportFile(data, { lang, timeZone });
    file.write(body);
    const UTI = ext === 'xlsx' ? 'org.openxmlformats.spreadsheetml.sheet'
      : ext === 'json' ? 'public.json' : 'public.comma-separated-values-text';
    await present(() => sharing.shareAsync(file.uri, { mimeType: type, UTI, dialogTitle }), async () => await writer.isCurrent() && ownsLogin(), file.uri);
    // The system sheet resolves even on dismissal. It cannot confirm a save.
    return 'copyUsed';
  } catch (error) {
    if (consumed) return 'copyUsed';
    if (!sent && present.signal.aborted) return stopped();
    throw error;
  } finally {
    try {
      await cache.cleanupLocalURI(file.uri);
    } catch (error) {
      // Cleanup already reported and queued the failed deletion. It cannot change the dispatch receipt.
      if (!(error instanceof cache.AttachmentError) || error.code !== 'cleanup') throw error;
    }
  }
}
