// @vitest-environment jsdom
// REQ-UNIONGROUND-STEWARD-ISSUE-TRACKER-20261218 (#14666), slice S3: the
// steward workplace issue tracker in both phone apps.
// The list with status chips and true counts, the worksite filter, the form's
// required reasons beside each field, a refused save that keeps its text with
// Try again, an unknown outcome locked until Check again resends the same key,
// a refused open that says why, the status sheet's closing note, both
// conversions, the hidden grievance reference, and the hold.
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { announceWorkplaceIssueSaved, onWorkplaceIssueSaved } from '../lib/workplaceIssueSaved';
import { workplaceIssueWords } from '../lib/workplaceIssuesCopy';
import { AccessibilityInfo, getExposed, press, render, setPlatform, type as typeInto, type Rendered } from '../testing/reactNativeStandIn';
import { stubSessionWriter } from '../testing/stubSessionWriter';
import { originalLogin, replacementLogin, staffCaseTestSession } from '../testing/staffCaseFixtures';
import { confirmResumeDraftMemberships, syncResumeDraftContext } from '../lib/resumeDraftHolder';
import { harnessApp } from '../testing/retainedDraftHarness';
import { chapterBudgetCopy } from '../lib/chapterBudgetCopy';
import type { MobileChapterMembership } from '../services/supabase';
import palette from '../theme/palette.json';

type RpcResponse = { data: unknown; error: unknown; status?: number };

const port = vi.hoisted(() => ({
  app: undefined as Record<string, unknown> | undefined,
  rpcQueue: new Map<string, (RpcResponse | Promise<RpcResponse>)[]>(),
  calls: [] as { name: string; args: Record<string, unknown> }[],
  push: [] as string[],
  uuid: 0,
  intake: [] as Record<string, unknown>[],
  focused: true,
  focusListeners: new Set<() => void>(),
  moved: vi.fn<(target: unknown) => void>(),
  typeIntake: (_issueID: string) => undefined as void,
  commits: [] as string[],
}));
vi.mock('../components/ScreenKeyboardReveal', async (original) => {
  const actual: typeof import('../components/ScreenKeyboardReveal') = await original();
  const reveal = { reveal: () => undefined, release: () => undefined, bringIntoView: port.moved };
  return { ...actual, useRevealAboveKeyboard: () => reveal };
});

const fakeSupabase = {
  from: () => ({ select: () => ({ eq: async () => ({ data: [], error: null }) }) }),
  rpc: async (name: string, args: Record<string, unknown> = {}) => {
    port.calls.push({ name, args });
    const queue = port.rpcQueue.get(name);
    return queue && queue.length > 0 ? await queue.shift()! : { data: [], error: null, status: 200 };
  },
};

vi.mock('../components/DecisionGuideView', async () => (await import('../testing/decisionGuideStandIn')).decisionGuideViewStandIn);
vi.mock('./DecisionGuideEditor', async () => (await import('../testing/decisionGuideStandIn')).decisionGuideEditorStandIn);
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-crypto', () => ({ randomUUID: () => `key-${++port.uuid}` }));
vi.mock('react-native', async () => {
  const native = await import('../testing/reactNativeStandIn');
  return { ...native, AppState: { currentState: 'active', addEventListener: () => ({ remove: () => undefined }) } };
});
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('../components/BottomSheet', () => ({
  BottomSheet: ({ open, title, children, onClose }: { open: boolean; title: string; children?: React.ReactNode; onClose: () => void }) =>
    (open ? React.createElement('div', { role: 'dialog', 'aria-label': title },
      React.createElement('button', { onClick: onClose }, 'Put the sheet away'), children) : null),
}));
vi.mock('expo-router', () => ({
  useIsFocused: () => React.useSyncExternalStore((changed) => {
    port.focusListeners.add(changed);
    return () => { port.focusListeners.delete(changed); };
  }, () => port.focused),
  useRouter: () => ({ push: (href: string) => { port.push.push(href); } }),
  useLocalSearchParams: () => ({ id: 'issue-1' }),
  Redirect: () => null,
}));
vi.mock('../components/PinnedHeader', () => ({
  PinnedHeaderScreen: ({ title, screenName, children }: { title?: string; screenName?: string; children?: React.ReactNode }) =>
    React.createElement('div', null, React.createElement('h1', null, `${title ?? ''}|${screenName ?? ''}|`), children),
}));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../services/haptics', () => ({ haptics: { success: vi.fn(async () => undefined), select: vi.fn(async () => undefined) } }));
vi.mock('../state/AppProvider', () => ({ useApp: () => port.app! }));
vi.mock('../services/supabase', () => ({
  getSupabaseClient: () => fakeSupabase,
  captureSessionWriter: (session: { user?: { id?: string } } | null) => stubSessionWriter(() => fakeSupabase, session?.user?.id ?? 'steward-a'),
  createCapturedSessionRpcClient: () => fakeSupabase,
}));
vi.mock('./useStaffCaseAccess', () => ({ useStaffCaseAccess: () => ({ access: { capture: () => ({ current: () => true }) } }) }));
vi.mock('../services/staffCaseIntake', async (original) => {
  // Semgrep cannot parse a generic call here (PartialParsing), so type the result instead.
  const actual: typeof import('../services/staffCaseIntake') = await original();
  return { ...actual, searchCaseMemberCandidates: async () => ({ capped: false, rows: [{ id: 'member-3', label: 'Jo King' }] }) };
});
// The grievance intake has its own tests; here it records what the issue hands it.
vi.mock('./StaffCaseIntake', async () => {
  const { defineRetainedSurface, retainedDraftKey, retainedWordsWait, writeRetainedDraft } = await import('../lib/resumeDraftHolder');
  const surface = defineRetainedSurface<string>('intake');
  port.typeIntake = (issueID) => { writeRetainedDraft(retainedDraftKey(port.app as Parameters<typeof retainedDraftKey>[0], surface, issueID, 'chapter'), 'Dock door'); };
  return {
    issueIntakeWaits: (issueID: string) => retainedWordsWait(surface, (item) => item === issueID),
    StaffCaseIntake: (props: Record<string, unknown>) => {
      port.intake.push(props);
      return React.createElement('div', { 'aria-label': 'issue intake' });
    },
  };
});

import { StewardDeskSectionsScreen } from './StewardDeskSectionsScreen';
// The desk loads the section when first opened; load it here so a render settles in a few ticks.
await import('./workplaceIssues/WorkplaceIssuesSection');
import { WorkplaceIssueDetail } from './workplaceIssues/WorkplaceIssueDetail';
import WorkplaceIssueRoute from '../../app/workplace-issue/[id]';
import { resetWorkplaceIssuesRelease, useWorkplaceIssuesReleased, withoutHeldWorkplaceIssues } from './workplaceIssues/workplaceIssuesRelease';
import { useWorkplaceIssuesReleaseRead } from './workplaceIssues/WorkplaceIssuesReleaseProbe';
import { WORKPLACE_ISSUES_COPY } from '../lib/workplaceIssuesCopy';
import { workplaceIssueRefusal } from '../services/workplaceIssues';

const h = React.createElement;
const textOf = (view: Rendered) => view.container.textContent ?? '';

async function flush() {
  for (let round = 0; round < 8; round += 1) {
    await React.act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
  }
}

const membership: MobileChapterMembership = {
  chapterID: 'chapter-a', organizationID: 'org-a', name: 'North Campaign', region: 'North', selected: true, pinned: false,
  lastSelectedAt: '2026-12-16T12:00:00Z', joinedAt: '2026-01-01T00:00:00Z', roles: ['steward'], organizationRoles: [], chapterRoles: ['steward'],
};

const issue = (overrides: Record<string, unknown> = {}) => ({
  id: 'issue-1', chapterId: 'chapter-a', title: 'Loading dock door sticks open', description: 'The north dock door has not closed since Monday.',
  worksiteUnitId: 'unit-1', worksiteName: 'North warehouse', worksiteOther: null, raisedOn: '2026-12-14', status: 'open',
  closingNote: null, closedAt: null, loggedByName: 'Rosa Diaz', loggedByFormer: false, loggedByYou: false,
  membersCount: 2, members: [{ userId: 'member-1', name: 'Ana Lopez' }], caseLinked: false, caseId: null, caseReference: null,
  taskId: null, taskTitle: null, sourceIntakeReportId: null, revision: 3, createdAt: '2026-12-14T15:00:00Z', updatedAt: '2026-12-14T15:00:00Z',
  history: [{ kind: 'logged', fromStatus: null, toStatus: 'open', note: null, at: '2026-12-14T15:00:00Z', actorName: 'Rosa Diaz', actorFormer: false, byYou: false }],
  ...overrides,
});

const page = (issues: unknown[], overrides: Record<string, unknown> = {}) => ({
  chapterId: 'chapter-a', canWrite: true, counts: { open: 3, in_progress: 1, closed: 5 },
  worksites: [{ id: 'unit-1', name: 'North warehouse', kind: 'worksite' }], issues, nextBefore: null, ...overrides,
});

const refusal = (hint: string, code = '42501', message = 'refused'): RpcResponse => ({ data: null, error: { code, message, hint, details: null }, status: 400 });
const lost = (): RpcResponse => ({ data: null, error: { code: '', message: 'TypeError: Failed to fetch', hint: '', details: '' }, status: 0 });

let view: Rendered | null = null;

// The shared signed-in fixture, worn as a chapter Steward.
function setApp(language: 'en' | 'es' = 'en') {
  port.app = {
    ...harnessApp(), memberLanguage: language,
    session: staffCaseTestSession('steward-a'),
    organizationID: 'org-a',
    dashboard: { member: { id: 'steward-a', chapterID: 'chapter-a', language }, cases: [] },
    chapterMemberships: [membership], organizationRoles: [], chapterRoles: ['steward'], authorizedRoles: ['steward'],
    staffRoleChoices: [], chosenStaffRole: null, staffScopeAvailable: true, locked: false, assuranceUnavailable: false,
    sessionRestricted: false, sessionRestrictionPending: false, privacyCovered: false,
    resumeDraftReads: { dashboard: true, memberships: true, staff: true },
    refresh: vi.fn(async () => undefined), refreshing: false,
  };
}

beforeEach(() => {
  setPlatform('ios');
  vi.clearAllMocks();
  port.rpcQueue.clear();
  port.calls.length = 0;
  port.push.length = 0;
  port.intake.length = 0;
  port.focused = true;
  resetWorkplaceIssuesRelease();
  setApp('en');
  // The form's draft holder scope is the app's: person, organization, chapter and roles.
  syncResumeDraftContext({ ...port.app, sessionID: originalLogin } as Parameters<typeof syncResumeDraftContext>[0]);
});

afterEach(async () => {
  if (view) {
    await view.unmount();
    view = null;
  }
  syncResumeDraftContext({ mode: 'signedOut', session: null, organizationID: null, dashboard: null });
});

const callsTo = (name: string) => port.calls.filter((call) => call.name === name).map((call) => call.args);

async function openList() {
  view = await render(h(StewardDeskSectionsScreen, { featureKey: 'steward-workplace-issues' }));
  await flush();
  return view;
}

describe('the workplace issue list on the phone (#14666 S3)', () => {
  it('shows the campaign\'s issues with true counts and filters them by status and worksite', async () => {
    port.rpcQueue.set('list_chapter_workplace_issues', [
      { data: page([issue()]), error: null },
      { data: page([issue()]), error: null },
      { data: page([]), error: null },
    ]);
    const screen = await openList();
    const text = textOf(screen);
    expect(text).toContain('Workplace issues');
    expect(text).toContain('Loading dock door sticks open');
    expect(text).toContain('North warehouse');
    expect(text).toContain('2 workers involved');
    expect(text).toContain('Open');
    expect(callsTo('list_chapter_workplace_issues')[0]).toMatchObject({ p_chapter_id: 'chapter-a', p_status: null, p_worksite_unit_id: null, p_worksite_other: false, p_limit: 25 });
    getExposed(screen.container, 'All · 9');
    await press(getExposed(screen.container, 'Open · 3'));
    await flush();
    expect(callsTo('list_chapter_workplace_issues')[1]).toMatchObject({ p_status: ['open'] });
    await press(getExposed(screen.container, 'Worksite: All worksites'));
    await press(getExposed(screen.container, 'Somewhere else'));
    await flush();
    expect(callsTo('list_chapter_workplace_issues')[2]).toMatchObject({ p_status: ['open'], p_worksite_unit_id: null, p_worksite_other: true });
    expect(textOf(screen)).toContain('No workplace issues match these filters.');
  });

  it('says a campaign with no issues has none yet, and speaks of filters only once one is chosen (#14666)', async () => {
    port.rpcQueue.set('list_chapter_workplace_issues', [{ data: page([]), error: null }, { data: page([]), error: null }]);
    const screen = await openList();
    expect(textOf(screen)).toContain('No workplace issues yet.');
    expect(textOf(screen)).toContain('Log the first one with Log a workplace issue.');
    expect(textOf(screen)).not.toContain('filters');
    await press(getExposed(screen.container, /^Closed/u));
    await flush();
    expect(textOf(screen)).toContain('No workplace issues match these filters.');
    expect(textOf(screen)).not.toContain('No workplace issues yet.');
    for (const key of ['empty', 'emptyBody', 'emptyFiltered', 'emptyFilteredBody']) {
      expect(workplaceIssueWords('es', key), key).not.toBe(workplaceIssueWords('en', key));
    }
    expect(workplaceIssueWords('es', 'empty')).toBe('Todavía no hay asuntos del lugar de trabajo.');
    // The button is named by its own words in both languages.
    for (const language of ['en', 'es']) expect(workplaceIssueWords(language, 'emptyBody')).toContain(workplaceIssueWords(language, 'newIssue'));
  });

  it('opens an issue on its own screen', async () => {
    port.rpcQueue.set('list_chapter_workplace_issues', [{ data: page([issue()]), error: null }]);
    const screen = await openList();
    await press(getExposed(screen.container, 'Loading dock door sticks open, Open'));
    expect(port.push).toEqual(['/workplace-issue/issue-1']);
  });

  it('says why a refused read shows nothing, and offers nothing it would refuse', async () => {
    port.rpcQueue.set('list_chapter_workplace_issues', [refusal('switch_off')]);
    const screen = await openList();
    expect(textOf(screen)).toContain('Workplace issues are not turned on for your organization yet.');
    expect(() => getExposed(screen.container, 'Log a workplace issue')).toThrow();
    expect(() => getExposed(screen.container, 'Try again')).toThrow();
  });

  it('keeps Try again after a failed read and loads on it', async () => {
    port.rpcQueue.set('list_chapter_workplace_issues', [lost(), { data: page([issue()]), error: null }]);
    const screen = await openList();
    expect(textOf(screen)).toContain('The workplace issues could not be loaded.');
    await press(getExposed(screen.container, 'Try again'));
    await flush();
    expect(textOf(screen)).toContain('Loading dock door sticks open');
  });
});

