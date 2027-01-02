import type { PostgrestSingleResponse } from '@supabase/supabase-js';
import {
  downloadSensitiveEvidenceLogBytes,
  uploadSensitiveEvidenceLogFile,
} from '../../../../src/lib/sensitiveContentApi.js';
import { recordMemberFileOpening } from '../../../../src/lib/memberFileOpening.js';
import { sendEntryOnce } from '../../../../src/features/payProofLog/payProofLog.js';
import { mobileConfig } from '../lib/config';
import { assertStillOpening, captureShare } from '../lib/coveredShares';
import { attachmentHttpClient, attachmentWriteClient } from './attachmentSession';
import {
  cleanupAttachmentCandidate,
  cleanupLocalURI,
  createOpaqueAttachmentCacheFile,
  type AttachmentCandidate,
} from './attachments';
import { PrivateFileError, requestPrivateFileInspection } from './privateFileAccess';
import { getSupabaseClient, type MobileSessionWriter } from './supabase';

export type EvidenceLogEntryKind =
  | 'hours'
  | 'pay_offer'
  | 'pay_stub'
  | 'photo'
  | 'witness'
  | 'incident'
  | 'other';

export type EvidenceLogFile = {
  id: string;
  entryId: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
  confirmedAt: string | null;
};

export type EvidenceLogCaseSummary = {
  id: string;
  reference: string;
  title: string;
  status: string;
  caseType: string;
};

export type EvidenceLogPayOffer = {
  facility: string;
  shiftDate: string;
  shiftStart: string | null;
  shiftEnd: string | null;
  role: string;
  rateCents: number;
  currency: string;
  agency: string;
};

export type PayBand = { lowCents: number; highCents: number; middle: boolean };
export type PayRanges = { included: boolean; shift: PayBand | null; week: PayBand | null };

export async function mobilePayOfferRanges(
  writer: MobileSessionWriter, entryId: string, include: boolean | null,
): Promise<PayRanges> {
  const client = include === null ? getSupabaseClient() : await attachmentWriteClient(writer);
  if (!client) throw new Error('Session unavailable');
  const { data, error }: PostgrestSingleResponse<PayRanges> = await client.rpc(
    'member_pay_offer_ranges', { p_entry_id: entryId, p_include: include },
  );
  if (error || typeof data?.included !== 'boolean' || (include !== null && data.included !== include)) {
    throw new Error('Unconfirmed pay range');
  }
  return data;
}

export type EvidenceLogEntry = {
  id: string;
  organizationId: string;
  chapterId: string | null;
  userId: string;
  entryKind: EvidenceLogEntryKind;
  title: string;
  notes: string | null;
  occurredAt: string | null;
  timeZone: string;
  recordedAt: string;
  hoursWorked: number | null;
  workDate: string | null;
  payOffer: EvidenceLogPayOffer | null;
  witnessName: string | null;
  witnessContact: string | null;
  sharedWithSteward: boolean;
  sharedAt: string | null;
  attachedCaseId: string | null;
  attachedAt: string | null;
  attachedCase: EvidenceLogCaseSummary | null;
  /** Only on the answer to a new case for an entry that already has one: nothing was opened. */
  alreadyAttached?: boolean;
  memberName?: string | null;
  files: EvidenceLogFile[];
};

export type EvidenceLogPayload = {
  enabled: boolean;
  timeZone: string | null;
  chapterId: string | null;
  entries: EvidenceLogEntry[];
  cases: EvidenceLogCaseSummary[];
  hasMore: boolean;
  nextBefore: string | null;
  nextBeforeId: string | null;
  totalCount: number;
  countsByKind: Record<string, number>;
};

export type SharedEvidenceLogPayload = {
  enabled: boolean;
  entries: EvidenceLogEntry[];
  hasMore: boolean;
  nextBefore: string | null;
  nextBeforeId: string | null;
  totalCount: number;
};

