import { stubSessionWriter } from '../testing/stubSessionWriter';
// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { URL as NodeURL, fileURLToPath } from 'node:url';
import { act, createElement as h, type ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccessibilityInfo, exposedNames, getExposed, press, render, setPlatform, TextInput, type, type Rendered } from '../testing/reactNativeStandIn';
import { focusField, keyboardActionDock, lastRevealedBlock, liftLeavesCovered, resetKeyboardReveal } from '../testing/keyboardRevealStandIn';
import { RevealContext, type KeyboardReveal } from '../components/keyboardRevealContext';
import { OUTCOME_LAYOUT_MS } from '../components/useOutcomeInView';
import { canOpenFeature, canOpenPreviewFeature } from '../lib/featureCatalog';
import { STAFF_HAT_FUNCTIONS } from '../lib/hatFunctions';
import { nativeUiText } from '../lib/nativeUiCopy';
import { READ_DEADLINE_MS, ReadDeadlineError } from '../lib/readDeadline';

// BUG-UG-NATIVE-OFFICERS-CANNOT-INVITE-SCHEDULE-OR-DRAFT-ON-THE-PHONE-20261118
// (#9099, part 2 of 4): working as Chapter Administrator or President, an
// officer opens Chapter notices, writes and sends a chapter notice, and the
// saved row is listed under "Posted notices". The stand-in backend answers
// the website's own RPCs: get_chapter_office_access for the audience,
// publish_chapter_office_notice to store a chapter notice, and
// list_manageable_member_broadcasts to read it back.

type Notice = { id: string; title: string; body: string; locale: string; publishedAt: string; retractedAt: string | null; readCount: number | null; audienceCount: number | null; unitId: string | null; chapterId?: string | null; authoredByCaller?: boolean; countsFailed?: boolean; audienceName?: string | null };

const backend = vi.hoisted(() => ({
  notices: [] as Notice[],
  userID: 'officer-fixture',
  sessionUserID: undefined as string | null | undefined,
  reply: null as Promise<void> | null,
  keyWait: null as Promise<void> | null,
  // The publisher answers a repeat of an operation key with the notice it
  // already published, as publish_chapter_office_notice does since
  // 20261119180000 (#9220).
  published: new Map<string, string>(),
  uuid: 0,
  // A transient 404 from the API in front of the database: nothing ran.
  missingFunction: false,
  calls: [] as { name: string; args: Record<string, unknown> }[],
  role: 'admin' as string,
  officeNotices: true,
  groups: [] as { id: string; name: string; parentId: string }[],
  refuseLookup: false,
  coordinatorGrant: true,
  // #12797: the current organization and a failing audience read, for the held-send loading cases.
  organizationID: undefined as string | undefined,
  failAccess: false,
  accessWait: null as Promise<void> | null,
  groupZonesReleased: false,
  refuse: null as null | { code: string; message: string },
  language: 'en' as 'en' | 'es',
  chapterTerm: undefined as string | undefined,
  // The RPC publishes, then its answer is lost on the way back.
  loseNextReply: false,
  failListRead: false,
  listFailure: null as null | { status?: number; error: { code: string; message: string } },
  archiveFailure: null as null | { status?: number; error: { code: string; message: string } },
  holdNextArchive: null as Promise<void> | null,
  holdNextList: null as Promise<void> | null,
  hasMore: false,
  organizationRoles: [] as string[],
  sessionRestricted: false,
  // #16055: which of the three marks of the shared demo the app carries.
  demo: {} as { sampleHat?: string; storeDemo?: boolean; sharedDemoVisit?: { key: string } },
  memberships: null as {
    chapterID: string;
    organizationID?: string | null;
    name?: string;
    selected: boolean;
    pinned?: boolean;
    lastSelectedAt?: string | null;
    joinedAt?: string;
    chapterRoles?: string[];
    organizationRoles?: string[];
  }[] | null,
  refreshChapterMemberships: vi.fn<(options?: { onRefusal?: (error: unknown) => void }) => Promise<void>>(async () => undefined),
  holdReply: null as Promise<void> | null,
  holdProof: null as Promise<void> | null,
  proof: 'current' as 'current' | 'unavailable' | 'changed',
  writerRefused: false,
  // A refusal that only copies the writer's marker, not the
  // WriterSessionChanged object the writer throws.
  writerMarkerCopied: false,
  // Granted unit audiences (get_chapter_office_access scopes) and whether the
  // role may also send to the whole chapter.
  unscoped: true,
  scopes: [] as { name: string; unitId: string }[],
  // #14696: the guide writer's refusal for the next send, if any.
  guideRefuse: null as null | { code: string; message: string },
}));

function rpc(name: string, args: Record<string, unknown> = {}) {
  backend.calls.push({ name, args });
  if (name === 'get_group_time_zones') return {
    data: backend.groupZonesReleased ? {
      released: true,
      organization: { timeZone: 'America/Chicago' },
      chapters: [{ chapterId: 'chapter-fixture', timeZone: 'America/Los_Angeles' }],
    } : { released: false },
    error: null,
  };
  if (name === 'get_chapter_office_access') {
    if (backend.refuseLookup) return { data: null, error: { code: '42501', message: 'Check sign-in' } };
    if (backend.failAccess) return { data: null, error: { code: 'XX000', message: 'audience read failed' } };
    return { data: { chapterId: 'chapter-fixture', notices: backend.officeNotices, coordinatorUnscopedNotices: backend.coordinatorGrant, unscopedNotices: backend.officeNotices && backend.unscoped, scopes: backend.scopes.map((scope) => ({ ...scope, role: backend.role, notices: true })) }, error: null };
  }
  if (name === 'list_notice_audience_groups') return { data: backend.groups, error: null };
  if (name === 'publish_member_broadcast') return { data: { broadcastId: 'broad' }, error: null };
  if (name === 'publish_chapter_office_notice') {
    if (backend.missingFunction) return { data: null, status: 404, error: { code: 'PGRST202', message: 'Could not find the function' } };
    if (backend.refuse) return { data: null, error: backend.refuse };
    // Ledger 1762: the publishers refuse a trimmed title over 120 characters before any key replay.
    if ([...String(args.p_title ?? '').trim()].length > 120) return { data: null, error: { code: '22023', message: 'title must be between 1 and 120 characters' } };
    const key = typeof args.p_idempotency_key === 'string' ? args.p_idempotency_key : null;
    const repeat = key ? backend.published.get(key) : undefined;
    if (repeat) return { data: { broadcastId: repeat }, error: null };
    const id = `bc-${backend.notices.length + 1}`;
    if (key) backend.published.set(key, id);
    backend.notices.unshift({ id, title: String(args.p_title), body: String(args.p_body), locale: String(args.p_locale), publishedAt: new Date().toISOString(), retractedAt: null, readCount: 0, audienceCount: 42, unitId: args.p_unit == null ? null : String(args.p_unit) });
    if (backend.reply) {
      const reply = backend.reply; backend.reply = null;
      const lost = backend.loseNextReply; backend.loseNextReply = false;
      return reply.then(() => lost ? { data: null, error: { code: '', message: 'TypeError: Network request failed' } } : { data: { broadcastId: id }, error: null });
    }
    if (backend.loseNextReply) { backend.loseNextReply = false; return { data: null, error: { code: '', message: 'TypeError: Network request failed' } }; }
    return { data: { broadcastId: id }, error: null };
  }
  // #14556: a Regional rep's audiences are the region groups its anchor covers,
  // and a group notice is stored with the publisher's chapter.
  if (name === 'list_regional_notice_groups') return { data: [{ id: 'group-north', name: 'North region', kind: 'region', parentId: 'group-union', chapterId: null }], error: null };
  if (name === 'publish_group_notice') {
    if (backend.refuse) return { data: null, error: backend.refuse };
    const key = typeof args.p_idempotency_key === 'string' ? args.p_idempotency_key : null;
    const repeat = key ? backend.published.get(key) : undefined;
    if (repeat) return { data: { broadcastId: repeat }, error: null };
    const id = `bc-${backend.notices.length + 1}`;
    if (key) backend.published.set(key, id);
    backend.notices.unshift({ id, title: String(args.p_title), body: String(args.p_body), locale: String(args.p_locale), publishedAt: new Date().toISOString(), retractedAt: null, readCount: null, audienceCount: null, unitId: null, chapterId: 'chapter-fixture' });
    if (backend.loseNextReply) { backend.loseNextReply = false; return { data: null, error: { code: '', message: 'TypeError: Network request failed' } }; }
    return { data: { broadcastId: id }, error: null };
  }
  // #14696: the guide writer (20261218170200) publishes through the same audience and key.
  if (name === 'publish_notice_with_decision_guide') {
    if (backend.guideRefuse) return { data: null, error: backend.guideRefuse };
    const key = String(args.p_idempotency_key);
    const repeat = backend.published.get(key);
    if (repeat) return { data: { broadcastId: repeat }, error: null };
    const id = `bc-${backend.notices.length + 1}`;
    backend.published.set(key, id);
    backend.notices.unshift({ id, title: String(args.p_title), body: String(args.p_body), locale: String(args.p_locale), publishedAt: new Date().toISOString(), retractedAt: null, readCount: 0, audienceCount: 42, unitId: args.p_unit == null ? null : String(args.p_unit) });
    if (backend.loseNextReply) { backend.loseNextReply = false; return { data: null, error: { code: '', message: 'TypeError: Network request failed' } }; }
    return { data: { broadcastId: id }, error: null };
  }
  if (name === 'list_steward_broadcasts') return { data: backend.notices.map((row) => ({ ...row, published_at: row.publishedAt })), error: null };
  if (name === 'list_manageable_member_broadcasts') {
    const hold = backend.holdNextList;
    backend.holdNextList = null;
    const makeReply = () => {
      if (backend.failListRead) return { data: null, error: { code: '', message: 'TypeError: Network request failed' } };
      if (backend.listFailure) return { data: null, ...backend.listFailure };
      const archived = args.p_archived;
      return { data: { notices: backend.notices.filter((notice) => (notice.retractedAt !== null) === archived), hasMore: backend.hasMore }, error: null };
    };
    const reply = makeReply();
    return hold ? hold.then(() => reply) : reply;
  }
  if (name === 'retract_member_broadcast' || name === 'restore_member_broadcast') {
    const hold = backend.holdNextArchive;
    backend.holdNextArchive = null;
    const makeReply = () => {
      if (backend.archiveFailure) return { data: null, ...backend.archiveFailure };
      const notice = backend.notices.find((entry) => entry.id === args.p_broadcast_id);
      if (!notice) return { data: null, error: { code: '22023', message: 'notice not found' } };
      notice.retractedAt = name === 'retract_member_broadcast' ? new Date().toISOString() : null;
      return { data: { broadcastId: notice.id }, error: null };
    };
    return hold ? hold.then(() => makeReply()) : makeReply();
  }
  return { data: null, error: { code: 'PGRST202', message: `unexpected ${name}` } };
}

// CaseRowOpens (#12816) draws a chevron; the icon set does not load under Node.
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('react-native', async () => (await import('../testing/keyboardRevealStandIn')).reactNativeWithRevealBlocks);
vi.mock('../components/ui', async () => (await import('../testing/keyboardRevealStandIn')).uiWithRevealScreen);
vi.mock('../components/ScreenKeyboardReveal', async () => (await import('../testing/keyboardRevealStandIn')).screenKeyboardRevealStandIn);
vi.mock('expo-router', () => ({ useRouter: () => ({ push: vi.fn() }), useIsFocused: () => true, useNavigation: () => ({ setOptions: () => {} }) }));
vi.mock('expo-crypto', () => ({ randomUUID: () => {
  const key = `00000000-0000-4000-8000-${String(++backend.uuid).padStart(12, '0')}`;
  return backend.keyWait ? backend.keyWait.then(() => key) : key;
} }));
// The shared sheet has its own tests (bottomSheet.screen.test.tsx); here it shows its body and footer while open.
vi.mock('../components/BottomSheet', async () => {
  const { createElement } = await import('react');
  return { BottomSheet: ({ open, title, children, footer }: { open: boolean; title: string; children?: unknown; footer?: unknown }) => (open
    ? createElement('div', { role: 'dialog', 'aria-label': title }, children as never, footer as never) : null) };
});
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: () => '#123456' }) }));
vi.mock('../services/haptics', () => ({ haptics: { success: vi.fn(async () => undefined), select: vi.fn() } }));
vi.mock(import('../services/memberSwitches'), async (original) => ({
  ...(await original()),
  useMemberChapterLabel: (active: boolean) => active ? backend.chapterTerm : undefined,
}));
vi.mock('../state/AppProvider', () => ({
  useApp: () => ({
    session: (backend.sessionUserID === undefined ? backend.userID : backend.sessionUserID) === null ? null : { user: { id: backend.sessionUserID ?? backend.userID } },
    sessionRestricted: backend.sessionRestricted, ...backend.demo,
    mode: 'authenticated', dashboard: { member: { id: backend.userID, chapterID: 'chapter-fixture', language: backend.language } },
    captureAccountSessionGuard: (userID: string) => () => (backend.sessionUserID === undefined ? backend.userID : backend.sessionUserID) === userID,
    memberLanguage: backend.language, chosenStaffRole: backend.role, authorizedRoles: [backend.role], chapterRoles: [backend.role], organizationRoles: backend.organizationRoles,
    chapterMemberships: backend.memberships ?? [{ chapterID: 'chapter-fixture', selected: true }],
    organizationID: backend.organizationID,
    refreshChapterMemberships: backend.refreshChapterMemberships,
  }),
}));
vi.mock('../services/supabase', () => ({ captureSessionWriter: (session: { user?: { id?: string } } | null) => {
  const base = stubSessionWriter(() => ({ rpc: async (name: string, args?: Record<string, unknown>) => {
    const result = rpc(name, args);
    if (name === 'publish_chapter_office_notice' && backend.holdReply) { const held = backend.holdReply; backend.holdReply = null; await held; }
    return result;
  } }), session?.user?.id ?? 'member-a');
  return {
    ...base,
    isCurrent: async () => { if (backend.holdProof) await backend.holdProof; return backend.proof === 'current'; },
    check: async () => { if (backend.holdProof) await backend.holdProof; return backend.proof; },
    client: async () => {
      if (backend.writerRefused) throw new (await import('../../../../src/lib/sessionBoundWriter.js')).WriterSessionChanged();
      if (backend.writerMarkerCopied) throw Object.assign(new Error('The account changed before this was sent.'), { name: 'WriterSessionChanged', details: 'writer_session_changed' });
      return base.client();
    },
  };
},
  getSupabaseClient: () => ({ rpc: async (name: string, args?: Record<string, unknown>) => {
    if (name === 'get_chapter_office_access' && backend.accessWait) await backend.accessWait;
    return rpc(name, args);
  } }),
}));

import { ChapterNoticesScreen } from './ChapterNoticesScreen';
import { StewardDeskSectionsScreen } from './StewardDeskSectionsScreen';
import { NoticeComposer } from './NoticeComposer';
import { haptics } from '../services/haptics';
import { useApp } from '../state/AppProvider';
import { resumeDraftKey, retireResumeDraftScope, syncResumeDraftContext, writeResumeDraft } from '../lib/resumeDraftHolder';
import { beginNoticeSend, forgetNoticeSend, noticeSendIsCurrent, readPendingNoticeSend, retireDepartedNoticeSends, updateNoticeSend } from './noticePendingSend';

async function settle() {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
}

const text = (view: Rendered) => view.container.textContent ?? '';
const publishes = () => backend.calls.filter((call) => call.name === 'publish_chapter_office_notice' || call.name === 'publish_member_broadcast');

let view: Rendered | null = null;

function seedRestoredNoticeDraft(draft: { title: string; body: string; locale: 'en' | 'es'; audienceValue?: string }) {
  backend.organizationID ??= 'org-fixture';
  const context = { ...useApp(), organizationID: backend.organizationID ?? null };
  syncResumeDraftContext(context);
  const key = resumeDraftKey(context, 'notice', 'chapter-notices');
  expect(key).not.toBeNull();
  const written = writeResumeDraft(key, {
    title: draft.title,
    body: draft.body,
    locale: draft.locale,
    audienceValue: draft.audienceValue ?? 'chapter',
    attempt: null,
    warning: null,
  });
  expect(written).not.toBeNull();
}

async function open(within = (page: ReactElement) => page): Promise<Rendered> {
  view = await render(within(h(ChapterNoticesScreen, { title: 'Campaign notices' })));
  await settle();
  return view;
}

beforeEach(() => {
  backend.userID = `officer-${++backend.uuid}`;
  backend.sessionUserID = undefined;
  backend.reply = null;
  backend.keyWait = null;
  backend.notices = [];
  backend.published.clear();
  backend.missingFunction = false;
  backend.calls = [];
  backend.role = 'admin';
  backend.officeNotices = true;
  backend.coordinatorGrant = true;
  backend.organizationID = undefined;
  backend.groups = []; backend.refuseLookup = false;
  backend.failAccess = false;
  backend.accessWait = null;
  backend.groupZonesReleased = false;
  backend.refuse = null;
  backend.language = 'en';
  backend.chapterTerm = undefined;
  backend.loseNextReply = false;
  backend.failListRead = false;
  backend.listFailure = null;
  backend.archiveFailure = null;
  backend.holdNextArchive = null;
  backend.holdNextList = null;
  backend.hasMore = false;
  backend.organizationRoles = [];
  backend.sessionRestricted = false;
  backend.demo = {};
  backend.memberships = null;
  backend.refreshChapterMemberships.mockReset();
  backend.refreshChapterMemberships.mockResolvedValue(undefined);
  backend.holdReply = null; backend.holdProof = null;
  backend.proof = 'current';
  backend.writerRefused = false;
  backend.writerMarkerCopied = false;
  backend.unscoped = true;
  backend.scopes = [];
  backend.guideRefuse = null;
});

afterEach(async () => {
  await view?.unmount();
  view = null;
  retireResumeDraftScope(backend.userID);
  setPlatform('ios');
});