// The list stays mounted under the issue's page, so Back only gives it the focus again.
async function setListFocus(focused: boolean) {
  await React.act(async () => {
    port.focused = focused;
    for (const changed of port.focusListeners) changed();
  });
  await flush();
}

function answerLater() {
  let answer: (response: RpcResponse) => void = () => undefined;
  const response = new Promise<RpcResponse>((resolve) => { answer = resolve; });
  return { response, answer: async (value: RpcResponse) => { answer(value); await flush(); } };
}

describe('the workplace issue list after Back from an issue (#15752)', () => {
  const LIST = 'list_chapter_workplace_issues';
  const many = (from: number, length: number) =>
    Array.from({ length }, (_, index) => issue({ id: `issue-${from + index}`, title: `Broken door in bay ${from + index}` }));
  const cursor = (id: string) => ({ raisedOn: '2026-12-14', id });
  let opened: Rendered | null = null;
  afterEach(async () => { await opened?.unmount(); opened = null; });

  it.each(['en', 'es'] as const)('shows the title that was just saved, with the old rows in place until the list is read again (%s)', async (language) => {
    setApp(language);
    const w = (key: string) => workplaceIssueWords(language, key);
    const reread = answerLater();
    // The edit form reads the worksites for itself between the two reads of the list.
    port.rpcQueue.set(LIST, [{ data: page([issue({ title: 'Broken door in bay 3' })]), error: null }, { data: page([]), error: null }, reread.response]);
    const screen = await openList();
    await press(getExposed(screen.container, `Broken door in bay 3, ${w('status.open')}`));
    await setListFocus(false);
    port.rpcQueue.set('get_chapter_workplace_issue', [{ data: issue({ title: 'Broken door in bay 3' }), error: null }]);
    port.rpcQueue.set('save_chapter_workplace_issue', [{ data: issue({ title: 'Broken door in bay 4', revision: 4 }), error: null }]);
    const detail = await render(h(WorkplaceIssueDetail, { issueID: 'issue-1' }));
    opened = detail;
    await flush();
    await press(getExposed(detail.container, w('editIssue')));
    await flush();
    await typeInto(getExposed(detail.container, w('fieldTitle')), 'Broken door in bay 4');
    await press(getExposed(detail.container, w('save')));
    await flush();
    expect(textOf(detail)).toContain('Broken door in bay 4');
    expect(callsTo('save_chapter_workplace_issue')).toHaveLength(1);
    await detail.unmount();
    opened = null;
    await setListFocus(true);
    expect(callsTo(LIST).map((call) => call.p_limit)).toEqual([25, 1, 25]);
    expect(textOf(screen)).toContain('Broken door in bay 3');
    expect(textOf(screen)).not.toContain(w('loadingBody'));
    await reread.answer({ data: page([issue({ title: 'Broken door in bay 4', revision: 4 })]), error: null });
    expect(textOf(screen)).toContain('Broken door in bay 4');
    expect(textOf(screen)).not.toContain('Broken door in bay 3');
  });

  it('keeps the chosen filters, takes a closed issue off the Open list and corrects the numbers', async () => {
    const left = issue({ id: 'issue-2', title: 'Heat in the packing room' });
    port.rpcQueue.set(LIST, [
      { data: page([issue(), left]), error: null },
      { data: page([issue(), left]), error: null },
      { data: page([left], { counts: { open: 2, in_progress: 1, closed: 6 } }), error: null },
    ]);
    const screen = await openList();
    await press(getExposed(screen.container, 'Open · 3'));
    await flush();
    await setListFocus(false);
    await setListFocus(true);
    expect(callsTo(LIST)).toHaveLength(3);
    expect(callsTo(LIST)[2]).toEqual(callsTo(LIST)[1]);
    expect(textOf(screen)).not.toContain('Loading dock door sticks open');
    expect(textOf(screen)).toContain('Heat in the packing room');
    for (const name of ['All · 9', 'Open · 2', 'In progress · 1', 'Closed · 6']) getExposed(screen.container, name);
  });

  it('never lets a read from before the change replace the newer one', async () => {
    const early = answerLater();
    port.rpcQueue.set(LIST, [
      { data: page([issue({ title: 'Broken door in bay 3' })]), error: null }, early.response,
      { data: page([issue({ title: 'Broken door in bay 4' })], { counts: { open: 2, in_progress: 2, closed: 5 } }), error: null },
    ]);
    const screen = await openList();
    await press(getExposed(screen.container, 'Open · 3'));
    await setListFocus(false);
    await setListFocus(true);
    expect(textOf(screen)).toContain('Broken door in bay 4');
    await early.answer({ data: page([issue({ title: 'Broken door in bay 3' })]), error: null });
    expect(textOf(screen)).toContain('Broken door in bay 4');
    expect(textOf(screen)).not.toContain('Broken door in bay 3');
    getExposed(screen.container, 'In progress · 2');
  });

  it('keeps as many issues as Load more had shown, and drops a page asked for before', async () => {
    const early = answerLater();
    port.rpcQueue.set(LIST, [
      { data: page(many(1, 25), { nextBefore: cursor('issue-25') }), error: null },
      { data: page(many(26, 25), { nextBefore: cursor('issue-50') }), error: null },
      early.response,
      { data: page([issue({ id: 'issue-1', title: 'Broken door by the gate' }), ...many(2, 49)], { nextBefore: cursor('issue-50') }), error: null },
      { data: page(many(51, 2)), error: null },
    ]);
    const screen = await openList();
    await press(getExposed(screen.container, 'Load more'));
    await flush();
    await press(getExposed(screen.container, 'Load more'));
    await setListFocus(false);
    await setListFocus(true);
    expect(callsTo(LIST)[3]).toMatchObject({ p_before: null, p_limit: 50 });
    await early.answer({ data: page([issue({ id: 'issue-99', title: 'From the old page' })]), error: null });
    expect(textOf(screen)).toContain('Broken door by the gate');
    expect(textOf(screen)).toContain('Broken door in bay 50');
    expect(textOf(screen)).not.toContain('From the old page');
    await press(getExposed(screen.container, 'Load more'));
    await flush();
    expect(callsTo(LIST)[4]).toMatchObject({ p_before: cursor('issue-50'), p_limit: 25 });
    expect(textOf(screen)).toContain('Broken door in bay 52');
    // Another filter starts with one page again, and the server takes no more than 100.
    port.rpcQueue.set(LIST, [{ data: page(many(1, 101)), error: null }, { data: page(many(1, 100)), error: null }]);
    await press(getExposed(screen.container, 'Open · 3'));
    await flush();
    expect(callsTo(LIST)[5]).toMatchObject({ p_limit: 25 });
    await setListFocus(false);
    await setListFocus(true);
    expect(callsTo(LIST)[6]).toMatchObject({ p_status: ['open'], p_limit: 100 });
  });

  const answered = (data: unknown): RpcResponse => ({ data, error: null });
  const redraw = async () => { await view!.rerender(h(StewardDeskSectionsScreen, { featureKey: 'steward-workplace-issues' })); await flush(); };

  it('a cover while away empties the list, drops the read, and uncovering reads the same depth', async () => {
    port.rpcQueue.set(LIST, [answered(page(many(1, 25), { nextBefore: { raisedOn: '2026-12-14', id: 'issue-25' } })), answered(page(many(26, 25)))]);
    const screen = await openList();
    await press(getExposed(screen.container, 'Load more')); await flush();
    const early = answerLater();
    port.rpcQueue.set(LIST, [early.response, answered(page(many(1, 50))), answered(page(many(1, 50)))]);
    await setListFocus(false); await setListFocus(true); await setListFocus(false);
    port.app = { ...port.app!, privacyCovered: true }; await redraw();
    expect(textOf(screen)).not.toContain('Broken door in bay');
    await setListFocus(true);
    expect(textOf(screen)).not.toContain('Broken door in bay');
    await early.answer(answered(page([issue({ title: 'Under the cover' })])));
    expect(callsTo(LIST)).toHaveLength(3);
    port.app = { ...port.app!, privacyCovered: false }; await redraw();
    expect(callsTo(LIST)).toHaveLength(4);
    expect(callsTo(LIST)[3]).toMatchObject({ p_limit: 50 });
    expect(textOf(screen)).not.toContain('Under the cover');
    expect(textOf(screen)).toContain('Broken door in bay 50');
  });

  // Save pressed, the sheet put away and Back before the answer: the list has
  // read before the save landed, so it reads once more when the answer comes.
  it.each<'en' | 'es'>(['en', 'es'])('reads again when a save answers after Back, and shows the saved title (%s)', async (language) => {
    setApp(language);
    const w = (key: string) => workplaceIssueWords(language, key);
    const before = { data: page([issue({ title: 'Broken door in bay 3' })]), error: null };
    const slow = answerLater();
    port.rpcQueue.set(LIST, [before, before, before, { data: page([issue({ title: 'Broken door in bay 4', revision: 4 })]), error: null }]);
    const screen = await openList();
    await setListFocus(false);
    port.rpcQueue.set('get_chapter_workplace_issue', [{ data: issue({ title: 'Broken door in bay 3' }), error: null }]);
    port.rpcQueue.set('save_chapter_workplace_issue', [slow.response]);
    const detail = await render(h(WorkplaceIssueDetail, { issueID: 'issue-1' }));
    opened = detail;
    await flush();
    await press(getExposed(detail.container, w('editIssue')));
    await flush();
    await typeInto(getExposed(detail.container, w('fieldTitle')), 'Broken door in bay 4');
    await press(getExposed(detail.container, w('save')));
    await flush();
    await press(getExposed(detail.container, 'Put the sheet away'));
    await detail.unmount();
    opened = null;
    await setListFocus(true);
    expect(textOf(screen)).toContain('Broken door in bay 3');
    expect(callsTo(LIST)).toHaveLength(3);
    await slow.answer({ data: issue({ title: 'Broken door in bay 4', revision: 4 }), error: null });
    expect(callsTo(LIST)).toHaveLength(4);
    expect(textOf(screen)).toContain('Broken door in bay 4');
    expect(textOf(screen)).not.toContain('Broken door in bay 3');
  });

  it.each<[string, RpcResponse, number]>([
    ['is saved', { data: issue({ status: 'in_progress', revision: 4 }), error: null }, 3],
    ['gets no answer and may have landed', lost(), 3],
    ['is refused, so nothing changed', refusal('mfa'), 2],
  ])('after Back, a status change that %s', async (_name, response, reads) => {
    const slow = answerLater();
    port.rpcQueue.set(LIST, [
      { data: page([issue()]), error: null }, { data: page([issue()]), error: null },
      { data: page([issue({ status: 'in_progress', revision: 4 })], { counts: { open: 2, in_progress: 2, closed: 5 } }), error: null },
    ]);
    const screen = await openList();
    await setListFocus(false);
    port.rpcQueue.set('get_chapter_workplace_issue', [{ data: issue(), error: null }, { data: issue(), error: null }]);
    port.rpcQueue.set('set_chapter_workplace_issue_status', [slow.response]);
    const detail = await render(h(WorkplaceIssueDetail, { issueID: 'issue-1' }));
    opened = detail;
    await flush();
    await press(getExposed(detail.container, 'Change status'));
    await press(getExposed(detail.container, 'Mark in progress'));
    await detail.unmount();
    opened = null;
    await setListFocus(true);
    await slow.answer(response);
    expect(callsTo(LIST)).toHaveLength(reads);
    getExposed(screen.container, reads === 3 ? 'In progress · 2' : 'In progress · 1');
  });

  it('shows a new issue that was saved after its sheet was put away', async () => {
    const slow = answerLater();
    port.rpcQueue.set(LIST, [{ data: page([]), error: null }, { data: page([issue({ title: 'Heat in the packing room' })]), error: null }]);
    const screen = await openList();
    await press(getExposed(screen.container, 'Log a workplace issue'));
    await flush();
    await fillForm(screen);
    port.rpcQueue.set('save_chapter_workplace_issue', [slow.response]);
    await press(getExposed(screen.container, 'Save issue'));
    await press(getExposed(screen.container, 'Put the sheet away'));
    await slow.answer({ data: issue({ title: 'Heat in the packing room' }), error: null });
    expect(callsTo(LIST)).toHaveLength(2);
    expect(textOf(screen)).toContain('Heat in the packing room');
    expect(port.push).toEqual([]);
  });

  it('a save that answers while its issue is still open, or under a cover, starts no read of its own', async () => {
    port.rpcQueue.set(LIST, [answered(page([issue()])), answered(page([issue()]))]);
    await openList();
    await setListFocus(false);
    await React.act(async () => { announceWorkplaceIssueSaved(); });
    expect(callsTo(LIST)).toHaveLength(1);
    await setListFocus(true);
    expect(callsTo(LIST)).toHaveLength(2);
    port.app = { ...port.app!, privacyCovered: true }; await redraw();
    await React.act(async () => { announceWorkplaceIssueSaved(); });
    expect(callsTo(LIST)).toHaveLength(2);
  });

  it('keeps the rows with Try again when that read fails, and takes them away when it is refused', async () => {
    port.rpcQueue.set(LIST, [{ data: page([issue()]), error: null }, lost(), refusal('other_chapter')]);
    const screen = await openList();
    await setListFocus(false);
    await setListFocus(true);
    expect(textOf(screen)).toContain('The workplace issues could not be loaded.');
    expect(textOf(screen)).toContain('Loading dock door sticks open');
    getExposed(screen.container, 'Try again');
    await setListFocus(false);
    await setListFocus(true);
    expect(textOf(screen)).not.toContain('Loading dock door sticks open');
    expect(textOf(screen)).toContain('Only committee members and staff who cover this campaign can open its workplace issues.');
  });
});

async function fillForm(screen: Rendered) {
  await typeInto(getExposed(screen.container, 'Title'), 'Heat in the packing room');
  await typeInto(getExposed(screen.container, 'What happened'), 'The fans were off all shift.');
  await press(getExposed(screen.container, 'North warehouse'));
  await typeInto(getExposed(screen.container, 'Date raised'), '2026-12-15');
  await flush();
}

