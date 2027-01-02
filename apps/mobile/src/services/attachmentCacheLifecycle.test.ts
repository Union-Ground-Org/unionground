import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { inspectPrivateFileBytes } from '../../../../api/_lib/privateFileSafety.js';
import type { HeldStagedSelection } from '../components/AttachmentPanel';
import { captureLockedTaskRemoval, registerTaskAttachmentOwner, TaskDocumentHandoff } from '../lib/taskDocumentHandoff';
import { stoppableRpc, stubSessionWriter } from '../testing/stubSessionWriter';

const state = vi.hoisted(() => ({
  client: null as Record<string, unknown> | null,
  files: new Map<string, { bytes: Uint8Array; exists: boolean; deleteFails?: boolean }>(),
  directories: new Set<string>(),
  uuids: [] as string[],
  documentResult: null as null | { canceled: boolean; assets: Array<Record<string, unknown>> | null },
  documentResultGate: null as Promise<void> | null,
  textGate: null as Promise<void> | null,
  cameraResultGate: null as Promise<void> | null,
  cameraResult: null as null | { canceled: boolean; assets: Array<Record<string, unknown>> | null },
  pendingResult: vi.fn(),
  manipulate: vi.fn(),
  share: vi.fn(),
  fetchImpl: vi.fn(),
  moveThrowsAfterWrite: false,
  deleteError: null as unknown,
}));

function joinedURI(parts: Array<string | { uri: string }>): string {
  return parts.reduce<string>((path, part, index) => {
    const value = typeof part === 'string' ? part : part.uri;
    if (index === 0) return value.replace(/\/$/, '');
    return `${path}/${value.replace(/^\/+|\/+$/g, '')}`;
  }, '');
}

vi.mock('./supabase', () => ({
  getSupabaseClient: () => state.client,
  createCapturedSessionRpcClient: () => state.client,
  verifyCapturedMobileSession: async (session: { user: { id: string } }) => ({ data: { user: session.user }, error: null }),
}));
vi.mock('expo/fetch', () => ({ fetch: state.fetchImpl }));
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));

vi.mock('../lib/config', () => ({
  mobileConfig: {
    supabaseUrl: 'https://sample-boundary.supabase.co',
    supabasePublishableKey: 'sb_publishable_test-key',
    portalBaseUrl: 'https://sample.unionground.example',
    compassNetworkEnabled: true,
    previewEnabled: false,
    backendConfigured: true,
  },
}));

vi.mock('expo-file-system', () => {
  class MockFile {
    uri: string;

    constructor(...parts: Array<string | { uri: string }>) {
      this.uri = joinedURI(parts);
    }

    get exists() { return state.files.get(this.uri)?.exists ?? false; }
    get size() { return state.files.get(this.uri)?.bytes.byteLength ?? 0; }
    delete() {
      if (state.deleteError) throw state.deleteError;
      const entry = state.files.get(this.uri);
      if (entry && !entry.deleteFails) entry.exists = false;
    }
    async move(destination: MockFile) {
      const entry = state.files.get(this.uri);
      if (!entry?.exists) throw new Error('source missing');
      state.files.set(destination.uri, { ...entry, exists: true });
      entry.exists = false;
      if (state.moveThrowsAfterWrite) throw new Error('move response lost after destination write');
      this.uri = destination.uri;
    }
    async arrayBuffer() {
      const bytes = state.files.get(this.uri)?.bytes ?? new Uint8Array();
      return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    }
    async text() { await state.textGate; return Buffer.from(await this.arrayBuffer()).toString(); }
    async base64() { return Buffer.from(await this.arrayBuffer()).toString('base64'); }
    create() {
      state.files.set(this.uri, { ...state.files.get(this.uri), bytes: new Uint8Array(), exists: true });
    }
    write(content: Uint8Array) {
      state.files.set(this.uri, {
        ...state.files.get(this.uri),
        bytes: new Uint8Array(content),
        exists: true,
      });
    }
  }

  class MockDirectory {
    uri: string;

    constructor(...parts: Array<string | { uri: string }>) {
      this.uri = joinedURI(parts);
    }

    get exists() { return state.directories.has(this.uri); }
    create() { state.directories.add(this.uri); }
    list() {
      const prefix = `${this.uri}/`;
      return [...state.files.entries()]
        .filter(([uri, entry]) => entry.exists && uri.startsWith(prefix) && !uri.slice(prefix.length).includes('/'))
        .map(([uri]) => new MockFile(uri));
    }
    delete() {
      for (const [uri, entry] of state.files) {
        if (uri.startsWith(`${this.uri}/`) && !entry.deleteFails) entry.exists = false;
      }
      if (![...state.files.entries()].some(([uri, entry]) => uri.startsWith(`${this.uri}/`) && entry.exists)) {
        state.directories.delete(this.uri);
      }
    }
  }

  return {
    File: MockFile,
    Directory: MockDirectory,
    Paths: { cache: { uri: 'file:///cache' } },
  };
});

vi.mock('expo-crypto', () => ({
  randomUUID: () => {
    const value = state.uuids.shift();
    if (!value) throw new Error('unexpected UUID mint');
    return value;
  },
}));

vi.mock('expo-document-picker', () => ({
  getDocumentAsync: async () => { await state.documentResultGate; return state.documentResult; },
}));

vi.mock('expo-image-picker', () => ({
  CameraType: { back: 'back' },
  requestCameraPermissionsAsync: async () => ({ granted: true, canAskAgain: true }),
  launchCameraAsync: async () => { await state.cameraResultGate; return state.cameraResult; },
  launchImageLibraryAsync: async () => state.cameraResult,
  getPendingResultAsync: state.pendingResult,
}));

vi.mock('expo-image-manipulator', () => ({
  ImageManipulator: { manipulate: state.manipulate },
  SaveFormat: { JPEG: 'jpeg' },
}));

