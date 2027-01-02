// @vitest-environment jsdom
// BUG-UNIONGROUND-PHONES-KEEP-A-CASE-ON-SCREEN-AFTER-ACCESS-IS-LOST-20261230: the
// real case page, its loader, its clients and the cards that save, over a network
// that is a stand-in. When the server answers that the person may not open the
// case, page, top bar, tools and speech leave it together: after any refused save,
// after a refresh and on return to the page. Only the case row says so. Without an
// answer the case stays and the page says that it could not check.
import { act, createElement as h, Profiler, useEffect, useState, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nativeUiText, type NativeLanguage } from '../lib/nativeUiCopy';
import type { MemberCase } from '../models/member';
import type { shareMemberCasePacket } from '../services/casePacket';
import type { CaseReaders } from '../services/caseReaders';
import { openCaseSection } from '../testing/caseSections';
import { AccessibilityInfo, exposedNames, getExposed, press, render, setPlatform, type, type Rendered } from '../testing/reactNativeStandIn';
import { memberCaseActionsCopy } from './memberCaseActionsCopy';
import { clearHeldDrafts } from '../testing/retainedDraftHarness';
import { staffCaseTestSession } from '../testing/staffCaseFixtures';
import palette from '../theme/palette.json';
import { escalationWord } from '../../../../src/lib/stewardEscalation.js';