export async function loadMobileEvidenceLog(options?: {
  kind?: EvidenceLogEntryKind | null;
  limit?: number;
  before?: string | null;
  beforeId?: string | null;
}): Promise<EvidenceLogPayload> {
  const client = getSupabaseClient();
  if (!client) {
    return {
      enabled: false, timeZone: null, chapterId: null, entries: [], cases: [],
      hasMore: false, nextBefore: null, nextBeforeId: null, totalCount: 0, countsByKind: {},
    };
  }
  const { data, error }: PostgrestSingleResponse<Partial<EvidenceLogPayload>> = await client.rpc(
    'list_my_evidence_log_entries',
    {
      p_kind: options?.kind ?? null,
      p_limit: options?.limit ?? 50,
      p_before: options?.before ?? null,
      p_before_id: options?.beforeId ?? null,
    },
  );
  if (error) throw new Error(error.message || 'Could not load your pay and proof log.');
  const entries = Array.isArray(data?.entries) ? data.entries : [];
  return {
    enabled: data?.enabled !== false,
    timeZone: typeof data?.timeZone === 'string' ? data.timeZone : null,
    chapterId: typeof data?.chapterId === 'string' ? data.chapterId : null,
    entries,
    cases: Array.isArray(data?.cases) ? data.cases : [],
    hasMore: data?.hasMore === true,
    nextBefore: typeof data?.nextBefore === 'string' ? data.nextBefore : null,
    nextBeforeId: typeof data?.nextBeforeId === 'string' ? data.nextBeforeId : null,
    totalCount: typeof data?.totalCount === 'number' ? data.totalCount : entries.length,
    countsByKind: data?.countsByKind && typeof data.countsByKind === 'object' ? data.countsByKind : {},
  };
}

export async function loadMobileSharedEvidenceLogForSteward(options?: {
  memberId?: string | null;
  limit?: number;
  before?: string | null;
  beforeId?: string | null;
}): Promise<SharedEvidenceLogPayload> {
  const client = getSupabaseClient();
  if (!client) {
    return { enabled: false, entries: [], hasMore: false, nextBefore: null, nextBeforeId: null, totalCount: 0 };
  }
  const { data, error }: PostgrestSingleResponse<SharedEvidenceLogPayload> = await client.rpc(
    'list_shared_evidence_log_entries_for_steward',
    {
      p_member_id: options?.memberId ?? null,
      p_limit: options?.limit ?? 50,
      p_before: options?.before ?? null,
      p_before_id: options?.beforeId ?? null,
    },
  );
  if (error) throw new Error(error.message || 'Could not load shared pay and proof entries.');
  const entries = Array.isArray(data?.entries) ? data.entries : [];
  return {
    enabled: data?.enabled !== false,
    entries,
    hasMore: data?.hasMore === true,
    nextBefore: typeof data?.nextBefore === 'string' ? data.nextBefore : null,
    nextBeforeId: typeof data?.nextBeforeId === 'string' ? data.nextBeforeId : null,
    totalCount: typeof data?.totalCount === 'number' ? data.totalCount : entries.length,
  };
}

export async function loadMobileCaseAttachedEvidenceLog(caseId: string): Promise<EvidenceLogEntry[]> {
  const client = getSupabaseClient();
  if (!client || !caseId) return [];
  const { data, error }: PostgrestSingleResponse<Pick<EvidenceLogPayload, 'entries'>> = await client.rpc(
    'list_case_attached_evidence_log_entries',
    {
      p_case_id: caseId,
    },
  );
  if (error) throw new Error(error.message || 'Could not load attached pay and proof entries.');
  return Array.isArray(data?.entries) ? data.entries : [];
}

