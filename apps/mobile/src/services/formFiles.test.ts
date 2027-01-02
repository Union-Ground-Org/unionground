import { stubSessionWriter } from '../testing/stubSessionWriter';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { attachmentHttpClient } from './attachmentSession';

// REQ-UG-NATIVE-FORMS-FULL-PARITY-WITH-THE-WEBSITE-20261113 (#8699,
// part 2): form attachments on the phone through the website's paths.
type Call = [string, ...unknown[]];
type RpcReply = { data: unknown; error: { message: string } | null };
const calls: Call[] = [];
const backend = vi.hoisted(() => ({
  rpc: vi.fn<(name: string, args: unknown) => Promise<RpcReply>>(),
  from: vi.fn(), upload: vi.fn(), setHeader: vi.fn(), auth: { getSession: vi.fn() }, pinned: vi.fn(),
}));
const web = vi.hoisted(() => ({ upload: vi.fn(), remove: vi.fn(), deleteArchived: vi.fn(), download: vi.fn(), rpc: vi.fn() }));
const files = vi.hoisted(() => ({ inspect: vi.fn(), downloadObject: vi.fn(), share: vi.fn(), cleanup: vi.fn(), written: [] as unknown[] }));
vi.mock('./supabase', () => ({
  captureSessionWriter: (session: { user: { id: string } }) => stubSessionWriter(() => backend, session.user.id),
  getSupabaseClient: () => backend,
  createCapturedSessionRpcClient: (session: { user: { id: string } }) => {
    backend.pinned(session.user.id);
    return {
      rpc: (name: string, args: unknown) => {
        const request = backend.rpc(name, args);
        return Object.assign(request, { setHeader: (key: string, value: string) => {
          backend.setHeader(key, value);
          return request;
        } });
      },
      from: backend.from,
      storage: { from: (bucket: string) => ({ upload: (...args: unknown[]) => backend.upload(bucket, ...args) }) },
    };
  },
}));
vi.mock('../../../../src/lib/sensitiveContentApi.js', () => ({
  sensitiveContentRpc: web.rpc, uploadSensitiveFormFile: web.upload, removeSensitiveFormFile: web.remove, deleteArchivedSensitiveFormFile: web.deleteArchived, downloadSensitiveFormBytes: web.download,
}));
vi.mock('./privateFileAccess', async () => {
  class PrivateFileError extends Error {
    readonly code: string;
    constructor(code: string) { super(code); this.code = code; }
  }
  return { PrivateFileError, requestPrivateFileInspection: files.inspect, downloadPrivateObjectToFile: files.downloadObject, privateFileApiOrigin: () => 'https://sample.unionground.example' };
});
vi.mock('./attachments', () => ({
  createOpaqueAttachmentCacheFile: async () => ({ uri: 'file:///cache/opaque.pdf' }),
  cleanupLocalURI: files.cleanup,
  cleanupAttachmentCandidate: async (candidate: { uri: string }) => files.cleanup(candidate.uri),
}));
vi.mock('../lib/config', async () => {
  const { TEST_BACKENDS } = await import('../test/backends');
  return { mobileConfig: { backendConfigured: true, portalBaseUrl: 'https://sample.unionground.example', supabaseUrl: TEST_BACKENDS.sample.supabaseUrl } };
});
vi.mock('expo-file-system', () => ({
  File: class {
    constructor(readonly uri: string) {}
    async arrayBuffer() { return new ArrayBuffer(2048); }
    write(bytes: unknown) { files.written.push(bytes); }
  },
}));
vi.mock('expo-sharing', () => ({ isAvailableAsync: async () => true, shareAsync: files.share }));
vi.mock('expo-crypto', () => ({ randomUUID: () => globalThis.crypto.randomUUID() }));
const nativeFetch = vi.hoisted(() => vi.fn());
vi.mock('expo/fetch', () => ({ fetch: nativeFetch }));

import { PrivateFileError } from './privateFileAccess';
import { addFormFile, deleteArchivedFormFile, finishFormFile, listFormFiles, openFormFile, recheckFormFile, removeFormFile, reviewedManifest, shareFilingCopy, type FormFile } from './formFiles';

