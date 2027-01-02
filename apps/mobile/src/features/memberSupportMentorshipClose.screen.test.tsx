// @vitest-environment jsdom
import { createElement as h, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getExposed, press, render, setPlatform, type, type Rendered } from '../testing/reactNativeStandIn';
import { clearHeldDrafts } from '../testing/retainedDraftHarness';
import { stubSessionWriter } from '../testing/stubSessionWriter';

// Ledger 1714: a chapter steward who covers
// the mentee may complete or cancel the pairing on the phone too. The control
// follows the server's coverage list (hrTargets); taking part in a pairing,
// or being its mentee, gives no control, and an organization steward keeps it.
const app = vi.hoisted(() => ({
  sampleHat: null as string | null,
  language: 'en' as 'en' | 'es', person: 'steward-1', organizationRoles: ['steward'], chapterRoles: [] as string[],
}));
const adapter = vi.hoisted(() => ({
  load: vi.fn<(actor: { selectedHat: string }) => Promise<unknown>>(),
  listHandoffs: vi.fn<(actor: unknown, filters?: unknown) => Promise<unknown>>(),
  loadOnboardingOversight: vi.fn<() => Promise<unknown>>().mockResolvedValue({ state: 'unavailable' }),
  transitionMentorshipPair: vi.fn<(actor: unknown, input: { pairId: string; status: string; outcome: string }) => Promise<unknown>>(),
}));
const writeProof = vi.hoisted(() => vi.fn<() => Promise<'current' | 'unavailable'>>().mockResolvedValue('current'));
type MemberSupportModule = typeof import('../../../../src/features/memberSupport/index.js');
vi.mock('../../../../src/features/memberSupport/index.js', async (importOriginal) => {
  const actual = await importOriginal<MemberSupportModule>();
  return { ...actual, createMemberSupportAdapter: () => adapter };
});
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../components/ui', async () => {
  const ui = await import('../testing/uiStandIn');
  return { ...ui, StateMessage: (props: Parameters<typeof ui.StateMessage>[0] & { action?: ReactNode }) =>
    h('div', { 'aria-live': 'polite' }, h(ui.StateMessage, props), props.action) };
});
vi.mock('../components/Text', () => import('../testing/reactNativeStandIn'));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: () => '#123456' }) }));
vi.mock('../lib/announce', () => ({ queueAccessibilityAnnouncement: vi.fn(() => () => undefined), useAccessibilityAnnouncementQueue: () => () => undefined }));
vi.mock('expo-crypto', () => ({ randomUUID: () => '00000000-0000-4000-8000-000000000001' }));
vi.mock('../lib/config', () => ({ mobileConfig: { portalBaseUrl: 'https://portal.example.test' } }));
vi.mock('expo-router', () => ({ useIsFocused: () => true, useRouter: () => ({ push: vi.fn() }) }));
vi.mock('../services/haptics', () => ({ haptics: { success: vi.fn(), warning: vi.fn(), select: vi.fn() } }));
vi.mock('./guideLayers/GuideLayers', () => ({ NativeFeatureGuide: () => null }));
// Ledger 1690: the history's stamps come from the session group clock, read only while the fold is open.
const groupClock = vi.hoisted(() => ({ enabled: [] as boolean[] }));
vi.mock('../lib/useNativeGroupClock', () => ({ useNativeGroupClock: (enabled?: boolean) => {
  // Only the history fold passes its open state; the page reads its own clock.
  if (enabled !== undefined) groupClock.enabled.push(enabled);
  return { zones: { released: true }, viewerZone: 'America/Chicago', formatMoment: (value: unknown) => `group-zone ${String(value)}` };
} }));
vi.mock('../state/AppProvider', async () => {
  const { syncedApp } = await import('../testing/retainedDraftHarness');
  return { useApp: () => syncedApp({
    sampleHat: app.sampleHat,
    mode: 'authenticated', memberLanguage: app.language, session: { user: { id: app.person } },
    dashboard: { member: { id: app.person, chapterID: 'chapter-1' } }, organizationID: 'org-1', chosenStaffRole: 'steward',
    chapterMemberships: [{ chapterID: 'chapter-1', selected: true }], authorizedRoles: [...app.organizationRoles, ...app.chapterRoles],
    organizationRoles: app.organizationRoles, chapterRoles: app.chapterRoles,
  }) };
});
vi.mock('../services/supabase', () => ({ captureSessionWriter: () => ({ ...stubSessionWriter(() => null, app.person), check: writeProof }), getSupabaseClient: () => null }));

import { MemberSupportScreen } from './MemberSupportScreen';

