// @vitest-environment jsdom
import { act, createElement as h, useEffect, useRef, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getExposed, press, render, type Rendered } from '../testing/reactNativeStandIn';
import { stubSessionWriter } from '../testing/stubSessionWriter';
import palette from '../theme/palette.json';
import type { AttachmentCandidate } from '../services/attachments';
import type { TaskScreenData } from '../services/taskScreen';
import type { PinnedHeaderMore } from '../components/PinnedHeader';

// #13716: a file the REAL attachment panel has already
// taken from the task document handoff and staged, with a name typed for it,
// survives the app's session check on return to the foreground. It comes back
// to the same person on the same task, and is released for anyone else.
const port = vi.hoisted(() => ({
  pick: vi.fn(), cleanup: vi.fn(), list: vi.fn(), copy: vi.fn(), upload: vi.fn(),
  loadTaskScreen: vi.fn(),
}));

vi.mock('react-native', async () => {
  const standIn = await import('../testing/reactNativeStandIn');
  return { ...standIn, AccessibilityInfo: { ...standIn.AccessibilityInfo, sendAccessibilityEvent: () => undefined } };
});
vi.mock('../components/ui', async () => import('../testing/uiStandIn'));
vi.mock('../components/Text', async () => {
  const rn = await import('../testing/reactNativeStandIn');
  return { Text: rn.Text, TextInput: rn.TextInput };
});
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../services/memberSwitches', () => ({ useMemberSwitchRead: () => false }));
vi.mock('expo-router', () => ({ useRouter: () => ({ back: vi.fn(), push: vi.fn() }), useIsFocused: () => true }));
vi.mock('expo-crypto', () => ({ randomUUID: () => `attempt-${Math.random().toString(36).slice(2)}` }));
vi.mock('../components/BottomSheet', () => ({
  // As the real sheet, it says when it has gone (#16015).
  BottomSheet: ({ open, title, children, onClosed }: { open: boolean; title: string; children?: ReactNode; onClosed?: () => void }) => {
    const wasOpen = useRef(open);
    useEffect(() => { if (wasOpen.current && !open) onClosed?.(); wasOpen.current = open; }, [open, onClosed]);
    return open ? h('div', { role: 'dialog', 'aria-label': title }, children) : null;
  },
}));
vi.mock('../components/DateField', () => ({ DateField: ({ fallback }: { fallback?: ReactNode }) => fallback ?? null }));
vi.mock('../components/ScreenKeyboardReveal', () => ({ useRevealAboveKeyboard: () => ({ reveal: () => undefined, release: () => undefined }) }));
vi.mock('../components/WorkflowActions', () => ({ WorkflowActions: () => null }));
vi.mock('./NativeTaskArchive', () => ({ NativeTaskArchiveAction: () => null }));
vi.mock('../lib/config', () => ({ mobileConfig: {} }));
vi.mock('../services/lifecycleDiagnostics', () => ({ recordLifecycleEvent: () => undefined }));
vi.mock('../services/haptics', () => ({ haptics: { select: vi.fn(), success: vi.fn(), warning: vi.fn() } }));
vi.mock('../lib/announce', () => ({ queueAccessibilityAnnouncement: vi.fn(), useAccessibilityAnnouncementQueue: () => vi.fn() }));
vi.mock('../lib/useSessionViewerTimeZone', () => ({ useSessionViewerTimeZone: () => ({ viewerZone: 'America/New_York' }) }));
vi.mock('../lib/useNativeUi', async () => {
  const { nativeUiText, nativeCatalogLabel } = await import('../lib/nativeUiCopy');
  return { useNativeUi: () => ({ t: nativeUiText('en'), language: 'en', locale: 'en-US', regionalFormats: null, catalogLabel: (value: string) => nativeCatalogLabel('en', value) }) };
});
const writer = { userId: 'me' };
type BusinessWriterModule = typeof import('../lib/useBusinessWriter');
vi.mock('../lib/useBusinessWriter', async (original) => {
  const actual = await original<BusinessWriterModule>();
  return { ...actual, useBusinessWriter: () => writer };
});
vi.mock('../services/supabase', () => ({ getSupabaseClient: () => null, captureSessionWriter: () => stubSessionWriter(() => ({})) }));
type AttachmentModule = typeof import('../services/attachments');
vi.mock('../services/attachments', async (original) => {
  const actual = await original<AttachmentModule>();
  return {
    ...actual,
    pickAuthorizedDocument: port.pick, cleanupAttachmentCandidate: port.cleanup, listAuthorizedAttachments: port.list,
    copyStagedAttachmentCandidate: port.copy, uploadAuthorizedAttachment: port.upload, readStagedTextPreview: async () => null,
    captureAuthorizedScan: async () => ({ status: 'cancelled' }),
  };
});
type TaskScreenModule = typeof import('../services/taskScreen');
vi.mock('../services/taskScreen', async (original) => {
  const actual = await original<TaskScreenModule>();
  return { ...actual, loadTaskScreen: port.loadTaskScreen };
});
let app: Record<string, unknown> = {};
vi.mock('../state/AppProvider', async () => {
  const { syncedApp } = await import('../testing/retainedDraftHarness');
  return { useApp: () => syncedApp(app) };
});