export async function createMobileEvidenceLogEntry(
  writer: MobileSessionWriter,
  payload: Record<string, unknown>,
  requestKey: string,
): Promise<EvidenceLogEntry> {
  const client = await attachmentWriteClient(writer);
  const { data, error, withoutKey }: PostgrestSingleResponse<EvidenceLogEntry> & { withoutKey: boolean } =
    await sendEntryOnce((sent: Record<string, unknown>) => client.rpc('create_member_evidence_log_entry', sent), payload, requestKey);
  if (error || !data) throw Object.assign(new Error(error?.message || 'Could not save this entry.', { cause: error }), { withoutKey });
  return data;
}

export async function setMobileEvidenceLogShare(
  writer: MobileSessionWriter,
  entryId: string,
  shared: boolean,
): Promise<EvidenceLogEntry> {
  const client = await attachmentWriteClient(writer);
  const { data, error }: PostgrestSingleResponse<EvidenceLogEntry> = await client.rpc(
    'set_member_evidence_log_share',
    {
      p_entry_id: entryId,
      p_shared: shared,
    },
  );
  if (error || !data) throw new Error(error?.message || 'Could not update sharing.');
  return data;
}

export async function attachMobileEvidenceLogToCase(
  writer: MobileSessionWriter,
  input: { entryId: string; caseId?: string | null; newCaseTitle?: string | null; newCaseType?: string; includeNotes?: boolean },
): Promise<EvidenceLogEntry> {
  const client = await attachmentWriteClient(writer);
  const { data, error }: PostgrestSingleResponse<EvidenceLogEntry> = await client.rpc(
    'attach_member_evidence_log_to_case',
    {
      p_entry_id: input.entryId,
      p_case_id: input.caseId ?? null,
      p_new_case_title: input.newCaseTitle ?? null,
      p_new_case_type: input.newCaseType ?? 'Pay',
      p_include_notes: Boolean(input.includeNotes),
    },
  );
  if (error || !data) throw new Error(error?.message || 'Could not attach this entry to an issue.');
  return data;
}

export async function detachMobileEvidenceLogFromCase(
  writer: MobileSessionWriter,
  entryId: string,
): Promise<EvidenceLogEntry> {
  const client = await attachmentWriteClient(writer);
  const { data, error }: PostgrestSingleResponse<EvidenceLogEntry> = await client.rpc(
    'detach_member_evidence_log_from_case',
    {
      p_entry_id: entryId,
    },
  );
  if (error || !data) throw new Error(error?.message || 'Could not detach this entry.');
  return data;
}

export async function archiveMobileEvidenceLogEntry(
  writer: MobileSessionWriter,
  entryId: string,
): Promise<void> {
  const client = await attachmentWriteClient(writer);
  const { error } = await client.rpc('archive_member_evidence_log_entry', {
    p_entry_id: entryId,
  });
  if (error) throw new Error(error.message || 'Could not remove this entry.');
}

export async function uploadMobileEvidenceLogFile(
  writer: MobileSessionWriter,
  entryId: string,
  candidate: AttachmentCandidate,
): Promise<EvidenceLogFile> {
  const client = await attachmentWriteClient(writer);
  const begin: PostgrestSingleResponse<EvidenceLogFile> = await client.rpc('begin_member_evidence_log_file_upload', {
    p_entry_id: entryId,
    p_filename: candidate.filename,
    p_mime_type: candidate.mimeType,
    p_size_bytes: candidate.sizeBytes,
  });
  if (begin.error || !begin.data?.id) {
    await cleanupAttachmentCandidate(candidate).catch(() => {}); // swallow-ok: best-effort cleanup on registration refusal
    throw new Error(begin.error?.message || 'Could not register this file.');
  }
  const fileId = String(begin.data.id);
  try {
    const { File } = await import('expo-file-system');
    const localFile = new File(candidate.uri);
    if (!localFile.exists || localFile.size !== candidate.sizeBytes) {
      throw new Error('The selected file changed before upload. Choose it again.');
    }
    const bytes = await localFile.arrayBuffer();
    const upload = await uploadSensitiveEvidenceLogFile(
      attachmentHttpClient(writer),
      fileId,
      { size: bytes.byteLength, arrayBuffer: async () => bytes },
      mobileConfig.portalBaseUrl,
    );
    if (upload?.error) throw new Error('The file could not be uploaded. Try again.');
    await cleanupAttachmentCandidate(candidate);

    await requestPrivateFileInspection(client, 'evidence_log', fileId, { writer });

    const confirmed: PostgrestSingleResponse<EvidenceLogFile> =
      await client.rpc('confirm_member_evidence_log_file_upload', { p_file_id: fileId });
    if (confirmed.error || !confirmed.data) {
      throw new Error(confirmed.error?.message || 'Could not confirm this file.');
    }
    return confirmed.data;
  } catch (error) {
    await cleanupAttachmentCandidate(candidate).catch(() => {}); // swallow-ok: ensure local cache file is cleaned up
    if (error instanceof PrivateFileError && error.code === 'rejected') {
      try {
        await client.rpc('request_member_evidence_log_file_removal', { p_file_id: fileId });
      } catch {
        // swallow-ok: reconciler cleans unconfirmed rows
      }
    }
    throw error;
  }
}