const session = (userID: string) => ({ data: { session: { access_token: `token-${userID}`, user: { id: userID } } } });
const ordinary = { formID: 'form-1', templateKey: 'grievance', ownerID: 'user-1' };
const sealed = { formID: 'form-1', templateKey: 'fmla_self', ownerID: 'user-1' };
const candidate = { uri: 'file:///picked/provider.pdf', filename: 'provider.pdf', mimeType: 'application/pdf', sizeBytes: 2048, cacheOwned: true } as const;
// The real reply shapes: register_member_form_file
// returns the row in camelCase (20260906023000), confirm_member_form_file only
// a receipt (20260906020000), and get_form_filing_status the form's
// attachments with scanCurrent (20261003040000).
const row = (fields: Record<string, unknown> = {}) => ({
  id: 'file-1', formId: 'form-1', bucketId: 'member-form-files', objectName: 'user-1/form-1/file-1', filename: 'provider.pdf',
  mimeType: 'application/pdf', sizeBytes: 2048, confirmedAt: null, createdAt: '2026-11-14T05:00:00Z', ...fields,
});
const listed = (attachments: Record<string, unknown>[]) => ({ formId: 'form-1', status: 'draft', attachments: attachments.map((attachment) => Object.fromEntries(Object.entries(attachment).filter(([key]) => key !== 'formId'))) });
let attachmentsNow: Record<string, unknown>[] = [];

beforeEach(() => {
  calls.length = 0;
  files.written.length = 0;
  backend.setHeader.mockClear();
  for (const mock of [backend.rpc, backend.from, backend.upload, backend.pinned, web.upload, web.remove, web.deleteArchived, web.download, files.inspect, files.downloadObject, files.share, files.cleanup]) mock.mockReset();
  backend.auth.getSession.mockResolvedValue(session('user-1'));
  attachmentsNow = [row({ confirmedAt: '2026-11-14T05:01:00Z', scanCurrent: true })];
  backend.rpc.mockImplementation(async (name: string, args: unknown) => {
    calls.push(['rpc', name, args]);
    if (name === 'register_member_form_file') return { data: row(), error: null };
    if (name === 'confirm_member_form_file') return { data: { id: 'file-1', confirmedAt: '2026-11-14T05:01:00Z' }, error: null };
    if (name === 'get_form_filing_status') return { data: listed(attachmentsNow), error: null };
    return { data: null, error: { message: `unexpected ${name}` } };
  });
  backend.upload.mockImplementation(async (...args: unknown[]) => { calls.push(['storage', ...args.slice(0, 2)]); return { error: null }; });
  web.upload.mockImplementation(async (_client: unknown, fileID: string) => { calls.push(['sealed-upload', fileID]); return { error: null }; });
  web.remove.mockImplementation(async (_client: unknown, fileID: string) => { calls.push(['remove', fileID]); return { id: fileID, deleted: true }; });
  files.inspect.mockImplementation(async (_client: unknown, kind: string, fileID: string) => { calls.push(['inspect', kind, fileID]); return { fileID, status: 'clean' }; });
  files.cleanup.mockResolvedValue(undefined);
});

