// #16924: Sign out stops every file that is still on its way to be opened. The
// services, their downloads and the clean-up are the real ones; only the phone's
// own modules and the server are stand-ins.
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { stoppableRpc, stubSessionWriter } from '../testing/stubSessionWriter';
import type { Approval } from './adminApprovals';

const phone = vi.hoisted(() => ({
  files: new Map<string, number>(), writes: 0, uuid: 0, share: vi.fn(async () => undefined),
  fetch: vi.fn<(input: unknown, init?: RequestInit) => Promise<Response>>(), client: {} as Record<string, unknown>,
}));
vi.mock('./supabase', () => ({
  getSupabaseClient: () => phone.client,
  createCapturedSessionRpcClient: () => phone.client,
  captureSessionWriter: () => stubSessionWriter(() => phone.client, 'person'),
  verifyCapturedMobileSession: async (session: { user: unknown }) => ({ data: { user: session.user }, error: null }),
}));
vi.mock('../lib/config', async () => {
  const { TEST_BACKENDS } = await import('../test/backends');
  return { mobileConfig: { supabaseUrl: TEST_BACKENDS.sample.supabaseUrl, supabasePublishableKey: 'key', portalBaseUrl: 'https://sample.unionground.example', backendConfigured: true } };
});
vi.mock('expo/fetch', () => ({ fetch: (...args: [unknown, RequestInit?]) => phone.fetch(...args) }));
vi.mock('expo-crypto', () => ({ randomUUID: () => `${String(++phone.uuid).padStart(8, '0')}-1111-4111-8111-111111111111` }));
vi.mock('expo-sharing', () => ({ isAvailableAsync: async () => true, shareAsync: phone.share }));
vi.mock('expo-image-picker', () => ({ getPendingResultAsync: async () => null }));
vi.mock('expo-file-system', () => {
  const join = (parts: (string | { uri: string })[]) => parts.map((part) => (typeof part === 'string' ? part : part.uri)).join('/');
  class File {
    uri: string;
    constructor(...parts: (string | { uri: string })[]) { this.uri = join(parts); }
    get exists() { return phone.files.has(this.uri); }
    get size() { return phone.files.get(this.uri) ?? 0; }
    create() { phone.writes += 1; phone.files.set(this.uri, 0); }
    write(content: string | Uint8Array) { phone.writes += 1; phone.files.set(this.uri, content.length); }
    delete() { phone.files.delete(this.uri); }
  }
  class Directory {
    uri: string;
    constructor(...parts: (string | { uri: string })[]) { this.uri = join(parts); }
    exists = true;
    create() { /* always there */ }
    list() { return [...phone.files.keys()].filter((uri) => uri.startsWith(`${this.uri}/`)).map((uri) => new File(uri)); }
  }
  return { File, Directory, Paths: { cache: { uri: 'file:///cache' } } };
});

import { AttachmentError, openAuthorizedAttachment, purgeAttachmentCacheForSessionLoss, purgeAttachmentCacheForSignOut } from './attachments';
import { downloadAdminApproval } from './adminApprovalDownload';
import { openFormFile, shareFilingCopy } from './formFiles';
import { shareMemberDirectory } from './memberDirectoryExport';
import { shareSupportPdf } from './memberSupportCopy';
import { openMobileEvidenceLogFile } from './payProofLog';
import { coverShares } from '../lib/coveredShares';

const ID = '55555555-5555-4555-8555-555555555555';
const TARGET = '66666666-6666-4666-8666-666666666666';
const session = { access_token: 'token', user: { id: 'person' } };
const writer = stubSessionWriter(() => phone.client, 'person');
const file = { filename: 'provider.pdf', mimeType: 'application/pdf', sizeBytes: 3, createdAt: '2026-12-31T05:00:00Z' };
const formFile = { ...file, id: ID, formID: 'form', bucketID: 'member-form-files', objectName: 'person/form/file', confirmed: true, scanCurrent: true };

// What the server is asked for, and where a test holds its answer.
type Held = { answer(): void; asked: Promise<void> };
let wait: { of: string; held: Promise<void>; asked: () => void } | null = null;
function holdAt(of: string): Held {
  let answer = () => undefined as void;
  let asked = () => undefined as void;
  const seen = new Promise<void>((resolve) => { asked = resolve; });
  wait = { of, held: new Promise<void>((resolve) => { answer = resolve; }), asked };
  return { answer: () => answer(), asked: seen };
}
async function reach(of: string) {
  if (wait?.of !== of) return;
  wait.asked();
  await wait.held;
}
const stopped = () => Object.assign(new Error('Aborted'), { name: 'AbortError' });
const orStopped = async <T>(work: Promise<T>, signal: AbortSignal | null | undefined, obeys: boolean): Promise<T> => {
  if (!signal || !obeys) return work;
  if (signal.aborted) throw stopped();
  // Native fetch reports the abort on a later turn. Rejecting synchronously
  // races Vitest's dynamic file-system mock against the sign-out purge.
  try {
    return await Promise.race([work, new Promise<never>((_, reject) => {
      signal.addEventListener('abort', () => reject(stopped()), { once: true });
    })]);
  } catch (error) {
    if (signal.aborted) await new Promise<void>(resolve => setImmediate(resolve));
    throw error;
  }
};
let obeys = true;