vi.mock('expo-sharing', () => ({
  isAvailableAsync: async () => true,
  shareAsync: state.share,
}));

import { startSignOutLimit } from './signOutLimit';
import { nativeCatalogLabel } from '../lib/nativeUiCopy';
import { signOutFilesMessage } from './signOutFailure';
import * as attachmentService from './attachments';
import { coverShares } from '../lib/coveredShares';
import { openMobileEvidenceLogFile } from './payProofLog';
import { downloadAdminApproval } from './adminApprovalDownload';
import { adminApprovalText } from '../lib/adminApprovalCopy';
import { diagnosticReason, readLifecycleDiagnostics, resetLifecycleDiagnostics, setLifecycleDiagnosticsSink } from './lifecycleDiagnostics';

const DOCUMENT_UUID = '11111111-1111-4111-8111-111111111111';
const RAW_CAMERA_UUID = '22222222-2222-4222-8222-222222222222';
const SANITIZED_CAMERA_UUID = '33333333-3333-4333-8333-333333333333';
const VIEWER_UUID = '44444444-4444-4444-8444-444444444444';
const ATTACHMENT_CACHE = 'file:///cache/ug-attachment-cache-v1';

beforeEach(() => {
  resetLifecycleDiagnostics();
  setLifecycleDiagnosticsSink(() => undefined);
  state.client = null;
  state.files.clear();
  state.directories.clear();
  state.directories.add('file:///cache');
  state.directories.add('file:///cache/DocumentPicker');
  state.directories.add('file:///cache/ImageManipulator');
  state.directories.add('file:///cache/ImagePicker');
  state.uuids.length = 0;
  state.documentResult = null;
  state.documentResultGate = null;
  state.textGate = null;
  state.cameraResult = null;
  state.cameraResultGate = null;
  state.pendingResult.mockReset().mockResolvedValue(null);
  state.manipulate.mockReset();
  state.share.mockReset();
  state.moveThrowsAfterWrite = false;
  state.deleteError = null;
  state.fetchImpl.mockReset().mockImplementation(async (input: string) => (
    input.includes('/api/private-files')
      ? new Response(JSON.stringify({ fileId: '55555555-5555-4555-8555-555555555555', status: 'clean' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
      : new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: {
        'Content-Type': 'application/pdf', 'X-Sensitive-Total-Bytes': '3', 'X-Sensitive-Data-Version': 'synthetic-version',
      } })
  ));
  vi.stubGlobal('fetch', state.fetchImpl);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('attachment cache lifecycle', () => {
  it.each(['unlock', 'sign out', 'revoked file', 'lost role', 'stale cleanup'])('keeps pay proof private until %s and releases the cache for sign-out', async exit => {
    const session = { access_token: 'member-access-token', user: { id: 'user' } };
    const writer = stubSessionWriter(() => ({ auth: { getSession: async () => ({ data: { session } }) } }), 'user');
    state.uuids.push(VIEWER_UUID);
    const uri = `${ATTACHMENT_CACHE}/${VIEWER_UUID}.pdf`;
    const result = openMobileEvidenceLogFile(writer, {
      id: DOCUMENT_UUID, entryId: RAW_CAMERA_UUID, filename: 'proof.pdf', mimeType: 'application/pdf',
      sizeBytes: 3, createdAt: '', confirmedAt: null,
    }).then(() => 'shared', () => 'cancelled');
    coverShares(true, false, undefined);
    try {
      await vi.waitFor(() => expect(state.files.get(uri)?.exists).toBe(true));
      expect(state.share).not.toHaveBeenCalled();
      if (exit === 'sign out') await attachmentService.purgeAttachmentCacheForSignOut();
      if (exit === 'stale cleanup') await attachmentService.purgeAttachmentCacheForSessionLoss(() => false);
      if (exit === 'revoked file') state.fetchImpl.mockResolvedValueOnce(new Response(null, { status: 403 }));
      coverShares(false, false, exit === 'lost role' ? 'member' : '');
      const allowed = exit === 'unlock' || exit === 'stale cleanup';
      expect(await result).toBe(allowed ? 'shared' : 'cancelled');
      expect(state.share).toHaveBeenCalledTimes(allowed ? 1 : 0);
      expect(state.files.get(uri)?.exists).toBe(false);
      await attachmentService.purgeAttachmentCacheForSignOut();
    } finally { coverShares(false, true, ''); }
  });

  it.each([true, false])('removes picker and crop files even when decoding fails (valid: %s)', async (valid) => {
    const raw = 'file:///cache/ImagePicker/photo.jpg';
    const crop = 'file:///cache/ImageManipulator/crop.jpg';
    const jpeg = new Uint8Array(readFileSync(new URL('./fixtures/ios-uikit-blank-64.jpg', import.meta.url)));
    state.files.set(raw, { bytes: jpeg, exists: true });
    state.files.set(crop, { bytes: valid ? jpeg : new Uint8Array([1, 2]), exists: true });
    state.cameraResult = { canceled: false, assets: [{ uri: raw }] };
    const resize = vi.fn(() => ({ renderAsync: async () => ({ saveAsync: async () => ({ uri: crop }) }) }));
    state.manipulate.mockImplementation(() => ({ resize }));
    if (valid) {
      const payload = await attachmentService.pickProfilePhoto();
      const bytes = Buffer.from(payload!, 'base64');
      expect(bytes.length).toBeLessThan(jpeg.length);
      expect(bytes.includes('Exif')).toBe(false);
      expect(resize).toHaveBeenCalledWith({ width: 512, height: 512 });
    } else {
      await expect(attachmentService.pickProfilePhoto()).rejects.toThrow();
    }
    expect(state.files.get(raw)?.exists).toBe(false);
    expect(state.files.get(crop)?.exists).toBe(false);
    expect(state.fetchImpl).not.toHaveBeenCalled();
  });

  it('keeps a task picker result through protected-child teardown and transfers it after fresh target authorization', async () => {
    const sourceURI = 'file:///cache/DocumentPicker/task-document.txt';
    state.files.set(sourceURI, { bytes: new Uint8Array([1, 2, 3]), exists: true });
    state.uuids.push(DOCUMENT_UUID);
    state.documentResult = { canceled: false, assets: [{ uri: sourceURI, name: 'task-document.txt', mimeType: 'text/plain', size: 3 }] };
    let finishPicker: () => void = () => { throw new Error('picker gate missing'); };
    state.documentResultGate = new Promise<void>((resolve) => { finishPicker = resolve; });
    const owner = new TaskDocumentHandoff<attachmentService.AttachmentCandidate>(attachmentService.cleanupAttachmentCandidate);
    owner.observe('account:session', 'chapter', 'authorized');
    owner.authorizeTasks(['task']);
    owner.setQuery('exact task'); owner.setOpen('task', true);
    const selection = owner.choose('task', () => attachmentService.pickAuthorizedDocument());
    // Foreground bootstrap removes the original AttachmentPanel; its local
    // generation must remain invalid, even though the route owns this picker.
    const previousPanel = new attachmentService.AttachmentSelectionLifecycle();
    const previousGeneration = previousPanel.capture(); previousPanel.invalidate();
    expect(previousPanel.capture()).not.toBe(previousGeneration);
    owner.observe('account:session', null, 'checking');
    finishPicker(); await selection;
    expect(owner.getSnapshot().pending).toBeNull();
    expect(await attachmentService.purgeAttachmentCache()).toBe(false);
    expect(state.files.get(`${ATTACHMENT_CACHE}/${DOCUMENT_UUID}.txt`)?.exists).toBe(true);
    owner.observe('account:session', 'chapter', 'authorized'); owner.authorizeTasks(['task']);
    const candidate = owner.getSnapshot().pending?.candidate;
    expect(candidate).toBeTruthy();
    if (!candidate) throw new Error('authorized candidate missing');
    expect(owner.take('task', candidate)).toBe(true);
    const resumedPanel = new attachmentService.AttachmentSelectionLifecycle();
    resumedPanel.updateTarget({ kind: 'task', id: 'task' });
    const stage = vi.fn(async () => attachmentService.readStagedTextPreview(candidate));
    expect((await resumedPanel.consume(resumedPanel.capture(), candidate, stage)).status).toBe('uploaded');
    expect(stage).toHaveBeenCalledOnce();
    expect(state.fetchImpl).not.toHaveBeenCalled(); // Review did not upload.
    await attachmentService.cleanupAttachmentCandidate(candidate);
    owner.dispose();
    expect(state.files.get(`${ATTACHMENT_CACHE}/${DOCUMENT_UUID}.txt`)?.exists).toBe(false);
  });

  it.each(['transfer', 'sign-out', 'session-loss', 'stale-sign-out'])('retains a pending camera result across foreground cleanup and handles %s safely', async (ending) => {
    const rawURI = 'file:///cache/ImagePicker/blank-paper.jpg';
    const renderedURI = 'file:///cache/ImageManipulator/blank-paper.jpg';
    state.files.set(rawURI, { bytes: new Uint8Array([1, 2, 3]), exists: true });
    state.files.set(renderedURI, { bytes: new Uint8Array(readFileSync(new URL('./fixtures/ios-uikit-blank-64.jpg', import.meta.url))), exists: true });
    state.uuids.push(RAW_CAMERA_UUID, SANITIZED_CAMERA_UUID);
    state.cameraResult = { canceled: false, assets: [{ uri: rawURI }] };
    state.manipulate.mockImplementation(() => ({ renderAsync: async () => ({ width: 64, height: 64,
      saveAsync: async () => ({ uri: renderedURI }) }) }));
    let finish: () => void = () => { throw new Error('camera gate missing'); };
    state.cameraResultGate = new Promise<void>((resolve) => { finish = resolve; });
    const owner = new TaskDocumentHandoff<attachmentService.AttachmentCandidate>(attachmentService.cleanupAttachmentCandidate);
    const unregister = registerTaskAttachmentOwner(owner);
    try {
      owner.observe('account:session', 'chapter', 'authorized'); owner.authorizeTasks(['task']);
      owner.setOpen('task', true);
      const selection = owner.choose('task', async (onPhase) => {
        const result = await attachmentService.captureAuthorizedScan({ onPhase });
        return result.status === 'selected' ? result.candidate : null;
      }, 'scan');
      owner.observe('account:session', null, 'checking');
      // The native producer is pending. Foreground cleanup may not steal it.
      expect(await attachmentService.purgeAttachmentCache()).toBe(false);
      expect(state.files.get(rawURI)?.exists).toBe(true);
      expect(state.pendingResult).not.toHaveBeenCalled();
      finish(); await selection;
      const retainedURI = `${ATTACHMENT_CACHE}/${SANITIZED_CAMERA_UUID}.jpg`;
      expect(owner.getSnapshot().pending).toBeNull();
      expect(await attachmentService.purgeAttachmentCache()).toBe(false);
      expect(state.files.get(retainedURI)?.exists).toBe(true);
      if (ending === 'sign-out') {
        await expect(attachmentService.purgeAttachmentCacheForSignOut()).resolves.toBeUndefined();
      } else if (ending === 'session-loss') {
        await expect(attachmentService.purgeAttachmentCacheForSessionLoss(() => true)).resolves.toBe(true);
      } else {
        if (ending === 'stale-sign-out') {
          await expect(attachmentService.purgeAttachmentCacheForSignOut(() => false)).rejects.toMatchObject({ code: 'authorization' });
          expect(state.files.get(retainedURI)?.exists).toBe(true);
        }
        owner.observe('account:session', 'chapter', 'authorized'); owner.authorizeTasks(['task']);
        const selected = owner.getSnapshot().pending?.candidate;
        expect(owner.getSnapshot().pending?.kind).toBe('scan');
        if (!selected) throw new Error('camera result missing');
        expect(owner.take('task', selected)).toBe(true);
        await attachmentService.cleanupAttachmentCandidate(selected);
      }
      expect(state.files.get(retainedURI)?.exists).toBe(false);
      expect(state.fetchImpl).not.toHaveBeenCalled();
    } finally { await owner.releaseForSessionEnd('session-loss'); unregister(); }
  });

  it('keeps the used-copy notice after dismissal and retries only the failed file deletion', async () => {
    const rpc = vi.fn(async () => ({ data: { csv: 'name' } }));
    const requestedBy = 'requester';
    state.client = { rpc: stoppableRpc(rpc), auth: { getSession: async () => ({ data: { session: { user: { id: requestedBy } } } }) } };
    const writer = stubSessionWriter(() => state.client, requestedBy);
    const expiresAt = new Date(Date.now() + 900000).toISOString();
    state.uuids.push(VIEWER_UUID);
    state.share.mockResolvedValueOnce(undefined);
    state.deleteError = Object.assign(new Error('private native file path'), { code: 'EACCES' });
    const receipt = await downloadAdminApproval(writer, {
      id: 'request', kind: 'full_export', status: 'used', requestedBy,
      requestedAt: new Date().toISOString(), expiresAt, downloadExpiresAt: expiresAt,
      exportKind: 'member_directory_csv', decidedBy: null, targetUserId: null, chapterId: null,
      inviteEmail: null, inviteName: null, unitId: null, locale: null, domains: null,
      format: null, from: null, to: null,
    }, 'en', 'UTC', 'Save', () => true);
    expect(adminApprovalText('en')(receipt)).toContain('one-time copy was used and is no longer available');
    expect(adminApprovalText('es')(receipt)).toContain('ya se usó y no está disponible');
    expect(readLifecycleDiagnostics()).toContainEqual(expect.objectContaining({
      scope: 'attachment-cache', step: 'cache-purge-failed', outcome: 'cache-entry-delete', reason: 'permission-denied',
    }));
    const uri = `${ATTACHMENT_CACHE}/${VIEWER_UUID}.csv`;
    expect(state.files.get(uri)?.exists).toBe(true);
    state.deleteError = null;
    // Hide the directory from the sweep: only the queued URI can remove this file.
    state.directories.delete(ATTACHMENT_CACHE);
    expect(await attachmentService.purgeAttachmentCache()).toBe(true);
    expect(state.files.get(uri)?.exists).toBe(false);
    expect(rpc).toHaveBeenCalledExactlyOnceWith('download_admin_approval_export', { p_request_id: 'request' });
    expect(state.share).toHaveBeenCalledOnce();
  });

  it('keeps JSON for an approved export without allowing JSON attachments', async () => {
    state.uuids.push(VIEWER_UUID, DOCUMENT_UUID);
    const approved = await attachmentService.createAdminExportCacheFile('json');
    const ordinary = await attachmentService.createOpaqueAttachmentCacheFile('export.json');
    expect(approved.uri).toBe(`${ATTACHMENT_CACHE}/${VIEWER_UUID}.json`);
    expect(ordinary.uri).toBe(`${ATTACHMENT_CACHE}/${DOCUMENT_UUID}.bin`);
    expect(attachmentService.ALLOWED_ATTACHMENT_MIME_TYPES).not.toContain('application/json');
    await attachmentService.cleanupLocalURI(approved.uri);
    await attachmentService.cleanupLocalURI(ordinary.uri);
  });

  it('relocates a picked document to a dedicated opaque cache path', async () => {
    const sourceURI = 'file:///cache/DocumentPicker/member-private-filename.pdf';
    state.files.set(sourceURI, { bytes: new Uint8Array([1, 2, 3]), exists: true });
    state.uuids.push(DOCUMENT_UUID);
    state.documentResult = {
      canceled: false,
      assets: [{
        uri: sourceURI,
        name: 'member-private-filename.pdf',
        mimeType: 'application/pdf',
        size: 3,
        lastModified: 0,
      }],
    };

    const candidate = await attachmentService.pickAuthorizedDocument();

    expect(candidate).toMatchObject({
      uri: `${ATTACHMENT_CACHE}/${DOCUMENT_UUID}.pdf`,
      filename: 'member-private-filename.pdf',
    });
    expect(candidate?.uri).not.toContain('member-private-filename');
    expect(state.files.get(sourceURI)?.exists).toBe(false);
    await attachmentService.cleanupAttachmentCandidate(candidate);
  });

  it('removes both possible paths when a relocation response is lost after writing the destination', async () => {
    const sourceURI = 'file:///cache/DocumentPicker/relocation-response-loss.pdf';
    const destinationURI = `${ATTACHMENT_CACHE}/${DOCUMENT_UUID}.pdf`;
    state.files.set(sourceURI, { bytes: new Uint8Array([1, 2, 3]), exists: true });
    state.uuids.push(DOCUMENT_UUID);
    state.moveThrowsAfterWrite = true;
    state.documentResult = {
      canceled: false,
      assets: [{
        uri: sourceURI,
        name: 'relocation-response-loss.pdf',
        mimeType: 'application/pdf',
        size: 3,
        lastModified: 0,
      }],
    };

    await expect(attachmentService.pickAuthorizedDocument()).rejects.toMatchObject({ code: 'cleanup' });
    expect(state.files.get(sourceURI)?.exists).toBe(false);
    expect(state.files.get(destinationURI)?.exists).toBe(false);
  });

  it('relocates camera raw and sanitized output before returning the candidate', async () => {
    const rawURI = 'file:///cache/ImagePicker/camera-secret.jpg';
    const manipulatedURI = 'file:///cache/ImageManipulator/render-secret.jpg';
    state.files.set(rawURI, { bytes: new Uint8Array([1, 2, 3, 4]), exists: true });
    state.files.set(manipulatedURI, { bytes: new Uint8Array(readFileSync(new URL('./fixtures/ios-uikit-blank-64.jpg', import.meta.url))), exists: true });
    state.uuids.push(RAW_CAMERA_UUID, SANITIZED_CAMERA_UUID);
    state.cameraResult = { canceled: false, assets: [{ uri: rawURI }] };
    state.manipulate.mockImplementation((uri: string) => ({
      renderAsync: async () => ({
        width: 64, height: 64,
        saveAsync: async () => {
          expect(uri).toBe(`${ATTACHMENT_CACHE}/${RAW_CAMERA_UUID}.jpg`);
          return { uri: manipulatedURI };
        },
      }),
    }));

    const result = await attachmentService.captureAuthorizedScan();

    expect(result).toMatchObject({
      status: 'selected',
      candidate: { uri: `${ATTACHMENT_CACHE}/${SANITIZED_CAMERA_UUID}.jpg` },
    });
    expect(state.files.get(rawURI)?.exists).toBe(false);
    expect(state.files.get(manipulatedURI)?.exists).toBe(false);
    if (result.status === 'selected') {
      await expect(inspectPrivateFileBytes(state.files.get(result.candidate.uri)!.bytes, {
        filename: result.candidate.filename, mimeType: result.candidate.mimeType, expectedSize: result.candidate.sizeBytes,
      })).resolves.toMatchObject({ profile: 'structure-only' });
      await attachmentService.cleanupAttachmentCandidate(result.candidate);
    }
  });

  it('downloads viewer bytes only to the dedicated opaque cache directory', async () => {
    const query = {} as Record<string, ReturnType<typeof vi.fn>>;
    query.select = vi.fn(() => query);
    query.eq = vi.fn(() => query);
    query.maybeSingle = vi.fn().mockResolvedValue({
      data: {
        id: '55555555-5555-4555-8555-555555555555',
        case_id: '66666666-6666-4666-8666-666666666666',
        bucket_id: 'case-files',
        object_name: 'private/server-object.pdf',
        filename: 'member-private-filename.pdf',
        mime_type: 'application/pdf',
        size_bytes: 3,
        created_at: '2026-09-03T20:00:00Z',
      },
      error: null,
    });
    state.uuids.push(VIEWER_UUID);
    state.share.mockImplementation(async (uri: string) => {
      expect(state.files.get(uri)).toMatchObject({ bytes: new Uint8Array([1, 2, 3]), exists: true });
    });
    state.client = {
      auth: {
        getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'user' } }, error: null }),
        getSession: vi.fn().mockResolvedValue({
          data: { session: { access_token: 'member-access-token', user: { id: 'user' } } },
          error: null,
        }),
      },
      from: vi.fn(() => query),
      // #15959: the entry in the member's access history comes before the bytes.
      rpc: vi.fn().mockResolvedValue({ data: { ok: true, recorded: true }, error: null }),
      storage: { from: vi.fn() },
    };

    await attachmentService.openAuthorizedAttachment(
      { kind: 'case', id: '66666666-6666-4666-8666-666666666666' },
      '55555555-5555-4555-8555-555555555555',
      stubSessionWriter(() => state.client, 'user'),
      'Open authorized attachment',
    );

    expect(state.share).toHaveBeenCalledWith(`${ATTACHMENT_CACHE}/${VIEWER_UUID}.pdf`, expect.any(Object));
    // The authenticated document read writes into the same cache directory the
    // purge sweeps, so a viewer copy is never left somewhere unswept.
    expect([...state.files.keys()]).toEqual([`${ATTACHMENT_CACHE}/${VIEWER_UUID}.pdf`]);
    expect(state.files.get(`${ATTACHMENT_CACHE}/${VIEWER_UUID}.pdf`)?.exists).toBe(false);
    expect(state.fetchImpl).toHaveBeenCalledWith(
      'https://sample.unionground.example/api/sensitive-case-files',
      expect.objectContaining({ method: 'POST', headers: {
        'Content-Type': 'application/json', Authorization: 'Bearer member-access-token',
      }, body: JSON.stringify({ action: 'read', fileId: '55555555-5555-4555-8555-555555555555' }) }),
    );
  });

  it('purges a viewer download that outlived its session instead of leaving it opened', async () => {
    const leftover = `${ATTACHMENT_CACHE}/${VIEWER_UUID}.pdf`;
    state.directories.add(ATTACHMENT_CACHE);
    state.files.set(leftover, { bytes: new Uint8Array([1, 2, 3]), exists: true });

    await expect(attachmentService.purgeAttachmentCache()).resolves.toBe(true);
    expect(state.files.get(leftover)?.exists).toBe(false);
  });

  it('discovers a failed deletion from disk after a simulated process restart', async () => {
    const leftover = `${ATTACHMENT_CACHE}/77777777-7777-4777-8777-777777777777.pdf`;
    const pickerLeftover = 'file:///cache/DocumentPicker/provider-copy.pdf';
    const manipulatorLeftover = 'file:///cache/ImageManipulator/rendered-copy.jpg';
    const cameraLeftover = 'file:///cache/ImagePicker/camera-copy.jpg';
    state.directories.add(ATTACHMENT_CACHE);
    state.files.set(leftover, { bytes: new Uint8Array([1]), exists: true, deleteFails: true });
    state.files.set(pickerLeftover, { bytes: new Uint8Array([1]), exists: true });
    state.files.set(manipulatorLeftover, { bytes: new Uint8Array([1]), exists: true });
    state.files.set(cameraLeftover, { bytes: new Uint8Array([1]), exists: true });
    const firstPurge = (attachmentService as unknown as {
      purgeAttachmentCache?: () => Promise<boolean>;
    }).purgeAttachmentCache;

    expect(typeof firstPurge).toBe('function');
    if (!firstPurge) return;
    await expect(firstPurge()).resolves.toBe(false);
    expect(state.files.get(leftover)?.exists).toBe(true);
    expect(state.files.get(pickerLeftover)?.exists).toBe(false);
    expect(state.files.get(manipulatorLeftover)?.exists).toBe(false);
    expect(state.files.get(cameraLeftover)?.exists).toBe(false);

    const entry = state.files.get(leftover);
    if (entry) entry.deleteFails = false;
    vi.resetModules();
    const restarted = await import('./attachments');
    await expect(restarted.purgeAttachmentCache()).resolves.toBe(true);
    expect(state.files.get(leftover)?.exists).toBe(false);
  });

  it.each(['return', 'another file', 'changed owner', 'changed campaign', 'changed roles', 'task removed', 'session loss', 'close panel', 'locked removal'])(
    'protects a named task selection through refused sign-out: %s', async (ending) => {
      async function pick(uuid: string) {
        const uri = `file:///cache/DocumentPicker/${uuid}.txt`;
        state.files.set(uri, { bytes: new Uint8Array([65]), exists: true });
        state.uuids.push(uuid);
        state.documentResult = { canceled: false, assets: [{ uri, name: 'note.txt', mimeType: 'text/plain', size: 1 }] };
        const file = await attachmentService.pickAuthorizedDocument();
        if (!file) throw new Error('document missing');
        return file;
      }
      const owner = new TaskDocumentHandoff<attachmentService.AttachmentCandidate, HeldStagedSelection>(attachmentService.cleanupAttachmentCandidate);
      const candidate = await pick(DOCUMENT_UUID);
      const other = ending === 'another file' ? await pick(VIEWER_UUID) : null;
      const unregister = registerTaskAttachmentOwner(owner);
      try {
        owner.observe('account:session', 'org:chapter', 'authorized', 'steward');
        owner.authorizeTasks(['task']);
        owner.setOpen('task', true);
        owner.observe('account:session', null, 'checking');
        const held: HeldStagedSelection = {
          selection: { targetKey: 'task:task', kind: 'document', candidate, extension: '.txt', converted: false, preview: null },
          stem: 'August agenda',
        };
        expect(owner.hold('task', candidate, held)).toBe(true);
        await expect(attachmentService.purgeAttachmentCacheForSignOut()).rejects.toMatchObject({ code: 'cleanup' });
        expect(state.files.get(candidate.uri)?.exists).toBe(true);
        expect(owner.restore('task')).toBeNull();
        if (ending === 'locked removal') {
          expect(captureLockedTaskRemoval('other:login')).toBeNull();
          const remove = captureLockedTaskRemoval('account:session');
          if (!remove) throw new Error('missing locked removal');
          state.deleteError = new Error('cannot delete');
          await expect(remove(() => true)).rejects.toMatchObject({ code: 'cleanup' });
          state.deleteError = null;
          await expect(attachmentService.purgeAttachmentCache()).resolves.toBe(false);
          await expect(attachmentService.purgeAttachmentCacheForSignOut()).rejects.toMatchObject({ code: 'cleanup' });
          expect(state.files.get(candidate.uri)?.exists).toBe(true);
          await expect(remove(() => true)).resolves.toBe(true);
          expect(state.files.get(candidate.uri)?.exists).toBe(false);
          await expect(remove(() => true)).resolves.toBe(false);
        }
        if (other) {
          expect(state.files.get(other.uri)?.exists).toBe(true);
          await attachmentService.cleanupAttachmentCandidate(other);
        }
        if (ending === 'session loss') {
          await expect(attachmentService.purgeAttachmentCacheForSessionLoss(() => true)).resolves.toBe(true);
        }
        owner.observe(ending === 'changed owner' ? 'other:session' : 'account:session',
          ending === 'changed campaign' ? 'org:other' : 'org:chapter', 'authorized',
          ending === 'changed roles' ? 'member' : 'steward');
        expect(owner.restore('task')).toBeNull();
        owner.authorizeTasks(ending === 'task removed' ? [] : ['task']);
        if (ending === 'close panel') owner.setOpen('task', false);
        if (ending === 'return' || other) {
          expect(owner.getSnapshot().openTaskIDs).toEqual(['task']);
          expect(owner.restore('task')).toBe(held);
          await attachmentService.cleanupAttachmentCandidate(candidate);
        }
        expect(owner.restore('task')).toBeNull();
        await expect(attachmentService.purgeAttachmentCacheForSignOut()).resolves.toBeUndefined();
        expect(state.files.get(candidate.uri)?.exists).toBe(false);
        expect(state.fetchImpl).not.toHaveBeenCalled();
      } finally {
        unregister();
        await owner.releaseForSessionEnd('session-loss');
        await attachmentService.cleanupAttachmentCandidate(candidate);
        await attachmentService.cleanupAttachmentCandidate(other);
      }
    },
  );

  it('refuses sign-out purge while a staged candidate is active', async () => {
    const sourceURI = 'file:///cache/DocumentPicker/active.pdf';
    state.files.set(sourceURI, { bytes: new Uint8Array([1, 2, 3]), exists: true });
    state.uuids.push(DOCUMENT_UUID);
    state.documentResult = {
      canceled: false,
      assets: [{ uri: sourceURI, name: 'active.pdf', mimeType: 'application/pdf', size: 3, lastModified: 0 }],
    };
    const candidate = await attachmentService.pickAuthorizedDocument();
    const purgeForSignOut = (attachmentService as unknown as {
      purgeAttachmentCacheForSignOut?: () => Promise<void>;
    }).purgeAttachmentCacheForSignOut;

    expect(typeof purgeForSignOut).toBe('function');
    if (!purgeForSignOut) return;
    await expect(purgeForSignOut()).rejects.toMatchObject({ code: 'cleanup' });
    expect(state.files.get(candidate?.uri ?? '')?.exists).toBe(true);

    await attachmentService.cleanupAttachmentCandidate(candidate);
    await expect(purgeForSignOut()).resolves.toBeUndefined();
  });

  it('consumes Android one-shot camera recovery while account cleanup is still current', async () => {
    const interruptedURI = 'file:///cache/ImagePicker/interrupted-private.jpg';
    state.pendingResult.mockResolvedValueOnce({
      canceled: false,
      assets: [{ uri: interruptedURI }],
    });
    const purgeForSignOut = (attachmentService as unknown as {
      purgeAttachmentCacheForSignOut?: (isCurrent?: () => boolean) => Promise<void>;
    }).purgeAttachmentCacheForSignOut;
    expect(typeof purgeForSignOut).toBe('function');
    if (!purgeForSignOut) return;

    await expect(purgeForSignOut(() => true)).resolves.toBeUndefined();
    expect(state.pendingResult).toHaveBeenCalledOnce();
  });
});

