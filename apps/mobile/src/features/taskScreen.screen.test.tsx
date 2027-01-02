// @vitest-environment jsdom
import { act, createElement as h, useEffect, useState, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Alert, Platform, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';
import { noteResumeDraftReadFailure } from '../lib/resumeDraftHolder';
import palette from '../theme/palette.json';
import type { TaskScreenData } from '../services/taskScreen';
import { AppCoverContext, type WindowsUnderCover } from '../lib/appCover';
import { onWorkChanged } from '../lib/workChanged';

// REQ-UNIONGROUND-PHONE-TASK-SCREEN-FIELDS-AS-ROWS-20261209 (#13580): the
// phone's task screen. The reads and writes are stood in; the field sheets are
// TaskFieldSheets (proven in TaskFieldSheets.screen.test.tsx) in its rows form.
// The text size and the screen reader's focus moves, for the More sheet's
// icons and the attachments it opens (ledger 1535).
const native = vi.hoisted(() => ({
  fontScale: 1, focus: vi.fn(), scrollTo: vi.fn(),
  announce: vi.fn<(message: string, options?: { queue: boolean }) => void>(),
  // The last props each View with a testID drew with, to deliver its layout by hand.
  views: new Map<string, { onLayout?: (event: { nativeEvent: { layout: { y: number } } }) => void }>(),
}));
vi.mock('react-native', async () => {
  const standIn = await import('../testing/reactNativeStandIn');
  return {
    ...standIn,
    useWindowDimensions: () => ({ ...standIn.Dimensions.get(), fontScale: native.fontScale }),
    AccessibilityInfo: { ...standIn.AccessibilityInfo, sendAccessibilityEvent: native.focus,
      announceForAccessibility: native.announce, announceForAccessibilityWithOptions: native.announce },
    View: (props: Parameters<typeof standIn.View>[0] & { testID?: string; onLayout?: never }) => {
      if (props.testID) native.views.set(props.testID, props);
      return standIn.View(props);
    },
  };
});
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../components/Text', async () => {
  const rn = await import('../testing/reactNativeStandIn');
  // The stand-in drops refs; a heading the screen moves focus to keeps its ref here.
  const Text = ({ ref, ...rest }: Parameters<typeof rn.Text>[0] & { ref?: unknown }) => (ref ? h('span', { ref }, h(rn.Text, rest)) : h(rn.Text, rest));
  return { Text, TextInput: rn.TextInput };
});
// The page's scroll surface hands its ref a scroller whose scrollTo is recorded.
vi.mock('../components/ui', async () => {
  const standIn = await import('../testing/uiStandIn');
  return {
    ...standIn,
    Screen: ({ scrollRef, children }: { scrollRef?: { current: unknown }; children?: ReactNode }) => {
      if (scrollRef) scrollRef.current = { scrollTo: native.scrollTo };
      return h('div', null, children);
    },
  };
});
vi.mock('../services/supabase', () => ({ getSupabaseClient: () => null }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: ({ name, size }: { name: string; size: number }) => h('i', { 'data-icon': name, 'data-size': String(size) }) }));
const back = vi.fn();
vi.mock('../services/memberSwitches', () => ({ useMemberSwitchRead: () => false }));
vi.mock('expo-router', () => ({ useRouter: () => ({ back, push: vi.fn() }), useIsFocused: () => place.focused, useLocalSearchParams: () => ({ id: 'task-1' }), Redirect: () => null }));
// Whether the task is the page in front, and what the app lock asks of its windows.
const place = vi.hoisted((): { focused: boolean; cover: WindowsUnderCover } => ({ focused: true, cover: 'none' }));
vi.mock('../components/PinnedHeader', () => ({ PinnedHeaderScreen: ({ children }: { children?: ReactNode }) => h('main', null, children) }));
// A shorter read deadline for the stalled-read case only.
type ReadDeadlineModule = typeof import('../lib/readDeadline');
const deadline = vi.hoisted(() => ({ ms: null as number | null }));
const language = vi.hoisted(() => ({ value: 'en' as 'en' | 'es' }));
vi.mock('../lib/readDeadline', async (original) => {
  const actual = await original<ReadDeadlineModule>();
  return { ...actual, withReadDeadline: <T,>(request: Promise<T>, ms?: number) => actual.withReadDeadline(request, deadline.ms ?? ms) };
});
vi.mock('expo-crypto', () => ({ randomUUID: () => `attempt-${Math.random().toString(36).slice(2)}` }));
// #16015: an iPhone refuses a window asked for while another is still up or
// leaving, says nothing and is not asked again; Android shows both.
const phone = vi.hoisted(() => ({
  refuses: false, delay: 0, restoredActionsShown: undefined as (() => void) | undefined, dismiss: undefined as (() => void) | undefined,
}));
function NextWindow({ name, onShown, onClose }: { name: string; onShown?: () => void; onClose?: () => void }) {
  phone.dismiss = onClose;
  const [accepted] = useState(() => !phone.refuses && !(Platform.OS === 'ios' && document.querySelector('[role="dialog"]')));
  const [up, setUp] = useState(accepted && !phone.delay);
  useEffect(() => {
    if (!accepted) return undefined;
    const timer = setTimeout(() => { setUp(true); onShown?.(); }, phone.delay);
    return () => clearTimeout(timer);
  }, [accepted, onShown]);
  return up ? h('div', { role: 'dialog', 'data-testid': name }, h('button', { 'aria-label': 'Dismiss', onClick: onClose })) : null;
}
// As the real sheet: once closed it stays drawn for its 200 ms slide, holding
// the screen reader, and only then is gone and calls onClosed.
vi.mock('../components/BottomSheet', async () => {
  const { useEffect, useState } = await import('react');
  return {
    BottomSheet: ({ open, title, children, onShown, onClosed }: { open: boolean; title: string; children?: ReactNode; onShown?: () => void; onClosed?: () => void }) => {
      const [drawn, setDrawn] = useState(open);
      useEffect(() => {
        if (open) { setDrawn(true); setTimeout(() => onShown?.(), 0); return undefined; }
        const timer = setTimeout(() => { setDrawn(false); requestAnimationFrame(() => onClosed?.()); }, 200);
        return () => clearTimeout(timer);
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [open]);
      return drawn ? h('div', { role: 'dialog', 'aria-label': title, 'aria-modal': 'true' }, children) : null;
    },
  };
});
vi.mock('../components/DateField', () => ({ DateField: ({ fallback }: { fallback?: ReactNode }) => fallback ?? null }));
vi.mock('../components/ScreenKeyboardReveal', () => ({ useRevealAboveKeyboard: () => ({ reveal: () => undefined, release: () => undefined }) }));
// The panel's props as last drawn: whether it may write and the route's document handoff.
type PanelProps = { canWrite: boolean; documentHandoff?: { candidate: unknown; choose: () => void } };
const panel = vi.hoisted(() => ({ last: null as PanelProps | null }));
vi.mock('../components/AttachmentPanel', () => ({ AttachmentPanel: (props: PanelProps) => { panel.last = props; return h('div', { 'data-testid': 'attachments' }); } }));
// The file picker and its clean-up, for the task document handoff.
const picked = { uri: 'file:///picked/agenda.pdf', name: 'agenda.pdf' };
vi.mock('../services/attachments', () => ({
  pickAuthorizedDocument: async () => picked,
  captureAuthorizedScan: async () => ({ status: 'cancelled' }),
  cleanupAttachmentCandidate: async () => undefined,
}));
vi.mock('../services/lifecycleDiagnostics', () => ({ recordLifecycleEvent: () => undefined }));
vi.mock('../components/WorkflowActions', () => ({
  WorkflowActions: ({ visible, onShown, onVisibleChange }: { visible?: boolean; onShown?: () => void; onVisibleChange?: (open: boolean) => void }) => {
    // ConnectedRecordActions can also open from a retained draft while visible is false.
    phone.restoredActionsShown = visible ? undefined : onShown;
    return visible ? h(NextWindow, { name: 'workflow-actions', onShown, onClose: () => onVisibleChange?.(false) }) : null;
  },
}));
type ShareModule = typeof import('./conversationItems/ShareItemAction');
vi.mock('./conversationItems/ShareItemAction', async (original) => ({
  ...(await original<ShareModule>()),
  LazyShareItemSheet: ({ onShown, onClose }: { onShown?: () => void; onClose: () => void }) => h(NextWindow, { name: 'share-item', onShown, onClose }),
}));
vi.mock('./NativeTaskArchive', () => ({ NativeTaskArchiveAction: () => h('div', { 'data-testid': 'archive-confirm' }) }));
const taskRpc = vi.fn();
const writer = { userId: 'me', client: async () => ({ rpc: taskRpc }) };
type BusinessWriterModule = typeof import('../lib/useBusinessWriter');
vi.mock('../lib/useBusinessWriter', async (original) => ({
  ...(await original<BusinessWriterModule>()), useBusinessWriter: () => writer,
}));
vi.mock('../lib/useSessionViewerTimeZone', () => ({ useSessionViewerTimeZone: () => ({ viewerZone: 'America/New_York' }) }));
vi.mock('../lib/useNativeUi', async () => {
  const { nativeUiText } = await import('../lib/nativeUiCopy');
  return { useNativeUi: () => ({ t: nativeUiText(language.value), language: language.value, locale: language.value === 'es' ? 'es-US' : 'en-US', regionalFormats: null }) };
});
let app: Record<string, unknown> = {};
// Synced into the retained-draft holder before each render, as the provider does.
vi.mock('../state/AppProvider', async () => {
  const { syncedApp } = await import('../testing/retainedDraftHarness');
  return { useApp: () => syncedApp(app) };
});
const loadTaskScreen = vi.fn();
const toggleTaskChecklistItem = vi.fn();
const addTaskComment = vi.fn();
type TaskScreenModule = typeof import('../services/taskScreen');
vi.mock('../services/taskScreen', async (importOriginal) => ({
  ...(await importOriginal<TaskScreenModule>()),
  loadTaskScreen: (...args: unknown[]) => loadTaskScreen(...args),
  toggleTaskChecklistItem: (...args: unknown[]) => toggleTaskChecklistItem(...args),
  addTaskComment: (...args: unknown[]) => addTaskComment(...args),
}));

const { TaskScreenContent } = await import('./TaskScreen');
const TaskRoute = (await import('../../app/task/[id]')).default;
const { TaskEditError } = await import('../services/taskEditing');
const { TaskDocumentHandoffProvider } = await import('./TaskDocumentHandoffProvider');
const { clearHeldDrafts } = await import('../testing/retainedDraftHarness');
const { WriterSessionChanged } = await import('../../../../src/lib/sessionBoundWriter.js');

// An access token that names its session, as the task document handoff needs.
const accessToken = `header.${btoa(JSON.stringify({ session_id: '0b6f1c2e-3d4a-4b5c-8d6e-7f8091a2b3c4' })).replace(/=+$/u, '')}.signature`;
const staffApp = {
  mode: 'authenticated', session: { user: { id: 'me' }, access_token: accessToken }, sessionRestricted: false, sampleHat: null,
  chapterRoles: ['steward'], organizationRoles: [], organizationID: 'org-1',
  chapterMemberships: [{ selected: true, chapterID: 'ch-1', organizationID: 'org-1' }], dashboard: { member: { chapterID: 'ch-1' } },
};
const memberApp = { ...staffApp, chapterRoles: ['member'] };
// The session check on return to the foreground (AppProvider): booting, with
// the protected state cleared until the same person's reads come back.
const bootingApp = { ...staffApp, mode: 'booting', privacyCovered: true, dashboard: null, chapterMemberships: [], chapterRoles: [], organizationRoles: [],
  resumeDraftReads: { dashboard: false, memberships: false, staff: false } };

function screenData(overrides: Partial<TaskScreenData['task']> = {}): TaskScreenData {
  return {
    task: {
      id: 'task-1', number: 12, title: 'Prepare the August meeting', status: 'in_progress', priority: 'high', workstream: 'Issues',
      type: null, assignee: 'Maria Santos', dueDate: '2026-08-31', updatedAt: '2026-08-01T12:00:00Z',
      description: 'Book the room early.\n- [x] Book the room\n- [ ] Print the agenda', ...overrides,
    },
    activity: [
      { id: 'a2', actorId: 'p2', action: 'status_changed', at: '2026-08-02T14:00:00Z' },
      { id: 'a1', actorId: 'p1', action: 'something_new', at: '2026-08-01T13:00:00Z' },
    ],
    comments: [{ id: 'c1', authorId: 'p1', body: 'The room is booked for 6 PM.', at: '2026-08-02T15:00:00Z' }],
    olderComments: false,
    names: new Map([['p1', 'Darnell Foster'], ['p2', 'Maria Santos']]),
  };
}

let view: Rendered | null = null;
beforeEach(() => { native.announce.mockClear(); phone.restoredActionsShown = undefined; phone.dismiss = undefined; place.focused = true; place.cover = 'none'; });
beforeEach(() => { clearHeldDrafts(); deadline.ms = null; native.fontScale = 1; native.focus.mockReset(); native.scrollTo.mockReset(); native.views.clear(); panel.last = null; taskRpc.mockReset(); loadTaskScreen.mockReset(); toggleTaskChecklistItem.mockReset(); addTaskComment.mockReset(); back.mockReset(); });
afterEach(async () => { await view?.unmount(); view = null; language.value = 'en'; setPlatform('ios'); });

const settle = async () => { await act(async () => { for (let step = 0; step < 6; step += 1) await Promise.resolve(); }); };
const byLabel = (container: HTMLElement, label: string) => container.querySelector(`[aria-label="${label}"]`) as HTMLElement | null;
async function press(container: HTMLElement, label: string) {
  const element = byLabel(container, label);
  if (!element) throw new Error(`no control named ${label}`);
  await act(async () => { element.click(); });
  await settle();
}

async function show(context: Record<string, unknown>, data: TaskScreenData | null = screenData(), withHandoff = false) {
  app = context;
  loadTaskScreen.mockResolvedValue(data);
  const onTitle = vi.fn();
  const onMore = vi.fn();
  // The route mounts the task document handoff above the screen (app/task/[id].tsx).
  const element = () => {
    const content = <TaskScreenContent taskID="task-1" onTitle={onTitle} onMore={onMore} />;
    return <AppCoverContext.Provider value={place.cover}>{withHandoff ? <TaskDocumentHandoffProvider>{content}</TaskDocumentHandoffProvider> : content}</AppCoverContext.Provider>;
  };
  view = await render(element());
  await settle();
  // The app's state changes (a session check, another person) and the screen draws again.
  const again = async (next: Record<string, unknown>) => { app = next; await view!.rerender(element()); await settle(); };
  const currentMore = () => onMore.mock.lastCall?.[0] as { busy: boolean; onPress: () => void };
  return { container: view.container, onTitle, onMore, currentMore, again };
}

const commentField = (container: HTMLElement) => byLabel(container, language.value === 'es' ? 'Comentar esta tarea' : 'Comment on this task') as HTMLTextAreaElement | null;

const checklistVariants: ['ios' | 'android', 'en' | 'es'][] = [['ios', 'en'], ['ios', 'es'], ['android', 'en'], ['android', 'es']];
function linkedChecklistData(checked = false): TaskScreenData {
  const data = screenData({ title: 'Prepare a fictional agenda', description: `- [${checked ? 'x' : ' '}] Print the fictional agenda`,
    updatedAt: checked ? '2026-08-01T12:00:00.123456Z' : '2026-08-01T12:00:00.123455Z' });
  data.comments = [];
  // Fixture expectations only: two creation/link entries, then an authorized
  // description edit adds the checklist. This is not a server deduplication proof.
  data.activity = [
    ...(checked ? [{ id: 'tick', actorId: 'p2', action: 'description_changed', at: '2026-08-01T12:00:01Z' }] : []),
    { id: 'description', actorId: 'p2', action: 'description_changed', at: '2026-08-01T12:00:00Z' },
    { id: 'linked', actorId: 'p2', action: 'attachment_added', at: '2026-08-01T11:59:59Z' },
    { id: 'created', actorId: 'p2', action: 'created', at: '2026-08-01T11:59:59Z' },
  ];
  return data;
}

describe.each(checklistVariants)('checklist history on %s in %s', (platform, lang) => {
  beforeEach(() => { setPlatform(platform); language.value = lang; });
  const refreshLabel = () => lang === 'en' ? 'Refresh' : 'Actualizar';
  const refreshFailure = () => lang === 'en' ? 'The change was saved, but the view could not refresh. Tap Refresh to try again.'
    : 'El cambio se guardó, pero no se pudo actualizar la vista. Toca Actualizar para reintentar.';

  it('keeps independent creation and retry counts as fixture expectations, without copying a message', async () => {
    const data = linkedChecklistData(); data.task.description = ''; data.activity = data.activity.slice(1);
    const { container, again } = await show(staffApp, data);
    expect(container.querySelector('[data-testid="task-activity"]')?.children).toHaveLength(3);
    expect(container.querySelector('[data-testid="task-checklist"]')).toBeNull();
    await again(staffApp);
    expect(container.querySelector('[data-testid="task-activity"]')?.children).toHaveLength(3);
    expect(container.textContent).not.toContain('PRIVATE SOURCE TEXT');
    expect(toggleTaskChecklistItem).not.toHaveBeenCalled();
  });

  it('reads the fourth meeting after one successful tick, without a second write', async () => {
    const { container } = await show(staffApp, linkedChecklistData());
    loadTaskScreen.mockResolvedValue(linkedChecklistData(true));
    toggleTaskChecklistItem.mockResolvedValue(linkedChecklistData(true).task);
    await press(container, 'Print the fictional agenda');
    expect(toggleTaskChecklistItem).toHaveBeenCalledTimes(1);
    expect(loadTaskScreen).toHaveBeenCalledTimes(2);
    expect(container.querySelector('[data-testid="task-activity"]')?.children).toHaveLength(5);
    expect(container.textContent).toContain(lang === 'en' ? 'Description changed' : 'Descripción cambiada');
    expect(container.textContent).toContain(lang === 'en' ? 'Saved' : 'Guardado');
  });

  it('admits one write for two presses before the first response settles', async () => {
    const { container } = await show(staffApp, linkedChecklistData());
    const pending = deferred<TaskScreenData['task']>();
    toggleTaskChecklistItem.mockReturnValueOnce(pending.promise);
    const control = byLabel(container, 'Print the fictional agenda');
    await act(async () => { control?.click(); control?.click(); });
    expect(toggleTaskChecklistItem).toHaveBeenCalledTimes(1);
    loadTaskScreen.mockResolvedValue(linkedChecklistData(true));
    await act(async () => { pending.resolve(linkedChecklistData(true).task); });
    await settle();
    expect(byLabel(container, 'Print the fictional agenda')?.getAttribute('aria-checked')).toBe('true');
  });

  it('ignores an obsolete refresh failure after a newer save and refresh', async () => {
    const { container } = await show(staffApp, linkedChecklistData());
    const older = deferred<TaskScreenData>();
    toggleTaskChecklistItem.mockResolvedValueOnce(linkedChecklistData(true).task);
    loadTaskScreen.mockReturnValueOnce(older.promise);
    await press(container, 'Print the fictional agenda');
    const newer = linkedChecklistData(); newer.task.updatedAt = '2026-08-01T12:00:00.123457Z';
    toggleTaskChecklistItem.mockResolvedValueOnce(newer.task);
    loadTaskScreen.mockResolvedValue(newer);
    await press(container, 'Print the fictional agenda');
    await act(async () => { older.reject(new TaskEditError('failed')); });
    await settle();
    expect(byLabel(container, 'Print the fictional agenda')?.getAttribute('aria-checked')).toBe('false');
    expect(container.textContent).not.toContain(refreshFailure());
    expect(toggleTaskChecklistItem).toHaveBeenCalledTimes(2);
  });

  it('keeps the fresh checkmark on an older same-millisecond refresh', async () => {
    const { container } = await show(staffApp, linkedChecklistData());
    toggleTaskChecklistItem.mockResolvedValue(linkedChecklistData(true).task);
    loadTaskScreen.mockResolvedValue(linkedChecklistData());
    await press(container, 'Print the fictional agenda');
    expect(loadTaskScreen).toHaveBeenCalledTimes(2);
    expect(byLabel(container, 'Print the fictional agenda')?.getAttribute('aria-checked')).toBe('true');
  });

  it('names a failed refresh as saved, keeps the checkmark, and retries only the read', async () => {
    const { container } = await show(staffApp, linkedChecklistData());
    toggleTaskChecklistItem.mockResolvedValue(linkedChecklistData(true).task);
    loadTaskScreen.mockRejectedValueOnce(new TaskEditError('failed'));
    await press(container, 'Print the fictional agenda');
    expect(container.textContent).toContain(refreshFailure());
    expect(byLabel(container, 'Print the fictional agenda')?.getAttribute('aria-checked')).toBe('true');
    loadTaskScreen.mockResolvedValue(linkedChecklistData(true));
    await press(container, refreshLabel());
    expect(container.textContent).not.toContain(refreshFailure());
    expect(container.querySelector('[data-testid="task-activity"]')?.children).toHaveLength(5);
    expect(toggleTaskChecklistItem).toHaveBeenCalledTimes(1);
  });

  it('clears task data when permission is withdrawn during the read after save', async () => {
    const { container } = await show(staffApp, linkedChecklistData());
    toggleTaskChecklistItem.mockResolvedValue(linkedChecklistData(true).task);
    loadTaskScreen.mockRejectedValueOnce(new TaskEditError('not_allowed'));
    await press(container, 'Print the fictional agenda');
    expect(container.textContent).not.toContain('Prepare a fictional agenda');
    expect(container.querySelector('[data-testid="task-activity"]')).toBeNull();
  });

  it('clears task data when the write is authoritatively refused', async () => {
    const { container } = await show(staffApp, linkedChecklistData());
    toggleTaskChecklistItem.mockRejectedValueOnce(new TaskEditError('not_allowed'));
    await press(container, 'Print the fictional agenda');
    expect(container.textContent).not.toContain('Prepare a fictional agenda');
    expect(container.querySelector('[data-testid="task-activity"]')).toBeNull();
  });

  it('does not resurrect denied data when an earlier refresh answers later', async () => {
    const { container } = await show(staffApp, linkedChecklistData());
    const older = deferred<TaskScreenData>();
    toggleTaskChecklistItem.mockResolvedValueOnce(linkedChecklistData(true).task);
    loadTaskScreen.mockReturnValueOnce(older.promise);
    await press(container, 'Print the fictional agenda');
    toggleTaskChecklistItem.mockRejectedValueOnce(new TaskEditError('not_allowed'));
    await press(container, 'Print the fictional agenda');
    await act(async () => { older.resolve(linkedChecklistData(true)); });
    await settle();
    expect(container.textContent).not.toContain('Prepare a fictional agenda');
    expect(container.querySelector('[data-testid="task-activity"]')).toBeNull();
  });

  it('does not call a refused new write saved because an earlier write succeeded', async () => {
    const { container } = await show(staffApp, linkedChecklistData());
    toggleTaskChecklistItem.mockResolvedValueOnce(linkedChecklistData(true).task);
    loadTaskScreen.mockResolvedValue(linkedChecklistData(true));
    await press(container, 'Print the fictional agenda');
    toggleTaskChecklistItem.mockRejectedValueOnce(new TaskEditError('failed'));
    await press(container, 'Print the fictional agenda');
    expect(container.textContent).toContain(lang === 'en' ? 'The change could not be saved. Try again.' : 'No se pudo guardar el cambio. Inténtalo de nuevo.');
    expect(container.textContent).not.toContain(lang === 'en' ? 'Saved' : 'Guardado');
    expect(byLabel(container, 'Print the fictional agenda')?.getAttribute('aria-checked')).toBe('true');
  });

  it.each(['organization', 'role', 'person'])('ignores late success after the %s changes', async (scope) => {
    const { container, again } = await show(staffApp, linkedChecklistData());
    const pending = deferred<TaskScreenData['task']>();
    toggleTaskChecklistItem.mockReturnValueOnce(pending.promise);
    await press(container, 'Print the fictional agenda');
    const other = screenData({ title: 'Another campaign task', description: '- [ ] Another checklist' });
    loadTaskScreen.mockResolvedValue(other);
    const next = scope === 'organization' ? { ...staffApp, organizationID: 'org-2', dashboard: { member: { chapterID: 'ch-2' } },
      chapterMemberships: [{ selected: true, chapterID: 'ch-2', organizationID: 'org-2' }] }
      : scope === 'person' ? { ...staffApp, session: { ...staffApp.session, user: { id: 'another-person' } } }
        : { ...staffApp, chosenStaffRole: 'coordinator' };
    await again(next);
    await act(async () => { pending.resolve(linkedChecklistData(true).task); });
    await settle();
    expect(container.textContent).toContain('Another campaign task');
    expect(container.textContent).not.toContain('Print the fictional agenda');
    expect(toggleTaskChecklistItem).toHaveBeenCalledTimes(1);
  });

  it('ignores a late refusal after another scope has loaded', async () => {
    const { container, again } = await show(staffApp, linkedChecklistData());
    const pending = deferred<TaskScreenData['task']>();
    toggleTaskChecklistItem.mockReturnValueOnce(pending.promise);
    await press(container, 'Print the fictional agenda');
    loadTaskScreen.mockResolvedValue(screenData({ title: 'Another scope task' }));
    await again({ ...staffApp, chosenStaffRole: 'coordinator' });
    await act(async () => { pending.reject(new TaskEditError('not_allowed')); });
    await settle();
    expect(container.textContent).toContain('Another scope task');
    expect(container.querySelector('[data-testid="task-activity"]')).not.toBeNull();
  });
});
async function typeComment(container: HTMLElement, value: string) {
  const field = commentField(container);
  if (!field) throw new Error('no comment field');
  await act(async () => {
    const prototype = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, 'value')?.set?.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

describe('the phone task screen (#13580)', () => {
  // In steps, so the screen draws between them as it does on a phone.
  const pass = async (ms: number) => { for (let done = 0; done < ms; done += 50) await act(async () => { await vi.advanceTimersByTimeAsync(50); }); };
  it.each<['en' | 'es', readonly string[]]>([
    ['en', ['Priority changed', 'Due date changed', 'Title changed', 'Description changed']],
    ['es', ['Prioridad cambiada', 'Fecha de vencimiento cambiada', 'Título cambiado', 'Descripción cambiada']],
  ])('names the owner-selected history fields in %s with the actor and zone', async (lang, words) => {
    language.value = lang;
    try {
      const data = screenData();
      data.activity = ['priority_changed', 'due_date_changed', 'title_changed', 'description_changed'].map((action, index) => ({
        id: `field-${index}`, action, actorId: 'p2', at: '2026-08-02T14:00:00Z',
      }));
      const { container } = await show(staffApp, data);
      const activity = container.querySelector('[data-testid="task-activity"]')?.textContent ?? '';
      for (const word of words) expect(activity).toContain(word);
      expect(activity).toContain('Maria Santos');
      expect(activity).toMatch(/EDT|GMT-4/u);
    } finally {
      language.value = 'en';
    }
  });

  it('shows its kind and place, the title, a status chip, then Assignee, Due and Priority rows a staff member can change', async () => {
    const { container, onTitle, onMore } = await show(staffApp);
    expect(loadTaskScreen).toHaveBeenCalledWith(writer, 'task-1');
    expect(container.textContent).toContain('Task 12 · Issues');
    expect(container.textContent).toContain('Prepare the August meeting');
    expect(onTitle).toHaveBeenLastCalledWith('Prepare the August meeting');
    expect(byLabel(container, 'Status: in progress')?.getAttribute('role')).toBe('button');
    const rows = container.querySelector('[data-testid="task-field-rows"]') as HTMLElement;
    expect([...rows.querySelectorAll('[role="button"]')].map((row) => row.getAttribute('aria-label')))
      .toEqual(['Assignee: Maria Santos', expect.stringMatching(/^Due date: /u), 'Priority: High']);
    expect(container.querySelector('[data-testid="task-priority-high"]')).not.toBeNull();
    // The description without its checklist lines, then the checklist with its count.
    expect(container.textContent).toContain('Book the room early.');
    expect(container.textContent).toContain('Checklist, 1 of 2 done');
    const checklist = container.querySelector('[data-testid="task-checklist"]') as HTMLElement;
    expect([...checklist.querySelectorAll('[role="checkbox"]')].map((item) => [item.getAttribute('aria-label'), item.getAttribute('aria-checked')]))
      .toEqual([['Book the room', 'true'], ['Print the agenda', 'false']]);
    // Activity newest first, named, with an action the phone does not know yet read as "Task updated".
    const activity = container.querySelector('[data-testid="task-activity"]')?.textContent ?? '';
    expect(activity.indexOf('Status changed, by Maria Santos')).toBeGreaterThan(-1);
    expect(activity.indexOf('Task updated, by Darnell Foster')).toBeGreaterThan(activity.indexOf('Status changed, by Maria Santos'));
    expect(container.querySelector('[data-testid="task-comments"]')?.textContent).toContain('The room is booked for 6 PM.');
    expect(byLabel(container, 'Comment on this task')).not.toBeNull();
    // More holds the record's actions, Archive among them for staff.
    const more = onMore.mock.calls.at(-1)?.[0] as { onPress: () => void };
    await act(async () => { more.onPress(); });
    const sheet = container.querySelector('[role="dialog"][aria-label="More options"]') as HTMLElement;
    expect([...sheet.querySelectorAll('[role="button"]')].map((choice) => choice.getAttribute('aria-label')))
      // #14123: Share in a conversation names the task in a conversation.
      .toEqual(['Remind me and other actions', 'Share in a conversation', 'Attachments', 'Archive task']);
    // An iPhone refuses a sheet that opens while More is still closing, so
    // each choice that opens one waits until More is gone. On the real clock the
    // next frame could come before More was out of the page, and the window that
    // was then refused never came, however long the test waited.
    vi.useFakeTimers();
    try {
      await press(container, 'Remind me and other actions');
      expect(container.querySelector('[data-testid="workflow-actions"]')).toBeNull();
      await pass(300);
      expect(container.querySelector('[data-testid="workflow-actions"]')).not.toBeNull();
      await press(container, 'Dismiss');
      // On an ordinary phone the add actions come first.
      const run = vi.fn();
      const again = onMore.mock.calls.at(-1)?.[0] as { onPress: (add: unknown[]) => void };
      await act(async () => { again.onPress([{ label: 'New task', icon: 'checkbox-outline', run }]); });
      await press(container, 'New task');
      expect(run).not.toHaveBeenCalled();
      await pass(300);
      expect(run).toHaveBeenCalledTimes(1);
      expect(container.querySelector('[role="dialog"][aria-label="More options"]')).toBeNull();
    } finally { vi.useRealTimers(); }
  });

  // #16015: both choices closed the menu on an iPhone and opened nothing.
  const handovers: [string, string][] = [['Remind me and other actions', 'workflow-actions'], ['Share in a conversation', 'share-item']];
  const onBothPhones = handovers.flatMap(([label, name]): [string, string, 'ios' | 'android'][] => [[label, name, 'ios'], [label, name, 'android']]);
  const inBoth: [string, string, 'ios' | 'android', 'en' | 'es'][] = [];
  for (const [label, name, os] of onBothPhones) inBoth.push([label, name, os, 'en'], [label, name, os, 'es']);
  const spanish: Record<string, string> = { 'Remind me and other actions': 'Recordarme y otras acciones', 'Share in a conversation': 'Compartir en una conversación' };
  async function choose(label: string) {
    const shown = await show(staffApp);
    await act(async () => { shown.currentMore().onPress(); });
    await press(shown.container, label);
    return shown;
  }
  it.each(handovers)('opens %s on an iPhone once the menu has gone, never while it leaves', async (label, name) => {
    vi.useFakeTimers();
    try {
      const { container } = await choose(label);
      const next = () => container.querySelector(`[data-testid="${name}"]`);
      expect(container.querySelector('[role="dialog"]')).not.toBeNull();
      expect(next()).toBeNull();
      await pass(300);
      expect(next()).not.toBeNull();
      const told = vi.spyOn(Alert, 'alert');
      await pass(10_000);
      expect(next()).not.toBeNull();
      expect(told).not.toHaveBeenCalled();
    } finally { vi.useRealTimers(); }
  });
  it.each<'ios' | 'android'>(['ios', 'android'])('drops the previous action when More reopens before handoff on %s', async (os) => {
    setPlatform(os);
    const sheet = await import('../components/BottomSheet');
    const actual = await vi.importActual<typeof sheet>('../components/BottomSheet');
    const realSheet = vi.spyOn(sheet, 'BottomSheet').mockImplementation(actual.BottomSheet);
    vi.useFakeTimers();
    try {
      const { container, onMore } = await choose('Remind me and other actions');
      const reopen = () => act(async () => { (onMore.mock.calls.at(-1)?.[0] as { onPress: () => void }).onPress(); });
      expect(container.querySelector('[role="dialog"]')).toBeNull();
      await reopen();
      await pass(300);
      expect(container.querySelector('[data-testid="workflow-actions"]')).toBeNull();
      await press(container, 'Close');
      await pass(300);
      expect(container.querySelector('[role="dialog"]')).toBeNull();
      await reopen();
      await press(container, 'Attachments');
      await act(async () => { native.views.get('task-attachments')?.onLayout?.({ nativeEvent: { layout: { y: 500 } } }); });
      await reopen();
      await press(container, 'Close');
      await pass(300);
      expect(native.scrollTo).not.toHaveBeenCalled();
      const fresh = vi.fn();
      const menu = onMore.mock.calls.at(-1)?.[0] as { onPress: (add: unknown[]) => void };
      await act(async () => { menu.onPress([{ label: 'New task', run: fresh }]); });
      await press(container, 'New task');
      await pass(300);
      expect(fresh).toHaveBeenCalledOnce();
      // What New task opens has had its time to come up.
      await pass(600);
      await reopen();
      await press(container, 'Share in a conversation');
      await pass(300);
      expect(container.querySelectorAll('[data-testid="share-item"]')).toHaveLength(1);
      expect(fresh).toHaveBeenCalledOnce();
    } finally {
      realSheet.mockRestore();
      vi.useRealTimers();
    }
  });

  it.each(inBoth)('keeps a slow %s (%s) through another More press on %s in %s until it appears', async (label, name, os, lang) => {
    setPlatform(os);
    language.value = lang;
    vi.useFakeTimers();
    const told = vi.spyOn(Alert, 'alert');
    try {
      phone.delay = 1_500;
      const words = lang === 'es' ? spanish[label]! : label;
      const { container, currentMore } = await choose(words);
      const reopen = () => act(async () => { currentMore().onPress(); });
      await pass(1_000); // More has gone; its choice is still over 600 ms into opening.
      expect(currentMore().busy).toBe(true);
      expect(native.announce.mock.calls.map(([text]) => text)).toEqual([`${lang === 'es' ? 'Abriendo…' : 'Opening…'} ${words}`]);
      expect(container.querySelector('[role="dialog"]')).toBeNull();
      await reopen();
      expect(container.querySelector('[role="dialog"]')).toBeNull();
      await pass(1_000);
      const choice = container.querySelector(`[data-testid="${name}"]`);
      expect(choice).not.toBeNull();
      expect(currentMore().busy).toBe(false);
      await pass(4_000);
      expect(container.querySelector('[role="dialog"]')).toBe(choice);
      expect(told).not.toHaveBeenCalled();
      await press(container, 'Dismiss');
      await reopen();
      expect(byLabel(container, lang === 'es' ? 'Más opciones' : 'More options')).not.toBeNull();
    } finally { phone.delay = 0; told.mockRestore(); vi.useRealTimers(); }
  });

  // #17020: nobody hears about a task they cannot see. The message waits for the task and is then said once.
  const hidden: [string, Partial<typeof place>][] = [['under the app lock', { cover: 'covered' }], ['under another screen', { focused: false }]];
  const whileHidden = hidden.flatMap(([where, change]) => inBoth.map(([label, name, os, lang]): [string, string, string, 'ios' | 'android', 'en' | 'es', Partial<typeof place>] => [where, label, name, os, lang, change]));
  it.each(whileHidden)('keeps quiet %s while %s (%s) opens on %s in %s, and says it once on return', async (_where, label, name, os, lang, change) => {
    setPlatform(os);
    language.value = lang;
    vi.useFakeTimers();
    const told = vi.spyOn(Alert, 'alert');
    try {
      phone.delay = 7_000; // The window comes up only after the task is back.
      const words = lang === 'es' ? spanish[label]! : label;
      const { container, currentMore, again } = await choose(words);
      const said = () => native.announce.mock.calls.map(([text]) => text);
      await pass(250); // The choice is opening; its message is queued and not yet spoken.
      expect(currentMore().busy).toBe(true);
      expect(said()).toEqual([]);
      Object.assign(place, change);
      await again(staffApp);
      await pass(2_500);
      await again(staffApp); // The hidden task draws again and still says nothing.
      await pass(2_500);
      expect(currentMore().busy).toBe(true);
      expect(said()).toEqual([]);
      Object.assign(place, { focused: true, cover: 'none' });
      await again(staffApp);
      await pass(50);
      const opening = [`${lang === 'es' ? 'Abriendo…' : 'Opening…'} ${words}`];
      expect(said()).toEqual(opening);
      expect(container.querySelector('[role="dialog"]')).toBeNull();
      await again(staffApp);
      await pass(5_000);
      expect(container.querySelector(`[data-testid="${name}"]`)).not.toBeNull();
      expect(currentMore().busy).toBe(false);
      expect(said()).toEqual(opening);
      expect(told).not.toHaveBeenCalled();
    } finally { phone.delay = 0; told.mockRestore(); vi.useRealTimers(); }
  });

  // Seen on a Pixel 10a, December 31, 2026: More pressed again before the chosen window covered the page opened over it. Once
  // More was closed, the phone said that the window on the screen "did not open", and took it away.
  it.each(onBothPhones)('keeps %s (%s) when More is pressed again while it comes up, and never says it did not open, on %s', async (label, name, os) => {
    setPlatform(os);
    vi.useFakeTimers();
    try {
      const { container, onMore } = await choose(label);
      const again = () => act(async () => { (onMore.mock.calls.at(-1)?.[0] as { onPress: () => void }).onPress(); });
      const next = () => container.querySelector(`[data-testid="${name}"]`);
      const menu = () => container.querySelector('[role="dialog"][aria-label="More options"]');
      const told = vi.spyOn(Alert, 'alert');
      await pass(250);
      expect(next()).not.toBeNull();
      await again();
      await pass(300);
      expect(menu()).toBeNull();
      expect(next()).not.toBeNull();
      await pass(10_000);
      expect(next()).not.toBeNull();
      expect(told).not.toHaveBeenCalled();
      // The page can be pressed again only when no window is over it: More opens, alone, and nothing is said about the old choice.
      if (os === 'android') {
        await again();
        await pass(300);
        expect(menu()).not.toBeNull();
        expect(next()).toBeNull();
        await press(container, 'Attachments');
        await pass(10_000);
        expect(container.querySelector('[role="dialog"]')).toBeNull();
        expect(told).not.toHaveBeenCalled();
      }
    } finally { vi.useRealTimers(); }
  });

  it('takes one choice when another is touched while the menu slides away', async () => {
    vi.useFakeTimers();
    try {
      const { container } = await choose('Share in a conversation');
      await press(container, 'Remind me and other actions');
      await pass(2_000);
      expect(container.querySelector('[data-testid="share-item"]')).not.toBeNull();
      expect(container.querySelector('[data-testid="workflow-actions"]')).toBeNull();
    } finally { vi.useRealTimers(); }
  });
  it('opens on its choices again after Archive was touched while the menu slid away', async () => {
    vi.useFakeTimers();
    try {
      const { container, onMore } = await choose('Attachments');
      await press(container, 'Archive task');
      await pass(2_000);
      await act(async () => { (onMore.mock.calls.at(-1)?.[0] as { onPress: () => void }).onPress(); });
      await pass(300);
      expect(byLabel(container, 'Share in a conversation')).not.toBeNull();
      expect(container.querySelector('[data-testid="archive-confirm"]')).toBeNull();
    } finally { vi.useRealTimers(); }
  });
  it.each(handovers)('opens %s on Android too once the menu has gone', async (label, name) => {
    setPlatform('android');
    vi.useFakeTimers();
    try {
      const { container } = await choose(label);
      await pass(300);
      expect(container.querySelector(`[data-testid="${name}"]`)).not.toBeNull();
    } finally { vi.useRealTimers(); }
  });
  it.each(handovers)('releases More when %s (%s) is dismissed before reporting presentation', async (label) => {
    vi.useFakeTimers();
    const told = vi.spyOn(Alert, 'alert');
    try {
      phone.delay = 1_500;
      const { container, currentMore } = await choose(label);
      await pass(250); // Dismiss at handoff, before queued speech is dispatched.
      expect(currentMore().busy).toBe(true);
      await act(async () => { phone.dismiss!(); });
      expect(currentMore().busy).toBe(false);
      await act(async () => { currentMore().onPress(); });
      await pass(5_000);
      expect(byLabel(container, 'More options')).not.toBeNull();
      expect(native.announce).not.toHaveBeenCalled();
      expect(told).not.toHaveBeenCalled();
    } finally { phone.delay = 0; told.mockRestore(); vi.useRealTimers(); }
  });
  it.each(inBoth)('keeps the original refusal and retry for %s (%s) on %s in %s even if Actions is restored during Share', async (label, name, os, lang) => {
    setPlatform(os);
    vi.useFakeTimers();
    const told = vi.spyOn(Alert, 'alert').mockImplementation(() => {});
    try {
      language.value = lang;
      const words = lang === 'es' ? spanish[label]! : label;
      phone.refuses = true;
      const { container, currentMore } = await choose(words);
      await pass(1_000);
      if (name === 'share-item') await act(async () => { phone.restoredActionsShown!(); });
      await pass(3_200); // The mock hands over at 250 ms; one tick remains.
      expect(told).not.toHaveBeenCalled();
      expect(currentMore().busy).toBe(true);
      await act(async () => { currentMore().onPress(); });
      expect(container.querySelector('[role="dialog"]')).toBeNull();
      await act(async () => { await vi.advanceTimersByTimeAsync(49); });
      expect(told).not.toHaveBeenCalled();
      await act(async () => { await vi.advanceTimersByTimeAsync(1); });
      expect(told).toHaveBeenCalledTimes(1);
      expect(currentMore().busy).toBe(false);
      expect(told.mock.calls[0]?.slice(0, 2)).toEqual(lang === 'es' ? [`No se abrió «${words}»`, 'Abre el menú y vuelve a intentarlo.'] : [`“${words}” did not open`, 'Open the menu and try again.']);
      phone.refuses = false;
      phone.delay = 1_500;
      await act(async () => { currentMore().onPress(); });
      await press(container, words);
      await pass(10_000);
      const opening = `${lang === 'es' ? 'Abriendo…' : 'Opening…'} ${words}`;
      expect(native.announce.mock.calls.map(([text]) => text)).toEqual([opening, opening]);
      expect(container.querySelector(`[data-testid="${name}"]`)).not.toBeNull();
      expect(told).toHaveBeenCalledTimes(1);
    } finally { phone.refuses = false; phone.delay = 0; told.mockRestore(); vi.useRealTimers(); }
  });

  it('says why the comment field is away after a failed session check, and brings it back', async () => {
    const { container, again } = await show(staffApp);
    const refresh = vi.fn(async () => undefined);
    await again({ ...staffApp, refresh, resumeDraftReads: { dashboard: false, memberships: false, staff: false } });
    expect(byLabel(container, 'Comment on this task')).toBeNull();
    await act(async () => { noteResumeDraftReadFailure({ status: 0 }); });
    expect(container.textContent).toContain('Your saved work could not be checked. Check your connection and try again.');
    await press(container, 'Try again');
    expect(refresh).toHaveBeenCalledExactlyOnceWith('user-refresh');
    await again(staffApp);
    expect(container.textContent).not.toContain('could not be checked');
    expect(byLabel(container, 'Comment on this task')).not.toBeNull();
  });

  it('reads every field as plain text for a worker, with no comment field and no Archive (W13)', async () => {
    const { container, onMore } = await show(memberApp);
    expect(byLabel(container, 'Status: in progress')?.getAttribute('role')).not.toBe('button');
    const rows = container.querySelector('[data-testid="task-field-rows"]') as HTMLElement;
    expect(rows.querySelectorAll('[role="button"]')).toHaveLength(0);
    expect(byLabel(rows, 'Assignee: Maria Santos')).not.toBeNull();
    expect([...container.querySelectorAll('[data-testid="task-checklist"] [role="checkbox"]')].every((item) => item.getAttribute('aria-disabled') === 'true')).toBe(true);
    expect(byLabel(container, 'Comment on this task')).toBeNull();
    const more = onMore.mock.calls.at(-1)?.[0] as { onPress: () => void };
    await act(async () => { more.onPress(); });
    expect(byLabel(container, 'Archive task')).toBeNull();
    expect(byLabel(container, 'Remind me and other actions')).not.toBeNull();
  });

  it('replaces the checklist confirmation when a field sheet saves', async () => {
    const { container } = await show(staffApp, linkedChecklistData());
    const checked = linkedChecklistData(true);
    loadTaskScreen.mockResolvedValue(checked);
    toggleTaskChecklistItem.mockResolvedValue(checked.task);
    await press(container, 'Print the fictional agenda');
    expect(container.textContent).toContain('Saved');

    loadTaskScreen.mockResolvedValue({ ...checked, task: { ...checked.task, priority: 'low' } });
    await press(container, 'Priority: High');
    taskRpc.mockResolvedValueOnce({ data: [{ id: checked.task.id, priority: 'low', updated_at: '2026-08-01T12:00:00.123457Z' }], error: null });
    await press(container, 'Low');
    expect(container.textContent).toContain('Saved. Priority is now Low.');
    expect(container.textContent?.match(/Saved/g)).toHaveLength(1);
  });

  it('ticks a checklist line, and a task changed elsewhere says so and is read again', async () => {
    const { container } = await show(staffApp);
    const saved = screenData({ updatedAt: '2026-08-01T12:05:00Z', description: 'Book the room early.\n- [x] Book the room\n- [x] Print the agenda' });
    toggleTaskChecklistItem.mockResolvedValueOnce(saved.task);
    loadTaskScreen.mockResolvedValue(saved);
    await press(container, 'Print the agenda');
    expect(toggleTaskChecklistItem).toHaveBeenCalledWith(writer, expect.objectContaining({ id: 'task-1', updatedAt: '2026-08-01T12:00:00Z' }), 2);
    expect(container.textContent).toContain('Checklist, 2 of 2 done');
    toggleTaskChecklistItem.mockRejectedValueOnce(new TaskEditError('changed'));
    await press(container, 'Book the room');
    expect(container.textContent).toContain('This task changed elsewhere. Read it again before retrying.');
    expect(loadTaskScreen).toHaveBeenCalledTimes(3);
  });

  it('retains an overlong comment until corrected and counts trimmed Unicode characters', async () => {
    const { container } = await show(staffApp);
    const full = '😀'.repeat(2000);
    await typeComment(container, full + 'x');
    expect(commentField(container)?.value).toBe(full + 'x');
    expect(byLabel(container, 'Post comment')?.getAttribute('aria-description')).toContain('2,000');
    expect(addTaskComment).not.toHaveBeenCalled();
    await typeComment(container, ' ' + full + ' ');
    await press(container, 'Post comment');
    expect(addTaskComment).toHaveBeenCalledOnce();
  });

  // #17019: a keyboard passes a greyed button by, so the reason must stand there with nothing pressed.
  it.each<['ios' | 'android', 'en' | 'es', string, string, string]>([
    ['ios', 'en', 'Post comment', 'Write a comment first.', 'Shorten this text to 2,000 characters or fewer.'],
    ['android', 'en', 'Post comment', 'Write a comment first.', 'Shorten this text to 2,000 characters or fewer.'],
    ['ios', 'es', 'Publicar comentario', 'Escribe un comentario primero.', 'Acorta el texto a 2,000 caracteres o menos.'],
    ['android', 'es', 'Publicar comentario', 'Escribe un comentario primero.', 'Acorta el texto a 2,000 caracteres o menos.'],
  ])('says under Post comment why it is greyed, once and without a press (%s, %s)', async (platform, lang, post, empty, long) => {
    setPlatform(platform);
    language.value = lang;
    const { container } = await show(staffApp);
    const times = (words: string) => (container.textContent ?? '').split(words).length - 1;
    expect(times(empty)).toBe(1);
    expect(byLabel(container, post)?.getAttribute('aria-description')).toBe(empty);
    await press(container, post);
    expect(times(empty)).toBe(1);
    await typeComment(container, 'Agenda printed.');
    expect(byLabel(container, post)?.getAttribute('aria-disabled')).not.toBe('true');
    expect(times(empty) + times(long)).toBe(0);
    await typeComment(container, 'x'.repeat(2001));
    expect([times(empty), times(long)]).toEqual([0, 1]);
    expect(addTaskComment).not.toHaveBeenCalled();
  });

  it('keeps a comment the session refused before sending, with Retry; a posted comment clears the field and reads the task again', async () => {
    const { container } = await show(staffApp);
    await typeComment(container, 'Agenda printed.');
    addTaskComment.mockRejectedValueOnce(new WriterSessionChanged());
    await press(container, 'Post comment');
    expect(addTaskComment).toHaveBeenCalledWith(writer, 'task-1', 'Agenda printed.');
    expect(container.textContent).toContain('The comment could not be posted. Your comment is still here.');
    expect(commentField(container)?.value).toBe('Agenda printed.');
    addTaskComment.mockResolvedValueOnce(undefined);
    await press(container, 'Retry');
    expect(commentField(container)?.value).toBe('');
    expect(loadTaskScreen).toHaveBeenCalledTimes(2);
  });

  // #16388: a demo visitor's comment is answered on the phone and kept nowhere,
  // so it is no post that may have landed.
  it('keeps a demo visitor\'s comment open and editable when it was practice', async () => {
    const { container } = await show(staffApp);
    await typeComment(container, 'Agenda printed.');
    addTaskComment.mockRejectedValueOnce({ code: '42501', message: 'Practice only', details: null, hint: 'shared-demo-practice-only' });
    await press(container, 'Post comment');
    expect(container.textContent).toContain('The comment could not be posted. Your comment is still here.');
    expect(commentField(container)?.value).toBe('Agenda printed.');
    expect(container.textContent).not.toContain('Post again');
    expect(container.textContent).toContain('Retry');
  });

  // #13716: the server takes a comment with no key, so an
  // answer that is not the writer's own refusal may mean it was posted.
  it('keeps a comment with an unknown outcome locked as unconfirmed, reads the task first, and posts it again only when asked', async () => {
    const { container, again } = await show(staffApp);
    await typeComment(container, 'Agenda printed.');
    const reread = deferred<TaskScreenData>();
    loadTaskScreen.mockReturnValueOnce(reread.promise);
    addTaskComment.mockRejectedValueOnce(new TaskEditError('failed'));
    await press(container, 'Post comment');
    expect(container.textContent).toContain('We could not confirm this comment was posted. Check the comments above first: posting it again may add it twice.');
    expect(container.textContent).not.toContain('The comment could not be posted.');
    expect(byLabel(container, 'Retry')).toBeNull();
    expect(commentField(container)?.value).toBe('Agenda printed.');
    expect(commentField(container)?.disabled).toBe(true);
    // The task is read again first, and Post again waits for that read.
    expect(loadTaskScreen).toHaveBeenCalledTimes(2);
    expect(byLabel(container, 'Post again')?.getAttribute('aria-disabled')).toBe('true');
    expect(byLabel(container, 'Post again')?.getAttribute('aria-description')).toBe('Reading the comments again…');
    await act(async () => { reread.resolve(screenData()); });
    await settle();
    expect(byLabel(container, 'Post again')?.getAttribute('aria-disabled')).not.toBe('true');
    // The unconfirmed comment outlasts a session check too.
    await again(bootingApp);
    expect(commentField(container)).toBeNull();
    await again(staffApp);
    expect(container.textContent).toContain('We could not confirm this comment was posted.');
    expect(commentField(container)?.value).toBe('Agenda printed.');
    expect(addTaskComment).toHaveBeenCalledTimes(1);
    addTaskComment.mockResolvedValueOnce(undefined);
    await press(container, 'Post again');
    expect(addTaskComment).toHaveBeenCalledTimes(2);
    expect(commentField(container)?.value).toBe('');
    expect(commentField(container)?.disabled).toBe(false);
  });

  // #13716: a read again that fails does not count as
  // having checked; it says so, offers its own Retry, and keeps Discard.
  it('keeps Post again closed after a failed read again, says so, and opens it after a read that succeeds', async () => {
    const { container } = await show(staffApp);
    await typeComment(container, 'Agenda printed.');
    loadTaskScreen.mockRejectedValueOnce(new Error('offline'));
    addTaskComment.mockRejectedValueOnce(new TaskEditError('failed'));
    await press(container, 'Post comment');
    expect(loadTaskScreen).toHaveBeenCalledTimes(2);
    expect(container.textContent).toContain('The comments could not be read again. Read them again before posting this comment again.');
    expect(byLabel(container, 'Post again')?.getAttribute('aria-disabled')).toBe('true');
    expect(byLabel(container, 'Post again')?.getAttribute('aria-description')).toBe('Read the comments again first.');
    // The alert says it already; no second copy stands under the button.
    expect(container.textContent).not.toContain('Read the comments again first.');
    expect(byLabel(container, 'Discard')?.getAttribute('aria-disabled')).not.toBe('true');
    // The task stays shown through the failed read.
    expect(container.textContent).toContain('Prepare the August meeting');
    await press(container, 'Read the comments again');
    expect(loadTaskScreen).toHaveBeenCalledTimes(3);
    expect(container.textContent).not.toContain('The comments could not be read again.');
    expect(byLabel(container, 'Post again')?.getAttribute('aria-disabled')).not.toBe('true');
    expect(addTaskComment).toHaveBeenCalledTimes(1);
  });

  // #13716: a read that never answers ends in the failed
  // state and its Try again, not a loading screen forever.
  it('ends a stalled read of the task in the failed state with Try again', async () => {
    deadline.ms = 20;
    app = staffApp;
    loadTaskScreen.mockReturnValueOnce(new Promise(() => undefined));
    view = await render(<TaskScreenContent taskID="task-1" onTitle={vi.fn()} onMore={vi.fn()} />);
    expect(view.container.textContent).toContain('Loading task…');
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 40); }); });
    await settle();
    expect(view.container.textContent).toContain('The task could not be loaded.');
    loadTaskScreen.mockResolvedValueOnce(screenData());
    await press(view.container, 'Try again');
    expect(view.container.textContent).toContain('Prepare the August meeting');
  });

  // Record 15068: a comment waits for its answer with no read deadline, as on
  // the website. One slower than the deadline is posted once, never locked as
  // unconfirmed, and the field clears.
  it('posts a slow comment once with no unconfirmed lock', async () => {
    const { container } = await show(staffApp);
    await typeComment(container, 'Agenda printed.');
    const answer = Promise.withResolvers<undefined>();
    addTaskComment.mockReturnValueOnce(answer.promise);
    deadline.ms = 5;
    await press(container, 'Post comment');
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 40); }); });
    expect(container.textContent).not.toContain('We could not confirm');
    await act(async () => { answer.resolve(undefined); });
    await settle();
    expect(addTaskComment).toHaveBeenCalledTimes(1);
    expect(container.textContent).not.toContain('We could not confirm');
    expect(commentField(container)?.value).toBe('');
  });

  it('lets an unconfirmed comment be discarded', async () => {
    const { container } = await show(staffApp);
    await typeComment(container, 'Agenda printed.');
    addTaskComment.mockRejectedValueOnce(new TaskEditError('not_allowed'));
    await press(container, 'Post comment');
    await press(container, 'Discard');
    expect(commentField(container)?.value).toBe('');
    expect(container.textContent).not.toContain('We could not confirm');
    expect(addTaskComment).toHaveBeenCalledTimes(1);
  });

  // #13716: the app's session check on return to the
  // foreground hides the field for a moment; the typed comment comes back.
  it('keeps an unsent comment through a session check for the same person, and not for another', async () => {
    const { container, again } = await show(staffApp);
    await typeComment(container, 'Agenda printed.');
    await again(bootingApp);
    expect(commentField(container)).toBeNull();
    await again(staffApp);
    expect(commentField(container)?.value).toBe('Agenda printed.');
    await again({ ...staffApp, session: { user: { id: 'someone-else' }, access_token: accessToken } });
    expect(commentField(container)?.value).toBe('');
  });

  // #16739: a comment that was typed and not saved goes with the role; the page says so, and only then.
  describe.each<['ios' | 'android', 'en' | 'es', string]>([
    ['ios', 'en', 'What you typed and did not save is erased.'], ['android', 'en', 'What you typed and did not save is erased.'],
    ['ios', 'es', 'Se borra lo que escribiste y no guardaste.'], ['android', 'es', 'Se borra lo que escribiste y no guardaste.'],
  ])('a dropped comment on %s in %s', (platform, lang, erased) => {
    const openPage = async () => {
      setPlatform(platform); language.value = lang; app = staffApp;
      loadTaskScreen.mockResolvedValue(screenData());
      view = await render(<TaskRoute />); await settle();
      return async (next: Record<string, unknown>) => { app = next; await view!.rerender(<TaskRoute />); await settle(); };
    };
    const field = () => byLabel(view!.container, lang === 'es' ? 'Comentar esta tarea' : 'Comment on this task') as HTMLTextAreaElement;
    const type = async (text: string) => {
      await act(async () => {
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field()), 'value')?.set?.call(field(), text);
        field().dispatchEvent(new Event('input', { bubbles: true }));
      });
    };
    const said = () => view!.container.textContent?.split(erased).length ?? 0;

    it('says so when the last staff role ends, also after the task was read again', async () => {
      const again = await openPage();
      await type('Agenda printed.');
      expect(said()).toBe(1);
      await again(memberApp);
      expect(said()).toBe(2);
      expect(view!.container.textContent).toContain('Prepare the August meeting');
      expect(view!.container.textContent).not.toContain('Agenda printed.');
    });

    // Every way the server can take the task away. Nothing else draws the page afterwards: it stands idle.
    it.each<[string, () => Promise<void>]>([
      ['at a read that finds no task', async () => {
        loadTaskScreen.mockResolvedValue(null);
        toggleTaskChecklistItem.mockResolvedValue(screenData().task);
        await press(view!.container, 'Print the agenda');
      }],
      ['at a read it refuses', async () => {
        loadTaskScreen.mockRejectedValue(new TaskEditError('not_allowed'));
        toggleTaskChecklistItem.mockResolvedValue(screenData().task);
        await press(view!.container, 'Print the agenda');
      }],
      ['at another save it refuses', async () => {
        toggleTaskChecklistItem.mockRejectedValue(new TaskEditError('not_allowed'));
        await press(view!.container, 'Print the agenda');
      }],
      ['after the comment could not be posted', async () => {
        loadTaskScreen.mockResolvedValue(null);
        addTaskComment.mockRejectedValue(new TypeError('Network request failed'));
        await press(view!.container, lang === 'es' ? 'Publicar comentario' : 'Post comment');
      }],
    ])('says so by itself when the server takes the task away %s', async (_name, takeAway) => {
      await openPage();
      await type('Agenda printed.');
      expect(said()).toBe(1);
      await takeAway();
      expect(view!.container.textContent).toContain(lang === 'es' ? 'Esta tarea ya no está disponible.' : 'This task is no longer available.');
      expect(view!.container.textContent).not.toContain('Agenda printed.');
      expect(said()).toBe(2);
    });

    // The title in the top bar was never there, so not even its leaving draws the page again.
    it.each<[string, () => void]>([
      ['finds no task', () => { loadTaskScreen.mockResolvedValue(null); }],
      ['is refused', () => { loadTaskScreen.mockRejectedValue(new TaskEditError('not_allowed')); }],
    ])('says so by itself when the page is opened again, with the comment still waiting, and its first read %s', async (_name, answer) => {
      await openPage();
      await type('Agenda printed.');
      await view!.unmount();
      answer();
      view = await render(<TaskRoute />); await settle();
      expect(view.container.textContent).toContain(lang === 'es' ? 'Esta tarea ya no está disponible.' : 'This task is no longer available.');
      expect(said()).toBe(2);
    });

    it('says nothing when the task goes and nothing was typed', async () => {
      await openPage();
      loadTaskScreen.mockResolvedValue(null);
      toggleTaskChecklistItem.mockResolvedValue(screenData().task);
      await press(view!.container, 'Print the agenda');
      expect(view!.container.textContent).toContain(lang === 'es' ? 'Esta tarea ya no está disponible.' : 'This task is no longer available.');
      expect(said()).toBe(1);
    });

    it('says nothing after a session check, with an empty field, or after the comment was posted', async () => {
      const again = await openPage();
      await type('Agenda printed.');
      await again(bootingApp);
      await again(staffApp);
      expect(field().value).toBe('Agenda printed.');
      addTaskComment.mockResolvedValue(undefined);
      await press(view!.container, lang === 'es' ? 'Publicar comentario' : 'Post comment');
      expect(field().value).toBe('');
      await again(memberApp);
      expect(said()).toBe(1);
    });
  });

  // #13716: a file picked for the task waits in the route's
  // task document handoff through the same session check.
  it('keeps a picked file through a session check, through the route\'s task document handoff', async () => {
    const { container, onMore, again } = await show(staffApp, screenData(), true);
    const more = onMore.mock.calls.at(-1)?.[0] as { onPress: () => void };
    await act(async () => { more.onPress(); });
    await press(container, 'Attachments');
    expect(container.querySelector('[data-testid="attachments"]')).not.toBeNull();
    expect(panel.last?.canWrite).toBe(true);
    const handoff = panel.last?.documentHandoff;
    expect(handoff).toBeDefined();
    await act(async () => { handoff?.choose(); });
    await settle();
    expect(panel.last?.documentHandoff?.candidate).toEqual(picked);
    await again(bootingApp);
    expect(container.querySelector('[data-testid="attachments"]')).toBeNull();
    await again(staffApp);
    expect(container.querySelector('[data-testid="attachments"]')).not.toBeNull();
    expect(panel.last?.canWrite).toBe(true);
    expect(panel.last?.documentHandoff?.candidate).toEqual(picked);
  });

  // #13716: a read that started before a tick must not put it back.
  it('keeps a ticked checklist line when an older read of the task lands after it', async () => {
    const { container } = await show(staffApp);
    const stale = deferred<TaskScreenData>();
    loadTaskScreen.mockReturnValueOnce(stale.promise);
    await typeComment(container, 'Agenda printed.');
    addTaskComment.mockResolvedValueOnce(undefined);
    await press(container, 'Post comment');
    expect(loadTaskScreen).toHaveBeenCalledTimes(2);
    loadTaskScreen.mockResolvedValueOnce({ ...screenData(), comments: [...screenData().comments, { id: 'c2', authorId: 'me', body: 'Agenda printed.', at: '2026-08-02T16:00:00Z' }] });
    toggleTaskChecklistItem.mockResolvedValueOnce(screenData({ description: 'Book the room early.\n- [x] Book the room\n- [x] Print the agenda', updatedAt: '2026-08-01T12:05:00Z' }).task);
    await press(container, 'Print the agenda');
    expect(container.textContent).toContain('Checklist, 2 of 2 done');
    await act(async () => { stale.resolve({ ...screenData(), comments: [...screenData().comments, { id: 'c2', authorId: 'me', body: 'Agenda printed.', at: '2026-08-02T16:00:00Z' }] }); });
    await settle();
    expect(container.textContent).toContain('Checklist, 2 of 2 done');
    // The post-save read also includes the comment; the superseded read is ignored.
    expect(container.querySelector('[data-testid="task-comments"]')?.textContent).toContain('Agenda printed.');
  });

  // Ledger 1535 (device look): Attachments from More opened at the very
  // bottom of the page, so the choice seemed to do nothing.
  it('opens the attachments right under the field rows', async () => {
    const { container, onMore } = await show(staffApp);
    const more = onMore.mock.calls.at(-1)?.[0] as { onPress: () => void };
    await act(async () => { more.onPress(); });
    await press(container, 'Attachments');
    const section = container.querySelector('[data-testid="task-attachments"]') as HTMLElement;
    const rows = container.querySelector('[data-testid="task-field-rows"]') as HTMLElement;
    const activity = container.querySelector('[data-testid="task-activity"]') as HTMLElement;
    expect(rows.compareDocumentPosition(section) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(section.compareDocumentPosition(activity) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  // #13754: the screen reader moves to the attachments only
  // once the More sheet's closing modal is gone, and the page scrolls to them
  // even when their layout arrives after that.
  it('moves the screen reader to the attachments after the More sheet has closed, and scrolls once their layout is known', async () => {
    const { container, onMore } = await show(staffApp);
    const more = onMore.mock.calls.at(-1)?.[0] as { onPress: () => void };
    await act(async () => { more.onPress(); });
    await press(container, 'Attachments');
    // The sheet is still closing: it holds the screen reader, so nothing moves yet.
    expect(container.querySelector('[role="dialog"][aria-label="More options"]')).not.toBeNull();
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 260); }); });
    expect(container.querySelector('[role="dialog"][aria-label="More options"]')).toBeNull();
    // Closed, but the section has not reported its layout yet.
    expect(native.focus).not.toHaveBeenCalled();
    expect(native.scrollTo).not.toHaveBeenCalled();
    await act(async () => { native.views.get('task-attachments')?.onLayout?.({ nativeEvent: { layout: { y: 640 } } }); });
    expect(native.scrollTo).toHaveBeenCalledExactlyOnceWith({ y: 632, animated: false });
    expect(native.focus).toHaveBeenCalledExactlyOnceWith(expect.anything(), 'focus');
    // A later layout of the same section does not scroll again.
    await act(async () => { native.views.get('task-attachments')?.onLayout?.({ nativeEvent: { layout: { y: 700 } } }); });
    expect(native.scrollTo).toHaveBeenCalledTimes(1);
  });

  it('scrolls and moves the screen reader when the layout came before the sheet finished closing', async () => {
    const { container, onMore } = await show(staffApp);
    const more = onMore.mock.calls.at(-1)?.[0] as { onPress: () => void };
    await act(async () => { more.onPress(); });
    await press(container, 'Attachments');
    await act(async () => { native.views.get('task-attachments')?.onLayout?.({ nativeEvent: { layout: { y: 500 } } }); });
    // Several frames into the close the modal still holds the screen reader.
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 100); }); });
    expect(container.querySelector('[role="dialog"][aria-label="More options"]')).not.toBeNull();
    expect(native.focus).not.toHaveBeenCalled();
    expect(native.scrollTo).not.toHaveBeenCalled();
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 160); }); });
    expect(native.scrollTo).toHaveBeenCalledExactlyOnceWith({ y: 492, animated: false });
    expect(native.focus).toHaveBeenCalledExactlyOnceWith(expect.anything(), 'focus');
  });

  // Ledger 1535 (device look): More's row says what it opens, and its icons
  // keep pace with the text size.
  it('names More\'s actions row without promising a message, and grows its icons with the text size', async () => {
    native.fontScale = 3.1;
    const { container, onMore } = await show(staffApp);
    const more = onMore.mock.calls.at(-1)?.[0] as { onPress: () => void };
    await act(async () => { more.onPress(); });
    const sheet = container.querySelector('[role="dialog"][aria-label="More options"]') as HTMLElement;
    expect(sheet.textContent).not.toContain('message about this');
    expect([...sheet.querySelectorAll('i[data-icon]')].map((icon) => icon.getAttribute('data-size'))).toEqual(['40', '40', '40', '40']);
  });

  // Ledger 1535 (#13716): a checklist answer that arrives after a newer
  // read of the task does not put back what that read changed.
  it('keeps a newer read of the task when a slower checklist answer lands after it', async () => {
    const { container } = await show(staffApp);
    const tick = deferred<TaskScreenData['task']>();
    toggleTaskChecklistItem.mockReturnValueOnce(tick.promise);
    await press(container, 'Print the agenda');
    // A newer read lands first (after a comment): someone set the priority to Low.
    loadTaskScreen.mockResolvedValueOnce(screenData({ priority: 'low', updatedAt: '2026-08-01T12:10:00Z',
      description: 'Book the room early.\n- [x] Book the room\n- [x] Print the agenda' }));
    await typeComment(container, 'Agenda printed.');
    addTaskComment.mockResolvedValueOnce(undefined);
    await press(container, 'Post comment');
    expect(byLabel(container, 'Priority: Low')).not.toBeNull();
    await act(async () => { tick.resolve(screenData({ updatedAt: '2026-08-01T12:05:00Z', description: 'Book the room early.\n- [x] Book the room\n- [x] Print the agenda' }).task); });
    await settle();
    expect(byLabel(container, 'Priority: Low')).not.toBeNull();
    expect(byLabel(container, 'Priority: High')).toBeNull();
  });

  // #13716: the newest comments are read, and older ones are named.
  it('says when older comments are not shown', async () => {
    const { container } = await show(staffApp, { ...screenData(), olderComments: true });
    expect(container.querySelector('[data-testid="task-comments"]')?.textContent).toContain('Only the newest 200 comments are shown here. Older comments are on the website.');
  });

  // #17129: until the task is read nobody can open a More without Share, Remind me or Archive.
  it('says that it is still being read, hands over its own More once it is read, and none when it cannot be', async () => {
    const first = deferred<TaskScreenData>();
    app = staffApp;
    loadTaskScreen.mockReturnValueOnce(first.promise);
    const onMore = vi.fn();
    view = await render(<TaskScreenContent taskID="task-1" onTitle={vi.fn()} onMore={onMore} />);
    await settle();
    expect(onMore.mock.lastCall).toEqual([{ reading: true }]);
    await act(async () => { first.reject(new TaskEditError('failed')); });
    await settle();
    expect(view.container.textContent).toContain('The task could not be loaded.');
    expect(onMore.mock.lastCall).toEqual([null]);
    const second = deferred<TaskScreenData>();
    loadTaskScreen.mockReturnValueOnce(second.promise);
    await press(view.container, 'Try again');
    expect(onMore.mock.lastCall).toEqual([{ reading: true }]);
    await act(async () => { second.resolve(screenData()); });
    await settle();
    expect(onMore.mock.lastCall).toEqual([{ busy: false, onPress: expect.any(Function) }]);
  });

  it('says a task that is archived or out of reach is no longer available', async () => {
    const { container, onMore } = await show(staffApp, null);
    expect(container.textContent).toContain('This task is no longer available.');
    expect(onMore.mock.lastCall).toEqual([null]);
    expect(onMore).not.toHaveBeenCalledWith(expect.objectContaining({ onPress: expect.any(Function) }));
  });

  // BUG-UNIONGROUND-PHONE-TASK-FIELD-CONCURRENCY-20261216 (#14464): field saves
  // send the task's updatedAt as p_expected_updated_at and advance it from the
  // saved row so immediate Undo uses the fresh version before reload settles.
  it('passes p_expected_updated_at on field saves and uses the saved updated_at for immediate Undo', async () => {
    const { container } = await show(staffApp);
    const firstReload = deferred<TaskScreenData>();
    loadTaskScreen.mockReturnValueOnce(firstReload.promise);
    taskRpc.mockResolvedValueOnce({ data: [{ id: 'task-1', status: 'done', updated_at: '2026-08-01T12:01:00Z' }], error: null });
    await press(container, 'Status: In progress');
    await press(container, 'Done');
    expect(taskRpc).toHaveBeenNthCalledWith(1, 'update_chapter_task_fields', {
      p_task_id: 'task-1',
      p_fields: { status: 'done' },
      p_expected_updated_at: '2026-08-01T12:00:00Z',
    });
    expect(container.textContent).toContain('Saved. Status is now Done.');

    // Undo immediately before the first reload returns: must send the new updated_at.
    loadTaskScreen.mockResolvedValueOnce(screenData({ status: 'in_progress', updatedAt: '2026-08-01T12:02:00Z' }));
    taskRpc.mockResolvedValueOnce({ data: [{ id: 'task-1', status: 'in_progress', updated_at: '2026-08-01T12:02:00Z' }], error: null });
    await press(container, 'Undo');
    expect(taskRpc).toHaveBeenNthCalledWith(2, 'update_chapter_task_fields', {
      p_task_id: 'task-1',
      p_fields: { status: 'in_progress' },
      p_expected_updated_at: '2026-08-01T12:01:00Z',
    });
    expect(container.textContent).toContain('Undone. Status is back to In progress.');

    // Even if the older reload resolved now, it must not regress the undone status.
    await act(async () => { firstReload.resolve(screenData({ status: 'done', updatedAt: '2026-08-01T12:01:00Z' })); });
    await settle();
    expect(byLabel(container, 'Status: In progress')).not.toBeNull();
  });

  // #16229: My work under or beside this page no longer reads with every check
  // for messages, so a saved field tells it to read.
  it('tells My work to read again after a field is saved, and not after a refusal', async () => {
    const { container } = await show(staffApp);
    const readAgain = vi.fn();
    const stop = onWorkChanged(readAgain);
    try {
      taskRpc.mockResolvedValueOnce({ data: null, error: { code: '42501', message: 'refused' } });
      await press(container, 'Status: In progress');
      await press(container, 'Done');
      expect(readAgain).not.toHaveBeenCalled();
      await press(container, 'Status: In progress');
      taskRpc.mockResolvedValueOnce({ data: [{ id: 'task-1', status: 'done', updated_at: '2026-08-01T12:01:00Z' }], error: null });
      await press(container, 'Done');
      expect(readAgain).toHaveBeenCalledOnce();
    } finally { stop(); }
  });

  // BUG-UNIONGROUND-PHONE-TASK-FIELD-CONCURRENCY-20261216 (#14464):
  // a slower field save answer — even within the same millisecond at PostgreSQL
  // microsecond precision — must not overwrite a newer read before any follow-up reload settles.
  it('keeps a newer read of the task when a slower field save lands after it', async () => {
    const { container } = await show(staffApp);
    const slowSave = deferred<{ data: unknown; error: unknown }>();
    taskRpc.mockReturnValueOnce(slowSave.promise);
    await press(container, 'Status: In progress');
    await press(container, 'Done');
    // A newer read lands first (after a comment): status is now Needs review at 12:01:00.123900.
    loadTaskScreen.mockResolvedValueOnce(screenData({ status: 'needs_review', updatedAt: '2026-08-01T12:01:00.123900+00:00' }));
    await typeComment(container, 'Status moved elsewhere.');
    addTaskComment.mockResolvedValueOnce(undefined);
    await press(container, 'Post comment');
    expect(byLabel(container, 'Status: Needs review')).not.toBeNull();
    // Hold the reload that onSaved triggers so patchTask itself is proven without reload masking it.
    const afterSaveReload = deferred<TaskScreenData>();
    loadTaskScreen.mockReturnValueOnce(afterSaveReload.promise);
    await act(async () => { slowSave.resolve({ data: [{ id: 'task-1', status: 'done', updated_at: '2026-08-01T12:01:00.123100+00:00' }], error: null }); });
    await settle();
    expect(byLabel(container, 'Status: Needs review')).not.toBeNull();
    expect(byLabel(container, 'Status: Done')).toBeNull();
  });

  // BUG-UNIONGROUND-PHONE-TASK-FIELD-CONCURRENCY-20261216 (#14464):
  // opening a field sheet captures the task's updatedAt so a background reload
  // advancing updatedAt while the sheet holds an older draft cannot make Save
  // submit the newer version and silently overwrite a teammate's edit.
  it('submits the updatedAt captured when a field sheet opened even if a reload advances updatedAt while open', async () => {
    const { container } = await show(staffApp);
    // Priority save advances to 12:01 while its follow-up reload stays pending.
    const pendingReload = deferred<TaskScreenData>();
    loadTaskScreen.mockReturnValueOnce(pendingReload.promise);
    taskRpc.mockResolvedValueOnce({ data: [{ id: 'task-1', priority: 'low', updated_at: '2026-08-01T12:01:00Z' }], error: null });
    await press(container, 'Priority: High');
    await press(container, 'Low');

    // Open Due date while still at 12:01 / 2026-08-31 and type a new draft date.
    const dueRow = container.querySelector('[aria-label^="Due date: "]') as HTMLElement;
    await act(async () => { dueRow.click(); });
    await settle();
    const dateInput = container.querySelector('[role="dialog"] input, [role="dialog"] textarea') as HTMLInputElement;
    expect(dateInput).toBeTruthy();
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(dateInput, '2026-09-04');
      dateInput.dispatchEvent(new Event('input', { bubbles: true }));
    });

    // While the sheet remains open, the pending reload lands with a teammate's edit at 12:05.
    await act(async () => { pendingReload.resolve(screenData({ priority: 'low', dueDate: '2026-09-10', updatedAt: '2026-08-01T12:05:00Z' })); });
    await settle();

    // Pressing Save date must submit 12:01 (when the sheet opened), not 12:05, so the server refuses with PT409.
    taskRpc.mockResolvedValueOnce({ data: null, error: { code: 'PT409', message: 'task changed; reload before saving' } });
    loadTaskScreen.mockResolvedValueOnce(screenData({ priority: 'low', dueDate: '2026-09-10', updatedAt: '2026-08-01T12:05:00Z' }));
    await press(container, 'Save date');
    expect(taskRpc).toHaveBeenNthCalledWith(2, 'update_chapter_task_fields', {
      p_task_id: 'task-1',
      p_fields: { due_date: '2026-09-04' },
      p_expected_updated_at: '2026-08-01T12:01:00Z',
    });
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('This task changed elsewhere. It has been read again; try once more.');
  });

  // BUG-UNIONGROUND-PHONE-TASK-FIELD-CONCURRENCY-20261216 (#14464):
  // on PT409 the alert waits for the reload to complete, surfaces a failed reload
  // with Try again, and only invites another attempt once the reload succeeds.
  it('tracks conflict reload state on PT409, offers Try again when reload fails, and refreshes once it succeeds', async () => {
    const { container } = await show(staffApp);
    let rejectConflictReload!: (reason: Error) => void;
    const conflictReload = new Promise<TaskScreenData>((_, reject) => { rejectConflictReload = reject; });
    taskRpc.mockResolvedValueOnce({ data: null, error: { code: 'PT409', message: 'task changed; reload before saving' } });
    loadTaskScreen.mockReturnValueOnce(conflictReload);
    await press(container, 'Priority: High');
    await press(container, 'Normal');
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('This task changed elsewhere. Reading it again…');
    expect(byLabel(container, 'Try again')).toBeNull();

    // If the conflict reload fails, say so and offer Try again instead of claiming it refreshed.
    await act(async () => { rejectConflictReload(new Error('offline')); });
    await settle();
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('This task changed elsewhere. The task could not be read again.');
    expect(byLabel(container, 'Try again')).not.toBeNull();
    expect(byLabel(container, 'Priority: High')).not.toBeNull();

    // Tapping Try again retries the read and announces completion only once it succeeds.
    loadTaskScreen.mockResolvedValueOnce(screenData({ priority: 'low', updatedAt: '2026-08-01T12:05:00Z' }));
    await press(container, 'Try again');
    expect(loadTaskScreen).toHaveBeenCalledTimes(3);
    expect(byLabel(container, 'Priority: Low')).not.toBeNull();
    expect(byLabel(container, 'Try again')).toBeNull();
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('This task changed elsewhere. It has been read again; try once more.');
  });

  // BUG-UNIONGROUND-PHONE-TASK-FIELD-CONCURRENCY-20261216 (#14464): when another
  // staff member changed the task elsewhere, PT409 keeps the screen honest,
  // reloads the latest version, and lets the next edit save against it.
  it('reloads the task on PT409 field conflict and retries against the refreshed updated_at', async () => {
    const { container } = await show(staffApp);
    taskRpc.mockResolvedValueOnce({ data: null, error: { code: 'PT409', message: 'task changed; reload before saving' } });
    loadTaskScreen.mockResolvedValueOnce(screenData({ priority: 'low', updatedAt: '2026-08-01T12:05:00Z' }));
    await press(container, 'Priority: High');
    await press(container, 'Normal');
    expect(taskRpc).toHaveBeenNthCalledWith(1, 'update_chapter_task_fields', {
      p_task_id: 'task-1',
      p_fields: { priority: 'medium' },
      p_expected_updated_at: '2026-08-01T12:00:00Z',
    });
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('This task changed elsewhere. It has been read again; try once more.');
    expect(loadTaskScreen).toHaveBeenCalledTimes(2);
    expect(byLabel(container, 'Priority: Low')).not.toBeNull();

    // Retrying now sends the refreshed updated_at from the reload.
    taskRpc.mockResolvedValueOnce({ data: [{ id: 'task-1', priority: 'medium', updated_at: '2026-08-01T12:06:00Z' }], error: null });
    loadTaskScreen.mockResolvedValueOnce(screenData({ priority: 'medium', updatedAt: '2026-08-01T12:06:00Z' }));
    await press(container, 'Priority: Low');
    await press(container, 'Normal');
    expect(taskRpc).toHaveBeenNthCalledWith(2, 'update_chapter_task_fields', {
      p_task_id: 'task-1',
      p_fields: { priority: 'medium' },
      p_expected_updated_at: '2026-08-01T12:05:00Z',
    });
    expect(byLabel(container, 'Priority: Normal')).not.toBeNull();
  });

  // BUG-UNIONGROUND-PHONE-TASK-FIELD-CONCURRENCY-20261216 (#14464): Undo stays
  // pinned to the save's own updated_at even if a reload already brought in a
  // teammate's newer edit, so Undo refuses with PT409 instead of overwriting it.
  it('pins Undo to the saved updated_at even when a newer teammate edit reloaded first', async () => {
    const { container } = await show(staffApp);
    // Staff A saves Status -> Done (12:01), then reload returns Staff B's newer edit (12:02).
    taskRpc.mockResolvedValueOnce({ data: [{ id: 'task-1', status: 'done', updated_at: '2026-08-01T12:01:00Z' }], error: null });
    loadTaskScreen.mockResolvedValueOnce(screenData({ status: 'needs_review', updatedAt: '2026-08-01T12:02:00Z' }));
    await press(container, 'Status: In progress');
    await press(container, 'Done');
    expect(byLabel(container, 'Status: Needs review')).not.toBeNull();

    // Tapping Undo must still send 12:01 (not 12:02), letting the server refuse with PT409.
    taskRpc.mockResolvedValueOnce({ data: null, error: { code: 'PT409', message: 'task changed; reload before saving' } });
    loadTaskScreen.mockResolvedValueOnce(screenData({ status: 'needs_review', updatedAt: '2026-08-01T12:02:00Z' }));
    await press(container, 'Undo');
    expect(taskRpc).toHaveBeenNthCalledWith(2, 'update_chapter_task_fields', {
      p_task_id: 'task-1',
      p_fields: { status: 'in_progress' },
      p_expected_updated_at: '2026-08-01T12:01:00Z',
    });
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('This task changed elsewhere. It has been read again; try once more.');
    expect(byLabel(container, 'Status: Needs review')).not.toBeNull();
  });
});