it.each<['en' | 'es', string, string, string]>([
  ['en', 'Sent Dec 31, 2024, 11:30 PM PST', 'Sending group: Jan 1, 2025, 1:30 AM CST', 'Send time unavailable'],
  ['es', 'Enviado 31 dic 2024, 11:30 p. m. PST', 'Grupo de envío: 1 ene 2025, 1:30 a. m. CST', 'Hora de envío no disponible'],
])('shows the selected campaign clock in %s, plus the sending clock when different', async (language, sent, sendingGroup, unavailable) => {
  backend.language = language;
  backend.groupZonesReleased = true;
  const notice: Notice = {
    id: 'from-chapter', title: 'Campaign message', body: 'Notice body', locale: language, chapterId: 'chapter-fixture',
    publishedAt: '2025-01-01 07:30:00.123456+00', retractedAt: null, readCount: null, audienceCount: null, unitId: null,
  };
  backend.notices = [
    notice,
    { ...notice, id: 'from-org', title: 'Organization message', chapterId: null, retractedAt: '2025-01-02T00:00:00Z' },
    { ...notice, id: 'bad-time', title: 'Bad time', publishedAt: 'bad timestamp' },
  ];
  const screen = await open();
  expect(text(screen)).toContain(sent);
  expect(text(screen)).not.toContain(sendingGroup);
  expect(text(screen)).toContain(unavailable);
  await press(getExposed(screen.container, nativeUiText(language)('Archived notices choice')));
  await settle();
  expect(text(screen)).toContain(sent);
  expect(text(screen)).toContain(sendingGroup);
});

describe.each<'ios' | 'android'>(['ios', 'android'])('notice action with the keyboard open on %s', (platform) => {
  it.each<['en' | 'es', string, string, string, string]>([
    ['en', 'Broadcast title', 'Broadcast message', 'Send notice', 'The broadcast was not sent. Try again.'],
    ['es', 'Título del comunicado', 'Mensaje del comunicado', 'Enviar aviso', 'El comunicado no se envió. Vuelve a intentarlo.'],
  ])('keeps Send and a refusal with either focused field in %s', async (language, titleLabel, messageLabel, sendLabel, refusal) => {
    setPlatform(platform);
    backend.language = language;
    const { container } = await open();
    const title = getExposed(container, titleLabel);
    const message = getExposed(container, messageLabel);
    const send = getExposed(container, sendLabel);
    resetKeyboardReveal();
    await focusField(title);
    expect(lastRevealedBlock().contains(send)).toBe(true);
    await type(title, 'Office hours');
    resetKeyboardReveal();
    await focusField(message);
    expect(lastRevealedBlock().contains(send)).toBe(true);
    await type(message, 'The office opens Monday.');
    await liftLeavesCovered();

    const dock = keyboardActionDock(container);
    expect(dock).not.toBeNull();
    expect(exposedNames(container).filter((name) => name === sendLabel)).toEqual([sendLabel]);
    backend.missingFunction = true;
    await press(getExposed(dock!, sendLabel));
    expect(publishes()).toHaveLength(1);
    expect(container.textContent).toContain(refusal);
    expect(getExposed(container, messageLabel)).toHaveProperty('value', 'The office opens Monday.');
  });

  it('keeps the existing recovery and discard confirmation beside an unconfirmed send', async () => {
    setPlatform(platform);
    const { container } = await open();
    await type(getExposed(container, 'Broadcast title'), 'Office hours');
    const message = getExposed(container, 'Broadcast message');
    await type(message, 'The office opens Monday.');
    resetKeyboardReveal();
    await focusField(message);
    await liftLeavesCovered();
    backend.loseNextReply = true;
    await press(getExposed(keyboardActionDock(container)!, 'Send notice'));

    expect(exposedNames(container)).not.toContain('Broadcast title');
    expect(container.textContent).toContain('We could not confirm this notice was sent.');
    expect(getExposed(container, 'Check the notices you sent')).toBeTruthy();
    expect(getExposed(container, 'Send again')).toBeTruthy();
    await press(getExposed(container, 'Discard'));
    expect(container.textContent).toContain('If it was already posted, it stays posted.');
    await press(getExposed(container, 'Keep notice'));
    expect(container.textContent).toContain('We could not confirm this notice was sent.');
    await press(getExposed(container, 'Show notice message'));
    expect(container.textContent).toContain('The office opens Monday.');
    expect(publishes()).toHaveLength(1);
  });
});

it.each<{
  platform: 'ios' | 'android';
  language: 'en' | 'es';
  role: 'admin' | 'steward';
  fields: [string, number, number, string, string, string][];
}>([
  {
    platform: 'ios', language: 'en', role: 'admin', fields: [
      ['Broadcast title', 120, 96, 'Up to 120 characters. Pasted text beyond the limit is cut.', '96 of 120 characters', 'Limit reached: 120 characters.'],
      ['Broadcast message', 4000, 3200, 'Up to 4000 characters. Pasted text beyond the limit is cut.', '3200 of 4000 characters', 'Limit reached: 4000 characters.'],
    ],
  },
  {
    platform: 'android', language: 'es', role: 'steward', fields: [
      ['Título del comunicado', 120, 96, 'Hasta 120 caracteres. Si pegas más, se recorta lo que sobra.', '96 de 120 caracteres', 'Llegó al límite de 120 caracteres.'],
      ['Mensaje del comunicado', 4000, 3200, 'Hasta 4000 caracteres. Si pegas más, se recorta lo que sobra.', '3200 de 4000 caracteres', 'Llegó al límite de 4000 caracteres.'],
    ],
  },
])('explains both notice limits before typing for $role in $language', async ({ platform, language, role, fields }) => {
  setPlatform(platform);
  backend.language = language;
  backend.role = role;
  view = role === 'admin' ? await open() : await render(h(StewardDeskSectionsScreen, { featureKey: 'steward-broadcasts' }));
  await settle();
  // #12816: Steward broadcasts opens on New broadcast.
  if (role !== 'admin') { await press(getExposed(view.container, language === 'es' ? 'Nuevo comunicado' : 'New broadcast')); await settle(); }
  for (const [label, max, threshold, hint, near, full] of fields) {
    const field = getExposed(view.container, label);
    expect(field.getAttribute('aria-description')).toBe(hint);
    expect(text(view)).toContain(hint);
    if (max === 4000) expect(field.getAttribute('maxlength')).toBe(String(max));
    else expect(field.getAttribute('maxlength')).toBeNull();
    expect(text(view)).not.toContain(near);

    await type(field, 'a'.repeat(threshold));
    expect(text(view)).toContain(near);
    await type(field, 'a'.repeat(max));
    expect(getExposed(view.container, full).getAttribute('role')).toBe('alert');
  }
});

// Tooling ledger 1762 & 1822: every notice publisher refuses a trimmed title
// over 120 characters (code points), and new input plus the announced counter
// share that same 120 code-point budget. Restored drafts over 120 stay whole
// across remounts until shortened; a held send's retry keeps its exact title
// and key.
describe.each<'ios' | 'android'>(['ios', 'android'])('the 120-character notice title on %s (ledger 1762, 1822)', (os) => {
  describe.each<'en' | 'es'>(['en', 'es'])('in %s', (language) => {
    const t = nativeUiText(language);
    const titleOf = (screen: Rendered) => getExposed(screen.container, t('Broadcast title')) as HTMLInputElement;
    const shorten = t('Shorten the title to {max} characters to send.', { max: 120 });
    beforeEach(() => { setPlatform(os); backend.language = language; });

    it('restores a saved title over 120 whole across remounts, refuses growth, and sends once shortened', async () => {
      const long = `${'Ñ'.repeat(60)}${'a'.repeat(61)}`;
      seedRestoredNoticeDraft({ title: long, body: 'Las urnas abren al mediodía.', locale: language });
      const first = await open();
      expect(titleOf(first).value).toBe(long);
      await first.unmount();
      view = null;

      const screen = await open();
      expect(titleOf(screen).value).toBe(long);
      // Trying to append to a restored title over the limit must not grow it.
      await type(titleOf(screen), `${long}x`);
      expect(titleOf(screen).value).toBe(long);
      await press(getExposed(screen.container, t('Send notice'))); await settle();
      expect(text(screen)).toContain(shorten);
      expect(publishes()).toHaveLength(0);
      expect(titleOf(screen).value).toBe(long);

      await type(titleOf(screen), long.slice(0, 120));
      await press(getExposed(screen.container, t('Send notice'))); await settle();
      expect(publishes().map((call) => call.args.p_title)).toEqual([long.slice(0, 120)]);
      expect(backend.notices).toHaveLength(1);
      expect(text(screen)).not.toContain(shorten);
    });

    it('uses one 120 code-point budget for typing, pasting and counter (118 letters + emoji + 1 letter)', async () => {
      const screen = await open();
      const field = titleOf(screen);
      // No UTF-16 maxlength attribute blocking the 120th character when emoji is present.
      expect(field.getAttribute('maxlength')).toBeNull();

      const at119 = `${'a'.repeat(118)}🗳`;
      expect(at119.length).toBe(120); // 120 UTF-16 code units, 119 code points
      await type(field, at119);
      expect(field.value).toBe(at119);
      expect(text(screen)).toContain(t('{count} of {max} characters', { count: 119, max: 120 }));
      expect(text(screen)).not.toContain(t('Limit reached: {max} characters.', { max: 120 }));

      // The 120th character fits and reaches the limit.
      const at120 = `${at119}z`;
      await type(field, at120);
      expect(field.value).toBe(at120);
      expect(getExposed(screen.container, t('Limit reached: {max} characters.', { max: 120 })).getAttribute('role')).toBe('alert');

      // Pasting past 120 code points cuts cleanly at 120 code points without splitting surrogate pairs.
      await type(field, '');
      await type(field, `${'a'.repeat(118)}🗳zEXTRA`);
      expect(field.value).toBe(at120);

      // Pasting 121 emoji cuts cleanly to 120 emoji (240 UTF-16 units, 120 code points).
      await type(field, '');
      await type(field, '🗳'.repeat(121));
      expect(field.value).toBe('🗳'.repeat(120));

      await type(getExposed(screen.container, t('Broadcast message')), 'Polls open at noon.');
      await press(getExposed(screen.container, t('Send notice'))); await settle();
      expect(publishes()).toHaveLength(1);
      expect(publishes()[0]?.args.p_title).toBe('🗳'.repeat(120));
      expect(backend.notices).toHaveLength(1);
    });

    it('limits only inserted text on prepend or mid-string paste, preserving the suffix (ledger 1840)', async () => {
      const screen = await open();
      const field = titleOf(screen);

      // Full 120-character title: prepending Q must not silently drop trailing Z.
      const full = `${'a'.repeat(119)}Z`;
      await type(field, full);
      expect(field.value).toBe(full);
      await type(field, `Q${full}`);
      expect(field.value).toBe(full);

      // Inserting a duplicate leading character at full length also preserves trailing Z.
      await type(field, `a${full}`);
      expect(field.value).toBe(full);

      // Mid-string paste with 3 code points of room keeps the prefix, 3 inserted code points, and the whole suffix.
      const withRoom = `Hello ${'a'.repeat(105)} World`;
      expect([...withRoom].length).toBe(117);
      await type(field, withRoom);
      await type(field, `Hello 1234567890${'a'.repeat(105)} World`);
      expect(field.value).toBe(`Hello 123${'a'.repeat(105)} World`);

      // Mid-string emoji paste trims only inserted code points without splitting surrogate pairs or dropping suffix.
      await type(field, withRoom);
      await type(field, `Hello 🗳🗳🗳🗳🗳${'a'.repeat(105)} World`);
      expect(field.value).toBe(`Hello 🗳🗳🗳${'a'.repeat(105)} World`);

      // Replacing a middle selection with a longer paste uses the freed room plus remaining budget and preserves the suffix.
      await type(field, `AA${'b'.repeat(10)}${'c'.repeat(104)}ZZ`);
      await type(field, `AA${'X'.repeat(30)}${'c'.repeat(104)}ZZ`);
      expect(field.value).toBe(`AA${'X'.repeat(12)}${'c'.repeat(104)}ZZ`);
    });

    // Ledger 1843: a cut that lands inside a character made of several code
    // points steps back to that character's start, never past 120 code points.
    it.each<[string, string, string]>([
      ['flag pair: keeps the whole first flag, drops the split one', '🇺🇸🇫🇷', '🇺🇸'],
      ['lone half of a flag', 'xy🇫🇷', 'xy'],
      ['joined family: no dangling joiner', 'x👨‍👩‍👧', 'x'],
      ['skin tone: no orphan modifier or toneless base', 'xy👍🏽', 'xy'],
      ['skin tone: a whole toned emoji that fits is kept', '👍🏽👍🏽', '👍🏽'],
      ['variation selector', 'xy❤️', 'xy'],
      ['keycap', 'x1️⃣', 'x'],
      ['tag sequence flag', 'xy🏴\u{e0067}\u{e0062}\u{e0065}\u{e006e}\u{e0067}\u{e007f}', 'xy'],
      ['combining accent', 'xyé', 'xy'],
    ])('cuts a mid-string paste between whole characters (ledger 1843): %s', async (_label, inserted, kept) => {
      const screen = await open();
      const field = titleOf(screen);
      const withRoom = `Hello ${'a'.repeat(105)} World`;
      expect([...withRoom].length).toBe(117);
      await type(field, withRoom);
      await type(field, `Hello ${inserted}${'a'.repeat(105)} World`);
      expect(field.value).toBe(`Hello ${kept}${'a'.repeat(105)} World`);
      expect([...field.value].length).toBeLessThanOrEqual(120);
    });

    it('never pairs a lone flag half with a flag at the start of the kept suffix (ledger 1843)', async () => {
      const screen = await open();
      const field = titleOf(screen);
      const current = `Hello 🇪🇸${'a'.repeat(103)} World`;
      expect([...current].length).toBe(117);
      await type(field, current);
      await type(field, `Hello ab🇺🇸🇪🇸${'a'.repeat(103)} World`);
      expect(field.value).toBe(`Hello ab🇪🇸${'a'.repeat(103)} World`);
    });

    it('cuts a paste into an empty title before a flag it would split (ledger 1843)', async () => {
      const screen = await open();
      const field = titleOf(screen);
      await type(field, `${'a'.repeat(119)}🇺🇸`);
      expect(field.value).toBe('a'.repeat(119));
      await type(field, `${'a'.repeat(118)}🇺🇸`);
      expect(field.value).toBe(`${'a'.repeat(118)}🇺🇸`);
    });

    it.each<[string, string, boolean]>([
      ['120 accented letters (restored)', 'é'.repeat(120), true],
      ['120 letters and trailing spaces (restored)', `${'a'.repeat(120)}   `, true],
      ['120 emoji (restored, two code units each)', '🗳'.repeat(120), true],
      ['121 emoji (restored)', '🗳'.repeat(121), false],
    ])('counts restored draft characters as the publishers do: %s', async (_label, title, sends) => {
      seedRestoredNoticeDraft({ title, body: 'Polls open at noon.', locale: language });
      const screen = await open();
      expect(titleOf(screen).value).toBe(title);
      await press(getExposed(screen.container, t('Send notice'))); await settle();
      expect(publishes()).toHaveLength(sends ? 1 : 0);
      expect(backend.notices).toHaveLength(sends ? 1 : 0);
      if (sends) expect(publishes()[0]?.args.p_title).toBe(title.trim());
      else expect(text(screen)).toContain(shorten);
    });

    it('resends a held title over 120 unchanged, with its key, and keeps it held when refused', async () => {
      const long = `${'é'.repeat(100)}${'x'.repeat(21)}`;
      const owner = `${backend.userID}|chapter-fixture`;
      const heldOperation = 'held-operation';
      const attempt = { title: long, body: 'Sent before the limit changed.', locale: language, operationKey: heldOperation };
      const held = beginNoticeSend(owner, { title: long, body: attempt.body, locale: language, postingRole: 'admin' },
        { value: 'chapter', kind: 'chapter', chapterId: 'chapter-fixture', name: '' }, attempt, { userID: backend.userID, isCurrent: () => true })!;
      updateNoticeSend(held, { busy: false, outcomeUnknown: true });
      const screen = await open();
      expect(getExposed(screen.container, long)).toBeTruthy();
      expect(text(screen)).not.toContain(shorten);
      await press(getExposed(screen.container, t('Send again'))); await settle();
      expect(publishes().map((call) => [call.args.p_title, call.args.p_idempotency_key])).toEqual([[long, heldOperation]]);
      expect(backend.notices).toHaveLength(0);
      expect(readPendingNoticeSend(owner)?.attempt?.title).toBe(long);
      expect(getExposed(screen.container, long)).toBeTruthy();
      expect(text(screen)).toContain(t('We could not confirm this notice was sent. Check the notices you sent first. Sending it again will not post it twice.'));
      forgetNoticeSend(owner, readPendingNoticeSend(owner)!.ticket, true);
    });
  });
});

it.each(['send', 'proof'])('keeps the next scope draft and suppresses old success when scope changes during %s', async (stage) => {
  vi.mocked(haptics.success).mockClear();
  const onSentFirst = vi.fn(); const onSentSecond = vi.fn();
  view = await render(h(NoticeComposer, { scope: { key: 'officer|admin|chapter-fixture', chapterID: 'chapter-fixture', role: 'admin' }, onSent: onSentFirst }));
  await settle();
  await type(getExposed(view.container, 'Broadcast title'), 'Office closed Friday');
  await type(getExposed(view.container, 'Broadcast message'), 'The office reopens Monday.');
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  if (stage === 'send') backend.holdReply = held; else backend.holdProof = held;
  await press(getExposed(view.container, 'Send notice')); await settle();
  await view.rerender(h(NoticeComposer, { scope: { key: 'officer|admin|chapter-other', chapterID: 'chapter-other', role: 'admin' }, onSent: onSentSecond }));
  await settle();
  await type(getExposed(view.container, 'Broadcast title'), 'Second campaign draft');
  await act(async () => { release(); }); await settle();
  expect((getExposed(view.container, 'Broadcast title') as HTMLInputElement).value).toBe('Second campaign draft');
  expect(onSentFirst).not.toHaveBeenCalled(); expect(onSentSecond).not.toHaveBeenCalled();
  expect(haptics.success).not.toHaveBeenCalled();
});