// The original native exception must survive as a safe reason before the
// purge replaces it with its fail-closed cleanup refusal.
describe('sign-out purge diagnosis', () => {
  it.each(['rejected', 'stalled', 'undeletable'])('explains a %s cache step without guessing what failed', async (mode) => {
    vi.useFakeTimers();
    let finish = () => undefined as void;
    const uri = 'file:///cache/ImagePicker/leftover.jpg';
    if (mode === 'rejected') state.pendingResult.mockRejectedValueOnce(new Error('camera unavailable'));
    if (mode === 'stalled') state.pendingResult.mockReturnValueOnce(new Promise<null>(resolve => { finish = () => resolve(null); }));
    if (mode === 'undeletable') state.files.set(uri, { bytes: new Uint8Array([1]), exists: true, deleteFails: true });
    try {
      const attempt = startSignOutLimit().wait(() => attachmentService.purgeAttachmentCacheForSignOut())
        .then(() => 'unexpected success', (error: unknown) => signOutFilesMessage('purge-attachment-cache', error));
      await vi.advanceTimersByTimeAsync(21000);
      const en = await attempt, es = nativeCatalogLabel('es', en);
      expect(en).toContain('still signed in');
      expect(es).toContain('sesión sigue abierta');
      if (mode === 'undeletable') {
        expect(en).toContain('could not be deleted');
        expect(es).toMatch(/eliminar|borrar/u);
      } else {
        expect(state.pendingResult).toHaveBeenCalledOnce();
        expect(en).toMatch(/check.*did not finish.*Sign out again.*close the app completely/u);
        expect(es).toMatch(/no se completó.*[Vv]uelve a cerrar sesión.*cierra la aplicación por completo/u);
      }
    } finally {
      finish();
      vi.useRealTimers();
      state.files.delete(uri);
      await attachmentService.purgeAttachmentCacheForSignOut();
    }
  });

  // r3a5, r4a1 (#16989): none of these has a Send or a Discard yet, so that advice could not be followed.
  describe.each<'en' | 'es'>(['en', 'es'])('a file the phone is still busy with (%s)', (language) => {
    const jpeg = new Uint8Array(readFileSync(new URL('./fixtures/ios-uikit-blank-64.jpg', import.meta.url)));
    const says = async () => nativeCatalogLabel(language, signOutFilesMessage('purge-attachment-cache',
      await attachmentService.purgeAttachmentCacheForSignOut().then(() => { throw new Error('It went through.'); }, (error: unknown) => error)));
    const sendOrDiscard = language === 'es' ? /Envíalo o descártalo/u : /Send it or discard it/u;
    const waits = language === 'es' ? /espera a que termine y luego cierra sesión/u : /wait until it is done, then sign out/u;
    const left = () => [...state.files].filter(([, entry]) => entry.exists).map(([uri]) => uri);
    function picked(name: string, mimeType: string, bytes: Uint8Array) {
      const uri = `file:///cache/DocumentPicker/${name}`;
      state.files.set(uri, { bytes, exists: true });
      state.documentResult = { canceled: false, assets: [{ uri, name, mimeType, size: bytes.byteLength, lastModified: 0 }] };
    }
    // The converter's answer is held; its copy appears with it.
    function heldConversion(held: Promise<void>, input: string) {
      const output = 'file:///cache/ImageManipulator/output.jpg';
      state.files.set(input, { bytes: jpeg, exists: true });
      const renderAsync = async () => {
        await held;
        return { width: 64, height: 64, saveAsync: async () => { state.files.set(output, { bytes: jpeg, exists: true }); return { uri: output }; } };
      };
      state.manipulate.mockImplementation(() => ({ renderAsync, resize: () => ({ renderAsync }) }));
    }
    const KINDS: [string, (held: Promise<void>) => () => Promise<unknown>][] = [
      ['the file window is open', (held) => { state.documentResultGate = held; state.documentResult = { canceled: true, assets: null }; return () => attachmentService.pickAuthorizedDocument(); }],
      ['a CSV is being read', (held) => { state.textGate = held; state.uuids.push(DOCUMENT_UUID); picked('members.csv', 'text/csv', new Uint8Array([78])); return () => attachmentService.pickImportCsv(1024); }],
      ['a profile photo is being converted', (held) => {
        const uri = 'file:///cache/ImagePicker/photo.jpg';
        heldConversion(held, uri); state.cameraResult = { canceled: false, assets: [{ uri }] };
        return () => attachmentService.pickProfilePhoto();
      }],
      ['a chosen photo is being converted', (held) => {
        const uri = 'file:///cache/DocumentPicker/photo.heic';
        state.uuids.push(RAW_CAMERA_UUID, SANITIZED_CAMERA_UUID); heldConversion(held, uri); picked('photo.heic', 'image/heic', jpeg);
        return () => attachmentService.pickAuthorizedDocument();
      }],
      ['a scan is being prepared', (held) => {
        const uri = 'file:///cache/ImagePicker/scan.jpg';
        state.uuids.push(RAW_CAMERA_UUID, SANITIZED_CAMERA_UUID); heldConversion(held, uri); state.cameraResult = { canceled: false, assets: [{ uri }] };
        return () => attachmentService.captureAuthorizedScan();
      }],
    ];
    const settle = () => new Promise<void>((resolve) => { setTimeout(resolve, 5); });
    it.each(KINDS)('says to wait while %s, and names the file once it can be sent or discarded', async (_what, prepare) => {
      let release = () => undefined as void;
      const held = new Promise<void>((resolve) => { release = resolve; });
      const running = prepare(held)();
      try {
        await settle();
        const words = await says();
        expect(words).toMatch(waits);
        expect(words).not.toMatch(sendOrDiscard);
      } finally { release(); }
      const result = await running as { uri?: string; candidate?: { uri: string } } | string | null;
      const chosen = result && typeof result === 'object' ? result.candidate?.uri ?? result.uri : undefined;
      // A file that was chosen is kept and named; the copy of a CSV or a profile photo is gone already.
      expect(left()).toEqual(chosen ? [chosen] : []);
      if (chosen) {
        expect(await says()).toMatch(sendOrDiscard);
        expect(left()).toEqual([chosen]);
        await attachmentService.cleanupLocalURI(chosen);
      }
      await attachmentService.purgeAttachmentCacheForSignOut();
      expect(left()).toEqual([]);
    });
    it('names a file that is not sent also while the phone is busy with another one', async () => {
      state.uuids.push(VIEWER_UUID);
      const chosen = await attachmentService.createOpaqueAttachmentCacheFile('photo.jpg');
      chosen.write(new Uint8Array([1]));
      let release = () => undefined as void;
      state.textGate = new Promise<void>((resolve) => { release = resolve; });
      state.uuids.push(DOCUMENT_UUID);
      picked('members.csv', 'text/csv', new Uint8Array([78]));
      const reading = attachmentService.pickImportCsv(1024);
      try {
        await settle();
        expect(await says()).toMatch(sendOrDiscard);
      } finally { release(); await reading; }
      expect(left()).toEqual([chosen.uri]);
      await attachmentService.cleanupLocalURI(chosen.uri);
    });
  });

  it('records the originating pending camera exception without its private message', async () => {
    state.pendingResult.mockRejectedValueOnce(Object.assign(new Error('private file path'), { code: 'EACCES' }));
    await expect(attachmentService.purgeAttachmentCacheForSignOut()).rejects.toMatchObject({ code: 'cleanup' });
    expect(readLifecycleDiagnostics()).toContainEqual(expect.objectContaining({
      scope: 'attachment-cache', step: 'cache-purge-failed', outcome: 'pending-camera-result', reason: 'permission-denied',
    }));
    expect(JSON.stringify(readLifecycleDiagnostics())).not.toContain('private file path');
  });
});

