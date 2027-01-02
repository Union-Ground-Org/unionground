import { buildPortableCasePacket, CASE_PACKET_LIMIT_MIB, CasePacketSizeError } from '../../../../src/lib/casePacketArchive.js';
import { mobileConfig } from '../lib/config';
import { captureShare } from '../lib/coveredShares';
import { nativeUiText, type NativeLanguage, type NativeUiKey } from '../lib/nativeUiCopy';
import { withReadDeadline } from '../lib/readDeadline';
import { subscribeResumeDrafts } from '../lib/resumeDraftHolder';
import type { MemberCaseDetail } from '../models/member';
import {
  createCasePacketCacheFile, listAuthorizedAttachments, readAuthorizedCaseAttachmentBytes,
  registerProtectedExportCleanup, type AuthorizedAttachment,
} from './attachments';
import { guardChapterSwitch, proveMemberCaseExportScope, type CaseActionPort } from './memberCaseActions';
import { isLiveSampleBackend } from './sampleSession';
import { createCapturedSessionRpcClient, loadMemberCaseExportTimeline, type MobileSessionWriter } from './supabase';

export { CASE_PACKET_LIMIT_MIB };

// The archive takes a small label adapter; Metro must not pull the web
// casework or intake catalogues into all phone routes for these fields.
const labels: Partial<Record<string, NativeUiKey>> = {
  'cases.status': 'Status',
  'cases.statusActive': 'Active',
  'cases.statusResolved': 'Resolved',
  'cases.caseType': 'Issue type',
  'cases.step': 'Current step',
  'cases.deadlineField': 'Deadline',
  'cases.stewardLabel': 'Committee',
  'cases.coordinatorLabel': 'Campaign lead',
};
const intakeLabels: Partial<Record<string, NativeUiKey>> = {
  title: 'Title',
  filingStatus: 'Informal or filed',
  filingFiled: 'Filed with the employer',
  filingInformal: 'Informal: not filed with the employer',
  incidentDate: 'Date it happened',
  description: 'What happened',
  remedy: 'Remedy sought',
  detailsTitle: 'Issue details',
};

export type CasePacketProblem = 'practice' | 'unavailable' | 'verify' | 'changed' | 'timeline' | 'attachments' | 'size' | 'prepare' | 'share' | 'cleanup';
type Result = 'closed' | 'cancelled' | CasePacketProblem;
type ExportRequest = {
  scope: CaseActionPort['scope'];
  detail: MemberCaseDetail;
  writer: MobileSessionWriter;
  current: () => boolean;
  signal: AbortSignal;
  language: NativeLanguage;
  timeZone: string | null;
  /** The member this copy belongs to, printed on its cover. */
  madeBy?: string;
  typeLabel: (type: string) => string;
  dialogTitle: string;
  onShareOpened?: () => void;
};

class Refused extends Error {
  constructor(readonly reason: Result) { super(reason); }
}

// Record 15140: the packet's reads end when the export is cancelled (its
// operation signal) and also when the session fetch's 90-second database bound
// aborts the request (the signal it passes in init). Forwarding only one would
// leave the other's native read running after the app stopped waiting for it.
export function casePacketTransport(operation: AbortSignal, send: typeof fetch = (...args) => fetch(...args)): typeof fetch {
  return async (input, init) => {
    const { signal, release } = eitherSignal(operation, init?.signal);
    try {
      return await send(input, { ...init, signal });
    } finally {
      // Record 15156: the export's long-lived operation signal keeps no
      // listener for a request that has settled.
      release();
    }
  };
}
function eitherSignal(first: AbortSignal, second?: AbortSignal | null): { signal: AbortSignal; release: () => void } {
  if (!second) return { signal: first, release: () => undefined };
  const combined = new AbortController();
  const abort = () => combined.abort();
  const release = () => {
    first.removeEventListener('abort', abort);
    second.removeEventListener('abort', abort);
  };
  if (first.aborted || second.aborted) abort();
  else {
    first.addEventListener('abort', abort, { once: true });
    second.addEventListener('abort', abort, { once: true });
  }
  return { signal: combined.signal, release };
}

export async function casePacketSharingAvailable() {
  const sharing = await import('expo-sharing');
  return withReadDeadline(sharing.isAvailableAsync());
}

