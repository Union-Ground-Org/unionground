// @vitest-environment jsdom
import { act, createElement as h } from 'react';
import { Alert } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exposedNames, getExposed, press, render, setPlatform, type, type Rendered } from '../testing/reactNativeStandIn';
import { nativeUiText } from '../lib/nativeUiCopy';
import { clearHeldDrafts } from '../testing/retainedDraftHarness';
import { stubSessionWriter } from '../testing/stubSessionWriter';

// Record 16060: Alert a Steward now on a page that never loaded, or loads for long.
// It asks for the saved notes once more, for three seconds at most, and sends them
// below the words typed now.
const app = vi.hoisted(() => ({ pin: false, language: 'en' as 'en' | 'es', confirmed: true, mode: 'authenticated' }));
type Work = { notes: string; completedSteps: number[] };
type AlertInput = Work & { scenario: string; over: Work | null; sent: Work[] };
const adapter = vi.hoisted(() => ({
  load: vi.fn<() => Promise<unknown>>(),
  alertEmergencySteward: vi.fn<(actor: unknown, input: AlertInput) => Promise<unknown>>(),
  resolveEmergencyChecklist: vi.fn<() => Promise<unknown>>(),
  saveEmergencyChecklist: vi.fn<(actor: unknown, input: Work) => Promise<unknown>>(),
}));
vi.mock('../services/stewardAlerts', () => ({ loadStewardAlertWords: async () => null }));
type MemberSupportModule = typeof import('../../../../src/features/memberSupport/index.js');
vi.mock('../../../../src/features/memberSupport/index.js', async (importOriginal) => ({ ...await importOriginal<MemberSupportModule>(), createMemberSupportAdapter: () => adapter }));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('../components/Text', () => import('../testing/reactNativeStandIn'));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: () => '#123456' }) }));
vi.mock('../lib/announce', () => ({ queueAccessibilityAnnouncement: vi.fn(() => () => undefined), useAccessibilityAnnouncementQueue: () => () => undefined }));
vi.mock('expo-crypto', () => ({ randomUUID: () => '00000000-0000-4000-8000-000000000001' }));
vi.mock('../lib/config', () => ({ mobileConfig: { portalBaseUrl: 'https://portal.example.test' } }));
vi.mock('expo-router', () => ({ useIsFocused: () => true, useRouter: () => ({ push: vi.fn() }), router: { push: vi.fn() } }));
vi.mock('../services/haptics', () => ({ haptics: { success: vi.fn(), warning: vi.fn(), select: vi.fn() } }));
vi.mock('./guideLayers/GuideLayers', () => ({ NativeFeatureGuide: () => null }));
// The words a password sign-in brings back: the test puts them in when it says.
const stepUp = vi.hoisted(() => ({ restore: null as null | ((kept: unknown) => void), read: null as null | (() => unknown) }));
vi.mock('../lib/stepUpText', () => ({ useStepUpText: (key: string, read: () => unknown, restore: (kept: unknown) => void) => {
  if (key === 'support-rights') Object.assign(stepUp, { read, restore });
  return <R,>(_sent: unknown, work: () => Promise<R>) => work();
} }));
vi.mock('./StewardAwayCard', () => ({ StewardAwayCard: () => null }));
vi.mock('../services/groupTimeZones', () => ({ HELD_ZONES: { released: false }, readGroupTimeZones: async () => ({ released: false }) }));
vi.mock('../state/AppProvider', async () => {
  const { syncedApp } = await import('../testing/retainedDraftHarness');
  return { useApp: () => syncedApp({
    mode: app.mode, memberLanguage: app.language, session: { user: { id: 'member-1' } },
    dashboard: { member: { id: 'member-1', chapterID: 'chapter-1' } }, organizationID: 'org-1', chosenStaffRole: null,
    chapterMemberships: [{ chapterID: 'chapter-1', selected: true }], authorizedRoles: ['member'], organizationRoles: [], chapterRoles: [],
    locked: false, privacyCovered: false, sessionRestricted: false, sessionPinRestrictionConfirmed: app.pin, sessionRestrictionPending: false, assuranceUnavailable: false, signOutBusy: false, regionalFormats: null,
    resumeDraftReads: { dashboard: app.confirmed, memberships: app.confirmed, staff: app.confirmed },
  }) };
});
vi.mock('../services/supabase', () => ({ captureSessionWriter: () => ({ ...stubSessionWriter(() => null, 'member-1'), check: async () => 'current' }), getSupabaseClient: () => null }));

import { MemberSupportScreen } from './MemberSupportScreen';

const FIRST: Work = { notes: 'Stored first', completedSteps: [0] };
// The server: what is saved now.
let stored: Work;
let status: string;
let notified: number;
const same = (one: Work, other: Work) => JSON.stringify([one.notes, one.completedSteps]) === JSON.stringify([other.notes, other.completedSteps]);
const workspace = () => ({
  state: 'ready', staff: false, configurationStaff: false, supportAccess: { mode: 'member', hasCoveringSteward: true }, supportSummary: null,
  viewerUserId: 'member-1', hrTargets: [], hrDirectory: null, hrContacts: [], accommodations: [], accommodationSummary: { open: 0 },
  emergencyChecklists: [{ id: 'own', attemptId: status === 'alerted' ? 'a71bb910-319d-4a73-b528-086d5af6ec73' : null, memberUserId: 'member-1', scenario: 'disciplinary_meeting', status, stewardsNotified: notified, ...stored, alertedAt: status === 'alerted' ? '2026-12-25T14:00:00Z' : null }],
  onboardingProgram: [], onboardingPlan: null, onboardingRoster: [], mentorshipPairs: [], mentorshipDirectory: [], handoffs: { items: [], nextCursor: null },
});