describe('logging a workplace issue (#14666 S3, feedback rules)', () => {
  it('explains each required field beside it and sends nothing', async () => {
    port.rpcQueue.set('list_chapter_workplace_issues', [{ data: page([]), error: null }]);
    const screen = await openList();
    await press(getExposed(screen.container, 'Log a workplace issue'));
    await flush();
    await press(getExposed(screen.container, 'Save issue'));
    await flush();
    const text = textOf(screen);
    expect(text).toContain('Add a title so other committee members can find it.');
    expect(text).toContain('Describe the issue so the next committee member knows what happened.');
    expect(text).toContain('Choose where the issue is, or type the place under Somewhere else.');
    expect(text).toContain('Choose the day the issue was raised.');
    expect(callsTo('save_chapter_workplace_issue')).toHaveLength(0);
  });

  it('keeps the text after a refused save, says why and saves on Try again', async () => {
    port.rpcQueue.set('list_chapter_workplace_issues', [{ data: page([]), error: null }, { data: page([issue()]), error: null }]);
    port.rpcQueue.set('save_chapter_workplace_issue', [
      refusal('raised_on', '22023', 'workplace issue date invalid'),
      { data: issue({ id: 'issue-9', title: 'Heat in the packing room' }), error: null },
    ]);
    const screen = await openList();
    await press(getExposed(screen.container, 'Log a workplace issue'));
    await flush();
    await fillForm(screen);
    await press(getExposed(screen.container, 'Save issue'));
    await flush();
    expect(textOf(screen)).toContain('Check the fields above: the issue was not saved.');
    expect((getExposed(screen.container, 'Title') as HTMLInputElement).value).toBe('Heat in the packing room');
    const [first] = callsTo('save_chapter_workplace_issue');
    expect(first).toMatchObject({
      p_issue_id: null, p_members: [], p_expected_revision: null,
      p_fields: { chapterId: 'chapter-a', title: 'Heat in the packing room', description: 'The fans were off all shift.', worksiteUnitId: 'unit-1', worksiteOther: null, raisedOn: '2026-12-15' },
    });
    await press(getExposed(screen.container, 'Try again'));
    await flush();
    expect(callsTo('save_chapter_workplace_issue')).toHaveLength(2);
    expect(port.push).toEqual(['/workplace-issue/issue-9']);
  });

  it('locks an unconfirmed save until Check again resends the same key', async () => {
    port.rpcQueue.set('list_chapter_workplace_issues', [{ data: page([]), error: null }, { data: page([issue()]), error: null }]);
    port.rpcQueue.set('save_chapter_workplace_issue', [lost(), { data: issue({ id: 'issue-9' }), error: null }]);
    const screen = await openList();
    await press(getExposed(screen.container, 'Log a workplace issue'));
    await flush();
    await fillForm(screen);
    await press(getExposed(screen.container, 'Save issue'));
    await flush();
    expect(textOf(screen)).toContain('We could not confirm the issue was saved');
    expect(() => getExposed(screen.container, 'Save issue')).toThrow();
    await press(getExposed(screen.container, 'Check again'));
    await flush();
    const saves = callsTo('save_chapter_workplace_issue');
    expect(saves).toHaveLength(2);
    expect(saves[1]!.p_idempotency_key).toBe(saves[0]!.p_idempotency_key);
    expect(port.push).toEqual(['/workplace-issue/issue-9']);
  });
});