type Assignment = 'assigned' | 'unassigned' | 'loading' | 'unknown';
const port = vi.hoisted(() => ({
  app: {} as Record<string, unknown>,
  assignment: 'assigned' as Assignment,
  share: vi.fn<typeof shareMemberCasePacket>(),
  // What the screen handed each staff card and the sheet.
  props: {} as Record<string, Record<string, unknown>>,
  haptic: vi.fn(async () => undefined),
  push: vi.fn<(href: unknown) => void>(),
  retryAssignment: vi.fn(),
  readers: vi.fn<(caseId: string | null) => Promise<CaseReaders>>(),
  focused: true, said: [] as string[],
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
vi.mock('../services/haptics', () => ({ haptics: { select: port.haptic, success: port.haptic, warning: port.haptic } }));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock('../services/privateFileAccess', () => ({ privateFileApiOrigin: () => 'https://app.unionground.example' }));
vi.mock('expo-crypto', () => ({ randomUUID: () => `attempt-${Math.random().toString(36).slice(2)}` }));
vi.mock('expo-router', () => ({ useIsFocused: () => port.focused, useLocalSearchParams: () => ({ id: 'case-1' }), useRouter: () => ({ push: port.push }), Redirect: () => null }));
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
// The server, as far as this page asks it. The clients, the case loader and the
// cards' own services are the real ones: only the network under them is not.
type Answer = { status?: number; body?: unknown } | 'lost';
const server = vi.hoisted(() => ({
  open: true, row: {} as Record<string, unknown>,
  // Set for one test: what a table, a function or the quiet question answers. A promise is an answer that is late.
  tables: {} as Record<string, () => unknown>, rpcs: {} as Record<string, () => unknown>, question: null as null | (() => unknown),
  asked: [] as string[],
}));
const NO_ANSWER = 'fetch failed: Could not connect to the server.';
const refusedBy = (message = 'not permitted for Hoa Dinh'): Answer => ({ status: 403, body: { code: '42501', message, details: null, hint: null } });
async function network(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
  const sealed = url.pathname === '/api/sensitive-content' ? (JSON.parse(String(init?.body)) as { operation: string }).operation : null;
  const name = sealed ?? url.pathname.split('/').pop() ?? '';
  const isRpc = sealed !== null || url.pathname.includes('/rpc/');
  const select = url.searchParams.get('select') ?? '';
  const quiet = !isRpc && name === 'member_cases' && select === 'id' && !url.searchParams.has('organization_id');
  server.asked.push(quiet ? 'question' : name);
  const own = isRpc ? server.rpcs[name] : quiet ? server.question ?? server.tables[name] : server.tables[name];
  const rows = name === 'member_cases' ? (server.open ? [server.row] : []) : [];
  let answer = (own ? await own() : undefined) as Answer | undefined;
  answer ??= isRpc ? { body: null } : { body: rows };
  if (answer === 'lost') throw new TypeError(NO_ANSWER);
  const status = answer.status ?? 200;
  let body = answer.body;
  const one = new Headers(init?.headers).get('Accept')?.includes('vnd.pgrst.object') === true;
  if (status < 400 && one && Array.isArray(body)) {
    if (body.length !== 1) return new Response(JSON.stringify({ code: 'PGRST116', message: 'no rows', details: null, hint: null }), { status: 406, headers: { 'content-type': 'application/json' } });
    body = body[0];
  }
  const count = Array.isArray(body) ? body.length : 1;
  return new Response(JSON.stringify(body ?? null), { status, headers: { 'content-type': 'application/json', 'content-range': count ? `0-${count - 1}/*` : '*/*' } });
}
vi.mock('react-native-url-polyfill/auto', () => ({}));
vi.mock('../lib/config', () => ({ mobileConfig: { backendConfigured: true, supabaseUrl: 'https://unionground-sample.supabase.co', supabasePublishableKey: 'public-test-key', portalBaseUrl: 'https://sample.unionground.example' } }));
vi.mock('../lib/secureSessionStorage', () => ({ createBackendScopedSessionStorage: () => ({}) }));
vi.mock('@supabase/supabase-js', async (original) => {
  const sdk: typeof import('@supabase/supabase-js') = await original();
  return { ...sdk, createClient: (url: string, key: string, options: NonNullable<Parameters<typeof sdk.createClient>[2]>) => {
    const shared = Boolean(options.auth?.storage);
    const client = sdk.createClient(url, key, { ...options, db: { ...options.db, retry: false } as never, auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
    if (shared) client.auth.getSession = (async () => ({ data: { session: port.app.session }, error: null })) as typeof client.auth.getSession;
    return client;
  } };
});
vi.mock('../services/caseAccessHistory', async (importOriginal) => {
  const actual: typeof import('../services/caseAccessHistory') = await importOriginal();
  return { ...actual, recordCaseAccess: async () => 'recorded' };
});
vi.mock('../services/caseReaders', () => ({ loadMyCaseReaders: port.readers }));
vi.mock('../services/memberSwitches', () => ({ useMemberOrganizationSwitchRead: () => false }));
vi.mock('../lib/useSessionViewerTimeZone', () => ({ useSessionViewerTimeZone: () => ({ viewerZone: 'America/New_York', resolvedViewerZone: 'America/New_York' }) }));
vi.mock('../services/casePacket', () => ({ casePacketSharingAvailable: async () => true, shareMemberCasePacket: port.share }));
vi.mock('../components/DateTimeField', async () => {
  const { Pressable } = await import('../testing/reactNativeStandIn');
  return { DateTimeField: ({ onChange }: { onChange: (date: Date) => void }) => h(Pressable, { accessibilityLabel: 'Pick the time', onPress: () => onChange(new Date('2026-12-09T15:00:00Z')) }) };
});
vi.mock('../components/PinnedHeader', () => ({ PinnedHeaderScreen: ({ children, ...props }: { children?: ReactNode; screenName?: string }) => { port.props.header = props; return h('div', { 'data-bar': props.screenName }, children); } }));
// The shared sheet, as far as this screen is concerned: a titled dialog that
// is on screen only while open and is told where focus returns.
vi.mock('../components/BottomSheet', () => ({
  BottomSheet: (props: { open: boolean; title: string; onClose: () => void; returnFocusRef?: unknown; children?: ReactNode }) => {
    port.props.sheet = props;
    return props.open ? h('div', { role: 'dialog', 'aria-label': props.title }, props.children) : null;
  },
}));
// The panel is the real one; the phone's own file work under it is not.
const files = vi.hoisted(() => ({ rows: [] as { id: string; filename: string }[], openRefused: false, released: [] as string[] }));
vi.mock('expo-file-system', () => ({ File: class {}, Directory: class {}, Paths: { cache: { uri: 'file:///cache' } } }));
vi.mock('expo/fetch', () => ({ fetch: () => { throw new Error('not used'); } }));
vi.mock('expo-sharing', () => ({ isAvailableAsync: async () => true, shareAsync: async () => undefined }));
vi.mock('expo-image-picker', () => ({}));
vi.mock('expo-image-manipulator', () => ({}));
vi.mock('expo-document-picker', () => ({}));
vi.mock('../services/attachments', async (importOriginal) => {
  const actual: typeof import('../services/attachments') = await importOriginal();
  const candidate = { uri: 'file:///cache/picked.pdf', filename: 'picked.pdf', mimeType: 'application/pdf', sizeBytes: 12 };
  return { ...actual,
    listAuthorizedAttachments: async () => files.rows.map((row) => ({ ...row, targetID: 'case-1', bucketID: 'case-files', objectName: 'x', mimeType: 'application/pdf', sizeBytes: 12, createdAt: '2026-12-10T12:00:00Z', uploadedBy: 'officer-s' })),
    pickAuthorizedDocument: async () => ({ ...candidate }),
    readStagedTextPreview: async () => null,
    copyStagedAttachmentCandidate: async (from: object, filename: string) => ({ ...from, filename }),
    cleanupAttachmentCandidate: async (gone: { filename: string } | null) => { if (gone) files.released.push(gone.filename); },
    openAuthorizedAttachment: async () => { if (files.openRefused) throw new actual.AttachmentError('authorization', 'That attachment is no longer available through your current authorization.'); },
    // The first step of a real upload: the record is asked for with the person's own client.
    uploadAuthorizedAttachment: async (_target: unknown, _file: unknown, { writer }: { writer: { client: () => Promise<{ rpc: (name: string, args: object) => PromiseLike<{ error: unknown }> }> } }) => {
      const { error } = await (await writer.client()).rpc('begin_member_case_file_upload', { p_case_id: 'case-1' });
      if (error) throw new actual.AttachmentError('authorization', 'Access to upload attachments was refused.');
    },
  };
});
vi.mock('../components/CompassCaseHelp', card('CompassCaseHelp'));
vi.mock('../components/WageClaimDeadlinesCard', card('WageClaimDeadlinesCard'));
vi.mock('./PayAndProofSharedSections', card('MobileCaseAttachedPayProofSection'));
vi.mock('./CaseStewardAssignment', card('CaseStewardAssignment'));
vi.mock('./CaseHandoffCard', card('CaseHandoffCard'));
// The note card stands for a card that holds typed words.
vi.mock('./StewardCaseNoteCard', async () => {
  const { TextInput } = await import('../testing/reactNativeStandIn');
  return { StewardCaseNoteCard: (props: Record<string, unknown>) => {
    const [words, setWords] = useState('');
    port.props.StewardCaseNoteCard = props;
    return h(TextInput, { accessibilityLabel: 'Note on the issue', value: words, onChangeText: setWords });
  } };
});
vi.mock('./MemberContactLogCard', card('MemberContactLogCard'));
vi.mock('./CoordinatorCaseWritesCard', card('CoordinatorCaseWritesCard'));
vi.mock('./CoordinatorStaffCaseTools', card('CoordinatorStaffCaseTools'));
vi.mock('./StewardCaseAccessLimits', card('StewardCaseAccessLimits'));
vi.mock('./useAssignedStewardCase', () => ({ useAssignedStewardCase: () => ({ assignment: port.assignment, retry: port.retryAssignment }) }));

const { default: CaseDetailScreen } = await import('../../app/issue/[id]');

let screen: Rendered | null = null;
const container = () => screen!.container;
const settle = async () => { for (let turn = 0; turn < 4; turn += 1) await flush(); };
const flush = () => act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
// Every commit as a person could read it: the bar's name and the page leave together or they do not.
const commits: string[] = [];
const drawn = () => h(Profiler, { id: 'case', onRender: () => { if (screen) commits.push(screen.container.innerHTML); } }, h(CaseDetailScreen));
async function redraw(app: Record<string, unknown>) {
  port.app = app;
  commits.length = 0;
  await screen!.rerender(drawn());
  await settle();
}

beforeEach(() => {
  clearHeldDrafts();
  vi.stubGlobal('fetch', network);
  Object.assign(port, { assignment: 'assigned', props: {}, mounts: {}, focused: true, said: [] });
  Object.assign(server, { open: true, tables: {}, rpcs: {}, question: null, asked: [] });
  Object.assign(files, { rows: [], openRefused: false, released: [] });
  server.rpcs = {
    get_grievance_identity_visibility: () => ({ body: { private: false, canChange: true } }),
    get_case_row_topic: () => ({ body: { shown: false, chapterShown: false, canChange: true } }),
    list_steward_message_recipients: () => ({ body: { recipients: [{ userId: 'coordinator-1', name: 'Jo Park', initials: 'JP', named: true }] } }),
    can_write_assigned_steward_case_files: () => ({ body: true }),
    list_retaliation: () => ({ body: { data: { reports: [], nextCursor: null } } }),
    get_my_chapter_memberships: () => ({ body: [{ chapterId: 'chapter-a', organizationId: 'org-a', selected: true }] }),
  };
  server.tables = {
    member_case_updates: () => ({ body: [{ id: 'u1', case_id: 'case-1', body: 'Filed with the employer.', created_at: '2026-12-10T12:00:00Z', occurred_on: null }] }),
    member_profiles: () => ({ body: [{ full_name: 'Hoa Dinh' }] }),
  };
  port.readers.mockReset().mockResolvedValue({ state: 'open', contact: null });
  const hear = (...words: unknown[]) => { port.said.push(String(words[0])); };
  vi.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(hear);
  vi.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions').mockImplementation(hear);
});
afterEach(async () => { await screen?.unmount(); screen = null; setPlatform('ios'); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe.each<['ios' | 'android', NativeLanguage]>([['ios', 'en'], ['ios', 'es'], ['android', 'en'], ['android', 'es']])('an issue whose access has ended (%s, %s)', (platform, language) => {
  const t = nativeUiText(language);
  const say = (english: string, spanishWords: string) => (language === 'es' ? spanishWords : english);
  const unchecked = say('We couldn’t check whether you can still open this issue. Try again.', 'No pudimos comprobar si todavía puedes abrir este asunto. Inténtalo de nuevo.');
  const notLoaded = say('This issue didn’t load. Try again.', 'No se pudo cargar este asunto. Inténtalo de nuevo.');
  const moved = t('This record may have moved, or your access may have changed.');
  const cannot = t('Your account can’t open this issue.');
  const notPermitted = say('Your current role or assignment does not permit this change.', 'Tu función o asignación actual no permite este cambio.');
  const member = memberCaseActionsCopy[language];
  const title = 'Overtime of Hoa Dinh · Test worker · GR-2026-41960';
  const secrets = ['Overtime of', 'Test worker', 'GR-2026-41960', 'Filed with the employer.', 'Three overtime hours are missing.', 'Pay the three hours.'];
  const theirs: MemberCase = { id: 'case-1', ownerID: 'member-b', reference: 'GR-2026-41960', title, deadline: null, caseType: 'Pay', step: 'filed', status: 'active', updatedAt: '2026-12-10T12:00:00Z' };
  const person = (userID: string, roles: string[], more: Record<string, unknown> = {}) => ({
    mode: 'authenticated', session: staffCaseTestSession(userID), sessionRestricted: false, organizationID: 'org-a', authorizedRoles: roles, memberLanguage: language,
    dashboard: { member: { id: userID, chapterID: 'chapter-a', language, fullName: 'Someone' }, cases: [theirs] }, confirmedMembershipScope: [{ chapterID: 'chapter-a', organizationID: 'org-a' }],
    chapterMemberships: [{ chapterID: 'chapter-a', organizationID: 'org-a', selected: true }],
    captureAccountSessionGuard: () => () => true, resumeDraftReads: { dashboard: true, memberships: true, staff: true }, ...more,
  });
  const steward = (more: Record<string, unknown> = {}) => person('officer-s', ['steward'], more);
  const page = () => container().textContent ?? '';
  const onScreen = () => {
    for (const words of secrets) expect(page()).toContain(words);
    expect(port.props.header?.screenName).toBe('Overtime of Hoa Dinh');
  };
  const open = async (app: Record<string, unknown> = steward()) => {
    setPlatform(platform);
    port.app = app;
    server.row = { id: 'case-1', user_id: 'member-b', reference: 'GR-2026-41960', title, deadline: null, case_type: 'Pay', step: 'filed', status: 'active', updated_at: '2026-12-10T12:00:00Z',
      steward_name: 'Ana Ruiz', coordinator_name: null, steward_user_id: 'officer-s', coordinator_user_id: null, time_zone: 'America/New_York', articles: 'Article 21',
      description: 'Three overtime hours are missing.', incident_date: null, remedy_sought: 'Pay the three hours.', filing_status: null };
    screen = await render(drawn());
    await settle();
    onScreen();
    commits.length = 0;
    server.asked.length = 0;
  };
  const gone = (why = moved) => {
    for (const words of [...secrets, 'Hoa Dinh', 'Ana Ruiz']) expect(container().innerHTML).not.toContain(words);
    for (const control of [t('Issue timeline'), 'Note on the issue', t('Refresh attachments'), say('More issue tools', 'Más herramientas del asunto')]) expect(exposedNames(container())).not.toContain(control);
    expect(container().querySelector('[data-testid="case-sections"], [role="dialog"]')).toBeNull();
    expect(port.props.header?.screenName).toBe(t('Issue'));
    expect(page()).toContain(t('Issue not available'));
    expect(page()).toContain(why);
    // The name in the top bar and the case were never apart on the way here.
    for (const commit of commits) expect(commit.includes('data-bar="Overtime of Hoa Dinh"'), commit).toBe(commit.includes('Filed with the employer.'));
    for (const words of [...secrets, 'Hoa Dinh']) expect(port.said.join(' ')).not.toContain(words);
  };
  const questions = () => server.asked.filter((name) => name === 'question').length;
  const later = () => { let answer!: (value: Answer) => void; const promise = new Promise<Answer>((resolve) => { answer = resolve; }); return { promise, answer: async (value: Answer) => { await act(async () => { answer(value); }); await settle(); } }; };
  const tap = async (label: string) => { await press(getExposed(container(), label)); await settle(); };
  const leave = async () => { port.focused = false; await redraw(port.app); };
  const comeBack = async () => { port.focused = true; await redraw(port.app); };
  const typed = () => (getExposed(container(), 'Note on the issue') as HTMLInputElement).value;
  const typeReason = async () => { await openCaseSection(container(), t('Overview')); await type(getExposed(container(), 'Note on the issue'), 'Meeting held on Monday'); };
  const stillTyped = async () => { await openCaseSection(container(), t('Overview')); expect(typed()).toBe('Meeting held on Monday'); };
  /** From now on the server gives this person no such case, or refuses it. */
  const endAccess = (how: 'none' | 'refused' = 'none') => {
    server.open = false;
    if (how === 'refused') server.tables.member_cases = () => refusedBy('permission denied for Hoa Dinh');
  };
  // The sealed endpoint has its own words for a refusal.
  const refuse = (rpc: string) => { server.rpcs[rpc] = () => (rpc.includes('retaliation') ? { status: 403, body: { error: 'not-authorized' } } : refusedBy()); };
  // Each opens its form and hands back the press that saves, so access can end between the two.
  const identity = async () => {
    await openCaseSection(container(), t('Tools')); await settle();
    await tap(say('More issue tools', 'Más herramientas del asunto'));
    await tap(say('Issue identity', 'Identidad del asunto'));
    return () => tap(say('Hide identity from other committee members', 'Ocultar la identidad al resto del comité'));
  };
  const topic = async () => {
    await openCaseSection(container(), t('Tools')); await settle();
    const control = [...container().querySelectorAll<HTMLElement>('[role="switch"], input[type="checkbox"]')][0];
    expect(control, page()).toBeDefined();
    return async () => { await press(control!); await settle(); };
  };
  const help = async () => () => tap(escalationWord(language, 'helpLabel', { name: 'Jo Park' }));
  const memberNote = async () => {
    await openCaseSection(container(), t('Timeline')); await settle();
    await tap(member.note);
    await type(getExposed(container(), member.noteBody), 'I spoke with my manager.');
    return () => tap(member.saveNote);
  };
  const memberReport = async () => {
    await openCaseSection(container(), t('Safety')); await settle();
    await tap(member.safety);
    const fields: ('managementPerson' | 'protectedActivity' | 'adverseAction' | 'requestedSupport')[] = ['managementPerson', 'protectedActivity', 'adverseAction', 'requestedSupport'];
    for (const field of fields) await type(getExposed(container(), member[field]), 'My shift was taken away after I spoke up.');
    await tap('Pick the time');
    const submit = [...container().querySelectorAll<HTMLElement>('button, [role="button"]')].find((control) => [control.getAttribute('aria-label'), control.textContent].includes(member.submitReport));
    expect(submit?.getAttribute('aria-description') ?? '').toBe('');
    return async () => { await press(submit!); await settle(); };
  };
  // Each save of this page that has its own way of telling a refusal, and how it is refused.
  type Save = [string, () => Promise<() => Promise<void>>, string, (() => Record<string, unknown>)?];
  const saves: Save[] = [
    ['the identity tool', identity, 'set_grievance_identity_private'],
    ['the topic switch', topic, 'set_case_row_topic'],
    ['the help message', help, 'send_steward_message'],
    ['the worker’s own note', memberNote, 'add_my_case_update', () => person('member-b', [])],
    ['the worker’s sealed report', memberReport, 'casework_submit_retaliation_report', () => person('member-b', [])],
  ];

  const endings: ('none' | 'refused')[] = ['none', 'refused'];
  it.each(saves.flatMap(([name, save, rpc, who]) => endings.map((how): [string, 'none' | 'refused', Save[1], string, Save[3]] => [name, how, save, rpc, who])))(
    'leaves the screen when %s is refused (the issue: %s)', async (_name, how, save, rpc, who) => {
      await open(who?.());
      const pressSave = await save();
      commits.length = 0;
      endAccess(how);
      refuse(rpc);
      await pressSave();
      gone(how === 'none' ? moved : cannot);
      // The new page asked once more by itself, and not on and on.
      const asked = server.asked.length;
      await settle();
      expect(server.asked).toHaveLength(asked);
    });

  it.each(saves)('keeps the page, its words and the card’s reason when only %s was refused', async (_name, save, rpc, who) => {
    await open(who?.());
    const staff = !who;
    if (staff) await typeReason();
    if (staff) await openCaseSection(container(), t('Overview'));
    const pressSave = await save();
    server.asked.length = 0;
    refuse(rpc);
    await pressSave();
    expect(server.asked).toContain(rpc);
    expect(questions()).toBeGreaterThan(0);
    // The case itself was not read again, so nothing on the page was drawn anew.
    expect(server.asked).not.toContain('member_case_updates');
    onScreen();
    expect(page()).not.toContain(unchecked);
    if (rpc === 'set_grievance_identity_private') expect(page()).toContain(notPermitted);
    if (staff) await stillTyped();
  });

  it('asks the row alone: updates that fail or never come do not hide that the issue is gone', async () => {
    for (const updates of [() => 'lost', () => ({ status: 503, body: { message: 'busy' } }), () => new Promise(() => undefined)]) {
      await open();
      const pressSave = await identity();
      commits.length = 0;
      endAccess();
      server.tables.member_case_updates = updates;
      refuse('set_grievance_identity_private');
      await pressSave();
      gone();
      await screen!.unmount(); screen = null; clearHeldDrafts();
      // The same on a read of the whole case.
      server.open = true; delete server.tables.member_cases;
      server.tables.member_case_updates = () => ({ body: [{ id: 'u1', case_id: 'case-1', body: 'Filed with the employer.', created_at: '2026-12-10T12:00:00Z', occurred_on: null }] });
      await open();
      endAccess();
      server.tables.member_case_updates = updates;
      await redraw(steward({ dashboard: { ...steward().dashboard, cases: [{ ...theirs, updatedAt: '2026-12-11T12:00:00Z' }] } }));
      gone();
      await screen!.unmount(); screen = null; clearHeldDrafts();
      server.open = true;
      server.tables.member_case_updates = () => ({ body: [{ id: 'u1', case_id: 'case-1', body: 'Filed with the employer.', created_at: '2026-12-10T12:00:00Z', occurred_on: null }] });
    }
  });

  it.each(['member_case_updates', 'casework_deadlines', 'casework_step_transitions', 'member_case_outcomes'])('never takes a readable issue away because %s was refused', async (part) => {
    await open();
    await typeReason();
    server.tables[part] = () => refusedBy('permission denied');
    await leave(); await comeBack();
    onScreen();
    expect(page()).not.toContain(unchecked);
    // A read of the whole case says only that it did not load.
    await redraw(steward({ dashboard: { ...steward().dashboard, cases: [{ ...theirs, updatedAt: '2026-12-11T12:00:00Z' }] } }));
    onScreen();
    expect(page()).toContain(notLoaded);
    expect(page()).not.toContain(cannot);
    await stillTyped();
  });

  it('takes back that the issue did not load once it was read in full, also when a newer question was answered first', async () => {
    await open();
    server.tables.casework_deadlines = () => refusedBy('permission denied');
    await redraw(steward({ dashboard: { ...steward().dashboard, cases: [{ ...theirs, updatedAt: '2026-12-11T12:00:00Z' }] } }));
    expect(page()).toContain(notLoaded);
    delete server.tables.casework_deadlines;
    const whole = later();
    server.tables.member_case_updates = () => whole.promise;
    await openCaseSection(container(), t('Tools')); await settle();
    await tap(say('More issue tools', 'Más herramientas del asunto'));
    await act(async () => { void (port.props.StewardCaseAccessLimits!.onRefresh as () => Promise<unknown>)(); });
    await leave(); await comeBack();
    expect(page()).toContain(notLoaded);
    await whole.answer({ body: [{ id: 'u1', case_id: 'case-1', body: 'Filed with the employer.', created_at: '2026-12-10T12:00:00Z', occurred_on: null }] });
    onScreen();
    expect(page()).not.toContain(notLoaded);
  });

  it('says that it could not check when the question has no answer, and lets Try again decide', async () => {
    await open();
    refuse('set_grievance_identity_private');
    server.question = () => 'lost';
    await (await identity())();
    onScreen();
    expect(page()).toContain(unchecked);
    await tap(t('Try again'));
    onScreen();
    expect(page()).not.toContain(unchecked);
    await leave(); await comeBack();
    expect(page()).toContain(unchecked);
    endAccess('refused');
    commits.length = 0;
    await tap(t('Try again'));
    gone(cannot);
  });

  it('claims nothing about the issue when a save has no answer', async () => {
    await open();
    server.rpcs.set_grievance_identity_private = () => 'lost';
    const pressSave = await identity();
    server.asked.length = 0;
    await pressSave();
    onScreen();
    expect(questions()).toBe(0);
    expect(page()).not.toContain(unchecked);
    endAccess();
    await tap(say('Refresh and check', 'Actualizar y comprobar'));
    gone();
  });

  it.each(['none', 'refused'] as ('none' | 'refused')[])('leaves the screen on return to the page (%s)', async (how) => {
    await open();
    await leave(); endAccess(how); await comeBack();
    gone(how === 'none' ? moved : cannot);
  });

  it('changes nothing on return while the issue is still open to them, and asks once each time', async () => {
    await open();
    await typeReason();
    server.asked.length = 0;
    for (const visit of [1, 2]) {
      await leave(); await comeBack();
      expect(server.asked.filter((name) => ['question', 'member_cases', 'member_case_updates'].includes(name))).toEqual(Array.from({ length: visit }, () => 'question'));
      onScreen();
      expect(typed()).toBe('Meeting held on Monday');
    }
  });

  it.each(['none', 'refused'] as ('none' | 'refused')[])('leaves the screen after the session check of a return from the background (%s)', async (how) => {
    await open();
    await redraw(steward({ mode: 'booting' }));
    endAccess(how);
    await redraw(steward());
    gone(how === 'none' ? moved : cannot);
  });

  it('says that it could not check when that session check brings no answer', async () => {
    await open();
    await redraw(steward({ mode: 'booting' }));
    server.tables.member_cases = () => 'lost';
    await redraw(steward());
    onScreen();
    expect(page()).toContain(unchecked);
  });

  it('lets no silence of an older question speak after a newer answer', async () => {
    await open();
    const first = later();
    server.question = () => first.promise;
    await leave(); await comeBack();
    server.question = null;
    await leave(); await comeBack();
    expect(questions()).toBe(2);
    onScreen();
    await first.answer('lost');
    onScreen();
    expect(page()).not.toContain(unchecked);
  });

  it.each([['the issue is open', false], ['the issue is gone', true]] as [string, boolean][])('asks once more when an older no arrives after a newer yes, and goes by that: %s', async (_name, ended) => {
    await open();
    await typeReason();
    const first = later();
    server.question = () => first.promise;
    await leave(); await comeBack();
    server.question = null;
    await leave(); await comeBack();
    if (ended) endAccess();
    commits.length = 0;
    await first.answer({ body: [] });
    expect(questions()).toBe(3);
    if (ended) gone();
    else { onScreen(); expect(typed()).toBe('Meeting held on Monday'); }
  });

  it('shows the issue again only after a new read, never from an older answer', async () => {
    await open();
    const pressSave = await identity();
    const slow = later();
    server.question = () => slow.promise;
    await leave(); await comeBack();
    server.question = null;
    commits.length = 0;
    endAccess();
    refuse('set_grievance_identity_private');
    await pressSave();
    gone();
    await slow.answer({ body: [{ id: 'case-1' }] });
    gone();
    const fresh = later();
    server.tables.member_cases = () => fresh.promise;
    await tap(t('Try again'));
    gone();
    await fresh.answer({ body: [server.row] });
    onScreen();
  });

  it('drops the answer to a question that another person has overtaken', async () => {
    await open();
    const late = later();
    server.question = () => late.promise;
    await leave(); await comeBack();
    server.question = null;
    server.tables.member_case_updates = () => ({ body: [{ id: 'u9', case_id: 'case-1', body: 'Read by the next person.', created_at: '2026-12-11T12:00:00Z', occurred_on: null }] });
    await redraw(person('officer-t', ['steward']));
    expect(page()).toContain('Read by the next person.');
    await late.answer({ body: [] });
    expect(page()).toContain('Read by the next person.');
  });

  describe('documents', () => {
    const pick = async () => {
      await openCaseSection(container(), t('Files')); await settle();
      await tap(t('Choose document'));
      await type(getExposed(container(), t('File name, without its extension')), 'Pay stub of May');
    };
    const stem = () => (getExposed(container(), t('File name, without its extension')) as HTMLInputElement).value;

    it.each([['gone', true], ['still theirs', false]] as [string, boolean][])('asks for the issue when Refresh finds no files (the issue: %s)', async (_name, ended) => {
      files.rows = [{ id: 'f1', filename: 'Warning letter.pdf' }];
      await open();
      await openCaseSection(container(), t('Files'));
      expect(page()).toContain('Warning letter.pdf');
      files.rows = [];
      if (ended) endAccess();
      server.asked.length = 0;
      await tap(t('Refresh attachments'));
      if (ended) { gone(); return; }
      expect(questions()).toBe(1);
      onScreen();
      expect(page()).not.toContain('Warning letter.pdf');
    });

    it.each([['gone', true], ['still theirs', false]] as [string, boolean][])('keeps a picked file and its name when another file is no longer there (the issue: %s)', async (_name, ended) => {
      files.rows = [{ id: 'f1', filename: 'Warning letter.pdf' }];
      await open();
      await pick();
      files.openRefused = true;
      if (ended) endAccess();
      server.asked.length = 0;
      const openButton = exposedNames(container()).find((name) => name.includes('Warning letter.pdf') && !/archive|remove|archivar|quitar|eliminar/iu.test(name));
      await tap(openButton!);
      if (ended) { gone(); return; }
      expect(questions()).toBe(1);
      onScreen();
      expect(stem()).toBe('Pay stub of May');
      expect(files.released).toEqual([]);
    });

    it('leaves the screen when an upload is refused and the issue is gone', async () => {
      await open();
      await pick();
      endAccess();
      refuse('begin_member_case_file_upload');
      await tap(t('Upload attachment'));
      gone();
    });
  });
});