const { TaskScreenContent } = await import('./TaskScreen');
const { TaskDocumentHandoffProvider } = await import('./TaskDocumentHandoffProvider');
const { clearHeldDrafts } = await import('../testing/retainedDraftHarness');

const accessToken = `header.${btoa(JSON.stringify({ session_id: '0b6f1c2e-3d4a-4b5c-8d6e-7f8091a2b3c4' })).replace(/=+$/u, '')}.signature`;
const staffApp = {
  mode: 'authenticated', session: { user: { id: 'me' }, access_token: accessToken }, sessionRestricted: false, sampleHat: null,
  chapterRoles: ['steward'], organizationRoles: [], organizationID: 'org-1', locked: false, privacyCovered: false, sharedDemoVisit: null,
  chapterMemberships: [{ selected: true, chapterID: 'ch-1', organizationID: 'org-1' }], dashboard: { member: { chapterID: 'ch-1' } },
};
// The session check on return to the foreground (AppProvider).
const bootingApp = { ...staffApp, mode: 'booting', privacyCovered: true, dashboard: null, chapterMemberships: [], chapterRoles: [], organizationRoles: [],
  resumeDraftReads: { dashboard: false, memberships: false, staff: false } };
const picked: AttachmentCandidate = { uri: 'file:///cache/agenda.pdf', filename: 'Agenda.pdf', mimeType: 'application/pdf', sizeBytes: 2048, cacheOwned: true };

const data: TaskScreenData = {
  task: { id: 'task-1', number: 12, title: 'Prepare the August meeting', status: 'to_do', priority: 'medium', workstream: 'Issues',
    type: null, assignee: 'Maria Santos', dueDate: null, updatedAt: '2026-08-01T12:00:00Z', description: '' },
  activity: [], comments: [], olderComments: false, names: new Map(),
};

let view: Rendered | null = null;
type OnMore = (more: PinnedHeaderMore | null) => void;
let onMore = vi.fn<OnMore>();
beforeEach(() => {
  clearHeldDrafts();
  for (const mock of Object.values(port)) mock.mockReset();
  port.loadTaskScreen.mockResolvedValue(data);
  port.list.mockResolvedValue([]);
  port.pick.mockResolvedValue(picked);
  port.cleanup.mockResolvedValue(undefined);
});
afterEach(async () => { await view?.unmount(); view = null; });

