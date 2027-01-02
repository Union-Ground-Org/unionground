import { beforeEach, describe, expect, it, vi } from 'vitest';
import { stoppableRpc, stubSessionWriter } from '../testing/stubSessionWriter';

const port = vi.hoisted(() => ({ available: vi.fn(), share: vi.fn(), write: vi.fn(), create: vi.fn(), cleanup: vi.fn(), rpc: vi.fn() }));
vi.mock('expo-sharing', () => ({ isAvailableAsync: port.available, shareAsync: port.share }));
vi.mock('./attachments', () => ({
  AttachmentError: class extends Error { constructor(readonly code: string) { super(code); } },
  createAdminExportCacheFile: port.create, cleanupLocalURI: port.cleanup,
}));

import { discardShares } from '../lib/coveredShares';
import { AttachmentError } from './attachments';
import { requestDirectoryExport, shareMemberDirectory } from './memberDirectoryExport';

vi.mock('./supabase', () => ({ createCapturedSessionRpcClient: () => ({ rpc: stoppableRpc(async (...args: unknown[]): Promise<unknown> => port.rpc(...args)) }) }));
const writer = stubSessionWriter(() => ({ rpc: port.rpc, auth: { getSession: async () => ({ data: { session: { user: { id: 'admin' } } } }) } }), 'admin');
let refuse: unknown = null;
let context: unknown = { organizationId: 'org-a', chapterId: 'chapter-a' };
beforeEach(() => {
  vi.resetAllMocks();
  refuse = null; context = { organizationId: 'org-a', chapterId: 'chapter-a' };
  port.available.mockResolvedValue(true);
  port.share.mockResolvedValue(undefined);
  port.cleanup.mockResolvedValue(undefined);
  port.create.mockResolvedValue({ uri: 'cache:opaque', write: port.write });
  port.rpc.mockImplementation(async (name: string) => name === 'get_admin_member_directory' ? { data: { context, items: [] }, error: null, status: 200 }
    : refuse ? { data: null, error: refuse, status: 400 } : { data: { csv: 'Name\r\nAna Ríos', rowCount: 1, scope: 'organization' }, error: null, status: 200 });
});
const share = (current = () => true, shown: string | null = null) => shareMemberDirectory(writer, 'org-a', shown, 'es', 'Exportar', current);

describe('the directory export', () => {
  it.each([1, 2])('reports a stop at the final session check %s instead of a campaign change or failure', async (stopAt) => {
    let checks = 0;
    const slow = { ...writer, isCurrent: async () => {
      if (++checks !== stopAt) return true;
      discardShares();
      return false;
    } };
    expect(await shareMemberDirectory(slow, 'org-a', null, 'en', 'Save', () => true)).toEqual({ state: 'stopped' });
    expect(port.share).not.toHaveBeenCalled();
    if (stopAt === 1) expect(port.write).not.toHaveBeenCalled();
    expect(port.cleanup).toHaveBeenCalledOnce();
  });

  it('exports the directory of the context it read, shares it and keeps no copy', async () => {
    expect(await share()).toEqual({ state: 'shared', count: 1 });
    expect(port.rpc.mock.calls).toEqual([
      ['get_admin_member_directory', { p_limit: 1 }],
      ['export_member_directory_csv', { p_expected_org: 'org-a', p_expected_chapter: 'chapter-a', p_locale: 'es' }],
    ]);
    expect(port.write).toHaveBeenCalledExactlyOnceWith('\uFEFFName\r\nAna Ríos');
    expect(port.share).toHaveBeenCalledWith('cache:opaque', expect.objectContaining({ mimeType: 'text/csv' }));
    expect(port.cleanup).toHaveBeenCalledExactlyOnceWith('cache:opaque');
  });

  it('asks for nothing that would be logged when the phone cannot share, or the organization changed', async () => {
    port.available.mockResolvedValue(false);
    expect(await share()).toEqual({ state: 'website' });
    expect(port.rpc).not.toHaveBeenCalled();
    port.available.mockResolvedValue(true);
    context = { organizationId: 'org-b', chapterId: 'chapter-a' };
    expect(await share()).toEqual({ state: 'changed' });
    expect(port.rpc).not.toHaveBeenCalledWith('export_member_directory_csv', expect.anything());
    expect(port.cleanup).toHaveBeenCalledOnce();
  });

  it('exports the campaign the page shows, and nothing after a campaign was switched elsewhere', async () => {
    expect(await share(undefined, 'chapter-b')).toEqual({ state: 'changed' });
    expect(port.rpc).not.toHaveBeenCalledWith('export_member_directory_csv', expect.anything());
    context = { organizationId: 'org-a', chapterId: null };
    expect(await share(undefined, null)).toEqual({ state: 'noChapter' });
    expect(port.rpc).not.toHaveBeenCalledWith('export_member_directory_csv', expect.anything());
    context = { organizationId: 'org-a', chapterId: 'chapter-a' };
    expect(await share(undefined, 'chapter-a')).toEqual({ state: 'shared', count: 1 });
  });

  it('writes nothing for somebody who signed out meanwhile', async () => {
    let asked = 0;
    expect(await share(() => ++asked < 2)).toEqual({ state: 'changed' });
    expect(port.write).not.toHaveBeenCalled();
    expect(port.share).not.toHaveBeenCalled();
    expect(port.cleanup).toHaveBeenCalledOnce();
  });

  it.each([
    [{ code: '42501', hint: 'admin-approval-required' }, { state: 'approval', hint: 'admin-approval-required' }],
    [{ code: '42501', hint: 'second-admin-required' }, { state: 'approval', hint: 'second-admin-required' }],
    [{ code: '54000', message: 'export too large' }, { state: 'tooLarge' }],
    [{ code: '54000', message: 'at most 10 exports per hour' }, { state: 'hourly' }],
    [{ code: 'PT409' }, { state: 'changed' }],
    [{ code: '42501', message: 'MFA required' }, { state: 'verification' }],
    [{ code: '42501', message: 'admin role required' }, { state: 'failed' }],
    [{ code: '' }, { state: 'failed' }],
  ])('names the refusal %j', async (error, state) => {
    refuse = error;
    expect(await share()).toEqual(state);
    expect(port.share).not.toHaveBeenCalled();
    expect(port.cleanup).toHaveBeenCalledOnce();
  });

  it('still says what was shared when the copy is deleted a moment later', async () => {
    port.cleanup.mockRejectedValue(new AttachmentError('cleanup', ''));
    expect(await share()).toEqual({ state: 'shared', count: 1 });
  });
});

it('asks another Admin for the directory file and nothing else', async () => {
  port.rpc.mockResolvedValue({ data: { required: true, request: { id: 'r' } }, error: null, status: 200 });
  expect(await requestDirectoryExport(writer, 'en', 'key')).toBe('asked');
  expect(port.rpc).toHaveBeenCalledExactlyOnceWith('request_admin_approval', {
    p_kind: 'full_export', p_target_user: null, p_chapter_id: null, p_details: { exportKind: 'member_directory_csv', locale: 'en' }, p_request_key: 'key',
  });
  port.rpc.mockResolvedValue({ data: { required: false }, error: null, status: 200 });
  expect(await requestDirectoryExport(writer, 'en', 'key')).toBe('notNeeded');
  port.rpc.mockResolvedValue({ data: {}, error: null, status: 200 });
  await expect(requestDirectoryExport(writer, 'en', 'key')).rejects.toThrow();
});