const KINDS: [string, () => Promise<unknown>][] = [
  ['a form file', () => openFormFile({ formID: 'form', templateKey: 'grievance', ownerID: 'person' }, formFile)],
  ['a sealed form file', () => openFormFile({ formID: 'form', templateKey: 'fmla_self', ownerID: 'person' }, formFile)],
  ['the filing copy of a form', () => shareFilingCopy('form', 'person', 'es')],
  ['an issue file', () => openAuthorizedAttachment({ kind: 'case', id: TARGET }, ID, writer, 'Open')],
  ['a task file', () => openAuthorizedAttachment({ kind: 'task', id: TARGET }, ID, writer, 'Open')],
  ['a pay log file', () => openMobileEvidenceLogFile(writer, { ...file, id: ID, entryId: TARGET, confirmedAt: null })],
];
const approved: Approval = {
  id: 'request', kind: 'full_export', status: 'used', requestedBy: 'person', requestedAt: file.createdAt, expiresAt: file.createdAt, decidedBy: 'admin',
  targetUserId: null, chapterId: null, inviteEmail: null, inviteName: null, unitId: null, locale: 'en', exportKind: 'member_directory_csv', domains: null,
  format: 'csv', from: null, to: null, downloadExpiresAt: new Date(Date.now() + 900_000).toISOString(),
};
const ANSWERS: [string, string, () => Promise<unknown>][] = [
  ['the worker directory', 'export_member_directory_csv', () => shareMemberDirectory(writer, 'org', null, 'en', 'Save', () => true)],
  ['an approved export', 'download_admin_approval_export', () => downloadAdminApproval(writer, approved, 'en', 'America/New_York', 'Save', () => true)],
];

beforeEach(() => {
  phone.files.clear(); phone.writes = 0; phone.share.mockClear(); wait = null; obeys = true;
  coverShares(false, true, '');
  const query: Record<string, unknown> = {};
  let table = '';
  Object.assign(query, {
    select: () => query, eq: () => query,
    maybeSingle: async () => { await reach('the check'); return { data: { ...file, id: ID, case_id: TARGET, task_id: TARGET, bucket_id: table === 'member_case_files' ? 'case-files' : 'chapter-task-files',
      object_name: 'private/file.pdf', mime_type: file.mimeType, size_bytes: 3, created_at: file.createdAt }, error: null }; },
  });
  phone.client = {
    auth: { getSession: async () => { await reach('the sign-in check'); return { data: { session }, error: null }; } },
    from: (name: string) => { table = name; return query; },
    rpc: stoppableRpc(async (name: string) => {
      await reach(name);
      if (name === 'get_admin_member_directory') return { data: { context: { organizationId: 'org', chapterId: 'chapter' } }, error: null, status: 200 };
      if (name === 'export_member_directory_csv') return { data: { csv: 'Name\r\nAna', rowCount: 1 }, error: null, status: 200 };
      if (name === 'download_admin_approval_export') return { data: { csv: 'Name\r\nAna' }, error: null, status: 200 };
      return { data: { ok: true, recorded: true }, error: null, status: 200 };
    }),
  };
  phone.fetch.mockReset().mockImplementation((_input, init) => orStopped((async () => {
    await reach('the answer');
    const body = new ReadableStream<Uint8Array>({ async start(controller) {
      controller.enqueue(new Uint8Array([1]));
      try { await orStopped(reach('the rest of the file'), init?.signal, obeys); } catch (error) { controller.error(error); return; }
      controller.enqueue(new Uint8Array([2, 3])); controller.close();
    } });
    return new Response(body, { headers: { 'content-type': 'application/pdf', 'X-Sensitive-Total-Bytes': '3', 'X-Sensitive-Data-Version': 'v1' } });
  })(), init?.signal, obeys));
  vi.stubGlobal('fetch', phone.fetch);
});
afterEach(() => { coverShares(false, true, ''); vi.unstubAllGlobals(); });

// Signed out at once; the copy is gone; what arrives afterwards leaves no trace and opens nothing.
async function signsOut(open: () => Promise<unknown>, held: Held, leave: () => Promise<unknown> = purgeAttachmentCacheForSignOut, endsFirst = false) {
  let ended = false;
  const result = open().then(() => 'ended', () => 'ended').finally(() => { ended = true; });
  await held.asked;
  const left = await leave().then(() => 'signed out', (error: unknown) => error);
  if (endsFirst) {
    // r3a6 (#16989): a network that obeys is told to stop, and the opening ends without its answer.
    expect(phone.fetch.mock.lastCall?.[1]?.signal?.aborted).toBe(true);
    await vi.waitFor(() => expect(ended).toBe(true));
  }
  const kept = [...phone.files.keys()];
  const { writes } = phone;
  held.answer();
  expect(await result).toBe('ended');
  expect(left).toBe('signed out');
  expect(kept).toEqual([]);
  expect(phone.writes).toBe(writes);
  expect([...phone.files.keys()]).toEqual([]);
  expect(phone.share).not.toHaveBeenCalled();
  // Nothing of it is in the way of the next sign-out either.
  await purgeAttachmentCacheForSignOut();
}