// #16739: what was read in a staff role is on screen only while that role is held, in that place.
const onBoth: ['ios' | 'android', 'en' | 'es'][] = [['ios', 'en'], ['ios', 'es'], ['android', 'en'], ['android', 'es']];
describe.each(onBoth)('the workplace issue page after access ended, on %s in %s', (platform, language) => {
  const w = (key: string) => workplaceIssueWords(language, key);
  const erased = chapterBudgetCopy(language).discardBody;
  const TITLE = 'Dock door hit Ana Lopez';
  const secrets = [TITLE, 'The north dock door', 'North warehouse', 'Ana Lopez', 'Rosa Diaz', 'Fixed with Ana'];
  const whole = (more: Record<string, unknown> = {}) => issue({ title: TITLE, status: 'closed', closingNote: 'Fixed with Ana.', ...more });
  const reads = (...answers: (RpcResponse | Promise<RpcResponse>)[]) => port.rpcQueue.set('get_chapter_workplace_issue', answers);
  const held = (roles: string[], picked = roles[0]) => ({
    authorizedRoles: roles.length > 1 ? [picked] : roles, chapterRoles: roles.length > 1 ? [picked] : roles,
    staffRoleChoices: roles.length > 1 ? roles : [], chosenStaffRole: roles.length > 1 ? picked : null,
  });
  const unread = { dashboard: false, memberships: false, staff: false };
  const allRead = { dashboard: true, memberships: true, staff: true };
  const placed = (chapterID: string, organizationID = 'org-a') => ({ confirmedMembershipScope: [{ chapterID, organizationID }],
    chapterMemberships: [{ ...membership, chapterID, organizationID }], organizationID, dashboard: { member: { id: 'steward-a', chapterID, language }, cases: [] } });
  const wear = (app: Record<string, unknown>) => {
    port.app = { ...port.app, ...app };
    syncResumeDraftContext({ ...port.app, sessionID: originalLogin } as Parameters<typeof syncResumeDraftContext>[0]);
  };
  // What a person can read after every single commit below the app, also one that draws the issue alone and not the
  // route: the bar's name and the page leave together or they do not, which a look after the effects cannot tell.
  const draw = () => h(React.Profiler, { id: 'page', onRender: () => { if (view) port.commits.push(textOf(view)); } }, h(WorkplaceIssueRoute));
  // One change of the app's state, and every commit it leads to.
  const become = async (app: Record<string, unknown>) => { wear(app); port.commits.length = 0; await view!.rerender(draw()); await flush(); };
  const open = async (roles: string[], response: RpcResponse = { data: whole(), error: null }) => {
    wear({ ...placed('chapter-a'), ...held(roles) }); reads(response);
    view = await render(draw());
    await flush();
    expect(textOf(view)).toContain(`${TITLE}|${TITLE}|`);
  };
  const offScreen = () => {
    expect(port.commits.length).toBeGreaterThan(0);
    for (const commit of port.commits) for (const words of secrets) expect(commit).not.toContain(words);
    offScreenNow();
  };
  const offScreenNow = () => {
    for (const words of secrets) expect(textOf(view!)).not.toContain(words);
    expect(view!.container.querySelector('[role="dialog"]')).toBeNull();
    expect(textOf(view!)).toContain(w('refused.other_chapter'));
  };
  const allThere = () => { for (const text of [...port.commits, textOf(view!)]) for (const words of secrets) expect(text).toContain(words); };
  beforeEach(() => { setApp(language); setPlatform(platform); port.commits.length = 0; });

  it.each([[['steward'], []], [['coordinator'], ['steward']], [['steward', 'coordinator'], ['steward']]])('takes the page and the name in the top bar off in one commit when %j becomes %j, says so and reads again', async (before, after) => {
    await open(before);
    for (const words of secrets) expect(textOf(view!)).toContain(words);
    await press(getExposed(view!.container, w('changeStatus')));
    reads(new Promise<RpcResponse>(() => undefined));
    await become(held(after));
    offScreen();
    expect(callsTo('get_chapter_workplace_issue')).toHaveLength(2);
    expect(textOf(view!)).not.toContain(erased);
  });

  // The app publishes a confirmed move first, and reads the new place's workspace and roles after it.
  it.each([['chapter', 'chapter-b', 'org-a'], ['union', 'chapter-c', 'org-b']])('takes them off in one commit after a confirmed move to another %s, before the new roles are read and when that read fails', async (_place, chapter, organization) => {
    await open(['steward']);
    await press(getExposed(view!.container, w('changeStatus')));
    reads(lost(), lost(), lost());
    await become({ ...placed(chapter, organization), ...held([]), dashboard: null, resumeDraftReads: unread });
    offScreen();
    // The new workspace could not be read: the app stays as it is, and so does the page.
    await become({ refreshing: false });
    offScreen();
    await become({ ...placed(chapter, organization), ...held(['steward']), resumeDraftReads: allRead });
    offScreen();
  });

  // The staff read, the memberships and the dashboard are proven apart. A staff answer counts by itself.
  const staffOnly = { dashboard: true, memberships: false, staff: true };
  it.each(['from its opening on', 'after a full answer'])('goes by the staff answer alone when the memberships could not be confirmed (%s)', async (when) => {
    if (when === 'from its opening on') port.app = { ...port.app, resumeDraftReads: staffOnly };
    await open(['steward', 'coordinator']);
    // The same roles in such an answer keep the page, and nothing is read again.
    await become({ resumeDraftReads: staffOnly });
    allThere();
    expect(callsTo('get_chapter_workplace_issue')).toHaveLength(1);
    reads(lost());
    await become({ ...held([]), resumeDraftReads: staffOnly });
    offScreen();
  });

  it('takes the name in the top bar and the page off in one commit when the server refuses the issue itself', async () => {
    await open(['steward']);
    reads(new Promise<RpcResponse>(() => undefined), refusal('other_chapter'));
    // Back from the background with the same role in the same place: the issue is read again, and refused.
    await become({ mode: 'booting' });
    await become({ mode: 'authenticated' });
    expect(port.commits.length).toBeGreaterThan(0);
    for (const commit of port.commits) expect(commit.includes(`${TITLE}|`), commit).toBe(commit.includes('The north dock door'));
    offScreenNow();
  });

  // When the server refuses the issue the page starts over, so an old answer has
  // nowhere to appear. A save is pressed first, a newer read is refused, and then the save's answer arrives.
  const presses: [string, string, () => Promise<unknown>][] = [
    ['an update', 'add_chapter_workplace_issue_update', async () => {
      await typeInto(getExposed(view!.container, w('addUpdate')), 'Parts are ordered.');
      await press(getExposed(view!.container, w('postUpdate')));
    }],
    ['a change of status', 'set_chapter_workplace_issue_status', async () => {
      await press(getExposed(view!.container, w('changeStatus')));
      await press(getExposed(view!.container, w('markInProgress')));
    }],
    ['a new task', 'convert_chapter_workplace_issue_to_task', async () => {
      await press(getExposed(view!.container, w('toTask')));
      await press(getExposed(view!.container, w('makeTask')));
    }],
    ['an edit', 'save_chapter_workplace_issue', async () => {
      port.rpcQueue.set('list_chapter_workplace_issues', [{ data: page([]), error: null }]);
      await press(getExposed(view!.container, w('editIssue')));
      await flush();
      await typeInto(getExposed(view!.container, w('fieldTitle')), 'Loading dock, second door');
      await press(getExposed(view!.container, w('save')));
    }],
  ];
  const back = async () => { await become({ mode: 'booting' }); port.commits.length = 0; await become({ mode: 'authenticated' }); };
  const open2 = { data: whole({ status: 'open', closingNote: null }), error: null };
  it.each(presses)('is not brought back by the answer to %s pressed before the server refused the issue', async (_what, rpc, act) => {
    await open(['steward'], open2);
    let answer!: (response: RpcResponse) => void;
    port.rpcQueue.set(rpc, [new Promise<RpcResponse>((resolve) => { answer = resolve; })]);
    await act();
    await flush();
    expect(callsTo(rpc)).toHaveLength(1);
    reads(refusal('other_chapter'), refusal('other_chapter'));
    await back();
    offScreenNow();
    const asked = callsTo('get_chapter_workplace_issue').length;
    port.commits.length = 0;
    await React.act(async () => { answer({ data: whole({ status: 'in_progress', closingNote: null, revision: 4 }), error: null }); });
    await flush();
    for (const commit of port.commits) for (const words of secrets) expect(commit).not.toContain(words);
    offScreenNow();
    // It shows the reason and does not go on asking by itself.
    expect(callsTo('get_chapter_workplace_issue')).toHaveLength(asked);
    // What the server allows later comes from a new read.
    reads(open2);
    await press(getExposed(view!.container, w('tryAgain')));
    await flush();
    expect(textOf(view!)).toContain(TITLE);
  });

  // The editor and the grievance form read the issue themselves after their save.
  it.each(['a save refused as changed', 'a check after a lost answer', 'an issue made from it'])('is not brought back by the read of %s', async (what) => {
    await open(['steward'], open2);
    let answer!: (response: RpcResponse) => void;
    const slow = new Promise<RpcResponse>((resolve) => { answer = resolve; });
    if (what === 'an issue made from it') {
      await press(getExposed(view!.container, w('toCase')));
      const late = (port.intake.at(-1) as { fromIssue: { onConverted: () => void } }).fromIssue.onConverted;
      reads(refusal('other_chapter'), refusal('other_chapter'));
      await back();
      reads(open2);
      await React.act(async () => { late(); });
      await flush();
      offScreenNow();
      return;
    }
    // Their own read is out while the page's newer one is refused.
    const lostFirst = what === 'a check after a lost answer';
    port.rpcQueue.set('save_chapter_workplace_issue', [lostFirst ? lost() : refusal('changed', 'PT409')]);
    if (!lostFirst) reads(slow, refusal('other_chapter'), refusal('other_chapter'));
    await presses[3]![2]();
    await flush();
    if (lostFirst) {
      reads(slow, refusal('other_chapter'), refusal('other_chapter'));
      await press(getExposed(view!.container, w('checkAgain')));
    }
    await flush();
    await back();
    offScreenNow();
    await React.act(async () => { answer({ data: whole({ status: 'open', closingNote: null, revision: 5, description: 'Changed by somebody else.' }), error: null }); });
    await flush();
    offScreenNow();
  });

  // December 30, 2026 (8:46 PM ET): a save that is refused for a lasting reason starts the page over with the
  // reason, as a refused read does. The first group ends the page; the second stays on the form with the words.
  const LASTING: [string, RpcResponse, string][] = [
    ['no access', refusal('other_chapter'), 'refused.other_chapter'],
    ['no access without a hint', refusal(''), 'refused.other_chapter'],
    ['not found', refusal('not_found', 'P0002'), 'refused.not_found'],
    ['the tracker switched off', refusal('switch_off'), 'refused.switch_off'],
    ['a server without the tracker', refusal('', 'PGRST202'), 'refused.switch_off'],
    ['signed out', refusal('auth', '28000'), 'refused.auth'],
    ['the second step missing', refusal('mfa'), 'refused.mfa'],
  ];
  const STAYS: [string, RpcResponse, string][] = [
    ["another campaign is open", refusal('other_chapter', '22023'), 'refused.task_chapter'],
    ['changed meanwhile', refusal('', 'PT409'), 'refused.changed'],
    ['already a task or issue', refusal('already_converted', '22023'), 'refused.already_converted'],
    ['closed', refusal('closed', '22023'), 'refused.closed'],
    ['a wrong field', refusal('note', '22023'), 'refused.fields'],
    ['demo practice', refusal('shared-demo-practice-only'), 'practice'],
    ['a save the server does not know', lost(), ''],
    ['the PIN sign-in', refusal('', '42501', 'step-up required'), 'refused.other_chapter'],
  ];
  const saves = presses.flatMap(([what, rpc, act]) => LASTING.map(([why, response, key]) => ({ what, rpc, act, why, response, key })));
  const kept = presses.flatMap(([what, rpc, act]) => STAYS.map(([why, response, key]) => ({ what, rpc, act, why, response, key })));
  const issueReads = () => callsTo('get_chapter_workplace_issue').length;
  const gone = (key: string) => {
    expect(port.commits.length).toBeGreaterThan(0);
    // The bar's name and the page in one drawing: no commit after the refusal shows a part of the issue.
    const first = port.commits.findIndex((commit) => !commit.includes('The north dock door'));
    expect(first).toBeGreaterThanOrEqual(0);
    for (const text of [...port.commits.slice(first), textOf(view!)]) for (const words of secrets.slice(0, 5)) expect(text).not.toContain(words);
    expect(view!.container.querySelector('[role="dialog"]')).toBeNull();
    expect(textOf(view!)).toContain(w(key));
  };

  it.each(saves)('starts over with the reason when $what is refused: $why', async ({ rpc, act, response, key }) => {
    await open(['steward'], open2);
    let answer!: (value: RpcResponse) => void;
    port.rpcQueue.set(rpc, [new Promise<RpcResponse>((resolve) => { answer = resolve; })]);
    await act();
    await flush();
    expect(textOf(view!)).toContain(TITLE);
    reads(open2);
    port.commits.length = 0;
    await React.act(async () => { answer(response); });
    await flush();
    gone(key);
    // Cleared before any other read, sent once, and nothing is asked again by itself.
    expect(issueReads()).toBe(1);
    expect(callsTo(rpc)).toHaveLength(1);
    // It comes back from a new read only: Try again where the reason has one, and the return to the app.
    if (key !== 'refused.not_found' && key !== 'refused.switch_off') { await press(getExposed(view!.container, w('tryAgain'))); await flush(); }
    else await back();
    expect(textOf(view!)).toContain(TITLE);
    expect(callsTo(rpc)).toHaveLength(1);
  });

  it.each(kept)('keeps the form and the words when $what is refused: $why', async ({ what, rpc, act, why, response, key }) => {
    await open(['steward'], open2);
    port.rpcQueue.set(rpc, [response]);
    reads(open2);
    await act();
    await flush();
    expect(textOf(view!)).toContain(`${TITLE}|${TITLE}|`);
    if (key) expect(textOf(view!)).toContain(w(key));
    if (why === 'the PIN sign-in') expect(issueReads()).toBe(1);
    const field = { 'an update': 'addUpdate', 'an edit': 'fieldTitle' }[what];
    if (field) expect((getExposed(view!.container, w(field)) as HTMLInputElement).value).toBe(what === 'an update' ? 'Parts are ordered.' : 'Loading dock, second door');
    else expect(view!.container.querySelector('[role="dialog"]')).not.toBeNull();
    expect(callsTo(rpc)).toHaveLength(1);
  });

  it.each<[string, number, string, string]>([['an update', 0, 'addUpdate', 'Parts are ordered.'], ['an edit', 3, 'fieldTitle', 'Loading dock, second door']])('has the words of %s again when the server lets the issue be read again', async (_what, index, field, words) => {
    await open(['steward'], open2);
    port.rpcQueue.set(presses[index]![1], [refusal('other_chapter')]);
    await presses[index]![2]();
    await flush();
    offScreenNow();
    expect(textOf(view!)).not.toContain(erased);
    reads(open2);
    port.rpcQueue.set('list_chapter_workplace_issues', [{ data: page([]), error: null }]);
    await press(getExposed(view!.container, w('tryAgain')));
    await flush();
    if (index === 3) { await press(getExposed(view!.container, w('editIssue'))); await flush(); }
    expect((getExposed(view!.container, w(field)) as HTMLInputElement).value).toBe(words);
  });

  // The edit form reads by itself, too: the worksites when it opens, and the issue after "changed" and at Check again.
  it.each(['the worksites', 'the issue after a change', 'the issue at Check again'])('starts over when the edit form is refused %s', async (which) => {
    await open(['steward'], open2);
    if (which === 'the worksites') {
      port.rpcQueue.set('list_chapter_workplace_issues', [refusal('other_chapter')]);
      port.commits.length = 0;
      await press(getExposed(view!.container, w('editIssue')));
    } else {
      port.rpcQueue.set('save_chapter_workplace_issue', [which === 'the issue at Check again' ? lost() : refusal('', 'PT409')]);
      if (which === 'the issue after a change') reads(refusal('other_chapter'));
      port.commits.length = 0;
      await presses[3]![2]();
      await flush();
      if (which === 'the issue at Check again') {
        expect(textOf(view!)).toContain(w('unconfirmed'));
        reads(refusal('other_chapter'));
        port.commits.length = 0;
        await press(getExposed(view!.container, w('checkAgain')));
      }
    }
    await flush();
    gone('refused.other_chapter');
    expect(callsTo('save_chapter_workplace_issue')).toHaveLength(which === 'the worksites' ? 0 : 1);
  });

  // The grievance form keeps no exact reason: the page reads the issue once and that answer decides.
  const refuseGrievance = async () => {
    await press(getExposed(view!.container, w('toCase')));
    const { fromIssue } = port.intake.at(-1) as { fromIssue: { onRefused: () => void } };
    port.commits.length = 0;
    await React.act(async () => { fromIssue.onRefused(); });
    await flush();
  };
  it.each(LASTING)('starts over after a refused issue when the read says: %s', async (_why, response, key) => {
    await open(['steward'], open2);
    reads(response, open2);
    await refuseGrievance();
    gone(key);
    expect(issueReads()).toBe(2);
  });
  it.each([['the issue can still be read', open2], ['the read fails', lost()]])('keeps the issue form after a refusal when %s', async (_why, response) => {
    await open(['steward'], open2);
    reads(response);
    await refuseGrievance();
    expect(textOf(view!)).toContain(`${TITLE}|${TITLE}|`);
    expect(view!.container.querySelector('[aria-label="issue intake"]')).not.toBeNull();
    expect(issueReads()).toBe(2);
  });

  // A page that is gone starts no read, whatever its last save is told.
  const lateAnswers: [string, RpcResponse][] = [['changed', refusal('', 'PT409')], ['no answer', lost()], ['already made', refusal('already_converted', '22023')], ['no access', refusal('other_chapter')]];
  const gonePage = presses.slice(0, 3).flatMap(([what, rpc, act]) => lateAnswers
    .map(([why, response]) => ({ what, rpc, act, why, response })));
  it.each(gonePage)('starts no read when $what ends after the page is gone: $why', async ({ rpc, act, response }) => {
    await open(['steward'], open2);
    let answer!: (value: RpcResponse) => void;
    port.rpcQueue.set(rpc, [new Promise<RpcResponse>((resolve) => { answer = resolve; })]);
    await act();
    await view!.unmount();
    view = null;
    await React.act(async () => { answer(response); });
    await flush();
    expect(issueReads()).toBe(1);
    expect(callsTo(rpc)).toHaveLength(1);
  });
  it('starts no read for an issue refused after the page is gone', async () => {
    await open(['steward'], open2);
    await press(getExposed(view!.container, w('toCase')));
    const { fromIssue } = port.intake.at(-1) as { fromIssue: { onRefused: () => void; onConverted: () => void } };
    await view!.unmount();
    view = null;
    await React.act(async () => { fromIssue.onRefused(); fromIssue.onConverted(); });
    await flush();
    expect(issueReads()).toBe(1);
  });

  it.each(presses)('is not brought back by a read that was on its way when %s was refused', async (_what, rpc, act) => {
    await open(['steward'], open2);
    let answer!: (value: RpcResponse) => void;
    let late!: (value: RpcResponse) => void;
    port.rpcQueue.set(rpc, [new Promise<RpcResponse>((resolve) => { answer = resolve; })]);
    await act();
    await flush();
    reads(new Promise<RpcResponse>((resolve) => { late = resolve; }));
    await back();
    await React.act(async () => { answer(refusal('other_chapter')); });
    await flush();
    offScreenNow();
    await React.act(async () => { late(open2); });
    await flush();
    offScreenNow();
  });

  it('starts over for another sign-in of the same person', async () => {
    await open(['steward']);
    reads(new Promise<RpcResponse>(() => undefined));
    await become({ session: staffCaseTestSession('steward-a', replacementLogin) });
    for (const commit of port.commits) for (const words of secrets) expect(commit).not.toContain(words);
    expect(textOf(view!)).toContain(w('detailLoading'));
  });

  it('keeps the page through an ordinary session check in the same place, also when it cannot be read again', async () => {
    await open(['steward', 'coordinator']);
    reads(lost(), lost(), lost(), lost());
    // As the app does it: covered and cleared, signed in with nothing read yet, then everything as before.
    await become({ mode: 'booting', dashboard: null, organizationID: null, chapterMemberships: [], ...held([]), resumeDraftReads: unread });
    allThere();
    await become({ mode: 'authenticated' });
    allThere();
    await become({ ...placed('chapter-a'), ...held(['steward', 'coordinator']), resumeDraftReads: allRead });
    allThere();
    expect(textOf(view!)).not.toContain(w('refused.other_chapter'));
    // Another role is only picked, and the roles cannot be read: nothing has ended.
    await become(held(['steward', 'coordinator'], 'coordinator'));
    allThere();
    await become({ ...held([]), resumeDraftReads: { ...allRead, staff: false } });
    allThere();
  });

  it('stays off through failed reads, and a refusal says why', async () => {
    await open(['steward']);
    reads(lost(), lost(), refusal('other_chapter'));
    await become(held([]));
    offScreen();
    expect(textOf(view!)).toContain(w('detailFailed'));
    for (let again = 0; again < 2; again += 1) { await press(getExposed(view!.container, w('tryAgain'))); await flush(); offScreen(); }
    expect(callsTo('get_chapter_workplace_issue')).toHaveLength(4);
  });

  it('gives back what the role that is left allows, from a new read only', async () => {
    await open(['coordinator', 'steward']);
    reads({ data: whole({ title: 'Dock door', members: [], closingNote: null }), error: null });
    await become(held(['steward']));
    expect(textOf(view!)).toContain('Dock door|Dock door|');
    for (const words of [TITLE, 'Ana Lopez', 'Fixed with Ana', w('refused.other_chapter')]) expect(textOf(view!)).not.toContain(words);
  });

  it('is not brought back by an answer that was on its way', async () => {
    await open(['steward'], { data: whole({ status: 'open', closingNote: null }), error: null });
    let answer!: (response: RpcResponse) => void;
    port.rpcQueue.set('add_chapter_workplace_issue_update', [new Promise<RpcResponse>((resolve) => { answer = resolve; })]);
    await typeInto(getExposed(view!.container, w('addUpdate')), 'Parts are ordered.');
    await press(getExposed(view!.container, w('postUpdate')));
    reads(lost());
    await become(held([]));
    offScreen();
    await React.act(async () => { answer({ data: whole(), error: null }); });
    await flush();
    offScreen();
    expect(textOf(view!)).toContain(erased);
  });

  const still = { data: whole({ status: 'open', closingNote: null }), error: null };
  const typeUpdate = () => typeInto(getExposed(view!.container, w('addUpdate')), 'Parts are ordered.');

  it('says so after a confirmed move, too, when nothing of the new place could be read', async () => {
    await open(['steward'], still);
    await typeUpdate();
    reads(lost(), lost());
    // As the app does it: the holder hears of the move first, then the page is told, and the new reads fail.
    confirmResumeDraftMemberships('steward-a', [{ chapterID: 'chapter-b', organizationID: 'org-a', selected: true }]);
    await become({ ...placed('chapter-b'), ...held([]), dashboard: null, resumeDraftReads: unread });
    offScreen();
    expect(textOf(view!)).toContain(erased);
  });

  it('says nothing of erased words when a role ended that left them, or when they were saved', async () => {
    const three = ['steward', 'coordinator', 'advisor'];
    await open(three, still);
    await typeUpdate();
    reads(still, still);
    await become(held(['steward', 'coordinator']));
    expect(callsTo('get_chapter_workplace_issue')).toHaveLength(2);
    expect((getExposed(view!.container, w('addUpdate')) as HTMLInputElement).value).toBe('Parts are ordered.');
    expect(textOf(view!)).not.toContain(erased);
    port.rpcQueue.set('add_chapter_workplace_issue_update', [still]);
    await press(getExposed(view!.container, w('postUpdate')));
    await flush();
    await become(held(['steward']));
    expect(textOf(view!)).toContain(TITLE);
    expect(textOf(view!)).not.toContain(erased);
  });

  it.each(['an update', 'an edit', 'an issue'])('says that unsent words were erased, also after the issue could be read again (%s)', async (kind) => {
    await open(['coordinator', 'steward'], still);
    if (kind === 'an update') await typeUpdate();
    else if (kind === 'an edit') {
      port.rpcQueue.set('list_chapter_workplace_issues', [{ data: page([]), error: null }]);
      await press(getExposed(view!.container, w('editIssue')));
      await flush();
      await typeInto(getExposed(view!.container, w('fieldTitle')), 'Loading dock, second door');
    } else port.typeIntake('issue-1');
    await become({});
    expect(textOf(view!)).not.toContain(erased);
    reads(still);
    await become(held(['steward']));
    expect(textOf(view!)).toContain(TITLE);
    expect(textOf(view!)).toContain(erased);
    expect(textOf(view!)).not.toContain('Parts are ordered.');
  });
});

