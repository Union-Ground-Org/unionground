// @vitest-environment jsdom
// The phone case screen is four role-matched sections on the shared
// SectionSwitch, under a short summary of who can see the case whose full
// notice (#14389) opens in the shared sheet. This suite draws the real screen,
// switch, sections and member cards; the staff cards are stand-ins that say
// where they were drawn.
import { confirmResumeDraftMemberships, noteResumeDraftReadFailure, retainedDraftKey, writeRetainedDraft } from '../lib/resumeDraftHolder';
import { act, createElement as h, Profiler, useEffect, useState, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { caseReadersText } from '../lib/caseReadersCopy';
import { chapterBudgetCopy } from '../lib/chapterBudgetCopy';
import { nativeUiText, type NativeLanguage } from '../lib/nativeUiCopy';
import spanish from '../lib/nativeUiSpanish.json';
import type { MemberCase, MemberCaseDetail } from '../models/member';
import type { shareMemberCasePacket } from '../services/casePacket';
import type { CaseReaders } from '../services/caseReaders';
import { caseSectionNames, openCaseSection, shownCaseSection } from '../testing/caseSections';
import { exposedNames, getExposed, Keyboard, press, render, setPlatform, type, type Rendered } from '../testing/reactNativeStandIn';
import { clearHeldDrafts } from '../testing/retainedDraftHarness';
import { stubSessionWriter } from '../testing/stubSessionWriter';
import palette from '../theme/palette.json';
import { stewardMeetingGuide } from '../../../../src/lib/stewardMeetingGuide.js';
import { CASE_DRAFT_SCOPE, coordinatorNoteSurface } from './caseRetainedDrafts';
import { memberCaseWordsWait, noteSurface } from './MemberCaseActions';
import { memberCaseActionsCopy } from './memberCaseActionsCopy';

type Assignment = 'assigned' | 'unassigned' | 'loading' | 'unknown';
const port = vi.hoisted(() => ({
  app: {} as Record<string, unknown>,
  assignment: 'assigned' as Assignment,
  loadCaseDetail: vi.fn<(userID: string, caseID: string, staff: boolean) => Promise<MemberCaseDetail | null>>(),
  share: vi.fn<typeof shareMemberCasePacket>(),
  attachment: { mounts: 0, unmounts: 0 },
  // What the screen handed each staff card and the sheet.
  props: {} as Record<string, Record<string, unknown>>,
  haptic: vi.fn(async () => undefined),
  push: vi.fn<(href: unknown) => void>(),
  retryAssignment: vi.fn(),
  readers: vi.fn<(caseId: string | null) => Promise<CaseReaders>>(),
  // How many times each staff card's stand-in was mounted.
  mounts: {} as Record<string, number>,
}));

// A staff card's stand-in: a control named for the card, keeping what it was handed.
const card = vi.hoisted(() => (name: string) => async () => {
  const { Pressable } = await import('../testing/reactNativeStandIn');
  return { [name]: (props: Record<string, unknown>) => {
    port.props[name] = props;
    useEffect(() => { port.mounts[name] = (port.mounts[name] ?? 0) + 1; }, []);
    return h(Pressable, { accessibilityLabel: name });
  } };
});

vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../services/haptics', () => ({ haptics: { select: port.haptic } }));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock('../services/privateFileAccess', () => ({ privateFileApiOrigin: () => 'https://app.unionground.example' }));
vi.mock('expo-crypto', () => ({ randomUUID: () => `attempt-${Math.random().toString(36).slice(2)}` }));
vi.mock('expo-router', () => ({ useIsFocused: () => true, useLocalSearchParams: () => ({ id: 'case-1' }), useRouter: () => ({ push: port.push }), Redirect: () => null }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('../components/ui', async () => {
  const ui = await import('../testing/uiStandIn');
  return { ...ui, StatusPill: ({ label }: { label: string }) => h('span', null, label), StateMessage: ({ title, body, action }: { title: string; body?: string; action?: ReactNode }) => h('section', null, title, ' ', body, action) };
});
vi.mock('../state/AppProvider', async () => {
  const { syncedApp } = await import('../testing/retainedDraftHarness');
  return { useApp: () => syncedApp(port.app) };
});
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../services/supabase', () => ({
  captureSessionWriter: () => stubSessionWriter(() => null),
  loadCaseDetail: port.loadCaseDetail,
  createCapturedSessionRpcClient: () => ({ rpc: async () => ({ data: { released: false }, error: null }) }),
}));
vi.mock('../services/caseAccessHistory', async (importOriginal) => {
  const actual: typeof import('../services/caseAccessHistory') = await importOriginal();
  return { ...actual, recordCaseAccess: async () => 'recorded' };
});
vi.mock('../services/caseReaders', () => ({ loadMyCaseReaders: port.readers }));
vi.mock('../services/memberSwitches', () => ({ useMemberOrganizationSwitchRead: () => false }));
vi.mock('../lib/useSessionViewerTimeZone', () => ({ useSessionViewerTimeZone: () => ({ viewerZone: 'America/New_York', resolvedViewerZone: 'America/New_York' }) }));
vi.mock('../services/memberCaseActions', async (importOriginal) => {
  const actual: typeof import('../services/memberCaseActions') = await importOriginal();
  return { ...actual, verifyMemberCaseAccess: async () => true, listMemberRetaliationReports: async () => ({ kind: 'read', value: [] }) };
});
vi.mock('../services/casePacket', () => ({ casePacketSharingAvailable: async () => true, shareMemberCasePacket: port.share }));
vi.mock('../components/DateTimeField', () => ({ DateTimeField: () => null }));
vi.mock('../components/PinnedHeader', () => ({ PinnedHeaderScreen: ({ children, ...props }: { children?: ReactNode; screenName?: string }) => { port.props.header = props; return h('div', { 'data-bar': props.screenName }, children); } }));
// The shared sheet, as far as this screen is concerned: a titled dialog that
// is on screen only while open and is told where focus returns.
vi.mock('../components/BottomSheet', () => ({
  BottomSheet: (props: { open: boolean; title: string; onClose: () => void; returnFocusRef?: unknown; children?: ReactNode }) => {
    port.props.sheet = props;
    return props.open ? h('div', { role: 'dialog', 'aria-label': props.title }, props.children) : null;
  },
}));
// A panel that holds a picked file in its own state, as the real one does.
vi.mock('../components/AttachmentPanel', async () => {
  const { Pressable } = await import('../testing/reactNativeStandIn');
  return {
    AttachmentPanel: () => {
      const [picked, setPicked] = useState(false);
      useEffect(() => { port.attachment.mounts += 1; return () => { port.attachment.unmounts += 1; }; }, []);
      return h(Pressable, { accessibilityLabel: picked ? 'Uploading evidence.pdf' : 'Attach an issue document', onPress: () => setPicked(true) });
    },
  };
});
vi.mock('../components/CompassCaseHelp', card('CompassCaseHelp'));
vi.mock('../components/WageClaimDeadlinesCard', card('WageClaimDeadlinesCard'));
vi.mock('./PayAndProofSharedSections', card('MobileCaseAttachedPayProofSection'));
vi.mock('./CaseStewardAssignment', card('CaseStewardAssignment'));
vi.mock('./CaseHandoffCard', card('CaseHandoffCard'));
vi.mock('./CaseRowTopicCards', () => ({ CaseRowTopicCard: () => null }));
vi.mock('./StewardCaseNoteCard', card('StewardCaseNoteCard'));
// What the guide offers to share has its own suite (stewardMemberShare.screen.test.tsx).
vi.mock('../services/stewardMessages', () => ({ listMyStewardMessageRecipients: async () => null, sendMyStewardMessage: vi.fn() }));
vi.mock('./StewardEscalationCards', card('StewardHelpCard'));
vi.mock('./MemberContactLogCard', card('MemberContactLogCard'));
vi.mock('./CoordinatorCaseWritesCard', card('CoordinatorCaseWritesCard'));
vi.mock('./StaffCaseWorkflowTools', card('StaffCaseWorkflowTools'));
vi.mock('./CoordinatorStaffCaseTools', card('CoordinatorStaffCaseTools'));
vi.mock('./StewardCaseAccessLimits', card('StewardCaseAccessLimits'));
vi.mock('./useAssignedStewardCase', () => ({ useAssignedStewardCase: () => ({ assignment: port.assignment, retry: port.retryAssignment }) }));