describe('adding a form attachment', () => {
  it('registers, uploads to Storage under the worker’s session, checks, then confirms an ordinary form’s file', async () => {
    const phases: string[] = [];
    expect(await addFormFile(ordinary, candidate, (phase) => phases.push(phase))).toMatchObject({ id: 'file-1', confirmed: true });
    expect(backend.setHeader).toHaveBeenCalledExactlyOnceWith('x-client-info', 'unionground-private-upload-expiry/1');
    expect(calls).toEqual([
      ['rpc', 'register_member_form_file', { p_form_id: 'form-1', p_filename: 'provider.pdf', p_mime_type: 'application/pdf', p_size_bytes: 2048, p_operation_id: expect.stringMatching(/^[0-9a-f-]{36}$/) }],
      ['storage', 'member-form-files', 'user-1/form-1/file-1'],
      ['inspect', 'form', 'file-1'],
      ['rpc', 'confirm_member_form_file', { p_file_id: 'file-1' }],
      ['rpc', 'get_form_filing_status', { p_form_id: 'form-1' }],
    ]);
    expect(phases).toEqual(['uploading', 'checking', 'confirming']);
    expect(backend.pinned).toHaveBeenCalledWith('user-1');
    // The picked copy is deleted once its bytes are sent.
    expect(files.cleanup).toHaveBeenCalledWith('file:///picked/provider.pdf');
  });

  it('sends a sealed form’s bytes only through the sensitive form files route, never to Storage', async () => {
    await addFormFile(sealed, candidate);
    expect(calls.map((call) => call[0] === 'rpc' ? call[1] : call[0])).toEqual(['register_member_form_file', 'sealed-upload', 'inspect', 'confirm_member_form_file', 'get_form_filing_status']);
    const uploadClient: ReturnType<typeof attachmentHttpClient> = web.upload.mock.calls[0]![0];
    expect(await uploadClient.auth.getSession()).toEqual({ ...session('user-1'), error: null });
    expect(web.upload).toHaveBeenCalledWith(uploadClient, 'file-1', expect.objectContaining({ size: 2048 }), 'https://sample.unionground.example');
    expect(backend.upload).not.toHaveBeenCalled();
  });

  it('removes a file the safety check rejects, and confirms nothing', async () => {
    files.inspect.mockRejectedValue(new PrivateFileError('rejected'));
    await expect(addFormFile(ordinary, candidate)).rejects.toMatchObject({ reason: 'rejected' });
    expect(calls).toContainEqual(['remove', 'file-1']);
    expect(calls.some((call) => call[1] === 'confirm_member_form_file')).toBe(false);
  });

  it('leaves an unfinished check pending without removing the bytes, and Retry finishes it', async () => {
    files.inspect.mockRejectedValueOnce(new PrivateFileError('unavailable'));
    await expect(addFormFile(ordinary, candidate)).rejects.toMatchObject({ reason: 'pending' });
    expect(web.remove).not.toHaveBeenCalled();
    calls.length = 0;
    expect(await finishFormFile(ordinary, 'file-1')).toMatchObject({ id: 'file-1', confirmed: true, filename: 'provider.pdf' });
    expect(calls.map((call) => call[0] === 'rpc' ? call[1] : call[0])).toEqual(['inspect', 'confirm_member_form_file', 'get_form_filing_status']);
  });

  it('treats an expired upload as terminal without confirming or removing it', async () => {
    files.inspect.mockRejectedValueOnce(new PrivateFileError('expired'));
    await expect(finishFormFile(ordinary, 'file-1')).rejects.toMatchObject({ reason: 'expired' });
    expect(files.inspect).toHaveBeenCalledOnce();
    expect(backend.rpc).not.toHaveBeenCalled();
    expect(web.remove).not.toHaveBeenCalled();
  });

  // The confirmation's reply is a receipt, not a row.
  it('treats confirm_member_form_file’s receipt as success, and anything else as still pending', async () => {
    expect(await addFormFile(ordinary, candidate)).toMatchObject({ id: 'file-1', confirmed: true });
    // The list read failing afterwards does not undo a committed confirmation.
    attachmentsNow = [];
    expect(await finishFormFile(ordinary, 'file-1')).toMatchObject({ id: 'file-1', confirmed: true });
    backend.rpc.mockImplementation(async (name: string) => (name === 'confirm_member_form_file' ? { data: { id: 'file-9', confirmedAt: '2026-11-14T05:01:00Z' }, error: null } : { data: null, error: null }));
    await expect(finishFormFile(ordinary, 'file-1')).rejects.toMatchObject({ reason: 'pending' });
    backend.rpc.mockImplementation(async (name: string) => (name === 'confirm_member_form_file' ? { data: { id: 'file-1', confirmedAt: null }, error: null } : { data: null, error: null }));
    await expect(finishFormFile(ordinary, 'file-1')).rejects.toMatchObject({ reason: 'pending' });
  });

  // A refused registration still deletes the picked
  // copy, so sign-out is not blocked by it.
  // #9537: the keyed register_member_form_file (20261203131732) as the server
  // runs it: a known key from the same form returns its first row; a key whose
  // registration was removed is refused as no longer available.
  function keyedRegistry() {
    const byKey = new Map<string, Record<string, unknown>>();
    const removed = new Set<string>();
    const keys: string[] = [];
    let lose = false;
    let refuse: string | null = null;
    const register = async (args: { p_operation_id?: string }) => {
      const key = args.p_operation_id ?? `unkeyed-${keys.length}`;
      keys.push(key);
      // The server checks the session before it looks the key up.
      if (refuse) { const code = refuse; refuse = null; return { data: null, error: { message: 'restricted session', code } }; }
      if (removed.has(key)) return { data: null, error: { message: 'file registration is no longer available' } };
      const existing = byKey.get(key);
      const saved = existing ?? row({ id: `file-${byKey.size + 1}`, objectName: `user-1/form-1/file-${byKey.size + 1}` });
      if (!existing) byKey.set(key, saved);
      if (lose) { lose = false; return { data: null, error: { message: 'TypeError: Network request failed' } }; }
      return { data: saved, error: null };
    };
    return { byKey, removed, keys, register, loseNextReply: () => { lose = true; }, refuseNext: (code: string) => { refuse = code; } };
  }

  it('sends the same key again after a lost registration reply, and the form keeps one row', async () => {
    const registry = keyedRegistry();
    backend.rpc.mockImplementation(async (name: string, args: unknown) => {
      calls.push(['rpc', name, args]);
      if (name === 'register_member_form_file') return registry.register(args as { p_operation_id?: string });
      if (name === 'confirm_member_form_file') return { data: { id: 'file-1', confirmedAt: '2026-11-14T05:01:00Z' }, error: null };
      if (name === 'get_form_filing_status') return { data: listed(attachmentsNow), error: null };
      return { data: null, error: { message: `unexpected ${name}` } };
    });
    registry.loseNextReply();
    // The registration commits but its reply is lost: the phone says it failed.
    await expect(addFormFile(ordinary, candidate)).rejects.toMatchObject({ reason: 'failed' });
    expect(backend.upload).not.toHaveBeenCalled();
    // Adding the same file again replays the first registration.
    expect(await addFormFile(ordinary, { ...candidate, uri: 'file:///picked/provider-again.pdf' })).toMatchObject({ id: 'file-1', confirmed: true });
    expect(registry.keys).toHaveLength(2);
    expect(registry.keys[1]).toBe(registry.keys[0]);
    expect(registry.byKey.size).toBe(1);
    expect(backend.upload).toHaveBeenCalledOnce();
    // Once stored, adding the same file again is a deliberate second copy
    // (its confirmation is not what this checks).
    await addFormFile(ordinary, candidate).catch(() => null);
    expect(registry.keys[2]).not.toBe(registry.keys[0]);
    expect(registry.byKey.size).toBe(2);
  });

  it('registers once more with a new key when the kept key’s registration is gone, and settles the key after a failed upload', async () => {
    const registry = keyedRegistry();
    backend.rpc.mockImplementation(async (name: string, args: unknown) => {
      calls.push(['rpc', name, args]);
      if (name === 'register_member_form_file') return registry.register(args as { p_operation_id?: string });
      if (name === 'confirm_member_form_file') return { data: { id: 'file-2', confirmedAt: '2026-11-14T05:01:00Z' }, error: null };
      if (name === 'get_form_filing_status') return { data: listed([row({ id: 'file-2', confirmedAt: '2026-11-14T05:01:00Z', scanCurrent: true })]), error: null };
      return { data: null, error: { message: `unexpected ${name}` } };
    });
    registry.loseNextReply();
    const other = { ...candidate, filename: 'note.pdf' };
    await expect(addFormFile(ordinary, other)).rejects.toMatchObject({ reason: 'failed' });
    // Someone removed that first registration before the retry.
    registry.removed.add(registry.keys[0]!);
    expect(await addFormFile(ordinary, { ...other, uri: 'file:///picked/note-again.pdf' })).toMatchObject({ id: 'file-2', confirmed: true });
    expect(registry.keys).toHaveLength(3);
    expect(registry.keys[1]).toBe(registry.keys[0]);
    expect(registry.keys[2]).not.toBe(registry.keys[0]);
    // A failed upload removes its registration and drops the key with it.
    backend.upload.mockResolvedValue({ error: { message: 'storage refused' } });
    await expect(addFormFile(ordinary, { ...candidate, filename: 'scan.pdf' })).rejects.toMatchObject({ reason: 'failed' });
    backend.upload.mockResolvedValue({ error: null });
    await addFormFile(ordinary, { ...candidate, filename: 'scan.pdf' }).catch(() => null);
    expect(registry.keys[4]).not.toBe(registry.keys[3]);
  });

  // #12342: a registration
  // whose bytes were stored is never replayed and re-uploaded, a failed removal
  // keeps the key so the row is replayed instead of doubled, and a replay is
  // never removed.
  function routeRegistry(registry: ReturnType<typeof keyedRegistry>, confirmedID = 'file-1') {
    backend.rpc.mockImplementation(async (name: string, args: unknown) => {
      calls.push(['rpc', name, args]);
      if (name === 'register_member_form_file') return registry.register(args as { p_operation_id?: string });
      if (name === 'confirm_member_form_file') return { data: { id: confirmedID, confirmedAt: '2026-11-14T05:01:00Z' }, error: null };
      if (name === 'get_form_filing_status') return { data: listed([row({ id: confirmedID, confirmedAt: '2026-11-14T05:01:00Z', scanCurrent: true })]), error: null };
      return { data: null, error: { message: `unexpected ${name}` } };
    });
  }

  it('settles the key once the bytes are stored, even when the worker changes before the check', async () => {
    const registry = keyedRegistry();
    routeRegistry(registry);
    backend.upload.mockImplementationOnce(async (...args: unknown[]) => {
      calls.push(['storage', ...args.slice(0, 2)]);
      backend.auth.getSession.mockResolvedValue(session('user-2'));
      return { error: null };
    });
    await expect(addFormFile(ordinary, candidate)).rejects.toMatchObject({ reason: 'session-changed' });
    backend.auth.getSession.mockResolvedValue(session('user-1'));
    await addFormFile(ordinary, candidate).catch(() => null);
    expect(registry.keys[1]).not.toBe(registry.keys[0]);
    expect(calls.filter((call) => call[0] === 'remove')).toEqual([]);
  });

  it('keeps the key when removing a failed upload fails, so adding the file again replays that row', async () => {
    const registry = keyedRegistry();
    routeRegistry(registry);
    backend.upload.mockResolvedValueOnce({ error: { message: 'storage refused' } });
    web.remove.mockRejectedValueOnce(new Error('form-file-removal-unavailable'));
    await expect(addFormFile(ordinary, candidate)).rejects.toMatchObject({ reason: 'failed' });
    expect(await addFormFile(ordinary, candidate)).toMatchObject({ id: 'file-1', confirmed: true });
    expect(registry.keys[1]).toBe(registry.keys[0]);
    expect(registry.byKey.size).toBe(1);
  });

  it('checks and confirms a replayed registration whose upload fails, and never removes it', async () => {
    const registry = keyedRegistry();
    routeRegistry(registry);
    registry.loseNextReply();
    await expect(addFormFile(ordinary, candidate)).rejects.toMatchObject({ reason: 'failed' });
    // The first attempt's bytes are already there, so this upload cannot overwrite them.
    backend.upload.mockResolvedValueOnce({ error: { message: 'The resource already exists', statusCode: '409' } });
    expect(await addFormFile(ordinary, candidate)).toMatchObject({ id: 'file-1', confirmed: true });
    expect(registry.keys[1]).toBe(registry.keys[0]);
    expect(calls.filter((call) => call[0] === 'remove')).toEqual([]);
    expect(calls).toContainEqual(['inspect', 'form', 'file-1']);
  });

  it('sends nothing again when the replayed registration is already confirmed', async () => {
    const registry = keyedRegistry();
    routeRegistry(registry);
    registry.loseNextReply();
    await expect(addFormFile(ordinary, candidate)).rejects.toMatchObject({ reason: 'failed' });
    registry.byKey.set(registry.keys[0]!, row({ confirmedAt: '2026-11-14T05:01:00Z' }));
    expect(await addFormFile(ordinary, candidate)).toMatchObject({ id: 'file-1', confirmed: true });
    expect(backend.upload).not.toHaveBeenCalled();
    expect(calls.filter((call) => call[0] === 'remove')).toEqual([]);
  });

  // #12342: a refusal during a replay does not show the
  // earlier registration is gone, so the kept key stays and the next add
  // replays that row.
  it('keeps the replay key through a coded refusal, so the next add still finds one row', async () => {
    const registry = keyedRegistry();
    routeRegistry(registry);
    registry.loseNextReply();
    await expect(addFormFile(ordinary, candidate)).rejects.toMatchObject({ reason: 'failed' });
    registry.refuseNext('42501');
    await expect(addFormFile(ordinary, candidate)).rejects.toMatchObject({ reason: 'failed' });
    expect(await addFormFile(ordinary, candidate)).toMatchObject({ id: 'file-1', confirmed: true });
    expect(new Set(registry.keys).size).toBe(1);
    expect(registry.byKey.size).toBe(1);
  });

  // #12342: a sealed replay whose upload is refused and
  // whose check stays pending cannot be finished; its key is dropped so the
  // next add registers anew (as before keys), and nothing is removed.
  it('drops the key of a sealed replay that cannot be finished, without removing it', async () => {
    const registry = keyedRegistry();
    routeRegistry(registry, 'file-2');
    registry.loseNextReply();
    await expect(addFormFile(sealed, candidate)).rejects.toMatchObject({ reason: 'failed' });
    web.upload.mockRejectedValueOnce(new Error('sensitive-document-upload-unavailable'));
    files.inspect.mockRejectedValueOnce(new PrivateFileError('unavailable'));
    await expect(addFormFile(sealed, candidate)).rejects.toMatchObject({ reason: 'pending' });
    await addFormFile(sealed, candidate).catch(() => null);
    expect(registry.keys[1]).toBe(registry.keys[0]);
    expect(registry.keys[2]).not.toBe(registry.keys[0]);
    expect(calls.filter((call) => call[0] === 'remove')).toEqual([]);
  });

  it('deletes the picked copy when the registration is refused, or the worker changed first', async () => {
    backend.rpc.mockImplementation(async () => ({ data: null, error: { message: 'a form can hold at most 20 attachments', code: 'P0001' } }));
    await expect(addFormFile(ordinary, candidate)).rejects.toMatchObject({ reason: 'failed' });
    expect(files.cleanup).toHaveBeenCalledWith('file:///picked/provider.pdf');
    files.cleanup.mockClear();
    backend.auth.getSession.mockResolvedValue(session('user-2'));
    await expect(addFormFile(ordinary, candidate)).rejects.toMatchObject({ reason: 'session-changed' });
    expect(files.cleanup).toHaveBeenCalledWith('file:///picked/provider.pdf');
  });

  it('removes the registration when the upload fails', async () => {
    backend.upload.mockResolvedValue({ error: { message: 'storage refused' } });
    await expect(addFormFile(ordinary, candidate)).rejects.toMatchObject({ reason: 'failed' });
    expect(calls).toContainEqual(['remove', 'file-1']);
    expect(files.inspect).not.toHaveBeenCalled();
  });

  it('stops when another worker signs in, before any bytes are sent', async () => {
    backend.rpc.mockImplementation(async (name: string) => {
      backend.auth.getSession.mockResolvedValue(session('user-2'));
      return { data: name === 'register_member_form_file' ? row() : null, error: null };
    });
    await expect(addFormFile(ordinary, candidate)).rejects.toMatchObject({ reason: 'session-changed' });
    expect(backend.upload).not.toHaveBeenCalled();
    expect(web.upload).not.toHaveBeenCalled();
  });
});