it.each<['en' | 'es', string, string]>([
  ['en', 'My shop', 'Unit: Campaign House'],
  ['es', 'Mi campaña', 'Unidad: Campaign House'],
])('uses the organization term for the notice audience in %s and preserves unit names', async (language, chapter, unit) => {
  backend.language = language;
  backend.chapterTerm = 'Shop';
  backend.scopes = [{ name: 'Campaign House', unitId: 'unit-fixture' }];
  const screen = await open();
  expect(getExposed(screen.container, chapter)).toBeTruthy();
  expect(getExposed(screen.container, unit)).toBeTruthy();
});

it.each([true, false])('rechecks the campaign lead grant at Send when another office still has campaign access (enabled: %s)', async (enabled) => {
  backend.role = 'coordinator';
  const screen = await open();
  await type(getExposed(screen.container, 'Broadcast title'), 'Office hours');
  await type(getExposed(screen.container, 'Broadcast message'), 'The office opens Monday.');
  const reads = () => backend.calls.filter(call => call.name === 'get_chapter_office_access').length;
  const before = reads();
  backend.coordinatorGrant = enabled;
  await press(getExposed(screen.container, 'Send notice'));
  await settle();
  expect(reads()).toBeGreaterThan(before);
  expect(publishes()).toHaveLength(enabled ? 1 : 0);
  if (!enabled) {
    expect(text(screen)).toContain('Your notice audience is unavailable.');
    expect(getExposed(screen.container, 'Broadcast title')).toHaveProperty('value', 'Office hours');
  }
});

// #12802 (audit ios-admin-025, ios-vp-034): the notice form sat loose on the page
// with a bare "My chapter" line; it is now in a card and names its audience.
it.each<['en' | 'es', string]>([
  ['en', 'Audience: My campaign'],
  ['es', 'Destinatarios: Mi campaña'],
])('names the one notice audience in %s', async (language, line) => {
  backend.language = language;
  const screen = await open();
  expect(text(screen)).toContain(line);
});

it('draws the notice form in a card, as the Invitations form beside it', () => {
  const composer = readFileSync(fileURLToPath(new NodeURL('./NoticeComposer.tsx', import.meta.url)), 'utf8');
  expect(composer).toContain("return (\n    <Card>\n      {alreadyPosted ? <Body>{t('This notice was already posted.')}</Body> : null}");
  expect(composer).toContain('\n    </Card>\n  );\n}');
});

describe.each<['ios' | 'android', 'admin' | 'vp']>([
  ['ios', 'admin'],
  ['android', 'admin'],
  ['ios', 'vp'],
  ['android', 'vp'],
])('campaign notices on %s working as %s', (os, role) => {
  it('sends a campaign notice and lists the saved row under Posted notices', async () => {
    setPlatform(os);
    backend.role = role;
    const screen = await open();
    expect(text(screen)).toContain('There are no active notices.');
    expect(text(screen)).toContain('My campaign');

    await type(getExposed(screen.container, 'Broadcast title'), 'Contract vote this Thursday');
    await type(getExposed(screen.container, 'Broadcast message'), 'Polls open at noon in the union hall.');
    await press(getExposed(screen.container, 'Send notice'));
    await settle();

    expect(publishes().map((call) => call.args)).toEqual([{
      p_title: 'Contract vote this Thursday', p_body: 'Polls open at noon in the union hall.', p_locale: 'en',
      p_chapter: 'chapter-fixture', p_unit: null, p_committee: null, p_idempotency_key: expect.stringMatching(/^00000000-0000-4000-8000-/),
    }]);
    expect(backend.calls.find((call) => call.name === 'publish_chapter_office_notice')).toBeDefined();
    expect(backend.notices).toHaveLength(1);
    expect(text(screen)).toContain('Contract vote this Thursday');
    expect(text(screen)).toContain('Read by 0 of 42');
    expect(text(screen)).not.toContain('There are no active notices.');
    expect(text(screen)).toContain('Notice sent.');
  });
});

describe.each<'ios' | 'android'>(['ios', 'android'])('a notice whose answer was lost, on %s', (os) => {
  async function writeNotice(screen: Rendered) {
    await type(getExposed(screen.container, 'Broadcast title'), 'Contract vote this Thursday');
    await type(getExposed(screen.container, 'Broadcast message'), 'Polls open at noon in the union hall.');
  }
  // Every try carries the draft's key, so none can post twice (#9220).
  const unconfirmed = 'We could not confirm this notice was sent. Check the notices you sent first. Sending it again will not post it twice.';
  const title = (screen: Rendered) => (getExposed(screen.container, 'Broadcast title') as HTMLInputElement);

  it('keeps the draft locked and unconfirmed, offering check, send again and cancel', async () => {
    setPlatform(os);
    const screen = await open();
    await writeNotice(screen);
    backend.loseNextReply = true;
    await press(getExposed(screen.container, 'Send notice'));
    await settle();
    expect(text(screen)).toContain(unconfirmed);
    expect(backend.notices).toHaveLength(1);
    expect(exposedNames(screen.container)).not.toContain('Broadcast title');
    expect(exposedNames(screen.container)).not.toContain('Broadcast message');
    expect(exposedNames(screen.container)).not.toContain('Español');
    expect(getExposed(screen.container, 'Contract vote this Thursday')).toBeTruthy();
    expect(exposedNames(screen.container)).toEqual(expect.arrayContaining(['Check the notices you sent', 'Send again', 'Discard']));
    // Checking the list reloads it and keeps the unconfirmed draft.
    const reads = backend.calls.filter((call) => call.name === 'list_manageable_member_broadcasts').length;
    await press(getExposed(screen.container, 'Check the notices you sent'));
    await settle();
    expect(backend.calls.filter((call) => call.name === 'list_manageable_member_broadcasts').length).toBe(reads + 1);
    expect(text(screen)).toContain('Contract vote this Thursday');
    expect(getExposed(screen.container, 'Contract vote this Thursday')).toBeTruthy();
    expect(text(screen)).toContain(unconfirmed);
  });

  it('says aloud that a notice was sent', async () => {
    setPlatform(os);
    const said = vi.spyOn(AccessibilityInfo, os === 'ios' ? 'announceForAccessibilityWithOptions' : 'announceForAccessibility');
    const screen = await open();
    await writeNotice(screen);
    await press(getExposed(screen.container, 'Send notice'));
    await settle();
    expect(said.mock.calls.flat().join(' ')).toContain('Notice sent.');
    said.mockRestore();
  });

  it('takes "Notice sent." away once the next notice is on its way', async () => {
    setPlatform(os);
    const screen = await open();
    await writeNotice(screen);
    await press(getExposed(screen.container, 'Send notice'));
    await settle();
    expect(text(screen)).toContain('Notice sent.');
    await writeNotice(screen);
    backend.loseNextReply = true;
    await press(getExposed(screen.container, 'Send notice'));
    await settle();
    expect(text(screen)).toContain(unconfirmed);
    expect(text(screen)).not.toContain('Notice sent.');
  });

  it('says a notice was already posted, not also that it was sent', async () => {
    setPlatform(os);
    const said = vi.spyOn(AccessibilityInfo, os === 'ios' ? 'announceForAccessibilityWithOptions' : 'announceForAccessibility');
    const screen = await open();
    await writeNotice(screen);
    backend.loseNextReply = true;
    await press(getExposed(screen.container, 'Send notice'));
    await settle();
    backend.refuse = { code: '22023', message: 'idempotency key reused for a different request' };
    await press(getExposed(screen.container, 'Send again'));
    await settle();
    backend.refuse = null;
    expect(text(screen)).toContain('This notice was already posted.');
    expect(text(screen)).not.toContain('Notice sent.');
    expect(said.mock.calls.flat().join(' ')).toContain('This notice was already posted.');
    said.mockRestore();
  });

  it('sends again only when asked, with the same notice, and clears the draft once that send succeeds', async () => {
    setPlatform(os);
    const screen = await open();
    await writeNotice(screen);
    backend.refuse = { code: '', message: 'TypeError: Network request failed' };
    await press(getExposed(screen.container, 'Send notice'));
    await settle();
    expect(text(screen)).toContain(unconfirmed);
    backend.refuse = null;
    await press(getExposed(screen.container, 'Send again'));
    await settle();
    expect(publishes().map((call) => [call.args.p_title, call.args.p_body, call.args.p_locale])).toEqual([
      ['Contract vote this Thursday', 'Polls open at noon in the union hall.', 'en'],
      ['Contract vote this Thursday', 'Polls open at noon in the union hall.', 'en'],
    ]);
    // Send again is the same operation as the first try (#9220).
    const [first, again] = publishes().map((call) => call.args.p_idempotency_key);
    expect(first).toEqual(expect.any(String));
    expect(again).toBe(first);
    expect(backend.notices).toHaveLength(1);
    expect(text(screen)).not.toContain(unconfirmed);
    expect(title(screen).value).toBe('');
    expect(title(screen).disabled).toBe(false);
  });

  // #9220: the lost try was published. Send again carries the draft's key, so
  // the server answers with that notice and members get it once.
  it('publishes the notice once when Send again follows a published try whose answer was lost', async () => {
    setPlatform(os);
    const screen = await open();
    await writeNotice(screen);
    backend.loseNextReply = true;
    await press(getExposed(screen.container, 'Send notice'));
    await settle();
    expect(text(screen)).toContain(unconfirmed);
    expect(backend.notices).toHaveLength(1);
    await press(getExposed(screen.container, 'Send again'));
    await settle();
    const [first, again] = publishes().map((call) => call.args.p_idempotency_key);
    expect(again).toBe(first);
    expect(backend.notices).toHaveLength(1);
    expect(text(screen)).not.toContain(unconfirmed);
    expect(title(screen).value).toBe('');
  });

  // React Native's fetch has no timeout on Android, so a
  // publish that never answered kept the composer busy until the app
  // restarted. At the 20-second deadline the notice is held unconfirmed, and
  // Send again carries the first try's key, so it posts once.
  it('ends a publish that never answers at the deadline, held unconfirmed, and sends again with the same key', async () => {
    setPlatform(os);
    const screen = await open();
    await writeNotice(screen);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      backend.holdReply = new Promise<void>(() => undefined);
      await press(getExposed(screen.container, 'Send notice'));
      await act(async () => { await vi.advanceTimersByTimeAsync(10); });
      expect(publishes()).toHaveLength(1);
      expect(text(screen)).toContain('Sending…');
      expect(getExposed(screen.container, 'Send again').getAttribute('aria-disabled')).toBe('true');
      await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
      await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    } finally {
      vi.useRealTimers();
    }
    await settle();
    expect(text(screen)).toContain(unconfirmed);
    expect(text(screen)).not.toContain('Sending…');
    expect(getExposed(screen.container, 'Contract vote this Thursday')).toBeTruthy();
    expect(getExposed(screen.container, 'Send again').getAttribute('aria-disabled')).toBeNull();
    await press(getExposed(screen.container, 'Send again'));
    await settle();
    const [first, again] = publishes().map((call) => call.args.p_idempotency_key);
    expect(again).toBe(first);
    expect(backend.notices).toHaveLength(1);
    expect(text(screen)).not.toContain(unconfirmed);
    expect(title(screen).value).toBe('');
  });

  // 20261119180000 is applied on both databases, so a 404
  // to the keyed call is a failure like any other: nothing goes without the
  // key and the composer says the notice was not sent. The server answered,
  // so nothing ran and the next press posts once (with a key of its own, as
  // after any answered refusal on the phone).
  it('says a notice was not sent after a 404, sends nothing without the key, and posts once on the next press', async () => {
    setPlatform(os);
    backend.missingFunction = true;
    const screen = await open();
    await writeNotice(screen);
    await press(getExposed(screen.container, 'Send notice'));
    await settle();
    expect(text(screen)).toContain('The broadcast was not sent. Try again.');
    expect(text(screen)).not.toContain('may post it twice');
    expect(backend.notices).toHaveLength(0);
    backend.missingFunction = false;
    await press(getExposed(screen.container, 'Send notice'));
    await settle();
    const keys = publishes().map((call) => call.args.p_idempotency_key);
    expect(keys).toHaveLength(2);
    expect(keys.every((key) => typeof key === 'string' && key !== '')).toBe(true);
    expect(backend.notices).toHaveLength(1);
    expect(title(screen).value).toBe('');
  });

  it('starts a new key for the next draft after Cancel', async () => {
    setPlatform(os);
    const screen = await open();
    await writeNotice(screen);
    backend.refuse = { code: '', message: 'TypeError: Network request failed' };
    await press(getExposed(screen.container, 'Send notice'));
    await settle();
    await press(getExposed(screen.container, 'Discard'));
    await press(getExposed(screen.container, 'Discard notice'));
    backend.refuse = null;
    await writeNotice(screen);
    await press(getExposed(screen.container, 'Send notice'));
    await settle();
    const [cancelled, fresh] = publishes().map((call) => call.args.p_idempotency_key);
    expect(fresh).not.toBe(cancelled);
    expect(backend.notices).toHaveLength(1);
  });

  it('stays unconfirmed, keeping the draft, when sending again fails with no answer too', async () => {
    setPlatform(os);
    const screen = await open();
    await writeNotice(screen);
    backend.refuse = { code: '', message: 'TypeError: Network request failed' };
    await press(getExposed(screen.container, 'Send notice'));
    await settle();
    await press(getExposed(screen.container, 'Send again'));
    await settle();
    expect(text(screen)).toContain(unconfirmed);
    expect(getExposed(screen.container, 'Contract vote this Thursday')).toBeTruthy();
    expect(backend.notices).toHaveLength(0);
  });

  it('cancels an unconfirmed draft and unlocks a fresh one', async () => {
    setPlatform(os);
    const screen = await open();
    await writeNotice(screen);
    backend.loseNextReply = true;
    await press(getExposed(screen.container, 'Send notice'));
    await settle();
    await press(getExposed(screen.container, 'Discard'));
    await press(getExposed(screen.container, 'Discard notice'));
    await settle();
    expect(title(screen).disabled).toBe(false);
    expect(title(screen).value).toBe('');
    expect(exposedNames(screen.container)).not.toContain('Discard');
    expect(text(screen)).not.toContain(unconfirmed);
  });

  // R-9219 R1, the reviewer's two cases: no earlier notice with the same text
  // is taken as proof that this draft was sent.
  it('sends the Unit B draft although the same text was already sent to Unit A', async () => {
    setPlatform(os);
    backend.officeNotices = true;
    backend.unscoped = false;
    backend.scopes = [{ name: 'Unit A', unitId: 'unit-a' }, { name: 'Unit B', unitId: 'unit-b' }];
    const screen = await open();
    await writeNotice(screen);
    await press(getExposed(screen.container, 'Send unit notice'));
    await settle();
    expect(backend.notices[0]?.unitId).toBe('unit-a');
    await writeNotice(screen);
    await press(getExposed(screen.container, 'Unit: Unit B'));
    backend.refuse = { code: '', message: 'TypeError: Network request failed' };
    await press(getExposed(screen.container, 'Send unit notice'));
    await settle();
    expect(text(screen)).toContain(unconfirmed);
    expect(getExposed(screen.container, 'Contract vote this Thursday')).toBeTruthy();
    backend.refuse = null;
    await press(getExposed(screen.container, 'Send again'));
    await settle();
    expect(backend.notices.map((row) => row.unitId)).toEqual(['unit-b', 'unit-a']);
    expect(text(screen)).not.toContain(unconfirmed);
  });

  it('sends the draft although an identical notice was sent five minutes earlier', async () => {
    setPlatform(os);
    backend.notices.push({ id: 'bc-prior', title: 'Contract vote this Thursday', body: 'Polls open at noon in the union hall.', locale: 'en', publishedAt: new Date(Date.now() - 5 * 60_000).toISOString(), retractedAt: null, readCount: 3, audienceCount: 42, unitId: null });
    const screen = await open();
    await writeNotice(screen);
    backend.refuse = { code: '', message: 'TypeError: Network request failed' };
    await press(getExposed(screen.container, 'Send notice'));
    await settle();
    expect(getExposed(screen.container, 'Contract vote this Thursday')).toBeTruthy();
    backend.refuse = null;
    await press(getExposed(screen.container, 'Send again'));
    await settle();
    expect(backend.notices).toHaveLength(2);
    expect(publishes()).toHaveLength(2);
  });
});

it.each<['en' | 'es', string, string]>([
  ['en', 'Active', 'Posted notices'],
  ['es', 'Activos', 'Avisos publicados'],
])("archives and restores another author's sent notice in %s", async (language, active, heading) => {
  backend.language = language;
  const t = nativeUiText(language);
  const title = 'Friday meeting';
  backend.notices.push({ id: 'bc-archive', title, body: 'Bring your questions.', locale: 'en', publishedAt: new Date().toISOString(), retractedAt: null, readCount: null, audienceCount: null, unitId: null });
  const screen = await open();
  await press(getExposed(screen.container, t('Archive {title}', { title })));
  expect(backend.notices[0]?.retractedAt).toBeNull();
  await press(getExposed(screen.container, t('Archive notice')));
  await settle();
  expect(text(screen)).not.toContain(title);
  await press(getExposed(screen.container, t('Archived notices choice')));
  await settle();
  expect(text(screen)).toContain(title);
  await press(getExposed(screen.container, t('Restore {title}', { title })));
  await settle();
  expect(text(screen)).toContain(t('Notice restored without sending it again.'));
  expect(text(screen)).not.toContain(title);
  expect(backend.calls.filter(({ name }) => name === 'restore_member_broadcast')).toEqual([
    { name: 'restore_member_broadcast', args: { p_broadcast_id: 'bc-archive' } },
  ]);
  await press(getExposed(screen.container, active));
  await settle();
  expect(text(screen)).toContain(heading);
  expect(text(screen)).toContain(title);
  expect(text(screen)).not.toContain(t('Read by {read} of {audience}', { read: 0, audience: 0 }));
  expect(publishes()).toHaveLength(0);
});

describe('the notice language (#9117)', () => {
  it('starts at the account language and sends the language chosen', async () => {
    backend.language = 'es';
    const screen = await open();
    const t = nativeUiText('es');
    await type(getExposed(screen.container, t('Broadcast title')), 'Reunion general');
    await type(getExposed(screen.container, t('Broadcast message')), 'Nos vemos el jueves.');
    await press(getExposed(screen.container, t('Send notice')));
    await settle();
    expect(publishes()[0]?.args.p_locale).toBe('es');
  });

  it('sends Spanish when an English-language officer picks Espanol', async () => {
    const screen = await open();
    await type(getExposed(screen.container, 'Broadcast title'), 'Reunion general');
    await type(getExposed(screen.container, 'Broadcast message'), 'Nos vemos el jueves.');
    await press(getExposed(screen.container, 'Español'));
    await press(getExposed(screen.container, 'Send notice'));
    await settle();
    expect(publishes()[0]?.args.p_locale).toBe('es');
    expect(backend.notices[0]?.locale).toBe('es');
  });
});

