// @vitest-environment jsdom
import { act, createElement as h, type ReactNode, type Ref } from 'react';
import { Alert } from 'react-native';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getExposed, press, render, type, type Rendered } from '../testing/reactNativeStandIn';
import { clearHeldDrafts } from '../testing/retainedDraftHarness';
import { forgetPasswordSignIn, passwordSignIn } from '../testing/passwordSignIn';
import { stubSessionWriter } from '../testing/stubSessionWriter';

// #15838: Open alert on the phones leads to that alert, with the member's words
// first, not to the top of Member support.
const app = vi.hoisted(() => ({ language: 'en' as 'en' | 'es', roles: ['steward'], pin: false, check: 'current' as 'current' | 'unavailable' }));
const adapter = vi.hoisted(() => ({
  load: vi.fn<() => Promise<unknown>>(), listHandoffs: vi.fn<() => Promise<unknown>>(),
  resolveEmergencyChecklist: vi.fn<(actor: unknown, id: string, attemptId: string) => Promise<unknown>>(),
  alertEmergencySteward: vi.fn<() => Promise<unknown>>(), saveEmergencyChecklist: vi.fn<() => Promise<unknown>>(),
}));
// Record 16040: the short read with the member's words; null when it is not known.
const words = vi.hoisted(() => ({ load: vi.fn<() => Promise<unknown>>(() => Promise.resolve(null)) }));
vi.mock('../services/stewardAlerts', () => ({ loadStewardAlertWords: words.load }));
type MemberSupportModule = typeof import('../../../../src/features/memberSupport/index.js');
vi.mock('../../../../src/features/memberSupport/index.js', async (importOriginal) => ({ ...await importOriginal<MemberSupportModule>(), createMemberSupportAdapter: () => adapter }));
// The screen reader's focus: findNodeHandle hands back the node itself, so a
// test reads which heading setAccessibilityFocus was given.
const focused = vi.hoisted((): string[] => []);
vi.mock('react-native', async () => {
  const standIn = await import('../testing/reactNativeStandIn');
  return {
    ...standIn, findNodeHandle: (node: unknown) => node ?? null,
    AccessibilityInfo: { ...standIn.AccessibilityInfo, setAccessibilityFocus: (node: { textContent?: string }) => { focused.push(node.textContent ?? ''); } },
  };
});
vi.mock('../components/ui', async () => ({
  ...await import('../testing/uiStandIn'),
  // Include the retry action, which the shared stand-in omits.
  StateMessage: ({ title, body, action }: { title: string; body: string; action?: ReactNode }) => h('div', null, title, body, action),
  Heading: ({ children, focusRef }: { children?: ReactNode; focusRef?: Ref<HTMLHeadingElement> }) => h('h3', { ref: focusRef }, children),
}));
vi.mock('../components/Text', () => import('../testing/reactNativeStandIn'));
const page = vi.hoisted(() => ({ reveal: vi.fn(), release: vi.fn(), bringIntoView: vi.fn() }));
vi.mock('../components/ScreenKeyboardReveal', () => ({ useRevealAboveKeyboard: () => page }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: () => '#123456' }) }));
vi.mock('../lib/announce', () => ({ queueAccessibilityAnnouncement: vi.fn(() => () => undefined), useAccessibilityAnnouncementQueue: () => () => undefined }));
vi.mock('expo-crypto', () => ({ randomUUID: () => '00000000-0000-4000-8000-000000000001' }));
vi.mock('../lib/config', () => ({ mobileConfig: { portalBaseUrl: 'https://portal.example.test' } }));
vi.mock('expo-router', () => ({ useIsFocused: () => true, useRouter: () => ({ push: vi.fn() }), router: { push: vi.fn() } }));
vi.mock('../services/haptics', () => ({ haptics: { success: vi.fn(), warning: vi.fn(), select: vi.fn() } }));
vi.mock('./guideLayers/GuideLayers', () => ({ NativeFeatureGuide: () => 'Guide card' }));
vi.mock('../services/groupTimeZones', () => ({ HELD_ZONES: { released: false }, readGroupTimeZones: async () => ({ released: false }) }));
vi.mock('../state/AppProvider', async () => {
  const { syncedApp } = await import('../testing/retainedDraftHarness');
  return { useApp: () => syncedApp({
    mode: 'authenticated', memberLanguage: app.language, session: { user: { id: 'steward-1' } },
    dashboard: { member: { id: 'steward-1', chapterID: 'chapter-1' } }, organizationID: 'org-1', chosenStaffRole: app.roles[0] ?? null,
    chapterMemberships: [{ chapterID: 'chapter-1', selected: true }], authorizedRoles: app.roles, organizationRoles: app.roles, chapterRoles: app.roles,
    locked: false, privacyCovered: false, sessionRestricted: app.pin, sessionPinRestrictionConfirmed: app.pin, sessionRestrictionPending: false, assuranceUnavailable: false, signOutBusy: false, regionalFormats: null,
  }) };
});
vi.mock('../services/supabase', () => ({ captureSessionWriter: () => ({ ...stubSessionWriter(() => null, 'steward-1'), check: async () => app.check }), getSupabaseClient: () => null }));

import { stewardAlertSent } from '../lib/stewardAlertTime';
import { MemberSupportScreen } from './MemberSupportScreen';

const waiting = (id: string, memberLabel: string, notes: string) => ({
  id, attemptId: 'a71bb910-319d-4a73-b528-086d5af6ec73', memberUserId: `member-${id}`, memberLabel, scenario: 'disciplinary_meeting', status: 'alerted', completedSteps: [0], notes, alertedAt: '2026-12-24T07:33:13+00:00',
});
const workspace = (checklists: unknown[], staff = true) => ({
  state: 'ready', staff, configurationStaff: false, supportAccess: { mode: staff ? 'steward' : 'member', hasCoveringSteward: null }, supportSummary: null,
  viewerUserId: 'steward-1', hrTargets: [], hrDirectory: null, hrContacts: [], emergencyChecklists: checklists, accommodations: [], accommodationSummary: { open: 0 },
  onboardingProgram: [], onboardingPlan: null, onboardingRoster: [], mentorshipPairs: [], mentorshipDirectory: [], handoffs: { items: [], nextCursor: null },
});
const NEWER = waiting('a2', 'Newer worker', 'Newer words');
const PRESSED = waiting('a1', 'Rosa Delgado', 'The meeting is at three today');

type ScreenProps = NonNullable<Parameters<typeof MemberSupportScreen>[0]>;
let view: Rendered | null = null;
afterEach(async () => { await view?.unmount(); view = null; clearHeldDrafts(); vi.useRealTimers(); vi.restoreAllMocks(); app.language = 'en'; app.roles = ['steward']; app.pin = false; app.check = 'current'; forgetPasswordSignIn(); words.load.mockReset().mockResolvedValue(null); });
const text = () => view!.container.textContent ?? '';
const open = async (openAlert?: string) => { view = await render(h<ScreenProps>(MemberSupportScreen, openAlert ? { openAlert } : {})); };
const before = (first: string, second: string) => { const page = text(); expect(page).toContain(first); expect(page).toContain(second); expect(page.indexOf(first)).toBeLessThan(page.indexOf(second)); };