describe('one workplace issue (#14666 S3)', () => {
  async function openIssue(response: RpcResponse) {
    port.rpcQueue.set('get_chapter_workplace_issue', [response]);
    view = await render(h(WorkplaceIssueDetail, { issueID: 'issue-1' }));
    await flush();
    return view;
  }

  it('says why a refused open shows nothing', async () => {
    const screen = await openIssue(refusal('other_chapter'));
    expect(textOf(screen)).toContain('Only committee members and staff who cover this campaign can open its workplace issues.');
    expect(textOf(screen)).not.toContain('Loading dock');
  });

  it.each([
    ['en', 'Dec\u00a014, 2026', '10:00\u00a0AM\u00a0EST'],
    ['es', '14\u00a0dic\u00a02026', '10:00\u00a0a.\u00a0m.\u00a0EST'],
  ] as const)('keeps the raised date and history timestamp whole in %s', async (language, day, time) => {
    setApp(language);
    const screen = await openIssue({ data: issue(), error: null });
    const lines = [...screen.container.querySelectorAll('span')].map(node => node.textContent);
    expect(lines).toContain(day);
    expect(lines).toContain(day + ', ' + time);
  });

  it('shows the fields, names only where covered, and the history', async () => {
    const screen = await openIssue({ data: issue(), error: null });
    const text = textOf(screen);
    expect(text).toContain('Loading dock door sticks open');
    expect(text).toContain('The north dock door has not closed since Monday.');
    expect(text).toContain('Ana Lopez');
    expect(text).toContain('Logged by Rosa Diaz');
    expect(text).toContain('Rosa Diaz logged the issue');
  });

  // #15117 lines 1 and 8: the history names members only where the reader may; details tracked
  // from a member's report read only where the report reads, and an edit leaves them out.
  it('names workers in the history only where covered, and keeps report details and unseen workers on an edit', async () => {
    const screen = await openIssue({ data: issue({ description: null, descriptionWithReport: true, history: [
      { kind: 'member_added', fromStatus: null, toStatus: null, note: null, at: '2026-12-14T15:00:00Z', actorName: 'Rosa Diaz', actorFormer: false, byYou: false, memberName: 'Ana Lopez', memberFormer: false },
      { kind: 'member_added', fromStatus: null, toStatus: null, note: null, at: '2026-12-14T15:01:00Z', actorName: 'Rosa Diaz', actorFormer: false, byYou: false, memberName: null, memberFormer: false },
    ] }), error: null });
    const text = textOf(screen);
    expect(text).toContain('Rosa Diaz added Ana Lopez');
    expect(text).toContain('Rosa Diaz added a worker you do not cover');
    expect(text).toContain("These details came from a worker's report.");
    port.rpcQueue.set('list_chapter_workplace_issues', [{ data: page([]), error: null }]);
    port.rpcQueue.set('save_chapter_workplace_issue', [{ data: issue({ revision: 4 }), error: null }]);
    await press(getExposed(screen.container, 'Edit issue'));
    await flush();
    expect(textOf(screen)).toContain('1 more workers are on this issue whose names you do not see. Your changes leave them on it.');
    await press(getExposed(screen.container, 'Remove Ana Lopez'));
    await press(getExposed(screen.container, 'Save issue'));
    await flush();
    const [sent] = callsTo('save_chapter_workplace_issue');
    expect(sent).toMatchObject({ p_issue_id: 'issue-1', p_members: [], p_expected_revision: 3, p_fields: { membersShown: ['member-1'] } });
    expect(sent!.p_fields).not.toHaveProperty('description');
  });

  it('keeps all workers on a title edit even when only one of twenty is visible', async () => {
    const screen = await openIssue({ data: issue({ membersCount: 20 }), error: null });
    port.rpcQueue.set('list_chapter_workplace_issues', [{ data: page([]), error: null }]);
    port.rpcQueue.set('save_chapter_workplace_issue', [{ data: issue({ revision: 4 }), error: null }]);
    await press(getExposed(screen.container, 'Edit issue'));
    await flush();
    expect((getExposed(screen.container, 'Find a worker by name') as HTMLInputElement).disabled).toBe(true);
    await typeInto(getExposed(screen.container, 'Title'), 'Loading dock');
    await press(getExposed(screen.container, 'Save issue'));
    await flush();
    expect(callsTo('save_chapter_workplace_issue')[0]).toMatchObject({ p_members: null, p_fields: { title: 'Loading dock' } });
  });

  it('keeps the original visible set when a draft resumes with wider coverage', async () => {
    const first = await openIssue({ data: issue(), error: null });
    port.rpcQueue.set('list_chapter_workplace_issues', [{ data: page([]), error: null }, { data: page([]), error: null }]);
    await press(getExposed(first.container, 'Edit issue'));
    await flush();
    await press(getExposed(first.container, 'Remove Ana Lopez'));
    await first.unmount();
    const members = [{ userId: 'member-1', name: 'Ana Lopez' }, { userId: 'member-2', name: 'Lee Chen' }];
    const second = await openIssue({ data: issue({ members }), error: null });
    port.rpcQueue.set('save_chapter_workplace_issue', [{ data: issue({ revision: 4 }), error: null }]);
    await press(getExposed(second.container, 'Edit issue'));
    await flush();
    await press(getExposed(second.container, 'Save issue'));
    await flush();
    expect(callsTo('save_chapter_workplace_issue')[0]).toMatchObject({
      p_members: [], p_fields: { membersShown: ['member-1'] }, p_expected_revision: 3,
    });
  });

  describe.each<'ios' | 'android'>(['ios', 'android'])('%s workplace issue retry (#15253)', (platform) => {
    it('allows one replacement at 22 and counts the hidden workers again after a conflict', async () => {
      setPlatform(platform);
      const screen = await openIssue({ data: issue({ membersCount: 22 }), error: null });
      port.rpcQueue.set('list_chapter_workplace_issues', [{ data: page([]), error: null }, { data: page([]), error: null }]);
      await press(getExposed(screen.container, 'Edit issue'));
      await flush();
      const search = () => getExposed(screen.container, 'Find a worker by name') as HTMLInputElement;
      expect(textOf(screen)).toContain('22 active workers');
      expect(search().disabled).toBe(true);
      await press(getExposed(screen.container, 'Remove Ana Lopez'));
      expect(search().disabled).toBe(false);
      await typeInto(search(), 'Jo');
      await press(getExposed(screen.container, 'Find'));
      await flush();
      await press(getExposed(screen.container, 'Add Jo King'));
      expect(search().disabled).toBe(true);
      port.rpcQueue.set('get_chapter_workplace_issue', [{ data: issue({ revision: 4, membersCount: 21 }), error: null }]);
      port.rpcQueue.set('save_chapter_workplace_issue', [refusal('', 'PT409')]);
      await press(getExposed(screen.container, 'Save issue'));
      await flush();
      expect(textOf(screen)).toContain('21 active workers');
      expect(search().disabled).toBe(true);
      port.rpcQueue.set('save_chapter_workplace_issue', [{ data: issue({ revision: 5, membersCount: 21 }), error: null }]);
      await press(getExposed(screen.container, 'Try again'));
      await flush();
      expect(callsTo('save_chapter_workplace_issue').at(-1)).toMatchObject({
        p_expected_revision: 4, p_members: ['member-3'], p_fields: { membersShown: ['member-1'] },
      });
    });

    it.each(['conflict', 'lost answer', 'resumed draft'])('keeps typed text and reapplies only explicit changes after a %s', async (kind) => {
      setPlatform(platform);
      let screen = await openIssue({ data: issue(), error: null });
      port.rpcQueue.set('list_chapter_workplace_issues', [{ data: page([]), error: null }, { data: page([]), error: null }]);
      await press(getExposed(screen.container, 'Edit issue'));
      await flush();
      await typeInto(getExposed(screen.container, 'Title'), 'My draft');
      await press(getExposed(screen.container, 'Remove Ana Lopez'));
      await typeInto(getExposed(screen.container, 'Find a worker by name'), 'Jo');
      await press(getExposed(screen.container, 'Find'));
      await flush();
      await press(getExposed(screen.container, 'Add Jo King'));
      const fresh = issue({ revision: 4, title: 'Another change', membersCount: 4,
        members: [...issue().members, { userId: 'member-2', name: 'Lee Chen' }] });
      if (kind === 'resumed draft') {
        await screen.unmount();
        screen = await openIssue({ data: fresh, error: null });
        await press(getExposed(screen.container, 'Edit issue'));
      } else {
        port.rpcQueue.set('get_chapter_workplace_issue', [{ data: fresh, error: null }]);
        port.rpcQueue.set('save_chapter_workplace_issue', [kind === 'conflict' ? refusal('', 'PT409') : lost()]);
        await press(getExposed(screen.container, 'Save issue'));
        await flush();
        if (kind === 'lost answer') await press(getExposed(screen.container, 'Check again'));
      }
      await flush();
      expect(textOf(screen)).toContain('This issue was changed.');
      expect(textOf(screen)).not.toContain('Someone else');
      expect(textOf(screen)).toContain('2 more workers are on this issue');
      expect((getExposed(screen.container, 'Title') as HTMLInputElement).value).toBe('My draft');
      getExposed(screen.container, 'Remove Lee Chen');
      getExposed(screen.container, 'Remove Jo King');
      port.rpcQueue.set('save_chapter_workplace_issue', [{ data: issue({ revision: 5, title: 'My draft' }), error: null }]);
      await press(getExposed(screen.container, 'Try again'));
      await flush();
      expect(callsTo('save_chapter_workplace_issue').at(-1)).toMatchObject({
        p_expected_revision: 4, p_members: ['member-2', 'member-3'],
        p_fields: { title: 'My draft', membersShown: ['member-1', 'member-2'] },
      });
      expect(screen.container.querySelector('[role="dialog"]')).toBeNull();
    });
  });

  it('keeps an uncertain edit locked through a failed read and confirms it when a hidden worker becomes visible', async () => {
    const screen = await openIssue({ data: issue(), error: null });
    port.rpcQueue.set('list_chapter_workplace_issues', [{ data: page([]), error: null }]);
    port.rpcQueue.set('save_chapter_workplace_issue', [lost()]);
    port.rpcQueue.set('get_chapter_workplace_issue', [lost(), {
      data: issue({ revision: 4, membersCount: 1, members: [{ userId: 'member-2', name: 'Lee Chen' }] }), error: null,
    }]);
    await press(getExposed(screen.container, 'Edit issue'));
    await flush();
    await press(getExposed(screen.container, 'Remove Ana Lopez'));
    await press(getExposed(screen.container, 'Save issue'));
    await flush();
    await press(getExposed(screen.container, 'Check again'));
    await flush();
    expect(textOf(screen)).toContain('The list could not be checked');
    expect(() => getExposed(screen.container, 'Save issue')).toThrow();
    await press(getExposed(screen.container, 'Check again'));
    await flush();
    expect(textOf(screen)).toContain('Issue saved.');
    expect(screen.container.querySelector('[role="dialog"]')).toBeNull();
    expect(callsTo('save_chapter_workplace_issue')).toHaveLength(1);
  });

  it('shows a count with no names to a committee member who covers none of the workers', async () => {
    const screen = await openIssue({ data: issue({ members: [] }), error: null });
    expect(textOf(screen)).toContain('2 workers involved. You do not cover any of the workers named here');
  });

  it('closes only with a closing note', async () => {
    port.rpcQueue.set('set_chapter_workplace_issue_status', [{ data: issue({ status: 'closed', closingNote: 'Door repaired.', revision: 4 }), error: null }]);
    const screen = await openIssue({ data: issue(), error: null });
    await press(getExposed(screen.container, 'Change status'));
    await press(getExposed(screen.container, 'Close issue'));
    await press(getExposed(screen.container, 'Close with this note'));
    expect(textOf(screen)).toContain('Write a closing note to close the issue.');
    expect(callsTo('set_chapter_workplace_issue_status')).toHaveLength(0);
    await typeInto(getExposed(screen.container, 'Closing note'), 'Door repaired.');
    await press(getExposed(screen.container, 'Close with this note'));
    await flush();
    expect(callsTo('set_chapter_workplace_issue_status')).toEqual([{ p_issue_id: 'issue-1', p_status: 'closed', p_note: 'Door repaired.', p_expected_revision: 3 }]);
    expect(textOf(screen)).toContain('Status changed to Closed.');
    expect(() => getExposed(screen.container, "Turn into a worker's issue")).toThrow();
  });

  // Seen on a Pixel 10a at the largest text, December 31, 2026: what was saved stood at the top of the page, above what is visible.
  it.each<['en' | 'es', 'ios' | 'android']>([['en', 'ios'], ['es', 'ios'], ['en', 'android'], ['es', 'android']])('tells a saved change beside the buttons it came from, and brings it into view once (%s, %s)', async (language, platform) => {
    setPlatform(platform);
    setApp(language);
    const w = (key: string, values?: Record<string, string>) => workplaceIssueWords(language, key, values);
    const closed = issue({ status: 'closed', closingNote: 'Door repaired.', revision: 4 });
    port.rpcQueue.set('set_chapter_workplace_issue_status', [{ data: closed, error: null }]);
    port.rpcQueue.set('add_chapter_workplace_issue_update', [{ data: closed, error: null }]);
    const screen = await openIssue({ data: issue(), error: null });
    port.moved.mockClear();
    vi.useFakeTimers();
    try {
      const at = (words: string) => [...screen.container.querySelectorAll('*')].filter((node) => node.textContent === words).at(-1)!;
      const follows = (one: Element, other: Element) => Boolean(one.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING);
      const moved = () => port.moved.mock.calls.map(([target]) => (target as HTMLElement | null)?.textContent);
      await press(getExposed(screen.container, w('changeStatus')));
      await press(getExposed(screen.container, w('close')));
      await typeInto(getExposed(screen.container, w('closingNote')), 'Door repaired.');
      await press(getExposed(screen.container, w('closeConfirm')));
      await React.act(async () => { await vi.advanceTimersByTimeAsync(600); });
      const changed = w('statusChanged', { status: w('status.closed') });
      expect(follows(getExposed(screen.container, w('editIssue')), at(changed))).toBe(true);
      expect(follows(at(changed), getExposed(screen.container, w('addUpdate')))).toBe(true);
      expect(new Set(moved())).toEqual(new Set([changed]));
      port.moved.mockClear();
      await typeInto(getExposed(screen.container, w('addUpdate')), 'Checked again.');
      await press(getExposed(screen.container, w('postUpdate')));
      await React.act(async () => { await vi.advanceTimersByTimeAsync(600); });
      expect(textOf(screen)).not.toContain(changed);
      expect(follows(getExposed(screen.container, w('addUpdate')), at(w('updateSaved')))).toBe(true);
      expect(follows(at(w('updateSaved')), getExposed(screen.container, w('postUpdate')))).toBe(true);
      expect(new Set(moved())).toEqual(new Set([w('updateSaved')]));
    } finally { vi.useRealTimers(); }
  });

  it.each<['en' | 'es']>([['en'], ['es']])('takes "Update added." away as soon as the next update is typed (%s)', async (language) => {
    setApp(language);
    const w = (key: string) => workplaceIssueWords(language, key);
    port.rpcQueue.set('add_chapter_workplace_issue_update', [{ data: issue({ revision: 4 }), error: null }]);
    const screen = await openIssue({ data: issue(), error: null });
    await typeInto(getExposed(screen.container, w('addUpdate')), 'First words.');
    await press(getExposed(screen.container, w('postUpdate')));
    await flush();
    expect(textOf(screen)).toContain(w('updateSaved'));
    await typeInto(getExposed(screen.container, w('addUpdate')), 'Second words, not saved.');
    expect(textOf(screen)).not.toContain(w('updateSaved'));
  });

  it('reads the issue again when it was changed meanwhile, and names nobody', async () => {
    port.rpcQueue.set('set_chapter_workplace_issue_status', [{ data: null, error: { code: 'PT409', message: 'workplace issue changed' }, status: 409 }]);
    const screen = await openIssue({ data: issue(), error: null });
    port.rpcQueue.set('get_chapter_workplace_issue', [{ data: issue({ status: 'in_progress', revision: 4 }), error: null }]);
    await press(getExposed(screen.container, 'Change status'));
    await press(getExposed(screen.container, 'Mark in progress'));
    await flush();
    expect(textOf(screen)).toContain('This issue was changed.');
      expect(textOf(screen)).not.toContain('Someone else');
    expect(callsTo('get_chapter_workplace_issue')).toHaveLength(2);
  });

  // #16272 line 2: the first press is stored only after the phone has read the issue again; its answer
  // is lost, and the same status is pressed once more.
  const statusStep = (toStatus: string, byYou: boolean, note: string | null = null) => ({
    kind: toStatus === 'closed' ? 'closed' : 'status', fromStatus: 'open', toStatus, note, at: '2026-12-15T15:00:00Z',
    actorName: byYou ? 'Sam Reed' : 'Lee Chen', actorFormer: false, byYou,
  });
  const moved = (toStatus: string, byYou: boolean, note: string | null = null, later: unknown[] = []) => issue({
    status: toStatus, closingNote: toStatus === 'closed' ? note : null, revision: 4,
    history: [...issue().history, statusStep(toStatus, byYou, note), ...later],
  });
  async function pressTwice(second: Record<string, unknown> | null, pressStatus: (screen: Rendered) => Promise<void>, open: string) {
    port.rpcQueue.set('set_chapter_workplace_issue_status', [lost(), refusal('', 'PT409', 'workplace issue changed')]);
    const screen = await openIssue({ data: issue(), error: null });
    port.rpcQueue.set('get_chapter_workplace_issue', [{ data: issue(), error: null }, second ? { data: second, error: null } : lost()]);
    await press(getExposed(screen.container, open));
    await pressStatus(screen);
    await flush();
    await pressStatus(screen);
    await flush();
    expect(callsTo('set_chapter_workplace_issue_status')).toHaveLength(2);
    return screen;
  }
  const markInProgress = async (screen: Rendered) => { await press(getExposed(screen.container, 'Mark in progress')); };
  const closeWith = (note: string) => async (screen: Rendered) => {
    if (!screen.container.querySelector('[aria-label="Closing note"]')) await press(getExposed(screen.container, 'Close issue'));
    await typeInto(getExposed(screen.container, 'Closing note'), note);
    await press(getExposed(screen.container, 'Close with this note'));
  };

  it.each<['en' | 'es', string, string, string, string]>([
    ['en', 'Change status', 'Mark in progress', 'Status changed to In progress.', 'Someone else'],
    ['es', 'Cambiar estado', 'Marcar como en curso', 'Estado cambiado a En curso.', 'Otra persona'],
  ])('says the status is saved when the history names this person for it, in %s', async (language, open, button, done, blamed) => {
    setApp(language);
    const edited = { kind: 'edited', fromStatus: null, toStatus: null, note: null, at: '2026-12-15T16:00:00Z', actorName: 'Lee Chen', actorFormer: false, byYou: false };
    const screen = await pressTwice(moved('in_progress', true, null, [edited]), async (shown) => { await press(getExposed(shown.container, button)); }, open);
    expect(textOf(screen)).toContain(done);
    expect(textOf(screen)).not.toContain(blamed);
    expect(screen.container.querySelector('[role="dialog"]')).toBeNull();
  });

  it('says an issue is closed when this person closed it with these words', async () => {
    const screen = await pressTwice(moved('closed', true, 'Door repaired.'), closeWith('Door repaired.'), 'Change status');
    expect(textOf(screen)).toContain('Status changed to Closed.');
    expect(textOf(screen)).not.toContain('This issue was changed.');
    expect(screen.container.querySelector('[role="dialog"]')).toBeNull();
  });

  it.each<[string, Record<string, unknown> | null]>([
    ['somebody else set the same status', moved('in_progress', false)],
    ['somebody else set the same status and this person only converted it without moving status', moved('in_progress', false, null, [{
      kind: 'converted_task', fromStatus: 'in_progress', toStatus: 'in_progress', note: null, at: '2026-12-15T16:00:00Z',
      actorName: 'Sam Reed', actorFormer: false, byYou: true,
    }])],
    ['somebody else closed it', moved('closed', false, 'Parts came.')],
    ['somebody else moved it on after this person', { ...moved('in_progress', true, null, [{ ...statusStep('open', false), fromStatus: 'in_progress' }]), status: 'open', revision: 5 }],
    ['it cannot be read again', null],
  ])('says only that the issue was changed when %s', async (_case, second) => {
    const screen = await pressTwice(second, markInProgress, 'Change status');
    expect(textOf(screen)).toContain('This issue was changed.');
    expect(textOf(screen)).not.toContain('Someone else');
    expect(textOf(screen)).not.toContain('Status changed to');
  });

  it.each([['refused as changed', true], ['without an answer', false]])('moves a closing note into Add an update when somebody else closed the issue with other words, %s (#16393)', async (_case, refused) => {
    port.rpcQueue.set('set_chapter_workplace_issue_status', [refused ? refusal('', 'PT409', 'workplace issue changed') : lost()]);
    const screen = await openIssue({ data: issue(), error: null });
    port.rpcQueue.set('get_chapter_workplace_issue', [{ data: moved('closed', false, 'Parts came.'), error: null }]);
    await typeInto(getExposed(screen.container, 'Add an update'), 'Called maintenance.');
    await press(getExposed(screen.container, 'Change status'));
    await closeWith('Door repaired.')(screen);
    await flush();
    expect(textOf(screen)).not.toContain('Status changed to');
    expect(textOf(screen)).toContain(workplaceIssueWords('en', 'alreadyClosedMoved'));
    expect(screen.container.querySelector('[role="dialog"]')).toBeNull();
    expect((getExposed(screen.container, 'Add an update') as HTMLInputElement).value).toBe('Called maintenance.\nDoor repaired.');
  });

  // #16393: a colleague already closed the issue with other words; pressing Close
  // twice must never claim "Status changed to Closed." or drop the typed note.
  it.each<['en' | 'es', string, string, string, string, string, string]>([
    ['en', 'Change status', 'Close issue', 'Closing note', 'Close with this note', 'Add an update', 'Status changed to'],
    ['es', 'Cambiar estado', 'Cerrar asunto', 'Nota de cierre', 'Cerrar con esta nota', 'Agregar una actualización', 'Estado cambiado a'],
  ])('does not drop the closing note when a colleague already closed the issue and Close is tried twice, in %s (#16393)', async (language, openLabel, closeLabel, noteLabel, confirmLabel, updateLabel, savedPrefix) => {
    setApp(language);
    const closedByOther = moved('closed', false, 'Parts came.');
    port.rpcQueue.set('set_chapter_workplace_issue_status', [
      refusal('', 'PT409', 'workplace issue changed'),
      { data: closedByOther, error: null },
    ]);
    const screen = await openIssue({ data: issue(), error: null });
    port.rpcQueue.set('get_chapter_workplace_issue', [{ data: closedByOther, error: null }]);
    await press(getExposed(screen.container, openLabel));
    await press(getExposed(screen.container, closeLabel));
    await typeInto(getExposed(screen.container, noteLabel), 'Door repaired.');
    await press(getExposed(screen.container, confirmLabel));
    await flush();
    // Without the repair, the Close button stays visible and a second press drops the note.
    let secondClose: HTMLElement | null = null;
    try { secondClose = getExposed(screen.container, confirmLabel); } catch { secondClose = null; }
    if (secondClose) {
      await press(secondClose);
      await flush();
    }
    expect(textOf(screen)).not.toContain(savedPrefix);
    expect(textOf(screen)).toContain(workplaceIssueWords(language, 'alreadyClosedMoved'));
    expect(workplaceIssueWords(language, 'alreadyClosedMoved')).toContain(updateLabel);
    expect((getExposed(screen.container, updateLabel) as HTMLInputElement).value).toBe('Door repaired.');
    expect(screen.container.querySelector('[role="dialog"]')).toBeNull();
    expect(callsTo('set_chapter_workplace_issue_status')).toHaveLength(1);
  });

  it('moves the closing note to Add an update and lets it be added when a second Close returns an already-closed issue (#16393)', async () => {
    const closedByOther = moved('closed', false, 'Parts came.');
    port.rpcQueue.set('set_chapter_workplace_issue_status', [lost(), { data: closedByOther, error: null }]);
    port.rpcQueue.set('add_chapter_workplace_issue_update', [{ data: closedByOther, error: null }]);
    const screen = await openIssue({ data: issue(), error: null });
    port.rpcQueue.set('get_chapter_workplace_issue', [lost()]);
    await press(getExposed(screen.container, 'Change status'));
    await closeWith('Door repaired.')(screen);
    await flush();
    // First press lost its answer and could not re-read; user presses Close a second time.
    await press(getExposed(screen.container, 'Close with this note'));
    await flush();
    expect(callsTo('set_chapter_workplace_issue_status')).toHaveLength(2);
    expect(textOf(screen)).not.toContain('Status changed to');
    expect(textOf(screen)).toContain(workplaceIssueWords('en', 'alreadyClosedMoved'));
    expect(screen.container.querySelector('[role="dialog"]')).toBeNull();
    expect((getExposed(screen.container, 'Add an update') as HTMLInputElement).value).toBe('Door repaired.');
    await press(getExposed(screen.container, 'Add update'));
    await flush();
    expect(callsTo('add_chapter_workplace_issue_update')[0]).toMatchObject({ p_issue_id: 'issue-1', p_note: 'Door repaired.' });
    expect(textOf(screen)).toContain('Update added.');
  });

  // Record 15752: the two notes together can be longer than one update may be.
  it.each<['en' | 'es', string, string, string, string, string, string]>([
    ['en', 'Change status', 'Close issue', 'Closing note', 'Add an update', 'Add update', 'This update is 5 characters over the 2000-character limit. Shorten it before adding it.'],
    ['es', 'Cambiar estado', 'Cerrar asunto', 'Nota de cierre', 'Agregar una actualización', 'Agregar actualización', 'Esta actualización excede en 5 caracteres el límite de 2000 caracteres. Acórtala antes de agregarla.'],
  ])('says why a moved closing note is too long, cuts nothing and sends nothing until it is shorter, in %s', async (language, openLabel, closeLabel, noteLabel, updateLabel, addLabel, over) => {
    setApp(language);
    const first = await openIssue({ data: issue(), error: null });
    await typeInto(getExposed(first.container, updateLabel), 'A'.repeat(1200));
    await press(getExposed(first.container, openLabel));
    await press(getExposed(first.container, closeLabel));
    await typeInto(getExposed(first.container, noteLabel), 'B'.repeat(804));
    await first.unmount();
    const closed = moved('closed', false, 'Parts came.');
    const screen = await openIssue({ data: closed, error: null });
    const box = () => getExposed(screen.container, updateLabel) as HTMLInputElement;
    expect(box().value).toBe(`${'A'.repeat(1200)}\n${'B'.repeat(804)}`);
    // With a limit on the box, both phones would cut what does not fit.
    expect(box().getAttribute('maxlength')).toBeNull();
    expect(textOf(screen)).toContain(over);
    await press(getExposed(screen.container, addLabel));
    await flush();
    expect(callsTo('add_chapter_workplace_issue_update')).toHaveLength(0);
    port.rpcQueue.set('add_chapter_workplace_issue_update', [{ data: closed, error: null }]);
    await typeInto(box(), 'A'.repeat(2000));
    expect(textOf(screen)).not.toContain(over);
    expect(box().getAttribute('maxlength')).toBeNull();
    await press(getExposed(screen.container, addLabel));
    await flush();
    expect(callsTo('add_chapter_workplace_issue_update')).toHaveLength(1);
  });

  it('shows a refused task until its sheet is put away, and not again when it opens once more (#15752)', async () => {
    const screen = await openIssue({ data: issue(), error: null });
    port.rpcQueue.set('convert_chapter_workplace_issue_to_task', [refusal('other_chapter', '22023')]);
    await press(getExposed(screen.container, 'Turn into a task'));
    await press(getExposed(screen.container, 'Make task'));
    await flush();
    const why = workplaceIssueWords('en', 'refused.task_chapter');
    expect(textOf(screen)).toContain(why);
    await press(getExposed(screen.container, 'Put the sheet away'));
    await press(getExposed(screen.container, 'Turn into a task'));
    expect(textOf(screen)).not.toContain(why);
  });

  it('says once that an update is too long, not again at every letter', async () => {
    const said = vi.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions');
    const over = (count: string) => `This update is ${count} over the 2000-character limit. Shorten it before adding it.`;
    const screen = await openIssue({ data: issue(), error: null });
    const box = () => getExposed(screen.container, 'Add an update');
    await typeInto(box(), 'A'.repeat(2003));
    await vi.waitFor(() => expect(said).toHaveBeenCalledWith(over('3 characters'), expect.anything()));
    await typeInto(box(), 'A'.repeat(2002));
    await typeInto(box(), 'A'.repeat(2001));
    expect(textOf(screen)).toContain(over('1 character'));
    await React.act(async () => { await new Promise((done) => { setTimeout(done, 400); }); });
    expect(said.mock.calls.flat().join(' ').split('over the 2000-character limit')).toHaveLength(2);
    said.mockRestore();
  });

  it('counts an emoji once, like the database, and lets the whole length be typed', async () => {
    const screen = await openIssue({ data: issue(), error: null });
    const box = () => getExposed(screen.container, 'Add an update') as HTMLInputElement;
    await typeInto(box(), `${'🚨'.repeat(10)}${'A'.repeat(1985)}`);
    expect(textOf(screen)).toContain('1995 of 2000 characters');
    // A limit in the box would cut the end of a paste, letters too, and not say so.
    expect(box().getAttribute('maxlength')).toBeNull();
    await typeInto(box(), `${'🚨'.repeat(10)}${'A'.repeat(1990)}`);
    expect(textOf(screen)).toContain('Limit reached: 2000 characters.');
    expect(textOf(screen)).not.toContain('over the 2000-character limit');
    await typeInto(box(), `${'🚨'.repeat(10)}${'A'.repeat(1993)}`);
    expect(textOf(screen)).toContain('This update is 3 characters over the 2000-character limit.');
  });

  // #15752: a limit in the box cuts the end of a paste, and says nothing. Each
  // box keeps the whole text, says by how much it is too long, and its button waits.
  it.each<['en' | 'es', string, string, string, string, string]>([
    ['en', 'Change status', 'Close issue', 'Closing note', 'Close with this note', 'This is 4 characters over the 2000-character limit. Shorten it first.'],
    ['es', 'Cambiar estado', 'Cerrar asunto', 'Nota de cierre', 'Cerrar con esta nota', 'Esto excede en 4 caracteres el límite de 2000 caracteres. Acórtalo primero.'],
  ])('keeps a closing note that is too long whole and closes nothing with it, in %s', async (language, openLabel, closeLabel, noteLabel, confirmLabel, over) => {
    setApp(language);
    const screen = await openIssue({ data: issue(), error: null });
    await press(getExposed(screen.container, openLabel));
    await press(getExposed(screen.container, closeLabel));
    const box = () => getExposed(screen.container, noteLabel) as HTMLInputElement;
    expect(box().getAttribute('maxlength')).toBeNull();
    await typeInto(box(), `${'A'.repeat(1994)}LAST WORDS`);
    expect(box().value.endsWith('LAST WORDS')).toBe(true);
    expect(textOf(screen)).toContain(over);
    await press(getExposed(screen.container, confirmLabel));
    await flush();
    expect(callsTo('set_chapter_workplace_issue_status')).toHaveLength(0);
    // Spaces at the end are not sent, so they are not counted.
    await typeInto(box(), `${'A'.repeat(1999)}   `);
    expect(textOf(screen)).toContain(language === 'en' ? '1999 of 2000 characters' : '1999 de 2000 caracteres');
    // An emoji counts once, as in the database.
    await typeInto(box(), `${'🚨'.repeat(10)}${'A'.repeat(1990)}`);
    expect(textOf(screen)).not.toContain('2000-character limit');
    expect(textOf(screen)).not.toContain('el límite de 2000');
    port.rpcQueue.set('set_chapter_workplace_issue_status', [{ data: moved('closed', true, 'x'), error: null }]);
    await press(getExposed(screen.container, confirmLabel));
    await flush();
    expect(callsTo('set_chapter_workplace_issue_status')[0]).toMatchObject({ p_note: `${'🚨'.repeat(10)}${'A'.repeat(1990)}` });
  });

  it.each<['en' | 'es', string, string, string, string]>([
    ['en', 'Turn into a task', 'Task title', 'Make task', 'This is 1 character over the 160-character limit. Shorten it first.'],
    ['es', 'Convertir en una tarea', 'Título de la tarea', 'Crear tarea', 'Esto excede en 1 carácter el límite de 160 caracteres. Acórtalo primero.'],
  ])('makes no task with a shortened title, in %s', async (language, openLabel, titleLabel, makeLabel, over) => {
    setApp(language);
    const screen = await openIssue({ data: issue(), error: null });
    await press(getExposed(screen.container, openLabel));
    const box = () => getExposed(screen.container, titleLabel) as HTMLInputElement;
    expect(box().getAttribute('maxlength')).toBeNull();
    await typeInto(box(), 'T'.repeat(161));
    expect(textOf(screen)).toContain(over);
    await press(getExposed(screen.container, makeLabel));
    await flush();
    expect(callsTo('convert_chapter_workplace_issue_to_task')).toHaveLength(0);
    const whole = `🚨${'T'.repeat(159)}`;
    await typeInto(box(), whole);
    expect(textOf(screen)).not.toContain(over);
    port.rpcQueue.set('convert_chapter_workplace_issue_to_task', [{ data: issue({ taskId: 'task-7', taskTitle: whole }), error: null }]);
    await press(getExposed(screen.container, makeLabel));
    await flush();
    expect(callsTo('convert_chapter_workplace_issue_to_task')[0]).toMatchObject({ p_title: whole });
  });

  it.each<['en' | 'es', string, string, number]>([
    ['en', 'Title', 'Save issue', 160], ['es', 'Título', 'Guardar asunto', 160],
    ['en', 'What happened', 'Save issue', 10000], ['es', 'Qué pasó', 'Guardar asunto', 10000],
  ])('keeps a text of the issue form that is too long whole and saves nothing, in %s (%s)', async (language, label, saveLabel, max) => {
    setApp(language);
    port.rpcQueue.set('list_chapter_workplace_issues', [{ data: page([]), error: null }]);
    const screen = await openIssue({ data: issue(), error: null });
    await press(getExposed(screen.container, language === 'en' ? 'Edit issue' : 'Editar asunto'));
    await flush();
    const box = () => getExposed(screen.container, label) as HTMLInputElement;
    expect(box().getAttribute('maxlength')).toBeNull();
    await typeInto(box(), 'A'.repeat(max + 2));
    const over = workplaceIssueWords(language, 'tooLongMany', { over: 2, max });
    expect(textOf(screen)).toContain(over);
    await press(getExposed(screen.container, saveLabel));
    await flush();
    expect(callsTo('save_chapter_workplace_issue')).toHaveLength(0);
    expect(box().value).toHaveLength(max + 2);
    port.rpcQueue.set('save_chapter_workplace_issue', [{ data: issue({ revision: 4 }), error: null }]);
    await typeInto(box(), 'A'.repeat(max));
    expect(textOf(screen)).not.toContain(over);
    await press(getExposed(screen.container, saveLabel));
    await flush();
    expect(callsTo('save_chapter_workplace_issue')).toHaveLength(1);
  });

  it('holds Save for a typed place that is too long only while that place is chosen', async () => {
    port.rpcQueue.set('list_chapter_workplace_issues', [{ data: page([]), error: null }]);
    const screen = await openIssue({ data: issue(), error: null });
    await press(getExposed(screen.container, 'Edit issue'));
    await flush();
    await press(getExposed(screen.container, 'Somewhere else'));
    const over = workplaceIssueWords('en', 'tooLongMany', { over: 5, max: 120 });
    await typeInto(getExposed(screen.container, workplaceIssueWords('en', 'fieldWorksiteOther')), 'P'.repeat(125));
    expect(textOf(screen)).toContain(over);
    await press(getExposed(screen.container, 'Save issue'));
    await flush();
    expect(callsTo('save_chapter_workplace_issue')).toHaveLength(0);
    port.rpcQueue.set('save_chapter_workplace_issue', [{ data: issue({ revision: 4 }), error: null }]);
    await typeInto(getExposed(screen.container, 'Title'), 'Loading dock');
    await press(getExposed(screen.container, 'North warehouse'));
    expect(textOf(screen)).not.toContain(over);
    await press(getExposed(screen.container, 'Save issue'));
    await flush();
    expect(callsTo('save_chapter_workplace_issue')).toHaveLength(1);
  });

  it('says the issue is already closed without duplicating the note when a colleague closed it with the same words (#16393)', async () => {
    const closedSame = moved('closed', false, 'Door repaired.');
    port.rpcQueue.set('set_chapter_workplace_issue_status', [refusal('', 'PT409', 'workplace issue changed')]);
    const screen = await openIssue({ data: issue(), error: null });
    port.rpcQueue.set('get_chapter_workplace_issue', [{ data: closedSame, error: null }]);
    await press(getExposed(screen.container, 'Change status'));
    await closeWith('Door repaired.')(screen);
    await flush();
    expect(textOf(screen)).not.toContain('Status changed to');
    expect(textOf(screen)).toContain(workplaceIssueWords('en', 'alreadyClosed'));
    expect(screen.container.querySelector('[role="dialog"]')).toBeNull();
    expect((getExposed(screen.container, 'Add an update') as HTMLInputElement).value).toBe('');
  });

  it('moves a retained closing note to Add an update when returning to an issue a colleague closed meanwhile (#16393)', async () => {
    const first = await openIssue({ data: issue(), error: null });
    await press(getExposed(first.container, 'Change status'));
    await press(getExposed(first.container, 'Close issue'));
    await typeInto(getExposed(first.container, 'Closing note'), 'Door repaired.');
    await first.unmount();
    const second = await openIssue({ data: moved('closed', false, 'Parts came.'), error: null });
    expect(textOf(second)).toContain(workplaceIssueWords('en', 'alreadyClosedMoved'));
    expect((getExposed(second.container, 'Add an update') as HTMLInputElement).value).toBe('Door repaired.');
  });

  it('says an edit is saved when the issue already holds exactly what was typed', async () => {
    const screen = await openIssue({ data: issue(), error: null });
    port.rpcQueue.set('list_chapter_workplace_issues', [{ data: page([]), error: null }]);
    port.rpcQueue.set('save_chapter_workplace_issue', [lost(), refusal('', 'PT409')]);
    port.rpcQueue.set('get_chapter_workplace_issue', [{ data: issue(), error: null }, { data: issue({ title: 'Dock door', revision: 4 }), error: null }]);
    await press(getExposed(screen.container, 'Edit issue'));
    await flush();
    await typeInto(getExposed(screen.container, 'Title'), 'Dock door');
    await press(getExposed(screen.container, 'Save issue'));
    await flush();
    await press(getExposed(screen.container, 'Check again'));
    await flush();
    await press(getExposed(screen.container, 'Try again'));
    await flush();
    expect(callsTo('save_chapter_workplace_issue')).toHaveLength(2);
    expect(textOf(screen)).toContain('Issue saved.');
    expect(textOf(screen)).not.toContain('This issue was changed.');
    expect(screen.container.querySelector('[role="dialog"]')).toBeNull();
  });

  it('adds an update and resends a lost one with the same key', async () => {
    port.rpcQueue.set('add_chapter_workplace_issue_update', [lost(), { data: issue({ history: [] }), error: null }]);
    const screen = await openIssue({ data: issue(), error: null });
    port.rpcQueue.set('get_chapter_workplace_issue', [{ data: issue(), error: null }]);
    await typeInto(getExposed(screen.container, 'Add an update'), 'Manager says parts are ordered.');
    await press(getExposed(screen.container, 'Add update'));
    await flush();
    expect(textOf(screen)).toContain('That did not work.');
    await press(getExposed(screen.container, 'Try again'));
    await flush();
    const updates = callsTo('add_chapter_workplace_issue_update');
    expect(updates).toHaveLength(2);
    expect(updates[1]!.p_idempotency_key).toBe(updates[0]!.p_idempotency_key);
    expect(textOf(screen)).toContain('Update added.');
  });

  it('makes a task with the title and a link only', async () => {
    port.rpcQueue.set('convert_chapter_workplace_issue_to_task', [{ data: issue({ status: 'in_progress', taskId: 'task-7', taskTitle: 'Loading dock door sticks open', revision: 4 }), error: null }]);
    const screen = await openIssue({ data: issue(), error: null });
    await press(getExposed(screen.container, 'Turn into a task'));
    expect((getExposed(screen.container, 'Task title') as HTMLInputElement).value).toBe('Loading dock door sticks open');
    await press(getExposed(screen.container, 'Make task'));
    await flush();
    expect(callsTo('convert_chapter_workplace_issue_to_task')[0]).toMatchObject({ p_issue_id: 'issue-1', p_title: 'Loading dock door sticks open' });
    expect(textOf(screen)).toContain('Task: Loading dock door sticks open');
    expect(textOf(screen)).toContain('In progress');
    await press(getExposed(screen.container, 'Open task'));
    expect(port.push).toEqual(['/task/task-7']);
  });

  // #16042: a changed title went back to the issue's own when the sheet was closed.
  it('has a changed task title again after closing, uses it once, and starts from the issue when it is cleared', async () => {
    port.rpcQueue.set('convert_chapter_workplace_issue_to_task', [lost(), { data: issue({ taskId: 'task-7', taskTitle: 'Order a door spring' }), error: null }]);
    port.rpcQueue.set('get_chapter_workplace_issue', [{ data: issue(), error: null }, { data: issue(), error: null }]);
    view = await render(h(WorkplaceIssueDetail, { issueID: 'issue-1' }));
    await flush();
    const at = view.container;
    const field = () => getExposed(at, 'Task title') as HTMLInputElement;
    const reopen = async () => { await press(getExposed(at, 'Put the sheet away')); await press(getExposed(at, 'Turn into a task')); };
    await press(getExposed(at, 'Turn into a task'));
    await typeInto(field(), '');
    await reopen();
    expect(field().value).toBe('Loading dock door sticks open');
    await typeInto(field(), 'Order a door spring');
    await reopen();
    expect(field().value).toBe('Order a door spring');
    // The answer was lost: the words stay, and so does the key of the first try.
    await press(getExposed(at, 'Make task'));
    await flush();
    await reopen();
    expect(field().value).toBe('Order a door spring');
    await press(getExposed(at, 'Make task'));
    await flush();
    const tries = callsTo('convert_chapter_workplace_issue_to_task');
    expect(tries.map((call) => call.p_title)).toEqual(['Order a door spring', 'Order a door spring']);
    expect(tries[1]!.p_idempotency_key).toBe(tries[0]!.p_idempotency_key);
    expect(textOf(view)).toContain('Task: Order a door spring');
  });

  // #15752: what an update or a Close was refused for is out of date once the
  // issue was changed another way. The words stay, and so does the warning
  // that a send had no answer.
  describe.each<['an edit' | 'an issue']>([['an edit'], ['an issue']])('after %s', (way) => {
    const change = async (screen: Rendered) => {
      if (way === 'an edit') {
        port.rpcQueue.set('list_chapter_workplace_issues', [{ data: page([]), error: null }]);
        port.rpcQueue.set('save_chapter_workplace_issue', [{ data: issue({ revision: 4 }), error: null }]);
        await press(getExposed(screen.container, 'Edit issue'));
        await flush();
        await press(getExposed(screen.container, 'Remove Ana Lopez'));
        await press(getExposed(screen.container, 'Save issue'));
      } else {
        await press(getExposed(screen.container, "Turn into a worker's issue"));
        port.rpcQueue.set('get_chapter_workplace_issue', [{ data: issue({ revision: 4 }), error: null }]);
        await React.act(async () => { (port.intake.at(-1) as { fromIssue: { onConverted: () => void } }).fromIssue.onConverted(); });
        await press(getExposed(screen.container, 'Put the sheet away'));
      }
      await flush();
      expect(textOf(screen)).toContain(workplaceIssueWords('en', way === 'an edit' ? 'saved' : 'caseOpened'));
      expect(screen.container.querySelector('[role="dialog"]')).toBeNull();
    };
    const refused = workplaceIssueWords('en', 'refused.fields');

    it('lets an old refusal of an update and of Close go, and keeps the words', async () => {
      const screen = await openIssue({ data: issue(), error: null });
      port.rpcQueue.set('add_chapter_workplace_issue_update', [refusal('note', '22023')]);
      port.rpcQueue.set('set_chapter_workplace_issue_status', [refusal('note', '22023')]);
      await typeInto(getExposed(screen.container, 'Add an update'), 'Parts are ordered.');
      await press(getExposed(screen.container, 'Add update'));
      await flush();
      await press(getExposed(screen.container, 'Change status'));
      await closeWith('Door repaired.')(screen);
      await flush();
      expect(textOf(screen).split(refused)).toHaveLength(3);
      await press(getExposed(screen.container, 'Put the sheet away'));
      await change(screen);
      expect(textOf(screen)).not.toContain(refused);
      expect((getExposed(screen.container, 'Add an update') as HTMLInputElement).value).toBe('Parts are ordered.');
      await press(getExposed(screen.container, 'Change status'));
      await press(getExposed(screen.container, 'Close issue'));
      expect((getExposed(screen.container, 'Closing note') as HTMLInputElement).value).toBe('Door repaired.');
      expect(textOf(screen)).not.toContain(refused);
    });

    it('keeps the warning that an update had no answer', async () => {
      const screen = await openIssue({ data: issue(), error: null });
      port.rpcQueue.set('add_chapter_workplace_issue_update', [lost()]);
      port.rpcQueue.set('get_chapter_workplace_issue', [{ data: issue(), error: null }]);
      await typeInto(getExposed(screen.container, 'Add an update'), 'Parts are ordered.');
      await press(getExposed(screen.container, 'Add update'));
      await flush();
      await change(screen);
      expect(textOf(screen)).toContain(workplaceIssueWords('en', 'refused.failed'));
      expect((getExposed(screen.container, 'Add an update') as HTMLInputElement).value).toBe('Parts are ordered.');
    });
  });

  // An edit can be saved long after its sheet was put away. It judges by what
  // stands then, not by what stood when the sheet was opened.
  it.each<[string, boolean]>([['a later update has no answer', true], ['an earlier update is refused only then', false]])('a slow edit: %s', async (_name, unanswered) => {
    let saved: (value: RpcResponse) => void = () => undefined;
    port.rpcQueue.set('list_chapter_workplace_issues', [{ data: page([]), error: null }]);
    const screen = await openIssue({ data: issue(), error: null });
    const update = async (answer: RpcResponse) => {
      port.rpcQueue.set('add_chapter_workplace_issue_update', [answer]);
      port.rpcQueue.set('get_chapter_workplace_issue', [{ data: issue(), error: null }]);
      await press(getExposed(screen.container, unanswered && answer.status === 0 ? 'Try again' : 'Add update'));
      await flush();
    };
    await typeInto(getExposed(screen.container, 'Add an update'), 'Parts are ordered.');
    if (unanswered) await update(refusal('note', '22023'));
    port.rpcQueue.set('save_chapter_workplace_issue', [new Promise<RpcResponse>((done) => { saved = done; })]);
    await press(getExposed(screen.container, 'Edit issue'));
    await flush();
    await press(getExposed(screen.container, 'Remove Ana Lopez'));
    await press(getExposed(screen.container, 'Save issue'));
    await press(getExposed(screen.container, 'Put the sheet away'));
    await update(unanswered ? lost() : refusal('note', '22023'));
    await React.act(async () => { saved({ data: issue({ revision: 4 }), error: null }); });
    await flush();
    await screen.unmount();
    const again = await openIssue({ data: issue({ revision: 4 }), error: null });
    expect((getExposed(again.container, 'Add an update') as HTMLInputElement).value).toBe('Parts are ordered.');
    if (unanswered) expect(textOf(again)).toContain(workplaceIssueWords('en', 'refused.failed'));
    else expect(textOf(again)).not.toContain(workplaceIssueWords('en', 'refused.fields'));
  });

  it('lets an old refusal go after an issue also when the issue cannot be read again', async () => {
    const screen = await openIssue({ data: issue(), error: null });
    port.rpcQueue.set('add_chapter_workplace_issue_update', [refusal('note', '22023')]);
    await typeInto(getExposed(screen.container, 'Add an update'), 'Parts are ordered.');
    await press(getExposed(screen.container, 'Add update'));
    await flush();
    await press(getExposed(screen.container, "Turn into a worker's issue"));
    port.rpcQueue.set('get_chapter_workplace_issue', [lost()]);
    await React.act(async () => { (port.intake.at(-1) as { fromIssue: { onConverted: () => void } }).fromIssue.onConverted(); });
    await flush();
    expect(textOf(screen)).not.toContain(workplaceIssueWords('en', 'refused.fields'));
    expect((getExposed(screen.container, 'Add an update') as HTMLInputElement).value).toBe('Parts are ordered.');
  });

  it('opens the issue intake prefilled from the issue', async () => {
    const screen = await openIssue({ data: issue(), error: null });
    await press(getExposed(screen.container, "Turn into a worker's issue"));
    expect(port.intake.at(-1)).toMatchObject({
      role: 'steward',
      fromIssue: { issueId: 'issue-1', title: 'Loading dock door sticks open', description: 'The north dock door has not closed since Monday.', raisedOn: '2026-12-14', members: [{ userId: 'member-1', name: 'Ana Lopez' }] },
    });
  });

  it('names the issue only to a reader who can open it', async () => {
    const hidden = await openIssue({ data: issue({ status: 'in_progress', caseLinked: true }), error: null });
    expect(textOf(hidden)).toContain("Became a worker's issue");
    expect(() => getExposed(hidden.container, 'Open issue')).toThrow();
    await hidden.unmount();
    const shown = await openIssue({ data: issue({ status: 'in_progress', caseLinked: true, caseId: 'case-4', caseReference: 'RC-2026-0042' }), error: null });
    view = shown;
    expect(textOf(shown)).toContain("Became a worker's issue, RC-2026-0042");
    await press(getExposed(shown.container, 'Open issue'));
    expect(port.push).toEqual(['/issue/case-4']);
  });
});