it.each(['grievance', 'fmla_self'])('settles a stopped %s open before the ignored abort returns any more bytes', async (templateKey) => {
  obeys = false;
  const held = holdAt('the rest of the file');
  let ended = false;
  const opened = openFormFile({ formID: 'form', templateKey, ownerID: 'person' }, formFile)
    .catch(() => { ended = true; });
  await held.asked;
  await purgeAttachmentCacheForSignOut();
  const writes = phone.writes;
  const stoppedBeforeReply = ended;
  held.answer();
  await opened;
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(stoppedBeforeReply).toBe(true);
  expect(phone.writes).toBe(writes);
  expect(phone.files.size).toBe(0);
  expect(phone.share).not.toHaveBeenCalled();
});

describe.each(KINDS)('Sign out while %s is still loading', (_kind, open) => {
  it('opens it when nobody signs out', async () => {
    await open();
    expect(phone.share).toHaveBeenCalledOnce();
    expect([...phone.files.keys()]).toEqual([]);
  });
  it.each<[string, boolean]>([['the answer', true], ['the answer', false], ['the rest of the file', true], ['the rest of the file', false]])('goes through while %s hangs (the network obeys the stop: %s)', async (moment, stops) => {
    obeys = stops;
    await signsOut(open, holdAt(moment), undefined, stops);
  });
  it('goes through under the lock, too', async () => {
    const held = holdAt('the rest of the file');
    await signsOut(open, { ...held, asked: held.asked.then(() => { coverShares(true, false, undefined); }) });
  });
  it('makes no copy when the sign-in check answers only after the sign-out', async () => {
    await signsOut(open, holdAt('the sign-in check'));
    expect(phone.writes).toBe(0);
  });
  it('is stopped as well when the session is lost', async () => {
    await signsOut(open, holdAt('the answer'), () => purgeAttachmentCacheForSessionLoss(() => true));
  });
  it('can be opened again when the server then refused the sign-out', async () => {
    await signsOut(open, holdAt('the answer'));
    wait = null;
    await open();
    expect(phone.share).toHaveBeenCalledOnce();
    expect([...phone.files.keys()]).toEqual([]);
  });
  it('goes on when a sign-out is no longer this session’s to do', async () => {
    const held = holdAt('the answer');
    const result = open();
    await held.asked;
    await expect(purgeAttachmentCacheForSignOut(() => false)).rejects.toMatchObject({ code: 'authorization' });
    held.answer();
    await result;
    expect(phone.share).toHaveBeenCalledOnce();
  });
});

describe.each(ANSWERS)('Sign out while %s is still being built', (_kind, rpc, open) => {
  it('goes through, and the late answer leaves nothing', () => signsOut(open, holdAt(rpc)));
  it('opens it when nobody signs out', async () => { await open(); expect(phone.share).toHaveBeenCalledOnce(); });
});

it.each(['stopped', 'unavailable'])('reports %s when stopped before dispatch, accounting for expiry', async (expected) => {
  const held = holdAt('the sign-in check');
  const row = { ...approved };
  const result = downloadAdminApproval(writer, row, 'en', 'America/New_York', 'Save', () => true);
  await held.asked;
  await purgeAttachmentCacheForSignOut();
  if (expected === 'unavailable') row.downloadExpiresAt = new Date(0).toISOString();
  held.answer();
  expect(await result).toBe(expected);
  expect(phone.writes).toBe(0);
  expect(phone.share).not.toHaveBeenCalled();
});

// r4a2 (#16989): the fourth check is the last one before the copy has its place on the phone, the fifth the first one after.
it.each([4, 5])('goes through while the reader of a support copy is still being checked (check %i)', async (last) => {
  const held = holdAt('the last check');
  let checks = 0;
  const slow = { ...writer, check: async (): Promise<'current'> => { checks += 1; if (checks === last) await reach('the last check'); return 'current'; } };
  await signsOut(() => shareSupportPdf(async () => ({}), () => new Uint8Array([1]), 'Copy', { assertCurrent: () => undefined } as never, slow, () => true), held);
  expect(checks).toBe(last);
  expect(phone.writes).toBe(0);
});

it('names a file that is chosen and not sent as the reason, keeps it, and goes through once it is gone', async () => {
  const { createOpaqueAttachmentCacheFile, cleanupLocalURI } = await import('./attachments');
  const chosen = await createOpaqueAttachmentCacheFile('photo.jpg');
  chosen.write(new Uint8Array([1]));
  const refused = await purgeAttachmentCacheForSignOut().catch((error: unknown) => error);
  expect(refused).toBeInstanceOf(AttachmentError);
  expect(refused).toMatchObject({ code: 'cleanup', unsentFile: true });
  expect([...phone.files.keys()]).toEqual([chosen.uri]);
  await cleanupLocalURI(chosen.uri);
  await purgeAttachmentCacheForSignOut();
});