it('records a recovered file deletion exception before cleanupLocalURI replaces it', async () => {
  const uri = 'file:///cache/recovered-document.pdf';
  state.files.set(uri, { bytes: new Uint8Array([1]), exists: true });
  state.pendingResult.mockResolvedValueOnce({ canceled: false, assets: [{ uri }] });
  state.deleteError = Object.assign(new Error('private native file path'), { code: 'EACCES' });
  try {
    await expect(attachmentService.purgeAttachmentCacheForSignOut()).rejects.toMatchObject({ code: 'cleanup' });
    expect(readLifecycleDiagnostics()).toContainEqual(expect.objectContaining({
      scope: 'attachment-cache', step: 'cache-purge-failed', outcome: 'cache-entry-delete', reason: 'permission-denied',
    }));
  } finally {
    state.deleteError = null;
    await attachmentService.purgeAttachmentCacheForSignOut();
  }
});

// Exercise real AttachmentError instances without loading native modules in the
// diagnostics-only suite.
it.each<['authorization' | 'cleanup', 'aborted' | 'io-failure']>([
  ['authorization', 'aborted'],
  ['cleanup', 'io-failure'],
])('classifies AttachmentError %s as %s', (code, reason) => {
  expect(diagnosticReason(new attachmentService.AttachmentError(code, 'private context'))).toBe(reason);
});