describe('reading, opening and removing', () => {
  it('lists the form’s files from its filing status, pending ones and lapsed checks included, on the worker’s session', async () => {
    attachmentsNow = [row({ scanCurrent: true }), row({ id: 'file-2', confirmedAt: '2026-11-14T05:01:00Z', scanCurrent: false })];
    const files = await listFormFiles(ordinary);
    expect(files.map((file) => [file.id, file.confirmed, file.scanCurrent])).toEqual([['file-1', false, true], ['file-2', true, false]]);
    expect(calls).toEqual([['rpc', 'get_form_filing_status', { p_form_id: 'form-1' }]]);
    expect(backend.pinned).toHaveBeenCalledWith('user-1');
    backend.rpc.mockImplementation(async () => ({ data: { formId: 'form-other', attachments: [] }, error: null }));
    await expect(listFormFiles(ordinary)).rejects.toMatchObject({ reason: 'unavailable' });
  });

  it('re-checks a confirmed file whose safety verdict lapsed', async () => {
    await recheckFormFile(ordinary, 'file-1');
    expect(calls).toEqual([['inspect', 'form', 'file-1']]);
    files.inspect.mockRejectedValue(new PrivateFileError('rejected'));
    await expect(recheckFormFile(ordinary, 'file-1')).rejects.toMatchObject({ reason: 'rejected' });
  });

  it('waits for a second tap after an unavailable manual form check', async () => {
    const actual = await vi.importActual<typeof import('./privateFileAccess')>('./privateFileAccess');
    files.inspect.mockImplementation(actual.requestPrivateFileInspection);
    const fileID = '11111111-1111-4111-8111-111111111111';
    const fetchInspection = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: 'file-check-unavailable' }), { status: 503 }))
      .mockResolvedValue(new Response(JSON.stringify({ fileId: fileID, status: 'clean' }), { status: 200 }));
    vi.useFakeTimers();
    vi.stubGlobal('fetch', fetchInspection);
    try {
      const firstClick = recheckFormFile(ordinary, fileID).catch((error: unknown) => error);
      await vi.advanceTimersByTimeAsync(4000);
      expect(fetchInspection).toHaveBeenCalledOnce();
      expect(await firstClick).toMatchObject({ reason: 'unavailable' });

      await expect(recheckFormFile(ordinary, fileID)).resolves.toBeUndefined();
      expect(fetchInspection).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it('opens a sealed file through the sensitive route and says when it needs a fresh check', async () => {
    const file: FormFile = { id: 'file-1', formID: 'form-1', bucketID: 'member-form-files', objectName: 'x', filename: 'provider.pdf', mimeType: 'application/pdf', sizeBytes: 2048, confirmed: true, createdAt: '', scanCurrent: true };
    web.download.mockResolvedValue(new ArrayBuffer(4));
    await openFormFile(sealed, file);
    const downloadClient: ReturnType<typeof attachmentHttpClient> = web.download.mock.calls[0]![0];
    expect(await downloadClient.auth.getSession()).toEqual({ ...session('user-1'), error: null });
    expect(web.download).toHaveBeenCalledWith(downloadClient, 'file-1', 'https://sample.unionground.example', expect.any(Function));
    expect(files.share).toHaveBeenCalledWith('file:///cache/opaque.pdf', { mimeType: 'application/pdf' });
    expect(files.cleanup).toHaveBeenCalledWith('file:///cache/opaque.pdf');
    web.download.mockRejectedValue(Object.assign(new Error('sensitive-document-read-unavailable'), { staleVerdict: true }));
    await expect(openFormFile(sealed, file)).rejects.toMatchObject({ reason: 'stale' });
    await openFormFile(ordinary, file);
    expect(files.downloadObject).toHaveBeenCalledWith(backend, { bucketID: 'member-form-files', objectName: 'x' }, 'file:///cache/opaque.pdf', expect.objectContaining({ userId: 'user-1' }), expect.any(AbortSignal));
  });

  it('removes through the server and asks for step-up when the session is restricted', async () => {
    await removeFormFile(ordinary, 'file-1');
    const removalClient: ReturnType<typeof attachmentHttpClient> = web.remove.mock.calls[0]![0];
    expect(await removalClient.auth.getSession()).toEqual({ ...session('user-1'), error: null });
    expect(web.remove).toHaveBeenCalledWith(removalClient, 'file-1', 'https://sample.unionground.example');
    web.remove.mockRejectedValue(new Error('step-up-required'));
    await expect(removeFormFile(ordinary, 'file-1')).rejects.toMatchObject({ reason: 'step-up' });
  });

  // #13116: Delete for good goes through the files route on the member's own
  // session; only the route's confirmed receipt counts.
  it('deletes an archived file for good through the server, and counts only a confirmed receipt', async () => {
    web.deleteArchived.mockResolvedValue({ id: 'archived-1', deleted: true });
    await deleteArchivedFormFile(ordinary, 'archived-1');
    const deletionClient: ReturnType<typeof attachmentHttpClient> = web.deleteArchived.mock.calls[0]![0];
    expect(await deletionClient.auth.getSession()).toEqual({ ...session('user-1'), error: null });
    expect(web.deleteArchived).toHaveBeenCalledWith(deletionClient, 'archived-1', 'https://sample.unionground.example');
    expect(web.remove).not.toHaveBeenCalled();
    web.deleteArchived.mockResolvedValue({ id: 'another', deleted: true });
    await expect(deleteArchivedFormFile(ordinary, 'archived-1')).rejects.toMatchObject({ reason: 'failed' });
    web.deleteArchived.mockRejectedValue(new Error('form-file-deletion-unavailable'));
    await expect(deleteArchivedFormFile(ordinary, 'archived-1')).rejects.toMatchObject({ reason: 'failed' });
    web.deleteArchived.mockRejectedValue(new Error('step-up-required'));
    await expect(deleteArchivedFormFile(ordinary, 'archived-1')).rejects.toMatchObject({ reason: 'step-up' });
    // Ledger 1475: a recorded but unfinished deletion keeps its own reason.
    web.deleteArchived.mockRejectedValue(new Error('form-file-deletion-pending'));
    await expect(deleteArchivedFormFile(ordinary, 'archived-1')).rejects.toMatchObject({ reason: 'deletion-pending' });
  });

  it('names the 60-file refusal, archived files included, and no other', async () => {
    backend.rpc.mockImplementation(async (name: string) => (name === 'register_member_form_file'
      ? { data: null, error: { code: '22023', message: 'attachment limit reached (max 60 including archived files)' } as RpcReply['error'] }
      : { data: null, error: { message: `unexpected ${name}` } }));
    await expect(addFormFile(ordinary, candidate)).rejects.toMatchObject({ reason: 'archived-limit' });
    backend.rpc.mockImplementation(async (name: string) => (name === 'register_member_form_file'
      ? { data: null, error: { code: '22023', message: 'attachment limit reached (max 20)' } as RpcReply['error'] }
      : { data: null, error: { message: `unexpected ${name}` } }));
    await expect(addFormFile(ordinary, candidate)).rejects.toMatchObject({ reason: 'failed' });
  });

  it('names the confirmed files, by id, as the reviewed manifest', () => {
    const file = (id: string, confirmed: boolean) => ({ id, filename: `${id}.pdf`, mimeType: 'application/pdf', sizeBytes: 10, confirmed, formID: 'form-1', bucketID: 'b', objectName: 'o', createdAt: '', scanCurrent: true });
    expect(reviewedManifest([file('c', true), file('a', true), file('b', false)])).toEqual([
      { id: 'a', filename: 'a.pdf', mimeType: 'application/pdf', sizeBytes: 10 },
      { id: 'c', filename: 'c.pdf', mimeType: 'application/pdf', sizeBytes: 10 },
    ]);
  });
});