const settle = async () => { await act(async () => { for (let step = 0; step < 12; step += 1) await Promise.resolve(); }); };
const element = () => h(TaskDocumentHandoffProvider, null, h(TaskScreenContent, { taskID: 'task-1', onTitle: vi.fn(), onMore }));
async function again(next: Record<string, unknown>) { app = next; await view!.rerender(element()); await settle(); }
const nameField = () => view!.container.querySelector('[aria-label="File name, without its extension"]') as HTMLInputElement | null;

// Opens the attachments, picks a file through the route's handoff, lets the
// real panel take and stage it, and types a new name for it.
async function stageAFile() {
  app = staffApp;
  onMore = vi.fn<OnMore>();
  view = await render(element());
  await settle();
  const more = onMore.mock.calls.at(-1)?.[0] as { onPress: () => void };
  await act(async () => { more.onPress(); });
  await press(getExposed(view.container, 'Attachments'));
  await settle();
  await press(getExposed(view.container, 'Choose document'));
  await settle();
  expect(port.pick).toHaveBeenCalledTimes(1);
  const field = nameField();
  expect(field?.value).toBe('Agenda');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(field, 'August agenda');
    field!.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(nameField()?.value).toBe('August agenda');
}

describe('a staged attachment on the task screen through a session check (#13716)', () => {
  it('keeps the staged file and its typed name for the same person and gives them back', async () => {
    await stageAFile();
    await again(bootingApp);
    expect(nameField()).toBeNull();
    expect(port.cleanup).not.toHaveBeenCalled();
    await again(staffApp);
    expect(nameField()?.value).toBe('August agenda');
    expect(getExposed(view!.container, 'Upload attachment')).toBeTruthy();
    expect(port.cleanup).not.toHaveBeenCalled();
    expect(port.pick).toHaveBeenCalledTimes(1);
  });

  it('releases the staged file when another person comes back from the check', async () => {
    await stageAFile();
    await again(bootingApp);
    expect(port.cleanup).not.toHaveBeenCalled();
    await again({ ...staffApp, session: { user: { id: 'someone-else' }, access_token: accessToken } });
    expect(port.cleanup).toHaveBeenCalledWith(picked);
    expect(nameField()).toBeNull();
  });

  it('releases the staged file when the check ends in another campaign', async () => {
    await stageAFile();
    await again(bootingApp);
    await again({ ...staffApp, chapterMemberships: [{ selected: true, chapterID: 'ch-2', organizationID: 'org-1' }], dashboard: { member: { chapterID: 'ch-2' } } });
    expect(port.cleanup).toHaveBeenCalledWith(picked);
    expect(nameField()).toBeNull();
  });

  it('releases the staged file when the check ends with a role that may not open tasks', async () => {
    await stageAFile();
    await again(bootingApp);
    await again({ ...staffApp, chapterRoles: ['member'] });
    expect(port.cleanup).toHaveBeenCalledWith(picked);
  });

  // Ledger 1535 (#13716): closing the attachments is a discard.
  it('releases the staged file when the attachments are hidden, and does not bring it back on reopening', async () => {
    await stageAFile();
    await press(getExposed(view!.container, 'Hide attachments'));
    await settle();
    expect(port.cleanup).toHaveBeenCalledWith(picked);
    expect(nameField()).toBeNull();
    const more = onMore.mock.calls.at(-1)?.[0] as { onPress: () => void };
    await act(async () => { more.onPress(); });
    await press(getExposed(view!.container, 'Attachments'));
    await settle();
    expect(getExposed(view!.container, 'Choose document')).toBeTruthy();
    expect(nameField()).toBeNull();
    expect(port.cleanup).toHaveBeenCalledTimes(1);
  });

  it('still releases a staged file the person discards', async () => {
    await stageAFile();
    await press(getExposed(view!.container, 'Discard selection'));
    await settle();
    expect(port.cleanup).toHaveBeenCalledWith(picked);
    await again(bootingApp);
    await again(staffApp);
    expect(nameField()).toBeNull();
    expect(port.cleanup).toHaveBeenCalledTimes(1);
  });
});