const { default: CaseDetailScreen } = await import('../../app/issue/[id]');

const accessToken = `e30.${Buffer.from(JSON.stringify({ session_id: '1baf12f1-398a-46cb-942e-96461019e562' })).toString('base64url')}.test`;
const reads = { dashboard: true, memberships: true, staff: true };
const packetDetails = { articles: null, description: null, incidentDate: null, remedySought: null, filingStatus: null, stewardName: null, coordinatorName: null };

function caseRow(ownerID: string | undefined, updatedAt = '2026-12-10T12:00:00Z'): MemberCase {
  return { id: 'case-1', ownerID, reference: 'GR-2026-41960', title: 'Overtime assignment out of order', deadline: null, caseType: 'Pay', step: 'filed', status: 'active', updatedAt };
}
function person(userID: string, roles: string[], language: NativeLanguage, row: MemberCase, chapterID = 'chapter-a') {
  return {
    mode: 'authenticated', session: { user: { id: userID }, access_token: accessToken }, sessionRestricted: false, organizationID: 'org-a',
    authorizedRoles: roles, memberLanguage: language,
    dashboard: { member: { id: userID, chapterID, language }, cases: [row] },
    chapterMemberships: [{ chapterID, organizationID: 'org-a', selected: true }],
    captureAccountSessionGuard: () => () => true, resumeDraftReads: reads,
  };
}

let screen: Rendered | null = null;
const container = () => screen!.container;
// As a person reads it, without the unseen character that holds a role name together.
const shown = () => (screen!.container.textContent ?? '').replaceAll('\u2060', '');
const names = () => exposedNames(container());
const flush = () => act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
// Every commit as a person could read it: the bar's name and the page leave together or they do not.
const commits: string[] = [];
const drawn = () => h(Profiler, { id: 'case', onRender: () => { if (screen) commits.push(screen.container.innerHTML); } }, h(CaseDetailScreen));
async function show(app: Record<string, unknown>, detail: MemberCaseDetail) {
  port.app = app;
  port.loadCaseDetail.mockResolvedValue(detail);
  screen = await render(drawn());
  await flush();
}
async function redraw(app: Record<string, unknown>) {
  port.app = app;
  commits.length = 0;
  await screen!.rerender(drawn());
  await flush();
}

beforeEach(() => {
  clearHeldDrafts();
  port.assignment = 'assigned';
  port.attachment = { mounts: 0, unmounts: 0 };
  port.props = {};
  port.mounts = {};
  port.share.mockResolvedValue('closed');
  port.readers.mockReset().mockResolvedValue({ state: 'open', contact: null });
});
afterEach(async () => { await screen?.unmount(); screen = null; setPlatform('ios'); port.loadCaseDetail.mockReset(); port.share.mockReset(); port.haptic.mockClear(); port.push.mockClear(); port.retryAssignment.mockClear(); vi.restoreAllMocks(); });

const memberNotice = Object.keys(spanish).find((english) => english.startsWith('You, the committee member assigned to your issue and campaign leads who cover you'))!;
const staffNotice = Object.keys(spanish).find((english) => english.startsWith('The worker, the committee member assigned to the issue and campaign leads who cover the worker'))!;
const catalogue: Record<string, string> = spanish;

