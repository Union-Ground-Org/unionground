import { afterEach, expect, it, vi } from 'vitest';
import { stoppableRpc, stubSessionWriter } from '../testing/stubSessionWriter';
import { READ_DEADLINE_MS, ReadDeadlineError } from '../lib/readDeadline';
import { adminApprovalText } from '../lib/adminApprovalCopy';
import { decideAdminApproval, requestAdminApproval, type ListedApproval } from './adminApprovals';
import { downloadAdminApproval } from './adminApprovalDownload';

const ports = vi.hoisted(() => ({
  write: vi.fn<(data: string | Uint8Array) => void>(), cleanupLocalURI: vi.fn(), shareAsync: vi.fn(), isAvailableAsync: vi.fn(async () => true),
}));
vi.mock('../lib/portalApiOrigin', async () => ({ resolvePortalApiOrigin: () => 'https://app.unionground.example' }));
vi.mock('./attachments', () => ({
  createAdminExportCacheFile: async () => ({ uri: 'cache:opaque', write: ports.write }),
  cleanupLocalURI: ports.cleanupLocalURI,
}));
vi.mock('expo-sharing', () => ports);

const rpc = vi.fn();
vi.mock('./supabase', () => ({ createCapturedSessionRpcClient: () => ({ rpc: stoppableRpc(async (...args: unknown[]): Promise<unknown> => rpc(...args)) }) }));
const writer = stubSessionWriter(() => ({
  rpc, auth: { getSession: async () => ({ data: { session: { user: { id: 'admin' }, access_token: 'fixture' } } }) },
}), 'admin');
const request: ListedApproval = {
  id: 'request', kind: 'invite_admin', status: 'pending', requestedBy: 'other', requestedByName: 'Ana',
  decidedBy: null, canDecide: true, canCancel: false, decisionHint: null, approvers: [],
  requestedAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 3600000).toISOString(),
  targetName: null, targetUserId: null, inviteName: 'Cam', inviteEmail: 'cam@example.invalid',
  locale: 'es', chapterId: 'north', unitId: 'shop', exportKind: null, domains: null, format: null, from: null,
  to: null, downloadExpiresAt: null,
};
afterEach(() => { vi.clearAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });

it.each(['en', 'es'] as const)('keeps names intact under the Local term in %s', language => {
  const text = adminApprovalText(language, 'Local');
  const fields = { name: 'Cam', place: 'Campaign Transit' };
  expect(text('grant_chapter_admin', fields)).toContain('Campaign Transit');
  expect(text('invite_admin', fields)).toContain('Campaign Transit');
  expect(text('existing')).toContain(language === 'es' ? 'Afiliaciones a campañas' : 'Local memberships');
});

it('retains a supplied organization grant key and returns the solo exception without a request', async () => {
  rpc.mockResolvedValue({ data: { required: false } });
  const grant = { kind: 'grant_organization_admin', targetUserId: 'cam' } as const;
  expect(await requestAdminApproval(writer, grant, 'key')).toEqual({ required: false });
  expect(rpc).toHaveBeenCalledWith('request_admin_approval', {
    p_kind: grant.kind, p_target_user: 'cam', p_chapter_id: null, p_details: {}, p_request_key: 'key',
  });
});

it.each(['invite_admin', 'reset_admin_mfa'] as const)('completes %s only for the actual decider in the starting session', async kind => {
  const post = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ accepted: true, removed: 1, notified: true }));
  vi.stubGlobal('fetch', post);
  const row = { ...request, kind, targetUserId: 'cam' };
  const approved = { ...row, status: 'approved', decidedBy: 'admin' };
  rpc.mockResolvedValueOnce({ data: { request: { ...approved, decidedBy: 'another' } } })
    .mockResolvedValue({ data: { request: approved } });
  await decideAdminApproval(writer, row, 'approve', () => true);
  await expect(decideAdminApproval(writer, row, 'approve', () => false)).rejects.toThrow();
  expect(post).not.toHaveBeenCalled();
  await decideAdminApproval(writer, row, 'approve', () => true);
  expect(post).toHaveBeenCalledOnce();
  expect(JSON.parse(String(post.mock.calls[0]![1].body))).toEqual(kind === 'invite_admin' ? {
    action: 'create', initialRole: 'admin', fullName: 'Cam', email: 'cam@example.invalid', locale: 'es',
    chapterId: 'north', unitId: 'shop',
  } : { userId: 'cam' });
});