let view: Rendered | null = null;
afterEach(async () => {
  await view?.unmount();
  view = null;
  clearHeldDrafts();
  vi.clearAllMocks();
  Object.assign(app, { language: 'en', person: 'steward-1', organizationRoles: ['steward'], chapterRoles: [] as string[] });
  setPlatform('ios');
  writeProof.mockReset().mockResolvedValue('current');
  adapter.loadOnboardingOversight.mockReset().mockResolvedValue({ state: 'unavailable' });
});

type Pair = { id: string; mentorUserId: string; menteeUserId: string; mentorLabel: string; menteeLabel: string; status: string; startedOn: string; outcome: string; goals: never[]; notes: never[] };
const pair = (id: string, menteeUserId: string, menteeLabel: string, overrides: Partial<Pair> = {}): Pair => ({
  id, mentorUserId: 'mentor-1', menteeUserId, mentorLabel: 'Jordan Mentor', menteeLabel, status: 'active',
  startedOn: '2026-11-01', outcome: '', goals: [], notes: [], ...overrides,
});
const PAIRS = [
  pair('pair-covered', 'member-7', 'Avery Lake'),
  pair('pair-own', 'steward-1', 'Sam committee member'),
  pair('pair-uncovered', 'member-9', 'Riley Stone', { mentorUserId: 'steward-1', mentorLabel: 'Sam committee member' }),
  pair('pair-done', 'member-7', 'Avery Lake Two', { status: 'completed' }),
];
const workspace = (configurationStaff: boolean) => ({
  state: 'ready', staff: true, configurationStaff, supportAccess: { mode: 'steward', hasCoveringSteward: null }, viewerUserId: 'steward-1',
  hrDirectory: null, hrContacts: [], emergencyChecklists: [], accommodations: [], accommodationSummary: { open: 0 },
  onboardingProgram: [], onboardingPlan: null, onboardingRoster: [], mentorshipPairs: PAIRS, mentorshipDirectory: [],
  hrTargets: ['member-7'], handoffs: { items: [], nextCursor: null },
});
const Support = () => MemberSupportScreen();

async function openMentorship(configurationStaff: boolean) {
  adapter.load.mockReset().mockResolvedValue(workspace(configurationStaff));
  adapter.listHandoffs.mockReset().mockResolvedValue({ items: [], nextCursor: null });
  view = await render(h(Support));
  await press(getExposed(view.container, 'Mentorship'));
  return view.container;
}
const shown = (container: HTMLElement, label: string) => { try { getExposed(container, label); return true; } catch { return false; } };

describe.each<'ios' | 'android'>(['ios', 'android'])('closing a pairing on %s (ledger 1714)', (platform) => {
  it('gives a chapter-only covering committee member Complete and Cancel on the covered pairing only', async () => {
    setPlatform(platform);
    Object.assign(app, { organizationRoles: [] as string[], chapterRoles: ['steward'] });
    adapter.transitionMentorshipPair.mockResolvedValue({ id: 'pair-covered', status: 'completed' });
    const container = await openMentorship(false);
    expect(shown(container, 'Outcome for Avery Lake')).toBe(true);
    // Their own pairing as mentee, a mentee they do not cover, and a closed pairing: no control.
    expect(shown(container, 'Outcome for Sam committee member')).toBe(false);
    expect(shown(container, 'Outcome for Riley Stone')).toBe(false);
    expect(shown(container, 'Outcome for Avery Lake Two')).toBe(false);
    // No organization setup appears with it.
    expect(shown(container, 'Create mentorship pair')).toBe(false);
    await press(getExposed(container, 'Complete pairing'));
    expect(adapter.transitionMentorshipPair).toHaveBeenCalledWith(expect.anything(), { pairId: 'pair-covered', status: 'completed', outcome: '' });
  });

  it('keeps a demo visitor\'s outcome editable when closing was practice (#16388)', async () => {
    setPlatform(platform);
    Object.assign(app, { organizationRoles: [] as string[], chapterRoles: ['steward'] });
    adapter.transitionMentorshipPair.mockRejectedValue({ code: '42501', message: 'Practice only', details: null, hint: 'shared-demo-practice-only' });
    const container = await openMentorship(false);
    const outcome = () => getExposed(container, 'Outcome for Avery Lake') as HTMLTextAreaElement;
    await type(outcome(), 'Knows the contract now');
    await press(getExposed(container, 'Complete pairing'));
    expect(outcome().value).toBe('Knows the contract now');
    expect(outcome().readOnly || outcome().disabled).toBe(false);
    expect(container.textContent).toContain('Practice only. The demo did not keep this.');
    expect(container.textContent).not.toContain('You don’t have access');
  });

  it('keeps the control an organization committee member already had', async () => {
    setPlatform(platform);
    const container = await openMentorship(true);
    for (const name of ['Avery Lake', 'Sam committee member', 'Riley Stone']) expect(shown(container, `Outcome for ${name}`)).toBe(true);
    expect(shown(container, 'Outcome for Avery Lake Two')).toBe(false);
  });
});
