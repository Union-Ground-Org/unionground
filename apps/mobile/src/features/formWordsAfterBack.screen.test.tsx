// @vitest-environment jsdom
// BUG-UNIONGROUND-PHONE-FORMS-LOSE-TYPED-WORDS-AFTER-BACK-20261224 (#16122):
// six forms lost what was typed when their page went (Back, the swipe,
// Android's Back key). Each real form is written in, taken off the screen and
// opened again, against the real draft holder.
import { act, createElement as h, type ReactElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exposedNames, getExposed, press, render, type, type Rendered } from '../testing/reactNativeStandIn';
import { boot, leaveChapter, leaveOrganization, otherAccount, restore, signIn, signOut, unconfirmReads } from '../testing/retainedDraftHarness';
import { caseHandoffWords, handoffProblem } from '../../../../src/lib/caseHandoffWords.js';
import { useFormWords, type EndSend, type FormWords } from '../lib/formWords';
import { defineRetainedSurface, retireRefusedResumeDraftScope } from '../lib/resumeDraftHolder';
import { workplaceIssueWords } from '../lib/workplaceIssuesCopy';
import type { WorkplaceIssue } from '../services/workplaceIssues';

type Answer = { data: unknown; error: unknown };
type Args = Record<string, unknown>;
const port = vi.hoisted(() => ({
  uuid: 0,
  zone: null as string | null,
  rpc: vi.fn<(name: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>>(),
  replace: vi.fn<(href: string) => void>(),
  getIssue: vi.fn<() => Promise<unknown>>(),
  addUpdate: vi.fn<(writer: unknown, id: string, note: string, key: string) => Promise<unknown>>(),
  setStatus: vi.fn<(writer: unknown, issue: unknown, status: string, note: string | null) => Promise<unknown>>(),
  makeTask: vi.fn<(writer: unknown, id: string, title: string, key: string) => Promise<unknown>>(),
  openCase: vi.fn<(session: unknown, input: unknown) => Promise<{ caseId: string; reference: string }>>(),
  submitReport: vi.fn<(session: unknown, input: unknown) => Promise<void>>(),
  startConversation: vi.fn<(session: unknown, officer: string, body: string, key?: string) => Promise<{ id: string }>>(),
}));

vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('expo-crypto', () => ({ randomUUID: () => `key-${++port.uuid}` }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-router', () => ({
  useLocalSearchParams: () => ({}),
  useRouter: () => ({ push: () => undefined }), useFocusEffect: () => undefined, Redirect: () => null,
  router: { replace: port.replace, push: () => undefined },
}));
vi.mock('../services/nativeRandomUUID', () => ({ nativeRandomUUID: () => `key-${++port.uuid}` }));
vi.mock('../services/haptics', () => ({ haptics: { success: async () => undefined, warning: async () => undefined, select: async () => undefined, light: async () => undefined } }));
vi.mock('../services/supabase', () => ({ getSupabaseClient: () => ({ rpc: port.rpc }), createCapturedSessionRpcClient: () => ({ rpc: port.rpc }) }));
vi.mock('../services/organizationCaseTypes', () => ({ useOrganizationCaseTypes: () => [] }));
vi.mock('../services/memberSwitches', () => ({ useMemberOrganizationSwitchRead: () => true }));
vi.mock('../services/shutOffIntake', async (original) => ({
  ...await original() as typeof import('../services/shutOffIntake'),
  openShutOffOrLegalThreatCase: port.openCase,
  submitShutOffRetaliationReport: port.submitReport,
}));
vi.mock('../services/peerConversations', () => ({
  loadMyContactableOfficers: async () => [{ id: 'officer-1', name: 'Marcus Webb', title: 'Campaign chair', president: true, treasurer: false, administrator: false, organizationAdministrator: false }],
  startMyOfficerConversation: port.startConversation,
}));
vi.mock('../services/workplaceIssues', async (original) => {
  const actual: typeof import('../services/workplaceIssues') = await original();
  return { ...actual, getWorkplaceIssue: port.getIssue, addWorkplaceIssueUpdate: port.addUpdate, setWorkplaceIssueStatus: port.setStatus, convertWorkplaceIssueToTask: port.makeTask };
});
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('../components/PinnedHeader', () => ({ PinnedHeaderScreen: ({ children }: { children?: ReactNode }) => h('div', null, children) }));
vi.mock('../components/ScreenKeyboardReveal', () => ({ useRevealAboveKeyboard: () => ({ reveal: () => undefined, release: () => undefined }) }));
vi.mock('../components/ShutOffResponseStepsCard', () => ({ ShutOffResponseStepsCard: () => null }));
vi.mock('../components/DateTimeField', () => ({ DateTimeField: ({ value }: { value: Date }) => h('time', null, value.toISOString()) }));
vi.mock('../components/DateField', async (original) => {
  const actual: typeof import('../components/DateField') = await original();
  return { ...actual, DateField: ({ fallback }: { fallback: ReactNode }) => fallback };
});
vi.mock('../components/BottomSheet', () => ({ BottomSheet: ({ open, children }: { open: boolean; children?: ReactNode }) => (open ? h('div', { role: 'dialog' }, children) : null) }));
vi.mock('./NativeGroupTimeZones', () => ({ ZonePicker: () => null }));
vi.mock('./BallotRetaliationGuide', () => ({ BallotRetaliationGuide: () => null }));
vi.mock('./StaffCaseIntake', () => ({ StaffCaseIntake: () => null }));
vi.mock('./workplaceIssues/WorkplaceIssueForm', () => ({ WorkplaceIssueForm: () => null }));
vi.mock('./workplaceIssues/WorkplaceIssuesSection', () => ({ ISSUE_STATUS_TONES: {}, issueDay: (day: string) => day, issueWorksiteLabel: () => 'North warehouse' }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: () => '#123456' }) }));
vi.mock('../state/AppProvider', async () => {
  const { appProviderStandIn } = await import('../testing/retainedDraftHarness');
  return { useApp: () => ({ ...appProviderStandIn.useApp(), refresh: async () => undefined }) };
});
vi.mock('../lib/useSessionViewerTimeZone', () => ({ useSessionViewerTimeZone: () => ({ viewerZone: 'America/New_York', zones: null, resolvedViewerZone: port.zone }) }));
vi.mock('../lib/useNativeGroupClock', () => ({ useNativeGroupClock: () => ({ formatMoment: (value: string) => value }) }));
vi.mock('../lib/useBusinessWriter', () => {
  const writer = { client: async () => ({ rpc: port.rpc }) };
  return { useBusinessWriter: () => writer };
});
vi.mock('../services/businessWriters', () => ({
  businessRpcProvenance: () => null,
  businessRpc: async (_writer: unknown, name: string, args: Record<string, unknown>) => {
    const { data, error } = await port.rpc(name, args);
    if (error) throw error;
    return data;
  },
}));