it.each(['post', 'body'])('aborts a stalled completion %s and never retries it', async stage => {
  vi.useFakeTimers();
  const stalled = new Promise<never>(() => {});
  const post = vi.fn(async (_url: string, _init: RequestInit) =>
    stage === 'post' ? stalled : { ok: true, json: () => stalled });
  vi.stubGlobal('fetch', post);
  const row = { ...request, status: 'approved', decidedBy: 'admin' } as const;
  const result = decideAdminApproval(writer, row, 'finish', () => true);
  const check = expect(result).rejects.toBeInstanceOf(ReadDeadlineError);
  await vi.waitFor(() => expect(post).toHaveBeenCalledOnce());
  await vi.advanceTimersByTimeAsync(READ_DEADLINE_MS);
  await check;
  expect(post.mock.calls[0]![1].signal?.aborted).toBe(true);
  expect(post).toHaveBeenCalledOnce();
});

const file = { ...request, kind: 'full_export', exportKind: 'member_directory_csv', requestedBy: 'admin',
  status: 'used', downloadExpiresAt: new Date(Date.now() + 900000).toISOString() } as const;
// #16924: a sign-out stops the download, and the server gives this copy only once.
// Starting to sign out is enough (#16797).
it('says beside Download, in both languages, that starting to sign out while it loads can use the copy up', () => {
  expect(adminApprovalText('en')('saveOnce')).toMatch(/only once.*Starting to sign out while the file loads can also make the copy unavailable, even if you stay signed in. If the copy is no longer available, return to where you started the export and request approval again/u);
  expect(adminApprovalText('es')('saveOnce')).toMatch(/una vez.*empiezas a cerrar sesión mientras se carga el archivo, la copia también puede dejar de estar disponible, aunque la sesión siga abierta. Si la copia ya no está disponible, regresa a donde iniciaste la exportación y vuelve a pedir aprobación/u);
});

it('does not consume an export without a save path or for another requester', async () => {
  ports.isAvailableAsync.mockResolvedValueOnce(false);
  expect(await downloadAdminApproval(writer, file, 'es', 'America/Chicago', 'Save', () => true)).toBe('website');
  await expect(downloadAdminApproval(writer, { ...file, requestedBy: 'other' }, 'en', 'UTC', 'Save', () => true)).rejects.toThrow();
  expect(rpc).not.toHaveBeenCalled();
});

it.each(['dismiss', 'write', 'share'])('reports a used copy and purges it after %s', async stage => {
  rpc.mockResolvedValue({ data: { csv: 'Ana' } });
  if (stage === 'write') ports.write.mockImplementationOnce(() => { throw new Error('storage full'); });
  if (stage === 'share') ports.shareAsync.mockRejectedValueOnce(new Error('share failed'));
  // Expo resolves with no result when the save menu is dismissed.
  if (stage === 'dismiss') ports.shareAsync.mockResolvedValueOnce(undefined);
  const receipt = await downloadAdminApproval(writer, file, 'en', 'UTC', 'Save', () => true);
  expect(adminApprovalText('en')(receipt)).toContain('one-time copy was used and is no longer available');
  expect(adminApprovalText('es')(receipt)).toContain('ya se usó y no está disponible');
  expect(rpc).toHaveBeenCalledOnce();
  expect(ports.shareAsync).toHaveBeenCalledTimes(stage === 'write' ? 0 : 1);
  expect(ports.cleanupLocalURI).toHaveBeenCalledWith('cache:opaque');
});

it.each(['directory', 'csv', 'xlsx', 'json'] as const)('shares the saved %s snapshot once then purges it', async format => {
  const row = format === 'directory' ? file : { ...file, exportKind: 'filtered', format } as const;
  rpc.mockResolvedValue({ data: { csv: 'Ana', format, rows: [{ domain: 'members', values: { name: '=name' } }] } });
  await downloadAdminApproval(writer, row, 'en', 'America/Chicago', 'Save', () => true);
  expect(rpc).toHaveBeenCalledExactlyOnceWith('download_admin_approval_export', { p_request_id: 'request' });
  const body = ports.write.mock.calls[0]![0];
  if (format === 'directory') expect(body).toBe('\uFEFFAna');
  if (format === 'csv') expect(body).toContain("'=name");
  if (format === 'json') expect(JSON.parse(String(body))).toMatchObject({ rows: [{ domain: 'members' }] });
  if (format === 'xlsx') expect(body.slice(0, 2)).toEqual(Uint8Array.of(80, 75));
  expect(ports.shareAsync).toHaveBeenCalledOnce();
  expect(ports.cleanupLocalURI).toHaveBeenCalledWith('cache:opaque');
});