describe('the hold (features.committee member.workplace_issues)', () => {
  function Probe() {
    useWorkplaceIssuesReleaseRead();
    return h('span', null, useWorkplaceIssuesReleased() ? 'released' : 'hidden');
  }

  it('lists the tool only once the tracker answers', async () => {
    port.rpcQueue.set('list_chapter_workplace_issues', [refusal('switch_off')]);
    view = await render(h(Probe));
    await flush();
    expect(textOf(view)).toBe('hidden');
    expect(callsTo('list_chapter_workplace_issues')[0]).toMatchObject({ p_chapter_id: 'chapter-a', p_limit: 1 });
    await view.unmount();
    resetWorkplaceIssuesRelease();
    port.rpcQueue.set('list_chapter_workplace_issues', [{ data: page([]), error: null }]);
    view = await render(h(Probe));
    await flush();
    expect(textOf(view)).toBe('released');
    const items = [{ key: 'steward-caseload' }, { key: 'steward-workplace-issues' }];
    expect(withoutHeldWorkplaceIssues(items, false)).toEqual([{ key: 'steward-caseload' }]);
    expect(withoutHeldWorkplaceIssues(items, true)).toEqual(items);
  });

  it('never asks for a worker or another hat', async () => {
    setApp('en');
    port.app = { ...port.app!, chapterRoles: [], authorizedRoles: [] };
    view = await render(h(Probe));
    await flush();
    expect(textOf(view)).toBe('hidden');
    expect(callsTo('list_chapter_workplace_issues')).toHaveLength(0);
  });
});

