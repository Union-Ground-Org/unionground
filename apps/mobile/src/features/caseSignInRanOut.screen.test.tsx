// @vitest-environment jsdom
// #16929: the server stops taking a sign-in while somebody works on a case. The app
// renews it and asks again; that is no word about the case, a picked file or typed
// words. The real case page, documents panel, note form, file services and sign-in
// library send their own requests; the network under them refuses the old sign-in
// as the servers do. The provider's check of the sign-in is walked through in its
// own steps here; state/signInRenewal.screen.test.tsx has the real one.
import { act, createElement as h, Profiler, useEffect, useReducer, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nativeCatalogLabel, nativeUiText, type NativeLanguage } from '../lib/nativeUiCopy';
import type { MemberCase } from '../models/member';
import type { shareMemberCasePacket } from '../services/casePacket';
import type { CaseReaders } from '../services/caseReaders';
import { openCaseSection } from '../testing/caseSections';
import { AccessibilityInfo, exposedNames, getExposed, press, render, setPlatform, type, type Rendered } from '../testing/reactNativeStandIn';
import { clearHeldDrafts } from '../testing/retainedDraftHarness';
import { staffCaseTestSession } from '../testing/staffCaseFixtures';
import palette from '../theme/palette.json';

type Assignment = 'assigned' | 'unassigned' | 'loading' | 'unknown';
const port = vi.hoisted(() => ({
  app: {} as Record<string, unknown>,
  redrawn: () => { /* set when it is drawn */ },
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
vi.mock('expo-crypto', () => ({ randomUUID: () => crypto.randomUUID() }));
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
type Answer = { status?: number; body?: unknown; bytes?: Uint8Array<ArrayBuffer> } | 'lost';
const server = vi.hoisted(() => ({
  open: true, row: {} as Record<string, unknown>,
  // Set for one test: what a table, a function or the quiet question answers. A promise is an answer that is late.
  tables: {} as Record<string, () => unknown>, rpcs: {} as Record<string, (args?: never) => unknown>, question: null as null | (() => unknown),
  asked: [] as string[],
  // A sign-in the server no longer takes. The database still does for half a minute after the sign-in service (`databaseTakesIt`).
  expired: null as string | null, databaseTakesIt: false,
  // The phone cannot say who is signed in (as when a renewal gets no answer).
  unreadable: false,
  // How long the page waits for a read before it says so (20 seconds, unless a test is about that).
  patience: 20_000,
}));
const NO_ANSWER = 'fetch failed: Could not connect to the server.';
const refusedBy = (message = 'not permitted for Hoa Dinh'): Answer => ({ status: 403, body: { code: '42501', message, details: null, hint: null } });
async function network(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
  const refusedSignIn = server.expired !== null && new Headers(init?.headers).get('Authorization') === `Bearer ${server.expired}`;
  if (url.pathname.startsWith('/auth/v1/')) return auth(url.pathname, refusedSignIn);
  const sent = url.pathname.startsWith('/api/') ? JSON.parse(String(init?.body)) as { operation?: string; action?: string; fileId?: string } : null;
  const sealed = sent ? sent.operation ?? [url.pathname.slice('/api/'.length), sent.action].filter(Boolean).join(' ') : null;
  const name = sealed ?? url.pathname.split('/').pop() ?? '';
  const isRpc = sealed !== null || url.pathname.includes('/rpc/');
  const select = url.searchParams.get('select') ?? '';
  const quiet = !isRpc && name === 'member_cases' && select === 'id' && !url.searchParams.has('organization_id');
  server.asked.push(quiet ? 'question' : name);
  const own = isRpc ? server.rpcs[name] : quiet ? server.question ?? server.tables[name] : server.tables[name];
  const rows = name === 'member_cases' ? (server.open ? [server.row] : []) : [];
  const args: unknown = isRpc && !sent && init?.body ? JSON.parse(String(init.body)) : undefined;
  if (refusedSignIn && !server.databaseTakesIt && !(quiet && server.question)) {
    return url.pathname.startsWith('/api/') ? Response.json({ error: 'sensitive-document-unavailable' }, { status: 503 })
      : Response.json({ code: 'PGRST303', message: 'JWT expired', details: null, hint: null }, { status: 401 });
  }
  let answer = (own ? await (own as (args?: unknown) => unknown)(args) : undefined) as Answer | undefined;
  if (sent?.action === 'upload') answer ??= { body: { fileId: sent.fileId, status: 'uploaded' } };
  if (url.pathname === '/api/private-files') answer ??= { body: { fileId: sent?.fileId, status: 'clean' } };
  answer ??= isRpc ? { body: null } : { body: rows };
  if (answer === 'lost') throw new TypeError(NO_ANSWER);
  const status = answer.status ?? 200;
  if (answer.bytes) return new Response(answer.bytes, { status, headers: { 'content-type': 'application/pdf', 'X-Sensitive-Total-Bytes': String(answer.bytes.byteLength), 'X-Sensitive-Data-Version': 'v1' } });
  let body = answer.body;
  // One file is asked for by its id.
  const wanted = url.searchParams.get('id')?.replace('eq.', '');
  if (name === 'member_case_files' && wanted && Array.isArray(body)) body = (body as { id: string }[]).filter((row) => row.id === wanted);
  const one = new Headers(init?.headers).get('Accept')?.includes('vnd.pgrst.object') === true;
  if (status < 400 && one && Array.isArray(body)) {
    if (body.length !== 1) return new Response(JSON.stringify({ code: 'PGRST116', message: 'no rows', details: null, hint: null }), { status: 406, headers: { 'content-type': 'application/json' } });
    body = body[0];
  }
  const count = Array.isArray(body) ? body.length : 1;
  return new Response(JSON.stringify(body ?? null), { status, headers: { 'content-type': 'application/json', 'content-range': count ? `0-${count - 1}/*` : '*/*' } });
}
// The sign-in: the real library over the same network. The phone's store holds what the app has.
function auth(path: string, refused: boolean): Response {
  if (refused) { server.asked.push('sign-in'); return Response.json({ code: 403, error_code: 'bad_jwt', msg: 'invalid JWT: token is expired' }, { status: 403 }); }
  if (!path.endsWith('/user')) throw new Error(`Nothing here renews or ends a sign-in: ${path}`);
  return new Response(JSON.stringify({ ...(port.app.session as Session).user, aud: 'authenticated' }), { headers: { 'content-type': 'application/json' } });
}
const phoneStore = {
  getItem: async (key: string) => { if (server.unreadable) throw new Error('unreadable'); return (key.includes('code-verifier') || !port.app.session ? null
    : JSON.stringify({ refresh_token: 'refresh', token_type: 'bearer', expires_in: 3600, expires_at: 4_102_444_800, ...port.app.session })); },
  setItem: async () => undefined, removeItem: async () => undefined,
};
vi.mock('react-native-url-polyfill/auto', () => ({}));
vi.mock('../lib/config', () => ({ mobileConfig: { backendConfigured: true, supabaseUrl: 'https://unionground-sample.supabase.co', supabasePublishableKey: 'public-test-key', portalBaseUrl: 'https://sample.unionground.example' } }));
vi.mock('../lib/secureSessionStorage', () => ({ createBackendScopedSessionStorage: () => ({}) }));
vi.mock('@supabase/supabase-js', async (original) => {
  const sdk: typeof import('@supabase/supabase-js') = await original();
  return { ...sdk, createClient: (url: string, key: string, options: NonNullable<Parameters<typeof sdk.createClient>[2]>) => {
    const shared = Boolean(options.auth?.storage);
    const client = sdk.createClient(url, key, { ...options, db: { ...options.db, retry: false } as never, auth: shared ? { persistSession: true, storage: phoneStore, storageKey: 'phone', autoRefreshToken: false, detectSessionInUrl: false } : { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
    return client;
  } };
});
vi.mock('../services/caseAccessHistory', async (importOriginal) => {
  const actual: typeof import('../services/caseAccessHistory') = await importOriginal();
  return { ...actual, recordCaseAccess: async () => 'recorded' };
});
vi.mock('../lib/readDeadline', async (importOriginal) => {
  const actual: typeof import('../lib/readDeadline') = await importOriginal();
  return { ...actual, withReadDeadline: <T,>(request: Promise<T>, ms = server.patience) => actual.withReadDeadline(request, ms) };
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
// The panel, the upload, the safety check and the opening are the real ones, with
// their own requests. Only the phone's disk, picker and viewer are not.
const PICKED = 'file:///cache/ug-attachment-cache-v1/picked.pdf';
const disk = vi.hoisted(() => ({ held: new Map<string, Uint8Array<ArrayBuffer>>(), opened: [] as string[] }));
vi.mock('expo-file-system', () => {
  type Part = string | { uri: string };
  const uriOf = (parts: Part[]) => parts.map((part) => (typeof part === 'string' ? part : part.uri)).join('/');
  class File {
    uri: string;
    constructor(...parts: Part[]) { this.uri = uriOf(parts); }
    get exists() { return disk.held.has(this.uri); }
    get size() { return disk.held.get(this.uri)?.byteLength ?? 0; }
    create() { disk.held.set(this.uri, new Uint8Array()); }
    write(bytes: Uint8Array<ArrayBuffer>) { disk.held.set(this.uri, bytes); }
    async copy(to: { uri: string }) { disk.held.set(to.uri, disk.held.get(this.uri)!.slice()); }
    delete() { disk.held.delete(this.uri); }
    async arrayBuffer() { return disk.held.get(this.uri)!.slice().buffer; }
  }
  class Directory { uri: string; exists = true; constructor(...parts: Part[]) { this.uri = uriOf(parts); } create() {} delete() {} list() { return []; } }
  return { File, Directory, Paths: { cache: { uri: 'file:///cache' } } };
});
vi.mock('expo/fetch', () => ({ fetch: network }));
vi.mock('expo-sharing', () => ({ isAvailableAsync: async () => true, shareAsync: async (uri: string) => { disk.opened.push(uri); } }));
vi.mock('expo-image-picker', () => ({}));
vi.mock('expo-image-manipulator', () => ({}));
vi.mock('expo-document-picker', () => ({}));
vi.mock('../services/attachments', async (importOriginal) => {
  const actual: typeof import('../services/attachments') = await importOriginal();
  return { ...actual, pickAuthorizedDocument: async () => {
    disk.held.set(PICKED, new Uint8Array(12).fill(37));
    return { uri: PICKED, filename: 'picked.pdf', mimeType: 'application/pdf', sizeBytes: 12, cacheOwned: true };
  } };
});
vi.mock('../components/CompassCaseHelp', card('CompassCaseHelp'));
vi.mock('../components/WageClaimDeadlinesCard', card('WageClaimDeadlinesCard'));
vi.mock('./PayAndProofSharedSections', card('MobileCaseAttachedPayProofSection'));
vi.mock('./CaseStewardAssignment', card('CaseStewardAssignment'));
vi.mock('./CaseHandoffCard', card('CaseHandoffCard'));
vi.mock('./MemberContactLogCard', card('MemberContactLogCard'));
vi.mock('./CoordinatorCaseWritesCard', card('CoordinatorCaseWritesCard'));
vi.mock('./CoordinatorStaffCaseTools', card('CoordinatorStaffCaseTools'));
vi.mock('./StewardCaseAccessLimits', card('StewardCaseAccessLimits'));
vi.mock('./useAssignedStewardCase', () => ({ useAssignedStewardCase: () => ({ assignment: port.assignment, retry: port.retryAssignment }) }));

const CaseDetailScreen = (await import('../../app/issue/[id]')).default;

let screen: Rendered | null = null;
// Every test and every person has a sign-in of their own.
let tests = 0;
const container = () => screen!.container;
const settle = async () => {
  // Until nothing was asked for five turns: the sign-in library takes several of its own.
  for (let quiet = 0, asked = -1; quiet < 5; quiet += 1) { if (server.asked.length !== asked) { quiet = 0; asked = server.asked.length; } await flush(); }
};
const flush = () => act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
// Every commit as a person could read it: the bar's name and the page leave together or they do not.
const commits: string[] = [];
// The provider draws the app again by itself, too.
const Shown = () => { const [, again] = useReducer((count: number) => count + 1, 0); port.redrawn = again; return h(CaseDetailScreen); };
const drawn = () => h(Profiler, { id: 'case', onRender: () => { if (screen) commits.push(screen.container.innerHTML); } }, h(Shown));
async function redraw(app: Record<string, unknown>) {
  port.app = app;
  commits.length = 0;
  await screen!.rerender(drawn());
  await settle();
}

beforeEach(() => {
  clearHeldDrafts();
  tests += 1;
  vi.stubGlobal('fetch', network);
  Object.assign(port, { assignment: 'assigned', props: {}, mounts: {}, focused: true, said: [] });
  Object.assign(server, { open: true, tables: {}, rpcs: {}, question: null, asked: [], expired: null, databaseTakesIt: false, unreadable: false });
  Object.assign(server, { patience: 20_000 });
  disk.held.clear(); disk.opened.length = 0;
  server.rpcs = {
    get_grievance_identity_visibility: () => ({ body: { private: false, canChange: true } }),
    get_case_row_topic: () => ({ body: { shown: false, chapterShown: false, canChange: true } }),
    list_steward_message_recipients: () => ({ body: { recipients: [{ userId: 'coordinator-1', name: 'Jo Park', initials: 'JP', named: true }] } }),
    can_write_assigned_steward_case_files: () => ({ body: true }),
    list_retaliation: () => ({ body: { data: { reports: [], nextCursor: null } } }),
    record_member_file_opening: () => ({ body: { ok: true } }),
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
  const moved = t('This record may have moved, or your access may have changed.');
  const cannot = t('Your account can’t open this issue.');
  const title = 'Overtime of Hoa Dinh · Test worker · GR-2026-41960';
  const secrets = ['Overtime of', 'Test worker', 'GR-2026-41960', 'Filed with the employer.', 'Three overtime hours are missing.', 'Pay the three hours.'];
  const theirs: MemberCase = { id: 'case-1', ownerID: 'member-b', reference: 'GR-2026-41960', title, deadline: null, caseType: 'Pay', step: 'filed', status: 'active', updatedAt: '2026-12-10T12:00:00Z' };
  const person = (userID: string, roles: string[], more: Record<string, unknown> = {}) => ({
    mode: 'authenticated', session: staffCaseTestSession(userID, undefined, tests * 1000 + userID.charCodeAt(userID.length - 1)), sessionRestricted: false, organizationID: 'org-a', authorizedRoles: roles, memberLanguage: language,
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
    for (const control of [t('Issue timeline'), 'Reason for the step', t('Refresh attachments'), say('More issue tools', 'Más herramientas del asunto')]) expect(exposedNames(container())).not.toContain(control);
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
  const noteLabel = t('Issue note');
  const typeNote = async () => { await type(getExposed(container(), noteLabel), 'Meeting held on Monday'); };
  const stillTyped = () => expect((getExposed(container(), noteLabel) as HTMLTextAreaElement).value).toBe('Meeting held on Monday');
  /** From now on the server gives this person no such case, or refuses it. */
  const endAccess = (how: 'none' | 'refused' = 'none') => {
    server.open = false;
    if (how === 'refused') server.tables.member_cases = () => refusedBy('permission denied for Hoa Dinh');
  };
  const endings: ('none' | 'refused')[] = ['none', 'refused'];
    const LISTED = '3f0a2b1c-4d5e-4f60-8a7b-9c0d1e2f3a4b';
    const fileRow = (id: string, filename: string) => ({ id, case_id: 'case-1', bucket_id: 'case-files', object_name: `org-a/${id}`, filename, mime_type: 'application/pdf', size_bytes: 12, created_at: '2026-12-10T12:00:00Z', uploaded_by: 'officer-s' });
    const letter = fileRow(LISTED, 'Warning letter.pdf');
    const said = (english: string) => nativeCatalogLabel(language, english);
    const openLetter = () => tap(exposedNames(container()).find((name) => name.includes('Warning letter.pdf') && !/archive|remove|archivar|quitar|eliminar/iu.test(name))!);
    const stem = () => (getExposed(container(), t('File name, without its extension')) as HTMLInputElement).value;
    // The member's own case calls the section Evidence.
    const openFiles = async () => { await openCaseSection(container(), t(port.app.session && (port.app.session as Session).user.id === 'member-b' ? 'Evidence' : 'Files')); await settle(); };
    const pick = async () => {
      await openFiles();
      await tap(t('Choose document'));
      await type(getExposed(container(), t('File name, without its extension')), 'Pay stub of May');
    };
    const pickedStays = () => { expect(stem()).toBe('Pay stub of May'); expect([...disk.held.keys()]).toEqual([PICKED]); };
    const upload = () => tap(t('Upload attachment'));
    const ownCase = () => person('member-b', []);
    beforeEach(() => {
      server.tables.member_case_files = () => ({ body: [letter] });
      Object.assign(server.rpcs, {
        begin_member_case_file_upload: (sent: { p_file_id: string }) => ({ body: fileRow(sent.p_file_id, 'Pay stub of May.pdf') }),
        confirm_member_case_file_upload: (sent: { p_file_id: string }) => ({ body: { ...fileRow(sent.p_file_id, 'Pay stub of May.pdf'), confirmed_at: '2026-12-10T12:01:00Z' } }),
        abort_member_case_file_upload: (sent: { p_file_id: string }) => ({ body: { id: sent.p_file_id, absent: true } }),
        'sensitive-case-files read': () => ({ bytes: new Uint8Array(12).fill(37) }),
      });
    });


    // The check of the sign-in, in the provider's own order: everything the person may see is
    // taken back, the sign-in is renewed, their rights are read again, and then the page is shown.
    type Ending = 'renewed' | 'ended' | 'no answer';
    const renewal = { calls: 0, ending: 'renewed' as Ending, after: () => { /* what changes at the server meanwhile */ } };
    const token = () => (port.app.session as Session).access_token;
    const nextSignIn = () => staffCaseTestSession((port.app.session as Session).user.id, undefined, tests * 1000 + 500 + renewal.calls);
    const checking = () => ({ ...port.app, mode: 'booting', authorizedRoles: [], dashboard: null, organizationID: null, chapterMemberships: [], resumeDraftReads: { dashboard: false, memberships: false, staff: false } });
    // Inside the turn of the page that asked for it, so each step is drawn as React would, and waited for by settle().
    const step = async (app: Record<string, unknown>) => { port.app = app; port.redrawn(); for (let turn = 0; turn < 3; turn += 1) await new Promise((resolve) => { setTimeout(resolve, 0); }); };
    async function check(before: Record<string, unknown>): Promise<boolean> {
      server.asked.push('check of the sign-in');
      await step(checking());
      if (renewal.ending === 'ended') { await step({ ...port.app, mode: 'signedOut', session: null }); return true; }
      if (renewal.ending === 'no answer') { await step({ ...port.app, mode: 'mfaRequired', assuranceUnavailable: true }); return true; }
      await step({ ...port.app, session: nextSignIn() });
      renewal.after();
      const settled = port.assignment;
      port.assignment = 'loading';
      await step({ ...before, session: port.app.session });
      port.assignment = settled;
      await step({ ...port.app });
      server.asked.push('checked');
      return true;
    }
    /** The person's app with that check in it. */
    const withCheck = (app: Record<string, unknown>) => {
      const made: Record<string, unknown> = { ...app };
      made.retrySessionAuthentication = async () => {
        renewal.calls += 1;
        return check({ ...made, session: port.app.session });
      };
      return made;
    };
    const expire = () => { server.expired = token(); server.asked.length = 0; };
    const renewed = async (times = 1) => { while (server.asked.filter((name) => name === 'check of the sign-in').length > server.asked.filter((name) => name === 'checked').length && renewal.ending === 'renewed') await flush(); await settle(); expect(renewal.calls).toBe(times); };
    const sentFiles = () => server.asked.filter((name) => name === 'begin_member_case_file_upload').length;
    const expiredWords = say('Your session expired. Try again.', 'Tu sesión caducó. Inténtalo de nuevo.');
    beforeEach(() => { Object.assign(renewal, { calls: 0, ending: 'renewed', after: () => undefined }); });
    const readers: [string, () => Record<string, unknown>][] = [['a committee member', () => steward()], ['a campaign lead', () => person('officer-c', ['coordinator'])], ['the worker themself', ownCase]];

    it.each(readers)('renews a sign-in that ran out on Refresh documents and keeps the picked file and its name (%s)', async (_who, who) => {
      await open(withCheck(who()));
      await pick();
      expire();
      await tap(t('Refresh attachments'));
      await renewed();
      onScreen();
      await openFiles();
      pickedStays();
      expect(page()).toContain('Warning letter.pdf');
      // Asked again with the new sign-in: the case, and the list that could not be read.
      expect(server.asked).toContain('member_case_updates');
      expect(server.asked).toContain('member_case_files');
      expect(page()).not.toContain(unchecked);
      expect(page()).not.toContain(said('Attachments could not be refreshed.'));
      for (const commit of commits) expect(commit).not.toContain(t('Issue not available'));
    });

    it('keeps the words of a note through it', async () => {
      await open(withCheck(steward()));
      await typeNote();
      await pick();
      expire();
      await tap(t('Refresh attachments'));
      await renewed();
      await openCaseSection(container(), t('Overview'));
      stillTyped();
    });

    it('renews it when saving a note is not taken, and keeps the words', async () => {
      await open(withCheck(steward()));
      await typeNote();
      expire();
      await tap(t('Save issue note'));
      await renewed();
      onScreen();
      stillTyped();
    });

    it.each(readers)('renews it on an upload, and one more press sends the same file once (%s)', async (_who, who) => {
      await open(withCheck(who()));
      await pick();
      expire();
      await upload();
      await renewed();
      onScreen();
      expect(sentFiles()).toBe(0);
      pickedStays();
      expect(page()).toContain(expiredWords);
      await upload();
      expect(sentFiles()).toBe(1);
      expect(server.asked).toContain('confirm_member_case_file_upload');
      expect(disk.held.size).toBe(0);
      expect(renewal.calls).toBe(1);
    });

    it.each(readers)('keeps the picked file when an upload cannot find out who is signed in, and sends it once afterwards (%s)', async (_who, who) => {
      await open(withCheck(who()));
      await pick();
      server.unreadable = true;
      await upload();
      onScreen();
      pickedStays();
      expect(sentFiles()).toBe(0);
      expect(page()).toContain(said('Your authorization could not be checked. Try again when connected.'));
      expect(page()).toContain('Warning letter.pdf');
      server.unreadable = false;
      await upload();
      expect(sentFiles()).toBe(1);
      expect(disk.held.size).toBe(0);
    });

    it('keeps nothing of a campaign lead’s document rights when the committee role is picked and the assignment cannot be read', async () => {
      const both = (picked: string) => person('officer-s', [picked], { staffRoleChoices: ['steward', 'coordinator'], chosenStaffRole: picked });
      await open(withCheck(both('coordinator')));
      await openFiles();
      expect(exposedNames(container())).toContain(t('Choose document'));
      port.assignment = 'unknown';
      await redraw(withCheck(both('steward')));
      onScreen();
      await openFiles();
      expect(exposedNames(container())).toContain(t('Refresh attachments'));
      expect(exposedNames(container())).not.toContain(t('Choose document'));
    });

    it('keeps the file when only the registration is not taken', async () => {
      await open(withCheck(steward()));
      await pick();
      server.rpcs.begin_member_case_file_upload = () => { server.expired = token(); return { status: 401, body: { code: 'PGRST303', message: 'JWT expired', details: null, hint: null } }; };
      await upload();
      await renewed();
      onScreen();
      pickedStays();
      expect(page()).toContain(expiredWords);
    });

    it.each<[string, () => void]>([['the check before it', () => undefined], ['the row of the file', () => {
      server.tables.member_case_files = () => { server.expired = token(); server.tables.member_case_files = () => ({ body: [letter] }); return { status: 401, body: { code: 'PGRST303', message: 'JWT expired', details: null, hint: null } }; };
    }]])('renews it on the opening of a listed file, keeps the list and opens on the next press (%s)', async (what, prepare) => {
      await open(withCheck(steward()));
      await pick();
      if (what === 'the check before it') expire(); else prepare();
      await openLetter();
      await renewed();
      onScreen();
      pickedStays();
      expect(page()).toContain('Warning letter.pdf');
      expect(page()).toContain(expiredWords);
      expect(disk.opened).toEqual([]);
      await openLetter();
      expect(disk.opened).toHaveLength(1);
      pickedStays();
    });

    it('keeps the file, and says why, in the half minute in which the database still takes the sign-in', async () => {
      await open(withCheck(steward()));
      await pick();
      expire();
      server.databaseTakesIt = true;
      await upload();
      onScreen();
      pickedStays();
      expect(page()).toContain(expiredWords);
      expect(renewal.calls).toBe(0);
      server.databaseTakesIt = false;
      await upload();
      await renewed();
      pickedStays();
    });

    it.each(endings)('takes the issue and the picked file away when the renewed sign-in finds no such issue (%s)', async (how) => {
      await open(withCheck(steward()));
      await pick();
      expire();
      renewal.after = () => endAccess(how);
      await tap(t('Refresh attachments'));
      await renewed();
      gone(how === 'none' ? moved : cannot);
      expect(disk.held.size).toBe(0);
    });

    it.each<Ending>(['ended', 'no answer'])('shows nothing of the issue and keeps no file when the renewal says: %s', async (ending) => {
      await open(withCheck(steward()));
      await pick();
      expire();
      renewal.ending = ending;
      await tap(t('Refresh attachments'));
      await renewed();
      for (const words of [...secrets, 'Hoa Dinh']) expect(container().innerHTML).not.toContain(words);
      expect(disk.held.size).toBe(0);
    });

    it('drops the picked file once the assignment was read again and is over, and not before', async () => {
      await open(withCheck(steward()));
      await pick();
      expire();
      renewal.after = () => { port.assignment = 'unknown'; };
      await tap(t('Refresh attachments'));
      await renewed();
      pickedStays();
      port.assignment = 'unassigned';
      await redraw({ ...port.app });
      expect(disk.held.size).toBe(0);
      expect(exposedNames(container())).not.toContain(t('Upload attachment'));
    });

    it('does not renew over and over: a sign-in refused right after its renewal is said, and a press may try once more', async () => {
      await open(withCheck(steward()));
      await pick();
      expire();
      renewal.after = () => { server.expired = token(); };
      await tap(t('Refresh attachments'));
      await renewed();
      onScreen();
      expect(page()).toContain(unchecked);
      pickedStays();
      await tap(t('Refresh attachments'));
      expect(renewal.calls).toBe(1);
      renewal.after = () => undefined;
      await tap(t('Try again'));
      await renewed(2);
      expect(page()).not.toContain(unchecked);
      onScreen();
      pickedStays();
    });

    // The first refused attempt (f420d62d159c): an old answer renewed the next person's sign-in.
    it.each<[string, (late: ReturnType<typeof later>) => Promise<void>]>([
      ['the question about the issue', async (late) => { server.question = () => late.promise; await tap(t('Refresh attachments')); server.question = null; }],
      ['the registration of an upload', async (late) => { server.rpcs.begin_member_case_file_upload = () => late.promise; await upload(); }],
    ])('leaves the next person alone when %s of the one before is not taken', async (_name, send) => {
      await open(withCheck(steward()));
      await pick();
      const late = later();
      await send(late);
      await redraw(withCheck(person('officer-t', ['steward'])));
      await typeNote();
      await pick();
      const theirSignIn = token();
      server.asked.length = 0;
      await late.answer({ status: 401, body: { code: 'PGRST303', message: 'JWT expired', details: null, hint: null } });
      expect(renewal.calls).toBe(0);
      expect(token()).toBe(theirSignIn);
      // At most the next person's own case is asked for; nothing is sent for the one who left.
      expect(server.asked.filter((name) => name !== 'question')).toEqual([]);
      onScreen();
      pickedStays();
      await openCaseSection(container(), t('Overview'));
      stillTyped();
    });

    // The second refused attempt (5d15626bfd65): Try again threw away a real no that was under way.
    const slowRead = async () => {
      const row = later();
      server.tables.member_cases = () => row.promise;
      await redraw({ ...port.app, dashboard: { ...(port.app.dashboard as object), cases: [{ ...theirs }] } });
      delete server.tables.member_cases;
      return row;
    };
    const no = (how: 'none' | 'refused'): Answer => (how === 'none' ? { body: [] } : refusedBy('permission denied for Hoa Dinh'));
    it.each(endings)('hears a real no that was on its way when the sign-in ran out (%s)', async (how) => {
      await open(withCheck(steward()));
      await pick();
      const row = await slowRead();
      expire();
      // The case cannot be read after the renewal either, so only the no on its way says it.
      renewal.after = () => { server.tables.member_cases = () => 'lost'; };
      await tap(t('Refresh attachments'));
      await renewed();
      onScreen();
      expect(page()).toContain(unchecked);
      pickedStays();
      await row.answer(no(how));
      for (const words of [...secrets, 'Hoa Dinh']) expect(container().innerHTML).not.toContain(words);
      expect(disk.held.size).toBe(0);
    });

    it.each(endings)('hears it also when Try again was pressed meanwhile (%s)', async (how) => {
      await open(withCheck(steward()));
      await pick();
      const row = await slowRead();
      server.question = () => 'lost';
      await tap(t('Refresh attachments'));
      server.question = null;
      const again = later();
      server.tables.member_cases = () => again.promise;
      await tap(t('Try again'));
      onScreen();
      endAccess(how);
      if (how === 'none') delete server.tables.member_cases;
      await row.answer(no(how));
      gone(how === 'none' ? moved : cannot);
      expect(disk.held.size).toBe(0);
      await again.answer({ body: [server.row] });
      gone(how === 'none' ? moved : cannot);
    });

    // Whom a read asked for travels with it. Whether the app was still reading other rights then does not matter.
    const rightsUnread = { dashboard: false, memberships: false, staff: false };
    const askedThen: [string, () => Record<string, unknown>][] = [['the worker’s own issue', ownCase], ['a committee member’s issue, asked for in that role', () => steward()]];
    // The read goes out while the app reads the rights again; then they are back, and a newer read goes out.
    const crossed = async (who: () => Record<string, unknown>, newer: () => unknown) => {
      await open(withCheck(who()));
      await pick();
      const settled = port.app;
      const row = later();
      server.tables.member_cases = () => row.promise;
      await redraw({ ...settled, resumeDraftReads: rightsUnread });
      server.tables.member_cases = newer;
      await redraw({ ...settled });
      onScreen();
      pickedStays();
      server.asked.length = 0;
      return row;
    };
    it.each(askedThen.flatMap(([name, who]) => endings.map((how): [string, 'none' | 'refused', () => Record<string, unknown>] => [name, how, who])))(
      'hears a no that was asked for while the app read the rights again, when no newer read said yes (%s, %s)', async (_name, how, who) => {
        const row = await crossed(who, () => 'lost');
        expect(page()).toContain(unchecked);
        await row.answer(no(how));
        for (const words of [...secrets, 'Hoa Dinh']) expect(container().innerHTML).not.toContain(words);
        expect(disk.held.size).toBe(0);
      });

    it.each(askedThen)('asks once more after the same order with a newer yes, and the issue stays (%s)', async (_name, who) => {
      const row = await crossed(who, () => ({ body: [server.row] }));
      expect(page()).not.toContain(unchecked);
      await row.answer(no('none'));
      expect(questions()).toBe(1);
      onScreen();
      expect(page()).not.toContain(unchecked);
      pickedStays();
    });

    it('takes no such row for no answer when a committee member’s issue was asked for before the roles were back, also when it comes late', async () => {
      await open(withCheck(steward()));
      await pick();
      const settled = port.app;
      const row = later();
      server.tables.member_cases = () => row.promise;
      await redraw({ ...settled, authorizedRoles: [], resumeDraftReads: rightsUnread });
      server.tables.member_cases = () => 'lost';
      await redraw({ ...settled });
      await row.answer(no('none'));
      onScreen();
      pickedStays();
    });

    it('hears a refusal of that same read: it is about the person, whatever role was known', async () => {
      await open(withCheck(steward()));
      await pick();
      const settled = port.app;
      const row = later();
      server.tables.member_cases = () => row.promise;
      await redraw({ ...settled, authorizedRoles: [], resumeDraftReads: rightsUnread });
      server.tables.member_cases = () => 'lost';
      await redraw({ ...settled });
      await row.answer(no('refused'));
      for (const words of [...secrets, 'Hoa Dinh']) expect(container().innerHTML).not.toContain(words);
      expect(disk.held.size).toBe(0);
    });

    it.each(endings)('hears a no to a Refresh of the whole issue that comes after the page stopped waiting (%s)', async (how) => {
      await open(withCheck(steward()));
      await pick();
      const row = later();
      server.tables.member_cases = () => row.promise;
      server.patience = 30;
      await openCaseSection(container(), t('Tools')); await settle();
      await tap(say('More issue tools', 'Más herramientas del asunto'));
      await act(async () => { void (port.props.StewardCaseAccessLimits!.onRefresh as () => Promise<unknown>)(); });
      await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 60); }); });
      server.patience = 20_000;
      onScreen();
      expect(page()).toContain(unchecked);
      endAccess(how);
      if (how === 'none') delete server.tables.member_cases;
      await row.answer(no(how));
      gone(how === 'none' ? moved : cannot);
      expect(disk.held.size).toBe(0);
    });

    it('takes the document controls away as soon as the assignment is known to be over, whatever else is still being read', async () => {
      await open(withCheck(steward()));
      await pick();
      port.assignment = 'unassigned';
      await redraw({ ...port.app, resumeDraftReads: { dashboard: true, memberships: false, staff: true } });
      expect(exposedNames(container())).not.toContain(t('Upload attachment'));
      expect(disk.held.size).toBe(0);
    });

    it('renews at the next 401 when the app declined the check before', async () => {
      await open(withCheck(steward()));
      await pick();
      const renews = port.app.retrySessionAuthentication;
      const declined = vi.fn(async () => false);
      await redraw({ ...port.app, retrySessionAuthentication: declined });
      expire();
      await tap(t('Refresh attachments'));
      // Once for each 401 that press was answered with, and never again by itself.
      const tries = declined.mock.calls.length;
      expect(tries).toBeGreaterThan(0);
      await settle();
      expect(declined).toHaveBeenCalledTimes(tries);
      expect(page()).toContain(unchecked);
      pickedStays();
      await redraw({ ...port.app, retrySessionAuthentication: renews });
      await tap(t('Refresh attachments'));
      await renewed();
      onScreen();
      pickedStays();
      expect(page()).not.toContain(unchecked);
    });

    it('hears it while the sign-in is being checked', async () => {
      await open(withCheck(steward()));
      await pick();
      const row = await slowRead();
      await redraw(checking());
      endAccess();
      await row.answer(no('none'));
      expect(container().innerHTML).not.toContain('Hoa Dinh');
      expect(disk.held.size).toBe(0);
    });

    it('asks once more when the no crossed a newer yes after the renewal, and a yes changes nothing', async () => {
      await open(withCheck(steward()));
      await pick();
      const row = await slowRead();
      expire();
      await tap(t('Refresh attachments'));
      await renewed();
      server.asked.length = 0;
      await row.answer(no('none'));
      expect(questions()).toBe(1);
      onScreen();
      pickedStays();
    });

    it('uses nothing else of an answer that was overtaken', async () => {
      await open(withCheck(steward()));
      await pick();
      const row = await slowRead();
      expire();
      await tap(t('Refresh attachments'));
      await renewed();
      await row.answer({ body: [{ ...server.row, title: 'An older title' }] });
      expect(page()).not.toContain('An older title');
      onScreen();
      pickedStays();
    });

    const leaveAndComeBack = async () => { for (const focused of [false, true]) { port.focused = focused; await act(async () => { await step({ ...port.app }); }); } };
    it('takes the worker’s own issue away on a real no also while their other rights are not read', async () => {
      await open(withCheck(ownCase()));
      await redraw({ ...port.app, resumeDraftReads: { dashboard: true, memberships: true, staff: false } });
      endAccess();
      await leaveAndComeBack();
      gone();
    });

    it('keeps the issue and the picked file when the app renews the sign-in by itself, before the staff roles are back', async () => {
      const app = withCheck(steward());
      await open(app);
      await pick();
      const session = nextSignIn();
      await act(async () => { await step(checking()); });
      server.tables.member_cases = () => ({ body: [] });
      await act(async () => { await step({ ...port.app, mode: 'authenticated', session }); });
      // Coming back to the page asks as well.
      await leaveAndComeBack();
      expect(questions()).toBe(1);
      delete server.tables.member_cases;
      await act(async () => { await step({ ...app, session }); });
      await settle();
      onScreen();
      expect(page()).not.toContain(unchecked);
      pickedStays();
      expect(renewal.calls).toBe(0);
    });

    it('keeps the picked file through a check of the sign-in that nothing on this page asked for', async () => {
      const app = withCheck(steward());
      await open(app);
      await pick();
      await act(async () => { void check(app); });
      await settle();
      onScreen();
      pickedStays();
    });
});
