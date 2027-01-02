// @vitest-environment jsdom
// #16516: real + handlers, forms and draft holder. Only native chrome and services are stand-ins.
import { act, createElement as h, Fragment, type ReactNode, useSyncExternalStore } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Alert, getExposed, press, render, setPlatform, type, type Rendered } from '../testing/reactNativeStandIn';
import { stubSessionWriter } from '../testing/stubSessionWriter';
import { originalLogin, replacementLogin, staffCaseTestSession } from '../testing/staffCaseFixtures';
import { stubPlainRequire } from '../testing/plainRequire';
import palette from '../theme/palette.json';
import { plusChoiceHandler } from '../lib/plusChooser';
import { beginStepUpLogin, noteResumeDraftReadFailure, retireRefusedResumeDraftScope, syncResumeDraftContext } from '../lib/resumeDraftHolder';
import { sessionIDFromAccessToken } from '../lib/sessionLineage';
import { publishWorkplaceIssuesRelease, resetWorkplaceIssuesRelease } from './workplaceIssues/workplaceIssuesRelease';
import { ScheduleMeetingSheet } from '../components/ScheduleMeetingSheet';
import { LogCallSheet } from '../components/LogCallSheet';
import { WorkplaceIssueSheet } from '../components/WorkplaceIssueSheet';
import { CoordinatorWriteError } from '../services/coordinatorCaseWrites';
import { WorkplaceIssueForm } from './workplaceIssues/WorkplaceIssueForm';
import { WorkplaceIssueError } from '../services/workplaceIssues';