export async function removeMobileEvidenceLogFile(
  writer: MobileSessionWriter,
  fileId: string,
): Promise<void> {
  const client = await attachmentWriteClient(writer);
  const { error } = await client.rpc('request_member_evidence_log_file_removal', { p_file_id: fileId });
  if (error) throw new Error(error.message || 'Could not remove this file.');
}

export async function readMobileEvidenceLogFile(
  writer: MobileSessionWriter,
  fileId: string,
  signal?: AbortSignal,
): Promise<ArrayBuffer> {
  const client = await attachmentWriteClient(writer);
  const download = () => downloadSensitiveEvidenceLogBytes(
    attachmentHttpClient(writer), fileId, mobileConfig.portalBaseUrl,
    (input, init) => {
      if (signal?.aborted) throw new Error('Attachment read cancelled');
      return fetch(input, { ...init, signal });
    },
  );
  try {
    return await download();
  } catch (error) {
    if (signal?.aborted || !(error as { staleVerdict?: boolean })?.staleVerdict) throw error;
    await requestPrivateFileInspection(client, 'evidence_log', fileId, { writer, signal });
    return download();
  }
}

/**
 * A file the member shared, opened by staff: its entry in the member's access
 * history comes first, and without it nothing is fetched (#15959). The owner's
 * own file, attached to their own case, needs none.
 */
export async function openSharedMobileEvidenceLogFile(
  writer: MobileSessionWriter,
  file: EvidenceLogFile,
  present = captureShare(),
  ownerID: string | null = null,
): Promise<void> {
  if (!ownerID || ownerID !== writer.userId) await recordMemberFileOpening(await attachmentWriteClient(writer), 'pay_proof_file', file.id);
  await openMobileEvidenceLogFile(writer, file, present);
}

export async function openMobileEvidenceLogFile(
  writer: MobileSessionWriter,
  file: EvidenceLogFile,
  present = captureShare(),
): Promise<void> {
  const bytes = await readMobileEvidenceLogFile(writer, file.id, present.signal);
  const cacheFile = await createOpaqueAttachmentCacheFile(file.filename, present.signal);
  try {
    assertStillOpening(present.signal);
    cacheFile.write(new Uint8Array(bytes));
    const Sharing = await import('expo-sharing');
    if (await Sharing.isAvailableAsync()) {
      await present(() => Sharing.shareAsync(cacheFile.uri, { mimeType: file.mimeType, dialogTitle: file.filename }),
        async deferred => {
          // A member can withdraw a file even if the Steward's role hasn't
          // changed. Repeat the authorized read after a cover, not the share.
          if (deferred) {
            const proof = await readMobileEvidenceLogFile(writer, file.id, present.signal);
            new Uint8Array(proof).fill(0);
          }
          return writer.isCurrent();
        }, cacheFile.uri);
    }
  } finally {
    await cleanupLocalURI(cacheFile.uri);
  }
}