describe('words', () => {
  it('has every line in Spanish', () => {
    expect(Object.keys(WORKPLACE_ISSUES_COPY.es).sort()).toEqual(Object.keys(WORKPLACE_ISSUES_COPY.en).sort());
  });

  it('names each refusal the server gives', () => {
    expect(workplaceIssueRefusal({ code: '42501', hint: 'switch_off' })).toBe('switch_off');
    expect(workplaceIssueRefusal({ code: '42501', hint: 'mfa' })).toBe('mfa');
    expect(workplaceIssueRefusal({ code: 'P0002', hint: 'not_found' })).toBe('not_found');
    expect(workplaceIssueRefusal({ code: '22023', hint: 'other_chapter' })).toBe('task_chapter');
    expect(workplaceIssueRefusal({ code: 'PT409' })).toBe('changed');
    expect(workplaceIssueRefusal({ code: 'PGRST202' })).toBe('absent');
    expect(workplaceIssueRefusal({ code: '22023', hint: 'converted_task_removed' })).toBe('converted_task_removed');
    expect(workplaceIssueRefusal({ code: '22023', hint: 'converted_task_archived' })).toBe('converted_task_archived');
    expect(workplaceIssueRefusal({ code: '22023', hint: 'description_with_report' })).toBe('description_with_report');
    expect(workplaceIssueRefusal({ code: '', message: 'Failed to fetch' })).toBeNull();
  });
});

