import { captureShare } from '../lib/coveredShares';
import type { NativeLanguage } from '../lib/nativeUiCopy';
import { withReadDeadline } from '../lib/readDeadline';
import { exportRpc } from './exportRpc';
import { businessRpc } from './businessWriters';
import type { MobileSessionWriter } from './supabase';

// Record #16162: the website's Export as CSV on the phones. The server builds
// and logs the file (export_member_directory_csv); the phone hands it to the
// system's share menu and keeps no copy.

/** The one-file limit of export_member_directory_csv, said before the press. */
export const DIRECTORY_EXPORT_LIMIT = 5000;

export type DirectoryExportResult =
  | { state: 'shared'; count: number }
  | { state: 'approval'; hint: 'admin-approval-required' | 'second-admin-required' | 'no-approver' }
  | { state: 'website' | 'changed' | 'stopped' | 'noChapter' | 'tooLarge' | 'hourly' | 'verification' | 'failed' };

function refusal(error: unknown): DirectoryExportResult {
  const { code, hint, message } = (error ?? {}) as { code?: unknown; hint?: unknown; message?: unknown };
  const said = typeof message === 'string' ? message : '';
  if (hint === 'admin-approval-required' || hint === 'second-admin-required' || hint === 'no-approver') return { state: 'approval', hint };
  if (code === '54000') return { state: hint === 'export-hourly-limit' || (!hint && said.includes('per hour')) ? 'hourly' : 'tooLarge' };
  if (code === 'PT409') return { state: 'changed' };
  return { state: code === '42501' && /mfa/i.test(said) ? 'verification' : 'failed' };
}

/** `shownChapterId` is the one chapter a chapter Admin's page shows; null for the whole organization. */
export async function shareMemberDirectory(
  writer: MobileSessionWriter, organizationId: string, shownChapterId: string | null, language: NativeLanguage, dialogTitle: string, current: () => boolean,
): Promise<DirectoryExportResult> {
  const present = captureShare();
  const [sharing, cache] = await Promise.all([import('expo-sharing'), import('./attachments')]);
  if (present.signal.aborted) return { state: 'stopped' };
  const canShare = await sharing.isAvailableAsync();
  if (present.signal.aborted) return { state: 'stopped' };
  if (!canShare) return { state: 'website' };
  // The place for the file comes first, so an export that is logged can be saved.
  let file: Awaited<ReturnType<typeof cache.createAdminExportCacheFile>>;
  try { file = await cache.createAdminExportCacheFile('csv', present.signal); }
  catch (error) { if (present.signal.aborted) return { state: 'stopped' }; throw error; }
  let menuOpened = false;
  try {
    let data: { csv?: unknown; rowCount?: unknown } | null;
    try {
      const page = await withReadDeadline(exportRpc(writer, 'get_admin_member_directory', { p_limit: 1 }, present.signal, current)) as
        { context?: { organizationId?: string; chapterId?: string } } | null;
      if (present.signal.aborted) return { state: 'stopped' };
      const context = page?.context;
      // A chapter switched on another device since the page was read exports nothing under the old one.
      if (context?.organizationId !== organizationId || (shownChapterId && context.chapterId !== shownChapterId)) return { state: 'changed' };
      if (!context.chapterId) return { state: 'noChapter' };
      if (!current()) return { state: 'changed' };
      data = await exportRpc(writer, 'export_member_directory_csv', {
        p_expected_org: context.organizationId, p_expected_chapter: context.chapterId, p_locale: language,
      }, present.signal, current) as typeof data;
    } catch (error) {
      if (present.signal.aborted) return { state: 'stopped' };
      return current() ? refusal(error) : { state: 'changed' };
    }
    if (present.signal.aborted) return { state: 'stopped' };
    if (typeof data?.csv !== 'string' || !Number.isSafeInteger(data.rowCount)) return { state: 'failed' };
    const stillCurrent = current() && await writer.isCurrent() && current();
    if (present.signal.aborted) return { state: 'stopped' };
    if (!stillCurrent) return { state: 'changed' };
    // The mark lets a spreadsheet program read accented names.
    file.write(`\uFEFF${data.csv}`);
    await present(() => {
      menuOpened = true;
      return sharing.shareAsync(file.uri, { mimeType: 'text/csv', UTI: 'public.comma-separated-values-text', dialogTitle });
    }, async () => await writer.isCurrent() && current(), file.uri);
    return { state: 'shared', count: Number(data.rowCount) };
  } catch (error) {
    if (present.signal.aborted && !menuOpened) return { state: 'stopped' };
    throw error;
  } finally {
    await cache.cleanupLocalURI(file.uri).catch((error: unknown) => {
      // A copy that could not be deleted is reported and queued there already.
      if (!(error instanceof cache.AttachmentError) || error.code !== 'cleanup') throw error;
    });
  }
}

/** Asks another Admin for the whole directory; the approved file waits in the approval list. */
export async function requestDirectoryExport(writer: MobileSessionWriter, language: NativeLanguage, key: string): Promise<'asked' | 'notNeeded'> {
  const data = await businessRpc(writer, 'request_admin_approval', {
    p_kind: 'full_export', p_target_user: null, p_chapter_id: null,
    p_details: { exportKind: 'member_directory_csv', locale: language }, p_request_key: key,
  }) as { required?: boolean; request?: { id?: string } } | null;
  if (data?.required === false) return 'notNeeded';
  if (!data?.required || !data.request?.id) throw new Error('Unexpected approval request');
  return 'asked';
}