describe.each<NativeLanguage>(['en', 'es'])('the worker’s issue sections in %s', (language) => {
  const t = nativeUiText(language);
  const copy = memberCaseActionsCopy[language];
  const own = caseRow('member-a');
  const detail: MemberCaseDetail = { item: own, updates: [], packetDetails };
  const member = () => person('member-a', [], language, own);

  it('offers Status, Timeline, Evidence and Safety, opens on Status, and shows one section at a time', async () => {
    await show(member(), detail);
    expect(caseSectionNames(container())).toEqual([t('Status'), t('Timeline'), t('Evidence'), t('Safety')]);
    expect(container().querySelector('[data-testid="case-sections"]')?.getAttribute('role')).toBe('tablist');
    expect(shownCaseSection(container())).toBe(t('Status'));
    expect(names()).toEqual(expect.arrayContaining(['WageClaimDeadlinesCard', 'CompassCaseHelp', t('Open messages')]));
    for (const elsewhere of [copy.note, t('Issue timeline'), 'Attach an issue document', t('Export issue packet'), copy.safety]) expect(names()).not.toContain(elsewhere);

    const keyboard = vi.spyOn(Keyboard, 'dismiss');
    await openCaseSection(container(), t('Timeline'));
    expect(port.haptic).toHaveBeenCalledTimes(1);
    // A field in the section being left must not keep the keyboard up while hidden.
    expect(keyboard).toHaveBeenCalledTimes(1);
    expect(shownCaseSection(container())).toBe(t('Timeline'));
    expect(names()).toEqual(expect.arrayContaining([copy.note, t('Issue timeline')]));
    for (const elsewhere of ['WageClaimDeadlinesCard', t('Open messages'), 'Attach an issue document', copy.safety]) expect(names()).not.toContain(elsewhere);

    await openCaseSection(container(), t('Evidence'));
    expect(names()).toEqual(expect.arrayContaining([t('Export issue packet'), 'Attach an issue document', 'MobileCaseAttachedPayProofSection']));
    for (const elsewhere of [copy.note, t('Issue timeline'), copy.safety, 'WageClaimDeadlinesCard']) expect(names()).not.toContain(elsewhere);

    await openCaseSection(container(), t('Safety'));
    expect(names()).toContain(copy.safety);
    for (const elsewhere of [copy.note, t('Issue timeline'), 'Attach an issue document', 'WageClaimDeadlinesCard']) expect(names()).not.toContain(elsewhere);
    // The staff rows of sections and their cards never reach a member.
    for (const staff of ['CaseHandoffCard', t('Overview'), t('Files'), t('Tools'), 'MemberContactLogCard', 'StaffCaseWorkflowTools']) expect(names()).not.toContain(staff);
  });

  // #14158 (AS3): the member's own case says who their Steward is now.
  it('names the people on the issue, and tells the worker that a new committee member loses nothing', async () => {
    const stays = t('{name} is the committee member for this issue now. If that changes, the notes and documents stay on the issue, and your new committee member can read them.', { name: 'Ana Ruiz' });
    await show(member(), { ...detail, assignees: { steward: 'Ana Ruiz', coordinator: 'Jo Park' } });
    expect(shown()).toContain(`${t('On this issue')}${t('Committee {name}', { name: 'Ana Ruiz' })} · ${t('Campaign lead {name}', { name: 'Jo Park' })}`);
    expect(shown()).toContain(stays);
    const cases: [NonNullable<MemberCaseDetail['assignees']>, string][] = [
      [{ steward: '', coordinator: '' }, caseReadersText(language)('caseReaders.open')],
      [{ steward: null, coordinator: '' }, t('Name not available')],
      [{ steward: '', coordinator: 'Jo Park' }, t('Campaign lead {name}', { name: 'Jo Park' })],
    ];
    for (const [assignees, words] of cases) {
      await screen?.unmount();
      await show(member(), { ...detail, assignees });
      expect(shown()).toContain(`${t('On this issue')}${words}`);
      expect(shown()).not.toContain(stays);
    }
    // A closed case keeps the names, without a promise about a next Steward.
    await screen?.unmount();
    const closed = { ...own, status: 'resolved' };
    await show(person('member-a', [], language, closed), { ...detail, item: closed, assignees: { steward: 'Ana Ruiz', coordinator: '' } });
    expect(shown()).toContain(t('Committee {name}', { name: 'Ana Ruiz' }));
    expect(shown()).not.toContain(stays);
  });

  // A case that nobody can open says so, and the button leads to the person the member can write to.
  it('refreshes the same unassigned issue without trusting an old or late answer', async () => {
    const say = caseReadersText(language);
    const unassigned = { ...detail, assignees: { steward: '', coordinator: '' } };
    const refresh = async () => {
      port.loadCaseDetail.mockResolvedValue({ ...unassigned });
      await redraw(person('member-a', [], language, { ...own }));
    };
    await show(member(), unassigned);
    expect(shown()).toContain(say('caseReaders.open'));
    port.readers.mockResolvedValue({ state: 'nobody', contact: null });
    await refresh();
    expect(shown()).toContain(say('caseReaders.nobodyInPerson'));
    let resolveLate!: (answer: CaseReaders) => void;
    const late = new Promise<CaseReaders>((resolve) => { resolveLate = resolve; });
    port.readers.mockReturnValue(late);
    await refresh();
    expect(shown()).not.toContain(say('caseReaders.nobodyInPerson'));
    port.readers.mockResolvedValue({ state: 'open', contact: null });
    await refresh();
    expect(shown()).toContain(say('caseReaders.open'));
    port.readers.mockResolvedValue({ state: 'unknown', contact: null });
    await refresh();
    await act(async () => resolveLate({ state: 'open', contact: null }));
    expect(shown()).toContain(say('caseReaders.unknown'));
    expect(shown()).not.toContain(say('caseReaders.open'));
  });

  it('says when nobody can open the issue, or when that could not be checked, and never promises a review', async () => {
    const say = caseReadersText(language);
    const nobody = { ...detail, assignees: { steward: '', coordinator: '' } };
    port.readers.mockResolvedValue({ state: 'nobody', contact: { kind: 'administrator', person: { id: 'admin-1', name: 'Ana Ruiz' } } });
    await show(member(), nobody);
    expect(port.readers).toHaveBeenCalledWith('case-1');
    expect(container().textContent).toContain(`${t('On this issue')}${t('Nobody yet')}${say('caseReaders.nobody', { contact: say('caseReaders.contact.administrator') })}`);
    await press(getExposed(container(), say('caseReaders.write.administrator')));
    expect(port.push).toHaveBeenCalledWith({ pathname: '/officer-contact', params: { to: 'admin-1' } });
    await screen?.unmount();
    port.readers.mockResolvedValue({ state: 'nobody', contact: null });
    await show(member(), nobody);
    expect(container().textContent).toContain(say('caseReaders.nobodyInPerson'));
    await screen?.unmount();
    port.readers.mockResolvedValue({ state: 'unknown', contact: null });
    await show(member(), nobody);
    expect(container().textContent).toContain(say('caseReaders.unknown'));
    expect(container().textContent).not.toContain(say('caseReaders.open'));
    // Somebody holds it: nothing is asked.
    await screen?.unmount();
    port.readers.mockClear();
    await show(member(), { ...detail, assignees: { steward: 'Ana Ruiz', coordinator: '' } });
    expect(port.readers).not.toHaveBeenCalled();
  });

  // #15864: the member reads their own words back, with the contract articles they named.
  it('shows the worker what they wrote, on Status only', async () => {
    const intake = { description: 'Three overtime hours are missing.', incidentDate: '2026-12-12', remedySought: 'Pay the three hours.', filingStatus: null };
    await show(member(), { ...detail, intake, packetDetails: { ...packetDetails, articles: 'Article 21' } });
    const card = container().querySelector('[data-testid="case-intake"]')?.textContent ?? '';
    for (const line of ['Three overtime hours are missing.', 'Pay the three hours.', `${t('Informal or filed')}${t('Not recorded')}`]) expect(card).toContain(line);
    expect(container().textContent).not.toContain(t('Name not available'));
    await openCaseSection(container(), t('Timeline'));
    expect(names()).not.toContain(t('Issue details'));
  });

  it('leaves Safety out, as three equal sections, where the worker’s reports are not available', async () => {
    // No verified sign-in id: the member's case actions, and so Safety, are not offered.
    await show({ ...member(), session: { user: { id: 'member-a' } } }, detail);
    expect(caseSectionNames(container())).toEqual([t('Status'), t('Timeline'), t('Evidence')]);
    expect(names()).not.toContain(copy.safety);
  });

  it('returns to Status when Safety is withdrawn while open, and stays there when it comes back', async () => {
    await show(member(), detail);
    await openCaseSection(container(), t('Safety'));
    expect(shownCaseSection(container())).toBe(t('Safety'));
    // A reread of the same case, in the same scope, no longer names the reader as its member.
    const moved = caseRow(undefined, '2026-12-11T12:00:00Z');
    port.loadCaseDetail.mockResolvedValue({ item: moved, updates: [] });
    await redraw(person('member-a', [], language, moved));
    expect(caseSectionNames(container())).toEqual([t('Status'), t('Timeline'), t('Evidence')]);
    expect(shownCaseSection(container())).toBe(t('Status'));
    expect(names()).toContain(t('Open messages'));
    const back = caseRow('member-a', '2026-12-12T12:00:00Z');
    port.loadCaseDetail.mockResolvedValue({ item: back, updates: [], packetDetails });
    await redraw(person('member-a', [], language, back));
    expect(caseSectionNames(container())).toHaveLength(4);
    expect(shownCaseSection(container())).toBe(t('Status'));
  });

  it('keeps a typed note, a picked file and the open section across sections and a session check, and starts over on a campaign change', async () => {
    await show(member(), detail);
    await openCaseSection(container(), t('Timeline'));
    await press(getExposed(container(), copy.note));
    await type(getExposed(container(), copy.noteBody), 'Called the supervisor on Monday.');
    await openCaseSection(container(), t('Evidence'));
    await press(getExposed(container(), 'Attach an issue document'));
    expect(names()).toContain('Uploading evidence.pdf');
    await openCaseSection(container(), t('Status'));
    await openCaseSection(container(), t('Safety'));
    const note = () => container().querySelector<HTMLTextAreaElement>('[data-testid="case-member-note"] textarea');
    expect(note()?.value).toBe('Called the supervisor on Monday.');
    expect(container().querySelector('[aria-label="Uploading evidence.pdf"]')).not.toBeNull();
    expect(port.attachment).toEqual({ mounts: 1, unmounts: 0 });

    // The session check a picker's return causes: covered, protected state cleared, then back.
    await openCaseSection(container(), t('Evidence'));
    await redraw({ ...member(), mode: 'booting', dashboard: null, resumeDraftReads: { dashboard: false, memberships: false, staff: false } });
    expect(port.attachment).toEqual({ mounts: 1, unmounts: 0 });
    await redraw(member());
    expect(shownCaseSection(container())).toBe(t('Evidence'));
    expect(names()).toContain('Uploading evidence.pdf');
    expect(port.attachment).toEqual({ mounts: 1, unmounts: 0 });
    await openCaseSection(container(), t('Timeline'));
    expect((getExposed(container(), copy.noteBody) as HTMLTextAreaElement).value).toBe('Called the supervisor on Monday.');

    // Another chapter is another scope: the first section, and nothing typed for the old one.
    await redraw(person('member-a', [], language, own, 'chapter-b'));
    expect(shownCaseSection(container())).toBe(t('Status'));
    expect(container().innerHTML).not.toContain('Called the supervisor on Monday.');
  });

  it('keeps the open section and the open access notice when a token refresh redraws the screen before its memberships return', async () => {
    await show(member(), detail);
    await openCaseSection(container(), t('Safety'));
    await press(getExposed(container(), t('See exact access details')));
    expect(container().querySelector('[role="dialog"]')).not.toBeNull();
    // Signed in, the memberships not read yet: the scope reads as changed, and is not.
    await redraw({ ...member(), chapterMemberships: [], resumeDraftReads: { dashboard: false, memberships: false, staff: false } });
    expect(caseSectionNames(container())).toEqual([t('Status'), t('Timeline'), t('Evidence'), t('Safety')]);
    expect(shownCaseSection(container())).toBe(t('Safety'));
    expect(container().querySelector('[role="dialog"]')).not.toBeNull();
    await redraw(member());
    expect(shownCaseSection(container())).toBe(t('Safety'));
    expect(container().querySelector('[role="dialog"]')).not.toBeNull();
    expect(port.attachment).toEqual({ mounts: 1, unmounts: 0 });
  });

  // After one failed refresh the forms of a case stay closed until somebody
  // refreshes; the page says so once, on whichever section is open.
  it('says once why the issue’s forms stay closed after a failed check, and tries again', async () => {
    const refresh = vi.fn(async () => undefined);
    await show(member(), detail);
    await redraw({ ...member(), refresh, resumeDraftReads: { dashboard: false, memberships: false, staff: false } });
    const line = t('Your saved work could not be checked. Try again.');
    expect(container().textContent).not.toContain(line);
    await act(async () => { noteResumeDraftReadFailure({ status: 500 }); });
    const inTurn: ('Timeline' | 'Safety' | 'Status')[] = ['Timeline', 'Safety', 'Status'];
    for (const section of inTurn) {
      await openCaseSection(container(), t(section));
      expect((container().textContent ?? '').split(line)).toHaveLength(2);
    }
    await press(getExposed(container(), t('Try again')));
    expect(refresh).toHaveBeenCalledExactlyOnceWith('user-refresh');
    await redraw(member());
    expect(container().textContent).not.toContain(line);
  });

  it('says it on the worker’s own issue after a refused staff read too, because their words are still kept', async () => {
    await show(member(), detail);
    await redraw({ ...member(), resumeDraftReads: { dashboard: true, memberships: true, staff: false } });
    await act(async () => { noteResumeDraftReadFailure({ status: 403, code: '42501' }); });
    expect(container().textContent).toContain(t('Your saved work could not be checked. Try again.'));
  });

  it('says a failed packet export on every other section, and only once under Evidence', async () => {
    port.share.mockResolvedValue('timeline');
    await show(member(), detail);
    await openCaseSection(container(), t('Evidence'));
    await press(getExposed(container(), t('Export issue packet')));
    await flush();
    const failure = t('The full issue timeline could not be read. No packet was shared. Try again.');
    const alerts = () => [...container().querySelectorAll('[role="alert"]')].filter((alert) => !alert.closest('[aria-hidden="true"]')).map((alert) => alert.textContent);
    expect(alerts()).toEqual([failure]);
    await openCaseSection(container(), t('Status'));
    expect(alerts()).toEqual([t('Packet export on the Evidence tab: {reason}', { reason: failure })]);
    if (language === 'es') expect(alerts()[0]).toBe(`Exportación del expediente en la pestaña Evidencia: ${failure}`);
  });

  it('puts one sentence on who can see the issue above the sections and opens the whole text, word for word, in the shared sheet', async () => {
    await show(member(), detail);
    const summary = t("In short: you, the committee member assigned to your issue, and the campaign leads and committee members who cover you. Those who cover you can lose that access; the exact details say when. The committee member assigned to your issue and the campaign leads who can see it can also see how it ended, and when. People with the Advisor, Admin or campaign chair role in the organization and the issue's campaign lead can see the issue's details and history, even when it is restricted (the Advisor role only while it is not restricted). If your issue is listed as overdue in the campaign overview, your campaign's Admin and campaign chair can see its reference, step and deadline, but not its title or your name.");
    const line = t("You, the committee member assigned to your issue and its campaign lead, the campaign leads and committee members who cover you, and people with the Advisor, Admin or campaign chair role in the organization can see this issue; not all of them can open your documents.");
    const page = container().textContent;
    expect(page).toContain(line);
    expect(page).not.toContain(summary);
    expect(page.indexOf(line)).toBeLessThan(page.indexOf(`${t('Status')}${t('Timeline')}`));
    for (const section of [t('Timeline'), t('Evidence'), t('Safety'), t('Status')]) {
      await openCaseSection(container(), section);
      expect(names()).toContain(t('See exact access details'));
    }
    const full = language === 'es' ? catalogue[memberNotice]! : memberNotice;
    expect(container().textContent).not.toContain(full);
    expect(container().querySelector('[role="dialog"]')).toBeNull();
    await press(getExposed(container(), t('See exact access details')));
    const sheet = container().querySelector('[role="dialog"]')!;
    expect(sheet.getAttribute('aria-label')).toBe(t('Who can see this issue'));
    expect(sheet.textContent).toBe(summary + full);
    expect(port.props.sheet?.returnFocusRef).toBeTruthy();
    await act(async () => { (port.props.sheet!.onClose as () => void)(); });
    expect(container().querySelector('[role="dialog"]')).toBeNull();
  });
});