describe('campaign notices refusals', () => {
  it('says so when the role has no notice audience, and sends nothing', async () => {
    backend.officeNotices = false;
    const screen = await open();
    expect(text(screen)).toContain('This role can no longer post notices.');
    expect(exposedNames(screen.container)).not.toContain('Send notice');
    expect(publishes()).toHaveLength(0);
  });

  it('names a server refusal and keeps the draft', async () => {
    backend.refuse = { code: '54000', message: 'broadcast limit reached' };
    const screen = await open();
    await type(getExposed(screen.container, 'Broadcast title'), 'Reminder');
    await type(getExposed(screen.container, 'Broadcast message'), 'Dues office hours moved.');
    await press(getExposed(screen.container, 'Send notice'));
    await settle();
    expect(text(screen)).toContain('The broadcast was not sent. Try again.');
    expect(backend.notices).toHaveLength(0);
  });

  it('reads in Spanish', async () => {
    backend.language = 'es';
    const screen = await open();
    const t = nativeUiText('es');
    expect(screen.container.querySelector('[role="heading"]')?.textContent).toBe(t('Campaign notices'));
    expect(t('Posted notices')).not.toBe('Posted notices');
    expect(text(screen)).toContain(t('Posted notices'));
    expect(text(screen)).toContain(t('There are no active notices.'));
  });

  it('says in Spanish that Send again will not post a keyed notice twice', async () => {
    backend.language = 'es';
    const screen = await open();
    const t = nativeUiText('es');
    await type(getExposed(screen.container, t('Broadcast title')), 'Votación del contrato');
    await type(getExposed(screen.container, t('Broadcast message')), 'Las urnas abren al mediodía.');
    backend.loseNextReply = true;
    await press(getExposed(screen.container, t('Send notice')));
    await settle();
    const line = t('We could not confirm this notice was sent. Check the notices you sent first. Sending it again will not post it twice.');
    expect(line).toContain('no se publicará dos veces');
    expect(text(screen)).toContain(line);
  });
});

describe('the shared notice composer on its own', () => {
  describe.each<'en' | 'es'>(['en', 'es'])('guarded notice-check feedback in %s', (language) => {
    it.each<'granted' | 'alternate'>(['granted', 'alternate'])('shows a failed check in the %s audience view', async (audienceView) => {
      backend.language = language;
      const t = nativeUiText(language);
      const scope = { key: `${backend.userID}|admin|chapter-fixture`, chapterID: 'chapter-fixture', role: 'admin' };
      view = await render(h(NoticeComposer, { scope, onSent: vi.fn() })); await settle();
      await type(getExposed(view.container, t('Broadcast title')), 'A held notice');
      await type(getExposed(view.container, t('Broadcast message')), 'Keep its original operation.');
      backend.loseNextReply = true;
      await press(getExposed(view.container, t('Send notice'))); await settle();
      if (audienceView === 'alternate') {
        backend.officeNotices = false; backend.role = 'vp';
        await view.rerender(h(NoticeComposer, { scope: { ...scope, key: `${backend.userID}|vp|chapter-fixture`, role: 'vp' }, onSent: vi.fn() }));
        await settle(); expect(exposedNames(view.container)).toContain(t('Show notice message'));
      }
      backend.proof = 'unavailable';
      await press(getExposed(view.container, t('Check the notices you sent'))); await settle();
      expect(text(view)).toContain(t('The notices could not be checked. Try again when your connection is available.'));
      expect(publishes()).toHaveLength(1);
    });
  });
  describe.each<'ios' | 'android'>(['ios', 'android'])('merged writer refusal on %s', (os) => {
    it('knows a first send refused before the RPC was not published', async () => {
      setPlatform(os);
      const scope = { key: `${backend.userID}|admin|chapter-fixture`, chapterID: 'chapter-fixture', role: 'admin' };
      view = await render(h(NoticeComposer, { scope, onSent: vi.fn() }));
      await settle();
      await type(getExposed(view.container, 'Broadcast title'), 'Never left the phone');
      await type(getExposed(view.container, 'Broadcast message'), 'The writer refused before publishing.');
      backend.writerRefused = true;
      await press(getExposed(view.container, 'Send notice')); await settle();
      expect(publishes()).toHaveLength(0);
      const held = readPendingNoticeSend(`${backend.userID}|chapter-fixture`);
      expect(held?.outcomeUnknown ?? false).toBe(false);
      expect(text(view)).not.toContain('could not confirm');
      expect(text(view)).toContain('The broadcast was not sent. Try again.');
    });
    it('keeps a send unconfirmed when the error only copies the writer marker (ledger 714)', async () => {
      setPlatform(os);
      const scope = { key: `${backend.userID}|admin|chapter-fixture`, chapterID: 'chapter-fixture', role: 'admin' };
      view = await render(h(NoticeComposer, { scope, onSent: vi.fn() }));
      await settle();
      await type(getExposed(view.container, 'Broadcast title'), 'Copied marker');
      await type(getExposed(view.container, 'Broadcast message'), 'Not the writer refusal.');
      backend.writerMarkerCopied = true;
      await press(getExposed(view.container, 'Send notice')); await settle();
      const held = readPendingNoticeSend(`${backend.userID}|chapter-fixture`);
      expect(held?.outcomeUnknown).toBe(true);
      expect(text(view)).toContain('could not confirm');
      expect(exposedNames(view.container)).toContain('Send again');
    });
    it('keeps an earlier uncertain publication and key when the retry writer refuses', async () => {
      setPlatform(os);
      const scope = { key: `${backend.userID}|admin|chapter-fixture`, chapterID: 'chapter-fixture', role: 'admin' };
      view = await render(h(NoticeComposer, { scope, onSent: vi.fn() }));
      await settle();
      await type(getExposed(view.container, 'Broadcast title'), 'Earlier publication may exist');
      await type(getExposed(view.container, 'Broadcast message'), 'Keep the first operation identity.');
      backend.loseNextReply = true;
      await press(getExposed(view.container, 'Send notice')); await settle();
      const owner = `${backend.userID}|chapter-fixture`;
      const key = readPendingNoticeSend(owner)?.attempt?.operationKey;
      backend.writerRefused = true;
      await press(getExposed(view.container, 'Send again')); await settle();
      expect(publishes()).toHaveLength(1);
      expect(readPendingNoticeSend(owner)?.outcomeUnknown).toBe(true);
      expect(readPendingNoticeSend(owner)?.attempt?.operationKey).toBe(key);
      expect(text(view)).toContain('could not confirm');
    });
    it('shows one accepted receipt when a different hat cannot reach its audience', async () => {
      setPlatform(os);
      const scope = { key: `${backend.userID}|admin|chapter-fixture`, chapterID: 'chapter-fixture', role: 'admin' };
      view = await render(h(NoticeComposer, { scope, onSent: vi.fn() }));
      await settle();
      await type(getExposed(view.container, 'Broadcast title'), 'Accepted for the original audience');
      await type(getExposed(view.container, 'Broadcast message'), 'Keep one acknowledgement.');
      backend.proof = 'unavailable';
      await press(getExposed(view.container, 'Send notice')); await settle();
      backend.officeNotices = false; backend.role = 'vp';
      await view.rerender(h(NoticeComposer, { scope: { ...scope, key: `${backend.userID}|vp|chapter-fixture`, role: 'vp' }, onSent: vi.fn() }));
      await settle();
      expect(exposedNames(view.container)).toContain('Show notice message');
      expect(text(view).split('Notice sent. Refresh to see it in the list.').length - 1).toBe(1);
    });
  });
  it.each<'ios' | 'android'>(['ios', 'android'])('keeps the accepted receipt and exact send key across a remount with unavailable proof on %s', async (os) => {
    setPlatform(os);
    const firstSent = vi.fn(); const remountedSent = vi.fn();
    const scope = { key: `${backend.userID}|admin|chapter-fixture`, chapterID: 'chapter-fixture', role: 'admin' };
    view = await render(h(NoticeComposer, { scope, onSent: firstSent }));
    await settle();
    await type(getExposed(view.container, 'Broadcast title'), 'Accepted before leaving');
    await type(getExposed(view.container, 'Broadcast message'), 'Keep this exact operation while checking.');
    backend.proof = 'unavailable';
    await press(getExposed(view.container, 'Send notice')); await settle();
    const owner = `${backend.userID}|chapter-fixture`;
    const operationKey = publishes()[0]?.args.p_idempotency_key;
    expect(readPendingNoticeSend(owner)?.attempt?.operationKey).toBe(operationKey);
    expect(readPendingNoticeSend(owner)?.confirmed).toBe(true);
    await view.unmount();
    view = await render(h(NoticeComposer, { scope, onSent: remountedSent }));
    await settle();
    expect(text(view)).toContain('Notice sent. Refresh to see it in the list.');
    expect(text(view).split('Notice sent. Refresh to see it in the list.').length - 1).toBe(1);
    expect(exposedNames(view.container)).not.toContain('Send again');
    expect(getExposed(view.container, 'Accepted before leaving')).toBeTruthy();
    await press(getExposed(view.container, 'Check the notices you sent')); await settle();
    expect(remountedSent).not.toHaveBeenCalled();
    expect(readPendingNoticeSend(owner)?.attempt?.operationKey).toBe(operationKey);
    backend.proof = 'current';
    await press(getExposed(view.container, 'Check the notices you sent')); await settle();
    expect(remountedSent).toHaveBeenCalledOnce(); expect(firstSent).not.toHaveBeenCalled();
    expect(readPendingNoticeSend(owner)).toBeNull(); expect(publishes()).toHaveLength(1);
  });
  it('delta P3-6: checking an unconfirmed attempt names unavailable proof without rereading or sending', async () => {
    const onSent = vi.fn();
    view = await render(h(NoticeComposer, { scope: { key: 'officer|admin|chapter-fixture', chapterID: 'chapter-fixture', role: 'admin' }, onSent }));
    await settle();
    await type(getExposed(view.container, 'Broadcast title'), 'Unconfirmed notice');
    await type(getExposed(view.container, 'Broadcast message'), 'Keep the exact original operation.');
    backend.loseNextReply = true;
    await press(getExposed(view.container, 'Send notice')); await settle();
    backend.proof = 'unavailable';
    await press(getExposed(view.container, 'Check the notices you sent')); await settle();
    expect(text(view)).toContain('The notices could not be checked. Try again when your connection is available.');
    expect(onSent).not.toHaveBeenCalled(); expect(publishes()).toHaveLength(1);
    expect(exposedNames(view.container)).toContain('Send again');
  });
  it('retains the accepted notice and operation key until a guarded read-only refresh', async () => {
    const onSent = vi.fn();
    view = await render(h(NoticeComposer, { scope: { key: 'officer|admin|chapter-fixture', chapterID: 'chapter-fixture', role: 'admin' }, onSent }));
    await settle();
    await type(getExposed(view.container, 'Broadcast title'), 'Accepted notice');
    await type(getExposed(view.container, 'Broadcast message'), 'Do not post this notice twice.');
    backend.proof = 'unavailable';
    await press(getExposed(view.container, 'Send notice')); await settle();
    expect(text(view)).toContain('Notice sent. Refresh to see it in the list.');
    expect(publishes()).toHaveLength(1); expect(onSent).not.toHaveBeenCalled();
    expect(exposedNames(view.container)).not.toContain('Send again');
    await press(getExposed(view.container, 'Check the notices you sent')); await settle();
    expect(onSent).not.toHaveBeenCalled(); expect(publishes()).toHaveLength(1);
    backend.proof = 'current';
    await press(getExposed(view.container, 'Check the notices you sent')); await settle();
    expect(onSent).toHaveBeenCalledOnce(); expect(publishes()).toHaveLength(1);
  });
  it('sends to the granted campaign audience and tells its screen', async () => {
    const onSent = vi.fn();
    view = await render(h(NoticeComposer, { scope: { key: 'officer|admin|chapter-fixture', chapterID: 'chapter-fixture', role: 'admin' }, onSent }));
    await settle();
    await type(getExposed(view.container, 'Broadcast title'), 'Office closed Friday');
    await type(getExposed(view.container, 'Broadcast message'), 'The union office reopens Monday.');
    await press(getExposed(view.container, 'Send notice'));
    await settle();
    expect(onSent).toHaveBeenCalledTimes(1);
    expect(publishes()).toHaveLength(1);
    expect(backend.notices[0]?.title).toBe('Office closed Friday');
  });
});

describe('who reaches Campaign notices', () => {
  it('is on the Campaign Administrator and campaign chair lists and opens only for those hats', () => {
    expect(STAFF_HAT_FUNCTIONS.admin.some((row) => row.href === '/feature/chapter-notices')).toBe(true);
    expect(STAFF_HAT_FUNCTIONS.vp.some((row) => row.href === '/feature/chapter-notices')).toBe(true);
    expect(canOpenFeature('authenticated', 'chapter-notices', ['admin'])).toBe(true);
    expect(canOpenFeature('authenticated', 'chapter-notices', [], ['vp'])).toBe(true);
    expect(canOpenFeature('authenticated', 'chapter-notices', ['steward'])).toBe(false);
    expect(canOpenFeature('authenticated', 'chapter-notices', ['advisor'])).toBe(false);
    expect(canOpenFeature('authenticated', 'chapter-notices', [])).toBe(false);
    expect(canOpenFeature('preview', 'chapter-notices', ['admin'])).toBe(false);
  });
});

