// @vitest-environment jsdom
import { act, createElement as h } from 'react';
import { Alert } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exposedNames, getExposed, press, render, setPlatform, type, type Rendered } from '../testing/reactNativeStandIn';
import { nativeUiText } from '../lib/nativeUiCopy';
import { clearHeldDrafts } from '../testing/retainedDraftHarness';
import { stubSessionWriter } from '../testing/stubSessionWriter';

// Record 16060: an alert to a Steward goes out at once and never replaces notes that
// were saved later on the website: the phone says so, shows the saved ones and
// keeps what was typed until the member chooses.
const app = vi.hoisted(() => ({ language: 'en' as 'en' | 'es', confirmed: true, mode: 'authenticated' }));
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
vi.mock('expo-router', () => ({ useIsFocused: () => true, useRouter: () => ({ push: vi.fn() }), router: { push: vi.fn() } }));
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

const FIRST: Work = { notes: 'Stored first', completedSteps: [0] };
const TYPED = 'Typed on the phone';
const WEBSITE: Work = { notes: 'Saved on the website', completedSteps: [1] };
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

describe.each<['ios' | 'android', 'en' | 'es']>([['ios', 'en'], ['ios', 'es'], ['android', 'en'], ['android', 'es']])('an alert over notes saved later (%s, %s)', (platform, language) => {
  const t = nativeUiText(language);
  const open = async () => {
    setPlatform(platform);
    app.language = language;
    view = await render(h(MemberSupportScreen, {}));
    await settle();
  };
  const alertNow = async () => {
    const asked = vi.spyOn(Alert, 'alert');
    await press(getExposed(view!.container, t('Alert a committee member now')));
    await act(async () => { asked.mock.lastCall?.[2]?.[1]?.onPress?.(); });
    await settle();
  };
  const tell = (key: Parameters<typeof t>[0]) => expect(text()).toContain(t(key));
  const never = (key: Parameters<typeof t>[0]) => expect(text()).not.toContain(t(key));

  it('says what it was written over, shows the saved notes and keeps the typed ones', async () => {
    await open();
    await type(field(), TYPED);
    stored = WEBSITE;
    await alertNow();
    expect(adapter.alertEmergencySteward).toHaveBeenCalledExactlyOnceWith(expect.anything(),
      { scenario: 'disciplinary_meeting', notes: TYPED, completedSteps: [0], over: FIRST, sent: [] });
    expect(stored).toEqual(WEBSITE);
    tell('Urgent committee member alert sent. Something newer was already saved, for example on another device, so the notes and steps from this screen were not saved with it.');
    tell('Committee alerted');
    tell('What you typed here');
    expect(text()).toContain(TYPED);
    expect(field().value).toBe(WEBSITE.notes);

    await press(getExposed(view!.container, t('Go on with what I typed')));
    never('What you typed here');
    expect(field().value).toBe(TYPED);
    expect(stored).toEqual(WEBSITE);
    await press(getExposed(view!.container, t('Save progress')));
    await settle();
    expect(stored).toEqual({ notes: TYPED, completedSteps: [0] });
  });

  it('goes on with the saved notes when the worker chooses them', async () => {
    await open();
    await type(field(), TYPED);
    stored = WEBSITE;
    await alertNow();
    await press(getExposed(view!.container, t('Go on with what is saved')));
    never('What you typed here');
    expect(text()).not.toContain(TYPED);
    expect([field().value, stored]).toEqual([WEBSITE.notes, WEBSITE]);
  });

  it('shows the saved notes and asks nothing when nothing was typed', async () => {
    await open();
    stored = WEBSITE;
    await alertNow();
    tell('Urgent committee member alert sent. Something newer was already saved, for example on another device, so the notes and steps from this screen were not saved with it.');
    never('What you typed here');
    expect([field().value, stored]).toEqual([WEBSITE.notes, WEBSITE]);
  });

  it('saves what was typed when nothing newer is stored', async () => {
    await open();
    await type(field(), TYPED);
    await alertNow();
    tell('Urgent committee member alert sent.');
    never('What you typed here');
    expect(text()).not.toContain(t('Urgent committee member alert sent. Something newer was already saved, for example on another device, so the notes and steps from this screen were not saved with it.'));
    expect([field().value, stored]).toEqual([TYPED, { notes: TYPED, completedSteps: [0] }]);
  });

  it('keeps the typed notes when the page cannot be read after the alert', async () => {
    await open();
    await type(field(), TYPED);
    stored = WEBSITE;
    adapter.load.mockImplementationOnce(async () => ({ ...workspace(), state: 'error' }));
    await alertNow();
    tell('What you typed here');
    expect(text()).toContain(TYPED);
    await press(getExposed(view!.container, t('Check my alert')));
    await settle();
    tell('Urgent committee member alert sent. Something newer was already saved, for example on another device, so the notes and steps from this screen were not saved with it.');
    tell('What you typed here');
    expect(text()).toContain(TYPED);
    expect(field().value).toBe(WEBSITE.notes);
  });

  it('names its own alert whose answer was lost, so that it is never taken for a newer text', async () => {
    await open();
    await type(field(), TYPED);
    adapter.alertEmergencySteward.mockImplementationOnce(async (_actor, { notes, completedSteps }) => {
      stored = { notes, completedSteps };
      throw new TypeError('Network request failed');
    });
    await alertNow();
    await type(field(), `${TYPED}, and more`);
    await alertNow();
    expect(adapter.alertEmergencySteward.mock.lastCall?.[1]).toMatchObject({ over: FIRST, sent: [{ notes: TYPED, completedSteps: [0] }] });
    expect(stored.notes).toBe(`${TYPED}, and more`);
    never('What you typed here');
  });

  it('does not claim notes were saved when no committee member was notified and newer notes were kept', async () => {
    notified = 0;
    await open();
    await type(field(), TYPED);
    stored = WEBSITE;
    await alertNow();
    tell('No committee member could be notified. Something newer was already saved, for example on another device, so the notes and steps from this screen were not saved with it.');
    never('No committee member could be notified. Your checklist and notes are saved, but nobody was told about this alert.');
    tell('What you typed here');
    expect(text()).toContain(TYPED);
    expect(field().value).toBe(WEBSITE.notes);
  });

  it('keeps the original written-over base after Check my alert finds an unarrived alert', async () => {
    await open();
    await type(field(), TYPED);
    adapter.alertEmergencySteward.mockRejectedValueOnce(new TypeError('Network request failed'));
    await alertNow();
    await press(getExposed(view!.container, t('Check my alert')));
    await settle();
    expect(field().value).toBe(TYPED);
    stored = WEBSITE;
    await alertNow();
    expect(adapter.alertEmergencySteward.mock.lastCall?.[1]).toMatchObject({ over: FIRST, notes: TYPED });
    expect(stored).toEqual(WEBSITE);
    tell('Urgent committee member alert sent. Something newer was already saved, for example on another device, so the notes and steps from this screen were not saved with it.');
    tell('What you typed here');
    expect(text()).toContain(TYPED);
    expect(field().value).toBe(WEBSITE.notes);
  });

  it('keeps words typed while an alert is in flight when newer notes stay saved', async () => {
    await open();
    stored = WEBSITE;
    let finish!: (value: unknown) => void;
    adapter.alertEmergencySteward.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const asked = vi.spyOn(Alert, 'alert');
    await press(getExposed(view!.container, t('Alert a committee member now')));
    await act(async () => { asked.mock.lastCall?.[2]?.[1]?.onPress?.(); });
    await type(field(), 'They took my badge at 3:40');
    status = 'alerted';
    await act(async () => { finish({ id: 'own', status, stewardsNotified: 1, newerKept: true }); });
    await settle();
    tell('What you typed here');
    expect(text()).toContain('They took my badge at 3:40');
    expect(field().value).toBe(WEBSITE.notes);
  });

  it('keeps words typed beside Check my alert after a failed re-read on newerKept', async () => {
    await open();
    await type(field(), TYPED);
    stored = WEBSITE;
    adapter.load.mockImplementationOnce(async () => ({ ...workspace(), state: 'error' }));
    await alertNow();
    await type(field(), `${TYPED}, and more`);
    await press(getExposed(view!.container, t('Check my alert')));
    await settle();
    tell('What you typed here');
    expect(text()).toContain(`${TYPED}, and more`);
    expect(field().value).toBe(WEBSITE.notes);
  });

  it('recognizes newer saved notes on Check my alert when the alert arrived with a dropped reply', async () => {
    notified = 0;
    await open();
    await type(field(), TYPED);
    stored = WEBSITE;
    adapter.alertEmergencySteward.mockImplementationOnce(async () => {
      status = 'alerted';
      throw new TypeError('Network request failed');
    });
    await alertNow();
    await press(getExposed(view!.container, t('Check my alert')));
    await settle();
    // Without its answer nobody knows what was saved with it, so the page says only what is known.
    tell('No committee member could be notified.');
    never('No committee member could be notified. Something newer was already saved, for example on another device, so the notes and steps from this screen were not saved with it.');
    never('No committee member could be notified. Your checklist and notes are saved, but nobody was told about this alert.');
    tell('What you typed here');
    expect(text()).toContain(TYPED);
    expect(field().value).toBe(WEBSITE.notes);
  });

  it('names an unanswered Save progress so the next alert never treats it as newer from elsewhere', async () => {
    await open();
    await type(field(), TYPED);
    adapter.saveEmergencyChecklist.mockImplementationOnce(async (_actor, { notes, completedSteps }) => {
      stored = { notes, completedSteps };
      throw new TypeError('Network request failed');
    });
    await press(getExposed(view!.container, t('Save progress')));
    await settle();
    await type(field(), `${TYPED}, and more`);
    await alertNow();
    expect(adapter.alertEmergencySteward.mock.lastCall?.[1]).toMatchObject({ over: FIRST, sent: [{ notes: TYPED, completedSteps: [0] }] });
    expect(stored.notes).toBe(`${TYPED}, and more`);
    never('What you typed here');
  });

  it('keeps the original written-over base across leaving the screen and returning with a retained draft', async () => {
    await open();
    await type(field(), TYPED);
    await view!.unmount();
    view = null;
    await open();
    expect(field().value).toBe(TYPED);
    // Typing after return rebases the retained draft's basis, then leaving and returning again.
    await type(field(), `${TYPED}, added after return`);
    await view!.unmount();
    view = null;
    await open();
    expect(field().value).toBe(`${TYPED}, added after return`);
    stored = WEBSITE;
    await alertNow();
    expect(adapter.alertEmergencySteward.mock.lastCall?.[1]).toMatchObject({ over: FIRST, notes: `${TYPED}, added after return` });
    expect(stored).toEqual(WEBSITE);
    tell('Urgent committee member alert sent. Something newer was already saved, for example on another device, so the notes and steps from this screen were not saved with it.');
    tell('What you typed here');
    expect(text()).toContain(`${TYPED}, added after return`);
    expect(field().value).toBe(WEBSITE.notes);
  });

  it('keeps the written-over base when session reads momentarily unconfirm between Check my alert and resend', async () => {
    await open();
    await type(field(), TYPED);
    adapter.alertEmergencySteward.mockRejectedValueOnce(new TypeError('Network request failed'));
    await alertNow();
    await press(getExposed(view!.container, t('Check my alert')));
    await settle();
    app.confirmed = false;
    await view!.rerender(h(MemberSupportScreen, {}));
    await settle();
    app.confirmed = true;
    await view!.rerender(h(MemberSupportScreen, {}));
    await settle();
    stored = WEBSITE;
    await alertNow();
    expect(adapter.alertEmergencySteward.mock.lastCall?.[1]).toMatchObject({ over: FIRST, notes: TYPED });
    expect(stored).toEqual(WEBSITE);
    tell('What you typed here');
    expect(text()).toContain(TYPED);
  });

  it('keeps words typed in flight even if the worker switches to another situation before newerKept arrives', async () => {
    await open();
    stored = WEBSITE;
    let finish!: (value: unknown) => void;
    adapter.alertEmergencySteward.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const asked = vi.spyOn(Alert, 'alert');
    await press(getExposed(view!.container, t('Alert a committee member now')));
    await act(async () => { asked.mock.lastCall?.[2]?.[1]?.onPress?.(); });
    await type(field(), 'Typed before switching');
    await press(view!.container.querySelectorAll('[role="radio"]')[2]!);
    await settle();
    status = 'alerted';
    await act(async () => { finish({ id: 'own', status, stewardsNotified: 1, newerKept: true }); });
    await settle();
    await press(view!.container.querySelectorAll('[role="radio"]')[0]!);
    await settle();
    tell('What you typed here');
    expect(text()).toContain('Typed before switching');
    expect(field().value).toBe(WEBSITE.notes);
  });

  it('keeps both earlier and different later typed notes across a failed re-read and Check my alert', async () => {
    await open();
    await type(field(), 'First phone note');
    stored = WEBSITE;
    adapter.load.mockImplementationOnce(async () => ({ ...workspace(), state: 'error' }));
    await alertNow();
    await type(field(), 'Completely different second note');
    await press(getExposed(view!.container, t('Check my alert')));
    await settle();
    tell('What you typed here');
    expect(text()).toContain('First phone note');
    expect(text()).toContain('Completely different second note');
    expect(field().value).toBe(WEBSITE.notes);
  });

  // #16060: words that are only part of other words are words of their own, for example a correction.
  const line = (words: string) => [...view!.container.querySelectorAll('*')].filter((node) => !node.children.length && node.textContent === words);
  it.each([
    ['Loading dock closed until noon', 'Loading dock closed'],
    ['Called John', 'Called John Smith at 5'],
    // Every line of the second stands somewhere in the first, but not together and in this order.
    ['North gate\nClosed until noon\nSouth gate\nClosed', 'North gate\nClosed\nSouth gate\nClosed'],
    ['Gate open\nDock closed', 'Dock closed\nGate open'],
    ['North gate\nBadge taken\nClosed', 'North gate\nClosed'],
  ])('keeps "%s" and the later "%s" for the choice', async (first, second) => {
    await open();
    await type(field(), first);
    stored = WEBSITE;
    adapter.load.mockImplementationOnce(async () => ({ ...workspace(), state: 'error' }));
    await alertNow();
    await type(field(), second);
    await press(getExposed(view!.container, t('Check my alert')));
    await settle();
    tell('What you typed here');
    expect(line(`${first}\n\n${second}`)).toHaveLength(1);
    await press(getExposed(view!.container, t('Go on with what I typed')));
    expect(field().value).toBe(`${first}\n\n${second}`);
  });

  it.each(['Called John', 'Loading dock closed\nCalled John', ' Loading dock closed \n  Called John\n'])('keeps the same lines once for the choice (%j)', async (again) => {
    await open();
    await type(field(), 'Loading dock closed\nCalled John');
    stored = WEBSITE;
    adapter.load.mockImplementationOnce(async () => ({ ...workspace(), state: 'error' }));
    await alertNow();
    await type(field(), again);
    await press(getExposed(view!.container, t('Check my alert')));
    await settle();
    expect(line('Loading dock closed\nCalled John')).toHaveLength(1);
  });

  it.each([
    ['Loading dock closed until noon', 'Loading dock closed'],
    ['North gate\nClosed until noon\nSouth gate\nClosed', 'North gate\nClosed\nSouth gate\nClosed'],
  ])('leaves words typed beside the choice readable when the kept ones "%s" only seem to hold "%s"', async (keptWords, beside) => {
    await open();
    await type(field(), keptWords);
    stored = WEBSITE;
    await alertNow();
    await type(field(), beside);
    await press(getExposed(view!.container, t('Go on with what I typed')));
    expect(field().value).toBe(keptWords);
    tell('What you typed here');
    expect(line(beside)).toHaveLength(1);
  });

  it('keeps What you typed here across leaving the screen and returning until the worker chooses', async () => {
    await open();
    await type(field(), TYPED);
    stored = WEBSITE;
    await alertNow();
    tell('What you typed here');
    await view!.unmount();
    view = null;
    await open();
    tell('What you typed here');
    expect(text()).toContain(TYPED);
    expect(field().value).toBe(WEBSITE.notes);
    await press(getExposed(view!.container, t('Go on with what is saved')));
    await view!.unmount();
    view = null;
    await open();
    never('What you typed here');
  });

  it('updates written-over base when Check my alert confirms own unreached alert was stored', async () => {
    notified = 0;
    await open();
    await type(field(), TYPED);
    adapter.alertEmergencySteward.mockImplementationOnce(async (_actor, { notes, completedSteps }) => {
      stored = { notes, completedSteps };
      status = 'alerted';
      throw new TypeError('Network request failed');
    });
    await alertNow();
    await press(getExposed(view!.container, t('Check my alert')));
    await settle();
    await type(field(), `${TYPED}, second alert`);
    notified = 1;
    await alertNow();
    expect(adapter.alertEmergencySteward.mock.lastCall?.[1]).toMatchObject({ over: { notes: TYPED, completedSteps: [0] }, notes: `${TYPED}, second alert` });
    expect(stored.notes).toBe(`${TYPED}, second alert`);
    never('What you typed here');
  });

  it('waits until reads are confirmed before adopting preferSaved or retiring overKey', async () => {
    await open();
    await type(field(), TYPED);
    app.confirmed = false;
    await view!.rerender(h(MemberSupportScreen, {}));
    await settle();
    stored = WEBSITE;
    await alertNow();
    app.confirmed = true;
    await view!.rerender(h(MemberSupportScreen, {}));
    await settle();
    tell('What you typed here');
    expect(text()).toContain(TYPED);
    expect(field().value).toBe(WEBSITE.notes);
  });

  it('preserves typed text on What you typed here when leaving during a lost alert whose server kept newer notes', async () => {
    await open();
    await type(field(), TYPED);
    stored = WEBSITE;
    adapter.alertEmergencySteward.mockImplementationOnce(async () => {
      status = 'alerted';
      throw new TypeError('Network request failed');
    });
    await alertNow();
    await view!.unmount();
    view = null;
    await open();
    tell('What you typed here');
    expect(text()).toContain(TYPED);
    expect(field().value).toBe(WEBSITE.notes);
  });

  it('writes the saved text to overKey when typing continues during an in-flight Save progress', async () => {
    await open();
    await type(field(), TYPED);
    let finishSave!: (value: unknown) => void;
    adapter.saveEmergencyChecklist.mockImplementationOnce((_actor, { notes, completedSteps }) => new Promise((resolve) => {
      finishSave = (value) => { stored = { notes, completedSteps }; resolve(value); };
    }));
    await press(getExposed(view!.container, t('Save progress')));
    await type(field(), `${TYPED}, while saving`);
    await act(async () => { finishSave({ id: 'own' }); });
    await settle();
    await view!.unmount();
    view = null;
    await open();
    expect(field().value).toBe(`${TYPED}, while saving`);
    await alertNow();
    expect(adapter.alertEmergencySteward.mock.lastCall?.[1]).toMatchObject({ over: { notes: TYPED, completedSteps: [0] }, notes: `${TYPED}, while saving` });
    expect(stored.notes).toBe(`${TYPED}, while saving`);
    never('What you typed here');
  });

  it('never puts more than 4,000 characters into the form when merging two large kept notes', async () => {
    const bigOne = 'A'.repeat(2500);
    const bigTwo = 'B'.repeat(2500);
    await open();
    await type(field(), bigOne);
    stored = WEBSITE;
    adapter.load.mockImplementationOnce(async () => ({ ...workspace(), state: 'error' }));
    await alertNow();
    await type(field(), bigTwo);
    await press(getExposed(view!.container, t('Check my alert')));
    await settle();
    tell('What you typed here');
    expect(text()).toContain(bigOne);
    expect(text()).toContain(bigTwo);
    await press(getExposed(view!.container, t('Go on with what I typed')));
    expect(field().value.length).toBeLessThanOrEqual(4000);
    expect(field().value).toBe(bigTwo);
    // The one that did not fit stays readable until the member closes it.
    never('Go on with what I typed');
    expect(text()).toContain(bigOne);
    await press(getExposed(view!.container, t('Close')));
    expect(text()).not.toContain(bigOne);
    expect(field().value).toBe(bigTwo);
  });

  const leaveAndReturn = async () => {
    await view!.unmount();
    view = null;
    await open();
  };
  const lost = () => { throw new TypeError('Network request failed'); };

  it('keeps words typed after an alert without an answer, also when the page is left (#16718)', async () => {
    await open();
    await type(field(), 'Room 4.');
    adapter.alertEmergencySteward.mockImplementationOnce(async () => lost());
    await alertNow();
    await type(field(), 'Room 4. They took my badge.');
    await leaveAndReturn();
    never('What you typed here');
    expect(field().value).toBe('Room 4. They took my badge.');
  });

  it('puts the words of an alert that never arrived back into the form (#16718)', async () => {
    for (const check of [false, true]) {
      clearHeldDrafts();
      await open();
      await type(field(), TYPED);
      adapter.alertEmergencySteward.mockImplementationOnce(async () => lost());
      await alertNow();
      if (check) { await press(getExposed(view!.container, t('Check my alert'))); await settle(); }
      await leaveAndReturn();
      never('What you typed here');
      expect(field().value).toBe(TYPED);
      expect(stored).toEqual(FIRST);
      await view!.unmount();
    }
    await open();
    await alertNow();
    expect(adapter.alertEmergencySteward.mock.lastCall?.[1]).toMatchObject({ notes: TYPED, over: FIRST });
    expect(stored.notes).toBe(TYPED);
  });

  it.each(['answered after leaving', 'answer lost'])('never calls this phone\'s own later save something newer (%s, #16718)', async (how) => {
    await open();
    await type(field(), TYPED);
    let finish!: () => void;
    adapter.alertEmergencySteward.mockImplementationOnce((_actor, { notes, completedSteps }) => new Promise((done, fail) => {
      finish = () => {
        stored = { notes, completedSteps }; status = 'alerted';
        if (how === 'answer lost') fail(new TypeError('Network request failed'));
        else done({ id: 'own', status, stewardsNotified: 1, newerKept: false });
      };
    }));
    const asked = vi.spyOn(Alert, 'alert');
    await press(getExposed(view!.container, t('Alert a committee member now')));
    await act(async () => { asked.mock.lastCall?.[2]?.[1]?.onPress?.(); });
    await view!.unmount();
    await act(async () => { finish(); });
    await settle();
    await open();
    never('What you typed here');
    expect(field().value).toBe(TYPED);
    await type(field(), 'Later words');
    await press(getExposed(view!.container, t('Save progress')));
    await settle();
    expect(stored.notes).toBe('Later words');
    never('What you typed here');
    await leaveAndReturn();
    never('What you typed here');
    expect(field().value).toBe('Later words');
  });

  it('takes no words into the form below while the worker has not chosen (#16718)', async () => {
    await open();
    await type(field(), TYPED);
    stored = WEBSITE;
    await alertNow();
    tell('What you typed here');
    expect(field().disabled).toBe(true);
    expect(exposedNames(view!.container)).not.toContain(t('Save progress'));
    await press(getExposed(view!.container, t('Go on with what is saved')));
    expect(field().disabled).toBe(false);
    expect(exposedNames(view!.container)).toContain(t('Save progress'));
  });

  it('keeps words typed beside a page that could not be read when the worker chooses the other text (#16718)', async () => {
    await open();
    await type(field(), TYPED);
    stored = WEBSITE;
    adapter.load.mockImplementationOnce(async () => ({ ...workspace(), state: 'error' }));
    await alertNow();
    await type(field(), 'Completely different words');
    await press(getExposed(view!.container, t('Go on with what I typed')));
    expect(field().value).toBe(TYPED);
    tell('What you typed here');
    expect(text()).toContain('Completely different words');
    await press(getExposed(view!.container, t('Close')));
    never('What you typed here');
  });

  // The coming database keeps the words typed on an older page and, below them, the newer notes.
  const BOTH: Work = { notes: `${TYPED}\n\nAlso saved:\n${WEBSITE.notes}`, completedSteps: [0, 1] };
  const bothThenLost = async () => { stored = BOTH; status = 'alerted'; return lost(); };

  it('leaves both stored texts in the form when the page is left before the lost answer is checked (#16718)', async () => {
    await open();
    await type(field(), TYPED);
    adapter.alertEmergencySteward.mockImplementationOnce(bothThenLost);
    await alertNow();
    await leaveAndReturn();
    never('What you typed here');
    expect(field().value).toBe(BOTH.notes);
  });

  it('offers both when words were typed after such an alert, so that saving erases neither without a choice (#16718)', async () => {
    await open();
    await type(field(), TYPED);
    adapter.alertEmergencySteward.mockImplementationOnce(bothThenLost);
    await alertNow();
    await type(field(), `${TYPED}, and more`);
    await press(getExposed(view!.container, t('Check my alert')));
    await settle();
    tell('Urgent committee member alert sent.');
    expect(text()).not.toContain(t('Urgent committee member alert sent. Something newer was already saved, for example on another device, so the notes and steps from this screen were not saved with it.'));
    tell('What you typed here');
    expect(text()).toContain(`${TYPED}, and more`);
    expect(field().value).toBe(BOTH.notes);
    expect(exposedNames(view!.container)).not.toContain(t('Save progress'));
    expect(stored).toEqual(BOTH);
    await press(getExposed(view!.container, t('Go on with what I typed')));
    expect(field().value).toBe(`${TYPED}, and more`);
    await press(getExposed(view!.container, t('Save progress')));
    await settle();
    expect(stored.notes).toBe(`${TYPED}, and more`);
  });

  it('keeps the words of an alert without an answer while the session is checked (#16718)', async () => {
    await open();
    await type(field(), TYPED);
    adapter.alertEmergencySteward.mockImplementationOnce(async () => lost());
    await alertNow();
    app.mode = 'booting';
    await view!.rerender(h(MemberSupportScreen, {}));
    await settle();
    app.mode = 'authenticated';
    await view!.rerender(h(MemberSupportScreen, {}));
    await settle();
    never('What you typed here');
    expect(field().value).toBe(TYPED);
    expect(stored).toEqual(FIRST);
  });

  it('never mixes words the worker did not go on with into a later alert (#16718)', async () => {
    await open();
    await type(field(), TYPED);
    stored = WEBSITE;
    adapter.load.mockImplementationOnce(async () => ({ ...workspace(), state: 'error' }));
    await alertNow();
    await type(field(), 'Completely different words');
    await press(getExposed(view!.container, t('Go on with what I typed')));
    await type(field(), 'New words');
    status = 'draft';
    stored = WEBSITE;
    await press(getExposed(view!.container, t('Check my alert')));
    await settle();
    // Only now the newer notes are read, so the member is asked with both in sight.
    await press(getExposed(view!.container, t('Go on with what I typed')));
    await press(getExposed(view!.container, t('Save progress')));
    await settle();
    await type(field(), 'New words, sent in vain');
    adapter.alertEmergencySteward.mockImplementationOnce(async () => lost());
    await alertNow();
    await leaveAndReturn();
    expect(field().value).toBe('New words, sent in vain');
    never('Go on with what I typed');
    expect(text()).toContain('Completely different words');
    await press(getExposed(view!.container, t('Close')));
    expect(text()).not.toContain('Completely different words');
    expect(field().value).toBe('New words, sent in vain');
  });

  const canAlert = () => {
    const button = getExposed(view!.container, t('Alert a committee member now'));
    return !button.matches(':disabled') && button.getAttribute('aria-disabled') !== 'true';
  };
  const silent = () => new Promise<never>(() => undefined);

  it.each<[string, () => Promise<unknown>]>([
    ['answers with an error', async () => ({ ...workspace(), state: 'error' })],
    ['is unavailable', async () => ({ ...workspace(), state: 'unavailable' })],
    ['gets no answer', async () => lost()],
  ])('sends an alert when a save was stored and the page %s', async (_how, unread) => {
    await open();
    await type(field(), TYPED);
    adapter.load.mockImplementationOnce(unread);
    await press(getExposed(view!.container, t('Save progress')));
    await settle();
    expect(exposedNames(view!.container)).toContain(t('Refresh'));
    expect(canAlert()).toBe(true);
    await type(field(), `${TYPED}, and more`);
    await alertNow();
    expect(adapter.alertEmergencySteward).toHaveBeenCalledExactlyOnceWith(expect.anything(), expect.objectContaining({ notes: `${TYPED}, and more`, over: { notes: TYPED, completedSteps: [0] }, sent: [] }));
    tell('Urgent committee member alert sent.');
    expect(exposedNames(view!.container)).not.toContain(t('Refresh'));
  });

  it('sends an alert while a save has no answer, and the save does not speak over it', async () => {
    await open();
    await type(field(), TYPED);
    let finish!: () => void;
    adapter.saveEmergencyChecklist.mockImplementationOnce(() => new Promise((done) => { finish = () => done({ id: 'own' }); }));
    await press(getExposed(view!.container, t('Save progress')));
    await settle();
    expect(canAlert()).toBe(true);
    await type(field(), `${TYPED}, and more`);
    await alertNow();
    expect(adapter.alertEmergencySteward).toHaveBeenCalledExactlyOnceWith(expect.anything(), expect.objectContaining({ notes: `${TYPED}, and more`, sent: [{ notes: TYPED, completedSteps: [0] }] }));
    tell('Urgent committee member alert sent.');
    await act(async () => { finish(); });
    await settle();
    tell('Urgent committee member alert sent.');
    never('Checklist progress saved.');
    expect(field().value).toBe(`${TYPED}, and more`);
  });

  // The server stores the slow save after the alert, whatever answer comes first.
  it.each<[string, 'save after the alert' | 'save first' | 'save never' | 'while the alert reads the page']>([
    ['is answered after the alert', 'save after the alert'],
    ['is answered before the alert', 'save first'],
    ['never gets its answer', 'save never'],
    ['lands while the alert reads the page', 'while the alert reads the page'],
  ])('puts the words of the alert back when an older save is stored over them and %s', async (_how, order) => {
    const newest = `${TYPED}, and more`;
    await open();
    await type(field(), TYPED);
    const older = { notes: TYPED, completedSteps: [0] };
    let answerSave!: () => void;
    let answerAlert!: () => void;
    let read!: () => void;
    adapter.saveEmergencyChecklist.mockImplementationOnce(() => new Promise((done) => { answerSave = () => done({ id: 'own' }); }));
    await press(getExposed(view!.container, t('Save progress')));
    await settle();
    await type(field(), newest);
    if (order === 'save first' || order === 'save never') {
      adapter.alertEmergencySteward.mockImplementationOnce(() => new Promise((done) => { answerAlert = () => done({ id: 'own', status, stewardsNotified: 1, newerKept: false }); }));
    } else if (order === 'while the alert reads the page') {
      adapter.load.mockImplementationOnce(() => new Promise((done) => { read = () => done(workspace()); }));
    }
    await alertNow();
    status = 'alerted';
    stored = older;
    if (order !== 'save never') await act(async () => { answerSave(); });
    await settle();
    if (order === 'save first' || order === 'save never') await act(async () => { answerAlert(); });
    if (order === 'while the alert reads the page') await act(async () => { read(); });
    await settle();
    expect(field().value).toBe(newest);
    const beside = text().split(t('Saved with this alert'))[1]!.split(t('Private incident notes'))[0];
    expect(beside).toContain(TYPED);
    expect(beside).not.toContain('and more');
    never('Checklist progress saved.');
    // They are saved again only when the member says so.
    expect(adapter.saveEmergencyChecklist).toHaveBeenCalledOnce();
    if (order === 'save never') return;
    await press(getExposed(view!.container, t('Save progress')));
    await settle();
    expect(stored.notes).toBe(newest);
    expect(field().value).toBe(newest);
    never('Saved with this alert');
  });

  it('keeps the words of the alert readable when other words stand in the field and an older save lands', async () => {
    await open();
    await type(field(), 'Room 4.');
    let answer!: () => void;
    adapter.saveEmergencyChecklist.mockImplementationOnce(() => new Promise((done) => { answer = () => { stored = { notes: 'Room 4.', completedSteps: [0] }; done({ id: 'own' }); }; }));
    await press(getExposed(view!.container, t('Save progress')));
    await type(field(), 'They took my badge.');
    await alertNow();
    await type(field(), 'Room 9 now.');
    await act(async () => { answer(); });
    await settle();
    expect(field().value).toBe('Room 9 now.');
    tell('What you typed here');
    expect(text()).toContain('They took my badge.');
    await press(getExposed(view!.container, t('Close')));
    expect(text()).not.toContain('They took my badge.');
    expect(field().value).toBe('Room 9 now.');
  });

  it.each<[string, () => Promise<unknown>]>([
    ['answers with an error', async () => ({ ...workspace(), state: 'error' })],
    ['is unavailable', async () => ({ ...workspace(), state: 'unavailable' })],
    ['gets no answer', async () => lost()],
  ])('keeps the page and the button when Refresh fails as well (%s)', async (_how, unread) => {
    await open();
    await type(field(), TYPED);
    adapter.load.mockImplementationOnce(unread).mockImplementationOnce(unread);
    await press(getExposed(view!.container, t('Save progress')));
    await settle();
    await press(getExposed(view!.container, t('Refresh')));
    await settle();
    expect(canAlert()).toBe(true);
    expect(field().value).toBe(TYPED);
    expect(exposedNames(view!.container)).toContain(t('Refresh'));
    never('Worker support is not available');
    await press(getExposed(view!.container, t('Refresh')));
    await settle();
    expect(exposedNames(view!.container)).not.toContain(t('Refresh'));
  });

  it.each([['nothing newer was saved', false], ['newer notes were kept', true]])('settles an alert whose reading a save has replaced (%s)', async (_what, newer) => {
    await open();
    await type(field(), TYPED);
    let answerSave!: () => void;
    let read!: () => void;
    adapter.saveEmergencyChecklist.mockImplementationOnce(() => new Promise((done) => { answerSave = () => done({ id: 'own' }); }));
    await press(getExposed(view!.container, t('Save progress')));
    await settle();
    await type(field(), `${TYPED}, and more`);
    if (newer) stored = WEBSITE;
    adapter.load.mockImplementationOnce(() => new Promise((done) => { read = () => done(workspace()); }));
    await alertNow();
    await act(async () => { answerSave(); });
    await settle();
    await act(async () => { read(); });
    await settle();
    never('Your alert was sent, but this page could not show it. Press Check my alert.');
    tell(newer ? 'Urgent committee member alert sent. Something newer was already saved, for example on another device, so the notes and steps from this screen were not saved with it.' : 'Urgent committee member alert sent.');
    if (!newer) return;
    tell('What you typed here');
    expect(field().value).toBe(WEBSITE.notes);
    expect(exposedNames(view!.container)).not.toContain(t('Save progress'));
    expect(stored).toEqual(WEBSITE);
  });

  it.each([['arrived', true], ['did not arrive', false]])('checks a lost alert while a save has no answer (it %s)', async (_what, arrived) => {
    await open();
    await type(field(), TYPED);
    let answerSave!: () => void;
    adapter.saveEmergencyChecklist.mockImplementationOnce(() => new Promise((done) => { answerSave = () => { stored = { notes: TYPED, completedSteps: [0] }; done({ id: 'own' }); }; }));
    await press(getExposed(view!.container, t('Save progress')));
    await settle();
    await type(field(), `${TYPED}, and more`);
    adapter.alertEmergencySteward.mockImplementationOnce(async (_actor, { notes, completedSteps }) => { if (arrived) { stored = { notes, completedSteps }; status = 'alerted'; } return lost(); });
    await alertNow();
    const reads = adapter.load.mock.calls.length;
    await press(getExposed(view!.container, t('Check my alert')));
    await settle();
    expect(adapter.load).toHaveBeenCalledTimes(reads + 1);
    tell(arrived ? 'Urgent committee member alert sent.' : 'Your alert did not arrive. No committee member has been told. Send it again.');
    expect(field().value).toBe(`${TYPED}, and more`);
    // The save is still out: no second one starts, and its late text takes no words away.
    await press(getExposed(view!.container, t('Save progress')));
    expect(adapter.saveEmergencyChecklist).toHaveBeenCalledOnce();
    await act(async () => { answerSave(); });
    await settle();
    expect(field().value).toBe(`${TYPED}, and more`);
  });

  it('keeps the words of a second, lost alert when an older save lands after a check has found it', async () => {
    await open();
    await type(field(), 'A text.');
    let answerSave!: () => void;
    adapter.saveEmergencyChecklist.mockImplementationOnce(() => new Promise((done) => { answerSave = () => { stored = { notes: 'A text.', completedSteps: [0] }; done({ id: 'own' }); }; }));
    await press(getExposed(view!.container, t('Save progress')));
    await settle();
    await type(field(), 'B text.');
    adapter.load.mockImplementationOnce(async () => ({ ...workspace(), state: 'error' }));
    await alertNow();
    await type(field(), 'C text.');
    adapter.alertEmergencySteward.mockImplementationOnce(async (_actor, { notes, completedSteps }) => { stored = { notes, completedSteps }; status = 'alerted'; return lost(); });
    await alertNow();
    await press(getExposed(view!.container, t('Check my alert')));
    await settle();
    tell('Urgent committee member alert sent.');
    await act(async () => { answerSave(); });
    await settle();
    expect(stored.notes).toBe('A text.');
    expect(field().value).toBe('C text.');
  });

  it('shows Save progress as busy while a check reads, and the alert button stays on', async () => {
    await open();
    await type(field(), TYPED);
    adapter.alertEmergencySteward.mockImplementationOnce(async () => lost());
    await alertNow();
    let read!: () => void;
    adapter.load.mockImplementationOnce(() => new Promise((done) => { read = () => done(workspace()); }));
    await press(getExposed(view!.container, t('Check my alert')));
    const save = () => getExposed(view!.container, t('Save progress'));
    const off = () => save().matches(':disabled') || save().getAttribute('aria-disabled') === 'true' || save().getAttribute('aria-busy') === 'true';
    expect(off()).toBe(true);
    expect(canAlert()).toBe(true);
    await act(async () => { read(); });
    await settle();
    expect(off()).toBe(false);
  });

  it.each([['nothing newer was saved', false], ['newer notes were saved', true]])('takes back that an alert is not confirmed once the reading of a save shows it (%s)', async (_what, newer) => {
    await open();
    await type(field(), 'Room 4.');
    let answerSave!: () => void;
    adapter.saveEmergencyChecklist.mockImplementationOnce(() => new Promise((done) => { answerSave = () => done({ id: 'own' }); }));
    await press(getExposed(view!.container, t('Save progress')));
    await settle();
    await type(field(), 'Room 4. Come now.');
    adapter.alertEmergencySteward.mockImplementationOnce(async (_actor, { notes, completedSteps }) => { stored = { notes, completedSteps }; status = 'alerted'; return lost(); });
    await alertNow();
    tell('Your alert could not be confirmed. The committee may not have it. Check your connection, then press Check my alert.');
    if (newer) { stored = WEBSITE; await type(field(), 'Room 4. Come now. They took my badge.'); }
    await act(async () => { answerSave(); });
    await settle();
    tell('Committee alerted');
    never('Your alert could not be confirmed. The committee may not have it. Check your connection, then press Check my alert.');
    tell('Urgent committee member alert sent.');
    if (!newer) { expect(field().value).toBe('Room 4. Come now.'); return; }
    tell('What you typed here');
    expect(text()).toContain('They took my badge.');
    expect(exposedNames(view!.container)).not.toContain(t('Save progress'));
    expect(stored).toEqual(WEBSITE);
  });

  it('takes back that the page could not show an alert once a later reading shows it', async () => {
    await open();
    await type(field(), TYPED);
    let answerSave!: () => void;
    adapter.saveEmergencyChecklist.mockImplementationOnce(() => new Promise((done) => { answerSave = () => done({ id: 'own' }); }));
    await press(getExposed(view!.container, t('Save progress')));
    await settle();
    adapter.load.mockImplementationOnce(async () => ({ ...workspace(), state: 'error' }));
    await alertNow();
    tell('Your alert was sent, but this page could not show it. Press Check my alert.');
    await act(async () => { answerSave(); });
    await settle();
    tell('Committee alerted');
    never('Your alert was sent, but this page could not show it. Press Check my alert.');
    tell('Urgent committee member alert sent.');
  });

  it('sends one alert only, and a Refresh that was still reading does not settle it', async () => {
    await open();
    await type(field(), TYPED);
    adapter.load.mockImplementationOnce(async () => ({ ...workspace(), state: 'error' }));
    await press(getExposed(view!.container, t('Save progress')));
    await settle();
    let read!: () => void;
    const old = workspace();
    adapter.load.mockImplementationOnce(() => new Promise((done) => { read = () => done(old); }));
    await press(getExposed(view!.container, t('Refresh')));
    adapter.alertEmergencySteward.mockImplementationOnce(async () => lost());
    await alertNow();
    await act(async () => { read(); });
    await settle();
    tell('Your alert could not be confirmed. The committee may not have it. Check your connection, then press Check my alert.');
    expect(exposedNames(view!.container)).toContain(t('Check my alert'));
    adapter.alertEmergencySteward.mockImplementationOnce(silent);
    await alertNow();
    expect(adapter.alertEmergencySteward).toHaveBeenCalledTimes(2);
    const asked = vi.spyOn(Alert, 'alert').mockClear();
    await press(getExposed(view!.container, t('Alert a committee member now')));
    await act(async () => { asked.mock.lastCall?.[2]?.[1]?.onPress?.(); });
    await settle();
    expect(adapter.alertEmergencySteward).toHaveBeenCalledTimes(2);
  });

  it('sends an alert after leaving the tab while a save has no answer', async () => {
    await open();
    await type(field(), TYPED);
    adapter.saveEmergencyChecklist.mockImplementationOnce(silent);
    await press(getExposed(view!.container, t('Save progress')));
    await press(getExposed(view!.container, t('HR contact')));
    await settle();
    await press(getExposed(view!.container, t('Emergency rights')));
    await settle();
    expect(canAlert()).toBe(true);
    await alertNow();
    expect(adapter.alertEmergencySteward).toHaveBeenCalledOnce();
    tell('Urgent committee member alert sent.');
  });

  it('starts no save while an alert has no answer', async () => {
    await open();
    await type(field(), TYPED);
    adapter.alertEmergencySteward.mockImplementationOnce(silent);
    await alertNow();
    await press(getExposed(view!.container, t('Save progress')));
    await settle();
    expect(adapter.saveEmergencyChecklist).not.toHaveBeenCalled();
  });

  it('goes out offline and again when back, and says which words went with it when the page cannot be read', async () => {
    await open();
    await type(field(), TYPED);
    const offline = async () => ({ ...workspace(), state: 'error' });
    adapter.load.mockImplementation(offline);
    await press(getExposed(view!.container, t('Save progress')));
    await settle();
    adapter.alertEmergencySteward.mockImplementationOnce(async () => lost());
    await alertNow();
    never('Saved with this alert');
    expect(field().value).toBe(TYPED);
    await alertNow();
    tell('Saved with this alert');
    await type(field(), `${TYPED}, and more`);
    expect(text().split(t('Saved with this alert'))[1]).toContain(TYPED);
    expect(text().split(t('Saved with this alert'))[1]!.split(t('Private incident notes'))[0]).not.toContain('and more');
    adapter.load.mockImplementation(async () => workspace());
    await press(getExposed(view!.container, t('Check my alert')));
    await settle();
    tell('Urgent committee member alert sent.');
    tell('Saved with this alert');
    expect(field().value).toBe(`${TYPED}, and more`);
  });

  const offlinePage = async () => ({ ...workspace(), state: 'error' });
  const refusal = (code: string, message = 'refused', more = {}) => Object.assign(new Error(message), { code, ...more });

  // #16739: a pressed Refresh takes no refused alert's words off the page while nobody has been told.
  describe.each<[string, () => unknown, string]>([
    ['access', () => refusal('42501', 'denied'), t('Your alert was not sent. No committee member has been told. You don’t have access to send it here.')],
    ['limit', () => refusal('22023', 'emergency steward alert rate limited'), t('Your alert was not sent.')],
  ])('Refresh after a refused alert (%s)', (_why, refused, words) => {
    const refusedBesideRefresh = async () => {
      await open();
      await type(field(), TYPED);
      adapter.load.mockImplementationOnce(offlinePage);
      await press(getExposed(view!.container, t('Save progress')));
      await settle();
      adapter.alertEmergencySteward.mockImplementationOnce(async () => { throw refused(); });
      await alertNow();
      expect(text()).toContain(words);
    };
    const refresh = async () => { await press(getExposed(view!.container, t('Refresh'))); await settle(); };

    it('keeps the words until the next alert', async () => {
      await refusedBesideRefresh();
      await refresh();
      expect(exposedNames(view!.container)).not.toContain(t('Refresh'));
      expect(text()).toContain(words);
      expect(canAlert()).toBe(true);
      await alertNow();
      expect(text()).not.toContain(words);
      tell('Urgent committee member alert sent.');
    });

    it('keeps them when the page cannot be read again, and says that too', async () => {
      await refusedBesideRefresh();
      adapter.load.mockImplementationOnce(offlinePage);
      await refresh();
      expect(text()).toContain(words);
      tell('The change was saved. Reopen this screen to see it.');
      expect(exposedNames(view!.container)).toContain(t('Refresh'));
    });

    it('lets them go when the page shows that a committee member was told meanwhile', async () => {
      await refusedBesideRefresh();
      status = 'alerted';
      await refresh();
      expect(text()).not.toContain(words);
      tell('Committee alerted');
    });

    it('lets them go when the worker leaves', async () => {
      await refusedBesideRefresh();
      await leaveAndReturn();
      expect(text()).not.toContain(words);
    });
  });
});