describe.each<NativeLanguage>(['en', 'es'])('the staff issue sections in %s', (language) => {
  const t = nativeUiText(language);
  const theirs = caseRow('member-b');
  const detail: MemberCaseDetail = { item: theirs, updates: [{ id: 'u1', caseID: 'case-1', body: 'Filed with the employer.', createdAt: '2026-12-09T12:00:00Z' }] };
  const staff = (role: 'steward' | 'coordinator') => person(`${role}-s`, [role], language, theirs);

  it('names the people on the issue to staff, without the words written to the worker', async () => {
    await show(staff('coordinator'), { ...detail, assignees: { steward: 'Ana Ruiz', coordinator: '' } });
    expect(shown()).toContain(`${t('On this issue')}${t('Committee {name}', { name: 'Ana Ruiz' })}`);
    expect(shown()).not.toContain(t('{name} is the committee member for this issue now. If that changes, the steps, deadlines, notes and documents stay on the issue, and your new committee member can read them.', { name: 'Ana Ruiz' }));
    await screen?.unmount();
    await show(staff('coordinator'), { ...detail, assignees: { steward: '', coordinator: '' } });
    expect(shown()).toContain(`${t('On this issue')}${t('Nobody yet')}`);
  });

  it('gives the issue’s committee member Overview, Timeline, Files and Tools, with the worker contact log on Overview', async () => {
    await show(staff('steward'), detail);
    expect(caseSectionNames(container())).toEqual([t('Overview'), t('Timeline'), t('Files'), t('Tools')]);
    expect(shownCaseSection(container())).toBe(t('Overview'));
    expect(names()).toEqual(expect.arrayContaining(['StewardCaseNoteCard', 'MemberContactLogCard', 'CompassCaseHelp', t('Open messages')]));
    expect(port.props.MemberContactLogCard).toMatchObject({ memberID: 'member-b', caseID: 'case-1', caseReference: 'GR-2026-41960' });
    for (const elsewhere of ['Attach an issue document', 'StaffCaseWorkflowTools']) expect(names()).not.toContain(elsewhere);

    await openCaseSection(container(), t('Timeline'));
    expect(names()).toContain(t('Issue timeline'));
    expect(names()).not.toContain('MemberContactLogCard');

    await openCaseSection(container(), t('Files'));
    expect(names()).toEqual(expect.arrayContaining(['Attach an issue document', 'MobileCaseAttachedPayProofSection']));
    expect(names()).not.toContain(t('Export issue packet'));

    await openCaseSection(container(), t('Tools'));
    expect(names()).toContain('StaffCaseWorkflowTools');
    expect(port.props.StaffCaseWorkflowTools).toMatchObject({ caseID: 'case-1' });
    // #15200: the case's steward sees the access controls disabled, never the coordinator's tools.
    expect(port.props.StewardCaseAccessLimits).toMatchObject({ caseID: 'case-1' });
    for (const elsewhere of ['MemberContactLogCard', 'Attach an issue document', 'CoordinatorStaffCaseTools', 'CaseStewardAssignment']) expect(names()).not.toContain(elsewhere);
    // The member's own rows of sections and cards never reach staff on another member's case.
    for (const members of [t('Status'), t('Evidence'), t('Safety'), memberCaseActionsCopy[language].note, memberCaseActionsCopy[language].safety]) expect(names()).not.toContain(members);
  });

  // #15864: the person who gets the case reads what the member wrote, and whose case it is.
  it.each<'steward' | 'coordinator'>(['steward', 'coordinator'])('shows a %s who the worker is and what was written when the issue was opened, on Overview only', async (role) => {
    const intake = { description: 'Three overtime hours are missing.', incidentDate: '2026-12-12', remedySought: 'Pay the three hours.', filingStatus: 'informal' };
    await show(staff(role), { ...detail, memberName: 'Hoa Dinh', intake, articles: 'Article 21' });
    const card = () => container().querySelector('[data-testid="case-intake"]')?.textContent ?? '';
    expect(container().textContent).toContain(`${t('Worker')}Hoa Dinh`);
    for (const line of [t('Issue details'), 'Three overtime hours are missing.', '2026', 'Pay the three hours.', t('Informal: not filed with the employer')]) expect(card()).toContain(line);
    // Staff read the clause once, beside the current step.
    expect(card()).not.toContain('Article 21');
    expect(names()).toContain(t('Issue details'));
    await openCaseSection(container(), t('Timeline'));
    expect(names()).not.toContain(t('Issue details'));
    await screen!.unmount(); screen = null; clearHeldDrafts();
    await show(staff(role), { ...detail, memberName: null });
    expect(container().textContent).toContain(`${t('Worker')}${t('Name not available')}`);
    // A reread whose name read failed keeps the name on screen.
    await screen!.unmount(); screen = null; clearHeldDrafts();
    await show(staff(role), { ...detail, memberName: 'Hoa Dinh' });
    port.loadCaseDetail.mockClear();
    port.loadCaseDetail.mockResolvedValue({ ...detail, memberName: null, memberNameUnread: true });
    const touched = caseRow('member-b', '2026-12-11T12:00:00Z');
    await redraw(person(`${role}-s`, [role], language, touched));
    expect(port.loadCaseDetail).toHaveBeenCalledTimes(1);
    expect(container().textContent).toContain(`${t('Worker')}Hoa Dinh`);
    // #16739: the server gives this reader none any more, for example after a role ended.
    port.loadCaseDetail.mockResolvedValue({ ...detail, memberName: null });
    await redraw(person(`${role}-s`, [role], language, caseRow('member-b', '2026-12-11T13:00:00Z')));
    expect(port.loadCaseDetail).toHaveBeenCalledTimes(2);
    expect(container().textContent).toContain(`${t('Worker')}${t('Name not available')}`);
    expect(container().textContent).not.toContain('Hoa Dinh');
  });

  // #16739 (December 30, 2026, 12a): when the person, the place or a held role ends, the page starts over, empty,
  // and asks the server again.
  describe.each<'ios' | 'android'>(['ios', 'android'])('an issue after its staff role ended, on %s', (platform) => {
    const ended = t('Your issue access changed. Reopen the issue and try again.');
    const erased = chapterBudgetCopy(language).discardBody;
    const intake = { description: 'Three overtime hours are missing.', incidentDate: null, remedySought: 'Pay the three hours.', filingStatus: null };
    // A title can name the member too, in its subject and after it.
    const named = { ...theirs, title: 'Overtime of Hoa Dinh · Test worker · GR-2026-41960' };
    const whole: MemberCaseDetail = { ...detail, item: named, memberName: 'Hoa Dinh', intake, articles: 'Article 21', assignees: { steward: 'Ana Ruiz', coordinator: '' } };
    const secrets = ['Overtime of', 'Test worker', theirs.reference, 'Filed with the employer.', 'Three overtime hours are missing.', 'Pay the three hours.', 'Hoa Dinh', 'Ana Ruiz'];
    const officer = (roles: string[], more: Record<string, unknown> = {}) => {
      const app = person('officer-s', roles, language, theirs);
      return { ...app, confirmedMembershipScope: [{ chapterID: 'chapter-a', organizationID: 'org-a' }], dashboard: { ...app.dashboard, cases: [] }, ...more };
    };
    const page = () => container().textContent ?? '';
    const offScreen = () => {
      for (const words of secrets) expect(page()).not.toContain(words);
      for (const control of ['Attach an issue document', 'Uploading evidence.pdf', t('Issue timeline'), 'StewardCaseNoteCard']) expect(names()).not.toContain(control);
      expect(container().querySelector('[data-testid="case-sections"]')).toBeNull();
      expect(port.props.header?.screenName).toBe(t('Issue'));
      // Not in a single commit on the way here, either.
      for (const commit of commits) for (const words of secrets) expect(commit).not.toContain(words);
    };
    const lost = () => port.loadCaseDetail.mockRejectedValue(new TypeError('Network request failed'));
    beforeEach(() => { setPlatform(platform); });

    it.each<['steward' | 'coordinator', string[]]>([['steward', []], ['coordinator', []], ['coordinator', ['steward']], ['steward', ['advisor']]])('takes the issue of a %s off the screen at once when the roles become %j, says so and offers to read again', async (before, after) => {
      await show(officer([before]), whole);
      for (const words of secrets) expect(page()).toContain(words);
      expect(port.props.header?.screenName).toBe('Overtime of Hoa Dinh');
      await openCaseSection(container(), t('Files'));
      await press(getExposed(container(), 'Attach an issue document'));
      port.loadCaseDetail.mockReturnValue(new Promise(() => undefined));
      await redraw(officer(after));
      offScreen();
      expect(port.attachment.unmounts).toBe(1);
      expect(page()).toContain(ended);
      expect(page()).not.toContain(erased);
    });

    it('stays off the screen through failed reads, and shows only what a new read gives', async () => {
      await show(officer(['steward']), whole);
      lost();
      await redraw(officer([]));
      offScreen();
      expect(page()).toContain(ended);
      expect(page()).toContain(t('This issue didn’t load. Check your connection and try again.'));
      await press(getExposed(container(), t('Try again')));
      await flush();
      offScreen();
      expect(page()).toContain(ended);
      expect(port.loadCaseDetail).toHaveBeenLastCalledWith('officer-s', 'case-1', false);
      // The server has no case for this person any more.
      port.loadCaseDetail.mockResolvedValue(null);
      await press(getExposed(container(), t('Try again')));
      await flush();
      offScreen();
      expect(page()).toContain(ended);
    });

    it('gives the issue’s own worker their view from a new read only', async () => {
      const own = { ...whole, item: { ...caseRow('officer-s'), title: named.title } };
      await show(officer(['coordinator']), own);
      let answer!: (value: MemberCaseDetail) => void;
      port.loadCaseDetail.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
      await redraw(officer([]));
      offScreen();
      const asMember: MemberCaseDetail = { ...own, memberName: undefined };
      await act(async () => { answer({ ...asMember, updates: [{ id: 'u2', caseID: 'case-1', body: 'Read as the worker.', createdAt: '2026-12-10T12:00:00Z' }], packetDetails }); });
      await flush();
      expect(caseSectionNames(container())).toContain(t('Evidence'));
      expect(page()).toContain('Read as the worker.');
      expect(page()).not.toContain('Filed with the employer.');
      expect(page()).not.toContain(ended);
    });

    it.each<[string, Record<string, unknown>]>([
      ['chapter', { confirmedMembershipScope: [{ chapterID: 'chapter-b', organizationID: 'org-a' }], chapterMemberships: [{ chapterID: 'chapter-b', organizationID: 'org-a', selected: true }] }],
      ['union', { organizationID: 'org-b', confirmedMembershipScope: [{ chapterID: 'chapter-c', organizationID: 'org-b' }], chapterMemberships: [{ chapterID: 'chapter-c', organizationID: 'org-b', selected: true }] }],
    ])('goes also when another %s gives the person no staff role', async (_place, place) => {
      await show(officer(['steward']), whole);
      lost();
      await redraw(officer([], place));
      offScreen();
      expect(page()).toContain(ended);
    });

    // The app publishes a confirmed move first and reads the new roles after it. Until then no role is known.
    it.each(['held', 'failed'])('goes in one commit after a confirmed move while the new roles are unread, also when the new reads are %s', async (how) => {
      await show(officer(['steward']), whole);
      await press(getExposed(container(), t('See exact access details')));
      if (how === 'held') port.loadCaseDetail.mockReturnValue(new Promise(() => undefined)); else lost();
      const unread = { authorizedRoles: [], staffRoleChoices: [], organizationID: null, dashboard: null, resumeDraftReads: { dashboard: false, memberships: false, staff: false } };
      const moved = { confirmedMembershipScope: [{ chapterID: 'chapter-b', organizationID: 'org-a' }], chapterMemberships: [{ chapterID: 'chapter-b', organizationID: 'org-a', selected: true }] };
      await redraw(officer([], { ...unread, ...moved }));
      offScreen();
      expect(container().querySelector('[role="dialog"]')).toBeNull();
      expect(page()).toContain(ended);
      await redraw(officer([], { ...unread, ...moved, refreshing: false }));
      offScreen();
    });

    it('goes by the staff answer alone when the other reads could not be confirmed', async () => {
      await show(officer(['steward', 'coordinator'], { staffRoleChoices: ['steward', 'coordinator'] }), whole);
      lost();
      await redraw(officer(['steward'], { resumeDraftReads: { dashboard: false, memberships: false, staff: true } }));
      offScreen();
    });

    it('starts over for another sign-in of the same person', async () => {
      await show(officer(['steward']), whole);
      port.loadCaseDetail.mockReturnValue(new Promise(() => undefined));
      const other = `e30.${Buffer.from(JSON.stringify({ session_id: '2baf12f1-398a-46cb-942e-96461019e562' })).toString('base64url')}.test`;
      await redraw(officer(['steward'], { session: { user: { id: 'officer-s' }, access_token: other } }));
      offScreen();
    });

    const again = (updatedAt: string) => officer(['steward'], { dashboard: { ...officer(['steward']).dashboard, cases: [caseRow('member-b', updatedAt)] } });
    const refusals: [string, () => void, string][] = [
      ['answers that there is no such issue for them', () => { port.loadCaseDetail.mockResolvedValue(null); }, 'This record may have moved, or your access may have changed.'],
      ['refuses it', () => { port.loadCaseDetail.mockRejectedValue({ code: '42501', message: 'permission denied', status: 403 }); }, 'Your account can’t open this issue.'],
    ];
    it.each(refusals)('goes in one commit when the server %s, says why, and asks once more, not on and on', async (_how, refuse, why) => {
      await show(officer(['steward']), whole);
      refuse();
      await redraw(again('2026-12-11T12:00:00Z'));
      for (const commit of commits) expect(commit.includes('data-bar="Overtime of Hoa Dinh"'), commit).toBe(commit.includes('Filed with the employer.'));
      commits.length = 0;
      offScreen();
      expect(page()).toContain(t(why as Parameters<typeof t>[0]));
      expect(port.loadCaseDetail).toHaveBeenCalledTimes(3);
      port.loadCaseDetail.mockResolvedValue(whole);
      await press(getExposed(container(), t('Try again')));
      await flush();
      expect(page()).toContain('Overtime of');
    });

    // A card's save ends with a new read of the case. It belongs to the page the save was pressed on.
    it.each(refusals)('is not brought back by a card of the old page after the server %s', async (_how, refuse) => {
      await show(officer(['coordinator']), whole);
      const changed = port.props.StaffCaseWorkflowTools!.onChanged as () => Promise<unknown>;
      let slow!: (value: MemberCaseDetail) => void;
      port.loadCaseDetail.mockReturnValueOnce(new Promise((resolve) => { slow = resolve; }));
      const out = changed();
      refuse();
      await redraw({ ...again('2026-12-11T12:00:00Z'), authorizedRoles: ['coordinator'] });
      commits.length = 0;
      offScreen();
      const asked = port.loadCaseDetail.mock.calls.length;
      port.loadCaseDetail.mockResolvedValue(whole);
      await act(async () => { slow(whole); await out; await changed(); });
      await flush();
      offScreen();
      expect(port.loadCaseDetail).toHaveBeenCalledTimes(asked);
    });

    it.each(refusals)('goes when the read after a card’s own save is the one in which the server %s', async (_how, refuse, why) => {
      await show(officer(['coordinator']), whole);
      refuse();
      const changed = port.props.StaffCaseWorkflowTools!.onChanged as () => Promise<unknown>;
      await act(async () => { await changed(); });
      await flush();
      commits.length = 0;
      offScreen();
      expect(page()).toContain(t(why as Parameters<typeof t>[0]));
    });

    it('keeps the issue while the same role cannot read it, and while the roles are not known', async () => {
      await show(officer(['steward']), whole);
      await openCaseSection(container(), t('Files'));
      await press(getExposed(container(), 'Attach an issue document'));
      lost();
      await redraw(officer(['steward'], { dashboard: { ...officer(['steward']).dashboard, cases: [caseRow('member-b', '2026-12-11T12:00:00Z')] } }));
      expect(page()).toContain(t('We couldn’t check whether you can still open this issue. Try again.'));
      for (const words of secrets) expect(page()).toContain(words);
      await redraw({ ...officer(['steward']), mode: 'booting' });
      await redraw(officer([], { resumeDraftReads: { ...reads, staff: false } }));
      await redraw(officer(['steward']));
      for (const words of secrets) expect(page()).toContain(words);
      expect(names()).toContain('Uploading evidence.pdf');
      expect(page()).not.toContain(ended);
    });

    it('says that unsent words were erased, also after the issue could be read again, and only when there were any', async () => {
      port.app = officer(['coordinator']);
      await show(port.app, whole);
      const typeNote = (app: Parameters<typeof retainedDraftKey>[0]) => act(async () => {
        writeRetainedDraft(retainedDraftKey(app, coordinatorNoteSurface, 'case-1', CASE_DRAFT_SCOPE), { value: { note: 'Call Hoa back.' }, uncertain: false, failed: null, attempt: null, basis: null });
      });
      await typeNote(port.app as Parameters<typeof retainedDraftKey>[0]);
      lost();
      await redraw(officer(['steward']));
      offScreen();
      expect(page()).toContain(erased);
      expect(page()).not.toContain('Call Hoa back.');
      port.loadCaseDetail.mockResolvedValue(whole);
      await press(getExposed(container(), t('Try again')));
      await flush();
      expect(page()).toContain('Overtime of');
      expect(page()).toContain(erased);
      expect(page()).not.toContain(ended);
    });

    it('says so also when the note on their own issue, which no role ends, is still kept', async () => {
      port.app = officer(['coordinator']);
      await show(port.app, whole);
      const app = port.app as Parameters<typeof retainedDraftKey>[0];
      const own = retainedDraftKey(app, noteSurface, JSON.stringify(['case-1']), 'member-chapter');
      await act(async () => {
        writeRetainedDraft(own, { value: { body: 'My own words.', occurredOn: '' }, uncertain: false, failed: null, attempt: null, basis: null });
        writeRetainedDraft(retainedDraftKey(app, coordinatorNoteSurface, 'case-1', CASE_DRAFT_SCOPE), { value: { note: 'Call Hoa back.' }, uncertain: false, failed: null, attempt: null, basis: null });
      });
      expect(memberCaseWordsWait('case-1')).toBe(true);
      lost();
      await redraw(officer(['steward']));
      offScreen();
      expect(memberCaseWordsWait('case-1')).toBe(true);
      expect(page()).toContain(erased);
    });

    it('says so after a confirmed move, too, when nothing of the new place could be read', async () => {
      port.app = officer(['coordinator']);
      await show(port.app, whole);
      await act(async () => {
        writeRetainedDraft(retainedDraftKey(port.app as Parameters<typeof retainedDraftKey>[0], coordinatorNoteSurface, 'case-1', CASE_DRAFT_SCOPE), { value: { note: 'Call Hoa back.' }, uncertain: false, failed: null, attempt: null, basis: null });
      });
      lost();
      const chapterMemberships = [{ chapterID: 'chapter-b', organizationID: 'org-a', selected: true }];
      confirmResumeDraftMemberships('officer-s', chapterMemberships);
      await redraw(officer([], { chapterMemberships, confirmedMembershipScope: [{ chapterID: 'chapter-b', organizationID: 'org-a' }], organizationID: null, dashboard: null, resumeDraftReads: { dashboard: false, memberships: false, staff: false } }));
      offScreen();
      expect(page()).toContain(erased);
    });

    // What counts is the role a person holds, not the one they look through.
    const both = (picked: 'steward' | 'coordinator', more: Record<string, unknown> = {}) => officer([picked], { staffRoleChoices: ['steward', 'coordinator'], chosenStaffRole: picked, ...more });
    it('keeps the issue and its name while the person only looks through another role they hold', async () => {
      await show(both('coordinator'), whole);
      port.loadCaseDetail.mockResolvedValue({ ...whole, memberName: null, memberNameUnread: true });
      await redraw(both('steward'));
      for (const words of secrets) expect(page()).toContain(words);
      lost();
      await redraw(both('coordinator'));
      for (const words of secrets) expect(page()).toContain(words);
      expect(page()).not.toContain(ended);
    });

    it('takes the issue off the screen in another campaign, also when both roles are held there and none is picked', async () => {
      await show(both('steward'), whole);
      lost();
      const elsewhere = { confirmedMembershipScope: [{ chapterID: 'chapter-b', organizationID: 'org-a' }], chapterMemberships: [{ chapterID: 'chapter-b', organizationID: 'org-a', selected: true }] };
      await redraw(officer(['steward', 'coordinator'], { staffRoleChoices: ['steward', 'coordinator'], chosenStaffRole: null, ...elsewhere }));
      offScreen();
      expect(page()).toContain(ended);
    });

    it('does not bring the name back once the campaign lead role itself is taken away', async () => {
      await show(both('steward'), whole);
      lost();
      // The picked role stays the same: only the other one is gone.
      await redraw(officer(['steward'], { staffRoleChoices: [], chosenStaffRole: null }));
      offScreen();
      expect(page()).toContain(ended);
      const unnamed: MemberCaseDetail = { ...whole, item: theirs, memberName: null, memberNameUnread: true };
      port.loadCaseDetail.mockResolvedValue(unnamed);
      await press(getExposed(container(), t('Try again')));
      await flush();
      expect(page()).toContain(`${t('Worker')}${t('Name not available')}`);
      expect(page()).not.toContain('Hoa Dinh');
      lost();
      await redraw(officer(['steward'], { staffRoleChoices: [], chosenStaffRole: null, dashboard: { ...officer(['steward']).dashboard, cases: [caseRow('member-b', '2026-12-11T12:00:00Z')] } }));
      expect(page()).toContain(theirs.reference);
      expect(page()).not.toContain('Hoa Dinh');
    });
  });

  // #14158 (AS4): Ask for help, on an open case, for the Steward who holds it.
  it('offers Ask for help on Overview only to the committee member who holds the open issue', async () => {
    await show(staff('steward'), detail);
    expect(names()).toContain('StewardHelpCard');
    expect(port.props.StewardHelpCard).toMatchObject({ caseID: 'case-1', reference: 'GR-2026-41960' });
    const closed = { ...theirs, status: 'resolved' };
    await screen!.unmount(); screen = null; clearHeldDrafts();
    await show(person('steward-s', ['steward'], language, closed), { ...detail, item: closed });
    expect(names()).not.toContain('StewardHelpCard');
    await screen!.unmount(); screen = null; clearHeldDrafts();
    port.assignment = 'unassigned';
    await show(staff('coordinator'), detail);
    expect(names()).not.toContain('StewardHelpCard');
  });

  it('gives a campaign lead the notes card on Overview and the assignment, outcome, status and access tools on Tools', async () => {
    port.assignment = 'unassigned';
    await show(staff('coordinator'), detail);
    expect(caseSectionNames(container())).toEqual([t('Overview'), t('Timeline'), t('Files'), t('Tools')]);
    expect(names()).toEqual(expect.arrayContaining(['MemberContactLogCard', 'CoordinatorCaseWritesCard']));
    expect(port.props.CoordinatorCaseWritesCard?.staffTools).toBe(false);
    await openCaseSection(container(), t('Tools'));
    expect(names()).toEqual(expect.arrayContaining(['CaseStewardAssignment', 'CaseHandoffCard', 'StaffCaseWorkflowTools', 'CoordinatorStaffCaseTools']));
    expect(port.props.CoordinatorStaffCaseTools).toMatchObject({ caseID: 'case-1' });
    expect(names()).not.toContain('StewardCaseAccessLimits');
  });

  it('offers no empty Tools section, and leaves Tools for Overview when its tools go away', async () => {
    port.assignment = 'loading';
    await show(staff('steward'), detail);
    expect(caseSectionNames(container())).toEqual([t('Overview'), t('Timeline'), t('Files'), t('Tools')]);
    await openCaseSection(container(), t('Tools'));
    expect(container().textContent).toContain(t('Checking issue assignment…'));
    // The check answers that the case is another steward's.
    port.assignment = 'unassigned';
    await redraw({ ...port.app });
    expect(caseSectionNames(container())).toEqual([t('Overview'), t('Timeline'), t('Files')]);
    expect(shownCaseSection(container())).toBe(t('Overview'));
    for (const tool of ['StaffCaseWorkflowTools', 'MemberContactLogCard']) expect(container().querySelector(`[aria-label="${tool}"]`)).toBeNull();
  });

  it('says a failed assignment check above the sections, with its retry, on the section the issue opened on', async () => {
    port.assignment = 'unknown';
    await show(staff('steward'), detail);
    // The failure is not a section of its own.
    expect(caseSectionNames(container())).toEqual([t('Overview'), t('Timeline'), t('Files')]);
    expect(shownCaseSection(container())).toBe(t('Overview'));
    const alerts = () => [...container().querySelectorAll('[role="alert"]')].filter((alert) => !alert.closest('[aria-hidden="true"]')).map((alert) => alert.textContent);
    for (const section of [t('Overview'), t('Timeline'), t('Files')]) {
      await openCaseSection(container(), section);
      expect(alerts()).toEqual([t('Issue tools could not be loaded.')]);
    }
    const page = container().textContent;
    expect(page.indexOf(t('Issue tools could not be loaded.'))).toBeLessThan(page.indexOf(`${t('Overview')}${t('Timeline')}`));
    await press(getExposed(container(), t('Try again')));
    expect(port.retryAssignment).toHaveBeenCalledTimes(1);
  });

  it('keeps the open section and the file panel through a session check, and opens Overview for another hat', async () => {
    await show(staff('steward'), detail);
    await openCaseSection(container(), t('Files'));
    await press(getExposed(container(), 'Attach an issue document'));
    await redraw({ ...staff('steward'), mode: 'booting', dashboard: null, authorizedRoles: [], resumeDraftReads: { dashboard: false, memberships: false, staff: false } });
    expect(port.attachment).toEqual({ mounts: 1, unmounts: 0 });
    // With the hat read as absent the row stays the staff one, so no card changes slot and remounts.
    expect(caseSectionNames(container()).slice(0, 3)).toEqual([t('Overview'), t('Timeline'), t('Files')]);
    expect(shownCaseSection(container())).toBe(t('Files'));
    await redraw(staff('steward'));
    // (Filing deadlines and Compass help leave while signed out of 'authenticated', as before.)
    expect(shownCaseSection(container())).toBe(t('Files'));
    expect(names()).toContain('Uploading evidence.pdf');
    expect(port.attachment).toEqual({ mounts: 1, unmounts: 0 });
    port.assignment = 'unassigned';
    await redraw(person('steward-s', ['coordinator'], language, theirs));
    expect(shownCaseSection(container())).toBe(t('Overview'));
  });

  it('words the sentence, the summary and the full notice for a staff reader', async () => {
    await show(staff('steward'), detail);
    const summary = t("In short: the worker, the committee member assigned to the issue, and the campaign leads and committee members who cover the worker. Those who cover the worker can lose that access; the exact details say when. The committee member assigned to the issue and the campaign leads who can see it can also see how it ended, and when. People with the Advisor, Admin or campaign chair role in the organization and the issue's campaign lead can see the issue's details and history, even when it is restricted (the Advisor role only while it is not restricted). If the issue is listed as overdue in the campaign overview, the campaign's Admin and campaign chair can see its reference, step and deadline, but not its title or the worker's name.");
    const line = t("The worker, the committee member assigned to the issue and its campaign lead, the campaign leads and committee members who cover the worker, and people with the Advisor, Admin or campaign chair role in the organization can see this issue; not all of them can open its documents.");
    const page = container().textContent;
    expect(page).toContain(line);
    expect(page).not.toContain(summary);
    expect(page.indexOf(line)).toBeLessThan(page.indexOf(`${t('Overview')}${t('Timeline')}`));
    const full = language === 'es' ? catalogue[staffNotice]! : staffNotice;
    expect(page).not.toContain(full);
    await press(getExposed(container(), t('See exact access details')));
    expect(container().querySelector('[role="dialog"]')?.textContent).toBe(summary + full);
    if (language === 'es') for (const word of [' tu ', ' tú ', ' te ', 'Tú', 'usted']) expect(`${line} ${summary} ${full}`).not.toContain(word);
  });
});