import OfficerContactRoute from '../../app/officer-contact';
import { CaseHandoffCard } from './CaseHandoffCard';
import { MemberContactLogCard } from './MemberContactLogCard';
import { ShutOffCaseIntakeCard } from './ShutOffCaseIntakeCard';
import { WorkplaceIssueDetail } from './workplaceIssues/WorkplaceIssueDetail';

let screen: Rendered | null = null;
const settle = () => act(async () => { for (let round = 0; round < 12; round += 1) await Promise.resolve(); });
const open = async (element: ReactElement) => { screen = await render(element); await settle(); };
/** Back, the swipe and Android's Back key all take the page off the screen. */
const back = async () => { await screen?.unmount(); screen = null; };
const again = async (element: ReactElement) => { await back(); await open(element); };
const text = () => screen!.container.textContent ?? '';
const at = (name: string) => getExposed(screen!.container, name);
const tap = async (name: string) => { await press(at(name)); await settle(); };
const write = (name: string, words: string) => type(at(name), words);
const field = (name: string) => screen!.container.querySelector<HTMLInputElement | HTMLTextAreaElement>(`input[aria-label="${name}"], textarea[aria-label="${name}"]`)?.value ?? null;
const lost = () => new TypeError('Network request failed');
function held<T>() {
  let resolve: (value: T) => void = () => undefined;
  let reject: (error: unknown) => void = () => undefined;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
const decide = vi.fn<(id: string, decision: 'approve' | 'decline', note: string) => Promise<void>>();
let contacts: Args[] = [];
let desk: Args = {};
let issue: WorkplaceIssue;
const answers = new Map<string, (args: Args) => Answer | Promise<Answer>>();
const contactLog = (caseID = 'case-1') => h(MemberContactLogCard, { memberID: 'member-9', caseID, caseReference: 'GR-2026-1' });
const handoff = (caseID = 'case-1') => h(CaseHandoffCard, { caseID });
const report = () => h(ShutOffCaseIntakeCard);
const issuePage = (issueID = 'issue-1') => h(WorkplaceIssueDetail, { issueID });
const officer = () => h(OfficerContactRoute);

const HANDOFF_NOTE = 'Note for the next committee member (optional)';
const REPORT = 'Report account shut off or legal threat';
const forms: { name: string; page: () => ReactElement; elsewhere?: () => ReactElement; label: string; reach?: () => Promise<void> }[] = [
  { name: 'a contact with a worker', page: contactLog, elsewhere: () => contactLog('case-2'), label: 'Note' },
  { name: 'the hand-over of an issue', page: handoff, elsewhere: () => handoff('case-2'), label: HANDOFF_NOTE, reach: async () => { await tap('Choose another committee member'); } },
  { name: 'the report of a shut-off account', page: report, label: 'What happened before this', reach: async () => { await tap(REPORT); } },
  { name: 'an update on a worksite issue', page: issuePage, elsewhere: () => issuePage('issue-2'), label: 'Add an update' },
  { name: 'the first message to an officer', page: officer, label: 'Write to Marcus Webb', reach: async () => { await tap('Write to Marcus Webb'); } },
];

beforeEach(() => {
  signIn();
  contacts = [];
  port.zone = null;
  desk = { mine: true, blocked: null, pending: null, notes: [], reminders: 0, candidates: [{ id: 'ben', name: 'Ben Osei', open: 1 }] };
  issue = {
    id: 'issue-1', chapterId: 'chapter-a', title: 'Dock door sticks', description: 'Since Monday.', descriptionWithReport: false,
    worksiteUnitId: 'unit-1', worksiteName: 'North warehouse', worksiteOther: null, raisedOn: '2026-12-14', status: 'open', closingNote: null, closedAt: null,
    loggedByName: null, loggedByFormer: false, loggedByYou: true, membersCount: 0, members: [], caseLinked: false, caseId: null, caseReference: null,
    taskId: null, taskTitle: null, revision: 3, updatedAt: '2026-12-14T15:00:00Z', history: [],
  };
  for (const mock of [port.addUpdate, port.setStatus, port.makeTask, port.openCase, port.submitReport, port.startConversation, port.replace]) mock.mockReset();
  port.getIssue.mockReset().mockImplementation(async () => issue);
  answers.clear();
  answers.set('list_member_contact_log', () => ({ data: { canLog: true, contacts }, error: null }));
  answers.set('get_case_handoff', () => ({ data: desk, error: null }));
  port.rpc.mockReset().mockImplementation(async (name, args = {}) => {
    const answer = answers.get(name);
    if (!answer) throw new Error(`not answered: ${name}`);
    return await answer(args);
  });
});
afterEach(async () => { await back(); });
// The server's side of each form.


describe.each(forms)('$name', ({ page, elsewhere, label, reach }) => {
  const words = 'Half a sentence, not yet';
  const half = async () => { await open(page()); await reach?.(); await write(label, words); };

  it('is there again after Back, and stays away once it is emptied', async () => {
    await half();
    await again(page());
    expect(field(label)).toBe(words);
    await write(label, '');
    await again(page());
    expect(text()).not.toContain(words);
    expect(field(label) ?? '').toBe('');
  });

  it('is kept when Back comes while the app checks the session', async () => {
    await half();
    boot();
    await screen!.rerender(page());
    await back();
    restore();
    await open(page());
    expect(field(label)).toBe(words);
  });

  it.each<[string, () => void]>([
    ['for another person', otherAccount],
    ['after a sign-out', () => { signOut(); }],
    ['in another campaign', leaveChapter],
    ['in another union', leaveOrganization],
  ])('is gone %s, also once that place is back', async (_when, change) => {
    await half();
    await back();
    change();
    await open(page());
    expect(field(label) ?? '').toBe('');
    await back();
    restore();
    await open(page());
    expect(field(label) ?? '').toBe('');
  });

  if (elsewhere) it('never shows on another record, and is still there on its own', async () => {
    await half();
    await again(elsewhere());
    expect(field(label) ?? '').toBe('');
    await again(page());
    expect(field(label)).toBe(words);
  });
});

describe('a contact with a worker', () => {
  const fill = async () => {
    await open(contactLog());
    await write('What it was about', 'Overtime');
    await write('Note', 'Called back about the list.');
  };
  const saves = () => port.rpc.mock.calls.filter(([name]) => name === 'save_chapter_contact_log');

  it('still offers only Check again for an entry that may already be saved', async () => {
    answers.set('save_chapter_contact_log', () => { throw lost(); });
    await fill();
    answers.set('list_member_contact_log', () => ({ data: null, error: { code: '', message: 'Network request failed' } }));
    await tap('Log contact');
    answers.set('list_member_contact_log', () => ({ data: { canLog: true, contacts }, error: null }));
    await again(contactLog());
    expect(field('Note')).toBe('Called back about the list.');
    expect(exposedNames(screen!.container)).toContain('Check again');
    await tap('Log contact');
    expect(saves()).toHaveLength(1);
    contacts = [{ id: 'c1', purpose: 'Overtime', summary: 'Called back about the list.', channel: 'phone', occurredAt: saves()[0]![1]!.p_occurred_at, byYou: true }];
    await tap('Check again');
    expect(field('Note')).toBe('');
    await again(contactLog());
    expect(field('Note')).toBe('');
  });

  it('is gone once the list holds it, though it did not yet when it was looked for', async () => {
    answers.set('save_chapter_contact_log', () => { throw lost(); });
    await fill();
    await tap('Log contact');
    expect(exposedNames(screen!.container)).toContain('Try again');
    contacts = [{ id: 'c1', purpose: 'Overtime', summary: 'Called back about the list.', channel: 'phone', occurredAt: saves()[0]![1]!.p_occurred_at, byYou: true }];
    await again(contactLog());
    expect(field('Note')).toBe('');
    expect(exposedNames(screen!.container)).not.toContain('Try again');
  });

  it('is looked for in the list when a gateway answers with a refusal’s code', async () => {
    answers.set('save_chapter_contact_log', (args) => {
      contacts = [{ id: 'c1', purpose: args.p_purpose, summary: args.p_summary, channel: 'phone', occurredAt: args.p_occurred_at, byYou: true }];
      return { data: null, error: { code: '42501', message: 'refused', status: 503 } };
    });
    await fill();
    await tap('Log contact');
    expect(text()).toContain('Contact logged.');
    expect(field('Note')).toBe('');
  });

  it('is looked for in the list when its answer is lost after Back', async () => {
    const save = held<Answer>();
    answers.set('save_chapter_contact_log', (args) => {
      contacts = [{ id: 'c1', purpose: args.p_purpose, summary: args.p_summary, channel: 'phone', occurredAt: args.p_occurred_at, byYou: true }];
      return save.promise;
    });
    await fill();
    await tap('Log contact');
    await back();
    await act(async () => { save.reject(lost()); });
    await settle();
    await open(contactLog());
    expect(field('Note')).toBe('');
    expect(text()).toContain('Called back about the list.');
  });
});

describe('the hand-over of an issue', () => {
  const fill = async () => {
    await open(handoff());
    await tap('Choose another committee member');
    await press(getExposed(screen!.container, /Ben Osei/u));
    await write(HANDOFF_NOTE, 'Call the witness.');
  };
  const offers = () => port.rpc.mock.calls.filter(([name]) => name === 'save_case_handoff').map(([, args]) => args);

  it('has the committee member and the note again, and goes when it is offered', async () => {
    answers.set('save_case_handoff', () => ({ data: { id: 'h1', status: 'pending' }, error: null }));
    await fill();
    await again(handoff());
    await tap('Offer the issue');
    expect(offers()).toEqual([{ p_action: 'offer', p_case_id: 'case-1', p_to: 'ben', p_note: 'Call the witness.', p_share_reminders: false }]);
    await again(handoff());
    expect(text()).not.toContain('Call the witness.');
    expect(field(HANDOFF_NOTE)).toBeNull();
  });

  it('still says after Back why the offer did not go through, until it is changed', async () => {
    answers.set('save_case_handoff', () => { throw lost(); });
    await fill();
    await tap('Offer the issue');
    await again(handoff());
    const sentence = handoffProblem(caseHandoffWords('en'), 'save');
    expect(field(HANDOFF_NOTE)).toBe('Call the witness.');
    expect(text()).toContain(sentence);
    const retry = held<Answer>();
    answers.set('save_case_handoff', () => retry.promise);
    await tap('Offer the issue');
    expect(text()).not.toContain(sentence);
    await act(async () => { retry.reject(lost()); });
    await settle();
    expect(text()).toContain(sentence);
    await write(HANDOFF_NOTE, 'Call the witness first.');
    expect(text()).not.toContain(sentence);
  });

  it('is gone once the issue shows that the offer landed though its answer was lost', async () => {
    answers.set('save_case_handoff', () => { throw lost(); });
    await fill();
    await tap('Offer the issue');
    await back();
    desk = { ...desk, pending: { id: 'h1', to: 'Ben Osei', sentAt: '2026-12-24T15:00:00Z' } };
    await open(handoff());
    await back();
    desk = { ...desk, pending: null };
    await open(handoff());
    expect(field(HANDOFF_NOTE)).toBeNull();
  });
});

describe('the report of a shut-off account', () => {
  const fill = async () => {
    await open(report());
    await tap(REPORT);
    await write('Short title', 'Shut off after a question');
    await write('Date it happened', '2026-12-01');
    await write('Who shut off the account or sent the threat', 'Fleet dispatch');
    await write('What happened before this', 'Asked coworkers about wait time');
    await write('What the notice or threat says', 'Account deactivated at once');
  };

  // The server knows a repeated report by its key alone.
  it('repeats the same key and moment after Back while the campaign’s clock is not read yet', async () => {
    port.zone = 'America/New_York';
    port.openCase.mockResolvedValue({ caseId: 'case-7', reference: 'GR-2026-7' });
    port.submitReport.mockRejectedValueOnce(lost()).mockResolvedValue(undefined);
    await fill();
    await tap('Open issue and retaliation report');
    port.zone = null;
    await again(report());
    await tap('Retry saving retaliation report');
    expect(port.submitReport.mock.calls[0]![1]).toMatchObject({ incidentAt: '2026-12-01T17:00:00.000Z' });
    expect(port.submitReport.mock.calls[1]![1]).toEqual(port.submitReport.mock.calls[0]![1]);
  });

  it('says on the page that is open by then that the issue was opened', async () => {
    const send = held<void>();
    port.openCase.mockResolvedValue({ caseId: 'case-7', reference: 'GR-2026-7' });
    port.submitReport.mockReturnValue(send.promise);
    await fill();
    await tap('Open issue and retaliation report');
    await again(report());
    expect(text()).toContain('Saving…');
    await act(async () => { send.resolve(); });
    await settle();
    expect(text()).toContain('Issue GR-2026-7 opened and retaliation report saved.');
    expect(text()).not.toContain('Fleet dispatch');
  });

  it('keeps the issue it opened, so a try after Back saves the report and opens no second issue', async () => {
    port.openCase.mockResolvedValue({ caseId: 'case-7', reference: 'GR-2026-7' });
    port.submitReport.mockRejectedValueOnce(lost()).mockResolvedValue(undefined);
    await fill();
    await tap('Open issue and retaliation report');
    await again(report());
    expect(text()).toContain('GR-2026-7');
    expect(field('Date it happened')).toBe('2026-12-01');
    await tap('Retry saving retaliation report');
    expect(port.openCase).toHaveBeenCalledTimes(1);
    expect(port.submitReport.mock.calls[1]![1]).toEqual(port.submitReport.mock.calls[0]![1]);
    await again(report());
    expect(text()).not.toContain('Fleet dispatch');
    expect(exposedNames(screen!.container)).toContain(REPORT);
  });
});

describe('one worksite issue', () => {
  it('has the closing note and a changed task title again', async () => {
    await open(issuePage());
    await tap('Change status');
    await tap('Close issue');
    await write('Closing note', 'Door repaired.');
    await again(issuePage());
    await tap('Turn into a task');
    await write('Task title', 'Order a spring');
    await again(issuePage());
    await tap('Turn into a task');
    expect(field('Task title')).toBe('Order a spring');
    await again(issuePage());
    await tap('Change status');
    await tap('Close issue');
    expect(field('Closing note')).toBe('Door repaired.');
  });

  it('repeats a lost update with its key after Back, but never sends changed words under it', async () => {
    port.addUpdate.mockRejectedValue(lost());
    await open(issuePage());
    await write('Add an update', 'Parts are ordered.');
    await tap('Add update');
    await again(issuePage());
    expect(text()).toContain('That did not work.');
    await tap('Try again');
    await write('Add an update', 'Parts are here.');
    await tap('Add update');
    const [first, second, changed] = port.addUpdate.mock.calls;
    expect(second!.slice(2)).toEqual(first!.slice(2));
    expect(changed![2]).toBe('Parts are here.');
    expect(changed![3]).not.toBe(first![3]);
  });

  it('says after Back why an update was refused meanwhile', async () => {
    const { WorkplaceIssueError } = await import('../services/workplaceIssues');
    const send = held<unknown>();
    port.addUpdate.mockReturnValue(send.promise);
    await open(issuePage());
    await write('Add an update', 'Parts are ordered.');
    await tap('Add update');
    await back();
    await act(async () => { send.reject(new WorkplaceIssueError('closed')); });
    await settle();
    await open(issuePage());
    expect(field('Add an update')).toBe('Parts are ordered.');
    expect(text()).toContain(workplaceIssueWords('en', 'refused.closed'));
  });

  it('keeps an unsent update that says the same as an older one', async () => {
    const older = { kind: 'update', fromStatus: null, toStatus: null, note: 'No change.', at: '2026-12-20T15:00:00Z', actorName: null, actorFormer: false, byYou: true, memberName: null, memberFormer: false };
    issue = { ...issue, history: [older] };
    port.addUpdate.mockRejectedValue(lost());
    await open(issuePage());
    await write('Add an update', 'No change.');
    port.getIssue.mockRejectedValueOnce(lost());
    await tap('Add update');
    expect(field('Add an update')).toBe('No change.');
    await again(issuePage());
    expect(field('Add an update')).toBe('No change.');
    issue = { ...issue, history: [older, { ...older, at: '2026-12-24T15:00:00Z' }] };
    await again(issuePage());
    expect(field('Add an update')).toBe('');
  });

  it('lets go of an update that the history shows was added though its answer was lost', async () => {
    const send = held<unknown>();
    port.addUpdate.mockReturnValue(send.promise);
    await open(issuePage());
    await write('Add an update', 'Parts are ordered.');
    await tap('Add update');
    await back();
    await act(async () => { send.reject(lost()); });
    await settle();
    issue = { ...issue, history: [{ kind: 'update', fromStatus: null, toStatus: null, note: 'Parts are ordered.', at: '2026-12-24T15:00:00Z', actorName: null, actorFormer: false, byYou: true, memberName: null, memberFormer: false }] };
    await open(issuePage());
    expect(field('Add an update')).toBe('');
    expect(text()).not.toContain('That did not work.');
  });

  // Record 15752 (BUG-UNIONGROUND-PHONE-ISSUE-CLOSING-REFUSAL-SHOWS-ON-OTHER-STATUS-20261225):
  // an earlier closing refusal belongs only to the Close choice, never beside
  // non-closing status choices after Back or when another status is picked.
  it('hides an earlier closing refusal beside non-closing status choices after Back and when another status is picked', async () => {
    const { WorkplaceIssueError } = await import('../services/workplaceIssues');
    const send = held<unknown>();
    port.setStatus.mockReturnValueOnce(send.promise).mockResolvedValueOnce({ ...issue, status: 'in_progress', revision: 4 });
    await open(issuePage());
    await tap('Change status');
    await tap('Close issue');
    await write('Closing note', 'Door repaired.');
    await tap('Close with this note');
    await back();
    await act(async () => { send.reject(new WorkplaceIssueError('changed')); });
    await settle();
    await open(issuePage());
    await tap('Change status');
    const changedSentence = workplaceIssueWords('en', 'refused.changed');
    expect(text()).not.toContain(changedSentence);
    await tap('Close issue');
    expect(text()).toContain(changedSentence);
    await tap('Mark in progress');
    expect(port.setStatus).toHaveBeenCalledTimes(2);
    expect(text()).not.toContain(changedSentence);
    await tap('Change status');
    expect(text()).not.toContain(changedSentence);
  });

  it('says why no task was made when the refusal came after Back, the next time the sheet opens (#15752)', async () => {
    const { WorkplaceIssueError } = await import('../services/workplaceIssues');
    const send = held<unknown>();
    port.makeTask.mockReturnValueOnce(send.promise);
    await open(issuePage());
    await tap('Turn into a task');
    await tap('Make task');
    await back();
    await act(async () => { send.reject(new WorkplaceIssueError('task_chapter')); });
    await settle();
    await open(issuePage());
    await tap('Turn into a task');
    expect(text()).toContain(workplaceIssueWords('en', 'refused.task_chapter'));
    await write('Task title', 'Fix the door');
    expect(text()).not.toContain(workplaceIssueWords('en', 'refused.task_chapter'));
  });

  // The words stay; the reason they were refused for is out of date.
  it('drops an old refusal of an update and of Close once another change is saved, and keeps the words', async () => {
    const { WorkplaceIssueError } = await import('../services/workplaceIssues');
    const refused = workplaceIssueWords('en', 'refused.fields');
    port.addUpdate.mockRejectedValueOnce(new WorkplaceIssueError('fields'));
    port.setStatus.mockRejectedValueOnce(new WorkplaceIssueError('fields')).mockResolvedValueOnce({ ...issue, status: 'in_progress', revision: 4 });
    await open(issuePage());
    await write('Add an update', 'Parts are ordered.');
    await tap('Add update');
    await tap('Change status');
    await tap('Close issue');
    await write('Closing note', 'Door repaired.');
    await tap('Close with this note');
    expect(text().split(refused)).toHaveLength(3);
    await tap('Mark in progress');
    expect(text()).not.toContain(refused);
    expect(field('Add an update')).toBe('Parts are ordered.');
    await tap('Change status');
    await tap('Close issue');
    expect(field('Closing note')).toBe('Door repaired.');
    expect(text()).not.toContain(refused);
  });

  it('keeps the warning that an update had no answer when another change is saved', async () => {
    const warning = workplaceIssueWords('en', 'refused.failed');
    port.addUpdate.mockRejectedValueOnce(lost());
    port.setStatus.mockResolvedValueOnce({ ...issue, status: 'in_progress', revision: 4 });
    await open(issuePage());
    await write('Add an update', 'Parts are ordered.');
    await tap('Add update');
    expect(text()).toContain(warning);
    await tap('Change status');
    await tap('Mark in progress');
    expect(text()).toContain(warning);
  });

  it('keeps an update refusal that arrived while the page stayed open across Back until edited', async () => {
    const { WorkplaceIssueError } = await import('../services/workplaceIssues');
    port.addUpdate.mockRejectedValueOnce(new WorkplaceIssueError('closed'));
    await open(issuePage());
    await write('Add an update', 'Parts are ordered.');
    await tap('Add update');
    const closedSentence = workplaceIssueWords('en', 'refused.closed');
    expect(text()).toContain(closedSentence);
    await again(issuePage());
    expect(field('Add an update')).toBe('Parts are ordered.');
    expect(text()).toContain(closedSentence);
    await write('Add an update', 'Parts are here.');
    expect(text()).not.toContain(closedSentence);
  });
});

// Record 15752 (BUG-UNIONGROUND-PHONE-FORMWORDS-OPEN-PAGE-SEND-TEST-20261225):
// covers formWords.ts's open-page path where a send begins with a null holder
// key, the scope appears while the page stays mounted, and the send then ends.
describe('useFormWords while the page stays open', () => {
  type OpenForm = { text: string; failed: string | null };
  const OPEN_BLANK: OpenForm = { text: '', failed: null };
  const openWritten = (form: OpenForm) => form.text.trim() !== '' || form.failed !== null;
  const openSurface = defineRetainedSurface<FormWords<OpenForm>>('open-page-send-test');

  it.each([true, false])('stops sending and settles when a send began with no scope, the scope appears without unmounting, and the send ends (saved: %s)', async (saved) => {
    let endSend: EndSend<OpenForm> | null = null;
    function OpenPageForm() {
      const { form, sending, edit, begin } = useFormWords(openSurface, 'item-open', 'chapter', OPEN_BLANK, openWritten);
      return h('div', null,
        h('span', { 'data-testid': 'sending' }, sending ? 'yes' : 'no'),
        h('span', { 'data-testid': 'text' }, form.text),
        h('span', { 'data-testid': 'failed' }, form.failed ?? ''),
        h('button', { type: 'button', 'aria-label': 'Type', onClick: () => edit({ text: 'Draft words' }) }, 'Type'),
        h('button', { type: 'button', 'aria-label': 'Start', onClick: () => { endSend = begin({ failed: null }); } }, 'Start'),
      );
    }

    signOut();
    await open(h(OpenPageForm));
    await tap('Type');
    await tap('Start');
    expect(endSend).not.toBeNull();
    expect(screen!.container.querySelector('[data-testid="sending"]')?.textContent).toBe('yes');

    signIn();
    await screen!.rerender(h(OpenPageForm));
    await settle();
    expect(screen!.container.querySelector('[data-testid="sending"]')?.textContent).toBe('yes');

    await act(async () => {
      if (saved) endSend!(null);
      else endSend!((now) => ({ ...now, failed: 'send-failed' }));
    });
    await settle();

    expect(screen!.container.querySelector('[data-testid="sending"]')?.textContent).toBe('no');
    if (saved) {
      expect(screen!.container.querySelector('[data-testid="text"]')?.textContent).toBe('');
      expect(screen!.container.querySelector('[data-testid="failed"]')?.textContent).toBe('');
    } else {
      expect(screen!.container.querySelector('[data-testid="text"]')?.textContent).toBe('Draft words');
      expect(screen!.container.querySelector('[data-testid="failed"]')?.textContent).toBe('send-failed');
    }
  });
});

describe('the first message to an officer', () => {
  const fill = async () => {
    await open(officer());
    await tap('Write to Marcus Webb');
    await write('Write to Marcus Webb', 'Can we talk about the overtime list?');
  };

  it('says after Back that it could not be confirmed, and a second Send repeats its key', async () => {
    port.startConversation.mockRejectedValueOnce(lost()).mockResolvedValue({ id: 'conversation-1' });
    await fill();
    await tap('Send message');
    await again(officer());
    expect(text()).toContain('First message to Marcus Webb');
    expect(text()).toContain('We could not confirm that your message was sent.');
    await tap('Send message');
    const [first, second] = port.startConversation.mock.calls;
    expect(second!.slice(1)).toEqual(first!.slice(1));
    await again(officer());
    expect(text()).not.toContain('First message to');
  });

  it('opens the conversation from the page that is open when the answer comes', async () => {
    const send = held<{ id: string }>();
    port.startConversation.mockReturnValue(send.promise);
    await fill();
    await tap('Send message');
    await again(officer());
    expect(text()).toContain('Sending message');
    await act(async () => { send.resolve({ id: 'conversation-1' }); });
    await settle();
    expect(port.replace).toHaveBeenCalledWith('/peer-conversation/conversation-1');
  });

  it.each([true, false])('never stays on sending when the send ended while the app had no confirmed place for it (saved: %s)', async (saved) => {
    const send = held<{ id: string }>();
    port.startConversation.mockReturnValue(send.promise);
    await fill();
    await tap('Send message');
    await back();
    retireRefusedResumeDraftScope('officer-a', { code: '42501' }, 'dashboard');
    await act(async () => { if (saved) send.resolve({ id: 'conversation-1' }); else send.reject(lost()); });
    restore();
    await open(officer());
    expect(text()).not.toContain('Sending message');
    if (!saved) expect(field('Write to Marcus Webb')).toBe('Can we talk about the overtime list?');
    else expect(text()).not.toContain('overtime list');
  });

  it('does not open the conversation over another page when the answer comes after Back', async () => {
    const send = held<{ id: string }>();
    port.startConversation.mockReturnValue(send.promise);
    await fill();
    await tap('Send message');
    await back();
    await act(async () => { send.resolve({ id: 'conversation-1' }); });
    expect(port.replace).not.toHaveBeenCalled();
    await open(officer());
    expect(text()).not.toContain('First message to');
  });

  it('keeps a person who was only picked while the page stays open through a session check', async () => {
    await open(officer());
    await tap('Write to Marcus Webb');
    boot();
    await screen!.rerender(officer());
    restore();
    await screen!.rerender(officer());
    await settle();
    expect(text()).toContain('First message to Marcus Webb');
  });

  it('does not open an empty message for somebody who was only looked at', async () => {
    await open(officer());
    await tap('Write to Marcus Webb');
    await again(officer());
    expect(text()).toContain('Choose who to write to');
  });
});