const { writes, push } = vi.hoisted(() => ({ writes: vi.fn(async () => ({ id: 'saved' })), push: vi.fn() }));
const focus = vi.hoisted(() => ({ on: true, set: new Set<() => void>() }));
const readAccess = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'attempt' }));
vi.mock('expo-router', () => ({ useRouter: () => ({ push }), useIsFocused: () => useSyncExternalStore((changed: () => void) => { focus.set.add(changed); return () => { focus.set.delete(changed); }; }, () => focus.on) }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('../components/BottomSheet', () => ({
  BottomSheet: ({ children, onClose }: { children: ReactNode; onClose: () => void }) =>
    h('section', { role: 'dialog' }, h('button', { onClick: onClose }, 'Dismiss'), children),
}));
vi.mock('../components/DateTimeField', () => ({ DateTimeField: () => null }));
vi.mock('../services/supabase', () => ({ captureSessionWriter: () => stubSessionWriter(() => ({})) }));
vi.mock('../services/haptics', () => ({ haptics: { success: vi.fn(), select: vi.fn() } }));
vi.mock('../services/organizationCaseTypes', () => ({ useOrganizationCaseTypes: () => null }));
vi.mock('../lib/useSessionViewerTimeZone', () => ({ useSessionViewerTimeZone: () => ({ viewerZone: 'America/Chicago' }) }));
vi.mock('../services/livedIn', () => ({ loadMobileEventsHistory: async () => { await readAccess(); return []; } }));
vi.mock('../services/memberSwitches', () => ({ useMemberChapterLabel: () => undefined }));
type ChapterMeetingsModule = typeof import('../services/chapterMeetings');
vi.mock('../services/chapterMeetings', async (original) => ({
  ...await original<ChapterMeetingsModule>(), readChapterMeetingZone: async () => 'America/Chicago', createMobileChapterMeeting: writes }));
vi.mock('./AppointmentHoursCard', () => ({ Stepper: () => null }));
vi.mock('../services/chapterCaseQueue', () => ({
  loadChapterActiveCases: async () => {
    await readAccess();
    return {
      rows: [{ id: 'case-a', ownerID: 'person-b', title: 'Shift', reference: 'G-1', status: 'active', step: 'Step 1', caseType: 'Scheduling' }],
      others: [], capped: false,
    };
  },
}));
type CoordinatorCaseWritesModule = typeof import('../services/coordinatorCaseWrites');
vi.mock('../services/coordinatorCaseWrites', async (original) => ({
  ...await original<CoordinatorCaseWritesModule>(), logCoordinatorCaseContact: writes,
}));
type CaseAccessHistoryModule = typeof import('../services/caseAccessHistory');
vi.mock('../services/caseAccessHistory', async (original) => ({
  ...await original<CaseAccessHistoryModule>(), recordCaseAccess: async () => 'recorded',
}));
type WorkplaceIssuesModule = typeof import('../services/workplaceIssues');
vi.mock('../services/workplaceIssues', async (original) => ({
  ...await original<WorkplaceIssuesModule>(),
  listWorkplaceIssues: async () => {
    await readAccess();
    return { chapterId: 'chapter-a', worksites: [], issues: [], counts: { open: 0, in_progress: 0, closed: 0 }, nextBefore: null };
  },
  saveWorkplaceIssue: writes,
}));
vi.mock('../state/AppProvider', () => ({ useApp: () => app }));

await import('./ScheduleMeetingSheetBody');
await import('./LogCallSheetBody');
await import('./workplaceIssues/WorkplaceIssueForm');
await import('./workplaceIssues/WorkplaceIssuesReleaseProbe');

const rotated = staffCaseTestSession('person-a', originalLogin, 1);
const selected = (organizationID = 'org-a', chapterID = 'chapter-a') => [{ organizationID, chapterID, selected: true }];
const reads = { memberships: true, staff: true, dashboard: true };
const authorized = (role: string) => ({
  mode: 'authenticated', memberLanguage: 'en', session: staffCaseTestSession('person-a'), organizationID: 'org-a',
  dashboard: { member: { id: 'person-a', chapterID: 'chapter-a' } }, chapterMemberships: selected(),
  authorizedRoles: [role], chapterRoles: [role], organizationRoles: [] as string[], chosenStaffRole: null,
  captureAccountSessionGuard: (id: string) => (): boolean => id === app.session?.user.id,
  locked: false, privacyCovered: false, sessionRestricted: false, sessionRestrictionPending: false,
  resumeDraftReads: reads, refresh: async () => undefined,
});
type App = Omit<ReturnType<typeof authorized>, 'organizationID' | 'dashboard' | 'session'> & {
  organizationID: string | null; dashboard: ReturnType<typeof authorized>['dashboard'] | null; session: ReturnType<typeof staffCaseTestSession> | null;
};
let app: App;
let screen: Rendered;
const alert = vi.spyOn(Alert, 'alert');

describe.each([
  { choice: 'meeting', Sheet: ScheduleMeetingSheet, field: 'Meeting title', role: 'coordinator' },
  { choice: 'call', Sheet: LogCallSheet, field: 'Contact summary', role: 'coordinator' },
  { choice: 'issue', Sheet: WorkplaceIssueSheet, field: 'Title', role: 'steward' },
] as const)('$choice from + on return', ({ choice, Sheet, field, role }) => {
  const ready = authorized(role);
  const checking = { ...ready, mode: 'booting', privacyCovered: true, organizationID: null };
  const dialog = () => screen.container.querySelector('[role="dialog"]');
  const input = () => getExposed(screen.container, field) as HTMLInputElement;
  const open = async () => { await act(async () => { plusChoiceHandler(choice)!(); }); };

  async function show(next: App) {
    app = next;
    syncResumeDraftContext({ ...app, sessionID: app.session && sessionIDFromAccessToken(app.session.access_token) });
    await screen.rerender(h(Sheet, { enabled: true }));
  }

  beforeEach(async () => {
    setPlatform('ios');
    writes.mockClear();
    push.mockClear();
    alert.mockClear();
    resetWorkplaceIssuesRelease();
    syncResumeDraftContext({ mode: 'signedOut', session: null, organizationID: null });
    screen = await render(h('div'));
    await show(ready);
    await open();
    await type(input(), 'Private draft');
    expect(input().value).toBe('Private draft');
  });

  afterEach(async () => { await screen.unmount(); });

  async function gap() {
    await show({ ...ready, privacyCovered: true });
    expect(dialog()).toBeNull();
    await show({ ...checking, dashboard: null, chapterMemberships: [], authorizedRoles: [], chapterRoles: [],
      resumeDraftReads: { dashboard: false, memberships: false, staff: false } });
    await show(checking); // All three reads finished; AppProvider still names no organization.
    expect(dialog()).toBeNull();
  }

  it('returns with its words after a token rotation, without saving or reopening a dismissed sheet', async () => {
    await gap();
    await show({ ...ready, session: rotated, sessionRestricted: true, sessionRestrictionPending: true });
    expect(dialog()).toBeNull();
    await show({ ...ready, session: rotated });
    expect(dialog()).not.toBeNull();
    expect(input().value).toBe('Private draft');
    await press(getExposed(screen.container, 'Dismiss'));
    await gap();
    await show(ready);
    expect(dialog()).toBeNull();
    expect(writes).not.toHaveBeenCalled();
  });

  async function providerFailure(error: unknown, currentChapter = true) {
    await act(async () => {
      // AppProvider records every failed read, but only a current read may retire.
      noteResumeDraftReadFailure(error);
      if (currentChapter) retireRefusedResumeDraftScope('person-a', error, 'dashboard');
    });
  }

  const stepUp = { code: '42501', message: 'step-up required' };
  it.each<[string, unknown]>([
    ['missing', undefined], ['null', null], ['numeric', 123], ['object', {}], ['empty', ''], ['malformed', 'header.!.signature'],
  ])('does not restore or accept a new request when the token is %s', async (_kind, token) => {
    await gap();
    const broken = staffCaseTestSession('person-a');
    if (token === undefined) Reflect.deleteProperty(broken, 'access_token');
    else Reflect.set(broken, 'access_token', token);
    app = { ...ready, session: broken };
    syncResumeDraftContext({ ...app, sessionID: null });
    await screen.rerender(h(Sheet, { enabled: true }));
    expect(dialog()).toBeNull();
    await open();
    expect(dialog()).toBeNull();
    if (choice === 'issue') {
      // The list can mount this form directly, outside the + host's login check.
      readAccess.mockClear();
      await screen.rerender(h(WorkplaceIssueForm, { chapterID: 'chapter-a', onSaved: vi.fn() }));
      expect(screen.container.querySelector('input,textarea')).toBeNull();
      expect(screen.container.textContent).toContain('Sign in again');
      expect(readAccess).not.toHaveBeenCalled();
      expect(writes).not.toHaveBeenCalled();
    }
    await show(ready);
    expect(dialog()).toBeNull();
    await open();
    expect(input().value).toBe('');
    expect(writes).not.toHaveBeenCalled();
  });
  if (choice === 'issue') it('loads worksites and enables staff member search in the signed-in standalone form', async () => {
    readAccess.mockClear();
    await screen.rerender(h(WorkplaceIssueForm, { chapterID: 'chapter-a', onSaved: vi.fn() }));
    expect(readAccess).toHaveBeenCalledTimes(1);
    expect(input().value).toBe('Private draft');
    getExposed(screen.container, 'Find a worker by name');
    expect(writes).not.toHaveBeenCalled();
  });
  const stepped = { ...ready, session: staffCaseTestSession('person-a', replacementLogin) };
  async function passwordReturn(target: string | null) {
    await gap();
    await providerFailure(stepUp);
    beginStepUpLogin('person-a', originalLogin).finish(target);
    await show({ ...checking, session: stepped.session });
    await show(stepped);
    expect(dialog()).toBeNull();
    expect(alert).not.toHaveBeenCalled();
    await open();
  }

  it('allows one exact password handoff of unsent words only, on deliberate reopen', async () => {
    await passwordReturn(replacementLogin);
    expect(input().value).toBe('Private draft');
    await show(ready);
    expect(dialog()).toBeNull();
    await open();
    expect(input().value).toBe('');
  });

  it.each(['33333333-3333-4333-8333-333333333333', null])('refuses a mismatched or failed handoff (%s)', async target => {
    await passwordReturn(target);
    expect(input().value).toBe('');
  });

  it('never transfers a pending attempt through the password handoff', async () => {
    const finish = await startSave();
    await passwordReturn(replacementLogin);
    expect(input().value).toBe('');
    await type(input(), 'After challenge');
    await finish(denied);
    expect(input().value).toBe('After challenge');
    expect(alert).not.toHaveBeenCalled();
  });

  it.each<[string, unknown, boolean]>([
    ['a password request', stepUp, true],
    ['a stale campaign refusal', { code: '42501' }, false],
    ['an outage', { status: 0 }, true],
  ])('keeps work through %s without announcing revocation', async (_reason, error, current) => {
    await gap();
    await providerFailure(error, current);
    expect(dialog()).toBeNull();
    await show(ready);
    expect(alert).not.toHaveBeenCalled();
    expect(input().value).toBe('Private draft');
  });

  it('keeps work on a password-only form read, including a wrapped refusal', async () => {
    await gap();
    readAccess.mockRejectedValueOnce(choice === 'issue' ? new WorkplaceIssueError('other_chapter', stepUp) : { cause: stepUp });
    await show(ready);
    await press(getExposed(screen.container, 'Try again'));
    expect(input().value).toBe('Private draft');
    expect(alert).not.toHaveBeenCalled();
  });

  it('does not bring back retired work when a refused read later recovers', async () => {
    await gap();
    await providerFailure({ code: '42501' });
    expect(alert).not.toHaveBeenCalled();
    await show(ready);
    expect(alert).toHaveBeenCalledWith('You no longer have permission to edit this draft.');
    expect(dialog()).toBeNull();
    await open();
    expect(input().value).toBe('');
  });

  it('clears the draft when the fresh form read refuses access', async () => {
    await gap();
    readAccess.mockRejectedValueOnce(choice === 'issue' ? new WorkplaceIssueError('other_chapter') : { code: '42501' });
    await show(ready);
    expect(screen.container.querySelector('input,textarea')).toBeNull();
    await press(getExposed(screen.container, 'Try again'));
    if (choice === 'meeting') await press(getExposed(screen.container, 'Schedule a meeting'));
    expect(input().value).toBe('');
  });

  const control = (name: string) => getExposed(screen.container, name);
  const save = choice === 'issue' ? 'Save issue' : choice === 'meeting' ? 'Schedule meeting' : 'Log contact';
  const denied = choice === 'issue' ? new WorkplaceIssueError('switch_off')
    : choice === 'call' ? new CoordinatorWriteError('refused') : { code: '42501' };

  const spanish = { ...ready, memberLanguage: 'es' };
  const saveEs = choice === 'issue' ? 'Guardar asunto' : choice === 'meeting' ? 'Programar reunión' : 'Registrar contacto';

  async function startSave(language: 'en' | 'es' = 'en') {
    const undo = stubPlainRequire({ 'expo-crypto': { getRandomBytes: (size: number) => new Uint8Array(size), randomUUID: () => '00000000-0000-4000-8000-000000000001' } });
    let finish!: (error?: unknown) => void;
    writes.mockImplementationOnce(() => new Promise((resolve, reject) => {
      finish = (error) => { if (error) reject(error); else resolve({ id: 'saved' }); };
    }));
    try {
      if (choice === 'issue') {
        await type(control('What happened'), 'Unchecked exit');
        await press(control('Somewhere else'));
        await type(control('Place'), 'North door');
        await type(control('Date raised'), '2026-01-02');
      } else if (choice === 'meeting') {
        await type(control('Location, room, or meeting link'), 'Library');
        await type(control('What the meeting is about'), 'Agenda');
      } else await press(control('Management'));
      if (language === 'es') await show(spanish);
      await press(control(language === 'es' ? saveEs : save));
      expect(finish).toBeTypeOf('function');
      return async (error?: unknown) => { await act(async () => { finish(error); }); };
    } finally { undo(); }
  }

  const windowName = choice === 'meeting' ? { en: 'Schedule a meeting', es: 'Programar una reunión' }
    : choice === 'call' ? { en: 'Log a call', es: 'Registrar una llamada' } : { en: 'Log a workplace issue', es: 'Registrar un asunto del lugar de trabajo' };
  const savedNotice = choice === 'meeting' ? 'Meeting scheduled. Refresh to see it in Meetings.'
    : choice === 'call' ? 'Contact logged.' : 'Issue saved.';

  it('does not send twice or navigate from the old form when a save finishes after return', async () => {
    setPlatform('android');
    const finish = await startSave();
    await gap();
    await show(ready);
    expect(input().value).toBe('Private draft');
    expect(input().disabled).toBe(true);
    await finish();
    expect(alert).toHaveBeenCalledWith(windowName.en, savedNotice);
    await show(ready);
    expect(alert).toHaveBeenCalledTimes(1);
    if (choice !== 'call') expect(input().value).toBe('');
    expect(writes).toHaveBeenCalledTimes(1);
    expect(push).not.toHaveBeenCalled();
  });

  // Seen on a Pixel 10a, December 31, 2026: Android shows two lines of a title and cuts the rest, "…so nothing wa…".
  // There the whole sentence is the message, under the window's own name. The iPhone keeps it as the title.
  const phones: ['ios' | 'android', 'en' | 'es'][] = [['ios', 'en'], ['ios', 'es'], ['android', 'en'], ['android', 'es']];
  const said = (os: 'ios' | 'android', language: 'en' | 'es', sentence: string) => [os === 'android' ? [windowName[language], sentence] : [sentence]];
  const savedEs = choice === 'meeting' ? 'Reunión programada. Actualiza para verla en Reuniones.'
    : choice === 'call' ? 'Contacto registrado.' : 'Asunto guardado.';
  const ended = { en: 'You no longer have permission to edit this draft.', es: 'Ya no tienes permiso para editar este borrador.' };
  const refused = choice === 'meeting' ? ended
    : choice === 'call' ? { en: 'You can’t change this issue, so nothing was saved.', es: 'No puedes cambiar este asunto, así que no se guardó nada.' }
      : { en: 'Workplace issues are not turned on for your organization yet.', es: 'Los asuntos del lugar de trabajo todavía no están activados para tu organización.' };

  it.each(phones)('puts what became of a late save where the phone shows all of it (%s, %s)', async (os, language) => {
    setPlatform(os);
    const finish = await startSave(language);
    await gap();
    await show(language === 'es' ? spanish : ready);
    await finish();
    expect(alert.mock.calls).toEqual(said(os, language, language === 'es' ? savedEs : savedNotice));
  });

  it.each(phones)('puts a late refusal where the phone shows all of it (%s, %s)', async (os, language) => {
    setPlatform(os);
    const finish = await startSave(language);
    await gap();
    await show(language === 'es' ? spanish : ready);
    await finish(denied);
    expect(alert.mock.calls).toEqual(said(os, language, refused[language]));
  });

  it.each(phones)('puts the end of a permission where the phone shows all of it (%s, %s)', async (os, language) => {
    setPlatform(os);
    await gap();
    await show({ ...(language === 'es' ? spanish : ready), chapterMemberships: [] });
    expect(alert.mock.calls).toEqual(said(os, language, ended[language]));
  });

  it.each(phones)('puts why the window does not open where the phone shows all of it (%s, %s)', async (os, language) => {
    setPlatform(os);
    await press(control('Dismiss'));
    await show({ ...(language === 'es' ? spanish : ready), resumeDraftReads: { ...reads, memberships: false } });
    alert.mockClear();
    await open();
    expect(dialog()).toBeNull();
    expect(alert.mock.calls).toEqual(said(os, language, language === 'es' ? 'Verifica tu acceso a la campaña y el inicio de sesión en dos pasos y vuelve a intentarlo.'
      : 'Check your campaign access and two-step sign-in, then try again.'));
  });

  it.each(['return', 'dismiss', 'replace'])(
    'confirms a save under cover only on its matching return (%s)', async action => {
      const finish = await startSave();
      if (action === 'dismiss') await press(control('Dismiss'));
      await gap();
      await finish();
      expect(alert).not.toHaveBeenCalled();
      await show(action === 'replace' ? stepped : ready);
      if (action === 'return') {
        expect(alert).toHaveBeenCalledWith(savedNotice);
        if (choice !== 'call') expect(input().value).toBe('');
      } else {
        expect(dialog()).toBeNull();
        await open();
      }
      expect(alert).toHaveBeenCalledTimes(action === 'return' ? 1 : 0);
      expect(push).not.toHaveBeenCalled();
      expect(writes).toHaveBeenCalledTimes(1);
    });

  async function lockDuringSave() {
    const finish = await startSave();
    await gap();
    await show({ ...checking, locked: true });
    await show(ready);
    expect(dialog()).toBeNull();
    await open();
    return finish;
  }

  if (choice === 'meeting') it.each(['no lock', 'lock', 'lock while pending'])('checks a dismissed and popped page’s draft on the tab (%s)', async state => {
    await press(control('Dismiss'));
    // Mount the tab afresh so it never received the request on the pushed page.
    await screen.rerender(h('div'));
    const tree = (pushed: boolean) => h(Fragment, null, h(Sheet, { enabled: !pushed, key: 'tab' }),
      pushed ? h(Sheet, { enabled: true, key: 'page' }) : null);
    await screen.rerender(tree(true));
    await open();
    await type(input(), 'Only on the page');
    const finish = state === 'lock while pending' ? await startSave() : null;
    await press(control('Dismiss'));
    await screen.rerender(tree(false));
    expect(dialog()).toBeNull();
    app = { ...checking, locked: state !== 'no lock' };
    syncResumeDraftContext({ ...app, sessionID: originalLogin });
    await screen.rerender(tree(false));
    app = ready;
    syncResumeDraftContext({ ...app, sessionID: originalLogin });
    await screen.rerender(tree(false));
    expect(dialog()).toBeNull();
    await open();
    try {
      expect(input().value).toBe(state === 'no lock' ? 'Only on the page' : '');
      if (finish) expect(control(save).getAttribute('aria-disabled')).toBe('true');
    } finally { if (finish) await finish(denied); }
    expect(alert).not.toHaveBeenCalled();
  });

  if (choice === 'issue') it.each(['restored', 'covered', 'dismissed', 'replacement', 'other campaign', 'success', 'password'])(
    'routes a late answer from the new-issue list editor to its matching + sheet (%s)', async state => {
      await press(control('Dismiss'));
      const navigate = vi.fn();
      await screen.rerender(h(WorkplaceIssueForm, { chapterID: 'chapter-a', worksites: [], onSaved: navigate }));
      await type(input(), 'From the list');
      const finish = await startSave();
      await show(ready);
      await open();
      await gap();
      if (state !== 'covered') await show(ready);
      if (state === 'success' || state === 'password') {
        await finish(state === 'password' ? new WorkplaceIssueError('other_chapter', stepUp) : undefined);
        expect(navigate).not.toHaveBeenCalled();
        if (state === 'success') expect(alert).toHaveBeenCalledWith('Issue saved.');
        else expect(alert).not.toHaveBeenCalled();
        expect(input().value).toBe(state === 'password' ? 'From the list' : '');
        return;
      }
      if (state === 'dismissed') await press(control('Dismiss'));
      if (state === 'replacement' || state === 'other campaign') {
        await show(state === 'replacement' ? stepped : { ...ready, dashboard: { member: { id: 'person-a', chapterID: 'chapter-b' } },
          chapterMemberships: selected('org-a', 'chapter-b') });
        await open();
        await type(input(), 'Independent');
        alert.mockClear(); // Isolate the late response from the chapter change itself.
        await finish(denied);
        expect(input().value).toBe('Independent');
        expect(alert).not.toHaveBeenCalled();
        return;
      }
      if (state === 'restored') expect(input().value).toBe('From the list');
      await finish(denied);
      if (state === 'covered') {
        expect(alert).not.toHaveBeenCalled();
        await show(ready);
      }
      expect(dialog()).toBeNull();
      expect(alert).toHaveBeenCalledTimes(state === 'dismissed' ? 0 : 1);
      await open();
      expect(input().value).toBe('');
      expect(writes).toHaveBeenCalledTimes(1);
    });

  it('erases the words on lock but blocks a second save until settlement', async () => {
    const finish = await lockDuringSave();
    expect(input().value).toBe('');
    expect(control(choice === 'meeting' ? save : 'Saving…').getAttribute('aria-disabled')).toBe('true');
    expect(writes).toHaveBeenCalledTimes(1);
    await finish(denied);
    expect(alert).not.toHaveBeenCalled();
    expect(input().value).toBe('');
    await type(input(), 'New draft');
    const next = await startSave();
    expect(writes).toHaveBeenCalledTimes(2);
    await next();
  });

  if (choice === 'issue') it.each(phones)('warns before a new issue after lock and a lost reply (%s, %s)', async (os, language) => {
    setPlatform(os);
    const es = language === 'es';
    const finish = await startSave(language);
    await gap();
    await show({ ...checking, locked: true });
    if (os === 'android') await finish(new WorkplaceIssueError(null));
    expect(dialog()).toBeNull();
    expect(alert).not.toHaveBeenCalled();
    await show(es ? spanish : ready);
    await open();
    if (os === 'ios') {
      expect(control(es ? 'Guardando…' : 'Saving…').getAttribute('aria-disabled')).toBe('true');
      expect((control(es ? 'Título' : 'Title') as HTMLInputElement).value).toBe('');
      await finish(new WorkplaceIssueError(null));
    }
    const warning = es ? 'No pudimos confirmar si se guardó el último asunto.' : 'We could not confirm the last issue was saved.';
    expect(dialog()?.textContent).toContain(warning);
    expect(dialog()?.textContent).not.toContain('Private draft');
    expect(() => control(es ? saveEs : save)).toThrow();
    const checked = es ? 'Ya revisé la lista' : 'I checked the list';
    expect(() => control(checked)).toThrow();
    expect(push).not.toHaveBeenCalled();
    await press(control(es ? 'Revisar asuntos' : 'Review issues'));
    expect(push).toHaveBeenCalledWith('/feature/steward-workplace-issues');
    expect(dialog()).toBeNull();
    const { WorkplaceIssuesSection } = await import('./workplaceIssues/WorkplaceIssuesSection');
    await screen.rerender(h(WorkplaceIssuesSection, { scopeKey: 'steward', chapterID: 'chapter-a' }));
    expect(screen.container.textContent).toContain(warning);
    expect(screen.container.textContent).toContain(es ? 'Todavía no hay asuntos del lugar de trabajo.' : 'No workplace issues yet.');
    await press(control(checked));
    expect(writes).toHaveBeenCalledTimes(1);
    await press(control(windowName[language]));
    expect((control(es ? 'Título' : 'Title') as HTMLInputElement).value).toBe('');
    expect(control(es ? saveEs : save)).toBeTruthy();
  });

  if (choice === 'issue') it.each([false, true])('reviews a fresh unfiltered list after a locked save (filtered: %s)', async filtered => {
    const finish = await lockDuringSave();
    await finish(new WorkplaceIssueError(null));
    await press(control('Dismiss'));
    const { WorkplaceIssuesSection } = await import('./workplaceIssues/WorkplaceIssuesSection');
    await screen.rerender(h(WorkplaceIssuesSection, { scopeKey: 'steward', chapterID: 'chapter-a' }));
    if (filtered) await press(control('Closed · 0'));
    if (filtered) expect(() => control('I checked the list')).toThrow();
    await press(control('Log a workplace issue'));
    expect(() => control('I checked the list')).toThrow();
    readAccess.mockClear();
    await press(control('Review issues'));
    expect(readAccess).toHaveBeenCalledTimes(1);
    expect(screen.container.textContent).toContain('No workplace issues yet.');
    expect(writes).toHaveBeenCalledTimes(1);
    expect(control('I checked the list')).toBeTruthy();
  });

  if (choice === 'issue') it('does not let cached worksites or a failed list refresh clear the warning', async () => {
    const finish = await lockDuringSave();
    await finish(new WorkplaceIssueError(null));
    await press(control('Dismiss'));
    const { WorkplaceIssuesSection } = await import('./workplaceIssues/WorkplaceIssuesSection');
    await screen.rerender(h(WorkplaceIssuesSection, { scopeKey: 'steward', chapterID: 'chapter-a' }));
    await press(control('Log a workplace issue'));
    readAccess.mockRejectedValueOnce(new Error('offline'));
    await press(control('Review issues'));
    expect(control('Try again')).toBeTruthy();
    expect(() => control('I checked the list')).toThrow();
    await press(control('Log a workplace issue'));
    expect(() => control('I checked the list')).toThrow();
    expect(() => control(save)).toThrow();
    await press(control('Review issues'));
    await press(control('I checked the list'));
    await press(control('Log a workplace issue'));
    expect(input().value).toBe('');
    expect(writes).toHaveBeenCalledTimes(1);
  });

  if (choice === 'issue') it('rejects a list read started before the lost reply and one overtaken by a lock', async () => {
    const finish = await lockDuringSave();
    await press(control('Dismiss'));
    const { WorkplaceIssuesSection } = await import('./workplaceIssues/WorkplaceIssuesSection');
    const section = () => h(WorkplaceIssuesSection, { scopeKey: 'steward', chapterID: 'chapter-a' });
    let first!: () => void;
    let second!: () => void;
    readAccess.mockImplementationOnce(() => new Promise<undefined>(resolve => { first = () => resolve(undefined); }))
      .mockImplementationOnce(() => new Promise<undefined>(resolve => { second = () => resolve(undefined); }));
    await screen.rerender(section());
    await finish(new WorkplaceIssueError(null));
    await act(async () => { first(); });
    expect(() => control('I checked the list')).toThrow();
    app = { ...ready, locked: true, privacyCovered: true };
    await screen.rerender(section());
    await act(async () => { second(); });
    expect(() => control('I checked the list')).toThrow();
    app = ready;
    readAccess.mockRejectedValueOnce(new Error('offline'));
    await screen.rerender(section());
    expect(() => control('I checked the list')).toThrow();
    await press(control('Try again'));
    expect(control('I checked the list')).toBeTruthy();
    expect(writes).toHaveBeenCalledTimes(1);
  });

  if (choice === 'issue') it.each(['sign-out', 'another campaign', 'another role', 'another login'])(
    'does not re-create an issue warning after %s', async reason => {
      const finish = await startSave();
      await show({ ...checking, locked: true });
      if (reason === 'sign-out') await show({ ...ready, mode: 'signedOut', session: null });
      if (reason === 'another campaign') await show({ ...ready, dashboard: { member: { id: 'person-a', chapterID: 'chapter-b' } },
        chapterMemberships: selected('org-a', 'chapter-b') });
      if (reason === 'another role') await show(authorized('coordinator'));
      if (reason === 'another login') await show(stepped);
      await finish(new WorkplaceIssueError(null));
      await show(ready);
      await open();
      expect(input().value).toBe('');
      expect(control(save)).toBeTruthy();
      expect(writes).toHaveBeenCalledTimes(1);
    });

  if (choice === 'issue') describe('the issue list left and opened again after a lost save (#15752, #15869)', () => {
    const CHECKED = 'I checked the list';
    const setFocus = async (on: boolean) => { await act(async () => { focus.on = on; for (const c of focus.set) c(); }); };
    const later = () => { let go!: () => void; readAccess.mockImplementationOnce(() => new Promise<undefined>(r => { go = () => r(undefined); })); return () => act(async () => { go(); }); };
    const list = async () => {
      const { WorkplaceIssuesSection } = await import('./workplaceIssues/WorkplaceIssuesSection');
      return h(WorkplaceIssuesSection, { scopeKey: 'steward', chapterID: 'chapter-a' });
    };
    beforeEach(() => { focus.on = true; readAccess.mockReset(); readAccess.mockImplementation(async () => undefined); });
    it('the button goes away on leaving and returns only with the new read; a failed return read gives none', async () => {
      const finish = await lockDuringSave();
      await finish(new WorkplaceIssueError(null));
      await press(control('Dismiss'));
      await screen.rerender(await list());
      expect(control(CHECKED)).toBeTruthy();
      await setFocus(false);
      expect(() => control(CHECKED)).toThrow();
      const go = later();
      await setFocus(true);
      expect(() => control(CHECKED)).toThrow();
      await go();
      expect(control(CHECKED)).toBeTruthy();
      await setFocus(false);
      readAccess.mockRejectedValueOnce(new Error('offline'));
      await setFocus(true);
      expect(control('Try again')).toBeTruthy();
      expect(() => control(CHECKED)).toThrow();
      expect(writes).toHaveBeenCalledTimes(1);
    });
    it('a read begun before the lost reply cannot unlock after leaving and returning', async () => {
      const finish = await lockDuringSave();
      await press(control('Dismiss'));
      const before = later();
      await screen.rerender(await list());
      await setFocus(false);
      const after = later();
      await finish(new WorkplaceIssueError(null));
      await before();
      expect(() => control(CHECKED)).toThrow();
      const back = later();
      await setFocus(true);
      await after();
      expect(() => control(CHECKED)).toThrow();
      await back();
      expect(control(CHECKED)).toBeTruthy();
      await press(control(CHECKED));
      expect(() => control(CHECKED)).toThrow();
      expect(writes).toHaveBeenCalledTimes(1);
    });
    it('lock while the list is away: nothing under the cover, and a fresh read is needed after', async () => {
      const finish = await lockDuringSave();
      await finish(new WorkplaceIssueError(null));
      await press(control('Dismiss'));
      const el = await list();
      await screen.rerender(el);
      await setFocus(false);
      const early = later();
      await setFocus(true);
      app = { ...ready, locked: true, privacyCovered: true };
      await screen.rerender(await list());
      expect(screen.container.textContent).toBe('');
      await early();
      expect(screen.container.textContent).toBe('');
      const fresh = later();
      app = ready;
      await screen.rerender(await list());
      expect(() => control(CHECKED)).toThrow();
      await fresh();
      expect(control(CHECKED)).toBeTruthy();
    });
  });

  if (choice === 'issue') it('also blocks the shared new-issue editor until the locked attempt settles', async () => {
    const finish = await lockDuringSave();
    await screen.rerender(h(WorkplaceIssueForm, { chapterID: 'chapter-a', worksites: [], onSaved: vi.fn() }));
    expect(input().value).toBe('');
    expect(control('Saving…').getAttribute('aria-disabled')).toBe('true');
    await finish();
    await type(input(), 'New draft');
    const next = await startSave();
    expect(writes).toHaveBeenCalledTimes(2);
    await next();
  });

  it('conceals the restored form and announces a late access denial once', async () => {
    const finish = await startSave();
    await gap();
    await show(ready);
    expect(input().value).toBe('Private draft');
    await finish(denied);
    expect(dialog()).toBeNull();
    await show(ready);
    expect(alert).toHaveBeenCalledTimes(1);
    if (choice === 'issue') expect(alert).toHaveBeenCalledWith('Workplace issues are not turned on for your organization yet.');
    await open();
    expect(input().value).toBe('');
  });

  it('does not retire a replacement login’s pending attempt on late refusal', async () => {
    const finish = await startSave();
    await gap();
    await show({ ...ready, session: staffCaseTestSession('person-a', replacementLogin) });
    await open();
    await type(input(), 'Replacement');
    const next = await startSave();
    await finish(denied);
    expect(alert).not.toHaveBeenCalled();
    expect(input().value).toBe('Replacement');
    expect(input().disabled).toBe(true);
    await next();
  });

  it('defers the denial behind the cover without showing the text on return', async () => {
    const finish = await startSave();
    await gap();
    await finish(denied);
    expect(alert).not.toHaveBeenCalled();
    await show(ready);
    expect(dialog()).toBeNull();
    expect(alert).toHaveBeenCalledTimes(1);
    await open();
    expect(input().value).toBe('');
  });

  it('keeps retryable validation failures after return', async () => {
    const finish = await startSave();
    await gap();
    await show(ready);
    await finish(choice === 'issue' ? new WorkplaceIssueError('fields')
      : choice === 'call' ? new CoordinatorWriteError('contactInvalid') : { code: '22023' });
    expect(input().value).toBe('Private draft');
    expect(alert).not.toHaveBeenCalled();
  });

  it('does not treat a late password request as revoked access', async () => {
    const finish = await startSave();
    await gap();
    await show(ready);
    await finish(choice === 'issue' ? new WorkplaceIssueError('other_chapter', stepUp)
      : choice === 'call' ? new CoordinatorWriteError('stepUp') : stepUp);
    expect(input().value).toBe('Private draft');
    expect(screen.container.textContent).toContain('Sign in with your password');
    expect(alert).not.toHaveBeenCalled();
  });

  it.each<[string, Partial<App>]>([
    ['another login', { session: staffCaseTestSession('person-a', replacementLogin) }],
    ['another person', { session: staffCaseTestSession('other', replacementLogin) }],
    ['another organization', { organizationID: 'org-b', chapterMemberships: selected('org-b') }],
    ['another campaign', { dashboard: { member: { id: 'person-a', chapterID: 'chapter-b' } }, chapterMemberships: selected('org-a', 'chapter-b') }],
    ['another role', { organizationRoles: ['admin'] }],
    ['lost membership', { chapterMemberships: [] }],
    ['restricted sign-in', { sessionRestricted: true }],
    ['lock during the check', { ...checking, locked: true }],
  ])('never revives the window or input after %s', async (reason, change) => {
    await gap();
    await show({ ...ready, ...change });
    expect(dialog()).toBeNull();
    if (reason === 'lost membership') expect(alert).toHaveBeenCalledWith('You no longer have permission to edit this draft.');
    await show(ready);
    expect(dialog()).toBeNull();
    await open();
    expect(input().value).toBe('');
    expect(writes).not.toHaveBeenCalled();
  });

  if (choice === 'issue') it('retires the words if the tracker is held', async () => {
    const key = JSON.stringify(['person-a', 'org-a', 'chapter-a']);
    await gap();
    publishWorkplaceIssuesRelease(key, 'held');
    await show(ready);
    expect(dialog()).toBeNull();
    await act(async () => { publishWorkplaceIssuesRelease(key, 'released'); });
    expect(dialog()).toBeNull();
    await open();
    expect(input().value).toBe('');
  });
});