let view: Rendered | null = null;
beforeEach(() => {
  clearHeldDrafts();
  stored = FIRST; status = 'draft'; notified = 1;
  adapter.load.mockReset().mockImplementation(async () => workspace());
  adapter.alertEmergencySteward.mockReset().mockImplementation(async (_actor, { notes, completedSteps, over, sent }) => {
    const newerKept = ![...(over ? [over] : [stored]), ...sent, { notes, completedSteps }].some((work) => same(work, stored));
    status = 'alerted';
    if (!newerKept) stored = { notes, completedSteps };
    return { id: 'own', status, stewardsNotified: notified, newerKept };
  });
  adapter.saveEmergencyChecklist.mockReset().mockImplementation(async (_actor, { notes, completedSteps }) => { stored = { notes, completedSteps }; return { id: 'own' }; });
});
afterEach(async () => { await view?.unmount(); view = null; clearHeldDrafts(); vi.restoreAllMocks(); vi.useRealTimers(); app.pin = false; app.language = 'en'; app.confirmed = true; app.mode = 'authenticated'; setPlatform('ios'); });

const text = () => view!.container.textContent ?? '';
const field = () => view!.container.querySelector<HTMLTextAreaElement | HTMLInputElement>('textarea, input')!;
const settle = () => act(async () => { for (let round = 0; round < 6; round += 1) await new Promise((done) => { setTimeout(done, 0); }); });

