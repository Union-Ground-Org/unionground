// @vitest-environment jsdom
import { act, createContext, createElement as h, useContext } from 'react';
import { Alert } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { queueAccessibilityAnnouncement } from '../lib/announce';
import { exposedNames, getExposed, press, render, setPlatform, type, type Rendered } from '../testing/reactNativeStandIn';
import { nativeUiText } from '../lib/nativeUiCopy';
import { clearHeldDrafts } from '../testing/retainedDraftHarness';
import { stubSessionWriter } from '../testing/stubSessionWriter';

// Record 16060: Save progress never replaces notes that were saved somewhere else
// without the member having seen both and chosen. Every answer an alert can get,
// every text that can be stored by then, everything the member can have done to
// the words since, and three places to be when the page is read.
const app = vi.hoisted(() => ({ language: 'en' as 'en' | 'es', confirmed: true, mode: 'authenticated' }));
// Which of two open screens is in front.
const front = vi.hoisted(() => ({ hook: (): boolean => true }));
type Work = { notes: string; completedSteps: number[] };
type AlertInput = Work & { scenario: string; over: Work; sent: Work[] };
const adapter = vi.hoisted(() => ({
  load: vi.fn<() => Promise<unknown>>(),
  alertEmergencySteward: vi.fn<(actor: unknown, input: AlertInput) => Promise<unknown>>(),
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
vi.mock('expo-router', () => ({ useIsFocused: () => front.hook(), useRouter: () => ({ push: vi.fn() }), router: { push: vi.fn() } }));
vi.mock('../services/haptics', () => ({ haptics: { success: vi.fn(), warning: vi.fn(), select: vi.fn() } }));
vi.mock('./guideLayers/GuideLayers', () => ({ NativeFeatureGuide: () => null }));
vi.mock('./StewardAwayCard', () => ({ StewardAwayCard: () => null }));
vi.mock('../services/groupTimeZones', () => ({ HELD_ZONES: { released: false }, readGroupTimeZones: async () => ({ released: false }) }));
vi.mock('../state/AppProvider', async () => {
  const { syncedApp } = await import('../testing/retainedDraftHarness');
  return { useApp: () => syncedApp({
    mode: app.mode, memberLanguage: app.language, session: { user: { id: 'member-1' } },
    dashboard: { member: { id: 'member-1', chapterID: 'chapter-1' } }, organizationID: 'org-1', chosenStaffRole: null,
    chapterMemberships: [{ chapterID: 'chapter-1', selected: true }], authorizedRoles: ['member'], organizationRoles: [], chapterRoles: [],
    locked: false, privacyCovered: false, sessionRestricted: false, sessionRestrictionPending: false, assuranceUnavailable: false, signOutBusy: false, regionalFormats: null,
    resumeDraftReads: { dashboard: app.confirmed, memberships: app.confirmed, staff: app.confirmed },
  }) };
});
vi.mock('../services/supabase', () => ({ captureSessionWriter: () => ({ ...stubSessionWriter(() => null, 'member-1'), check: async () => 'current' }), getSupabaseClient: () => null }));

import { MemberSupportScreen } from './MemberSupportScreen';

const Front = createContext(true);
front.hook = () => useContext(Front);
const screenAt = (inFront: boolean) => h(Front.Provider, { value: inFront }, h(MemberSupportScreen, {}));

const FIRST: Work = { notes: 'Stored first', completedSteps: [0] };


// The server: what is saved now.
let stored: Work;
let status: string;
let notified: number;
const same = (one: Work, other: Work) => JSON.stringify([one.notes, one.completedSteps]) === JSON.stringify([other.notes, other.completedSteps]);
const workspace = () => ({
  state: 'ready', staff: false, configurationStaff: false, supportAccess: { mode: 'member', hasCoveringSteward: true }, supportSummary: null,
  viewerUserId: 'member-1', hrTargets: [], hrDirectory: null, hrContacts: [], accommodations: [], accommodationSummary: { open: 0 },
  emergencyChecklists: [{ id: 'own', attemptId: status === 'draft' ? null : 'a71bb910-319d-4a73-b528-086d5af6ec73', memberUserId: 'member-1', scenario: 'disciplinary_meeting', status, stewardsNotified: notified, ...stored, alertedAt: status === 'draft' ? null : '2026-12-25T14:00:00Z' }],
  onboardingProgram: [], onboardingPlan: null, onboardingRoster: [], mentorshipPairs: [], mentorshipDirectory: [], handoffs: { items: [], nextCursor: null },
});

let view: Rendered | null = null;
beforeEach(() => {
  clearHeldDrafts();
  stored = FIRST; status = 'draft'; notified = 1;
  adapter.load.mockReset().mockImplementation(async () => workspace());
  adapter.alertEmergencySteward.mockReset().mockImplementation(async (_actor, { notes, completedSteps, over, sent }) => {
    const newerKept = ![over, ...sent, { notes, completedSteps }].some((work) => same(work, stored));
    status = 'alerted';
    if (!newerKept) stored = { notes, completedSteps };
    return { id: 'own', status, stewardsNotified: notified, newerKept };
  });
  adapter.saveEmergencyChecklist.mockReset().mockImplementation(async (_actor, { notes, completedSteps }) => { stored = { notes, completedSteps }; return { id: 'own' }; });
});
afterEach(async () => { await view?.unmount(); view = null; clearHeldDrafts(); vi.restoreAllMocks(); app.language = 'en'; app.confirmed = true; app.mode = 'authenticated'; setPlatform('ios'); });

const text = () => view!.container.textContent ?? '';
const field = () => view!.container.querySelector<HTMLTextAreaElement | HTMLInputElement>('textarea, input')!;
const settle = () => act(async () => { for (let round = 0; round < 6; round += 1) await new Promise((done) => { setTimeout(done, 0); }); });

const BEFORE = FIRST.notes, SENT = 'Room 4.\nMy witness is Rosa.', NEWER = 'Ask about my shift.';
const STORED = { 'the sent words': SENT, 'the sent words and a newer line': `${SENT}\n${NEWER}`, 'a newer text alone': NEWER, 'the text from before': BEFORE };
const TYPED = { 'the same words': SENT, 'more words': `${SENT}\nThey took my badge.`, 'a line less': 'Room 4.', 'the first text again': BEFORE, 'nothing any more': '' };
type Answer = 'answered' | 'answered, page unreadable' | 'lost, arrived' | 'lost, never arrived';
const ANSWERS: Answer[] = ['answered', 'answered, page unreadable', 'lost, arrived', 'lost, never arrived'];
const PLACES = ['stays', 'leaves and returns', 'session check'];
const lines = (notes: string) => notes.split('\n').filter(Boolean);

describe.each<['ios' | 'android', 'en' | 'es']>([['ios', 'en'], ['ios', 'es'], ['android', 'en'], ['android', 'es']])('Save progress after an alert (%s, %s)', (platform, language) => {
  const t = nativeUiText(language);
  const open = async () => { setPlatform(platform); app.language = language; view = await render(screenAt(true)); await settle(); };
  const shows = (name: Parameters<typeof t>[0]) => exposedNames(view!.container).includes(t(name));
  const click = async (name: Parameters<typeof t>[0]) => { await press(getExposed(view!.container, t(name))); await settle(); };
  const confirm = async () => { const asked = vi.spyOn(Alert, 'alert'); await press(getExposed(view!.container, t('Alert a committee member now'))); await act(async () => { asked.mock.lastCall?.[2]?.[1]?.onPress?.(); }); };
  const lost = () => { throw new TypeError('Network request failed'); };

  type Case = [Answer, keyof typeof STORED, keyof typeof TYPED];
  const cases = ANSWERS.flatMap((answer) => (Object.keys(STORED) as (keyof typeof STORED)[])
    .filter((found) => (answer === 'lost, never arrived' ? !found.startsWith('the sent') : found !== 'the text from before'))
    .flatMap((found) => (Object.keys(TYPED) as (keyof typeof TYPED)[]).map((typed): Case => [answer, found, typed])));
  it.each(cases)('%s; stored: %s; in the form: %s', async (answer, found, typed) => {
    for (const place of PLACES) {
      clearHeldDrafts(); stored = FIRST; status = 'draft';
      await open();
      await type(field(), SENT);
      const change = async () => { if (typed !== 'the same words') await type(field(), TYPED[typed]); };
      const store = () => { stored = { notes: STORED[found], completedSteps: [0] }; };
      if (answer === 'answered') {
        let done!: () => void;
        adapter.alertEmergencySteward.mockImplementationOnce(() => new Promise((ok) => { done = () => { status = 'alerted'; store(); ok({ id: 'own', status, stewardsNotified: 1, newerKept: false }); }; }));
        await confirm();
        await change();
        await act(async () => { done(); });
      } else {
        if (answer === 'answered, page unreadable') adapter.load.mockImplementationOnce(async () => ({ ...workspace(), state: 'error' }));
        else adapter.alertEmergencySteward.mockImplementationOnce(async () => { if (answer === 'lost, arrived') status = 'alerted'; return lost(); });
        await confirm();
        await settle();
        store();
        await change();
      }
      await settle();
      if (place === 'leaves and returns') { await view!.unmount(); await open(); }
      if (place === 'session check') for (const confirmed of [false, true]) { app.confirmed = confirmed; await view!.rerender(screenAt(true)); await settle(); }
      if (shows('Check my alert')) await click('Check my alert');

      const newer = STORED[found].includes(NEWER);
      // A text the server had confirmed and somebody replaced later is no draft any more.
      const replaced = answer.startsWith('answered') && found === 'a newer text alone' && typed === 'the same words';
      const inside = found === 'the sent words and a newer line' && typed === 'the same words';
      const asks = newer && !replaced && !inside;
      expect({ place, asks: shows('Go on with what I typed'), save: shows('Save progress') }).toEqual({ place, asks, save: !asks });
      // No sentence about the notes on a guess.
      never('Urgent committee member alert sent. Something newer was already saved, for example on another device, so the notes and steps from this screen were not saved with it.');
      if (asks) {
        expect(field().value).toBe(STORED[found]);
        for (const line of lines(TYPED[typed])) expect(text()).toContain(line);
        await click('Go on with what I typed');
        expect(field().value).toBe(TYPED[typed]);
      } else {
        expect(field().value).toBe(newer ? STORED[found] : TYPED[typed]);
        if (shows('Save progress')) await click('Save progress');
        if (newer) expect(stored.notes).toContain(NEWER);
      }
      await view!.unmount(); view = null;
    }
  });

  const boxes = () => [...view!.container.querySelectorAll('[role="checkbox"]')];
  const tick = async (index: number) => { await press(boxes()[index]!); };
  const alertNow = async () => { await confirm(); await settle(); };
  const away = async () => { await view!.unmount(); await open(); };
  const loseAlert = (arrives: boolean) => adapter.alertEmergencySteward.mockImplementationOnce(async (_actor, { notes, completedSteps }) => { if (arrives) { stored = { notes, completedSteps }; status = 'alerted'; } return lost(); });

  it('asks before ticks alone are saved over newer ticks', async () => {
    await open();
    await tick(1);
    stored = { notes: BEFORE, completedSteps: [2] };
    await away();
    expect({ asks: shows('Go on with what I typed'), save: shows('Save progress') }).toEqual({ asks: true, save: false });
    await click('Go on with what I typed');
    await click('Save progress');
    expect(stored).toEqual({ notes: BEFORE, completedSteps: [0, 1] });
  });

  it('asks nothing when the worker only ticked a step and newer notes were saved', async () => {
    await open();
    await tick(1);
    stored = { notes: NEWER, completedSteps: [0] };
    await away();
    expect(shows('Go on with what I typed')).toBe(false);
    expect(field().value).toBe(NEWER);
    await click('Save progress');
    expect(stored).toEqual({ notes: NEWER, completedSteps: [0, 1] });
  });

  it('asks when the stored text brings back a line the worker had taken out before the alert', async () => {
    stored = { notes: 'Room 4.\nWrong name.', completedSteps: [0] };
    await open();
    await type(field(), 'Room 4.');
    loseAlert(true);
    await alertNow();
    stored = { notes: 'Room 4.\nWrong name.\nAsk about my shift.', completedSteps: [0] };
    await click('Check my alert');
    expect({ asks: shows('Go on with what I typed'), save: shows('Save progress') }).toEqual({ asks: true, save: false });
    await click('Go on with what I typed');
    expect(field().value).toBe('Room 4.');
  });

  it('keeps the choice open when an alert goes out beside it, and the alert replaces neither text', async () => {
    await open();
    await type(field(), SENT);
    stored = { notes: NEWER, completedSteps: [0] };
    await away();
    await alertNow();
    expect(adapter.alertEmergencySteward.mock.lastCall?.[1]).toMatchObject({ notes: NEWER, over: { notes: NEWER, completedSteps: [0] } });
    expect(stored.notes).toBe(NEWER);
    expect({ asks: shows('Go on with what I typed'), save: shows('Save progress') }).toEqual({ asks: true, save: false });
    await click('Go on with what I typed');
    expect(field().value).toBe(SENT);
  });

  it('keeps each situation to itself', async () => {
    await open();
    await type(field(), SENT);
    await press(view!.container.querySelectorAll('[role="radio"]')[2]!);
    await type(field(), 'The floor is wet.');
    stored = { notes: NEWER, completedSteps: [0] };
    await away();
    expect(shows('Go on with what I typed')).toBe(true);
    await press(view!.container.querySelectorAll('[role="radio"]')[2]!);
    await settle();
    expect({ asks: shows('Go on with what I typed'), save: shows('Save progress'), words: field().value }).toEqual({ asks: false, save: true, words: 'The floor is wet.' });
  });

  it('knows both of two lost alerts as its own, also after leaving', async () => {
    await open();
    await type(field(), 'Room 4.');
    loseAlert(true);
    await alertNow();
    await type(field(), SENT);
    loseAlert(false);
    await alertNow();
    await away();
    expect({ asks: shows('Go on with what I typed'), words: field().value }).toEqual({ asks: false, words: SENT });
    await click('Save progress');
    expect(stored.notes).toBe(SENT);
  });

  it('lets the worker write on after saved notes, spaces and new lines included', async () => {
    await open();
    for (const words of [`${BEFORE} `, `${BEFORE} a`, BEFORE, `${BEFORE}\n`, `${BEFORE}\nRoom 4.`]) {
      await type(field(), words);
      await settle();
      expect(field().value).toBe(words);
    }
    await click('Save progress');
    expect(stored.notes).toBe(`${BEFORE}\nRoom 4.`);
  });

  it('keeps a space typed while a save is read back', async () => {
    let land!: () => void;
    adapter.saveEmergencyChecklist.mockImplementationOnce((_actor, { notes, completedSteps }) => new Promise((done) => { land = () => { stored = { notes, completedSteps }; done({ id: 'own' }); }; }));
    await open();
    await type(field(), SENT);
    await click('Save progress');
    await type(field(), `${SENT} `);
    await act(async () => { land(); });
    await settle();
    expect(field().value).toBe(`${SENT} `);
    expect(shows('Go on with what I typed')).toBe(false);
  });

  it('asks about notes an earlier visit had sent when the worker types on a page that could not be read', async () => {
    let land!: () => void;
    adapter.saveEmergencyChecklist.mockImplementationOnce((_actor, { notes, completedSteps }) => new Promise((done) => { land = () => { stored = { notes, completedSteps }; done({ id: 'own' }); }; }));
    await open();
    await type(field(), SENT);
    await click('Save progress');
    await view!.unmount();
    await act(async () => { land(); });
    await settle();
    adapter.load.mockImplementationOnce(async () => ({ ...workspace(), state: 'error' }));
    await open();
    expect(field().value).toBe('');
    await type(field(), 'The floor is wet.');
    await click('Try again');
    expect({ asks: shows('Go on with what I typed'), save: shows('Save progress'), words: field().value }).toEqual({ asks: true, save: false, words: SENT });
    expect(text()).toContain('The floor is wet.');
  });

  it('asks about an own older save that landed late when the worker types on a page that could not be read', async () => {
    let land!: () => void;
    adapter.saveEmergencyChecklist.mockImplementationOnce((_actor, { notes, completedSteps }) => new Promise((done) => { land = () => { stored = { notes, completedSteps }; done({ id: 'own' }); }; }));
    await open();
    await type(field(), 'Room 4.');
    await click('Save progress');
    await type(field(), SENT);
    await alertNow();
    expect(stored.notes).toBe(SENT);
    await view!.unmount();
    await act(async () => { land(); });
    await settle();
    expect(stored.notes).toBe('Room 4.');
    adapter.load.mockImplementationOnce(async () => ({ ...workspace(), state: 'error' }));
    await open();
    await type(field(), 'The floor is wet.');
    await click('Try again');
    expect({ asks: shows('Go on with what I typed'), save: shows('Save progress'), words: field().value }).toEqual({ asks: true, save: false, words: 'Room 4.' });
    expect(text()).toContain('The floor is wet.');
  });

  it('does not let a second open screen with an older reading take the words away', async () => {
    await open();
    const below = view!;
    await below.rerender(screenAt(false));
    view = null;
    await open();
    await type(field(), SENT);
    await click('Save progress');
    await type(field(), `${SENT}\nThey took my badge.`);
    await settle();
    expect({ asks: shows('Go on with what I typed'), save: shows('Save progress'), words: field().value }).toEqual({ asks: false, save: true, words: `${SENT}\nThey took my badge.` });
    await click('Save progress');
    expect(stored.notes).toBe(`${SENT}\nThey took my badge.`);
    await below.unmount();
  });

  // Two Member support screens can be open, one over the other: a tapped notice opens the second.
  const unreadPage = async () => ({ ...workspace(), state: 'error' });
  const openOver = async () => { const below = view!; await below.rerender(screenAt(false)); await settle(); view = null; await open(); return below; };
  const closeOver = async (below: Rendered) => { await view!.unmount(); view = below; await below.rerender(screenAt(true)); await settle(); };

  it('keeps the choice that opens over a page below that could not be read', async () => {
    stored = { notes: NEWER, completedSteps: [0] };
    adapter.load.mockImplementationOnce(unreadPage);
    await open();
    await type(field(), SENT);
    const below = await openOver();
    expect({ asks: shows('Go on with what I typed'), save: shows('Save progress'), words: field().value }).toEqual({ asks: true, save: false, words: NEWER });
    expect(text()).toContain('My witness is Rosa.');
    // Back on the page below, which cannot be read again either, the words stand in
    // its form and go with an alert.
    adapter.load.mockImplementationOnce(unreadPage);
    await closeOver(below);
    expect(field().value).toBe(SENT);
    await click('Try again');
    expect({ asks: shows('Go on with what I typed'), save: shows('Save progress'), words: field().value }).toEqual({ asks: true, save: false, words: NEWER });
  });

  it('opens the choice again on the page below when a page over it could not be read', async () => {
    await open();
    await type(field(), SENT);
    stored = { notes: NEWER, completedSteps: [0] };
    await away();
    expect(shows('Go on with what I typed')).toBe(true);
    adapter.load.mockImplementationOnce(unreadPage);
    const below = await openOver();
    expect(field().value).toBe(SENT);
    await closeOver(below);
    expect({ asks: shows('Go on with what I typed'), save: shows('Save progress'), words: field().value }).toEqual({ asks: true, save: false, words: NEWER });
    expect(text()).toContain('My witness is Rosa.');
  });

  const canSave = () => { const button = getExposed(view!.container, t('Save progress')); return !button.matches(':disabled') && button.getAttribute('aria-disabled') !== 'true'; };

  it('reads the page below again after a save in front of it', async () => {
    await open();
    const below = await openOver();
    await type(field(), SENT);
    await click('Save progress');
    expect(stored.notes).toBe(SENT);
    await closeOver(below);
    expect(field().value).toBe(SENT);
    await click('Save progress');
    expect(stored.notes).toBe(SENT);
  });

  it('starts no save on the page below while it cannot be read again, and still sends an alert', async () => {
    await open();
    const below = await openOver();
    await type(field(), SENT);
    await click('Save progress');
    adapter.load.mockImplementationOnce(unreadPage);
    await closeOver(below);
    expect(canSave()).toBe(false);
    expect(shows('Refresh')).toBe(true);
    await alertNow();
    expect(adapter.alertEmergencySteward).toHaveBeenCalledOnce();
    if (shows('Refresh')) await click('Refresh');
    expect(canSave()).toBe(true);
    expect(stored.notes).toBe(SENT);
  });

  it('reads the page below again when a save in front of it lands only after that one was closed', async () => {
    let land!: () => void;
    adapter.saveEmergencyChecklist.mockImplementationOnce((_actor, { notes, completedSteps }) => new Promise((done) => { land = () => { stored = { notes, completedSteps }; done({ id: 'own' }); }; }));
    await open();
    const below = await openOver();
    await type(field(), SENT);
    await click('Save progress');
    await closeOver(below);
    await act(async () => { land(); });
    await settle();
    expect(stored.notes).toBe(SENT);
    expect(field().value).toBe(SENT);
    await click('Save progress');
    expect(stored.notes).toBe(SENT);
  });

  it('reads the page below again when the page over it has found that a lost save arrived', async () => {
    await open();
    await type(field(), SENT);
    adapter.saveEmergencyChecklist.mockImplementationOnce(async (_actor, { notes, completedSteps }) => { stored = { notes, completedSteps }; return lost(); });
    await click('Save progress');
    const below = await openOver();
    expect(field().value).toBe(SENT);
    await closeOver(below);
    expect(field().value).toBe(SENT);
  });

  it.each([['an earlier alert that was resolved', 'resolved'], ['no earlier alert', 'draft']])('leaves the words of a refused alert on the page below when it reads again (%s)', async (_what, before) => {
    status = before;
    await open();
    await type(field(), SENT);
    // Five alerts went out in the last hour.
    adapter.alertEmergencySteward.mockRejectedValueOnce({ code: '22023', message: 'emergency steward alert rate limited' });
    await alertNow();
    expect(text()).toContain(t('Your alert was not sent.'));
    await closeOver(await openOver());
    expect(text()).toContain(t('Your alert was not sent.'));
    never('Urgent committee member alert sent.');
    never('Your alert did not arrive. No committee member has been told. Send it again.');
  });

  // Five alerts went out in the last hour, and an earlier one was dealt with.
  const refuseAlert = async () => {
    adapter.alertEmergencySteward.mockRejectedValueOnce({ code: '22023', message: 'emergency steward alert rate limited' });
    await alertNow();
    expect(text()).toContain(t('Your alert was not sent.'));
  };
  const checkIfOffered = async () => {
    if (shows('Check my alert')) await click('Check my alert');
    never('Urgent committee member alert sent.');
    expect(text()).toContain(t('Your alert was not sent.'));
    expect(shows('Check my alert')).toBe(false);
    // Refresh stands there for the reading that is still owed, and only reads.
    await click('Refresh');
    never('Urgent committee member alert sent.');
    expect(shows('Alert a committee member now')).toBe(true);
  };

  it('never says that a refused alert was sent, when the page below cannot be read again', async () => {
    status = 'resolved';
    await open();
    await type(field(), SENT);
    await refuseAlert();
    const below = await openOver();
    adapter.load.mockImplementationOnce(unreadPage);
    await closeOver(below);
    await checkIfOffered();
  });

  it('never says that a refused alert was sent, when a save before it could not be read back', async () => {
    status = 'resolved';
    await open();
    await type(field(), SENT);
    adapter.load.mockImplementationOnce(unreadPage);
    await click('Save progress');
    await refuseAlert();
    await checkIfOffered();
  });

  // A page never tells the member to press a button that is not there.
  it('offers the check its words name, when another reading had found the alert first', async () => {
    let saved!: () => void, answer!: () => void;
    adapter.saveEmergencyChecklist.mockImplementationOnce((_actor, { notes, completedSteps }) => new Promise((done) => { saved = () => { stored = { notes, completedSteps }; done({ id: 'own' }); }; }));
    adapter.alertEmergencySteward.mockImplementationOnce((_actor, { notes, completedSteps }) => new Promise((_done, fail) => { stored = { notes, completedSteps }; status = 'alerted'; answer = () => fail(new TypeError('Network request failed')); }));
    await open();
    await type(field(), SENT);
    await click('Save progress');
    await alertNow();
    await act(async () => { saved(); });
    await settle();
    await act(async () => { answer(); });
    await settle();
    if (text().includes(t('Your alert could not be confirmed. The committee may not have it. Check your connection, then press Check my alert.'))) {
      expect(shows('Check my alert')).toBe(true);
      await click('Check my alert');
    }
    expect(text()).toContain(t('Urgent committee member alert sent.'));
  });

  it('offers the check its words name, when a second alert was refused and the first had arrived', async () => {
    await open();
    await type(field(), SENT);
    adapter.alertEmergencySteward.mockImplementationOnce(async (_actor, { notes, completedSteps }) => { stored = { notes, completedSteps }; status = 'alerted'; return lost(); });
    await alertNow();
    adapter.alertEmergencySteward.mockRejectedValueOnce({ code: '22023', message: 'emergency steward alert rate limited' });
    await alertNow();
    const earlier = t('This alert was not sent. An earlier one may have arrived. Press Check my alert.');
    expect(text()).toContain(earlier);
    await closeOver(await openOver());
    if (text().includes(earlier)) {
      expect(shows('Check my alert')).toBe(true);
      await click('Check my alert');
      expect(text()).toContain(t('Urgent committee member alert sent.'));
    }
  });

  it('does not say that a change was saved when nothing was', async () => {
    await open();
    const below = await openOver();
    adapter.load.mockImplementationOnce(unreadPage);
    await closeOver(below);
    expect(shows('Refresh')).toBe(true);
    never('The change was saved. Reopen this screen to see it.');
    expect(text()).toContain(t('The latest worker support information didn’t load.'));
  });

  // #16739: the page was only held back, because another one had been open over it.
  it('says after a failed Refresh that nothing was loaded, not that a change was saved, when nothing was', async () => {
    const notLoaded = t('The latest worker support information didn’t load.');
    await open();
    const below = await openOver();
    adapter.load.mockImplementationOnce(unreadPage);
    await closeOver(below);
    for (const press of [1, 2]) {
      vi.mocked(queueAccessibilityAnnouncement).mockClear();
      adapter.load.mockImplementationOnce(unreadPage);
      await click('Refresh');
      never('The change was saved. Reopen this screen to see it.');
      expect(text().split(notLoaded), `press ${press}`).toHaveLength(2);
      expect(vi.mocked(queueAccessibilityAnnouncement).mock.calls.map(([words]) => words)).toEqual([notLoaded]);
    }
    await click('Refresh');
    expect(text()).not.toContain(notLoaded);
    expect(shows('Refresh')).toBe(false);
    expect(canSave()).toBe(true);
  });

  it('says a failed Refresh aloud also beside a refused alert, whose words stay', async () => {
    const notLoaded = t('The latest worker support information didn’t load.');
    const refused = t('Your alert was not sent. No committee member has been told. You don’t have access to send it here.');
    await open();
    await type(field(), SENT);
    adapter.alertEmergencySteward.mockImplementationOnce(async () => { throw Object.assign(new Error('denied'), { code: '42501' }); });
    await alertNow();
    expect(text()).toContain(refused);
    const below = await openOver();
    adapter.load.mockImplementationOnce(unreadPage);
    await closeOver(below);
    for (const press of [1, 2]) {
      vi.mocked(queueAccessibilityAnnouncement).mockClear();
      adapter.load.mockImplementationOnce(unreadPage);
      await click('Refresh');
      expect(text().split(refused), `press ${press}`).toHaveLength(2);
      expect(text().split(notLoaded), `press ${press}`).toHaveLength(2);
      expect(vi.mocked(queueAccessibilityAnnouncement).mock.calls.map(([words]) => words)).toEqual([notLoaded]);
    }
  });

  it('still says after a failed Refresh that a change was saved, when one was', async () => {
    await open();
    await type(field(), SENT);
    adapter.load.mockImplementation(unreadPage);
    await click('Save progress');
    expect(stored.notes).toBe(SENT);
    await click('Refresh');
    expect(text()).toContain(t('The change was saved. Reopen this screen to see it.'));
    expect(text()).not.toContain(t('The latest worker support information didn’t load.'));
  });

  // #16739: the save has its answer; only the reading of the page after it has none.
  const MAY_BE_OLD = 'This page may be out of date. Press Refresh.';
  const failsToLoad = { 'the reading breaks off': async () => { throw new TypeError('Network request failed'); }, 'the page has no answer': unreadPage };
  it.each(Object.entries(failsToLoad))('says that the notes are saved and the page may be old, when %s', async (_how, fails) => {
    await open();
    await type(field(), SENT);
    vi.mocked(queueAccessibilityAnnouncement).mockClear();
    adapter.load.mockImplementation(fails);
    await click('Save progress');
    expect(stored.notes).toBe(SENT);
    const told = `${t('Checklist progress saved.')} ${t(MAY_BE_OLD)}`;
    expect(text().split(told)).toHaveLength(2);
    never('That change was not confirmed. Try again.');
    // Said once on both phones: TalkBack drops a live region that appears together with its words.
    expect(vi.mocked(queueAccessibilityAnnouncement).mock.calls.map(([words]) => words)).toEqual([told]);
    // The words stay in the form, and Refresh loads the page again.
    expect(field().value).toBe(SENT);
    expect(shows('Refresh')).toBe(true);
    adapter.load.mockImplementation(async () => workspace());
    await click('Refresh');
    never(MAY_BE_OLD);
    expect({ refresh: shows('Refresh'), notes: field().value, save: canSave() }).toEqual({ refresh: false, notes: SENT, save: true });
  });

  it('says that nobody knows only when the save itself has no answer', async () => {
    await open();
    await type(field(), SENT);
    adapter.saveEmergencyChecklist.mockImplementationOnce(async () => lost());
    await click('Save progress');
    expect(text()).toContain(t('Check your connection. We couldn’t confirm this change.'));
    never('Checklist progress saved.');
    never(MAY_BE_OLD);
  });

  it.each(Object.entries(failsToLoad))('still says that the change was saved after another page was open over it, when %s', async (_how, fails) => {
    await open();
    await type(field(), SENT);
    adapter.load.mockImplementationOnce(fails);
    await click('Save progress');
    const below = await openOver();
    adapter.load.mockImplementation(fails);
    await closeOver(below);
    expect(text()).toContain(t('Checklist progress saved.'));
    never('The latest worker support information didn’t load.');
    await click('Refresh');
    expect(text()).toContain(t('The change was saved. Reopen this screen to see it.'));
    never('The latest worker support information didn’t load.');
  });

  // A reading that began before the other page saved is older than that save.
  it.each(['a save', 'Check my alert', 'an alert'])('does not take the older reading of %s for the new one', async (what) => {
    let answer!: () => void;
    const slowly = () => adapter.load.mockImplementationOnce(() => { const old = workspace(); return new Promise((done) => { answer = () => done(old); }); });
    await open();
    await type(field(), 'Room 4.');
    if (what === 'a save') { slowly(); await click('Save progress'); }
    if (what === 'an alert') { slowly(); await alertNow(); }
    if (what === 'Check my alert') { loseAlert(true); await alertNow(); slowly(); await click('Check my alert'); }
    const below = await openOver();
    await type(field(), SENT);
    await click('Save progress');
    expect(stored.notes).toBe(SENT);
    await closeOver(below);
    await act(async () => { answer(); });
    await settle();
    expect(field().value).toBe(SENT);
    if (shows('Save progress') && canSave()) await click('Save progress');
    expect(stored.notes).toBe(SENT);
  });

  it('reads once for each return to the page below, and never while it is covered', async () => {
    await open();
    const below = await openOver();
    const read = adapter.load.mock.calls.length;
    await settle();
    expect(adapter.load.mock.calls.length).toBe(read);
    await closeOver(below);
    await settle();
    expect(adapter.load.mock.calls.length).toBe(read + 1);
    expect(canSave()).toBe(true);
  });

  it('sends the typed words with an alert that is still reading when another page opens over it', async () => {
    stored = { notes: NEWER, completedSteps: [0] };
    adapter.load.mockImplementationOnce(unreadPage);
    await open();
    await type(field(), SENT);
    let read!: () => void;
    adapter.load.mockImplementationOnce(() => new Promise((done) => { read = () => done(workspace()); }));
    await confirm();
    await openOver();
    expect(shows('Go on with what I typed')).toBe(true);
    await act(async () => { read(); });
    await settle();
    expect(adapter.alertEmergencySteward).toHaveBeenCalledOnce();
    expect(adapter.alertEmergencySteward.mock.lastCall![1].notes).toContain('My witness is Rosa.');
  });

  it('knows the alert as its own when the first words were typed after the press', async () => {
    adapter.load.mockImplementationOnce(unreadPage);
    await open();
    let read!: () => void, answer!: () => void;
    adapter.load.mockImplementationOnce(() => new Promise((done) => { read = () => done(workspace()); }));
    adapter.alertEmergencySteward.mockImplementationOnce((_actor, { notes, completedSteps }) => new Promise((done) => { answer = () => { stored = { notes, completedSteps }; status = 'alerted'; done({ id: 'own', status, stewardsNotified: 1, newerKept: false }); }; }));
    await confirm();
    await type(field(), 'Room 4.');
    await act(async () => { read(); });
    await settle();
    await type(field(), `${field().value}\nMy witness is Rosa.`);
    await act(async () => { answer(); });
    await settle();
    expect(shows('Go on with what I typed')).toBe(false);
    expect(field().value).toContain('My witness is Rosa.');
  });

  it('shows which steps are saved while the worker chooses', async () => {
    await open();
    await type(field(), SENT);
    stored = { notes: NEWER, completedSteps: [0, 1] };
    await away();
    expect(boxes().map((box) => box.getAttribute('aria-checked'))).toEqual(['true', 'true', 'false', 'false']);
    await tick(2);
    expect(boxes()[2]!.getAttribute('aria-checked')).toBe('false');
  });

  // Save progress hangs, the member leaves, and something newer is saved meanwhile.
  const hangingSave = async () => {
    let land!: () => void;
    adapter.saveEmergencyChecklist.mockImplementationOnce((_actor, { notes, completedSteps }) => new Promise((done) => { land = () => { stored = { notes, completedSteps }; done({ id: 'own' }); }; }));
    await open();
    await type(field(), SENT);
    await click('Save progress');
    await view!.unmount();
    stored = { notes: NEWER, completedSteps: [0] };
    await open();
    expect({ asks: shows('Go on with what I typed'), words: field().value }).toEqual({ asks: true, words: NEWER });
    return async () => { await act(async () => { land(); }); await settle(); await away(); };
  };

  it('keeps both texts in sight when a hanging save lands over the newer notes', async () => {
    const land = await hangingSave();
    await land();
    expect(stored.notes).toBe(SENT);
    expect({ asks: shows('Go on with what I typed'), save: shows('Save progress'), words: field().value }).toEqual({ asks: true, save: false, words: NEWER });
    for (const line of lines(SENT)) expect(text()).toContain(line);
    await click('Go on with what I typed');
    expect(field().value).toBe(SENT);
    expect(shows('Go on with what I typed')).toBe(false);
  });

  it('does not ask again about a hanging save the worker had already given up', async () => {
    const land = await hangingSave();
    await click('Go on with what is saved');
    await land();
    expect({ asks: shows('Go on with what I typed'), save: shows('Save progress'), words: field().value }).toEqual({ asks: false, save: true, words: NEWER });
    await click('Save progress');
    expect(stored.notes).toBe(NEWER);
  });

  it('keeps words whose save got no answer when the worker leaves', async () => {
    await open();
    await type(field(), SENT);
    adapter.saveEmergencyChecklist.mockImplementationOnce(async () => lost());
    await click('Save progress');
    await away();
    expect(field().value).toBe(SENT);
    expect(stored).toEqual(FIRST);
  });
  const never = (key: Parameters<typeof t>[0]) => expect(text()).not.toContain(t(key));
});



// Any order of steps, held to two plain promises that know nothing of the rule:
// what the page last read is saved over only after it stood on the screen (the
// member's own words: while they stand there, or once they were let go), and
// typed words are never gone from the screen and the server unless the member let them go.
describe.each<['ios' | 'android']>([['ios'], ['android']])('any order of steps (%s)', (platform) => {
  const t = nativeUiText('en');
  it('saves over nothing unseen and loses no typed words', async () => {
    const wrong: string[] = [];
    let saves = 0, choices = 0;
    const env = process.env as Record<string, string | undefined>;
    const first = Number(env.SEED_FROM ?? 1), count = Number(env.SEEDS ?? 90);
    for (let seed = first; seed < first + count; seed += 1) {
      let state = (seed * 7_919) % 2_147_483_647;
      const pick = (of: number) => { state = (state * 48_271) % 2_147_483_647; return state % of; };
      clearHeldDrafts(); app.confirmed = true; status = 'draft'; stored = { notes: 'W0', completedSteps: [] };
      const did: string[] = [];
      let read = '', number = 0, down = false;
      let typed: string[] = [];
      const seen = new Set<string>(), given = new Set<string>();
      const hanging: (() => void)[] = [];
      let late = false;
      // A screen left open below the one in front.
      let below: Rendered | null = null;
      // What the page in front has read itself, and the one below.
      let pageRead = '', pageBelow = '';
      const server = async (notes: string, completedSteps: number[], how: number) => {
        if (how !== 2) stored = { notes, completedSteps };
        if (how) throw new TypeError('Network request failed');
      };
      // No answer left over from the sequence before.
      adapter.saveEmergencyChecklist.mockReset(); adapter.alertEmergencySteward.mockReset();
      adapter.load.mockReset().mockImplementation(async () => { if (down) return { ...workspace(), state: 'error' }; read = pageRead = stored.notes; confirmed(read); return workspace(); });
      const shows = (name: Parameters<typeof t>[0]) => exposedNames(view!.container).includes(t(name));
      const click = async (name: Parameters<typeof t>[0]) => { await press(getExposed(view!.container, t(name))); await settle(); };
      const open = async () => { setPlatform(platform); view = await render(screenAt(true)); await settle(); };
      const screen = () => `${field()?.value ?? ''}\n${text()}`;
      const has = (all: string, line: string) => new RegExp(`${line}(?!\\d)`).test(all);
      // Lines the server confirmed, or a reading showed as stored, are not typed words any more.
      const confirmed = (notes: string) => { typed = typed.filter((line) => !has(notes, line)); };
      const look = (step: string) => {
        did.push(step);
        if (!app.confirmed) return;
        for (const line of screen().match(/W\d+/g) ?? []) seen.add(line);
        for (const line of typed) if (!has(screen(), line) && !has(stored.notes, line)) { wrong.push(`${seed}: ${line} gone after ${did.join(' ')}`); typed = typed.filter((item) => item !== line); }
      };
      down = pick(3) === 0;
      await open(); look(`open${down ? '(down)' : ''}`);
      if (pick(3) === 0) down = false;
      for (let step = 0; step < 12; step += 1) {
        const how = pick(3), chooses = pick(3) === 0;
        const action = chooses && shows('Go on with what I typed') ? 10
          // Over a page that could not be read, another one often opens.
          : shows('Try again') && pick(3) === 0 ? 11
          // While a save hangs, or has just landed, the member often leaves and somebody else often saves.
          : late && pick(3) ? [2, 5, 8, 8][pick(4)]! : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 11][pick(12)]!;
        const writable = app.confirmed && field() && !field().disabled;
        if (action <= 1 && writable) {
          const now = field().value.split('\n').map((line) => line.trim()).filter(Boolean);
          const kept = now.filter(() => pick(4) > 0);
          const line = pick(3) ? [`P${number += 1}`] : [];
          for (const gone of now.filter((item) => !kept.includes(item))) { typed = typed.filter((item) => item !== gone); given.add(gone); }
          // Often a space or a new line follows, where the member writes on: it stays.
          const words = [...kept, ...line].join('\n') + ['', ' ', '\n'][pick(3)]!;
          await type(field(), words);
          await settle();
          if (field()?.value !== words) wrong.push(`${seed}: typed ${JSON.stringify(words)}, shown ${JSON.stringify(field()?.value)} after ${did.join(' ')}`);
          typed.push(...line);
          look(`type(${[...kept, ...line].join(',')})`);
        } else if (action <= 3) {
          const now = stored.notes.split('\n').filter(Boolean);
          stored = { notes: [...(pick(2) ? now : now.filter(() => pick(2))), `W${number += 1}`].join('\n'), completedSteps: [] };
          did.push(`website(${stored.notes.replaceAll('\n', ',')})`);
        } else if (action === 4 && !text().includes(t('Committee alerted'))) {
          const hangsToo = pick(4) === 0;
          adapter.alertEmergencySteward.mockImplementationOnce(async (_actor, { notes, completedSteps, over, sent }) => {
            const own = [over, ...sent, { notes, completedSteps }].some((work) => work && same(work, stored));
            if (hangsToo) await new Promise<void>((land) => { hanging.push(land); });
            if (how !== 2) status = 'alerted';
            if (own) await server(notes, completedSteps, how); else if (how) await server(stored.notes, stored.completedSteps, how);
            if (own) confirmed(notes);
            return { id: 'own', status, stewardsNotified: 1, newerKept: !own };
          });
          const asked = vi.spyOn(Alert, 'alert').mockClear();
          await press(getExposed(view!.container, t('Alert a committee member now')));
          await act(async () => { asked.mock.lastCall?.[2]?.[1]?.onPress?.(); });
          await settle(); look(`alert${how}${hangsToo ? '(hangs)' : ''}`);
        } else if (action === 5 && shows('Save progress') && !shows('Refresh')) {
          const before = read, saving = field().value;
          for (const line of pageRead.match(/W\d+/g) ?? []) if (!has(saving, line) && !seen.has(line)) wrong.push(`${seed}: Save over unseen ${line} after ${did.join(' ')}`);
          for (const line of before.match(/P\d+/g) ?? []) if (!has(screen(), line) && !given.has(line)) wrong.push(`${seed}: Save over own ${line} after ${did.join(' ')}`);
          const hangs = pick(3) === 0;
          adapter.saveEmergencyChecklist.mockImplementationOnce(async (_actor, { notes, completedSteps }) => {
            if (hangs) { late = true; await new Promise<void>((land) => { hanging.push(land); }); }
            await server(notes, completedSteps, how); confirmed(notes);
            return { id: 'own' };
          });
          saves += 1;
          await click('Save progress'); look(`save${how}${hangs ? '(hangs)' : ''}`);
        } else if (action === 6 && shows('Check my alert')) { await click('Check my alert'); look('check'); }
        else if (action === 7 && shows('Refresh')) { await click('Refresh'); look('refresh'); }
        else if (action === 8) { down = pick(4) === 0; await view!.unmount(); await open(); look(`away${down ? '(down)' : ''}`); if (pick(2)) down = false; }
        else if (action === 6 && shows('Try again')) { down = false; await click('Try again'); look('again'); }
        else if (action === 9) { app.confirmed = !app.confirmed; await below?.rerender(screenAt(false)); await view!.rerender(screenAt(true)); await settle(); look(app.confirmed ? 'checked' : 'checking'); }
        else if (action === 11 && !below) {
          down = pick(3) === 0;
          below = view!; pageBelow = pageRead;
          await below.rerender(screenAt(false)); await settle();
          await open(); look(`over${down ? '(down)' : ''}`);
          if (pick(2)) down = false;
        } else if (action === 11 && below) {
          await view!.unmount();
          // For what others saved a page is held to its own reading; for the member's
          // own words to all that this phone has read.
          view = below; below = null; pageRead = pageBelow;
          await view.rerender(screenAt(true)); await settle(); look('back');
        } else if (action === 10) {
          choices += 1;
          if (pick(2)) { await click('Go on with what I typed'); look('typed!'); } else { for (const line of typed) given.add(line); for (const line of screen().match(/P\d+/g) ?? []) if (!has(field().value, line)) given.add(line); typed = []; await click('Go on with what is saved'); look('saved!'); }
        }
        if (hanging.length && pick(3) === 0) { await act(async () => { hanging.shift()!(); }); await settle(); look('lands'); }
        if (status === 'alerted' && pick(4) === 0) { status = 'resolved'; did.push('resolved'); }
      }
      await view!.unmount(); view = null;
      await below?.unmount();
    }
    expect(wrong).toEqual([]);
    expect(saves).toBeGreaterThan(count / 20);
    expect(choices).toBeGreaterThan(count / 20);
  }, 60_000);
});