// Opened from its tab, or leading from an alert notice, the failure belongs
// to the card that was pressed and is not duplicated elsewhere.
it.each([undefined, PRESSED.id])('says on the card that its Resolve alert was not confirmed (openAlert=%s)', async (openAlert) => {
  adapter.load.mockReset().mockResolvedValue(workspace([NEWER, PRESSED]));
  adapter.resolveEmergencyChecklist.mockReset().mockRejectedValue({ code: '', message: 'TypeError: Network request failed' });
  await open(openAlert);
  const buttons = () => [...view!.container.querySelectorAll('[aria-label="Resolve alert"]')];
  const pressedIndex = openAlert ? 0 : 1;
  await press(buttons()[pressedIndex]!);
  const words = [...view!.container.querySelectorAll('*')].filter((node) => node.children.length === 0 && node.textContent === 'Check your connection. We couldn’t confirm this change.');
  expect(words).toHaveLength(1);
  expect(buttons()[pressedIndex]!.compareDocumentPosition(words[0]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(text().indexOf('Rosa Delgado')).toBeLessThan(text().indexOf('We couldn’t confirm this change.'));
});

it('shows a committee member’s own resolve failure once in the checklist panel even when alerts lead', async () => {
  const own = { ...waiting('mine', 'Committee Self', 'My own incident'), memberUserId: 'steward-1' };
  adapter.load.mockReset().mockResolvedValue(workspace([PRESSED, own]));
  adapter.resolveEmergencyChecklist.mockReset().mockRejectedValue({ code: '', message: 'TypeError: Network request failed' });
  await open('a1');
  const markResolved = [...view!.container.querySelectorAll('button,[role=button]')].find((node) => node.textContent === 'Mark alert resolved') as HTMLElement;
  await press(markResolved);
  const words = [...view!.container.querySelectorAll('*')].filter((node) => node.children.length === 0 && node.textContent === 'Check your connection. We couldn’t confirm this change.');
  expect(words).toHaveLength(1);
  expect(markResolved.compareDocumentPosition(words[0]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  before('Emergency rights checklist', 'We couldn’t confirm this change.');
});

describe('Open alert leads to the alert', () => {
  it.each<['en' | 'es', string, string, string]>([
    ['en', 'Disciplinary meeting', 'Urgent guidance, accommodation intake', 'Emergency rights checklist'],
    ['es', 'Reunión disciplinaria', 'Guía para situaciones urgentes', 'Lista de derechos de emergencia'],
  ])('puts the worker, the situation and the words before the rest of the page in %s', async (language, situation, intro, checklist) => {
    app.language = language;
    adapter.load.mockReset().mockResolvedValue(workspace([NEWER, PRESSED]));
    await open('a1');
    before('Rosa Delgado', situation);
    before(situation, 'The meeting is at three today');
    before('The meeting is at three today', 'Newer worker');
    before('Newer words', 'Guide card');
    before('Newer words', intro);
    before(intro, checklist);
    expect(text().split('Rosa Delgado')).toHaveLength(2);
  });

  it('takes the screen reader to the worker it is about', async () => {
    vi.useFakeTimers();
    focused.length = 0;
    adapter.load.mockReset().mockResolvedValue(workspace([NEWER, PRESSED]));
    await open('a1');
    await act(async () => { await vi.advanceTimersByTimeAsync(700); });
    expect(focused).toEqual(['Rosa Delgado']);
  });

  it('says so when the worker wrote nothing, and when the alert was resolved meanwhile', async () => {
    adapter.load.mockReset().mockResolvedValue(workspace([waiting('a1', 'Rosa Delgado', '')]));
    await open('a1');
    expect(text()).toContain('No notes from the worker.');
    await view!.unmount();
    adapter.load.mockResolvedValue(workspace([]));
    await open('a1');
    before('No open alerts', 'Guide card');
  });

  it.each<['en' | 'es', string, string]>([
    ['en', 'The alert you opened is no longer open. These workers are still waiting.', 'The alert you opened is no longer open. This worker is still waiting.'],
    ['es', 'La alerta que abriste ya no está abierta. Estos trabajadores siguen esperando.', 'La alerta que abriste ya no está abierta. Este trabajador sigue esperando.'],
  ])('says first that the pressed alert is no longer open when a colleague resolved it, and reads that out in %s', async (language, several, one) => {
    app.language = language;
    vi.useFakeTimers();
    for (const [waitingNow, line] of [[[NEWER, waiting('a3', 'Third worker', 'Third words')], several], [[NEWER], one]] satisfies Array<[unknown[], string]>) {
      focused.length = 0;
      adapter.load.mockReset().mockResolvedValue(workspace(waitingNow));
      await open('a1');
      await act(async () => { await vi.advanceTimersByTimeAsync(700); });
      before(line, 'Newer worker');
      expect(focused).toEqual([line]);
      await view!.unmount();
    }
  });

  it.each<['en' | 'es', string, string]>([
    ['en', 'The alert you opened is no longer open.', 'No open alerts'], ['es', 'La alerta que abriste ya no está abierta.', 'No hay alertas abiertas'],
  ])('says so, and reads it out, when no other alert is open either in %s', async (language, line, none) => {
    app.language = language;
    vi.useFakeTimers();
    focused.length = 0;
    adapter.load.mockReset().mockResolvedValue(workspace([]));
    await open('a1');
    await act(async () => { await vi.advanceTimersByTimeAsync(700); });
    before(line, none);
    expect(focused).toEqual([line]);
  });

  it('takes the screen reader there once, not again on the way back from another tab', async () => {
    vi.useFakeTimers();
    focused.length = 0;
    adapter.load.mockReset().mockResolvedValue(workspace([NEWER, PRESSED]));
    await open('a1');
    await act(async () => { await vi.advanceTimersByTimeAsync(700); });
    const tabs = () => [...view!.container.querySelectorAll('[data-testid^="member-support-tab-"]')] as HTMLElement[];
    await press(tabs()[1]!);
    expect(text()).not.toContain('The meeting is at three today');
    await press(tabs()[0]!);
    await act(async () => { await vi.advanceTimersByTimeAsync(700); });
    before('Rosa Delgado', 'The meeting is at three today');
    expect(focused).toEqual(['Rosa Delgado']);
  });

  // Record 15752: on every other Member support tab, a Steward still sees that
  // a member's urgent alert is open and can jump straight back to it.
  it.each<['en' | 'es', string, string, string, string, string]>([
    ['en', '1 open committee member alert', 'A worker’s urgent alert is still open.', 'View open alert', '2 open committee member alerts', '2 urgent worker alerts are still open.'],
    ['es', '1 alerta al comité abierta', 'Una alerta urgente de un trabajador sigue abierta.', 'Ver alerta abierta', '2 alertas al comité abiertas', '2 alertas urgentes de trabajadores siguen abiertas.'],
  ])('keeps an open-alert banner visible on Accommodations, HR contact, Onboarding and Mentorship in %s', async (language, oneTitle, oneBody, oneButton, twoTitle, twoBody) => {
    app.language = language;
    adapter.load.mockReset().mockResolvedValue(workspace([PRESSED]));
    await open('a1');
    for (const tabId of ['accommodations', 'hr', 'onboarding', 'mentorship']) {
      await press(view!.container.querySelector(`[data-testid="member-support-tab-${tabId}"]`) as HTMLElement);
      expect(text()).toContain(oneTitle);
      expect(text()).toContain(oneBody);
      expect(text()).not.toContain('The meeting is at three today');
    }
    await press(getExposed(view!.container, oneButton));
    expect(view!.container.querySelector('[data-testid="member-support-open-alerts-banner"]')).toBeNull();
    before('Rosa Delgado', 'The meeting is at three today');
    await view!.unmount();
    adapter.load.mockReset().mockResolvedValue(workspace([NEWER, PRESSED]));
    await open();
    await press(view!.container.querySelector('[data-testid="member-support-tab-hr"]') as HTMLElement);
    expect(text()).toContain(twoTitle);
    expect(text()).toContain(twoBody);
  });

  it('leads with open alerts after jumping from another tab even when the full workspace failed to reload', async () => {
    let lateWords: (value: unknown) => void = () => undefined;
    adapter.load.mockReset().mockResolvedValueOnce(workspace([NEWER, PRESSED])).mockResolvedValue({ state: 'error' });
    adapter.resolveEmergencyChecklist.mockReset().mockResolvedValue({});
    words.load.mockReset().mockReturnValueOnce(new Promise((done) => { lateWords = done; }));
    await open();
    // Short read arrives after the ready workspace, so alertWords.led stays false.
    await act(async () => { lateWords([PRESSED]); });
    await act(async () => { for (let round = 0; round < 4; round += 1) await new Promise((done) => { setTimeout(done, 0); }); });
    await press([...view!.container.querySelectorAll('button,[role=button]')].find((node) => node.textContent === 'Resolve alert') as HTMLElement);
    await act(async () => { for (let round = 0; round < 6; round += 1) await new Promise((done) => { setTimeout(done, 0); }); });
    expect(text()).toContain('Worker support is not available');
    await press(view!.container.querySelector('[data-testid="member-support-tab-hr"]') as HTMLElement);
    expect(view!.container.querySelector('[data-testid="member-support-open-alerts-banner"]')).not.toBeNull();
    await press(getExposed(view!.container, 'View open alert'));
    expect(text()).toContain('The meeting is at three today');
  });

  it('shows no open-alert banner on other tabs when no alert is open, in totals-only mode, or for a worker', async () => {
    adapter.load.mockReset().mockResolvedValue(workspace([]));
    await open();
    await press(view!.container.querySelector('[data-testid="member-support-tab-accommodations"]') as HTMLElement);
    expect(view!.container.querySelector('[data-testid="member-support-open-alerts-banner"]')).toBeNull();
    await view!.unmount();
    adapter.load.mockReset().mockResolvedValue({ ...workspace([PRESSED]), supportAccess: { mode: 'totals', hasCoveringSteward: null } });
    await open();
    await press(view!.container.querySelector('[data-testid="member-support-tab-hr"]') as HTMLElement);
    expect(view!.container.querySelector('[data-testid="member-support-open-alerts-banner"]')).toBeNull();
    await view!.unmount();
    app.roles = [];
    adapter.load.mockReset().mockResolvedValue(workspace([PRESSED], false));
    await open();
    await press(view!.container.querySelector('[data-testid="member-support-tab-accommodations"]') as HTMLElement);
    expect(view!.container.querySelector('[data-testid="member-support-open-alerts-banner"]')).toBeNull();
  });

  // The banner stands beside other people's business: a count, and nothing about the member.
  const BANNER = '[data-testid="member-support-open-alerts-banner"]';
  const toTab = async (id: string) => { await press(view!.container.querySelector(`[data-testid="member-support-tab-${id}"]`) as HTMLElement); };
  const settle = () => act(async () => { for (let round = 0; round < 4; round += 1) await new Promise((done) => { setTimeout(done, 0); }); });

  it.each<['en' | 'es', string]>([
    ['en', 'Urgent1 open committee member alertA worker’s urgent alert is still open.View open alert'],
    ['es', 'Urgente1 alerta al comité abiertaUna alerta urgente de un trabajador sigue abierta.Ver alerta abierta'],
  ])('says only that an alert is open: no name, no situation, no words of the worker, in %s', async (language, whole) => {
    app.language = language;
    adapter.load.mockReset().mockResolvedValue(workspace([PRESSED]));
    await open();
    await toTab('hr');
    expect(view!.container.querySelector(BANNER)?.textContent).toBe(whole);
    for (const node of view!.container.querySelectorAll(`${BANNER}, ${BANNER} *`)) {
      for (const { value } of [...node.attributes]) expect(value).not.toMatch(/Rosa|Delgado|three today|isciplin/u);
    }
  });

  it.each(['pending', 'error'])('before the page is read (%s), only the committee member’s own short read may say so', async (state) => {
    const loads = () => adapter.load.mockReset().mockImplementation(() => (state === 'pending' ? new Promise(() => undefined) : Promise.resolve({ state: 'error' })));
    for (const [roles, shown] of [[['steward'], true], [['coordinator'], false], [['advisor'], false], [[], false]] satisfies Array<[string[], boolean]>) {
      app.roles = roles;
      loads();
      words.load.mockReset().mockResolvedValue([PRESSED]);
      await open();
      await settle();
      await toTab('hr');
      expect(view!.container.querySelector(BANNER) !== null).toBe(shown);
      expect(view!.container.querySelector(BANNER)?.textContent ?? '').not.toMatch(/Rosa|three today/u);
      await view!.unmount();
    }
  });

  it('is gone when the server refuses the page, and never counts the committee member’s own alert', async () => {
    adapter.load.mockReset().mockResolvedValue({ state: 'unauthorized' });
    words.load.mockReset().mockResolvedValue([PRESSED]);
    await open();
    await settle();
    await toTab('hr');
    expect(view!.container.querySelector(BANNER)).toBeNull();
    await view!.unmount();
    adapter.load.mockReset().mockResolvedValue(workspace([{ ...waiting('own', 'Committee Self', 'My own words'), memberUserId: 'steward-1' }]));
    words.load.mockReset().mockResolvedValue([]);
    await open();
    await settle();
    await toTab('hr');
    expect(view!.container.querySelector(BANNER)).toBeNull();
  });

  it('leads to the alert itself, before the checklist, also when Worker support was opened from its own tab', async () => {
    adapter.load.mockReset().mockResolvedValue(workspace([PRESSED]));
    await open();
    before('Emergency rights checklist', 'The meeting is at three today');
    await toTab('mentorship');
    await press(getExposed(view!.container, 'View open alert'));
    before('The meeting is at three today', 'Emergency rights checklist');
  });

  it.each<['en' | 'es', string | undefined, string, string]>([
    ['en', undefined, 'View open alert', 'Alerts needing a committee member response'], ['es', undefined, 'Ver alerta abierta', 'Alertas que requieren respuesta'],
    ['en', 'a1', 'View open alert', 'Rosa Delgado'],
  ])('scrolls to the alerts and takes the screen reader there once for each press of the banner, in %s (openAlert=%s)', async (language, openAlert, label, heading) => {
    app.language = language;
    vi.useFakeTimers();
    adapter.load.mockReset().mockResolvedValue(workspace([PRESSED]));
    const wait = () => act(async () => { await vi.advanceTimersByTimeAsync(700); });
    await open(openAlert);
    await wait();
    await toTab('hr');
    focused.length = 0;
    page.bringIntoView.mockClear();
    await press(getExposed(view!.container, label));
    await wait();
    expect(focused).toHaveLength(1);
    expect(focused[0]).toContain(heading);
    expect(page.bringIntoView).toHaveBeenCalled();
    // Coming back by the tab itself leaves the page and the screen reader alone.
    page.bringIntoView.mockClear();
    await toTab('hr');
    await toTab('rights');
    await wait();
    expect(focused).toHaveLength(1);
    expect(page.bringIntoView).not.toHaveBeenCalled();
    await toTab('mentorship');
    await press(getExposed(view!.container, label));
    await wait();
    expect(focused).toHaveLength(2);
  });

  it('goes there once also when the alert that was opened had not been reached yet', async () => {
    vi.useFakeTimers();
    let arrive: (value: unknown) => void = () => undefined;
    adapter.load.mockReset().mockReturnValue(new Promise((done) => { arrive = done; }));
    const wait = () => act(async () => { await vi.advanceTimersByTimeAsync(700); });
    await open('a1');
    await toTab('hr');
    focused.length = 0;
    await act(async () => { arrive(workspace([PRESSED])); await vi.advanceTimersByTimeAsync(0); });
    await press(getExposed(view!.container, 'View open alert'));
    await wait();
    expect(focused).toEqual(['Rosa Delgado']);
    await toTab('hr');
    await toTab('rights');
    await wait();
    expect(focused).toHaveLength(1);
  });

  it('forgets the press of the banner when the committee member changes the tab at once', async () => {
    vi.useFakeTimers();
    adapter.load.mockReset().mockResolvedValue(workspace([PRESSED]));
    const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
    await open();
    await wait(700);
    await toTab('hr');
    focused.length = 0;
    await press(getExposed(view!.container, 'View open alert'));
    await wait(20);
    await toTab('mentorship');
    await wait(700);
    page.bringIntoView.mockClear();
    await toTab('rights');
    await wait(700);
    expect(focused).toEqual([]);
    expect(page.bringIntoView).not.toHaveBeenCalled();
  });

  it('shows the time Home shows for the alert, in the zone of the group', async () => {
    adapter.load.mockReset().mockResolvedValue(workspace([PRESSED]));
    await open('a1');
    const sent = stewardAlertSent(PRESSED.alertedAt, 'America/New_York', 'en');
    expect(sent).toBe('Dec 24, 2026, 2:33 AM EST');
    expect(text()).toContain(`Alerted ${sent}`);
  });

  it('does not say it after the own Resolve alert, which has its own words', async () => {
    adapter.load.mockReset().mockResolvedValueOnce(workspace([PRESSED, NEWER])).mockResolvedValue(workspace([NEWER]));
    adapter.resolveEmergencyChecklist.mockReset().mockResolvedValue({});
    await open('a1');
    await press([...view!.container.querySelectorAll('button,[role=button]')].find((node) => node.textContent === 'Resolve alert') as HTMLElement);
    await act(async () => { for (let round = 0; round < 6; round += 1) await new Promise((done) => { setTimeout(done, 0); }); });
    expect(adapter.resolveEmergencyChecklist).toHaveBeenCalledWith(expect.anything(), 'a1', PRESSED.attemptId);
    before('Emergency alert resolved.', 'Newer worker');
    expect(text()).not.toContain('The alert you opened is no longer open.');
  });

  describe.each<'en' | 'es'>(['en', 'es'])('confirmed resolution after a failed reload (%s)', (language) => {
    it.each(['checklist', 'leading', 'late short read', 'rejected reload'])('keeps only the other alert on return to Emergency rights: %s', async (path) => {
      app.language = language;
      const es = language === 'es';
      const rows = [NEWER, PRESSED];
      let deliver!: (value: unknown) => void;
      words.load.mockReturnValueOnce(new Promise((done) => { deliver = done; }));
      adapter.load.mockReset().mockResolvedValueOnce(workspace(rows)).mockResolvedValue({ state: 'error' });
      if (path === 'rejected reload') adapter.load.mockRejectedValueOnce(new Error('offline'));
      adapter.resolveEmergencyChecklist.mockReset().mockResolvedValue({});
      await open(path === 'leading' ? NEWER.id : undefined);
      // A menu entry stays below the checklist when the full read wins.
      if (path !== 'late short read') await act(async () => { deliver(rows); });
      await press(getExposed(view!.container, es ? 'Resolver alerta' : 'Resolve alert'));
      expect(adapter.resolveEmergencyChecklist).toHaveBeenCalledWith(expect.anything(), NEWER.id, NEWER.attemptId);
      if (path === 'late short read') await act(async () => { deliver(rows); });
      expect(text()).toContain(es ? 'Se resolvió la alerta de emergencia.' : 'Emergency alert resolved.');
      expect(text()).toContain(es ? 'Apoyo para trabajadores no está disponible' : 'Worker support is not available');
      await press(view!.container.querySelector('[data-testid="member-support-tab-hr"]')!);
      expect(text()).not.toContain(PRESSED.notes);
      await press(view!.container.querySelector('[data-testid="member-support-tab-rights"]')!);
      expect(view!.container.querySelectorAll('[aria-label="' + (es ? 'Resolver alerta' : 'Resolve alert') + '"]')).toHaveLength(1);
      expect(text()).toContain(PRESSED.notes);
      expect(text()).not.toContain(NEWER.notes);
      expect(text()).not.toContain(NEWER.memberLabel);
    });
  });

  describe.each<'en' | 'es'>(['en', 'es'])('reopened committee member alert (%s)', (language) => {
    const es = language === 'es';
    const button = () => getExposed(view!.container, es ? 'Resolver alerta' : 'Resolve alert');
    const dispatched = () => adapter.resolveEmergencyChecklist.mock.calls.map((call) => call[1]);
    const rows = [NEWER, PRESSED];
    const reopened = { ...NEWER, notes: 'Another meeting', attemptId: 'd354fc9c-2bba-403e-9e48-4b61b7909fd3' };
    const failed = { state: 'error' };

    it.each(['checklist retry', 'leading retry', 'leading short read'])('can resolve the later alert on the same checklist once: %s', async (path) => {
      app.language = language;
      adapter.resolveEmergencyChecklist.mockReset().mockResolvedValue({});
      const short = path === 'leading short read';
      if (short) {
        adapter.load.mockReset().mockResolvedValue(failed);
        words.load.mockResolvedValueOnce(rows).mockResolvedValueOnce([reopened, PRESSED]).mockResolvedValue([PRESSED]);
      } else {
        adapter.load.mockReset().mockResolvedValueOnce(workspace(rows)).mockResolvedValueOnce(failed)
          .mockResolvedValueOnce(workspace([reopened, PRESSED])).mockResolvedValue(workspace([PRESSED]));
      }
      await open(path === 'checklist retry' ? undefined : NEWER.id);
      await press(button());
      if (!short) await press(getExposed(view!.container, es ? 'Reintentar' : 'Try again'));
      expect(dispatched()).toEqual([NEWER.id]);
      expect(text()).not.toContain(NEWER.notes);
      expect(text()).toContain(PRESSED.notes);
      expect.soft(text()).toContain(reopened.notes);
      expect.soft(button().getAttribute('aria-disabled')).not.toBe('true');
      await press(button());
      expect(dispatched()).toEqual([NEWER.id, NEWER.id]);
      expect(adapter.resolveEmergencyChecklist.mock.calls.map((call) => call[2])).toEqual([NEWER.attemptId, reopened.attemptId]);
      expect(text()).not.toContain(reopened.notes);
      expect(text()).toContain(PRESSED.notes);
    });

    it.each([NEWER.alertedAt, '2026-12-24T08:33:13+01:00', '2026-12-24T06:33:13Z', null, 'invalid'])(
      'keeps an older copy of the resolved alert away, and holds up no other alert (%s)', async (alertedAt) => {
        app.language = language;
        adapter.resolveEmergencyChecklist.mockReset().mockResolvedValue({});
        adapter.load.mockReset().mockResolvedValue(failed);
        words.load.mockResolvedValueOnce(rows).mockResolvedValue([{ ...reopened, attemptId: NEWER.attemptId, alertedAt, updatedAt: '2026-12-24T09:33:13Z' }, PRESSED]);
        await open(NEWER.id);
        await press(button());
        expect(text()).not.toContain(reopened.notes);
        expect(text()).toContain(PRESSED.notes);
        expect(button().getAttribute('aria-disabled')).not.toBe('true');
        await press(button());
        expect(dispatched()).toEqual([NEWER.id, PRESSED.id]);
      },
    );
  });

  // What a refusal hides is proven through the real adapter in
  // memberSupportSealed.screen.test.tsx.
  describe.each<'en' | 'es'>(['en', 'es'])('the first page beside a Resolve (%s)', (language) => {
    const es = language === 'es';
    const click = (label: string) => press(getExposed(view!.container, label));
    const resolve = () => click(es ? 'Resolver alerta' : 'Resolve alert');
    const retry = () => click(es ? 'Reintentar' : 'Try again');
    const success = es ? 'Se resolvió la alerta de emergencia.' : 'Emergency alert resolved.';
    const unavailable = es ? 'Apoyo para trabajadores no está disponible' : 'Worker support is not available';

    it('honors the first workspace during a leading Resolve', async () => {
      app.language = language;
      const rows = [NEWER, PRESSED];
      let load!: (value: unknown) => void;
      let finish!: (value: unknown) => void;
      adapter.load.mockReset().mockReturnValueOnce(new Promise((done) => { load = done; })).mockResolvedValue({ state: 'error' });
      adapter.resolveEmergencyChecklist.mockReset().mockReturnValueOnce(new Promise((done) => { finish = done; })).mockResolvedValue({});
      words.load.mockResolvedValueOnce(rows).mockResolvedValueOnce([PRESSED]).mockResolvedValue([]);
      await open(NEWER.id);
      await resolve();
      expect(adapter.resolveEmergencyChecklist.mock.calls.map((call) => call[1])).toEqual([NEWER.id]);
      await act(async () => { load(workspace(rows)); });
      expect(adapter.load).toHaveBeenCalledOnce();
      await act(async () => { finish({}); });
      expect(text()).toContain(success);
      expect(text()).toContain(unavailable);
      expect(text()).not.toContain(NEWER.notes);
      expect(text()).toContain(PRESSED.notes);
      expect(words.load).toHaveBeenCalledTimes(2);
      expect(getExposed(view!.container, es ? 'Resolver alerta' : 'Resolve alert').getAttribute('aria-disabled')).not.toBe('true');
      await resolve();
      expect(adapter.resolveEmergencyChecklist.mock.calls.map((call) => call[1])).toEqual([NEWER.id, PRESSED.id]);
      expect(text()).not.toContain(PRESSED.notes);
    });

    it('allows a fresh committee member short read after worker when the full read fails', async () => {
      app.language = language;
      app.roles = [];
      adapter.load.mockReset().mockResolvedValueOnce(workspace([], false)).mockResolvedValue({ state: 'error' });
      await open(NEWER.id);
      expect(text()).not.toContain(NEWER.notes);
      words.load.mockResolvedValue([NEWER]);
      app.roles = ['steward'];
      await view!.rerender(h<ScreenProps>(MemberSupportScreen, { openAlert: NEWER.id }));
      expect(text()).toContain(unavailable);
      expect(text()).toContain(NEWER.notes);
      await retry();
      expect(text()).toContain(NEWER.notes);
    });
  });

  it('says that the page is loading, or did not load, at the same place', async () => {
    adapter.load.mockReset().mockReturnValue(new Promise(() => undefined));
    await open('a1');
    before('Loading worker support', 'Guide card');
    await view!.unmount();
    adapter.load.mockReset().mockRejectedValue(new Error('offline'));
    await open('a1');
    before('Worker support is not available', 'Guide card');
  });

  it('keeps the words typed below the alert through the password sign-in, with the alert still first', async () => {
    const notes = () => getExposed(view!.container, 'Private incident notes') as HTMLTextAreaElement;
    adapter.load.mockReset().mockResolvedValue(workspace([NEWER, PRESSED]));
    await open('a1');
    await type(notes(), 'Words of my own');
    await passwordSignIn(() => view!.unmount());
    await open('a1');
    expect(notes().value).toBe('Words of my own');
    before('The meeting is at three today', 'Guide card');
    before('Guide card', 'Emergency rights checklist');
  });

  it('resolves the alert there', async () => {
    adapter.load.mockReset().mockResolvedValueOnce(workspace([PRESSED])).mockResolvedValue(workspace([]));
    adapter.resolveEmergencyChecklist.mockReset().mockResolvedValue({});
    await open('a1');
    await press([...view!.container.querySelectorAll('button,[role=button]')].find((node) => node.textContent === 'Resolve alert') as HTMLElement);
    await act(async () => { for (let round = 0; round < 6; round += 1) await new Promise((done) => { setTimeout(done, 0); }); });
    expect(adapter.resolveEmergencyChecklist).toHaveBeenCalledWith(expect.anything(), 'a1', PRESSED.attemptId);
    before('Emergency alert resolved.', 'Guide card');
    before('No open alerts', 'Guide card');
    expect(text()).not.toContain('The alert you opened is no longer open.');
  });

  // #16029: when a Steward cannot resolve an alert, the phone explains why in EN and ES,
  // and reloads to clear the stale card when the alert was already resolved or left coverage.
  it.each<['en' | 'es', string, string, string, string, boolean]>([
    ['en', 'Resolve alert', '22023', 'emergency_alert_already_resolved', 'This emergency alert has already been resolved.', true],
    ['es', 'Resolver alerta', '22023', 'emergency_alert_already_resolved', 'Esta alerta de emergencia ya fue resuelta.', true],
    ['en', 'Resolve alert', '42501', 'emergency_alert_mfa_required', 'Two-step verification is required on this session to resolve an emergency alert.', false],
    ['es', 'Resolver alerta', '22023', 'emergency_alert_steward_required', 'Solo un miembro del comité activo que cubra a este trabajador en esta campaña puede resolver esta alerta de emergencia.', false],
    ['en', 'Resolve alert', '22023', 'emergency_alert_not_in_coverage', 'This open alert is no longer in the committee coverage for this campaign, or it was already closed.', true],
    ['es', 'Resolver alerta', '22023', 'emergency_alert_not_in_coverage', 'Esta alerta abierta ya no está en tu cobertura de miembro del comité en esta campaña, o ya se cerró.', true],
  ])('explains why resolving an alert failed in %s (%s)', async (language, buttonLabel, code, details, expected, shouldClearCard) => {
    app.language = language;
    if (shouldClearCard) adapter.load.mockReset().mockResolvedValueOnce(workspace([PRESSED])).mockResolvedValue(workspace([]));
    else adapter.load.mockReset().mockResolvedValue(workspace([PRESSED]));
    adapter.resolveEmergencyChecklist.mockReset().mockRejectedValue({ code, details, message: 'refused' });
    await open('a1');
    await press([...view!.container.querySelectorAll('button,[role=button]')].find((node) => node.textContent === buttonLabel) as HTMLElement);
    await act(async () => { for (let round = 0; round < 8; round += 1) await new Promise((done) => { setTimeout(done, 0); }); });
    expect(text()).toContain(expected);
    if (shouldClearCard) expect(text()).not.toContain('Rosa Delgado');
    // Card-level resolve failures appear beside the card's Resolve alert button.
    else before('Rosa Delgado', expected);
  });
});

// Record 16040: in a large union the whole workspace takes long or gives no answer.
describe('the words come from their own short read', () => {
  const settle = () => act(async () => { for (let round = 0; round < 6; round += 1) await new Promise((done) => { setTimeout(done, 0); }); });
  const button = (label: string) => [...view!.container.querySelectorAll('button,[role=button]')].filter((node) => node.textContent === label) as HTMLElement[];

  it.each<[string, string | undefined]>([['after Open alert', 'a1'], ['when Worker support was opened from the menu', undefined]])('shows them while the page still loads, %s', async (_name, openAlert) => {
    adapter.load.mockReset().mockReturnValue(new Promise(() => undefined));
    words.load.mockResolvedValue([PRESSED]);
    await open(openAlert);
    before('The meeting is at three today', 'Loading worker support');
    before('Loading worker support', 'Guide card');
  });

  it('keeps them in place, once, when the rest arrives', async () => {
    let answer: (value: unknown) => void = () => undefined;
    adapter.load.mockReset().mockReturnValue(new Promise((done) => { answer = done; }));
    words.load.mockResolvedValue([PRESSED]);
    await open();
    await act(async () => { answer(workspace([PRESSED])); });
    await settle();
    before('The meeting is at three today', 'Guide card');
    before('Guide card', 'Emergency rights checklist');
    expect(text().split('The meeting is at three today')).toHaveLength(2);
  });

  it('lets a committee member answer one alert after the other when the page does not load', async () => {
    adapter.load.mockReset().mockResolvedValue({ state: 'error' });
    adapter.resolveEmergencyChecklist.mockReset().mockResolvedValue({});
    words.load.mockResolvedValue([PRESSED, NEWER]);
    await open('a1');
    before('The meeting is at three today', 'Worker support is not available');
    words.load.mockResolvedValue([NEWER]);
    await press(button('Resolve alert')[0]!);
    await settle();
    expect(text()).not.toContain('The meeting is at three today');
    before('Emergency alert resolved.', 'Newer words');
    words.load.mockResolvedValue([]);
    await press(button('Resolve alert')[0]!);
    await settle();
    expect(adapter.resolveEmergencyChecklist.mock.calls.map((call) => call[1])).toEqual(['a1', 'a2']);
    expect(text()).not.toContain('Newer words');
    // Only the whole page may say that nobody is waiting.
    expect(text()).not.toContain('No open alerts');
  });

  it('takes a resolved alert away before the whole page has answered or given up', async () => {
    adapter.load.mockReset().mockReturnValue(new Promise(() => undefined));
    adapter.resolveEmergencyChecklist.mockReset().mockResolvedValue({});
    words.load.mockResolvedValue([PRESSED, NEWER]);
    await open('a1');
    await press(button('Resolve alert')[0]!);
    await settle();
    expect(text()).not.toContain('The meeting is at three today');
    before('Newer words', 'Loading worker support');
  });

  it('does not bring back an alert the whole page no longer shows', async () => {
    adapter.load.mockReset().mockResolvedValueOnce(workspace([NEWER])).mockResolvedValue({ state: 'error' });
    adapter.resolveEmergencyChecklist.mockReset().mockResolvedValue({});
    words.load.mockResolvedValueOnce([PRESSED, NEWER]);
    await open('a2');
    expect(text()).not.toContain('The meeting is at three today');
    await press(button('Resolve alert')[0]!);
    await settle();
    before('Emergency alert resolved.', 'Worker support is not available');
    expect(text()).not.toContain('The meeting is at three today');
    expect(text()).not.toContain('Newer words');
  });

  it('keeps them when Try again fails too, and shows none beside a refusal', async () => {
    adapter.load.mockReset().mockResolvedValue({ state: 'error' });
    words.load.mockResolvedValueOnce([PRESSED]);
    await open('a1');
    await press(button('Try again')[0]!);
    await settle();
    before('The meeting is at three today', 'Worker support is not available');
    await view!.unmount();
    adapter.load.mockReset().mockResolvedValue({ state: 'unauthorized' });
    words.load.mockResolvedValue([PRESSED]);
    await open('a1');
    await settle();
    expect(text()).not.toContain('The meeting is at three today');
  });

  it('keeps a name it has shown when the next read brings the words without it', async () => {
    adapter.load.mockReset().mockResolvedValue({ state: 'error' });
    adapter.resolveEmergencyChecklist.mockReset().mockResolvedValue({});
    words.load.mockResolvedValueOnce([PRESSED, NEWER]).mockResolvedValue([{ ...PRESSED, memberLabel: '' }, { ...NEWER, memberLabel: '' }]);
    await open('a1');
    await press(button('Try again')[0]!);
    await settle();
    before('Rosa Delgado', 'The meeting is at three today');
    words.load.mockResolvedValue([{ ...NEWER, memberLabel: '' }]);
    await press(button('Resolve alert')[0]!);
    await settle();
    before('Newer worker', 'Newer words');
  });

  it('asks once more for a name that came too late, and not when all are there', async () => {
    adapter.load.mockReset().mockResolvedValue({ state: 'error' });
    words.load.mockClear().mockResolvedValueOnce([{ ...PRESSED, memberLabel: '' }]).mockResolvedValue([PRESSED]);
    await open('a1');
    await settle();
    before('Rosa Delgado', 'The meeting is at three today');
    expect(words.load).toHaveBeenCalledTimes(2);
    await view!.unmount();
    words.load.mockClear();
    await open('a1');
    await settle();
    expect(words.load).toHaveBeenCalledTimes(1);
  });

  // #16535: the workspace wins the race, so a menu visit renders the
  // checklist control. The first short read may still be out when we save.
  describe.each<'en' | 'es'>(['en', 'es'])('confirmed committee member resolutions in %s', (language) => {
    const spanish = language === 'es';
    const resolve = spanish ? 'Resolver alerta' : 'Resolve alert';
    const success = spanish ? 'Se resolvió la alerta de emergencia.' : 'Emergency alert resolved.';
    const unavailable = spanish ? 'Apoyo para trabajadores no está disponible' : 'Worker support is not available';
    const retry = spanish ? 'Reintentar' : 'Try again';

    it.each([
      ['leading', 'before save'], ['checklist', 'before save'],
      ['leading', 'after reload'], ['checklist', 'after reload'],
      ['leading', 'after timeout'], ['checklist', 'after timeout'],
    ])('keeps only the other alert after %s Resolve with the first short read %s', async (control, timing) => {
      app.language = language;
      let deliver!: (rows: unknown) => void;
      words.load.mockReturnValueOnce(new Promise((done) => { deliver = done; }));
      adapter.load.mockReset().mockResolvedValueOnce(workspace([PRESSED, NEWER]));
      if (timing === 'after timeout') adapter.load.mockRejectedValue(new Error('timeout'));
      else adapter.load.mockResolvedValue({ state: 'error' });
      adapter.resolveEmergencyChecklist.mockReset().mockResolvedValue({});
      await open(control === 'leading' ? PRESSED.id : undefined);
      const sendOldRows = () => act(async () => { deliver([PRESSED, NEWER]); });
      if (timing === 'before save') await sendOldRows();
      if (control === 'leading') before(PRESSED.notes, 'Guide card');
      else before(spanish ? 'Lista de derechos de emergencia' : 'Emergency rights checklist', PRESSED.notes);
      await press(button(resolve)[0]!);
      await settle();
      expect(adapter.resolveEmergencyChecklist.mock.calls.map((call) => call[1])).toEqual([PRESSED.id]);
      if (timing !== 'before save') await sendOldRows();
      await press(button(spanish ? 'Contacto con RR. HH.' : 'HR contact')[0]!);
      before(success, unavailable);
      expect(button(retry)).toHaveLength(1);
      expect(text()).not.toContain(PRESSED.notes);
      expect(text()).not.toContain(NEWER.notes);
      await press(button(spanish ? 'Derechos de emergencia' : 'Emergency rights')[0]!);
      before(NEWER.memberLabel, NEWER.notes);
      expect(text()).not.toContain(PRESSED.notes);
      expect(button(resolve)).toHaveLength(1);
      expect(text()).not.toContain(spanish ? 'No hay alertas abiertas' : 'No open alerts');
    });

    it('drops the remaining private note when the reload refuses access, even on retry', async () => {
      app.language = language;
      adapter.load.mockReset().mockResolvedValueOnce(workspace([PRESSED, NEWER]))
        .mockResolvedValueOnce({ state: 'unauthorized' }).mockResolvedValue({ state: 'error' });
      adapter.resolveEmergencyChecklist.mockReset().mockResolvedValue({});
      await open();
      await press(button(resolve)[0]!);
      await settle();
      before(success, unavailable);
      expect(text()).not.toContain(NEWER.notes);
      await press(button(retry)[0]!);
      await settle();
      expect(text()).not.toContain(NEWER.notes);
      expect(text()).not.toContain(PRESSED.notes);
    });

    it.each(['leading', 'checklist'])('keeps both alerts if the %s write fails', async (control) => {
      app.language = language;
      adapter.load.mockReset().mockResolvedValue(workspace([PRESSED, NEWER]));
      adapter.resolveEmergencyChecklist.mockReset().mockRejectedValue({ code: '', message: 'TypeError: Network request failed' });
      await open(control === 'leading' ? PRESSED.id : undefined);
      await press(button(resolve)[0]!);
      expect(adapter.resolveEmergencyChecklist).toHaveBeenCalledWith(expect.anything(), PRESSED.id, PRESSED.attemptId);
      before(PRESSED.notes, NEWER.notes);
      expect(text()).not.toContain(success);
    });
  });

  // #16535: a name retry that started before a newer alert arrived must only
  // fill names on the alerts still open. It must not put a resolved alert back,
  // drop the newer one, or say that nobody is waiting.
  it.each<['en' | 'es', 'stale' | 'empty' | 'none']>([
    ['en', 'stale'], ['en', 'empty'], ['en', 'none'],
    ['es', 'stale'], ['es', 'empty'], ['es', 'none'],
  ])('keeps the newer alert when a delayed name retry answers %s late in %s', async (language, late) => {
    app.language = language;
    const spanish = language === 'es';
    const named = (row: typeof PRESSED) => ({ ...row, memberLabel: '' });
    const REPLACEMENT = waiting('a3', '', 'Newest words');
    const lateAnswer = late === 'stale' ? [PRESSED, NEWER] : late === 'empty' ? [] : null;
    let delayed: (value: unknown) => void = () => undefined;
    adapter.load.mockReset().mockResolvedValue({ state: 'error' });
    adapter.resolveEmergencyChecklist.mockReset().mockResolvedValue({});
    words.load
      .mockResolvedValueOnce([PRESSED, NEWER])
      .mockResolvedValueOnce([NEWER])
      .mockResolvedValueOnce([named(REPLACEMENT)])
      .mockReturnValueOnce(new Promise((done) => { delayed = done; }));
    await open();
    before('Rosa Delgado', 'Newer worker');
    await press(button(spanish ? 'Resolver alerta' : 'Resolve alert')[0]!);
    await settle();
    expect(text()).not.toContain('Rosa Delgado');
    before('Newer worker', 'Newer words');
    await press(button(spanish ? 'Contacto con RR. HH.' : 'HR contact')[0]!);
    expect(text()).not.toContain('Newer words');
    await press(button(spanish ? 'Reintentar' : 'Try again')[0]!);
    await settle();
    expect(text()).not.toContain('Rosa Delgado');
    expect(text()).not.toContain('Newer words');
    await press(button(spanish ? 'Derechos de emergencia' : 'Emergency rights')[0]!);
    before('Newest words', spanish ? 'Apoyo para trabajadores no está disponible' : 'Worker support is not available');
    expect(text()).not.toContain('Rosa Delgado');
    await act(async () => { delayed(lateAnswer); });
    await settle();
    before('Newest words', spanish ? 'Apoyo para trabajadores no está disponible' : 'Worker support is not available');
    expect(text()).not.toContain('Rosa Delgado');
    expect(text()).not.toContain('Newer words');
    expect(text()).not.toContain(spanish ? 'No hay alertas abiertas' : 'No open alerts');
  });

  it('does not put a second answer over the whole page', async () => {
    let late: (value: unknown) => void = () => undefined;
    adapter.load.mockReset().mockResolvedValue(workspace([NEWER]));
    words.load.mockResolvedValueOnce([{ ...PRESSED, memberLabel: '' }]).mockReturnValueOnce(new Promise((done) => { late = done; }));
    await open('a2');
    await act(async () => { late([PRESSED]); });
    await settle();
    expect(text()).toContain('Newer words');
    expect(text()).not.toContain('The meeting is at three today');
  });

  it('says Miembro in Spanish for a name it never had, and never "nothing was changed" under a resolved alert', async () => {
    app.language = 'es';
    try {
      adapter.load.mockReset().mockResolvedValue({ state: 'error' });
      adapter.resolveEmergencyChecklist.mockReset().mockResolvedValue({});
      words.load.mockResolvedValueOnce([{ ...PRESSED, memberLabel: '' }]).mockResolvedValueOnce([{ ...PRESSED, memberLabel: '' }]).mockResolvedValue([]);
      await open('a1');
      before('Trabajador', 'The meeting is at three today');
      expect(text()).toContain('Todavía puedes alertar al comité más abajo.');
      await press(button('Resolver alerta')[0]!);
      await settle();
      before('Se resolvió la alerta de emergencia.', 'Apoyo para trabajadores no está disponible');
      expect(text()).not.toContain('No se cambió nada.');
    } finally { app.language = 'en'; }
  });

  it('does not move the list when the whole page was there first', async () => {
    let late: (value: unknown) => void = () => undefined;
    adapter.load.mockReset().mockResolvedValue(workspace([PRESSED]));
    words.load.mockReturnValue(new Promise((done) => { late = done; }));
    await open();
    await act(async () => { late([PRESSED]); });
    before('Emergency rights checklist', 'The meeting is at three today');
  });
});

it('leaves the page as it was for everybody who did not press Open alert, and for a worker', async () => {
  adapter.load.mockReset().mockResolvedValue(workspace([PRESSED]));
  await open();
  before('Emergency rights checklist', 'Alerts needing a committee member response');
  before('Committee response requested', 'The meeting is at three today');
  await view!.unmount();
  app.roles = [];
  adapter.load.mockResolvedValue(workspace([], false));
  await open('a1');
  expect(text()).not.toContain('No open alerts');
  before('Guide card', 'Urgent guidance, accommodation intake');
});

// #16695: what a save finds when it ends counts, not what was there when it began.
describe.each<'en' | 'es'>(['en', 'es'])('the page after a check or a late save (%s)', (language) => {
  const es = language === 'es';
  const say = (en: string, spanish: string) => es ? spanish : en;
  const click = (en: string, spanish: string) => press(getExposed(view!.container, say(en, spanish)));
  const resolve = () => click('Resolve alert', 'Resolver alerta');
  const retry = () => click('Try again', 'Reintentar');
  const unavailable = say('Worker support is not available', 'Apoyo para trabajadores no está disponible');
  const loading = say('Loading worker support', 'Cargando Apoyo para trabajadores');
  const nothing = say('Nothing was changed.', 'No se cambió nada.');
  const success = say('Emergency alert resolved.', 'Se resolvió la alerta de emergencia.');
  // Record 16060: on the Emergency rights tab the card points to the alert button.
  const stillPossible = say('You can still alert a committee member below.', 'Todavía puedes alertar al comité más abajo.');
  const checklist = say('Emergency rights checklist', 'Lista de derechos de emergencia');
  const failed = { state: 'error' };
  const alreadyResolved = { code: '22023', details: 'emergency_alert_already_resolved', message: 'refused' };

  it('keeps exactly the alerts that Check my alert showed when a later save cannot be read back', async () => {
    app.language = language;
    adapter.load.mockReset().mockResolvedValueOnce(workspace([PRESSED])).mockResolvedValueOnce(workspace([NEWER])).mockResolvedValue(failed);
    adapter.alertEmergencySteward.mockReset().mockRejectedValue({ code: '', message: 'Gateway timeout', status: 504 });
    adapter.saveEmergencyChecklist.mockReset().mockResolvedValue({});
    await open();
    expect(text()).toContain(PRESSED.notes);
    const dialog = vi.spyOn(Alert, 'alert').mockImplementation(() => {});
    await click('Alert a committee member now', 'Avisar ahora al comité');
    await act(async () => { dialog.mock.calls[0]?.[2]?.find((button) => button.style === 'destructive')?.onPress?.(); });
    // A colleague resolved one alert, and another came.
    await click('Check my alert', 'Comprobar mi alerta');
    expect(text()).toContain(NEWER.notes);
    expect(text()).not.toContain(PRESSED.notes);
    await click('Save progress', 'Guardar progreso');
    expect(adapter.saveEmergencyChecklist).toHaveBeenCalledOnce();
    // After a save the page stays, with Refresh and the alert button.
    expect(text()).not.toContain(unavailable);
    expect(getExposed(view!.container, say('Refresh', 'Actualizar'))).toBeTruthy();
    expect(text()).toContain(NEWER.notes);
    expect(text()).not.toContain(PRESSED.notes);
  });

  it.each(['already resolved', 'saved, session unknown'])('never leaves the page loading after Try again during Resolve alert (%s)', async (answer) => {
    app.language = language;
    const saving = Promise.withResolvers<unknown>();
    adapter.load.mockReset().mockResolvedValueOnce(failed).mockReturnValueOnce(new Promise(() => {})).mockResolvedValue(failed);
    adapter.resolveEmergencyChecklist.mockReset().mockReturnValueOnce(saving.promise);
    words.load.mockResolvedValue([PRESSED, NEWER]);
    await open(PRESSED.id);
    await resolve();
    await retry();
    expect(text()).toContain(loading);
    await act(async () => {
      if (answer === 'already resolved') saving.reject(alreadyResolved);
      else { app.check = 'unavailable'; saving.resolve({}); }
    });
    expect(text()).not.toContain(loading);
    expect(text()).toContain(unavailable);
    expect(getExposed(view!.container, say('Try again', 'Reintentar'))).toBeTruthy();
    expect(text()).toContain(NEWER.notes);
    // Somebody resolved it, or nobody knows: "nothing was changed" is not true here (seen on a Pixel).
    expect(text()).not.toContain(nothing);
    expect(text()).toContain(stillPossible);
  });

  // Seen on a Pixel: "already been resolved" stood over the same alert with its Resolve alert button.
  it.each([
    ['the next reading fails', 'emergency_alert_already_resolved', () => Promise.resolve(failed)],
    ['the next reading throws', 'emergency_alert_already_resolved', () => Promise.reject(new Error('offline'))],
    ['the next reading is an older copy', 'emergency_alert_already_resolved', () => Promise.resolve(workspace([PRESSED, NEWER]))],
    ['the server says it is not open', 'emergency_alert_not_open', () => Promise.resolve(failed)],
  ])('takes an alert off the page once the server says it is resolved, when %s', async (_when, details, reading) => {
    app.language = language;
    adapter.load.mockReset().mockResolvedValueOnce(workspace([PRESSED, NEWER])).mockImplementation(reading);
    adapter.resolveEmergencyChecklist.mockReset().mockRejectedValueOnce({ code: '22023', details, message: 'refused' }).mockResolvedValue({});
    words.load.mockResolvedValue([PRESSED, NEWER]);
    await open(PRESSED.id);
    await resolve();
    expect(text()).not.toContain(PRESSED.notes);
    expect(text()).toContain(NEWER.notes);
    expect(view!.container.querySelectorAll(`[aria-label="${say('Resolve alert', 'Resolver alerta')}"]`)).toHaveLength(1);
    await resolve();
    expect(adapter.resolveEmergencyChecklist.mock.calls.map((call) => call[1])).toEqual([PRESSED.id, NEWER.id]);
  });

  it('keeps an alert on the page when the server only says that it is out of coverage', async () => {
    app.language = language;
    adapter.load.mockReset().mockResolvedValueOnce(workspace([PRESSED, NEWER])).mockResolvedValue(failed);
    adapter.resolveEmergencyChecklist.mockReset().mockRejectedValue({ code: '22023', details: 'emergency_alert_not_in_coverage', message: 'refused' });
    words.load.mockResolvedValue([PRESSED, NEWER]);
    await open(PRESSED.id);
    await resolve();
    expect(text()).toContain(PRESSED.notes);
  });

  it('keeps a page that loaded during Resolve alert when the next reading fails', async () => {
    app.language = language;
    const first = Promise.withResolvers<unknown>(), saving = Promise.withResolvers<unknown>();
    adapter.load.mockReset().mockReturnValueOnce(first.promise).mockResolvedValue(failed);
    adapter.resolveEmergencyChecklist.mockReset().mockReturnValueOnce(saving.promise);
    words.load.mockResolvedValue([PRESSED, NEWER]);
    await open(PRESSED.id);
    await resolve();
    await act(async () => { first.resolve(workspace([PRESSED, NEWER])); });
    expect(text()).toContain(checklist);
    await act(async () => { saving.reject(alreadyResolved); });
    expect(adapter.load).toHaveBeenCalledTimes(2);
    expect(text()).toContain(checklist);
    expect(text()).not.toContain(unavailable);
    expect(text()).toContain(NEWER.notes);
    expect(text()).not.toContain(PRESSED.notes);
  });

  it('keeps an alert that came in during Resolve alert when the reading after it fails', async () => {
    app.language = language;
    const saving = Promise.withResolvers<unknown>();
    adapter.load.mockReset().mockResolvedValueOnce(workspace([PRESSED])).mockResolvedValueOnce(workspace([PRESSED, NEWER])).mockResolvedValue(failed);
    adapter.resolveEmergencyChecklist.mockReset().mockReturnValueOnce(saving.promise);
    adapter.alertEmergencySteward.mockReset().mockResolvedValue({ stewardsNotified: 1 });
    await open();
    await resolve();
    // The Steward's own alert waits for nothing and brings a newer page.
    const dialog = vi.spyOn(Alert, 'alert').mockImplementation(() => {});
    await click('Alert a committee member now', 'Avisar ahora al comité');
    await act(async () => { dialog.mock.calls[0]?.[2]?.find((button) => button.style === 'destructive')?.onPress?.(); });
    expect(text()).toContain(NEWER.notes);
    await act(async () => { saving.resolve({}); });
    expect(adapter.load).toHaveBeenCalledTimes(3);
    expect(text()).toContain(unavailable);
    expect(text()).toContain(NEWER.notes);
    expect(text()).not.toContain(PRESSED.notes);
  });

  it.each(['the reading after it', 'Try again'])('never says that nothing was changed while %s runs after a resolved alert', async (reading) => {
    app.language = language;
    const slow = Promise.withResolvers<unknown>();
    adapter.load.mockReset().mockResolvedValueOnce(failed);
    if (reading === 'Try again') adapter.load.mockResolvedValueOnce(failed);
    adapter.load.mockReturnValueOnce(slow.promise);
    adapter.resolveEmergencyChecklist.mockReset().mockResolvedValue({});
    words.load.mockResolvedValueOnce([PRESSED, NEWER]).mockResolvedValue([NEWER]);
    await open(PRESSED.id);
    expect(text()).toContain(stillPossible);
    await resolve();
    if (reading === 'Try again') await retry();
    expect(text()).not.toContain(PRESSED.notes);
    expect.soft(text()).not.toContain(nothing);
    expect.soft(text()).toContain(say('Getting your latest information.', 'Obteniendo tu información más reciente.'));
    await act(async () => { slow.resolve(failed); });
    expect(text()).toContain(success);
    expect(text()).not.toContain(nothing);
  });
});