describe('the official filing copy', () => {
  const pdf = (status = 200, type = 'application/pdf', body: unknown = null) => ({
    status, ok: status >= 200 && status < 300,
    headers: { get: (name: string) => (name.toLowerCase() === 'content-type' ? type : null) },
    arrayBuffer: async () => new ArrayBuffer(8),
    json: async () => body,
  });

  it('fetches it with the worker’s own token in their language, shares it from the protected cache and deletes it', async () => {
    nativeFetch.mockResolvedValue(pdf());
    await shareFilingCopy('form-1', 'user-1', 'es');
    expect(nativeFetch).toHaveBeenCalledWith('https://sample.unionground.example/api/form-filing?formId=form-1&lang=es', expect.objectContaining({ headers: { Authorization: 'Bearer token-user-1' } }));
    expect(files.share).toHaveBeenCalledWith('file:///cache/opaque.pdf', { mimeType: 'application/pdf', UTI: 'com.adobe.pdf' });
    expect(files.written).toHaveLength(1);
    expect(files.cleanup).toHaveBeenCalledWith('file:///cache/opaque.pdf');
  });

  // A sign-out or account switch while the body is
  // still arriving writes and shares nothing, and the copy is deleted.
  it('writes and shares nothing when the worker changed while the PDF body was on its way', async () => {
    nativeFetch.mockResolvedValue({ ...pdf(), arrayBuffer: async () => { backend.auth.getSession.mockResolvedValue(session('user-2')); return new ArrayBuffer(8); } });
    await expect(shareFilingCopy('form-1', 'user-1', 'en')).rejects.toMatchObject({ reason: 'session-changed' });
    expect(files.written).toHaveLength(0);
    expect(files.share).not.toHaveBeenCalled();
    expect(files.cleanup).toHaveBeenCalledWith('file:///cache/opaque.pdf');
  });

  it('shares no opened attachment when the worker changed while its bytes were on their way', async () => {
    const file: FormFile = { id: 'file-1', formID: 'form-1', bucketID: 'member-form-files', objectName: 'x', filename: 'provider.pdf', mimeType: 'application/pdf', sizeBytes: 2048, confirmed: true, createdAt: '', scanCurrent: true };
    files.downloadObject.mockImplementation(async () => { backend.auth.getSession.mockResolvedValue(session('user-2')); });
    await expect(openFormFile(ordinary, file)).rejects.toMatchObject({ reason: 'session-changed' });
    expect(files.share).not.toHaveBeenCalled();
    expect(files.cleanup).toHaveBeenCalledWith('file:///cache/opaque.pdf');
  });

  it('asks a restricted session to step up, and refuses anything that is not a PDF', async () => {
    nativeFetch.mockResolvedValue(pdf(403, 'application/json', { error: 'step-up-required' }));
    await expect(shareFilingCopy('form-1', 'user-1', 'en')).rejects.toMatchObject({ reason: 'step-up' });
    nativeFetch.mockResolvedValue(pdf(200, 'text/html'));
    await expect(shareFilingCopy('form-1', 'user-1', 'en')).rejects.toMatchObject({ reason: 'unavailable' });
    nativeFetch.mockResolvedValue(pdf(404));
    await expect(shareFilingCopy('form-1', 'user-1', 'en')).rejects.toMatchObject({ reason: 'unavailable' });
    expect(files.share).not.toHaveBeenCalled();
  });
});