// #9258: a committed notice outlives the route that started it. The same
// shared composer serves Chapter notices and Steward desk Broadcasts.
describe.each<'ios' | 'android'>(['ios', 'android'])('leaving a notice send on %s', (os) => {
  function holdReply(lost = true) {
    let release!: () => void;
    backend.reply = new Promise<void>((resolve) => { release = resolve; });
    backend.loseNextReply = lost;
    return async () => { await act(async () => release()); await settle(); };
  }
  async function composer() {
    view = await render(h(StewardDeskSectionsScreen, { featureKey: 'steward-broadcasts' }));
    await settle();
    // #12816: an empty steward composer waits behind New broadcast.
    if (exposedNames(view.container).includes('New broadcast')) { await press(getExposed(view.container, 'New broadcast')); await settle(); }
    return view;
  }
  async function leave() { await view!.unmount(); view = null; }
  async function draft(screen: Rendered) {
    await type(getExposed(screen.container, 'Broadcast title'), 'A notice in flight');
    await type(getExposed(screen.container, 'Broadcast message'), 'Only one copy should reach workers.');
  }
  it('notifies success once when two same-owner composers observe one confirmed reply', async () => {
    setPlatform(os);
    const onFirst = vi.fn(), onSecond = vi.fn();
    const scope = { key: `${backend.userID}|admin|chapter-fixture`, chapterID: 'chapter-fixture', role: 'admin' };
    view = await render(h('div', null,
      h(NoticeComposer, { scope, onSent: onFirst }),
      h(NoticeComposer, { scope, onSent: onSecond })));
    await settle(); await draft(view);
    const release = holdReply(false);
    await press(getExposed(view.container, 'Send notice')); await settle();
    await release();
    expect(onFirst.mock.calls.length + onSecond.mock.calls.length).toBe(1);
    for (const field of view.container.querySelectorAll<HTMLInputElement>('[aria-label="Broadcast title"]')) expect(field.value).toBe('');
    expect(backend.notices).toHaveLength(1);
  });
  it('uses the session owner while the preceding dashboard is still visible', async () => {
    setPlatform(os);
    const first = await open(); await draft(first);
    const release = holdReply();
    await press(getExposed(first.container, 'Send notice')); await settle();
    await leave(); backend.sessionUserID = 'replacement-session';
    const replacement = await open();
    expect((getExposed(replacement.container, 'Broadcast title') as HTMLInputElement).value).toBe('');
    await release();
    expect(text(replacement)).not.toContain('Sending it again will not post it twice.');
    await leave(); backend.sessionUserID = undefined;
    const returned = await open();
    expect(text(returned)).toContain('Sending it again will not post it twice.');
    await press(getExposed(returned.container, 'Send again')); await settle();
    expect(publishes()[1]?.args.p_idempotency_key).toBe(publishes()[0]?.args.p_idempotency_key);
    expect(backend.notices).toHaveLength(1);
  });
  it('does not mint a key when there is no composing session', async () => {
    setPlatform(os);
    backend.sessionUserID = null;
    const screen = await open(); await draft(screen);
    const uuidCount = backend.uuid;
    await press(getExposed(screen.container, 'Send notice')); await settle();
    expect(backend.uuid).toBe(uuidCount);
    expect(publishes()).toHaveLength(0);
  });
  it('gives workers exactly one copy when the person returns and sends the same words', async () => {
    setPlatform(os);
    const first = await open(); await draft(first);
    const release = holdReply();
    await press(getExposed(first.container, 'Send notice')); await settle();
    await leave(); await release();
    const returned = await open();
    // Drive the reported journey even on the broken composer, whose fields
    // are empty: the person writes the same notice and sends it once more.
    if (exposedNames(returned.container).includes('Send again')) {
      await press(getExposed(returned.container, 'Send again'));
    } else {
      await draft(returned); await press(getExposed(returned.container, 'Send notice'));
    }
    await settle();
    expect(backend.notices).toHaveLength(1);
    expect(publishes()).toHaveLength(2);
  });
  it('does not dispatch a key-generation continuation after the account changes', async () => {
    setPlatform(os);
    const first = await open(); await draft(first);
    let release!: () => void;
    backend.keyWait = new Promise<void>((resolve) => { release = resolve; });
    await press(getExposed(first.container, 'Send notice')); await settle();
    const author = backend.userID;
    await leave(); backend.userID = 'replacement';
    const replacement = await open();
    await act(async () => release()); await settle(); backend.keyWait = null;
    expect(publishes()).toHaveLength(0);
    expect((getExposed(replacement.container, 'Broadcast title') as HTMLInputElement).value).toBe('');
    await leave(); backend.userID = author;
    const original = await open();
    expect(getExposed(original.container, 'A notice in flight')).toBeTruthy();
    await press(getExposed(original.container, 'Send again')); await settle();
    expect(publishes()).toHaveLength(1);
    expect(backend.notices).toHaveLength(1);
  });
  it.each<'chapter' | 'shared'>(['chapter', 'shared'])('retains the key and reconciles a lost answer after the %s composer remounts', async (entry) => {
    setPlatform(os);
    const enter = entry === 'chapter' ? open : composer;
    const first = await enter(); await draft(first);
    const release = holdReply();
    await press(getExposed(first.container, 'Send notice')); await settle();
    expect(backend.notices).toHaveLength(1);
    await leave();
    const returned = await enter();
    // Returning before the first reply cannot start a competing operation.
    expect(getExposed(returned.container, 'A notice in flight')).toBeTruthy();
    await press(getExposed(returned.container, 'Send again'));
    expect(publishes()).toHaveLength(1);
    await release();
    expect(text(returned)).toContain('Sending it again will not post it twice.');
    await press(getExposed(returned.container, 'Send again')); await settle();
    expect(publishes().map((call) => call.args.p_idempotency_key)).toEqual([expect.any(String), publishes()[0]?.args.p_idempotency_key]);
    expect(backend.notices).toHaveLength(1);
    // #12816: once sent, the steward composer closes back to New broadcast;
    // the chapter composer clears in place.
    if (entry === 'shared') expect(exposedNames(returned.container)).toContain('New broadcast');
    else expect((getExposed(returned.container, 'Broadcast title') as HTMLInputElement).value).toBe('');
  });
  it.each([true, false])('reconciles an answer received while absent (lost=%s)', async (lost) => {
    setPlatform(os);
    const first = await open(); await draft(first);
    const release = holdReply(lost);
    await press(getExposed(first.container, 'Send notice')); await settle();
    await leave();
    if (lost) await release();
    const returned = await open();
    if (!lost) {
      // The base also returns empty after success; first prove that
      // this mount recovered the still-running draft before its reply.
      expect(getExposed(returned.container, 'A notice in flight')).toBeTruthy();
      expect(exposedNames(returned.container)).not.toContain('Broadcast title');
      expect(publishes()).toHaveLength(1);
      await release();
    }
    if (lost) {
      expect(text(returned)).toContain('Sending it again will not post it twice.');
      await press(getExposed(returned.container, 'Send again')); await settle();
      expect(publishes()[1]?.args.p_idempotency_key).toBe(publishes()[0]?.args.p_idempotency_key);
    } else {
      expect((getExposed(returned.container, 'Broadcast title') as HTMLInputElement).value).toBe('');
      expect(exposedNames(returned.container)).not.toContain('Send again');
    }
    expect(backend.notices).toHaveLength(1);
  });
  it('conceals another account’s pending notice and never replays its key', async () => {
    setPlatform(os);
    const first = await open(); await draft(first);
    const release = holdReply();
    await press(getExposed(first.container, 'Send notice')); await settle();
    const owner = backend.userID;
    await leave(); backend.userID = 'replacement';
    const replacement = await open();
    expect((getExposed(replacement.container, 'Broadcast title') as HTMLInputElement).value).toBe('');
    expect(text(replacement)).not.toContain('Sending it again will not post it twice.');
    await release();
    expect(publishes()).toHaveLength(1);
    await draft(replacement); await press(getExposed(replacement.container, 'Send notice')); await settle();
    expect(publishes()[1]?.args.p_idempotency_key).not.toBe(publishes()[0]?.args.p_idempotency_key);
    await leave(); backend.userID = owner;
    const original = await open();
    expect(text(original)).toContain('Sending it again will not post it twice.');
    await press(getExposed(original.container, 'Send again')); await settle();
    expect(publishes()[2]?.args.p_idempotency_key).toBe(publishes()[0]?.args.p_idempotency_key);
    expect(backend.notices).toHaveLength(2);
  });
  it('keeps the same account’s pending notice when returning in another granted hat', async () => {
    setPlatform(os);
    const first = await open(); await draft(first);
    const release = holdReply();
    await press(getExposed(first.container, 'Send notice')); await settle();
    await leave(); backend.role = 'vp'; await release();
    const returned = await open();
    expect(text(returned)).toContain('Sending it again will not post it twice.');
    await press(getExposed(returned.container, 'Send again')); await settle();
    expect(publishes()[1]?.args.p_idempotency_key).toBe(publishes()[0]?.args.p_idempotency_key);
    expect(backend.notices).toHaveLength(1);
  });
  it('restores the original unit audience, never the first newly loaded option', async () => {
    setPlatform(os);
    backend.unscoped = false;
    backend.scopes = [{ name: 'Unit A', unitId: 'unit-a' }, { name: 'Unit B', unitId: 'unit-b' }];
    const first = await open(); await draft(first);
    await press(getExposed(first.container, 'Unit: Unit B'));
    const release = holdReply();
    await press(getExposed(first.container, 'Send unit notice')); await settle();
    await leave(); await release();
    const returned = await open();
    await press(getExposed(returned.container, 'Send again')); await settle();
    expect(publishes().map((call) => call.args.p_unit)).toEqual(['unit-b', 'unit-b']);
    expect(backend.notices).toHaveLength(1);
  });
});


describe('pending notice ticket ownership', () => {
  const work: { title: string; body: string; locale: 'en'; postingRole: string } = { title: 'A notice', body: 'One copy', locale: 'en', postingRole: 'admin' };
  const login = { userID: 'ticket-fixture', isCurrent: () => true };
  const audience: Parameters<typeof beginNoticeSend>[2] = { value: 'chapter', kind: 'chapter', chapterId: 'chapter-fixture', name: '' };
  it('a stale ticket cannot delete a newer pending send', () => {
    const owner = `${backend.userID}|chapter-fixture`;
    const old = beginNoticeSend(owner, work, audience, null, login)!;
    updateNoticeSend(old, { busy: false });
    expect(forgetNoticeSend(owner, old.ticket, true)).toBe(true);
    const current = beginNoticeSend(owner, work, audience, null, login)!;
    const removed = forgetNoticeSend(owner, old.ticket);
    // Assert retention, not just the helper's return value: the busy new
    // operation must still exclude a competing claim after stale cleanup.
    expect(beginNoticeSend(owner, work, audience, null, login)).toBeNull();
    expect(removed).toBe(false);
    expect(forgetNoticeSend(owner, current.ticket)).toBe(true);
    expect(forgetNoticeSend(owner, current.ticket)).toBe(false);
  });
  it('refuses an empty composing owner', () => {
    expect(beginNoticeSend('', work, audience, null, login)).toBeNull();
  });
  it('9258S N1: a null organization projection does not prove departure from the held organization', () => {
    const owner = `${backend.userID}|chapter-fixture`;
    const held = beginNoticeSend(owner, { ...work, organizationID: 'org-fixture' }, audience, null, login)!;
    expect(retireDepartedNoticeSends(login.userID, [{ chapterID: audience.chapterId, organizationID: null }])).toEqual([]);
    expect(readPendingNoticeSend(owner)).toBe(held);
    expect(retireDepartedNoticeSends(login.userID, [{ chapterID: audience.chapterId, organizationID: 'other-org' }])).toEqual([audience.chapterId]);
    expect(readPendingNoticeSend(owner)).toBeNull();
  });
  it('T11 refuses a new operation while an unknown send exists and preserves the held request on a same-key retry', () => {
    const owner = `${backend.userID}|chapter-fixture`;
    const attempt = { ...work, operationKey: 'original-operation' };
    const held = beginNoticeSend(owner, work, audience, attempt, login)!;
    updateNoticeSend(held, { busy: false });
    expect(beginNoticeSend(owner, work, audience, { ...attempt, operationKey: 'different-operation' }, login)).toBeNull();
    expect(beginNoticeSend(owner, work, audience, null, login)).toBeNull();
    const retry = beginNoticeSend(owner, { ...work, title: 'Must not replace payload' }, { ...audience, name: 'Different view' }, attempt, login)!;
    expect(retry.audience).toBe(audience); expect(retry.title).toBe(work.title);
    expect(forgetNoticeSend(owner, held.ticket)).toBe(false);
    expect(forgetNoticeSend(owner, retry.ticket, true)).toBe(true);
  });
  it('C356 B: an unknown outcome is its own fact, not the possession of a key, and survives a same-key retry', () => {
    const owner = `${backend.userID}|chapter-fixture`;
    const attempt = { ...work, operationKey: 'kept-operation' };
    const held = beginNoticeSend(owner, work, audience, null, login)!;
    expect(held.outcomeUnknown).toBe(false);
    updateNoticeSend(held, { attempt, busy: false });
    expect(readPendingNoticeSend(owner)?.attempt).toBe(attempt);
    expect(readPendingNoticeSend(owner)?.outcomeUnknown).toBe(false);
    const dispatched = beginNoticeSend(owner, work, audience, attempt, login)!;
    expect(dispatched.outcomeUnknown).toBe(false);
    updateNoticeSend(dispatched, { outcomeUnknown: true });
    updateNoticeSend(dispatched, { busy: false });
    const retry = beginNoticeSend(owner, work, audience, attempt, login)!;
    expect(retry.outcomeUnknown).toBe(true);
    expect(forgetNoticeSend(owner, retry.ticket, true)).toBe(true);
  });
  it('requires the original login to read, confirm, retry or consume a ticket', () => {
    const owner = `${backend.userID}|chapter-fixture`;
    let originalLogin = true;
    const oldLogin = { userID: backend.userID, isCurrent: () => originalLogin };
    const old = beginNoticeSend(owner, work, audience, null, oldLogin)!;
    originalLogin = false;
    updateNoticeSend(old, { confirmed: true, busy: false });
    expect(readPendingNoticeSend(owner)).toBeNull();
    expect(noticeSendIsCurrent(old)).toBe(false);
    expect(forgetNoticeSend(owner, old.ticket)).toBe(false);
    expect(beginNoticeSend(owner, work, audience, null, oldLogin)).toBeNull();
    const current = beginNoticeSend(owner, work, audience, null, login)!;
    updateNoticeSend(old, { confirmed: true, busy: false });
    updateNoticeSend(old, { error: 'The broadcast was not sent. Try again.', busy: false });
    expect(forgetNoticeSend(owner, old.ticket)).toBe(false);
    expect(readPendingNoticeSend(owner)).toBe(current);
    expect(current.confirmed).toBe(false); expect(current.busy).toBe(true);
    expect(forgetNoticeSend(owner, current.ticket)).toBe(true);
  });
});

// UX-UG-BLOCKED-BUTTON-GIVES-NO-REASON-STAFF-DESKS-20261122 (#9468,
// M2-15): Send stayed grey until both fields were filled, with no word why and
// no visible field names.
const REASON_LANGUAGES: Array<'en' | 'es'> = ['en', 'es'];
describe.each(REASON_LANGUAGES)('a notice held for a missing field, in %s', (language) => {
  it('labels both fields and says, on a press, that a notice needs a title and a message', async () => {
    backend.language = language;
    const t = nativeUiText(language);
    const screen = await open();
    expect(text(screen)).toContain(t('Title'));
    expect(text(screen)).toContain(t('Message'));
    // #12809 (android-admin-266, android-vp-248): no placeholder repeats its label.
    expect(getExposed(screen.container, t('Broadcast title')).getAttribute('placeholder')).toBe(t('For example, {value}', { value: t('Meeting moved to Thursday') }));
    expect(getExposed(screen.container, t('Broadcast message')).getAttribute('placeholder')).toBeNull();
    const reason = t('A broadcast needs a title and a message.');
    expect(getExposed(screen.container, t('Send notice')).getAttribute('aria-description')).toBe(reason);
    expect(text(screen)).not.toContain(reason);
    await type(getExposed(screen.container, t('Broadcast title')), 'Contract vote');
    await press(getExposed(screen.container, t('Send notice')));
    await settle();
    expect(text(screen)).toContain(reason);
    expect(publishes()).toHaveLength(0);
    await type(getExposed(screen.container, t('Broadcast message')), 'Polls open at noon.');
    expect(text(screen)).not.toContain(reason);
    await press(getExposed(screen.container, t('Send notice')));
    await settle();
    expect(publishes()).toHaveLength(1);
  });
});

// #12797 (#13516): a held notice shows "Checking your notice
// audience…" while the audience is checked. The loading form (spinner and
// skeleton) is only for a check that is really running; a failed check, or a
// held notice from another organization, keeps the plain words, which never
// pretend a wait is still going.
describe('a held notice whose audience cannot be checked', () => {
  const scope = () => ({ key: `${backend.userID}|admin|chapter-fixture`, chapterID: 'chapter-fixture', role: 'admin' });
  const hold = (organizationID?: string) => {
    const owner = `${backend.userID}|chapter-fixture`;
    const work: Parameters<typeof beginNoticeSend>[1] = { title: 'Held notice', body: 'Held body', locale: 'en', postingRole: 'admin', organizationID: organizationID ?? null };
    const audience: Parameters<typeof beginNoticeSend>[2] = { value: 'chapter', kind: 'chapter', chapterId: 'chapter-fixture', name: '' };
    const held = beginNoticeSend(owner, work, audience, null, { userID: backend.userID, isCurrent: () => true })!;
    updateNoticeSend(held, { busy: false });
    return () => forgetNoticeSend(owner, held.ticket, true);
  };

  it('shows the plain failure, not an endless spinner, when the audience read fails', async () => {
    backend.failAccess = true;
    const release = hold();
    view = await render(h(NoticeComposer, { scope: scope(), onSent: vi.fn() }));
    await settle();
    expect(text(view)).toContain('Your notice audience could not be checked.');
    expect(view.container.querySelector('[role="progressbar"]')).toBeNull();
    release();
  });

  it('shows plain words, not an endless spinner, for a held notice from another organization', async () => {
    backend.organizationID = 'org-current';
    const release = hold('org-earlier');
    view = await render(h(NoticeComposer, { scope: scope(), onSent: vi.fn() }));
    await settle();
    expect(text(view)).toContain('Checking your notice audience…');
    expect(view.container.querySelector('[role="progressbar"]')).toBeNull();
    release();
  });

  it('keeps the loading form while the audience check is really running', async () => {
    let finish: () => void = () => undefined;
    backend.accessWait = new Promise<void>((resolve) => { finish = resolve; });
    const release = hold();
    view = await render(h(NoticeComposer, { scope: scope(), onSent: vi.fn() }));
    await settle();
    expect(text(view)).toContain('Checking your notice audience…');
    expect(view.container.querySelector('[role="progressbar"]')).not.toBeNull();
    finish(); await settle();
    release();
  });
});