// #14158 (A2, A4, A5): what comes next, beside a recorded denial on the member's own case.
describe.each<NativeLanguage>(['en', 'es'])('after a denial in %s', (language) => {
  const t = nativeUiText(language);
  const denial = { outcome: 'denied', summary: 'The issue was denied.', recorded_at: '2026-12-20T15:00:00Z', updated_at: '2026-12-20T15:00:00Z' };
  const closed = { ...caseRow('member-a'), status: 'resolved', step: 'step_1' };
  const procedure = { steps: [
    { key: 'step_1', label: 'Step 1', position: 0 }, { key: 'step_2', label: 'Step 2', position: 1 },
    { key: 'closed', label: 'Closed', position: 2, terminal: true },
  ] };
  const detail: MemberCaseDetail = {
    item: closed, updates: [], packetDetails: { ...packetDetails, articles: 'Article 7' }, procedure, outcome: denial, transitions: [],
    deadlines: [{ id: 'due', kind: 'procedure', label: 'Step 2', due_at: '2999-01-08T22:00:00Z', time_zone: 'America/New_York', status: 'active' }],
  };
  const member = (row = closed) => ({ ...person('member-a', [], language, row), regionalFormats: { country: 'US', dateOrder: 'MDY', clock: 'h12' } });
  const words = () => container().textContent ?? '';
  const title = t('What you can do next');

  it('stays away from another outcome, an open issue and another worker’s issue', async () => {
    await show(member(), { ...detail, outcome: { ...denial, outcome: 'withdrawn' } });
    expect(words()).not.toContain(title);
    await screen!.unmount(); screen = null; clearHeldDrafts();
    const open = { ...closed, status: 'active' };
    await show(member(open), { ...detail, item: open });
    expect(words()).not.toContain(title);
    await screen!.unmount(); screen = null; clearHeldDrafts();
    await show(person('steward-a', ['steward'], language, closed), detail);
    expect(words()).not.toContain(title);
  });
});

// #14158 (AS2, W11): the Steward's guide before a meeting, on the case they hold.
describe.each<NativeLanguage>(['en', 'es'])('the meeting guide in %s', (language) => {
  const t = nativeUiText(language);
  const words = stewardMeetingGuide(language);
  const row = caseRow('member-a');
  const detail: MemberCaseDetail = { item: row, updates: [] };
  const steward = () => ({ ...person('steward-a', ['steward'], language, row), regionalFormats: { country: 'US', dateOrder: 'MDY', clock: 'h12' } });
  const seen = () => container().textContent ?? '';

  it('stays away from the worker and from a committee member who does not hold the issue', async () => {
    await show(person('member-a', [], language, row), { ...detail, packetDetails });
    expect(seen()).not.toContain(words.title);
    await screen!.unmount(); screen = null; clearHeldDrafts();
    port.assignment = 'unassigned';
    await show(steward(), detail);
    expect(seen()).not.toContain(words.title);
  });
});