it('does not report a foreground session guard abort as a cache failure', async () => {
  await expect(attachmentService.purgeAttachmentCache(() => false)).rejects.toMatchObject({ code: 'authorization' });
  expect(readLifecycleDiagnostics()).toEqual([]);
});

it('does not report a session change during pending camera recovery as a cache failure', async () => {
  let current = true;
  state.pendingResult.mockImplementationOnce(async () => { current = false; return null; });
  await expect(attachmentService.purgeAttachmentCache(() => current)).rejects.toMatchObject({ code: 'authorization' });
  expect(readLifecycleDiagnostics()).toEqual([]);
});

it('records each native deletion failure once, including retained-cache retries', async () => {
  const uri = 'file:///cache/recovered-retry.pdf';
  state.files.set(uri, { bytes: new Uint8Array([1]), exists: true });
  state.pendingResult.mockResolvedValueOnce({ canceled: false, assets: [{ uri }] });
  state.deleteError = { name: 'CodedError', code: 'ERR_UNABLE_TO_DELETE' };
  try {
    for (let pass = 0; pass < 2; pass += 1) {
      resetLifecycleDiagnostics();
      await expect(attachmentService.purgeAttachmentCache()).resolves.toBe(false);
      expect(readLifecycleDiagnostics()).toEqual([expect.objectContaining({
        scope: 'attachment-cache', step: 'cache-purge-failed', outcome: 'cache-entry-delete', reason: 'io-failure',
      })]);
    }
  } finally {
    state.deleteError = null;
    await attachmentService.purgeAttachmentCache();
  }
});
