// @vitest-environment jsdom
import { act, createElement as h } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { getExposed, press, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';
import { stubSessionWriter } from '../testing/stubSessionWriter';
import { nativeUiText } from '../lib/nativeUiCopy';
import { discardShares } from '../lib/coveredShares';

const port = vi.hoisted(() => ({ language: 'en' as 'en' | 'es', rpc: vi.fn() }));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('../state/AppProvider', () => ({ useApp: () => ({ memberLanguage: port.language, sharedDemoVisit: null }) }));
vi.mock('../lib/announce', () => ({ useAccessibilityAnnouncementQueue: () => vi.fn() }));
vi.mock('../services/haptics', () => ({ haptics: { success: vi.fn() } }));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'fixture-operation-key' }));
vi.mock('../services/memberForms', () => ({
  formIsSealed: () => false,
  pinMemberSession: async () => ({ session: { session: { user: { id: 'member-a' } } }, fence: async () => {} }),
}));
vi.mock('../services/supabase', () => ({
  getSupabaseClient: () => ({ rpc: port.rpc }),
  captureSessionWriter: () => stubSessionWriter(() => ({}), 'member-a'),
  createCapturedSessionRpcClient: () => ({ rpc: port.rpc }),
}));
const download = vi.hoisted(() => vi.fn<() => Promise<void>>());
vi.mock('../services/privateFileAccess', () => ({ downloadPrivateObjectToFile: download }));
vi.mock('../services/attachments', () => ({
  createOpaqueAttachmentCacheFile: async () => ({ uri: 'file:///cache/shift.pdf' }),
  cleanupLocalURI: async () => {},
}));
vi.mock('expo-sharing', () => ({ isAvailableAsync: async () => true, shareAsync: async () => {} }));

import { listArchivedFormFiles } from '../services/formFiles';
import { LiveFormAttachments } from './forms/LiveFormAttachments';

const target = { formID: 'form-a', ownerID: 'member-a', templateKey: 'grievance' };
let view: Rendered | null = null;
afterEach(async () => { await view?.unmount(); view = null; setPlatform('ios'); });

it.each(['download', 'refresh'])('releases only the cancelled open across same-member remount with a stalled %s', async (stall) => {
  const form = { ...target, formID: stall };
  const file = { id: 'file', formID: form.formID, filename: 'shift.pdf', mimeType: 'application/pdf', sizeBytes: 3,
    confirmed: true, scanCurrent: true, createdAt: '', bucketID: 'member-form-files', objectName: 'shift.pdf' };
  const panel = () => render(h(LiveFormAttachments, { target: form, files: [file], busy: false, onFiles: () => {} }));
  const button = (label: string) => getExposed(view!.container, label);
  const blocked = () => button('Open shift.pdf').getAttribute('aria-disabled') === 'true';
  const list = { data: { formId: form.formID, attachments: [] }, error: null };
  port.language = 'en';
  port.rpc.mockReset().mockResolvedValue(list);
  download.mockReset().mockResolvedValue(undefined);
  view = await panel();
  await vi.waitFor(() => expect(port.rpc).toHaveBeenCalledOnce());
  let release: () => void = () => {};
  const old = new Promise<void>((resolve) => { release = resolve; });
  if (stall === 'download') download.mockReturnValueOnce(old);
  else port.rpc.mockReturnValueOnce(old.then(() => list));
  await press(button('Open shift.pdf'));
  await vi.waitFor(() => expect(stall === 'download' ? download : port.rpc).toHaveBeenCalledTimes(stall === 'download' ? 1 : 2));
  expect(blocked()).toBe(true);
  await view.unmount();
  await act(async () => { discardShares(); });
  view = await panel();
  expect(blocked()).toBe(false);
  for (const label of ['Add a file', 'Remove shift.pdf']) expect(button(label).getAttribute('aria-disabled')).not.toBe('true');

  let finish: () => void = () => {};
  download.mockReturnValueOnce(new Promise<void>((resolve) => { finish = resolve; }));
  await press(button('Open shift.pdf'));
  await vi.waitFor(() => expect(download).toHaveBeenCalledTimes(2));
  await act(async () => { release(); });
  await view.unmount();
  view = await panel();
  expect(blocked()).toBe(true);
  await act(async () => { finish(); });
  expect(blocked()).toBe(false);
});

it('keeps a server-pending deletion non-restorable after remount, with its reason and deletion retry (ledger 1633)', async () => {
  const deletionRequestedAt = '2026-12-10T12:00:00Z';
  port.rpc.mockImplementation(async (name: string) => ({ data: name === 'get_form_filing_status'
    ? { formId: target.formID, attachments: [] }
    : { files: [
    { id: 'pending', filename: 'Pending.pdf', sizeBytes: 9, deletionRequestedAt },
    { id: 'ordinary', filename: 'Ordinary.pdf', sizeBytes: 9 },
  ], nextCursor: null }, error: null }));
  expect((await listArchivedFormFiles(target)).files[0]).toMatchObject({ deletionRequestedAt });

  for (const platform of ['ios', 'android'] as const) {
    setPlatform(platform);
    for (const language of ['en', 'es'] as const) {
      port.language = language;
      const t = nativeUiText(language);
      for (let mount = 0; mount < 2; mount += 1) {
        view = await render(h(LiveFormAttachments, { target, files: [], busy: false, onFiles: () => {} }));
        await press(getExposed(view.container, t('Archived files')));
        const restore = getExposed(view.container, t('Restore {title}', { title: 'Pending.pdf' }));
        const reason = t('A deletion was started for this file, so it cannot be restored. Press Delete for good to finish it.');
        expect(restore.getAttribute('aria-disabled')).toBe('true');
        expect(restore.getAttribute('aria-description')).toBe(reason);
        await press(restore);
        expect(view.container.textContent).toContain(reason);
        expect(getExposed(view.container, t('Delete {title} for good', { title: 'Pending.pdf' })).getAttribute('aria-disabled')).not.toBe('true');
        expect(getExposed(view.container, t('Restore {title}', { title: 'Ordinary.pdf' })).getAttribute('aria-disabled')).not.toBe('true');
        expect(port.rpc.mock.calls.every(([name]) => name === 'list_archived_member_form_files' || name === 'get_form_filing_status')).toBe(true);
        await view.unmount();
        view = null;
      }
    }
  }
});