describe('#14474 cross-chapter grant revocation and read refusals on ChapterNoticesScreen', () => {
  const twoChapterMemberships = (chapterBRoles: string[] | null = ['admin']) => [
    {
      chapterID: 'chapter-fixture',
      organizationID: 'org-fixture',
      name: 'Tamarack Valley Campaign',
      selected: true,
      pinned: false,
      lastSelectedAt: '2026-11-19T18:00:00Z',
      joinedAt: '2026-01-01T00:00:00Z',
      chapterRoles: ['admin'],
      organizationRoles: [] as string[],
    },
    ...(chapterBRoles === null ? [] : [{
      chapterID: 'chapter-other',
      organizationID: 'org-fixture',
      name: 'Cedar Ridge Campaign',
      selected: false,
      pinned: false,
      lastSelectedAt: '2026-11-18T18:00:00Z',
      joinedAt: '2026-02-01T00:00:00Z',
      chapterRoles: chapterBRoles,
      organizationRoles: [] as string[],
    }]),
  ];

  const makeNotice = (id: string, title: string, body: string, chapterId: string | null, archived = false, authoredByCaller?: boolean): Notice => ({
    id,
    title,
    body,
    locale: 'en',
    publishedAt: '2026-11-19T18:00:00Z',
    retractedAt: archived ? '2026-11-19T18:30:00Z' : null,
    readCount: null,
    audienceCount: null,
    unitId: null,
    chapterId,
    ...(authoredByCaller === undefined ? {} : { authoredByCaller }),
  });

  // Seen on a phone, Dec 24, 2026: a Regional rep sent a notice, the server's row
  // named no author, and the page said "There are no active notices." for ten
  // seconds and more while it checked the memberships. The rep would send again.
  it('says the list is loading, not empty, while a sent notice waits for the membership check', async () => {
    backend.organizationID = 'org-fixture';
    backend.memberships = twoChapterMemberships(null);
    backend.notices = [makeNotice('notice-held', 'Regional meeting', 'Body', 'chapter-other', false)];
    let settleCheck = () => {};
    backend.refreshChapterMemberships.mockImplementationOnce(() => new Promise<void>((resolve) => { settleCheck = resolve; }));
    const screen = await open();
    expect(text(screen)).not.toContain('There are no active notices.');
    expect(text(screen)).toContain('Loading posted notices');
    await act(async () => { settleCheck(); await Promise.resolve(); });
    await settle();
    expect(text(screen)).toContain('Regional meeting');
    expect(text(screen)).not.toContain('Loading posted notices');
  });

  it.each<['grant-loss' | 'departure', string[] | null]>([
    ['grant-loss', []],
    ['departure', null],
  ])('remounts NoticeDesk and clears non-selected campaign notices, archived bodies, open confirmation and late reply on %s', async (_kind, nextBRoles) => {
    backend.organizationID = 'org-fixture';
    backend.memberships = twoChapterMemberships(['admin']);
    backend.hasMore = true;
    backend.notices = [
      makeNotice('notice-a', 'Campaign A Active', 'Body A', 'chapter-fixture', false),
      makeNotice('notice-b', 'Campaign B Active', 'Body B Active', 'chapter-other', false),
      makeNotice('notice-b-arch', 'Campaign B Archived', 'Secret archived body from campaign B', 'chapter-other', true),
    ];

    const screen = await open();
    expect(text(screen)).toContain('Campaign B Active');
    // Open the inline Archive confirmation for B's notice.
    await press(getExposed(screen.container, 'Archive Campaign B Active'));
    expect(text(screen)).toContain('Archive Campaign B Active?');

    // Start a Show older notices read holding a stale B page (late answer).
    let releaseLateB!: () => void;
    backend.holdNextList = new Promise<void>((resolve) => { releaseLateB = resolve; });
    await press(getExposed(screen.container, 'Show older notices'));

    // In-session refresh confirms chapter B lost its grant (or departed), while A stays selected.
    backend.memberships = twoChapterMemberships(nextBRoles);
    backend.hasMore = false;
    backend.notices = [makeNotice('notice-a', 'Campaign A Active', 'Body A', 'chapter-fixture', false)];
    let releaseFreshA!: () => void;
    backend.holdNextList = new Promise<void>((resolve) => { releaseFreshA = resolve; });
    await screen.rerender(h(ChapterNoticesScreen, { title: 'Campaign notices' }));

    // NoticeDesk remounted synchronously: B's notice and open Archive confirmation are gone.
    expect(text(screen)).not.toContain('Campaign B Active');
    expect(text(screen)).not.toContain('Archive Campaign B Active?');

    // Late pre-revocation B response settles: must NOT repaint B.
    await act(async () => { releaseLateB(); });
    await settle();
    expect(text(screen)).not.toContain('Campaign B Active');

    // Fresh A-only response settles: only A is shown.
    await act(async () => { releaseFreshA(); });
    await settle();
    expect(text(screen)).toContain('Campaign A Active');
    expect(text(screen)).not.toContain('Campaign B Active');
  });

  it('clears archived non-selected campaign body when campaign B loses its grant', async () => {
    backend.organizationID = 'org-fixture';
    backend.memberships = twoChapterMemberships(['vp']);
    backend.notices = [
      makeNotice('notice-a-arch', 'Campaign A Archived', 'Body A Archived', 'chapter-fixture', true),
      makeNotice('notice-b-arch', 'Campaign B Archived', 'Secret archived body from campaign B', 'chapter-other', true),
    ];
    const screen = await open();
    await press(getExposed(screen.container, 'Archived'));
    await settle();
    expect(text(screen)).toContain('Campaign B Archived');
    expect(text(screen)).toContain('Secret archived body from campaign B');
    expect(exposedNames(screen.container)).toContain('Restore Campaign B Archived');

    backend.memberships = twoChapterMemberships([]);
    backend.notices = [makeNotice('notice-a-arch', 'Campaign A Archived', 'Body A Archived', 'chapter-fixture', true)];
    await screen.rerender(h(ChapterNoticesScreen, { title: 'Campaign notices' }));
    await settle();

    expect(text(screen)).not.toContain('Campaign B Archived');
    expect(text(screen)).not.toContain('Secret archived body from campaign B');
    expect(exposedNames(screen.container)).not.toContain('Restore Campaign B Archived');
  });

  it('preserves an in-progress notice draft without remounting on campaign reorder, pin or label changes alone', async () => {
    backend.organizationID = 'org-fixture';
    backend.memberships = twoChapterMemberships(['admin']);
    backend.notices = [makeNotice('notice-a', 'Campaign A Active', 'Body A', 'chapter-fixture', false)];
    const screen = await open();
    await type(getExposed(screen.container, 'Broadcast title'), 'Unsent notice title');
    await type(getExposed(screen.container, 'Broadcast message'), 'Unsent notice message');
    const listCallsBefore = backend.calls.filter((call) => call.name === 'list_manageable_member_broadcasts').length;

    backend.memberships = [
      {
        chapterID: 'chapter-other',
        organizationID: 'org-fixture',
        name: 'Cedar Renamed',
        selected: false,
        pinned: true,
        lastSelectedAt: '2026-11-19T19:00:00Z',
        joinedAt: '2026-03-01T00:00:00Z',
        chapterRoles: ['admin'],
        organizationRoles: [],
      },
      {
        chapterID: 'chapter-fixture',
        organizationID: 'org-fixture',
        name: 'Tamarack Renamed',
        selected: true,
        pinned: true,
        lastSelectedAt: '2026-11-19T19:05:00Z',
        joinedAt: '2026-01-02T00:00:00Z',
        chapterRoles: ['admin'],
        organizationRoles: [],
      },
    ];
    await screen.rerender(h(ChapterNoticesScreen, { title: 'Campaign notices' }));
    await settle();

    expect(backend.calls.filter((call) => call.name === 'list_manageable_member_broadcasts')).toHaveLength(listCallsBefore);
    expect((getExposed(screen.container, 'Broadcast title') as HTMLInputElement).value).toBe('Unsent notice title');
    expect((getExposed(screen.container, 'Broadcast message') as HTMLTextAreaElement).value).toBe('Unsent notice message');
  });

  it.each<['en' | 'es', number, string, string]>([
    ['en', 401, 'PGRST301', 'Sign in again to view posted notices.'],
    ['es', 403, 'forbidden', 'Tu cuenta no tiene acceso a los avisos publicados.'],
    ['en', 403, '42501', 'Your account doesn’t have access to posted notices.'],
  ])('clears held notices and open confirmation on a %s %s (%s) older-page refusal', async (language, status, code, expected) => {
    backend.language = language;
    backend.organizationID = 'org-fixture';
    backend.memberships = twoChapterMemberships(null);
    backend.hasMore = true;
    backend.notices = [makeNotice('notice-a', 'Campaign A Active', 'Body A', 'chapter-fixture', false)];
    const t = nativeUiText(language);
    const screen = await open();
    expect(text(screen)).toContain('Campaign A Active');
    await press(getExposed(screen.container, t('Archive {title}', { title: 'Campaign A Active' })));

    backend.listFailure = { status, error: { code, message: 'refused' } };
    await press(getExposed(screen.container, t('Show older notices')));
    await settle();

    expect(text(screen)).not.toContain('Campaign A Active');
    expect(text(screen)).toContain(expected);
  });

  it('withholds an explicitly non-authored campaign notice absent from published memberships and clears held notices on membership sync refusal', async () => {
    backend.organizationID = 'org-fixture';
    backend.memberships = twoChapterMemberships([]);
    backend.notices = [
      makeNotice('notice-a', 'Campaign A Active', 'Body A', 'chapter-fixture', false),
      makeNotice('notice-b', 'Campaign B Active', 'Body B Active', 'chapter-other', false, false),
    ];
    let syncRefusal: ((error: unknown) => void) | undefined;
    backend.refreshChapterMemberships.mockImplementation(async (options) => {
      syncRefusal = options?.onRefusal;
    });

    const screen = await open();
    expect(text(screen)).toContain('Campaign A Active');
    expect(text(screen)).not.toContain('Campaign B Active');
    expect(backend.refreshChapterMemberships).toHaveBeenCalledTimes(1);

    expect(syncRefusal).toBeTypeOf('function');
    await act(async () => {
      syncRefusal?.({ code: '42501', status: 403, message: 'member session required' });
    });
    await settle();

    expect(text(screen)).not.toContain('Campaign A Active');
    expect(text(screen)).toContain('Your account doesn’t have access to posted notices.');
  });

  it('keeps caller-authored campaign B notices eligible and manageable after campaign B leadership is removed', async () => {
    backend.organizationID = 'org-fixture';
    // Selected chapter A is admin; chapter B has NO leadership grant.
    backend.memberships = twoChapterMemberships([]);
    backend.notices = [
      makeNotice('notice-a', 'Campaign A Active', 'Body A', 'chapter-fixture', false),
      // Deployed RPC omits authoredByCaller; server returns this row because created_by = caller.
      makeNotice('notice-b-own-active', 'My Own Campaign B Active', 'Body B Own Active', 'chapter-other', false),
      makeNotice('notice-b-own-arch', 'My Own Campaign B Archived', 'Body B Own Archived', 'chapter-other', true),
    ];

    const screen = await open();
    expect(text(screen)).toContain('My Own Campaign B Active');
    expect(exposedNames(screen.container)).toContain('Archive My Own Campaign B Active');
    // Caller can still archive their own chapter B notice.
    await press(getExposed(screen.container, 'Archive My Own Campaign B Active'));
    await press(getExposed(screen.container, 'Archive notice'));
    await settle();
    expect(text(screen)).toContain('Notice archived.');

    // Archived tab keeps caller-authored chapter B notices with Restore.
    await press(getExposed(screen.container, 'Archived'));
    await settle();
    expect(text(screen)).toContain('My Own Campaign B Archived');
    expect(text(screen)).toContain('Body B Own Archived');
    expect(exposedNames(screen.container)).toContain('Restore My Own Campaign B Archived');
    await press(getExposed(screen.container, 'Restore My Own Campaign B Archived'));
    await settle();
    expect(text(screen)).toContain('Notice restored without sending it again.');
  });

  it('revalidates and drops another officer’s campaign B notice after a confirmed negative membership refresh when authorship flag is omitted (R-14467c)', async () => {
    backend.organizationID = 'org-fixture';
    backend.memberships = twoChapterMemberships([]);
    // First read happened during a brief grant of chapter B before it was revoked again.
    backend.notices = [
      makeNotice('notice-a', 'Campaign A Active', 'Body A', 'chapter-fixture', false),
      makeNotice('notice-b-other', 'Other Officer Campaign B', 'Body B Other', 'chapter-other', false),
    ];
    let resolveSync!: () => void;
    backend.refreshChapterMemberships.mockImplementation(() => new Promise<void>((resolve) => { resolveSync = resolve; }));

    const screen = await open();
    expect(backend.refreshChapterMemberships).toHaveBeenCalledTimes(1);
    // #14474: withheld immediately while membership sync is still pending.
    expect(text(screen)).toContain('Campaign A Active');
    expect(text(screen)).not.toContain('Other Officer Campaign B');

    // Server now omits chapter B because B's grant ended; membership sync completes confirming B still has no grant.
    backend.notices = [makeNotice('notice-a', 'Campaign A Active', 'Body A', 'chapter-fixture', false)];
    await act(async () => { resolveSync(); });
    await settle();

    expect(text(screen)).toContain('Campaign A Active');
    expect(text(screen)).not.toContain('Other Officer Campaign B');
  });

  it('withholds out-of-scope unknown-authorship archived notices while sync is pending or fails offline/deadline while keeping explicitly authorized rows, bounded retry, and composer draft intact', async () => {
    const failures: readonly { label: string; error: Error }[] = [
      { label: 'offline network error', error: new Error('network offline') },
      { label: 'read deadline', error: new ReadDeadlineError() },
    ];
    for (const failure of failures) {
      backend.organizationID = 'org-fixture';
      backend.memberships = twoChapterMemberships([]);
      backend.notices = [
        makeNotice('notice-a-arch', 'Campaign A Archived', 'Body A Archived', 'chapter-fixture', true),
        makeNotice('notice-org-arch', 'Org Archived', 'Body Org Archived', null, true),
        makeNotice('notice-b-confirmed-own', 'Confirmed Own Campaign B Archived', 'Body Confirmed Own', 'chapter-other', true, true),
        // Deployed RPC omits authoredByCaller: another officer's chapter B archived notice captured during a brief B grant.
        makeNotice('notice-b-unknown-other', 'Other Officer Campaign B Archived', 'Sensitive Archived Body B', 'chapter-other', true),
      ];
      let rejectSync!: (error: unknown) => void;
      backend.refreshChapterMemberships.mockReset();
      backend.refreshChapterMemberships.mockImplementation(() => new Promise<void>((_, reject) => { rejectSync = reject; }));

      const screen = await open();
      await type(getExposed(screen.container, 'Broadcast title'), `Draft during ${failure.label}`);
      await press(getExposed(screen.container, 'Archived'));
      await settle();

      // While membership sync is pending: explicitly authorized rows render, unknown out-of-scope row is withheld.
      expect(backend.refreshChapterMemberships).toHaveBeenCalledTimes(1);
      expect(text(screen)).toContain('Campaign A Archived');
      expect(text(screen)).toContain('Org Archived');
      expect(text(screen)).toContain('Confirmed Own Campaign B Archived');
      expect(exposedNames(screen.container)).toContain('Restore Confirmed Own Campaign B Archived');
      expect(text(screen)).not.toContain('Other Officer Campaign B Archived');
      expect(text(screen)).not.toContain('Sensitive Archived Body B');
      expect(exposedNames(screen.container)).not.toContain('Restore Other Officer Campaign B Archived');

      // Membership sync fails with ordinary offline/deadline error: unknown out-of-scope row stays withheld, no retry loop, composer draft stays intact.
      await act(async () => { rejectSync(failure.error); });
      await settle();
      expect(backend.refreshChapterMemberships).toHaveBeenCalledTimes(1);
      expect(text(screen)).toContain('Campaign A Archived');
      expect(text(screen)).toContain('Confirmed Own Campaign B Archived');
      expect(text(screen)).not.toContain('Other Officer Campaign B Archived');
      expect(text(screen)).not.toContain('Sensitive Archived Body B');
      expect(exposedNames(screen.container)).not.toContain('Restore Other Officer Campaign B Archived');
      expect((getExposed(screen.container, 'Broadcast title') as HTMLInputElement).value).toBe(`Draft during ${failure.label}`);

      // Explicit tab switch back to Archived after connectivity recovers performs one bounded retry and admits a caller-authored notice once sync confirms no B leadership.
      backend.notices = [
        makeNotice('notice-a-arch', 'Campaign A Archived', 'Body A Archived', 'chapter-fixture', true),
        makeNotice('notice-b-own-recovered', 'My Recovered Campaign B Archived', 'Body Own Recovered', 'chapter-other', true),
      ];
      backend.refreshChapterMemberships.mockImplementation(async () => undefined);
      await press(getExposed(screen.container, 'Active'));
      await settle();
      await press(getExposed(screen.container, 'Archived'));
      await settle();

      expect(backend.refreshChapterMemberships).toHaveBeenCalledTimes(2);
      expect(text(screen)).toContain('My Recovered Campaign B Archived');
      expect(text(screen)).toContain('Body Own Recovered');
      expect(exposedNames(screen.container)).toContain('Restore My Recovered Campaign B Archived');
      expect(text(screen)).not.toContain('Other Officer Campaign B Archived');
      expect((getExposed(screen.container, 'Broadcast title') as HTMLInputElement).value).toBe(`Draft during ${failure.label}`);

      await screen.unmount();
      view = null;
      syncResumeDraftContext({ mode: 'signedOut', session: null, organizationID: null });
    }
  });

  it('withholds out-of-scope unknown-authorship rows returned by Show older notices while sync is pending and admits only after sync confirms', async () => {
    backend.organizationID = 'org-fixture';
    backend.memberships = twoChapterMemberships([]);
    backend.hasMore = true;
    backend.notices = [makeNotice('notice-a-1', 'Campaign A Page 1', 'Body A 1', 'chapter-fixture', false)];
    const screen = await open();
    expect(text(screen)).toContain('Campaign A Page 1');

    // Page 2 includes an unknown-authorship chapter B notice and another chapter A notice.
    backend.hasMore = false;
    backend.notices = [
      makeNotice('notice-a-2', 'Campaign A Page 2', 'Body A 2', 'chapter-fixture', false),
      makeNotice('notice-b-older-own', 'Older Own Campaign B', 'Body Older B', 'chapter-other', false),
    ];
    let resolveSync!: () => void;
    backend.refreshChapterMemberships.mockReset();
    backend.refreshChapterMemberships.mockImplementation(() => new Promise<void>((resolve) => { resolveSync = resolve; }));

    await press(getExposed(screen.container, 'Show older notices'));
    await settle();
    expect(backend.refreshChapterMemberships).toHaveBeenCalledTimes(1);
    expect(text(screen)).toContain('Campaign A Page 2');
    expect(text(screen)).not.toContain('Older Own Campaign B');

    await act(async () => { resolveSync(); });
    await settle();
    expect(text(screen)).toContain('Older Own Campaign B');
    expect(text(screen).split('Campaign A Page 2').length - 1).toBe(1);
  });

  it('does not let an older-page membership sync publishing a fresh unchanged snapshot cancel its own revalidation or wipe page one', async () => {
    backend.organizationID = 'org-fixture';
    backend.memberships = twoChapterMemberships([]);
    const page1 = [
      makeNotice('notice-b-1', 'Own Archived B 1', 'Body B 1', 'chapter-other', true),
      makeNotice('notice-b-2', 'Own Archived B 2', 'Body B 2', 'chapter-other', true),
    ];
    const page2 = [
      makeNotice('notice-b-3', 'Own Archived B 3', 'Body B 3', 'chapter-other', true),
    ];
    backend.hasMore = true;
    backend.notices = page1;
    backend.refreshChapterMemberships.mockReset();
    backend.refreshChapterMemberships.mockImplementation(async () => undefined);

    const screen = await open();
    await press(getExposed(screen.container, 'Archived'));
    await settle();
    expect(text(screen)).toContain('Own Archived B 1');
    expect(text(screen)).toContain('Own Archived B 2');

    // Page 2 returns remaining caller-authored B notice without authoredByCaller.
    backend.hasMore = false;
    backend.notices = page2;
    let resolveSync!: () => void;
    backend.refreshChapterMemberships.mockImplementation(() => new Promise<void>((resolve) => { resolveSync = resolve; }));

    await press(getExposed(screen.container, 'Show older notices'));
    await settle();
    expect(text(screen)).not.toContain('Own Archived B 3');

    // Simulate AppProvider publishing a brand-new chapterMemberships array with the
    // exact same leadership fingerprint right as the older-page sync completes.
    backend.memberships = twoChapterMemberships([]);
    await screen.rerender(h(ChapterNoticesScreen, { title: 'Campaign notices' }));
    await act(async () => { resolveSync(); });
    await settle();

    // Both page 1 and page 2 caller-authored rows remain visible with Restore controls.
    expect(text(screen)).toContain('Own Archived B 1');
    expect(text(screen)).toContain('Own Archived B 2');
    expect(text(screen)).toContain('Own Archived B 3');
    expect(exposedNames(screen.container)).toContain('Restore Own Archived B 3');
    expect(exposedNames(screen.container)).not.toContain('Show older notices');

    // A later external unchanged membership snapshot (not from our own sync) still drops unconfirmed rows and reloads cleanly.
    backend.notices = [];
    backend.refreshChapterMemberships.mockImplementation(async () => undefined);
    backend.memberships = twoChapterMemberships([]);
    await screen.rerender(h(ChapterNoticesScreen, { title: 'Campaign notices' }));
    await settle();
    expect(text(screen)).not.toContain('Own Archived B 1');
    expect(text(screen)).not.toContain('Own Archived B 3');
  });

  it('retains cursor and exposes retry when post-sync older-page revalidation fails ordinarily', async () => {
    const failures: readonly { label: string; error: Error }[] = [
      { label: 'offline network error', error: new Error('network offline') },
      { label: 'read deadline', error: new ReadDeadlineError() },
    ];
    for (const failure of failures) {
      backend.organizationID = 'org-fixture';
      backend.memberships = twoChapterMemberships([]);
      backend.hasMore = true;
      backend.notices = [makeNotice('notice-a-1', 'Campaign A Page 1', 'Body A 1', 'chapter-fixture', false)];
      backend.refreshChapterMemberships.mockReset();
      backend.refreshChapterMemberships.mockImplementation(async () => undefined);

      const screen = await open();
      await type(getExposed(screen.container, 'Broadcast title'), `Draft ${failure.label}`);
      expect(text(screen)).toContain('Campaign A Page 1');

      // Show older notices returns page 2 (chapter A + unknown-authorship chapter B) with hasMore=false.
      backend.hasMore = false;
      backend.notices = [
        makeNotice('notice-a-2', 'Campaign A Page 2', 'Body A 2', 'chapter-fixture', false),
        makeNotice('notice-b-2', 'Own Older Campaign B', 'Body Older B', 'chapter-other', false),
      ];
      // Once membership sync fulfills, the post-sync revalidation read fails ordinarily (network/deadline).
      let failRevalidation = true;
      backend.refreshChapterMemberships.mockImplementation(async () => {
        if (failRevalidation) {
          failRevalidation = false;
          backend.listFailure = { status: 0, error: { code: '', message: failure.error.message } };
        }
      });

      await press(getExposed(screen.container, 'Show older notices'));
      await settle();

      // Unknown-authorship chapter B notice remains withheld, AND retry UI is visible.
      expect(text(screen)).toContain('Campaign A Page 2');
      expect(text(screen)).not.toContain('Own Older Campaign B');
      expect(text(screen)).toContain('Older notices could not be loaded.');
      expect(exposedNames(screen.container)).toContain('Show older notices');
      expect((getExposed(screen.container, 'Broadcast title') as HTMLInputElement).value).toBe(`Draft ${failure.label}`);

      // Retrying Show older notices re-reads from the retained cursor (notice-a-1) and recovers chapter B without duplicating chapter A.
      backend.listFailure = null;
      const callsBeforeRetry = backend.calls.filter((call) => call.name === 'list_manageable_member_broadcasts').length;
      await press(getExposed(screen.container, 'Show older notices'));
      await settle();

      const retryCalls = backend.calls.filter((call) => call.name === 'list_manageable_member_broadcasts').slice(callsBeforeRetry);
      expect(retryCalls[0]?.args.p_before_id).toBe('notice-a-1');
      expect(text(screen)).toContain('Own Older Campaign B');
      expect(text(screen).split('Campaign A Page 2').length - 1).toBe(1);
      expect(text(screen)).not.toContain('Older notices could not be loaded.');
      expect(exposedNames(screen.container)).not.toContain('Show older notices');

      await screen.unmount();
      view = null;
      backend.listFailure = null;
      syncResumeDraftContext({ mode: 'signedOut', session: null, organizationID: null });
    }

    // Also when membership sync itself fails ordinarily during Show older notices: cursor stays retained and retry works.
    backend.organizationID = 'org-fixture';
    backend.memberships = twoChapterMemberships([]);
    backend.hasMore = true;
    backend.notices = [makeNotice('notice-a-1', 'Campaign A Page 1', 'Body A 1', 'chapter-fixture', false)];
    const screen = await open();
    backend.hasMore = false;
    backend.notices = [makeNotice('notice-b-sync-fail', 'Own Older After Sync Fail', 'Body', 'chapter-other', false)];
    backend.refreshChapterMemberships.mockReset();
    backend.refreshChapterMemberships.mockRejectedValueOnce(new Error('network offline'));
    backend.refreshChapterMemberships.mockResolvedValueOnce(undefined);

    await press(getExposed(screen.container, 'Show older notices'));
    await settle();
    expect(text(screen)).not.toContain('Own Older After Sync Fail');
    expect(text(screen)).toContain('Older notices could not be loaded.');
    expect(exposedNames(screen.container)).toContain('Show older notices');

    await press(getExposed(screen.container, 'Show older notices'));
    await settle();
    expect(text(screen)).toContain('Own Older After Sync Fail');
    expect(text(screen)).not.toContain('Older notices could not be loaded.');
    expect(exposedNames(screen.container)).not.toContain('Show older notices');
  });

  it('retires unsent composer draft and conceals composer on authoritative 42501 refusal while preserving an independent held send', async () => {
    backend.organizationID = 'org-fixture';
    backend.memberships = twoChapterMemberships(null);
    backend.hasMore = true;
    backend.notices = [makeNotice('notice-a', 'Campaign A Active', 'Body A', 'chapter-fixture', false)];
    syncResumeDraftContext({ ...useApp(), organizationID: 'org-fixture' });

    const screen = await open();
    await type(getExposed(screen.container, 'Broadcast title'), 'Confidential unsent draft');
    await type(getExposed(screen.container, 'Broadcast message'), 'Unsent body text');
    expect((getExposed(screen.container, 'Broadcast title') as HTMLInputElement).value).toBe('Confidential unsent draft');

    // Show older notices returns HTTP 403 / 42501 -> list clears, composer conceals, and unsent draft is retired.
    backend.listFailure = { status: 403, error: { code: '42501', message: 'verified organization session required' } };
    await press(getExposed(screen.container, 'Show older notices'));
    await settle();

    expect(text(screen)).not.toContain('Campaign A Active');
    expect(text(screen)).not.toContain('Confidential unsent draft');
    expect(exposedNames(screen.container)).not.toContain('Broadcast title');
    expect(exposedNames(screen.container)).not.toContain('Send notice');
    expect(text(screen)).toContain('Your account doesn’t have access to posted notices.');

    // Even after a later Try again succeeds, the authoritatively retired draft stays gone.
    backend.listFailure = null;
    await press(getExposed(screen.container, 'Try again'));
    await settle();
    expect((getExposed(screen.container, 'Broadcast title') as HTMLInputElement).value).toBe('');
    expect((getExposed(screen.container, 'Broadcast message') as HTMLTextAreaElement).value).toBe('');

    // By contrast, an independent attempted/held send keeps its recovery lifecycle across a list refusal.
    const owner = `${backend.userID}|chapter-fixture`;
    const held = beginNoticeSend(
      owner,
      { title: 'Attempted send title', body: 'Attempted send body', locale: 'en', postingRole: 'admin', organizationID: 'org-fixture' },
      { value: 'chapter', kind: 'chapter', chapterId: 'chapter-fixture', name: '' },
      { title: 'Attempted send title', body: 'Attempted send body', locale: 'en', operationKey: 'keep-op-1' },
      { userID: backend.userID, isCurrent: () => true },
    )!;
    updateNoticeSend(held, { busy: false, outcomeUnknown: true });
    await screen.rerender(h(ChapterNoticesScreen, { title: 'Campaign notices' }));
    await settle();

    backend.listFailure = { status: 403, error: { code: '42501', message: 'verified organization session required' } };
    await press(getExposed(screen.container, 'Show older notices'));
    await settle();
    expect(text(screen)).not.toContain('Campaign A Active');
    expect(readPendingNoticeSend(owner)).not.toBeNull();
    expect(text(screen)).toContain('We could not confirm this notice was sent.');
    forgetNoticeSend(owner, held.ticket, true);
  });

  it('clears held notices and composer when a post-deadline 42501 archive refusal arrives after timeout', async () => {
    vi.useFakeTimers();
    backend.organizationID = 'org-fixture';
    backend.memberships = twoChapterMemberships(['admin']);
    backend.notices = [
      makeNotice('notice-a', 'Campaign A Active', 'Body A', 'chapter-fixture', false),
      makeNotice('notice-b', 'Campaign B Active', 'Body B Active', 'chapter-other', false),
    ];
    view = await render(h(ChapterNoticesScreen, { title: 'Campaign notices' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    await type(getExposed(view.container, 'Broadcast title'), 'Draft during archive');
    expect(text(view)).toContain('Campaign B Active');

    // Start archiving B, hold the archive reply past the 20s deadline, and keep the follow-up list refresh pending.
    let releaseArchive!: () => void;
    backend.holdNextArchive = new Promise<void>((resolve) => { releaseArchive = resolve; });
    backend.archiveFailure = { status: 403, error: { code: '42501', message: 'verified session required' } };
    let releasePendingRefresh!: () => void;
    backend.holdNextList = new Promise<void>((resolve) => { releasePendingRefresh = resolve; });

    await press(getExposed(view.container, 'Archive Campaign B Active'));
    await press(getExposed(view.container, 'Archive notice'));
    await act(async () => { await vi.advanceTimersByTimeAsync(READ_DEADLINE_MS + 50); });
    // After timeout alone, fallback message shows and follow-up refresh is pending.
    expect(text(view)).toContain('We could not confirm the change.');

    // Underlying archive RPC then answers HTTP 403 / 42501 after the deadline -> clears notices, composer and cancels pending refresh.
    await act(async () => { releaseArchive(); await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
    expect(text(view)).not.toContain('Campaign B Active');
    expect(text(view)).not.toContain('Campaign A Active');
    expect(exposedNames(view.container)).not.toContain('Broadcast title');
    expect(text(view)).toContain('Your account doesn’t have access to posted notices.');

    // Pending pre-refusal refresh settles later: must NOT repaint the cleared notices.
    await act(async () => { releasePendingRefresh(); await Promise.resolve(); await Promise.resolve(); });
    expect(text(view)).not.toContain('Campaign B Active');
    expect(text(view)).not.toContain('Campaign A Active');
    vi.useRealTimers();
  });

  it('clears non-member campaign notices when organization grant drops and when session becomes restricted', async () => {
    backend.organizationID = 'org-fixture';
    backend.organizationRoles = ['admin'];
    backend.memberships = [
      {
        chapterID: 'chapter-fixture',
        organizationID: 'org-fixture',
        name: 'Tamarack Valley Campaign',
        selected: true,
        chapterRoles: ['admin'],
        organizationRoles: ['admin'],
      },
    ];
    backend.notices = [
      makeNotice('notice-a', 'Campaign A Active', 'Body A', 'chapter-fixture', false),
      makeNotice('notice-b', 'Campaign B Active', 'Body B Active', 'chapter-other', false),
    ];
    const screen = await open();
    expect(text(screen)).toContain('Campaign B Active');

    // In-session refresh drops organizationRoles on memberships while selected chapter A remains admin.
    backend.memberships = [
      {
        chapterID: 'chapter-fixture',
        organizationID: 'org-fixture',
        name: 'Tamarack Valley Campaign',
        selected: true,
        chapterRoles: ['admin'],
        organizationRoles: [],
      },
    ];
    backend.notices = [makeNotice('notice-a', 'Campaign A Active', 'Body A', 'chapter-fixture', false)];
    await screen.rerender(h(ChapterNoticesScreen, { title: 'Campaign notices' }));
    await settle();
    expect(text(screen)).not.toContain('Campaign B Active');
    expect(text(screen)).toContain('Campaign A Active');

    // Session restriction immediately remounts and clears held notices.
    backend.sessionRestricted = true;
    await screen.rerender(h(ChapterNoticesScreen, { title: 'Campaign notices' }));
    expect(text(screen)).not.toContain('Campaign A Active');
  });

  it('clears held notices when an underlying older-page read refuses with 42501 after the read deadline', async () => {
    vi.useFakeTimers();
    backend.organizationID = 'org-fixture';
    backend.memberships = twoChapterMemberships(null);
    backend.hasMore = true;
    backend.notices = [makeNotice('notice-a', 'Campaign A Active', 'Body A', 'chapter-fixture', false)];
    view = await render(h(ChapterNoticesScreen, { title: 'Campaign notices' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    expect(text(view)).toContain('Campaign A Active');

    let releaseRefusal!: () => void;
    backend.holdNextList = new Promise<void>((resolve) => { releaseRefusal = resolve; });
    backend.listFailure = { status: 403, error: { code: '42501', message: 'member session required' } };
    await press(getExposed(view.container, 'Show older notices'));
    await act(async () => { await vi.advanceTimersByTimeAsync(READ_DEADLINE_MS + 50); });
    // Deadline alone keeps loaded notice retryable.
    expect(text(view)).toContain('Campaign A Active');

    // Post-deadline 42501 clears held notices immediately.
    await act(async () => { releaseRefusal(); await Promise.resolve(); await Promise.resolve(); });
    expect(text(view)).not.toContain('Campaign A Active');
    expect(text(view)).toContain('Your account doesn’t have access to posted notices.');
    vi.useRealTimers();
  });

  it('surfaces localized retry when first-page membership refresh fails ordinarily in English and Spanish without duplicate fetches or losing drafts (LEDGER-1862)', async () => {
    const cases: readonly { language: 'en' | 'es'; error: Error }[] = [
      { language: 'en', error: new Error('network offline') },
      { language: 'en', error: new ReadDeadlineError() },
      { language: 'es', error: new Error('network offline') },
      { language: 'es', error: new ReadDeadlineError() },
    ];
    for (const entry of cases) {
      backend.language = entry.language;
      backend.organizationID = 'org-fixture';
      backend.memberships = twoChapterMemberships([]);
      backend.hasMore = false;
      backend.notices = [
        makeNotice('notice-b-own-arch', 'Own Archived B', 'Body Own Archived B', 'chapter-other', true),
      ];
      backend.calls = [];
      const archivedReads = () => backend.calls.filter(
        (call) => call.name === 'list_manageable_member_broadcasts' && call.args.p_archived === true,
      ).length;
      const t = nativeUiText(entry.language);
      let rejectSync!: (error: unknown) => void;
      backend.refreshChapterMemberships.mockReset();
      backend.refreshChapterMemberships.mockImplementation(() => new Promise<void>((_, reject) => { rejectSync = reject; }));

      const screen = await open();
      await type(getExposed(screen.container, t('Broadcast title')), `Draft ${entry.language}`);
      await press(getExposed(screen.container, t('Archived notices choice')));
      await settle();

      expect(backend.refreshChapterMemberships).toHaveBeenCalledTimes(1);
      expect(archivedReads()).toBe(1);
      expect(text(screen)).not.toContain('Own Archived B');

      await act(async () => { rejectSync(entry.error); });
      await settle();

      // Unknown-authorship row remains withheld, empty state is NOT disguised, and localized retry is exposed.
      expect(backend.refreshChapterMemberships).toHaveBeenCalledTimes(1);
      expect(archivedReads()).toBe(1);
      expect(text(screen)).not.toContain('Own Archived B');
      expect(text(screen)).not.toContain('Body Own Archived B');
      expect(text(screen)).not.toContain(t('There are no archived notices.'));
      expect(text(screen)).toContain(t('Posted notices could not be loaded.'));
      expect(exposedNames(screen.container)).toContain(t('Try again'));
      expect((getExposed(screen.container, t('Broadcast title')) as HTMLInputElement).value).toBe(`Draft ${entry.language}`);

      // Explicit retry runs a single bounded membership refresh without an extra pre-sync list fetch,
      // blocks duplicate presses while in flight, and does not flash the empty state.
      let resolveRetry!: () => void;
      backend.refreshChapterMemberships.mockImplementation(() => new Promise<void>((resolve) => { resolveRetry = resolve; }));
      const retryButton = getExposed(screen.container, t('Try again'));
      await press(retryButton);
      await press(getExposed(screen.container, t('Try again')));
      await settle();

      expect(backend.refreshChapterMemberships).toHaveBeenCalledTimes(2);
      expect(archivedReads()).toBe(1);
      expect(text(screen)).not.toContain('Own Archived B');
      expect(text(screen)).not.toContain(t('There are no archived notices.'));

      // Completing retry triggers one post-sync revalidation read and admits the caller-authored notice.
      await act(async () => { resolveRetry(); });
      await settle();

      expect(backend.refreshChapterMemberships).toHaveBeenCalledTimes(2);
      expect(archivedReads()).toBe(2);
      expect(text(screen)).toContain('Own Archived B');
      expect(text(screen)).toContain('Body Own Archived B');
      expect(exposedNames(screen.container)).toContain(t('Restore {title}', { title: 'Own Archived B' }));
      expect(text(screen)).not.toContain(t('Posted notices could not be loaded.'));
      expect(exposedNames(screen.container)).not.toContain(t('Try again'));
      expect((getExposed(screen.container, t('Broadcast title')) as HTMLInputElement).value).toBe(`Draft ${entry.language}`);

      await screen.unmount();
      view = null;
      backend.language = 'en';
      syncResumeDraftContext({ mode: 'signedOut', session: null, organizationID: null });
    }
  });

  it('keeps explicitly authorized rows on mixed first-page sync failure, stays retryable on repeated failure, and covers active tab and retry refusal (LEDGER-1862)', async () => {
    backend.organizationID = 'org-fixture';
    backend.memberships = twoChapterMemberships([]);
    backend.hasMore = false;
    backend.notices = [
      makeNotice('notice-a-arch', 'Campaign A Archived', 'Body A Archived', 'chapter-fixture', true),
      makeNotice('notice-b-own-arch', 'Own Archived B', 'Body Own B', 'chapter-other', true),
    ];
    backend.refreshChapterMemberships.mockReset();
    backend.refreshChapterMemberships.mockRejectedValueOnce(new Error('network offline'));
    backend.refreshChapterMemberships.mockRejectedValueOnce(new ReadDeadlineError());
    backend.refreshChapterMemberships.mockResolvedValueOnce(undefined);
    syncResumeDraftContext({ ...useApp(), organizationID: 'org-fixture' });

    const screen = await open();
    await type(getExposed(screen.container, 'Broadcast title'), 'Keep mixed draft');
    await press(getExposed(screen.container, 'Archived'));
    await settle();

    // First failure: authorized row stays visible, unknown row stays withheld, retry card appears.
    expect(text(screen)).toContain('Campaign A Archived');
    expect(text(screen)).not.toContain('Own Archived B');
    expect(text(screen)).toContain('Posted notices could not be loaded.');
    expect(exposedNames(screen.container)).toContain('Try again');
    expect((getExposed(screen.container, 'Broadcast title') as HTMLInputElement).value).toBe('Keep mixed draft');

    // Repeated failure: stays retryable without looping or hiding authorized row.
    const readsBeforeSecond = backend.calls.filter((call) => call.name === 'list_manageable_member_broadcasts').length;
    await press(getExposed(screen.container, 'Try again'));
    await settle();
    expect(backend.refreshChapterMemberships).toHaveBeenCalledTimes(2);
    expect(backend.calls.filter((call) => call.name === 'list_manageable_member_broadcasts').length).toBe(readsBeforeSecond);
    expect(text(screen)).toContain('Campaign A Archived');
    expect(text(screen)).not.toContain('Own Archived B');
    expect(exposedNames(screen.container)).toContain('Try again');

    // Third attempt succeeds: revalidates once, shows both rows without duplicating Chapter A.
    await press(getExposed(screen.container, 'Try again'));
    await settle();
    expect(backend.refreshChapterMemberships).toHaveBeenCalledTimes(3);
    expect(text(screen)).toContain('Own Archived B');
    expect(text(screen).split('Campaign A Archived').length - 1).toBe(1);
    expect(text(screen)).not.toContain('Posted notices could not be loaded.');
    expect(exposedNames(screen.container)).not.toContain('Try again');

    // Active tab with only an unknown-authorship row: refusal on retry revokes visit and retires draft.
    backend.notices = [
      makeNotice('notice-b-own-active', 'Own Active B', 'Body Active B', 'chapter-other', false),
    ];
    backend.refreshChapterMemberships.mockRejectedValueOnce(new Error('network offline'));
    backend.refreshChapterMemberships.mockImplementationOnce(async (options) => {
      const refusal = Object.assign(new Error('forbidden'), { status: 403, code: '42501' });
      options?.onRefusal?.(refusal);
      throw refusal;
    });
    await press(getExposed(screen.container, 'Active'));
    await settle();
    expect(text(screen)).not.toContain('There are no active notices.');
    expect(text(screen)).toContain('Posted notices could not be loaded.');
    expect(exposedNames(screen.container)).toContain('Try again');

    await press(getExposed(screen.container, 'Try again'));
    await settle();
    expect(text(screen)).toContain('Your account doesn’t have access to posted notices.');
    expect(text(screen)).not.toContain('Posted notices could not be loaded.');
    expect(text(screen)).not.toContain('Own Active B');
    expect(exposedNames(screen.container)).not.toContain('Broadcast title');
  });
});

// #15717: the count of a rep's own regional notice, and the line when it failed.
it.each<['en' | 'es', string, string]>([
  ['en', 'Read by 3 of 42', 'The read count could not be loaded.'],
  ['es', 'Leído por 3 de 42', 'No se pudo cargar el número de lecturas.'],
])('shows a Regional rep the read count of its notice, or that it could not be loaded, in %s', async (language, line, failed) => {
  backend.role = 'regional_rep';
  backend.organizationRoles = ['regional_rep'];
  backend.organizationID = 'org-fixture';
  backend.language = language;
  backend.memberships = [{ chapterID: 'chapter-fixture', organizationID: 'org-fixture', selected: true }];
  const notice: Notice = { id: 'bc-region', title: 'Regional meeting', body: 'Meet on Monday.', locale: 'en', publishedAt: new Date().toISOString(), retractedAt: null, readCount: 3, audienceCount: 42, unitId: null, chapterId: 'chapter-fixture', countsFailed: false };
  backend.notices.push({ ...notice, audienceName: 'East County' }, { ...notice, id: 'bc-failed', title: 'Second meeting', readCount: null, audienceCount: null, countsFailed: true });
  const screen = await open();
  expect(text(screen)).toContain('Regional meeting');
  expect(text(screen)).toContain('Second meeting');
  expect(text(screen).split(line)).toHaveLength(2);
  expect(text(screen).split(failed)).toHaveLength(2);
  // #15889: the region a notice went to, once the database sends it.
  expect(text(screen).split(language === 'es' ? 'Enviado a East County' : 'Sent to East County')).toHaveLength(2);
});

// REQ-UNIONGROUND-DECISION-GUIDE-PHONE-SCREENS-20261218 (#14696): a steward
// builds a decision guide in the composer, reviews it with the audience, and
// sends it with the notice through publish_notice_with_decision_guide on the
// same audience and key. A refused send keeps the draft and the guide.
describe('a notice with a decision guide', () => {
  async function writeNoticeWithGuide(screen: Rendered, guideName = ' Choosing a meeting time ') {
    await type(getExposed(screen.container, 'Broadcast title'), 'Meeting time');
    await type(getExposed(screen.container, 'Broadcast message'), 'Two times are on the table.');
    await press(getExposed(screen.container, 'Add a decision guide'));
    const sheet = getExposed(screen.container, 'Decision guide');
    await type(getExposed(sheet, 'Guide name'), guideName);
    await type(getExposed(sheet, 'How it starts'), 'Read the two times');
    await type(getExposed(sheet, 'How every path finishes'), 'Answer the meeting poll');
    await press(getExposed(sheet, 'Add an action'));
    await type(getExposed(screen.container, 'What happens at step 1'), 'Check your shift');
    await press(getExposed(screen.container, 'Done'));
  }
  const guideSends = () => backend.calls.filter((call) => call.name === 'publish_notice_with_decision_guide');

  it('sends only after review, with the trimmed guide, the campaign audience and the draft key', async () => {
    const screen = await open();
    await writeNoticeWithGuide(screen);
    expect(exposedNames(screen.container)).not.toContain('Send notice');
    await press(getExposed(screen.container, 'Review notice and guide'));
    expect(text(screen)).toContain('Review before sending');
    expect(text(screen)).toContain('Audience: My campaign');
    expect(text(screen)).toContain('Decision guide: Choosing a meeting time');
    expect(guideSends()).toEqual([]);
    await press(getExposed(screen.container, 'Send notice'));
    await settle();
    expect(guideSends().map((call) => call.args)).toEqual([{
      p_title: 'Meeting time', p_body: 'Two times are on the table.', p_locale: 'en',
      p_audience_scope: 'chapter', p_chapter: 'chapter-fixture', p_unit: null, p_committee: null, p_group: null,
      p_decision_guide: { version: 1, title: 'Choosing a meeting time', start: 'Read the two times', finish: 'Answer the meeting poll', steps: [{ type: 'action', label: 'Check your shift' }] },
      p_idempotency_key: expect.stringMatching(/^00000000-0000-4000-8000-/),
    }]);
    expect(publishes()).toEqual([]);
    expect(backend.notices).toHaveLength(1);
    expect(exposedNames(screen.container)).toContain('Add a decision guide');
  });

  it('names what to fix in an incomplete guide and keeps Review from sending', async () => {
    const screen = await open();
    await writeNoticeWithGuide(screen, '');
    expect(text(screen)).toContain('To send it: Give the guide a name.');
    await press(getExposed(screen.container, 'Review notice and guide'));
    expect(text(screen)).not.toContain('Review before sending');
    expect(guideSends()).toEqual([]);
  });

  it('keeps the draft and the guide after a refused send, explains it, and sends on the next press', async () => {
    const screen = await open();
    await writeNoticeWithGuide(screen);
    await press(getExposed(screen.container, 'Review notice and guide'));
    backend.guideRefuse = { code: '55000', message: 'The decision guide was not attached.' };
    await press(getExposed(screen.container, 'Send notice'));
    await settle();
    expect(text(screen)).toContain('The notice was not sent because its guide could not be attached. Send it again.');
    expect((getExposed(screen.container, 'Broadcast title') as HTMLInputElement).value).toBe('Meeting time');
    expect(exposedNames(screen.container)).toContain('Edit guide');
    expect(backend.notices).toHaveLength(0);
    backend.guideRefuse = null;
    await press(getExposed(screen.container, 'Send notice'));
    await settle();
    expect(guideSends()).toHaveLength(2);
    expect(backend.notices).toHaveLength(1);
  });

  // The server keeps separate retry receipts for guided and plain notices, so
  // while a send's outcome is unknown the draft key holds its exact guide:
  // Send again repeats it, and the guide cannot be changed, removed or added.
  it('holds the sent guide with its key after an unanswered send, and posts once on Send again', async () => {
    const screen = await open();
    await writeNoticeWithGuide(screen);
    await press(getExposed(screen.container, 'Review notice and guide'));
    backend.loseNextReply = true;
    await press(getExposed(screen.container, 'Send notice'));
    await settle();
    expect(text(screen)).toContain('We could not confirm this notice was sent.');
    expect(text(screen)).toContain('This notice carries the decision guide “Choosing a meeting time”.');
    expect(exposedNames(screen.container)).not.toContain('Edit guide');
    expect(exposedNames(screen.container)).not.toContain('Add a decision guide');
    await press(getExposed(screen.container, 'Send again'));
    await settle();
    const [first, second] = guideSends().map((call) => call.args);
    expect(second).toEqual(first);
    expect(backend.notices).toHaveLength(1);
    expect(publishes()).toEqual([]);
  });

  it('offers no guide to a plain notice whose send went unanswered, until it is confirmed or discarded', async () => {
    const screen = await open();
    await type(getExposed(screen.container, 'Broadcast title'), 'Meeting time');
    await type(getExposed(screen.container, 'Broadcast message'), 'Two times are on the table.');
    backend.loseNextReply = true;
    await press(getExposed(screen.container, 'Send notice'));
    await settle();
    expect(exposedNames(screen.container)).not.toContain('Add a decision guide');
    expect(text(screen)).toContain('This notice was sent without a guide.');
    await press(getExposed(screen.container, 'Send again'));
    await settle();
    expect(guideSends()).toEqual([]);
    expect(publishes()).toHaveLength(2);
    expect(backend.notices).toHaveLength(1);
  });

  it('says guides cannot be sent yet when the writer is not on the database, and keeps the guide', async () => {
    const screen = await open();
    await writeNoticeWithGuide(screen);
    await press(getExposed(screen.container, 'Review notice and guide'));
    backend.guideRefuse = { code: 'PGRST202', message: 'Could not find the function' };
    await press(getExposed(screen.container, 'Send notice'));
    await settle();
    expect(text(screen)).toContain('Notices with a decision guide cannot be sent yet. Remove the guide to send this notice now, or try again later.');
    expect(exposedNames(screen.container)).toContain('Edit guide');
  });
});

// #9491 S4: fictional audiences exercise the phone desk, shared picker,
// session writer and both publishers together.
describe.each<'ios' | 'android'>(['ios', 'android'])('group notice audiences on %s', os => {
  const fleet = { id: 'fleet', name: 'Fleet', parentId: 'north' };
  const groupPosts = () => backend.calls.filter(call => call.name === 'publish_group_notice');
  beforeEach(() => {
    setPlatform(os);
    backend.organizationRoles = ['admin'];
    backend.groups = [fleet];
  });

  it.each(['admin', 'vp'])('offers organization and unambiguous groups only to an organization %s', async role => {
    backend.language = 'es'; backend.role = role; backend.organizationRoles = [role];
    backend.groups.push({ ...fleet, id: 'other', name: 'Flеet' }, { ...fleet, id: 'east', name: '東京' });
    const t = nativeUiText('es');
    const screen = await open();
    expect(text(screen)).toContain('sus nombres se parecen');
    for (const name of ['Fleet', 'Flеet']) {
      expect(text(screen)).toContain(name);
      expect(exposedNames(screen.container)).not.toContain(t('Everyone in {name} and its groups', { name }));
    }
    expect(exposedNames(screen.container)).toContain(t('Everyone in {name} and its groups', { name: '東京' }));
    await type(getExposed(screen.container, t('Broadcast title')), 'Reunión');
    await type(getExposed(screen.container, t('Broadcast message')), 'El jueves.');
    await press(getExposed(screen.container, t('My organization')));
    await press(getExposed(screen.container, t('Send notice'))); await settle();
    expect(backend.calls.filter(call => call.name === 'publish_member_broadcast').map(call => call.args.p_audience_scope)).toEqual(['organization']);
    expect(groupPosts()).toHaveLength(0);
  });

  it('does not borrow a grant for another hat', async () => {
    backend.organizationRoles = ['vp'];
    const screen = await open();
    expect(text(screen)).toContain('Audience: My campaign');
    expect(text(screen)).not.toContain('My organization');
    expect(backend.calls.some(call => call.name === 'list_notice_audience_groups')).toBe(false);
  });

  async function groupDraft() {
    const screen = await open();
    await press(getExposed(screen.container, 'Everyone in Fleet and its groups'));
    await type(getExposed(screen.container, 'Broadcast title'), 'Maintenance');
    await type(getExposed(screen.container, 'Broadcast message'), 'Meet at noon.');
    return screen;
  }

  it('requires reselection after a move and never silently broadens the draft', async () => {
    const screen = await groupDraft();
    backend.groups = [{ ...fleet, parentId: 'south' }];
    await press(getExposed(screen.container, 'Send notice')); await settle();
    expect(groupPosts()).toHaveLength(0);
    await press(getExposed(screen.container, 'Reload audiences')); await settle();
    expect(getExposed(screen.container, 'Broadcast title')).toHaveProperty('value', 'Maintenance');
    expect(getExposed(screen.container, 'Send notice').getAttribute('aria-disabled')).toBe('true');
    await press(getExposed(screen.container, 'Everyone in Fleet and its groups'));
    await press(getExposed(screen.container, 'Send notice')); await settle();
    expect(groupPosts().map(call => call.args.p_group)).toEqual(['fleet']);
    expect(publishes()).toHaveLength(0);
  });

  it('conceals a refused lookup and restores the same draft only after a successful lookup', async () => {
    const screen = await groupDraft();
    backend.refuseLookup = true;
    await press(getExposed(screen.container, 'Send notice')); await settle();
    expect(exposedNames(screen.container)).not.toContain('Broadcast title');
    expect(text(screen)).not.toContain('Maintenance');
    expect(groupPosts()).toHaveLength(0);
    backend.refuseLookup = false;
    backend.failAccess = true;
    await press(getExposed(screen.container, 'Reload audiences')); await settle();
    expect(exposedNames(screen.container)).not.toContain('Broadcast title');
    backend.failAccess = false;
    await press(getExposed(screen.container, 'Reload audiences')); await settle();
    expect(getExposed(screen.container, 'Broadcast title')).toHaveProperty('value', 'Maintenance');
    backend.officeNotices = false;
    await press(getExposed(screen.container, 'Send notice')); await settle();
    expect(text(screen)).toContain('Any unsent notice was cleared.');
    backend.officeNotices = true;
    await press(getExposed(screen.container, 'Reload audiences')); await settle();
    expect(getExposed(screen.container, 'Broadcast title')).toHaveProperty('value', '');
  });

  it('locks the original retry when a name becomes ambiguous, then reuses the original key', async () => {
    const screen = await groupDraft();
    backend.loseNextReply = true;
    await press(getExposed(screen.container, 'Send notice')); await settle();
    backend.groups.push({ ...fleet, name: 'Ｆleet', id: 'two' });
    await press(getExposed(screen.container, 'Send again')); await settle();
    expect(groupPosts()).toHaveLength(1);
    expect(exposedNames(screen.container)).not.toContain('Send again');
    expect(text(screen)).toContain('Maintenance');
    backend.groups = [fleet];
    await press(getExposed(screen.container, 'Reload audiences')); await settle();
    await press(getExposed(screen.container, 'Send again')); await settle();
    expect(groupPosts()).toHaveLength(2);
    expect(groupPosts()[1]?.args).toEqual(groupPosts()[0]?.args);
    expect(backend.notices).toHaveLength(1);
  });
});

// #16457: which answers move the page, and which never do.
describe('the page under the answer of Send notice', () => {
  const bringIntoView = vi.fn<KeyboardReveal['bringIntoView']>();
  const inPage = () => open((page) => h(RevealContext.Provider, { value: { reveal: () => undefined, release: () => undefined, bringIntoView } }, page));
  const laidOut = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, OUTCOME_LAYOUT_MS + 20)); });
  const shownText = () => bringIntoView.mock.calls.map((call) => {
    const line: unknown = call[0];
    return (line as HTMLElement | null)?.textContent;
  });
  let inField: string | null = null;
  beforeEach(() => { bringIntoView.mockClear(); inField = null; Object.assign(TextInput, { State: { currentlyFocusedInput: () => inField } }); });
  afterEach(() => { Reflect.deleteProperty(TextInput, 'State'); });
  async function write(shown: Rendered) {
    await type(getExposed(shown.container, 'Broadcast title'), 'My own words');
    await type(getExposed(shown.container, 'Broadcast message'), 'The lot is closed on Friday.');
  }

  it('shows that a notice whose answer was lost is unconfirmed, each time', async () => {
    const shown = await inPage();
    await write(shown);
    const sends: [string, number][] = [['Send notice', 1], ['Send again', 2]];
    for (const [button, times] of sends) {
      backend.loseNextReply = true;
      backend.published.clear();
      await press(getExposed(shown.container, button)); await settle();
      await laidOut();
      expect(bringIntoView).toHaveBeenCalledTimes(times);
      expect(shownText().at(-1)).toContain('We could not confirm this notice was sent.');
    }
  });

  it('shows a refusal, and does not move the page for it when the kept draft is opened again', async () => {
    seedRestoredNoticeDraft({ title: 'My own words', body: 'The lot is closed on Friday.', locale: 'en' });
    const shown = await inPage();
    await laidOut();
    expect(bringIntoView).not.toHaveBeenCalled();
    backend.refuse = { code: 'P0001', message: 'refused' };
    await press(getExposed(shown.container, 'Send notice')); await settle();
    await laidOut();
    expect(bringIntoView).toHaveBeenCalledTimes(1);
    const refusal = shownText()[0];
    await shown.unmount();
    bringIntoView.mockClear();
    const again = await inPage();
    await laidOut();
    expect(getExposed(again.container, 'Broadcast title')).toHaveProperty('value', 'My own words');
    expect(refusal).toBeTruthy();
    expect(text(again)).toContain(refusal);
    expect(bringIntoView).not.toHaveBeenCalled();
  });
});