export async function shareMemberCasePacket(request: ExportRequest): Promise<Result> {
  const present = captureShare();
  const { scope, detail, writer, signal, language, timeZone } = request;
  // This precedes even the first access read, including on a live SAMPLE build.
  if (scope.practice || isLiveSampleBackend(mobileConfig)) return 'practice';
  if (!scope.sessionID || !scope.organizationID || !scope.chapterID) return 'verify';
  if (detail.item.ownerID !== scope.actorID || detail.item.id !== scope.caseID) return 'changed';
  if (!detail.packetDetails) return 'verify';

  const operation = new AbortController();
  let cache: Awaited<ReturnType<typeof createCasePacketCacheFile>> | undefined;
  let cleaning: Promise<void> | undefined;
  const purge = async () => {
    if (cache) await (cleaning ??= cache.cleanup());
  };
  const cancel = () => {
    operation.abort();
    void purge().catch(() => undefined); // swallow-ok: the protected cache retains failed deletions for its next sweep.
  };
  const routeCurrent = () => !signal.aborted && request.current();
  const current = () => routeCurrent() && !operation.signal.aborted;
  const clientForSession: CaseActionPort['clientForSession'] = session => createCapturedSessionRpcClient(session,
    casePacketTransport(operation.signal));
  const port = guardChapterSwitch({ scope, writer, current, canDispatch: current, clientForSession });
  const assertCurrent = () => {
    if (!routeCurrent()) throw new Refused('cancelled');
    if (!port.current()) throw new Refused('changed');
  };
  async function verify() {
    assertCurrent();
    const proof = await proveMemberCaseExportScope(port);
    assertCurrent();
    if (proof.kind === 'changed') throw new Refused('changed');
    if (proof.kind !== 'current'
      || (proof.session.expires_at !== undefined && !(proof.session.expires_at * 1000 > Date.now()))) throw new Refused('verify');
    return proof.session;
  }
  signal.addEventListener('abort', cancel, { once: true });
  // The holder publishes at switch intent, even before the route sees the
  // new chapter. Signing out also releases the file while the sheet is open.
  const unsubscribe = subscribeResumeDrafts(() => { if (!port.current()) cancel(); });
  const unregister = registerProtectedExportCleanup(async () => { cancel(); await purge().catch(() => undefined); }); // swallow-ok: session teardown can retry through the cache sweep.
  let phase: CasePacketProblem = 'share';
  let result: Result;
  try {
    assertCurrent();
    const sharing = await import('expo-sharing');
    if (!await withReadDeadline(sharing.isAvailableAsync())) throw new Refused('unavailable');
    const session = await verify();
    assertCurrent();
    phase = 'attachments';
    const files = await withReadDeadline(listAuthorizedAttachments({ kind: 'case', id: scope.caseID },
      { client: clientForSession(session), signal: operation.signal }));
    assertCurrent();
    phase = 'timeline';
    const updates = await withReadDeadline(loadMemberCaseExportTimeline(clientForSession(session), scope.actorID, scope.caseID, port.current));
    assertCurrent();
    const { item, packetDetails } = detail;
    const t = nativeUiText(language);
    const label = (key: NativeUiKey | undefined) => key ? t(key) : '';
    phase = 'prepare';
    const bytes = await buildPortableCasePacket({
      id: item.id, title: item.title, reference: item.reference, type: item.caseType,
      status: item.status, step: item.step, articles: packetDetails.articles,
      deadlineValue: item.deadline, timeZone: item.timeZone, files,
      stewardName: packetDetails.stewardName, coordinatorName: packetDetails.coordinatorName,
      outcome: detail.outcome, transitions: detail.transitions, updates,
    }, async (file: AuthorizedAttachment) => {
      const checkedWriter: MobileSessionWriter = { ...writer, session: verify };
      let content: ArrayBuffer;
      try {
        content = await withReadDeadline(readAuthorizedCaseAttachmentBytes(file.id, checkedWriter, operation.signal, {
          maxBytes: file.sizeBytes, assertCurrent,
        }).then(value => {
          if (!port.current()) {
            new Uint8Array(value).fill(0);
            assertCurrent();
          }
          return value;
        }));
      } catch (error) {
        if (error instanceof Refused) throw error;
        assertCurrent();
        throw new Refused('attachments');
      }
      if (content.byteLength !== file.sizeBytes) {
        new Uint8Array(content).fill(0);
        throw new Refused('attachments');
      }
      return content;
    }, packetDetails, {
      lang: language, timeZone, label: (key: string) => label(labels[key]),
      intakeLabel: (key: string) => label(intakeLabels[key]),
      typeLabel: request.typeLabel, madeBy: request.madeBy,
    });
    try {
      assertCurrent();
      cache = await createCasePacketCacheFile(port.current);
      assertCurrent();
      cache.file.write(bytes);
    } finally {
      bytes.fill(0);
    }
    // Recheck the persisted login, then case and selected membership on
    // that login. No more asynchronous work before opening the OS sheet.
    const uri = cache.file.uri;
    await present(() => {
      assertCurrent();
      phase = 'share';
      const sheet = sharing.shareAsync(uri, {
        mimeType: 'application/zip', UTI: 'public.zip-archive', dialogTitle: request.dialogTitle,
      });
      request.onShareOpened?.();
      return sheet;
    }, async () => { await verify(); return true; });
    result = routeCurrent() && port.current() ? 'closed' : 'cancelled';
  } catch (error) {
    result = !routeCurrent() ? 'cancelled' : !port.current() ? 'changed'
      : error instanceof Refused ? error.reason : error instanceof CasePacketSizeError ? 'size' : phase;
  } finally {
    operation.abort();
    unsubscribe();
    signal.removeEventListener('abort', cancel);
    try { await purge(); }
    catch { result = 'cleanup'; } // The cache sweep retains the path until it verifies deletion.
    finally { unregister(); }
  }
  return result;
}