describe.each<['ios' | 'android', 'en' | 'es']>([['ios', 'en'], ['ios', 'es'], ['android', 'en'], ['android', 'es']])('an alert from a page that never loaded (%s, %s)', (platform, language) => {
  const t = nativeUiText(language);
  const OLD: Work = { notes: 'My locker is 12.', completedSteps: [1] };
  const EMERGENCY = 'Room 4. Come now.';
  const BOTH = `${EMERGENCY}\n\n${OLD.notes}`;
  const failed = async () => ({ ...workspace(), state: 'error' });
  const lost = async (): Promise<never> => { throw new TypeError('Network request failed'); };
  const open = async () => {
    setPlatform(platform);
    app.language = language;
    view = await render(h(MemberSupportScreen, {}));
    await settle();
  };
  const openUnread = async () => { stored = OLD; adapter.load.mockImplementationOnce(failed); await open(); };
  const confirm = async () => {
    const asked = vi.spyOn(Alert, 'alert').mockClear();
    await press(getExposed(view!.container, t('Alert a committee member now')));
    await act(async () => { asked.mock.lastCall?.[2]?.[1]?.onPress?.(); });
  };
  const alertNow = async () => { await confirm(); await settle(); };
  const shows = (name: Parameters<typeof t>[0]) => exposedNames(view!.container).includes(t(name));
  const tell = (key: Parameters<typeof t>[0]) => expect(text()).toContain(t(key));
  const never = (key: Parameters<typeof t>[0]) => expect(text()).not.toContain(t(key));
  const sentNotes = () => adapter.alertEmergencySteward.mock.calls.map(([, input]) => input.notes);

  it.each<[string, () => Promise<unknown>]>([
    ['answers with an error', failed],
    ['is unavailable', async () => ({ ...workspace(), state: 'unavailable' })],
    ['gets no answer', async () => lost()],
  ])('offers the button when the page %s, and says what it does not know', async (how, unread) => {
    adapter.load.mockImplementation(unread);
    await open();
    expect(shows('Alert a committee member now')).toBe(true);
    // The stand-in of a load that was thrown away draws no button of its own.
    if (how !== 'gets no answer') expect(shows('Try again')).toBe(true);
    expect(shows('Save progress')).toBe(false);
    tell('You can still alert a committee member below. Press Try again to read this page again.');
    tell('This page has not read what you saved before, so it is not shown here. An alert from here carries what you write below. It can replace notes you saved earlier for this situation.');
    expect(text()).not.toContain(FIRST.notes);
    await type(field(), EMERGENCY);
    await alertNow();
    expect(adapter.alertEmergencySteward).toHaveBeenCalledExactlyOnceWith(expect.anything(), { scenario: 'disciplinary_meeting', notes: EMERGENCY, completedSteps: [], over: null, sent: [] });
    tell('Your alert was sent, but this page could not show it. Press Check my alert.');
    expect(field().value).toBe(EMERGENCY);
  });

  it('points to the button only on the tab that has it', async () => {
    const sentence = 'You can still alert a committee member below. Press Try again to read this page again.';
    adapter.load.mockImplementation(failed);
    await open();
    tell(sentence);
    await press(getExposed(view!.container, t('HR contact')));
    never(sentence);
    expect(shows('Alert a committee member now')).toBe(false);
    await press(getExposed(view!.container, t('Emergency rights')));
    tell(sentence);
    expect(shows('Alert a committee member now')).toBe(true);
  });

  it('offers the button after three seconds of loading, and not before', async () => {
    vi.useFakeTimers();
    adapter.load.mockImplementation(() => new Promise(() => undefined));
    setPlatform(platform); app.language = language;
    view = await render(h(MemberSupportScreen, {}));
    await act(async () => { await vi.advanceTimersByTimeAsync(2_900); });
    expect(shows('Alert a committee member now')).toBe(false);
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(shows('Alert a committee member now')).toBe(true);
  });

  it.each<[string, () => unknown]>([
    ['signed out', () => ({ ...workspace(), state: 'unauthorized', refusal: 'sign-in' })],
    ['two-step verification', () => ({ ...workspace(), state: 'mfa_required' })],
    ['no access', () => ({ ...workspace(), state: 'unauthorized' })],
  ])('has no button on a refused page (%s)', async (_why, refused) => {
    adapter.load.mockImplementation(async () => refused());
    await open();
    expect(shows('Alert a committee member now')).toBe(false);
    never('This page has not read what you saved before, so it is not shown here. An alert from here carries what you write below. It can replace notes you saved earlier for this situation.');
  });

  it('reads the saved notes first and sends both, the typed words above', async () => {
    await openUnread();
    await type(field(), EMERGENCY);
    await alertNow();
    expect(adapter.alertEmergencySteward).toHaveBeenCalledExactlyOnceWith(expect.anything(), { scenario: 'disciplinary_meeting', notes: BOTH, completedSteps: [1], over: OLD, sent: [] });
    tell('Urgent committee member alert sent.');
    never('What you typed here');
    expect(stored).toEqual({ notes: BOTH, completedSteps: [1] });
    expect(field().value).toBe(BOTH);
  });

  it('sends the saved notes as they are when nothing was typed', async () => {
    await openUnread();
    await alertNow();
    expect(sentNotes()).toEqual([OLD.notes]);
    expect(stored).toEqual(OLD);
    expect(field().value).toBe(OLD.notes);
  });

  it('sends the words typed while the notes are read, and leaves them in the field', async () => {
    await openUnread();
    await type(field(), 'Room 4.');
    let read!: () => void;
    adapter.load.mockImplementationOnce(() => new Promise((done) => { read = () => done(workspace()); }));
    await confirm();
    await type(field(), EMERGENCY);
    expect(adapter.alertEmergencySteward).not.toHaveBeenCalled();
    await act(async () => { read(); });
    await settle();
    expect(sentNotes()).toEqual([BOTH]);
    expect(field().value).toBe(BOTH);
  });

  it('waits three seconds at most from the press, the session check included', async () => {
    await openUnread();
    await type(field(), EMERGENCY);
    vi.useFakeTimers();
    adapter.load.mockImplementation(() => new Promise(() => undefined));
    await confirm();
    await act(async () => { await vi.advanceTimersByTimeAsync(2_900); });
    expect(adapter.alertEmergencySteward).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(adapter.alertEmergencySteward).toHaveBeenCalledOnce();
    expect(sentNotes()).toEqual([EMERGENCY]);
  });

  // A slow page: its first reading lands late, and a second one is as slow.
  const openSlowly = async () => {
    vi.useFakeTimers();
    stored = OLD;
    let first!: () => void;
    adapter.load.mockReset()
      .mockImplementationOnce(() => new Promise((done) => { first = () => done(workspace()); }))
      .mockImplementationOnce(() => new Promise(() => undefined))
      .mockImplementation(async () => workspace());
    setPlatform(platform); app.language = language;
    view = await render(h(MemberSupportScreen, {}));
    await act(async () => { await vi.advanceTimersByTimeAsync(3_100); });
    return () => act(async () => { first(); await vi.advanceTimersByTimeAsync(100); });
  };
  const pass = async (time: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(time); }); };

  it.each([['with words typed', true], ['with nothing typed', false]])('takes the notes of the first reading when that one lands after the press (%s)', async (_what, typed) => {
    const land = await openSlowly();
    if (typed) await type(field(), EMERGENCY);
    await confirm();
    await pass(1_000);
    await land();
    await pass(2_500);
    vi.useRealTimers();
    await settle();
    expect(sentNotes()).toEqual([typed ? BOTH : OLD.notes]);
    expect(stored.notes).toBe(typed ? BOTH : OLD.notes);
    expect(field().value).toBe(typed ? BOTH : OLD.notes);
  });

  it.each([['with words typed', true], ['with nothing typed', false]])('takes them when the page lands while the question is open (%s)', async (_what, typed) => {
    const land = await openSlowly();
    if (typed) await type(field(), EMERGENCY);
    const asked = vi.spyOn(Alert, 'alert').mockClear();
    await press(getExposed(view!.container, t('Alert a committee member now')));
    await land();
    await act(async () => { asked.mock.lastCall?.[2]?.[1]?.onPress?.(); });
    await pass(3_500);
    vi.useRealTimers();
    await settle();
    expect(sentNotes()).toEqual([typed ? BOTH : OLD.notes]);
    expect(stored.notes).toBe(typed ? BOTH : OLD.notes);
    expect(field().value).toBe(typed ? BOTH : OLD.notes);
  });

  it('sends both when the worker leaves the page while the notes are read', async () => {
    await openUnread();
    await type(field(), EMERGENCY);
    let read!: () => void;
    adapter.load.mockImplementationOnce(() => new Promise((done) => { read = () => done(workspace()); }));
    await confirm();
    await view!.unmount();
    await act(async () => { read(); });
    await settle();
    expect(sentNotes()).toEqual([BOTH]);
    await open();
    expect(field().value).toBe(BOTH);
  });

  // A draft from a page that had loaded: only what the member touched is new.
  const tick = async (index: number) => { await press(view!.container.querySelectorAll('[role="checkbox"]')[index]!); await settle(); };
  const reopenUnread = async () => {
    await view!.unmount();
    adapter.load.mockImplementationOnce(failed);
    await open();
  };
  it('keeps the saved notes of a draft in which only a step was ticked', async () => {
    stored = { notes: OLD.notes, completedSteps: [] };
    await open();
    await tick(0);
    await reopenUnread();
    expect(field().value).toBe(OLD.notes);
    await tick(2);
    await alertNow();
    expect(adapter.alertEmergencySteward.mock.calls[0]![1]).toMatchObject({ notes: OLD.notes, completedSteps: [0, 2] });
    expect(stored).toEqual({ notes: OLD.notes, completedSteps: [0, 2] });
  });

  it('keeps the saved steps of a draft in which only the notes were changed', async () => {
    stored = OLD;
    await open();
    await type(field(), 'Room 4.');
    await reopenUnread();
    await type(field(), EMERGENCY);
    await alertNow();
    expect(adapter.alertEmergencySteward.mock.calls[0]![1]).toMatchObject({ notes: BOTH, completedSteps: [1] });
  });

  it('keeps them when Try again loads the page before Save progress', async () => {
    stored = { notes: OLD.notes, completedSteps: [] };
    await open();
    await tick(0);
    await reopenUnread();
    await tick(2);
    await press(getExposed(view!.container, t('Try again')));
    await settle();
    never('What you typed here');
    await press(getExposed(view!.container, t('Save progress')));
    await settle();
    expect(stored).toEqual({ notes: OLD.notes, completedSteps: [0, 2] });
  });

  it.each([['nothing newer was saved', false], ['newer notes were saved', true]])('leaves words typed after a password sign-in alone when the page loads late (%s)', async (_what, newer) => {
    stored = { notes: '', completedSteps: [] };
    adapter.load.mockImplementationOnce(failed);
    await open();
    await act(async () => { stepUp.restore!({ steps: [], notes: 'A', over: '', overSteps: [], scenarioId: 'disciplinary_meeting' }); });
    expect(field().value).toBe('A');
    await type(field(), 'A, room 4');
    if (newer) stored = OLD;
    await press(getExposed(view!.container, t('Try again')));
    await settle();
    if (!newer) { expect(field().value).toBe('A, room 4'); never('What you typed here'); return; }
    expect(field().value).toBe(OLD.notes);
    tell('What you typed here');
    expect(text()).toContain('A, room 4');
  });

  it('offers Try again when the reading after an alert fails while the first one is still out', async () => {
    vi.useFakeTimers();
    adapter.load.mockReset().mockImplementationOnce(() => new Promise(() => undefined)).mockImplementation(failed);
    setPlatform(platform); app.language = language;
    view = await render(h(MemberSupportScreen, {}));
    await act(async () => { await vi.advanceTimersByTimeAsync(3_100); });
    await type(field(), EMERGENCY);
    await confirm();
    await act(async () => { await vi.advanceTimersByTimeAsync(3_500); });
    vi.useRealTimers();
    await settle();
    expect(adapter.alertEmergencySteward).toHaveBeenCalledOnce();
    never('Loading worker support');
    expect(shows('Try again')).toBe(true);
  });

  it.each([['nothing typed', false], ['new words', true]])('keeps the saved notes when the last change is undone before the alert (%s)', async (_what, typed) => {
    stored = { notes: OLD.notes, completedSteps: [] };
    await open();
    await tick(0);
    await reopenUnread();
    await tick(0);
    expect(field().value).toBe(OLD.notes);
    if (typed) await type(field(), EMERGENCY);
    await alertNow();
    expect(sentNotes()).toEqual([typed ? BOTH : OLD.notes]);
  });

  it.each([['nothing typed', false], ['new words', true]])('keeps the saved notes after a save without an answer and a page that cannot be read (%s)', async (_what, typed) => {
    stored = OLD;
    await open();
    await type(field(), 'New');
    adapter.saveEmergencyChecklist.mockImplementationOnce(async () => lost());
    await press(getExposed(view!.container, t('Save progress')));
    await settle();
    await reopenUnread();
    if (typed) await type(field(), EMERGENCY);
    await alertNow();
    expect(sentNotes()[0]).toContain(OLD.notes);
    if (typed) expect(sentNotes()[0]!.startsWith(EMERGENCY)).toBe(true);
  });

  it.each([['works', true], ['fails', false]])('sends the typed words when the session is checked again while the saved notes are read, and that reading %s', async (_how, works) => {
    await openUnread();
    await type(field(), EMERGENCY);
    let read!: () => void;
    adapter.load.mockImplementationOnce(() => new Promise((done) => { read = () => done(works ? workspace() : { ...workspace(), state: 'error' }); }));
    await confirm();
    app.confirmed = false;
    await view!.rerender(h(MemberSupportScreen, {}));
    await act(async () => { read(); });
    await settle();
    expect(sentNotes()).toEqual([works ? BOTH : EMERGENCY]);
  });

  it('says what the words in the form stand on after the last change was undone, when nothing can be read', async () => {
    stored = { notes: OLD.notes, completedSteps: [] };
    await open();
    await tick(0);
    await reopenUnread();
    await tick(0);
    adapter.load.mockImplementation(failed);
    await alertNow();
    expect(adapter.alertEmergencySteward.mock.calls[0]![1]).toMatchObject({ notes: OLD.notes, over: { notes: OLD.notes, completedSteps: [] } });
  });

  // While the app checks the session again, the form hides what was typed.
  const sessionCheck = async (running: boolean) => { app.confirmed = !running; await view!.rerender(h(MemberSupportScreen, {})); await settle(); };
  const holdReading = () => {
    let read!: () => void;
    adapter.load.mockImplementationOnce(() => new Promise((done) => { read = () => done(workspace()); }));
    return () => act(async () => { read(); });
  };

  it.each([['ends before the reading answers', true], ['runs on', false]])('sends the typed words when the press comes during a session check that %s', async (_what, ends) => {
    await openUnread();
    await type(field(), EMERGENCY);
    await sessionCheck(true);
    const read = holdReading();
    await confirm();
    if (ends) await sessionCheck(false);
    await read();
    await settle();
    expect(sentNotes()).toEqual([BOTH]);
    if (!ends) await sessionCheck(false);
    expect(`${field().value} ${text()}`).toContain(EMERGENCY);
  });

  it('sends the typed words when the press comes during a session check on a page that was read', async () => {
    await open();
    await type(field(), EMERGENCY);
    await sessionCheck(true);
    await alertNow();
    expect(sentNotes()).toEqual([EMERGENCY]);
    await sessionCheck(false);
    expect(field().value).toBe(EMERGENCY);
  });

  it.each([['visible', false], ['hidden by a session check', true]])('sends the newer saved notes when the worker only ticked a step, with the form %s', async (_what, hidden) => {
    stored = { notes: 'Old note.', completedSteps: [] };
    await open();
    await tick(0);
    await view!.unmount();
    stored = { notes: 'Newer note from the website.', completedSteps: [] };
    await open();
    expect(field().value).toBe('Newer note from the website.');
    if (hidden) await sessionCheck(true);
    await alertNow();
    expect(sentNotes()).toEqual(['Newer note from the website.']);
    expect(adapter.alertEmergencySteward.mock.calls[0]![1].completedSteps).toEqual([0]);
    expect(stored.notes).toBe('Newer note from the website.');
  });

  it.each([['visible', false], ['hidden by a session check', true]])('holds both texts after the alert, so Save progress keeps the saved ones, with the form %s', async (_what, hidden) => {
    await openUnread();
    await type(field(), EMERGENCY);
    if (hidden) await sessionCheck(true);
    await alertNow();
    expect(sentNotes()).toEqual([BOTH]);
    if (hidden) await sessionCheck(false);
    expect(field().value).toBe(BOTH);
    await press(getExposed(view!.container, t('Save progress')));
    await settle();
    expect(stored.notes).toBe(BOTH);
  });

  it('does not call an own older save something newer when it lands after a lost alert', async () => {
    stored = { notes: '', completedSteps: [] };
    await open();
    await type(field(), 'Room 4.');
    let answer!: () => void;
    adapter.saveEmergencyChecklist.mockImplementationOnce(() => new Promise((done) => { answer = () => { stored = { notes: 'Room 4.', completedSteps: [] }; done({ id: 'own' }); }; }));
    await press(getExposed(view!.container, t('Save progress')));
    await settle();
    await type(field(), 'They took my badge.');
    adapter.alertEmergencySteward.mockImplementationOnce(async (_a, { notes, completedSteps }) => { stored = { notes, completedSteps }; status = 'alerted'; return lost(); });
    await alertNow();
    await act(async () => { answer(); });
    await settle();
    expect(stored.notes).toBe('Room 4.');
    expect(`${field()?.value} ${text()}`).toContain('They took my badge.');
    tell('Urgent committee member alert sent.');
    expect(text()).not.toMatch(/Something newer|algo más reciente/);
  });

  it('sends words changed after the press when the session is checked before the reading answers', async () => {
    await openUnread();
    await type(field(), 'Room 4.');
    const read = holdReading();
    await confirm();
    await type(field(), 'Room 9.');
    await sessionCheck(true);
    await read();
    await settle();
    expect(sentNotes()).toEqual([`Room 9.\n\n${OLD.notes}`]);
  });

  it('keeps what was cut when the worker leaves during the session check', async () => {
    await openUnread();
    stored = { notes: Array.from({ length: 700 }, (_, index) => `w${index}`).join(' '), completedSteps: [] };
    await type(field(), 'x'.repeat(2_000));
    const read = holdReading();
    await confirm();
    await sessionCheck(true);
    await view!.unmount();
    await read();
    await settle();
    expect(sentNotes()[0]).not.toContain('w699');
    app.confirmed = true;
    await open();
    expect(text()).toContain('w699');
  });

  it('does not send words the worker takes out while the saved notes are read', async () => {
    await openUnread();
    await type(field(), 'Wrong words');
    let read!: () => void;
    adapter.load.mockImplementationOnce(() => new Promise((done) => { read = () => done(workspace()); }));
    await confirm();
    await type(field(), '');
    await act(async () => { read(); });
    await settle();
    expect(sentNotes()).toEqual([OLD.notes]);
  });

  it('keeps words first typed while the saved notes are read, when the worker leaves before a lost answer', async () => {
    await openUnread();
    let read!: () => void;
    let lose!: () => void;
    adapter.load.mockImplementationOnce(() => new Promise((done) => { read = () => done(workspace()); }));
    adapter.alertEmergencySteward.mockImplementationOnce(() => new Promise((_done, fail) => { lose = () => fail(new TypeError('Network request failed')); }));
    await confirm();
    await type(field(), EMERGENCY);
    await act(async () => { read(); });
    await settle();
    await view!.unmount();
    await act(async () => { lose(); });
    await settle();
    await open();
    expect(`${field().value} ${text()}`).toContain(EMERGENCY);
  });

  it('shows what was cut once the session check is over, when it ran while the saved notes were read', async () => {
    await openUnread();
    stored = { notes: Array.from({ length: 700 }, (_, index) => `w${index}`).join(' '), completedSteps: [] };
    await type(field(), 'x'.repeat(2_000));
    let read!: () => void;
    adapter.load.mockImplementationOnce(() => new Promise((done) => { read = () => done(workspace()); }));
    await confirm();
    app.confirmed = false;
    await view!.rerender(h(MemberSupportScreen, {}));
    await act(async () => { read(); });
    await settle();
    app.confirmed = true;
    await view!.rerender(h(MemberSupportScreen, {}));
    await settle();
    expect(sentNotes()[0]).not.toContain('w699');
    tell('This part of your older notes did not fit in the alert, so it is not saved with it. Copy it if you need it.');
    expect(text()).toContain('w699');
  });

  it('keeps what was cut from an earlier alert when a later one is cut as well', async () => {
    const long = (name: string) => Array.from({ length: 600 }, (_, index) => `${name}${index}`).join(' ');
    await openUnread();
    const words = 'x'.repeat(3_900);
    await type(field(), words);
    stored = { notes: long('first'), completedSteps: [] };
    adapter.load.mockImplementationOnce(async () => workspace()).mockImplementationOnce(failed);
    await alertNow();
    expect(text()).toContain('first599');
    stored = { notes: long('second'), completedSteps: [] };
    await alertNow();
    expect(text()).toContain('first599');
    expect(text()).toContain('second599');
  });

  // #16060: a cut part that is only part of the other one can be a correction of it.
  it.each([
    ['Loading dock closed until noon', 'Loading dock closed', true],
    ['Called John', 'Called John Smith at 5', true],
    ['North gate\nClosed until noon\nSouth gate\nClosed', 'North gate\nClosed\nSouth gate\nClosed', true],
    ['Gate open\nDock closed', 'Dock closed\nGate open', true],
    ['Called John\nBadge taken', 'Called John', false],
    ['North gate\nClosed until noon\nSouth gate\nClosed', 'South gate\nClosed', false],
  ])('keeps what was cut, "%s" and then "%s", apart unless the very same lines stand there together', async (first, second, both) => {
    await openUnread();
    await type(field(), 'x'.repeat(3_998));
    stored = { notes: first, completedSteps: [] };
    adapter.load.mockImplementationOnce(async () => workspace()).mockImplementationOnce(failed);
    await alertNow();
    stored = { notes: second, completedSteps: [] };
    await alertNow();
    const cut = [...view!.container.querySelectorAll('*')].filter((node) => !node.children.length && node.textContent === (both ? `${first}\n\n${second}` : first));
    expect(cut).toHaveLength(1);
  });

  it('cuts old notes that do not fit, and keeps the rest readable until it is closed, also after leaving', async () => {
    const long = Array.from({ length: 700 }, (_, index) => `w${index}`).join(' ');
    await openUnread();
    stored = { notes: long, completedSteps: [] };
    const words = `${EMERGENCY} ${'x'.repeat(2_000)}`;
    await type(field(), words);
    await alertNow();
    const [sent] = sentNotes();
    expect(sent!.length).toBeLessThanOrEqual(4_000);
    expect(sent!.startsWith(words)).toBe(true);
    expect(sent).toContain(t('[Older notes cut here: too long.]'));
    const heading = 'This part of your older notes did not fit in the alert, so it is not saved with it. Copy it if you need it.';
    tell(heading);
    expect(text()).toContain('w699');
    await view!.unmount();
    await open();
    tell(heading);
    await press(getExposed(view!.container, t('Close')));
    never(heading);
  });

  it('keeps both texts after a lost answer, and a check finds the alert', async () => {
    await openUnread();
    await type(field(), EMERGENCY);
    adapter.alertEmergencySteward.mockImplementationOnce(async (_actor, { notes, completedSteps }) => { stored = { notes, completedSteps }; status = 'alerted'; return lost(); });
    await alertNow();
    tell('Your alert could not be confirmed. The committee may not have it. Check your connection, then press Check my alert.');
    expect(field().value).toBe(BOTH);
    await press(getExposed(view!.container, t('Check my alert')));
    await settle();
    tell('Urgent committee member alert sent.');
    never('What you typed here');
    expect(field().value).toBe(BOTH);
  });

  it('does not take an older resolved alert for the one without an answer', async () => {
    status = 'resolved';
    adapter.load.mockImplementation(failed);
    await open();
    await type(field(), EMERGENCY);
    adapter.alertEmergencySteward.mockImplementationOnce(async () => lost());
    await alertNow();
    adapter.load.mockImplementation(async () => ({ ...workspace(), emergencyChecklists: workspace().emergencyChecklists.map((row) => ({ ...row, alertedAt: '2026-12-01T10:00:00Z' })) }));
    await press(getExposed(view!.container, t('Check my alert')));
    await settle();
    never('Urgent committee member alert sent.');
    tell('An earlier alert of yours is resolved. Your last one may not have arrived. Send it again if you still need a committee member.');
  });

  it('shows words typed here beside the saved ones once Try again works, and loses neither', async () => {
    await openUnread();
    await type(field(), EMERGENCY);
    await press(getExposed(view!.container, t('Try again')));
    await settle();
    tell('What you typed here');
    expect(text()).toContain(EMERGENCY);
    expect(field().value).toBe(OLD.notes);
    expect(shows('Save progress')).toBe(false);
    await press(getExposed(view!.container, t('Go on with what I typed')));
    expect(field().value).toBe(EMERGENCY);
    expect(stored).toEqual(OLD);
  });

  it('keeps the words in the field through Try again when nothing was saved before', async () => {
    adapter.load.mockImplementationOnce(failed);
    await open();
    stored = { notes: '', completedSteps: [] };
    await type(field(), EMERGENCY);
    await press(getExposed(view!.container, t('Try again')));
    await settle();
    never('What you typed here');
    expect(field().value).toBe(EMERGENCY);
    await press(getExposed(view!.container, t('Save progress')));
    await settle();
    expect(stored.notes).toBe(EMERGENCY);
  });

  it('offers it again after Mark alert resolved whose page cannot be read', async () => {
    status = 'alerted';
    await open();
    adapter.resolveEmergencyChecklist.mockReset().mockImplementation(async () => { status = 'resolved'; return { id: 'own', status }; });
    adapter.load.mockImplementationOnce(failed);
    await press(getExposed(view!.container, t('Mark alert resolved')));
    await settle();
    expect(shows('Alert a committee member now')).toBe(true);
    await alertNow();
    expect(adapter.alertEmergencySteward).toHaveBeenCalledOnce();
    expect(stored).toEqual(FIRST);
  });

  it('sends the saved notes with words typed on such a page', async () => {
    status = 'alerted';
    await open();
    adapter.resolveEmergencyChecklist.mockReset().mockImplementation(async () => { status = 'resolved'; return { id: 'own', status }; });
    adapter.load.mockImplementationOnce(failed);
    await press(getExposed(view!.container, t('Mark alert resolved')));
    await settle();
    await type(field(), EMERGENCY);
    await alertNow();
    expect(sentNotes()).toEqual([`${EMERGENCY}\n\n${FIRST.notes}`]);
  });

  it('sends every saved line from a page it has not read, also one the worker had taken out before', async () => {
    stored = { notes: 'Room 4.\nMy locker is 12.', completedSteps: [] };
    await open();
    await type(field(), 'Room 4.');
    await view!.unmount();
    adapter.load.mockImplementationOnce(failed);
    await open();
    expect(field().value).toBe('Room 4.');
    await alertNow();
    expect(sentNotes()).toEqual(['Room 4.\nMy locker is 12.']);
  });

  // #16739: the saved words are left out only where all of them stand in the typed ones together.
  it.each([
    ['a correction whose line also stands elsewhere', 'North gate\nClosed\nSouth gate\nClosed', 'North gate\nClosed until noon\nSouth gate\nClosed', '\n\nNorth gate\nClosed\nSouth gate\nClosed'],
    ['nothing that stands in the typed words as it is', 'South gate\nClosed', 'North gate\nClosed until noon\nSouth gate\nClosed', ''],
    ['only what follows where the saved words begin with the typed ones', 'Room 4.\nCome now.\n\nMy locker is 12.', 'Room 4.\nCome now.', '\n\nMy locker is 12.'],
  ])('sends %s below the typed words, and doubles nothing on a second alert', async (_what, saved, typed, below) => {
    await openUnread();
    stored = { notes: saved, completedSteps: [] };
    await type(field(), typed);
    adapter.load.mockImplementationOnce(async () => workspace()).mockImplementationOnce(failed);
    adapter.alertEmergencySteward.mockImplementationOnce(async () => lost());
    await alertNow();
    expect(field().value).toBe(`${typed}${below}`);
    await alertNow();
    expect(sentNotes()).toEqual([`${typed}${below}`, `${typed}${below}`]);
    expect(field().value).toBe(`${typed}${below}`);
    expect(stored.notes).toBe(`${typed}${below}`);
  });

  // Only the very same line is left out: the shorter one could be a newer correction from another device.
  it('keeps the first line below the longer one when a second alert goes out after an unanswered one', async () => {
    await openUnread();
    await type(field(), 'Room 4.');
    adapter.load.mockImplementationOnce(failed);
    adapter.alertEmergencySteward.mockImplementationOnce(async (_actor, { notes, completedSteps }) => { stored = { notes, completedSteps }; status = 'alerted'; return lost(); });
    await alertNow();
    await type(field(), EMERGENCY);
    await alertNow();
    expect(sentNotes()).toEqual(['Room 4.', `${EMERGENCY}\n\nRoom 4.`]);
    expect(field().value).toBe(`${EMERGENCY}\n\nRoom 4.`);
  });

  it('takes the words of an unanswered alert along after leaving, on a page that cannot be read', async () => {
    await open();
    await type(field(), EMERGENCY);
    adapter.alertEmergencySteward.mockImplementationOnce(async () => lost());
    await alertNow();
    await view!.unmount();
    adapter.load.mockImplementationOnce(failed);
    await open();
    expect(field().value).toBe(EMERGENCY);
    await alertNow();
    expect(sentNotes()).toEqual([EMERGENCY, `${EMERGENCY}\n\n${FIRST.notes}`]);
    expect(field().value).toBe(`${EMERGENCY}\n\n${FIRST.notes}`);
  });

  it('gives those words back without a choice when the page loads and nothing newer was saved', async () => {
    await open();
    await type(field(), EMERGENCY);
    adapter.alertEmergencySteward.mockImplementationOnce(async () => lost());
    await alertNow();
    await view!.unmount();
    adapter.load.mockImplementationOnce(failed);
    await open();
    await press(getExposed(view!.container, t('Try again')));
    await settle();
    never('What you typed here');
    expect(field().value).toBe(EMERGENCY);
    expect(shows('Save progress')).toBe(true);
  });

  it('sends one alert for a double press', async () => {
    await openUnread();
    await type(field(), EMERGENCY);
    let read!: () => void;
    adapter.load.mockImplementationOnce(() => new Promise((done) => { read = () => done(workspace()); }));
    await confirm();
    await confirm();
    await act(async () => { read(); });
    await settle();
    expect(adapter.alertEmergencySteward).toHaveBeenCalledOnce();
  });

  it('says that nobody could be told', async () => {
    notified = 0;
    await openUnread();
    await type(field(), EMERGENCY);
    await alertNow();
    never('Urgent committee member alert sent.');
    expect(text()).toContain(language === 'es' ? 'No se pudo avisar' : 'No committee member could be notified.');
  });

  // Whatever the member did before: an alert from a page that was not read, whose
  // reading works, leaves out nothing that is stored and nothing that stands in the form.
  it('leaves nothing out, in any order of steps', async () => {
    if (language === 'es') return;
    const texts = ['Room 4.', 'Room 4. Come now.', 'My locker is 12.', 'They took my badge.\nRoom 4.', '', 'Room 4', 'Room 42 now', 'My locker is 1'];
    // Whole words, in their order: "Room 4" is not in "Room 42 now".
    const wordsOf = (line: string) => line.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
    const holds = (line: string, wanted: string) => wordsOf(wanted).every((word, index) => wordsOf(line)[index] === word);
    let alerts = 0;
    for (let seed = 1; seed <= 60; seed += 1) {
      let state = seed * 7_919;
      const pick = (count: number) => { state = (state * 48_271) % 2_147_483_647; return state % count; };
      clearHeldDrafts();
      app.confirmed = true;
      status = 'draft';
      stored = { notes: texts[pick(8)]!, completedSteps: pick(2) ? [0] : [] };
      let down = pick(2) === 1;
      const did: string[] = [];
      // What stood in the form when it was last visible: a session check only hides it.
      let seen = '';
      adapter.load.mockReset().mockImplementation(async () => (down ? { ...workspace(), state: 'error' } : workspace()));
      const server = adapter.alertEmergencySteward.getMockImplementation()!;
      await open();
      for (let step = 0; step < 10; step += 1) {
        const action = pick(9);
        const isUnread = text().includes(t('This page has not read what you saved before, so it is not shown here. An alert from here carries what you write below. It can replace notes you saved earlier for this situation.'));
        const editable = app.confirmed && !text().includes(t('What you typed here'));
        did.push(`${action}${isUnread ? 'u' : ''}${app.confirmed ? '' : 'h'}`);
        if (field()) seen = field().value;
        if (action === 8) await sessionCheck(app.confirmed);
        else if (action === 0 && editable) await type(field(), texts[pick(8)]!);
        else if ((action === 1 || action === 2) && editable) await tick(pick(2));
        else if (action === 3 && app.confirmed) { await view!.unmount(); down = pick(3) > 0; await open(); }
        else if (action === 4 && shows('Try again')) { down = false; await press(getExposed(view!.container, t('Try again'))); await settle(); }
        else if (action === 5 && shows('Save progress') && !shows('Refresh')) {
          if (pick(2)) adapter.saveEmergencyChecklist.mockImplementationOnce(async () => lost());
          await press(getExposed(view!.container, t('Save progress')));
          await settle();
        } else if (action === 6) stored = { notes: texts[pick(8)]!, completedSteps: pick(2) ? [1] : [] };
        else if (action === 7 && isUnread && shows('Alert a committee member now')) {
          const before = stored;
          const typed = field()?.value ?? seen;
          const answers = pick(3) > 0;
          let sent: AlertInput | null = null;
          adapter.alertEmergencySteward.mockImplementationOnce(async (actor, input) => { sent = input; return answers ? server(actor, input) : lost(); });
          let first = true;
          adapter.load.mockImplementation(async () => { const up = first || !down; first = false; return up ? workspace() : { ...workspace(), state: 'error' }; });
          await alertNow();
          adapter.load.mockImplementation(async () => (down ? { ...workspace(), state: 'error' } : workspace()));
          const went = sent as AlertInput | null;
          const lines = (went?.notes ?? '').split('\n').map((line) => line.trim());
          const left = [before.notes, typed].flatMap((notes) => notes.split('\n')).map((line) => line.trim()).filter((line) => line && !lines.some((one) => holds(one, line)));
          expect({ seed, did, left, steps: before.completedSteps.filter((one) => !went?.completedSteps.includes(one)) }).toEqual({ seed, did, left: [], steps: [] });
          alerts += 1;
          status = 'resolved';
        }
      }
      await view!.unmount();
      view = null;
    }
    expect(alerts).toBeGreaterThan(20);
  }, 60_000);
});