describe('an issue opened from an issue (#14666 S3)', () => {
  function scopeWith(convert: () => Promise<RpcResponse>) {
    const rpcs: { name: string; args?: Record<string, unknown> }[] = [];
    const client = {
      rpc: (name: string, args?: Record<string, unknown>) => {
        rpcs.push({ name, args });
        if (name === 'get_my_chapter_memberships') {
          return Promise.resolve({ data: [{ selected: true, chapterId: 'chapter-a', organizationId: 'org-a', roles: ['steward'] }], error: null, status: 200 });
        }
        return convert();
      },
      from: () => ({ select: () => ({ eq: () => ({ in: () => Promise.resolve({ data: [{ id: 'member-1', full_name: 'Ana Lopez' }], error: null, status: 200 }) }) }) }),
    };
    return {
      rpcs,
      scope: {
        actor: 'steward-a', organization: 'org-a', chapter: 'chapter-a', role: 'steward' as const, practice: false,
        current: () => true, verifySession: async () => undefined, connect: async () => client as never,
      },
    };
  }
  const fields = {
    memberId: 'member-1', title: 'Loading dock door sticks open', description: 'The north dock door has not closed since Monday.',
    incidentDate: '2026-12-14', caseType: 'contract', filingStatus: '' as const, deadline: '', remedy: '',
  };

  let gone = false;
  it.each<[string, () => Promise<RpcResponse>, number]>([
    ['opened', async () => ({ data: issue({ caseLinked: true, status: 'in_progress' }), error: null, status: 200 }), 1],
    ['left without an answer', async () => ({ data: null, error: { code: '', message: 'Failed to fetch', hint: '' }, status: 0 }), 1],
    ['opened after its page had gone', async () => { gone = true; return { data: issue({ caseLinked: true, status: 'in_progress' }), error: null, status: 200 }; }, 1],
    ['refused', async () => ({ data: null, error: { code: '22023', message: 'already', hint: 'already_converted' }, status: 400 }), 0],
  ])('tells the open issue list about an issue that was %s (#15752)', async (_name, answer, told) => {
    const { openStaffCaseFromIssue } = await import('../services/staffCaseIntake');
    const heard = vi.fn();
    const stop = onWorkplaceIssueSaved(heard);
    gone = false;
    await openStaffCaseFromIssue({ ...scopeWith(answer).scope, current: () => !gone }, 'issue-1', fields, 'key-9');
    stop();
    expect(heard).toHaveBeenCalledTimes(told);
  });

  it('sends the issue, the worker, the key and the issue fields, and reads the linked issue back', async () => {
    const { openStaffCaseFromIssue } = await import('../services/staffCaseIntake');
    const { scope, rpcs } = scopeWith(async () => ({ data: issue({ caseLinked: true, caseId: 'case-4', caseReference: 'RC-2026-0042', status: 'in_progress' }), error: null, status: 200 }));
    await expect(openStaffCaseFromIssue(scope, 'issue-1', fields, 'key-9')).resolves.toEqual({ kind: 'confirmed', id: 'case-4', number: 'RC-2026-0042', assigned: true });
    expect(rpcs.find((call) => call.name === 'convert_chapter_workplace_issue_to_case')?.args).toEqual({
      p_issue_id: 'issue-1', p_member_id: 'member-1', p_idempotency_key: 'key-9',
      p_case: {
        title: 'Loading dock door sticks open', caseType: 'contract', deadline: null,
        description: 'The north dock door has not closed since Monday.', incidentDate: '2026-12-14', remedySought: null, filingStatus: null, assignSelf: true,
      },
    });
  });

  it('confirms an issue the reader cannot open without a link to it, and names a second conversion', async () => {
    const { openStaffCaseFromIssue } = await import('../services/staffCaseIntake');
    const hidden = scopeWith(async () => ({ data: issue({ caseLinked: true, status: 'in_progress' }), error: null, status: 200 }));
    await expect(openStaffCaseFromIssue(hidden.scope, 'issue-1', fields, 'key-9')).resolves.toEqual({ kind: 'confirmed', id: '', number: null, assigned: true });
    const twice = scopeWith(async () => ({ data: null, error: { code: '22023', message: 'workplace issue already became a grievance', hint: 'already_converted' }, status: 400 }));
    await expect(openStaffCaseFromIssue(twice.scope, 'issue-1', fields, 'key-9')).resolves.toEqual({ kind: 'refused', cause: 'linked' });
    // #15117 line 6: a retry after the grievance was deleted is named, not a bare refusal.
    const gone = scopeWith(async () => ({ data: null, error: { code: '22023', message: 'the grievance made from this issue was deleted', hint: 'converted_case_removed' }, status: 400 }));
    await expect(openStaffCaseFromIssue(gone.scope, 'issue-1', fields, 'key-9')).resolves.toEqual({ kind: 'refused', cause: 'removed' });
  });

  // #16739: "lost" asks the page to read the issue once. A PIN sign-in and a wrong field do not.
  it.each([
    ['no access', '42501', 'workplace issue access required', 'other_chapter', { cause: 'permission', lost: true }],
    ['the tracker switched off', '42501', 'workplace issues off', 'switch_off', { cause: 'permission', lost: true }],
    ['not found', 'P0002', 'workplace issue not found', 'not_found', { cause: 'invalid', lost: true }],
    ['the PIN sign-in', '42501', 'step-up required', '', { cause: 'permission' }],
    ['a wrong field', '22023', 'invalid workplace issue conversion', '', { cause: 'invalid' }],
    ['closed', '22023', 'closed workplace issues cannot be converted', 'closed', { cause: 'closed' }],
  ])('says whether a refused issue may mean the issue is lost: %s', async (_why, code, message, hint, expected) => {
    const { openStaffCaseFromIssue } = await import('../services/staffCaseIntake');
    const { scope } = scopeWith(async () => ({ data: null, error: { code, message, hint }, status: 400 }));
    await expect(openStaffCaseFromIssue(scope, 'issue-1', fields, 'key-9')).resolves.toEqual({ kind: 'refused', ...expected });
  });
  it('says so, too, when the role is gone before anything was sent', async () => {
    const { openStaffCaseFromIssue } = await import('../services/staffCaseIntake');
    const { scope, rpcs } = scopeWith(async () => ({ data: null, error: null, status: 200 }));
    const client = { rpc: async (name: string) => { rpcs.push({ name }); return { data: [{ selected: true, chapterId: 'chapter-a', organizationId: 'org-a', roles: [] }], error: null, status: 200 }; } };
    await expect(openStaffCaseFromIssue({ ...scope, connect: async () => client as never }, 'issue-1', fields, 'key-9')).resolves.toEqual({ kind: 'refused', cause: 'scope', lost: true });
    expect(rpcs.map((call) => call.name)).toEqual(['get_my_chapter_memberships']);
  });

  it('waits for a slow conversion instead of calling it unconfirmed at the read deadline', async () => {
    vi.useFakeTimers();
    try {
      const { openStaffCaseFromIssue } = await import('../services/staffCaseIntake');
      const { scope } = scopeWith(() => new Promise((resolve) => {
        setTimeout(() => resolve({ data: issue({ caseLinked: true, caseId: 'case-4', caseReference: 'RC-2026-0042' }), error: null, status: 200 }), 45_000);
      }));
      const pending = openStaffCaseFromIssue(scope, 'issue-1', fields, 'key-9');
      await vi.advanceTimersByTimeAsync(45_000);
      await expect(pending).resolves.toMatchObject({ kind: 'confirmed', id: 'case-4' });
    } finally {
      vi.useRealTimers();
    }
  });
});