// Record 16060: saved notes, words over them, away and back while the page cannot be read.
// One press sends one alert; on the website it once sent none.
describe.each<['ios' | 'android', 'en' | 'es']>([['ios', 'en'], ['ios', 'es'], ['android', 'en'], ['android', 'es']])('the alert goes out once after coming back (%s, %s)', (platform, language) => {
  const t = nativeUiText(language);
  const down: Record<string, () => Promise<unknown>> = {
    'answers with an error': async () => ({ ...workspace(), state: 'error' }), 'is unavailable': async () => ({ ...workspace(), state: 'unavailable' }),
    'gets no answer': async () => { throw new TypeError('Network request failed'); }, 'keeps loading': () => new Promise(() => undefined),
  };
  const wait = async (time: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(time); }); };
  const open = async () => { setPlatform(platform); app.language = language; view = await render(h(MemberSupportScreen, {})); await wait(50); };
  const cases: [string, string, boolean][] = Object.keys(down).flatMap((how) => ['typed over', 'nothing typed', 'ticked', 'cleared'].flatMap((did) => [false, true].map((back): [string, string, boolean] => [how, did, back])));
  it.each(cases)('the page %s, %s, connection back at the press: %s', async (how, did, back) => {
    vi.useFakeTimers();
    stored = { notes: 'My locker is 12.', completedSteps: [1] };
    await open();
    if (did === 'typed over') await type(field(), 'Room 4. Come now.');
    if (did === 'cleared') await type(field(), '');
    if (did === 'ticked') await press(view!.container.querySelectorAll('[role="checkbox"]')[0]!);
    await wait(50);
    await view!.unmount();
    adapter.load.mockImplementation(down[how]!);
    await open();
    await wait(3_200);
    if (back) adapter.load.mockImplementation(async () => workspace());
    const asked = vi.spyOn(Alert, 'alert').mockClear();
    await press(getExposed(view!.container, t('Alert a committee member now')));
    await act(async () => { asked.mock.lastCall?.[2]?.[1]?.onPress?.(); });
    await wait(3_500);
    expect(adapter.alertEmergencySteward).toHaveBeenCalledOnce();
    const { notes } = adapter.alertEmergencySteward.mock.calls[0]![1];
    if (did === 'typed over') expect(notes.startsWith('Room 4. Come now.')).toBe(true);
    if (back) expect(notes).toContain('My locker is 12.');
  });
});
