// @vitest-environment jsdom
import { act, createElement as h, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccessibilityInfo, Alert, exposedNames, getExposed, press, render, setPlatform, type, type Rendered } from '../testing/reactNativeStandIn';
import { canOpenFeature } from '../lib/featureCatalog';
import { STAFF_HAT_FUNCTIONS } from '../lib/hatFunctions';
import { nativeUiText } from '../lib/nativeUiCopy';
import { READ_DEADLINE_MS } from '../lib/readDeadline';
import type { MobileAdminScope } from '../lib/chapterAdministration';
import { blurField, focusField, keyboardActionDock, lastRevealedBlock, liftLeavesCovered, resetKeyboardReveal } from '../testing/keyboardRevealStandIn';
import { chain, invite as makeInvitation, north, south } from '../../../../tests/helpers/invitationExpansion.js';
import { stubSessionWriter } from '../testing/stubSessionWriter';

// BUG-UG-NATIVE-OFFICERS-CANNOT-INVITE-SCHEDULE-OR-DRAFT-ON-THE-PHONE-20261118
// (#9099, part 4 of 4): working as Chapter Administrator or President, an
// officer invites a member and sees the invitation pending, then resends or
// revokes it. The stand-in answers get_member_invitations and the website's
// /api/admin-invitations route as the server does: one pending invitation per
// address, and a create for an address that already has one answers
// "accepted" and sends nothing.

type Row = { id: string; normalizedEmail: string; fullName: string; chapterId?: string; chapterName: string; status: string; expiresAt: string; acceptedAt: string | null; revokedAt: string | null; kind?: string; initialRole?: string | null };

const backend = vi.hoisted(() => ({
  rows: [] as Row[],
  chapters: [] as { id: string; name: string; grantsAccess?: boolean | null; presides?: boolean; grantableRoles?: string[] }[],
  requests: [] as { url: string; headers: Record<string, string>; body: Record<string, unknown> }[],
  emailsSent: 0,
  // The route stores the invitation, then its answer is lost.
  loseNextReply: false,
  // While set, the route waits on it before it answers (a request in flight).
  hold: null as Promise<void> | null,
  // Ledger 1027 (1): hold only the create, and fail only one action.
  holdCreate: null as Promise<void> | null,
  failAction: null as null | { action: string; status: number; error: string },
  routeError: null as null | { status: number; error: string },
  hasChapter: true,
  listFailure: null as null | { status: number; error: { code: string; message: string } },
  listWaiting: false,
  holdNextList: null as Promise<void> | null,
  listCalls: 0,
  orgAdmin: false,
  organizationRoles: null as string[] | null,
  sessionRestricted: false,
  memberships: null as {
    chapterID: string;
    organizationID: string | null;
    name?: string;
    selected: boolean;
    pinned?: boolean;
    lastSelectedAt?: string | null;
    joinedAt?: string;
    chapterRoles?: string[];
    organizationRoles?: string[];
  }[] | null,
  refreshChapterMemberships: vi.fn<(options?: { onRefusal?: (error: unknown) => void }) => Promise<void>>(async () => undefined),
  loadOrganization: vi.fn<() => Promise<MobileAdminScope | null>>(),
  origin: 'https://sample.unionground.example' as string | null,
  language: 'en' as 'en' | 'es',
  role: 'admin' as string,
  // The session the screen holds (useApp) and the shared client's current one.
  screenUser: 'officer-fixture',
  clientUser: 'officer-fixture',
  groupClocks: null as unknown,
}));

function rpc(name: string, params?: { p_limit?: number }) {
  if (name === 'list_chapter_units') return { data: [
    { chapterId: 'chapter-fixture', id: 'night', name: 'Night shift' },
    { chapterId: 'other', id: 'day', name: 'Other unit' },
  ], error: null };
  if (name === 'get_group_time_zones') return { data: backend.groupClocks, error: null };
  if (name === 'get_member_invitations') {
    backend.listCalls += 1;
    if (backend.listWaiting) return new Promise<never>(() => {});
    const hold = backend.holdNextList;
    backend.holdNextList = null;
    const makeReply = () => {
      if (backend.listFailure) return { data: null, ...backend.listFailure };
      const chapter = backend.hasChapter ? { id: 'chapter-fixture', name: 'Tamarack Valley Campaign' } : null;
      const counts = new Map<string | undefined, number>();
      const items = backend.rows.filter((row) => {
        const count = counts.get(row.chapterId) ?? 0;
        counts.set(row.chapterId, count + 1);
        return count < Math.min(params?.p_limit ?? 50, 100) || row.status === 'accepting' || row.status === 'delivery_failed'
          || (row.status === 'pending' && Date.parse(row.expiresAt) > Date.now());
      });
      return { data: { chapter, chapters: backend.chapters, items: items.map((row) => ({ ...row })) }, error: null };
    };
    const reply = makeReply();
    return hold ? hold.then(() => reply) : reply;
  }
  return { data: null, error: { code: 'PGRST202', message: `unexpected ${name}` } };
}

async function route(url: string, init: { headers: Record<string, string>; body: string }) {
  const body = JSON.parse(init.body) as Record<string, unknown>;
  backend.requests.push({ url, headers: init.headers, body });
  if (backend.hold) await backend.hold;
  if (body.action === 'create' && backend.holdCreate) await backend.holdCreate;
  if (backend.failAction && body.action === backend.failAction.action) return { ok: false, status: backend.failAction.status, json: async () => ({ error: backend.failAction!.error }) };
  const reply = (status: number, payload: unknown) => ({ ok: status < 400, status, json: async () => payload });
  if (backend.routeError) return reply(backend.routeError.status, { error: backend.routeError.error });
  if (body.action === 'create') {
    const email = String(body.email).toLowerCase();
    if (!backend.rows.some((row) => row.normalizedEmail === email && row.status === 'pending')) {
      backend.rows.unshift({ id: `inv-${backend.rows.length + 1}`, normalizedEmail: email, fullName: String(body.fullName), chapterName: 'Tamarack Valley Campaign', status: 'pending', expiresAt: '2026-11-26T19:00:00Z', acceptedAt: null, revokedAt: null });
      backend.emailsSent += 1;
    }
  } else if (body.action === 'resend') {
    backend.emailsSent += 1;
  } else if (body.action === 'revoke') {
    const row = backend.rows.find((item) => item.id === body.invitationId);
    if (row) { row.status = 'revoked'; row.revokedAt = '2026-11-19T19:30:00Z'; }
  }
  if (backend.loseNextReply) { backend.loseNextReply = false; throw new TypeError('Network request failed'); }
  return reply(202, { accepted: true });
}

vi.mock('react-native', async () => {
  const standIn: typeof import('../testing/keyboardRevealStandIn') = await import('../testing/keyboardRevealStandIn');
  const { reactNativeWithRevealBlocks, TextInputWithChangingRef } = standIn;
  return { ...reactNativeWithRevealBlocks, TextInput: TextInputWithChangingRef };
});
vi.mock('../components/ScreenKeyboardReveal', async () => (await import('../testing/keyboardRevealStandIn')).screenKeyboardRevealStandIn);
vi.mock('../components/BottomSheet', () => ({ BottomSheet: ({ open, children }: { open: boolean; children: ReactNode }) => open ? children : null }));
vi.mock('expo-router', () => ({ useRouter: () => ({}) }));
vi.mock('../components/ui', async () => {
  const standIn: typeof import('../testing/keyboardRevealStandIn') = await import('../testing/keyboardRevealStandIn');
  const ui = standIn.uiWithRevealScreen;
  const { Text } = await import('../testing/reactNativeStandIn');
  return { ...ui, Body: ({ children, accessibilityRole }: { children: ReactNode; accessibilityRole?: string }) => h(Text, { accessibilityRole }, children) };
});
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: () => '#123456' }) }));
vi.mock('../services/haptics', () => ({ haptics: { success: vi.fn(async () => undefined), select: vi.fn() } }));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'attempt-fixture' }));
// The provider syncs the memory-only resume holder before its children render
// (#9240 PR A); the officer's full scope is spelled here as the provider has it.
vi.mock('../state/AppProvider', async () => {
  const { syncResumeDraftContext } = await import('../lib/resumeDraftHolder');
  return {
    useApp: () => {
      const orgRoles = backend.organizationRoles ?? (backend.orgAdmin ? ['admin'] : []);
      const app = {
        mode: 'authenticated', memberLanguage: backend.language,
        session: { access_token: 'member-session-fixture', user: { id: backend.screenUser } },
        sessionRestricted: backend.sessionRestricted,
        dashboard: { member: { id: 'officer-fixture', chapterID: 'chapter-fixture', language: backend.language } },
        organizationID: 'org-fixture',
        chapterMemberships: backend.memberships ?? [{ chapterID: 'chapter-fixture', organizationID: 'org-fixture', selected: true }],
        authorizedRoles: ['admin'], chapterRoles: orgRoles.length > 0 ? [] : ['admin'], organizationRoles: orgRoles,
        resumeDraftReads: { dashboard: true, memberships: true, staff: true },
        refreshChapterMemberships: backend.refreshChapterMemberships,
      };
      syncResumeDraftContext(app);
      return app;
    },
  };
});
vi.mock('../services/supabase', () => ({
  loadMobileAdminChapterScope: backend.loadOrganization,
  captureSessionWriter: () => stubSessionWriter(() => ({ rpc }), backend.screenUser),
  getSupabaseClient: () => ({
    rpc: async (name: string, params?: { p_limit?: number }) => rpc(name, params),
    auth: { getSession: async () => ({ data: { session: { access_token: `${backend.clientUser}-token`, user: { id: backend.clientUser } } }, error: null }) },
  }),
}));
// The bearer goes only to the issuing backend's own portal.
vi.mock('../services/privateFileAccess', () => ({
  privateFileApiOrigin: () => { if (!backend.origin) throw new Error('unavailable'); return backend.origin; },
}));

import { ChapterInvitationsScreen } from './ChapterInvitationsScreen';
import { syncResumeDraftContext } from '../lib/resumeDraftHolder';

async function settle() {
  for (let round = 0; round < 6; round += 1) await act(async () => { await Promise.resolve(); await Promise.resolve(); });
}

const text = (view: Rendered) => view.container.textContent ?? '';
const field = (view: Rendered, label: string) => getExposed(view.container, label) as HTMLInputElement;
const creates = () => backend.requests.filter((request) => request.body.action === 'create');
const unconfirmed = 'We could not confirm this invitation was sent. Check the invitations below first; sending it again does not send a second one while it is pending.';

let view: Rendered | null = null;

async function open(): Promise<Rendered> {
  view = await render(h(ChapterInvitationsScreen, { title: 'Invitations' }));
  await settle();
  return view;
}

async function invite(screen: Rendered, name = 'Robin Fixture', email = 'robin.fixture@example.org') {
  await type(field(screen, 'Full name'), name);
  await type(field(screen, 'Email'), email);
  await press(getExposed(screen.container, 'Send invitation'));
  await settle();
}

beforeEach(() => {
  resetKeyboardReveal();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-19T19:00:00Z'));
  syncResumeDraftContext({ mode: 'signedOut', session: null, organizationID: null });
  backend.rows = [];
  backend.chapters = [];
  backend.requests = [];
  backend.emailsSent = 0;
  backend.loseNextReply = false;
  backend.hold = null;
  backend.holdCreate = null;
  backend.failAction = null;
  backend.routeError = null;
  backend.hasChapter = true;
  backend.listFailure = null;
  backend.listWaiting = false;
  backend.holdNextList = null;
  backend.listCalls = 0;
  backend.orgAdmin = false;
  backend.organizationRoles = null;
  backend.sessionRestricted = false;
  backend.memberships = null;
  backend.refreshChapterMemberships.mockReset();
  backend.refreshChapterMemberships.mockResolvedValue(undefined);
  backend.loadOrganization.mockReset();
  backend.origin = 'https://sample.unionground.example';
  backend.language = 'en';
  backend.screenUser = 'officer-fixture';
  backend.clientUser = 'officer-fixture';
  backend.groupClocks = { released: false };
  vi.stubGlobal('fetch', vi.fn((url: string, init: { headers: Record<string, string>; body: string }) => route(url, init)));
  vi.spyOn(Alert, 'alert');
});

it.each<'en' | 'es'>(['en', 'es'])('limits Advisor invitations to their campaign, keeps the unit and name on refusal (%s)', async language => {
  backend.language = language;
  backend.chapters = [
    { id: 'chapter-fixture', name: 'Tamarack', grantableRoles: ['advisor', 'steward', 'coordinator'] },
    { id: 'other', name: 'Other admin campaign', grantsAccess: true },
  ];
  backend.rows = [['visible', 'advisor'], ['hidden', 'admin'], ['former', null]].map(([id, initialRole]) => ({
    ...statusRow(id!, id!, 'pending', '2026-11-26T05:30:00Z'), chapterId: 'chapter-fixture',
    initialRole, kind: id === 'former' ? 'reactivation' : 'provision',
  }));
  backend.routeError = { status: 403, error: 'not-permitted' };
  const t = nativeUiText(language);
  view = await render(h(ChapterInvitationsScreen, { title: t('Invite people'), advisor: { chapterId: 'chapter-fixture', organizationWide: false } }));
  await settle();
  expect(text(view)).toContain('visible');
  expect(text(view)).not.toMatch(/hidden|former|Other admin campaign/);
  await type(field(view, t('Full name')), 'Robin Fixture');
  await type(field(view, t('Email')), 'robin@example.org');
  await press(getExposed(view.container, t('Starting role') + ': ' + t('Worker')));
  await press(getExposed(view.container, t('Committee')));
  await settle();
  await press(getExposed(view.container, t('Unit')));
  expect(text(view)).not.toContain('Other unit');
  await press(getExposed(view.container, 'Night shift'));
  await press(getExposed(view.container, t('Send invitation')));
  await settle();
  expect(creates()[0]?.body).toMatchObject({ initialRole: 'steward', unitId: 'night', chapterId: 'chapter-fixture' });
  expect(text(view)).toContain(t('This account cannot invite workers to that campaign.'));
  expect(field(view, t('Full name')).value).toBe('Robin Fixture');
  expect(text(view)).toContain('Night shift');
});

it.each<'en' | 'es'>(['en', 'es'])('localizes expiry, acceptance, and revocation in both group clocks (%s)', async (language) => {
  backend.language = language;
  backend.groupClocks = {
    released: true,
    organization: { timeZone: 'America/Chicago' },
    chapters: [{ chapterId: 'chapter-fixture', timeZone: 'America/Los_Angeles' }],
    units: [],
    memberClock: { chapterId: 'chapter-fixture', timeZone: 'Asia/Kathmandu' },
  };
  backend.rows = [
    { ...statusRow('pending', 'Avery Fixture', 'pending', '2026-11-26T05:30:00Z'), chapterId: 'chapter-fixture' },
    { ...statusRow('accepted', 'Blair Fixture', 'accepted', '2026-11-26T05:30:00Z'), chapterId: 'chapter-fixture', acceptedAt: '2026-11-18T05:30:00Z' },
    { ...statusRow('revoked', 'Casey Fixture', 'revoked', '2026-11-26T05:30:00Z'), chapterId: 'chapter-fixture', revokedAt: '2026-11-19T05:30:00Z' },
  ];
  const screen = await open();
  // #12808 (#13549): the pill holds the state word; its time,
  // with both zones, is the plain line under it.
  const expected = language === 'es' ? [
    'Pendiente', 'El enlace funciona hasta 26 nov 2026, 11:15 a. m. GMT+5:45 · 25 nov 2026, 9:30 p. m. PST',
    'Aceptada', '18 nov 2026, 11:15 a. m. GMT+5:45 · 17 nov 2026, 9:30 p. m. PST',
    'Revocada', '19 nov 2026, 11:15 a. m. GMT+5:45 · 18 nov 2026, 9:30 p. m. PST',
  ] : [
    'Pending', 'Link works until Nov 26, 2026, 11:15 AM GMT+5:45 · Nov 25, 2026, 9:30 PM PST',
    'Accepted', 'Nov 18, 2026, 11:15 AM GMT+5:45 · Nov 17, 2026, 9:30 PM PST',
    'Revoked', 'Nov 19, 2026, 11:15 AM GMT+5:45 · Nov 18, 2026, 9:30 PM PST',
  ];
  for (const label of expected) expect(text(screen)).toContain(label);
});

// #12809 (ios-admin-015, android-admin-005): the fields were named only by
// placeholders that vanish on typing.
describe.each<'ios' | 'android'>(['ios', 'android'])('invitation field labels on %s', (os) => {
  it.each<'en' | 'es'>(['en', 'es'])('names each field above it in %s and keeps an example address', async (language) => {
    backend.language = language;
    setPlatform(os);
    const t = nativeUiText(language);
    const screen = await open();
    const name = field(screen, t('Full name'));
    const email = field(screen, t('Email'));
    expect(name.previousElementSibling?.textContent).toBe(t('Full name'));
    expect(email.previousElementSibling?.textContent).toBe(t('Email'));
    expect(name.getAttribute('placeholder')).toBeNull();
    expect(email.getAttribute('placeholder')).toBe(t('name@email.org'));
    await type(name, 'Robin Fixture');
    expect(screen.container.textContent).toContain(t('Full name'));
  });
});

describe.each<'ios' | 'android'>(['ios', 'android'])('invitation keyboard on %s', (os) => {
  it.each<'en' | 'es'>(['en', 'es'])('keeps Send and its validation visible after typing in %s', async (language) => {
    backend.language = language;
    setPlatform(os);
    const t = nativeUiText(language);
    const screen = await open();
    const fields: ['Full name' | 'Email', string][] = [['Full name', 'Robin Fixture'], ['Email', 'incomplete']];
    for (const [key, value] of fields) {
      const input = field(screen, t(key));
      await focusField(input);
      await liftLeavesCovered();
      expect(keyboardActionDock(screen.container)).not.toBeNull();
      await type(input, value);
      expect(document.activeElement).toBe(input);
      const dock = keyboardActionDock(screen.container);
      expect(dock).not.toBeNull();
      await press(getExposed(dock!, t('Send invitation')));
      expect(dock?.textContent).toContain(t('Check the name and email address, then try again.'));
      expect(creates()).toHaveLength(0);
      await blurField(input);
      expect(keyboardActionDock(screen.container)).toBeNull();
    }
  });

  it.each<'en' | 'es'>(['en', 'es'])('keeps Send invitation reachable in %s', async (language) => {
    backend.language = language;
    setPlatform(os);
    const t = nativeUiText(language);
    const screen = await open();
    for (const key of ['Full name', 'Email'] satisfies ('Full name' | 'Email')[]) {
      const input = field(screen, t(key));
      await focusField(input);
      expect(lastRevealedBlock().contains(getExposed(screen.container, t('Send invitation')))).toBe(true);
      await liftLeavesCovered();
      const dock = keyboardActionDock(screen.container);
      expect(dock).not.toBeNull();
      expect(getExposed(dock!, t('Send invitation'))).toBeTruthy();
    }
  });
});

afterEach(async () => {
  await view?.unmount();
  view = null;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
  setPlatform('ios');
});

describe.each<'ios' | 'android'>(['ios', 'android'])('inviting a worker on %s', (os) => {
  it('sends a plain invitation to the issuing portal and lists it as pending', async () => {
    setPlatform(os);
    const screen = await open();
    expect(text(screen)).toContain('No invitations yet.');
    expect(text(screen)).toContain('Tamarack Valley Campaign');
    await invite(screen);
    expect(creates()).toHaveLength(1);
    const [request] = creates();
    expect(request?.url).toBe('https://sample.unionground.example/api/admin-invitations');
    expect(request?.headers.Authorization).toBe('Bearer member-session-fixture');
    expect(request?.body).toEqual({ action: 'create', email: 'robin.fixture@example.org', fullName: 'Robin Fixture', chapterId: 'chapter-fixture', initialRole: null, locale: 'en' });
    expect(text(screen)).toContain('If that address can be invited, the invitation is on its way.');
    expect(text(screen)).toContain('Robin Fixture');
    expect(text(screen)).toContain('Link works until');
    expect(field(screen, 'Full name').value).toBe('');
  });

  it('keeps an invitation whose answer was lost locked and unconfirmed, and sending it again sends no second email', async () => {
    setPlatform(os);
    backend.loseNextReply = true;
    const screen = await open();
    await invite(screen);
    expect(text(screen)).toContain(unconfirmed);
    expect(backend.emailsSent).toBe(1);
    expect(field(screen, 'Full name').disabled).toBe(true);
    await type(field(screen, 'Full name'), 'Someone else');
    expect(field(screen, 'Full name').value).toBe('Robin Fixture');
    expect(exposedNames(screen.container)).toEqual(expect.arrayContaining(['Check the invitations', 'Send again', 'Cancel']));
    // Checking the list shows the pending row and keeps the form.
    await press(getExposed(screen.container, 'Check the invitations'));
    await settle();
    expect(text(screen)).toContain('Link works until');
    expect(field(screen, 'Full name').value).toBe('Robin Fixture');
    expect(text(screen)).toContain(unconfirmed);
    await press(getExposed(screen.container, 'Send again'));
    await settle();
    expect(creates()).toHaveLength(2);
    expect(creates()[1]?.body).toEqual(creates()[0]?.body);
    expect(backend.emailsSent).toBe(1);
    expect(backend.rows).toHaveLength(1);
    expect(text(screen)).not.toContain(unconfirmed);
    expect(field(screen, 'Full name').value).toBe('');
  });

  it('treats an email the server could not confirm as unconfirmed, and Cancel clears it', async () => {
    setPlatform(os);
    backend.routeError = { status: 502, error: 'delivery-status-unavailable' };
    const screen = await open();
    await invite(screen);
    expect(text(screen)).toContain(unconfirmed);
    await press(getExposed(screen.container, 'Cancel'));
    await settle();
    expect(field(screen, 'Full name').disabled).toBe(false);
    expect(field(screen, 'Full name').value).toBe('');
    expect(text(screen)).not.toContain(unconfirmed);
  });

  it('keeps the form editable after a refusal the server answered', async () => {
    setPlatform(os);
    backend.routeError = { status: 422, error: 'email-domain-blocked' };
    const screen = await open();
    await invite(screen, 'Robin Fixture', 'robin@agency.example.gov');
    expect(text(screen)).toContain("Use a personal email address. Government and employer email addresses can't be used for a Union Ground account.");
    expect(field(screen, 'Email').disabled).toBe(false);
    expect(exposedNames(screen.container)).not.toContain('Send again');
  });

  it.each<'en' | 'es'>(['en', 'es'])('asks before revoking without saying whose invitation it is (%s)', async (language) => {
    setPlatform(os);
    backend.language = language;
    backend.rows = [statusRow('inv-named', 'Avery Fixture', 'pending', '2026-11-25T19:00:00Z'), statusRow('inv-other', 'Blair Fixture', 'pending', '2026-11-25T19:00:00Z')];
    const t = nativeUiText(language);
    const said: string[] = [];
    const hear = (...words: unknown[]) => { said.push(String(words[0])); };
    vi.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(hear);
    vi.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions').mockImplementation(hear);
    const screen = await open();
    const questions = () => said.filter((words) => words.includes(t('Revoke this invitation?'))).length;
    await press(getExposed(screen.container, t('Revoke the invitation to {name}', { name: 'Avery Fixture' })));
    await vi.waitFor(() => expect(questions()).toBe(1));
    // The page still names the person, and a screen reader that moves to the button hears it there.
    expect(text(screen)).toContain('Avery Fixture');
    expect(exposedNames(screen.container)).toContain(t('Confirm revoking the invitation to {name}', { name: 'Avery Fixture' }));
    // The same question about somebody else is a new one.
    await press(getExposed(screen.container, t('Revoke the invitation to {name}', { name: 'Blair Fixture' })));
    await vi.waitFor(() => expect(questions()).toBe(2));
    expect(said.filter((words) => /Fixture|@/u.test(words))).toEqual([]);
  });

  it('resends and revokes a pending invitation', async () => {
    setPlatform(os);
    backend.rows = [{ id: 'inv-9', normalizedEmail: 'casey@example.org', fullName: 'Casey Fixture', chapterName: 'Tamarack Valley Campaign', status: 'pending', expiresAt: '2026-11-25T19:00:00Z', acceptedAt: null, revokedAt: null }];
    const screen = await open();
    await press(getExposed(screen.container, 'Resend the invitation to Casey Fixture'));
    await settle();
    expect(backend.requests.at(-1)?.body).toEqual({ action: 'resend', invitationId: 'inv-9' });
    expect(text(screen)).toContain('Invitation sent again.');
    await press(getExposed(screen.container, 'Revoke the invitation to Casey Fixture'));
    expect(text(screen)).toContain('Revoke this invitation?');
    expect(Alert.alert).not.toHaveBeenCalled();
    await press(getExposed(screen.container, 'Confirm revoking the invitation to Casey Fixture'));
    await settle();
    expect(backend.requests.at(-1)?.body).toEqual({ action: 'revoke', invitationId: 'inv-9' });
    expect(text(screen)).toContain('Invitation revoked.');
    expect(text(screen)).toContain('Revoked');
    expect(exposedNames(screen.container)).not.toContain('Revoke the invitation to Casey Fixture');
  });
});

const statusRow = (id: string, fullName: string, status: string, expiresAt: string): Row => ({
  id, normalizedEmail: `${id}@example.org`, fullName, chapterName: 'Tamarack Valley Campaign', status, expiresAt, acceptedAt: null, revokedAt: null,
});

describe.each<'ios' | 'android'>(['ios', 'android'])('invitation statuses on %s (review R-9235 R2)', (os) => {
  it('shows a failed delivery, an acceptance in progress and an expired link as the server sends them, with the website\'s actions', async () => {
    setPlatform(os);
    // A failed delivery clears the link and sets its expiry to the failure time.
    backend.rows = [
      statusRow('inv-failed', 'Dana Failed', 'delivery_failed', '2026-11-19T18:00:00Z'),
      statusRow('inv-accepting', 'Ari Accepting', 'accepting', '2026-11-25T19:00:00Z'),
      statusRow('inv-expired', 'Eli Expired', 'expired', '2026-11-12T19:00:00Z'),
    ];
    const screen = await open();
    expect(text(screen)).toContain('Delivery failed');
    expect(text(screen)).toContain('Being accepted');
    expect(text(screen)).toContain('Expired');
    expect(text(screen)).not.toContain('Pending');
    const names = exposedNames(screen.container);
    for (const name of ['Dana Failed', 'Eli Expired']) {
      expect(names).toContain(`Resend the invitation to ${name}`);
      expect(names).toContain(`Revoke the invitation to ${name}`);
    }
    expect(names).not.toContain('Resend the invitation to Ari Accepting');
    expect(names).not.toContain('Revoke the invitation to Ari Accepting');
    await press(getExposed(screen.container, 'Revoke the invitation to Dana Failed'));
    await press(getExposed(screen.container, 'Confirm revoking the invitation to Dana Failed'));
    await settle();
    expect(backend.requests.at(-1)?.body).toEqual({ action: 'revoke', invitationId: 'inv-failed' });
  });

  it('names those statuses in Spanish', async () => {
    setPlatform(os);
    backend.language = 'es';
    backend.rows = [statusRow('inv-failed', 'Dana Failed', 'delivery_failed', '2026-11-19T18:00:00Z'), statusRow('inv-accepting', 'Ari Accepting', 'accepting', '2026-11-25T19:00:00Z')];
    const screen = await open();
    expect(text(screen)).toContain('Falló la entrega');
    expect(text(screen)).toContain('En proceso de aceptación');
  });
});

describe.each<'ios' | 'android'>(['ios', 'android'])('a change belongs to the account that started it on %s (review R-9235 R1)', (os) => {
  it('sends nothing when another account is signed in by the time a send, resend or revoke would leave', async () => {
    setPlatform(os);
    backend.rows = [statusRow('inv-9', 'Casey Fixture', 'pending', '2026-11-25T19:00:00Z')];
    const screen = await open();
    backend.clientUser = 'second-officer';
    await invite(screen);
    await press(getExposed(screen.container, 'Resend the invitation to Casey Fixture'));
    await settle();
    await press(getExposed(screen.container, 'Revoke the invitation to Casey Fixture'));
    await press(getExposed(screen.container, 'Confirm revoking the invitation to Casey Fixture'));
    await settle();
    expect(backend.requests).toHaveLength(0);
    expect(text(screen)).toContain('Your session ended. Sign in again, then try again.');
    expect(field(screen, 'Full name').value).toBe('Robin Fixture');
  });

  it('dismisses an open Revoke confirmation synchronously when another account signs in', async () => {
    setPlatform(os);
    backend.rows = [statusRow('inv-9', 'Casey Fixture', 'pending', '2026-11-25T19:00:00Z')];
    const screen = await open();
    await press(getExposed(screen.container, 'Revoke the invitation to Casey Fixture'));
    expect(text(screen)).toContain('Revoke this invitation?');
    expect(exposedNames(screen.container)).toContain('Confirm revoking the invitation to Casey Fixture');
    expect(Alert.alert).not.toHaveBeenCalled();
    // Another officer signs in in place: the controlled confirmation and invitee details vanish immediately.
    backend.screenUser = 'second-officer';
    backend.clientUser = 'second-officer';
    let releaseSecond!: () => void;
    backend.holdNextList = new Promise<void>((resolve) => { releaseSecond = resolve; });
    await screen.rerender(h(ChapterInvitationsScreen, { title: 'Invitations' }));
    expect(text(screen)).not.toContain('Revoke this invitation?');
    expect(text(screen)).not.toContain('Casey Fixture');
    expect(exposedNames(screen.container)).not.toContain('Confirm revoking the invitation to Casey Fixture');
    releaseSecond();
    await settle();
    expect(backend.requests).toHaveLength(0);
  });
});

describe('invitation guards', () => {
  it.each<[string, number, string, string, string]>([
    ['a refused request', 400, 'request-unavailable',
      'The invitation service refused this request. Check the invitation details and try again.',
      'El servicio de invitaciones rechazó esta solicitud. Revisa los datos de la invitación e inténtalo de nuevo.'],
    ['a permission refusal', 403, 'not-permitted',
      'This account cannot invite workers to that campaign.',
      'Esta cuenta no puede invitar trabajadores a esa campaña.'],
    ['missing setup', 503, 'not-configured',
      'Invitation sending isn’t set up right now. Open Help and support.',
      'El envío de invitaciones no está configurado. Abre Ayuda y soporte.'],
    ['a recorded delivery failure', 502, 'delivery-unavailable',
      'The invitation was saved, but its email couldn’t be delivered. Reopen Invitations to resend it.',
      'Se guardó la invitación, pero no se pudo entregar el correo. Vuelve a abrir Invitaciones para reenviarla.'],
    ['an unconfirmed service outcome', 503, 'service-unavailable',
      'The invitation service couldn’t confirm the send. Reopen Invitations to check its status before trying again.',
      'El servicio no pudo confirmar el envío. Vuelve a abrir Invitaciones para comprobar el estado antes de intentarlo de nuevo.'],
  ])('explains %s on Send, speaks it, and keeps the draft in both languages', async (_cause, status, error, english, spanish) => {
    const queued = vi.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions');
    const direct = vi.spyOn(AccessibilityInfo, 'announceForAccessibility');
    backend.routeError = { status, error };
    for (const [language, expected] of [['en', english], ['es', spanish]] satisfies ['en' | 'es', string][]) {
      setPlatform(language === 'en' ? 'ios' : 'android');
      backend.language = language;
      backend.requests = [];
      const t = nativeUiText(language);
      const screen = await open();
      await type(field(screen, t('Full name')), 'Robin Fixture');
      await type(field(screen, t('Email')), 'robin.fixture@example.org');
      await press(getExposed(screen.container, t('Send invitation')));
      await settle();
      expect(screen.container.querySelector('[role="alert"]')?.textContent).toBe(expected);
      expect(creates()).toHaveLength(1);
      expect(field(screen, t('Full name')).value).toBe('Robin Fixture');
      expect(field(screen, t('Email')).value).toBe('robin.fixture@example.org');
      if (language === 'en') {
        await vi.waitFor(() => expect(queued).toHaveBeenCalledWith(expected, { queue: true }));
      } else {
        await vi.waitFor(() => expect(direct).toHaveBeenCalledWith(expected));
      }
      if (error === 'request-unavailable') {
        const spoke = language === 'en' ? queued : direct;
        spoke.mockClear();
        await press(getExposed(screen.container, t('Send invitation')));
        await settle();
        await vi.waitFor(() => expect(spoke.mock.calls.some((call: readonly unknown[]) => call[0] === expected)).toBe(true));
        expect(creates()).toHaveLength(2);
      }
      await screen.unmount();
      view = null;
      syncResumeDraftContext({ mode: 'signedOut', session: null, organizationID: null });
    }
  });

  it.each<['en' | 'es', string]>([
    ['en', 'No campaign is available to select for this invitation.'],
    ['es', 'No hay ninguna campaña disponible para esta invitación.'],
  ])('identifies the missing campaign in %s and retains the unsent form', async (language, message) => {
    backend.hasChapter = false;
    backend.language = language;
    const t = nativeUiText(language);
    const screen = await open();
    await type(field(screen, t('Full name')), 'Robin Fixture');
    await type(field(screen, t('Email')), 'robin.fixture@example.org');
    await press(getExposed(screen.container, t('Send invitation')));
    await settle();
    expect(screen.container.querySelector('[role="alert"]')?.textContent).toBe(message);
    expect(field(screen, t('Email')).value).toBe('robin.fixture@example.org');
    expect(backend.requests).toHaveLength(0);
  });

  it.each<['en' | 'es', 'resend' | 'revoke', number, string, string]>([
    ['en', 'resend', 400, 'request-unavailable', 'This invitation is unavailable to resend. Check the invitation list before trying again.'],
    ['es', 'revoke', 400, 'request-unavailable', 'Esta invitación no está disponible para revocarla. Revisa la lista de invitaciones antes de volver a intentarlo.'],
    ['en', 'revoke', 0, '', 'We could not confirm that the invitation was revoked. Check its status before trying again.'],
    ['es', 'resend', 0, '', 'No pudimos confirmar el reenvío de la invitación. Revisa su estado antes de volver a intentarlo.'],
    ['en', 'revoke', 503, 'service-unavailable', 'The invitation service is unavailable. Check the invitation’s status before trying to revoke it again.'],
    ['es', 'resend', 503, 'service-unavailable', 'El servicio de invitaciones no está disponible. Revisa el estado de la invitación antes de volver a reenviarla.'],
    ['es', 'revoke', 403, 'not-permitted', 'Tu cuenta no tiene permiso para revocar esta invitación.'],
    ['en', 'resend', 401, 'unauthenticated', 'Your session ended. Sign in again, then try again.'],
  ])('names the outcome of %s %s with HTTP status %s', async (language, action, status, error, message) => {
    backend.language = language;
    backend.rows = [statusRow('inv-9', 'Casey Fixture', 'pending', '2026-11-25T19:00:00Z')];
    backend.loseNextReply = status === 0;
    if (status !== 0) backend.routeError = { status, error };
    const t = nativeUiText(language);
    const label = t(action === 'resend' ? 'Resend the invitation to {name}' : 'Revoke the invitation to {name}', { name: 'Casey Fixture' });
    const screen = await open();
    await press(getExposed(screen.container, label));
    if (action === 'revoke') {
      await press(getExposed(screen.container, t('Confirm revoking the invitation to {name}', { name: 'Casey Fixture' })));
    }
    await settle();
    expect(screen.container.querySelector('[role="alert"]')?.textContent).toBe(message);
    expect(backend.requests.map(({ body }) => body)).toEqual([{ action, invitationId: 'inv-9' }]);
  });

  // Tooling ledger 1027 (1), #12243: a send that succeeds after
  // a revoke failed during it cleared that newer failure.
  it('keeps a revoke failure that happened while a send was running', async () => {
    backend.rows = [statusRow('inv-9', 'Casey Fixture', 'pending', '2026-11-25T19:00:00Z')];
    let release = () => {};
    backend.holdCreate = new Promise<void>((resolve) => { release = resolve; });
    const screen = await open();
    await type(field(screen, 'Full name'), 'Robin Fixture');
    await type(field(screen, 'Email'), 'robin.fixture@example.org');
    await press(getExposed(screen.container, 'Send invitation'));
    await settle();

    backend.failAction = { action: 'revoke', status: 503, error: 'service-unavailable' };
    await press(getExposed(screen.container, 'Revoke the invitation to Casey Fixture'));
    await press(getExposed(screen.container, 'Confirm revoking the invitation to Casey Fixture'));
    await settle();
    const failure = 'The invitation service is unavailable. Check the invitation’s status before trying to revoke it again.';
    expect(screen.container.querySelector('[role="alert"]')?.textContent).toBe(failure);

    release();
    await settle();
    expect(creates()).toHaveLength(1);
    expect(text(screen)).toContain('If that address can be invited, the invitation is on its way.');
    expect(screen.container.querySelector('[role="alert"]')?.textContent).toBe(failure);
  });

  it('names a missing name or a bad email and sends nothing', async () => {
    const screen = await open();
    await invite(screen, '', 'robin.fixture@example.org');
    expect(text(screen)).toContain('Add the name of the person you are inviting.');
    await invite(screen, 'Robin Fixture', 'not-an-address');
    expect(text(screen)).toContain('Check the name and email address, then try again.');
    expect(creates()).toHaveLength(0);
  });

  it('sends nothing when the backend has no trusted portal', async () => {
    backend.origin = null;
    const screen = await open();
    await invite(screen);
    expect(backend.requests).toHaveLength(0);
    expect(text(screen)).toContain('Invitation sending isn’t set up right now. Open Help and support.');
    expect(field(screen, 'Full name').disabled).toBe(false);
  });

  it.each<['en' | 'es', string, string]>([
    ['en', 'This organization has no campaigns yet', 'Workers are invited into a campaign. On the website, open Organization & campaigns under Admin and choose Add campaign.'],
    ['es', 'Esta organización todavía no tiene campañas', 'A los trabajadores se les invita a una campaña. En el sitio web, abre Organización y campañas en Admin y elige Añadir campaña.'],
  ])('guides an organization administrator to first-chapter setup after a refusal (%s)', async (language, heading, directions) => {
    backend.language = language;
    backend.orgAdmin = true;
    backend.hasChapter = false;
    backend.listFailure = { status: 403, error: { code: '42501', message: 'invitation not permitted' } };
    backend.loadOrganization.mockResolvedValue({ scope: 'organization', chapterID: null, chapters: [] });
    const screen = await open();
    const t = nativeUiText(language);
    expect(text(screen)).toContain(heading);
    expect(text(screen)).toContain(directions);
    expect(text(screen)).not.toContain(t('Your account doesn’t have access to this invitation list.'));
    expect(exposedNames(screen.container)).not.toContain(t('Send invitation'));
    expect(backend.requests).toHaveLength(0);

    backend.hasChapter = true;
    backend.listFailure = null;
    await press(getExposed(screen.container, t('Try again')));
    await settle();
    expect(text(screen)).not.toContain(heading);
    expect(getExposed(screen.container, t('Send invitation'))).toBeTruthy();
  });

  it.each<[string, MobileAdminScope | null]>([
    ['an organization with a campaign', { scope: 'organization', chapterID: null, chapters: [{ id: 'existing', name: 'Existing campaign' }] }],
    ['an empty campaign scope', { scope: 'chapter', chapterID: 'existing', chapters: [] }],
    ['an unconfirmed scope', null],
  ])('preserves the refusal when the follow-up proves %s', async (_label, scope) => {
    backend.orgAdmin = true;
    backend.hasChapter = false;
    backend.listFailure = { status: 403, error: { code: '42501', message: 'invitation not permitted' } };
    backend.loadOrganization.mockResolvedValue(scope);
    const screen = await open();
    expect(backend.loadOrganization).toHaveBeenCalledOnce();
    expect(text(screen)).toContain('Your account doesn’t have access to this invitation list.');
    expect(text(screen)).not.toContain('This organization has no campaigns yet');
  });

  it('keeps a failed service read distinct from campaign setup even for an organization administrator', async () => {
    backend.orgAdmin = true;
    backend.listFailure = { status: 503, error: { code: '42501', message: 'admin role required' } };
    backend.loadOrganization.mockResolvedValue({ scope: 'organization', chapterID: null, chapters: [] });
    const screen = await open();
    expect(backend.loadOrganization).not.toHaveBeenCalled();
    expect(text(screen)).toContain('The invitation service couldn’t answer. Try again.');
    expect(text(screen)).not.toContain('This organization has no campaigns yet');
  });

  it.each<[string, number, string, string, string, string]>([
    ['a lost connection', 0, '', 'TypeError: Network request failed',
      'Couldn’t reach the invitation service. Check your connection and try again.',
      'No se pudo conectar con el servicio de invitaciones. Revisa tu conexión e inténtalo de nuevo.'],
    ['a refused sign-in', 401, 'PGRST301', 'JWT expired',
      'Sign in again to view invitations.',
      'Vuelve a iniciar sesión para ver las invitaciones.'],
    ['a refused account', 403, '42501', 'admin role required',
      'Your account doesn’t have access to this invitation list.',
      'Tu cuenta no tiene acceso a esta lista de invitaciones.'],
    ['a refusal with no account reason', 403, 'unknown', 'Request forbidden',
      'The invitation service refused this request.',
      'El servicio de invitaciones rechazó esta solicitud.'],
    ['a server failure', 503, '42501', 'admin role required',
      'The invitation service couldn’t answer. Try again.',
      'El servicio de invitaciones no pudo responder. Inténtalo de nuevo.'],
    ['a rate limit', 429, 'unknown', 'Too many requests',
      'The invitation list received too many requests. Wait a moment, then try again.',
      'Hubo demasiadas solicitudes para ver las invitaciones. Espera un momento e inténtalo de nuevo.'],
    ['an unknown read error', 400, 'unknown', 'Unexpected failure',
      'Invitations didn’t load. Try again.',
      'No se cargaron las invitaciones. Inténtalo de nuevo.'],
  ])('names %s in English and Spanish and keeps the list retry available', async (_reason, status, code, message, english, spanish) => {
    setPlatform('android');
    const spoke = vi.spyOn(AccessibilityInfo, 'announceForAccessibility');
    backend.listFailure = { status, error: { code, message } };
    for (const [language, expected] of [['en', english], ['es', spanish]] satisfies ['en' | 'es', string][]) {
      backend.language = language;
      const screen = await open();
      expect(text(screen)).toContain(expected);
      expect(screen.container.querySelector('[role="alert"]')?.textContent).toBe(expected);
      await vi.waitFor(() => expect(spoke).toHaveBeenCalledWith(expected));
      expect(backend.requests).toHaveLength(0);
      expect(getExposed(screen.container, nativeUiText(language)('Try again'))).toBeDefined();
      await screen.unmount();
      view = null;
    }
  });

  it.each<['en' | 'es', string]>([
    ['en', 'The invitation list took too long to load. Try again.'],
    ['es', 'La lista de invitaciones tardó demasiado en cargar. Inténtalo de nuevo.'],
  ])('explains the timeout and then loads the list on retry in %s', async (language, expected) => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    backend.language = language;
    backend.listWaiting = true;
    const t = nativeUiText(language);
    const screen = await open();
    expect(text(screen)).toContain(t('Loading invitations'));
    await act(async () => { await vi.advanceTimersByTimeAsync(READ_DEADLINE_MS); });
    expect(text(screen)).toContain(expected);
    expect(screen.container.querySelector('[role="alert"]')?.textContent).toBe(expected);
    // Let the shared announcement queue flush before leaving the fake clock.
    await act(async () => { await vi.runOnlyPendingTimersAsync(); });
    backend.listWaiting = false;
    await press(getExposed(screen.container, t('Try again')));
    await settle();
    expect(text(screen)).toContain(t('Invite a worker'));
    expect(screen.container.querySelector('[role="alert"]')).toBeNull();
    await act(async () => { await vi.runOnlyPendingTimersAsync(); });
  });

  it('reads in Spanish and sends a Spanish invitation when chosen', async () => {
    backend.language = 'es';
    const screen = await open();
    const t = nativeUiText('es');
    expect(t('Invite a worker')).not.toBe('Invite a worker');
    expect(text(screen)).toContain(t('Invite a worker'));
    // The screen's title reads in Spanish too, never the raw English feature title.
    expect(text(screen)).not.toContain('Invitations');
    await type(field(screen, t('Full name')), 'Robin Fixture');
    await type(field(screen, t('Email')), 'robin.fixture@example.org');
    await press(getExposed(screen.container, t('Send invitation')));
    await settle();
    expect(creates()[0]?.body.locale).toBe('es');
  });

  it('is on the Campaign Administrator and Campaign chair lists and opens only for those hats', () => {
    expect(STAFF_HAT_FUNCTIONS.admin.some((row) => row.href === '/feature/chapter-invitations')).toBe(true);
    expect(STAFF_HAT_FUNCTIONS.vp.some((row) => row.href === '/feature/chapter-invitations')).toBe(true);
    expect(canOpenFeature('authenticated', 'chapter-invitations', ['admin'])).toBe(true);
    expect(canOpenFeature('authenticated', 'chapter-invitations', ['vp'])).toBe(true);
    expect(canOpenFeature('authenticated', 'chapter-invitations', ['steward'])).toBe(false);
    expect(canOpenFeature('authenticated', 'chapter-invitations', [])).toBe(false);
  });
});

// BUG-UNIONGROUND-PHONE-INVITATIONS-LIST-HOLDS-OTHER-CHAPTERS-20261125: the read
// lists every chapter an organization-wide President presides over; the list
// shows only the chapter in the form (the open one until another is picked),
// newest first, as the website's does.
const chapterRows = () => {
  backend.chapters = [
    { id: 'chapter-transport', name: 'Transportation & Facilities' },
    { id: 'chapter-fixture', name: 'Tamarack Valley Campaign' },
    { id: 'chapter-brightwater', name: 'Brightwater Health' },
  ];
  backend.memberships = backend.chapters.map((chapter) => ({
    chapterID: chapter.id,
    organizationID: 'org-fixture',
    name: chapter.name,
    selected: chapter.id === 'chapter-fixture',
    chapterRoles: ['admin'],
    organizationRoles: [],
  }));
  const row = (id: string, fullName: string, chapterId: string, status: string): Row => ({
    ...statusRow(id, fullName, status, '2026-11-25T19:00:00Z'), chapterId,
    chapterName: backend.chapters.find((chapter) => chapter.id === chapterId)?.name ?? '',
  });
  backend.rows = [
    row('inv-t1', 'Toni Transport', 'chapter-transport', 'expired'),
    row('inv-a1', 'Avery Accepted', 'chapter-fixture', 'accepted'),
    row('inv-b1', 'Blair Brightwater', 'chapter-brightwater', 'delivery_failed'),
    row('inv-a2', 'Ash Pending', 'chapter-fixture', 'pending'),
    row('inv-t2', 'Tate Transport', 'chapter-transport', 'delivery_failed'),
  ];
};
const names = ['Toni Transport', 'Avery Accepted', 'Blair Brightwater', 'Ash Pending', 'Tate Transport'];

// #12780 (ios-admin-013): the chapter choices carry a visible label, as
// Invitation language below them does.
it.each<['en' | 'es', string]>([['en', 'Campaign'], ['es', 'Campaña']])('labels the campaign choices for the invitation (%s)', async (language, label) => {
  backend.language = language;
  chapterRows();
  const screen = await open();
  const group = screen.container.querySelector(`[role="radiogroup"][aria-label="${label}"]`);
  expect(group).not.toBeNull();
  expect(group!.previousElementSibling?.textContent).toBe(label);
});

it.each<'en' | 'es'>(['en', 'es'])('opens older invitation history for the selected campaign after a failed read (%s)', async (language) => {
  backend.language = language;
  chapterRows();
  backend.rows.push(...Array.from({ length: 100 }, (_, index) => ({
    ...statusRow(`old-${index}`, `History row #${index + 1}#`, 'revoked', '2025-12-03T19:00:00Z'),
    chapterId: 'chapter-fixture', revokedAt: '2025-12-03T19:00:00Z',
  })));
  const t = nativeUiText(language);
  const label = language === 'es' ? 'Cargar invitaciones anteriores' : 'Load older invitations';
  const limit = language === 'es' ? 'El historial muestra hasta 100 invitaciones recientes por campaña.' : 'History shows up to 100 recent invitations per campaign.';
  const screen = await open();
  expect(text(screen)).toContain('History row #48#');
  expect(text(screen)).not.toContain('History row #49#');
  expect(text(screen)).not.toContain('Toni Transport');
  backend.listFailure = { status: 503, error: { code: 'unavailable', message: 'unavailable' } };
  await press(getExposed(screen.container, label));
  await settle();
  expect(text(screen)).toContain(t('The invitation service couldn’t answer. Try again.'));
  expect(text(screen)).toContain('History row #48#');
  backend.listFailure = null;
  await press(getExposed(screen.container, label));
  await settle();
  expect(text(screen)).toContain('History row #49#');
  expect(text(screen)).toContain('History row #98#');
  expect(text(screen)).toContain('2025');
  expect(text(screen)).not.toContain('History row #99#');
  expect(text(screen)).not.toContain('Toni Transport');
  expect(text(screen)).toContain(limit);
  expect(exposedNames(screen.container)).not.toContain(label);
  expect(backend.requests).toHaveLength(0);
});

it('discards an older invitation read that settles after another officer signs in', async () => {
  backend.rows = Array.from({ length: 51 }, (_, index) =>
    statusRow(`first-${index}`, `First officer row #${index + 1}#`, 'revoked', '2025-12-03T19:00:00Z'));
  const screen = await open();
  expect(text(screen)).toContain('First officer row #50#');
  let release!: () => void;
  backend.holdNextList = new Promise<void>((resolve) => { release = resolve; });
  await press(getExposed(screen.container, 'Load older invitations'));
  await settle();
  backend.screenUser = 'second-officer';
  backend.clientUser = 'second-officer';
  backend.rows = [statusRow('second', 'Second officer row', 'accepted', '2026-11-25T19:00:00Z')];
  await screen.rerender(h(ChapterInvitationsScreen, { title: 'Invitations' }));
  await settle();
  expect(text(screen)).toContain('Second officer row');
  expect(text(screen)).not.toContain('First officer row');
  await act(async () => { release(); });
  await settle();
  expect(text(screen)).toContain('Second officer row');
  expect(text(screen)).not.toContain('First officer row');
});
const shownNames = (screen: Rendered) => names.filter((name) => text(screen).includes(name))
  .sort((left, right) => text(screen).indexOf(left) - text(screen).indexOf(right));
// The count announcement speaks once the pick has settled for 450 ms.
// The pause of 450 ms, and then a turn of the shared announcement queue.
const settleAnnouncement = async () => {
  for (const pause of [500, 5]) await act(async () => { await new Promise((resolve) => { setTimeout(resolve, pause); }); });
};

describe.each<'en' | 'es'>(['en', 'es'])('the invitation list holds one campaign (%s)', (language) => {
  const say = (count: number, chapter: string) => nativeUiText(language)(count === 1 ? 'Showing {count} invitation for {chapter}.' : 'Showing {count} invitations for {chapter}.', { count, chapter });

  it('keeps the last send confirmation with its original campaign when the list changes', async () => {
    setPlatform(language === 'en' ? 'ios' : 'android');
    backend.language = language;
    chapterRows();
    const t = nativeUiText(language);
    const screen = await open();
    const confirmation = t('If that address can be invited, the invitation is on its way.');
    const send = async (name: string, email: string) => {
      await type(field(screen, t('Full name')), name);
      await type(field(screen, t('Email')), email);
      await press(getExposed(screen.container, t('Send invitation')));
      await settle();
    };

    await send('Robin Fixture', 'robin.fixture@example.org');
    expect(creates()[0]?.body.chapterId).toBe('chapter-fixture');
    expect(text(screen)).toContain(confirmation);

    await press(getExposed(screen.container, 'Transportation & Facilities'));
    await settle();
    expect(shownNames(screen)).toEqual(['Toni Transport', 'Tate Transport']);
    expect(text(screen)).toContain(confirmation);
    expect(text(screen)).toContain(t('Campaign: {chapter}', { chapter: 'Tamarack Valley Campaign' }));
    expect(creates()).toHaveLength(1);

    if (language === 'en') backend.routeError = { status: 400, error: 'request-unavailable' };
    else backend.loseNextReply = true;
    await send('Morgan Fixture', 'morgan.fixture@example.org');
    expect(creates()[1]?.body.chapterId).toBe('chapter-transport');
    const explanation = t(language === 'en'
      ? 'The invitation service refused this request. Check the invitation details and try again.'
      : unconfirmed);
    expect(text(screen)).toContain(explanation);
    expect(text(screen)).not.toContain(confirmation);
    expect(field(screen, t('Full name')).value).toBe('Morgan Fixture');
    expect(field(screen, t('Email')).value).toBe('morgan.fixture@example.org');
  });

  it('lists the open campaign, newest first, names it, and follows and announces the campaign picked', async () => {
    backend.language = language;
    chapterRows();
    // Through the shared queue: VoiceOver's queued call, or TalkBack's plain one.
    setPlatform(language === 'en' ? 'ios' : 'android');
    const announce = vi.fn<(words: string) => void>();
    const hear = (...words: unknown[]) => { announce(String(words[0])); };
    vi.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(hear);
    vi.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions').mockImplementation(hear);
    const screen = await open();
    expect(shownNames(screen)).toEqual(['Avery Accepted', 'Ash Pending']);
    expect(text(screen)).toContain(say(2, 'Tamarack Valley Campaign'));
    await settleAnnouncement();
    expect(announce).not.toHaveBeenCalled();
    await press(getExposed(screen.container, 'Transportation & Facilities'));
    await settle();
    expect(shownNames(screen)).toEqual(['Toni Transport', 'Tate Transport']);
    expect(text(screen)).toContain(say(2, 'Transportation & Facilities'));
    await settleAnnouncement();
    // The chapter's name is drawn, never said by itself.
    expect(announce).toHaveBeenLastCalledWith(say(2, nativeUiText(language)('this campaign')));
    await press(getExposed(screen.container, 'Brightwater Health'));
    await settle();
    await settleAnnouncement();
    expect(announce).toHaveBeenLastCalledWith(say(1, nativeUiText(language)('this campaign')));
    expect(announce).toHaveBeenCalledTimes(2);
  });

  // Tooling ledger 924 (a): an earlier resend or revoke result stayed above
  // the reloaded list after a new invitation was sent, where it read as the
  // result of that send.
  it('clears an earlier resend result when a new invitation is sent', async () => {
    backend.language = language;
    chapterRows();
    const t = nativeUiText(language);
    const screen = await open();
    const sent = t('Invitation sent again.');
    await press(getExposed(screen.container, t('Resend the invitation to {name}', { name: 'Ash Pending' })));
    await settle();
    expect(text(screen)).toContain(sent);

    await type(field(screen, t('Full name')), 'Robin Fixture');
    await type(field(screen, t('Email')), 'robin.fixture@example.org');
    await press(getExposed(screen.container, t('Send invitation')));
    await settle();
    expect(creates()).toHaveLength(1);
    expect(text(screen)).toContain(t('If that address can be invited, the invitation is on its way.'));
    expect(text(screen)).not.toContain(sent);
  });

  // Tooling ledger 924 (b): pressing the chapter already selected cleared the
  // message on screen, though nothing changed.
  it('keeps the message when the campaign already selected is pressed', async () => {
    backend.language = language;
    chapterRows();
    const t = nativeUiText(language);
    const screen = await open();
    await press(getExposed(screen.container, t('Send invitation')));
    await settle();
    const missing = t('Add the name of the person you are inviting.');
    expect(text(screen)).toContain(missing);

    await press(getExposed(screen.container, 'Tamarack Valley Campaign'));
    await settle();
    expect(text(screen)).toContain(missing);
    expect(creates()).toHaveLength(0);
  });

  it('shows a resend result only above its own campaign\'s list', async () => {
    backend.language = language;
    chapterRows();
    const screen = await open();
    const sent = nativeUiText(language)('Invitation sent again.');
    await press(getExposed(screen.container, nativeUiText(language)('Resend the invitation to {name}', { name: 'Ash Pending' })));
    await settle();
    expect(text(screen)).toContain(sent);
    await press(getExposed(screen.container, 'Transportation & Facilities'));
    await settle();
    expect(text(screen)).not.toContain(sent);
    await press(getExposed(screen.container, 'Tamarack Valley Campaign'));
    await settle();
    expect(text(screen)).toContain(sent);
  });

  it('names the campaign it lists when the picked campaign is no longer listed', async () => {
    setPlatform(language === 'en' ? 'ios' : 'android');
    backend.language = language;
    chapterRows();
    const queued = vi.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions');
    const direct = vi.spyOn(AccessibilityInfo, 'announceForAccessibility');
    const screen = await open();
    await press(getExposed(screen.container, 'Transportation & Facilities'));
    await settle();
    await type(field(screen, nativeUiText(language)('Full name')), 'Robin Fixture');
    await type(field(screen, nativeUiText(language)('Email')), 'robin.fixture@example.org');
    backend.chapters = backend.chapters.filter((chapter) => chapter.id !== 'chapter-transport');
    await press(getExposed(screen.container, nativeUiText(language)('Resend the invitation to {name}', { name: 'Toni Transport' })));
    await settle();
    const expected = language === 'es'
      ? 'La campaña seleccionada ya no aparece en la lista. Elige otra campaña para enviar esta invitación.'
      : 'The selected campaign is no longer listed. Choose another campaign to send this invitation.';
    expect(screen.container.querySelector('[role="alert"]')?.textContent).toBe(expected);
    if (language === 'en') await vi.waitFor(() => expect(queued).toHaveBeenCalledWith(expect.stringContaining(expected), { queue: true }));
    else await vi.waitFor(() => expect(direct).toHaveBeenCalledWith(expect.stringContaining(expected)));
    expect(field(screen, nativeUiText(language)('Full name')).value).toBe('Robin Fixture');
    await press(getExposed(screen.container, nativeUiText(language)('Send invitation')));
    expect(creates()).toHaveLength(0);
    expect(shownNames(screen)).toEqual(['Avery Accepted', 'Ash Pending']);
    expect(text(screen)).toContain(say(2, 'Tamarack Valley Campaign'));
    expect(text(screen)).not.toContain(nativeUiText(language)('Invitation sent again.'));
  });

  // #10049: a result stays with its chapter
  // even when the reload leaves the desk with one other chapter.
  it('does not draw a result above another campaign when the reload leaves one campaign', async () => {
    backend.language = language;
    chapterRows();
    const screen = await open();
    await press(getExposed(screen.container, 'Transportation & Facilities'));
    await settle();
    // The read then returns only that chapter and its rows.
    backend.chapters = backend.chapters.filter((chapter) => chapter.id === 'chapter-fixture');
    backend.rows = backend.rows.filter((row) => row.chapterId === 'chapter-fixture');
    await press(getExposed(screen.container, nativeUiText(language)('Resend the invitation to {name}', { name: 'Toni Transport' })));
    await settle();
    expect(shownNames(screen)).toEqual(['Avery Accepted', 'Ash Pending']);
    expect(text(screen)).not.toContain(nativeUiText(language)('Invitation sent again.'));
  });

  // Recovering a lost pick onto the one chapter left still names
  // it, and VoiceOver hears those words, never an empty announcement.
  it('names and announces the one campaign left when a lost pick is recovered', async () => {
    backend.language = language;
    chapterRows();
    // Through the shared queue: VoiceOver's queued call, or TalkBack's plain one.
    setPlatform(language === 'en' ? 'ios' : 'android');
    const announce = vi.fn<(words: string) => void>();
    const hear = (...words: unknown[]) => { announce(String(words[0])); };
    vi.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(hear);
    vi.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions').mockImplementation(hear);
    const screen = await open();
    await press(getExposed(screen.container, 'Transportation & Facilities'));
    await settle();
    await type(field(screen, nativeUiText(language)('Full name')), 'Robin Fixture');
    // The read then returns only that chapter and its rows.
    backend.chapters = backend.chapters.filter((chapter) => chapter.id === 'chapter-fixture');
    backend.rows = backend.rows.filter((row) => row.chapterId === 'chapter-fixture');
    await press(getExposed(screen.container, nativeUiText(language)('Resend the invitation to {name}', { name: 'Toni Transport' })));
    await settle();
    await settleAnnouncement();
    await press(getExposed(screen.container, 'Tamarack Valley Campaign'));
    await settle();
    expect(text(screen)).toContain(say(2, 'Tamarack Valley Campaign'));
    await settleAnnouncement();
    expect(announce).toHaveBeenLastCalledWith(say(2, nativeUiText(language)('this campaign')));
    expect(announce).not.toHaveBeenCalledWith('');
  });

  // The chapter buttons wait while a resend runs, so its
  // result arrives above the list it was started from and is seen.
  it('keeps the campaign while a resend runs, then shows its result above that campaign', async () => {
    backend.language = language;
    chapterRows();
    let release: () => void = () => undefined;
    backend.hold = new Promise<void>((resolve) => { release = resolve; });
    const screen = await open();
    await press(getExposed(screen.container, nativeUiText(language)('Resend the invitation to {name}', { name: 'Ash Pending' })));
    await press(getExposed(screen.container, 'Transportation & Facilities'));
    await settle();
    expect(shownNames(screen)).toEqual(['Avery Accepted', 'Ash Pending']);
    backend.hold = null;
    release();
    await settle();
    expect(text(screen)).toContain(nativeUiText(language)('Invitation sent again.'));
    await press(getExposed(screen.container, 'Transportation & Facilities'));
    await settle();
    expect(shownNames(screen)).toEqual(['Toni Transport', 'Tate Transport']);
  });
});

// #14087: the invitation desk receives raw rows from the bounded chapter read.
function invitationHistoryRow(id: string, email: string, status: string, createdAt: string, replacesId: string | null = null) {
  return { ...statusRow(id, 'River Fixture', status, '2026-11-05T00:00:00Z'),
    normalizedEmail: email, chapterId: 'chapter-fixture', replacesId, createdAt };
}

describe.each<'en' | 'es'>(['en', 'es'])('#14087 invitation history %s', (language) => {
  const es = language === 'es';
  const one = es ? 'Invitación anterior (1)' : 'Earlier invitation (1)';
  const two = es ? 'Invitaciones anteriores (2)' : 'Earlier invitations (2)';
  const why = es ? 'Se volvió a invitar después de que venciera el primer enlace' : 'Invited again after the first link expired';
  const disclosure = (screen: Rendered, label: string) => getExposed(screen.container, label + ', River Fixture');
  const first = invitationHistoryRow('a', 'old@example.test', 'expired', '2025-12-31T05:30:00Z');
  const latest = invitationHistoryRow('b', 'new@example.test', 'accepted', '2026-11-18T05:30:00Z', first.id);

  beforeEach(() => {
    backend.language = language;
    backend.groupClocks = {
      released: true, organization: { timeZone: 'America/Chicago' },
      chapters: [{ chapterId: 'chapter-fixture', timeZone: 'America/Los_Angeles' }],
      units: [], memberClock: { chapterId: 'chapter-fixture', timeZone: 'Asia/Kathmandu' },
    };
  });

  // #15601: a year after it ended, an invitation nobody accepted has no name and no address.
  it('names an old invitation without a name in the worker language, and offers nothing on it', async () => {
    backend.rows = [{ ...invitationHistoryRow('old', '', 'expired', '2025-11-01T05:30:00Z', null), fullName: 'Name removed' }];
    const screen = await open();
    expect(text(screen)).toContain(es ? 'Nombre eliminado' : 'Name removed');
    expect(text(screen)).not.toMatch(/@|Resend|Reenviar|Revoke|Revocar/);
  });

  // #15592: the database sends an empty address once the person deleted their account.
  it('names a deleted account in the worker language, with no address, in the row and its history', async () => {
    const gone = (id: string, createdAt: string, replacesId: string | null) => ({ ...invitationHistoryRow(id, '', 'accepted', createdAt, replacesId), fullName: 'Deleted account' });
    backend.rows = [gone('a', '2026-11-01T05:30:00Z', null), gone('b', '2026-11-18T05:30:00Z', 'a')];
    const screen = await open();
    const name = es ? 'Cuenta eliminada' : 'Deleted account';
    expect(text(screen)).toContain(name);
    if (es) expect(text(screen)).not.toContain('Deleted account');
    await press(getExposed(screen.container, `${one}, ${name}`));
    expect(text(screen)).not.toContain('@');
  });

  it('leads with the newest status, links a changed address and shows dated read-only history', async () => {
    backend.rows = [first, latest];
    const screen = await open();
    expect(text(screen)).toContain(nativeUiText(language)('invitation.status.accepted'));
    expect(text(screen)).not.toContain(first.normalizedEmail);
    expect(text(screen)).toContain(why);
    const button = disclosure(screen, one);
    expect(button.getAttribute('aria-expanded')).toBe('false');
    await press(button);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(text(screen)).toContain(first.normalizedEmail);
    expect(text(screen)).toContain(nativeUiText(language)('Expired'));
    expect(text(screen)).toContain(es ? '30 dic 2025, 9:30 p. m. PST' : 'Dec 30, 2025, 9:30 PM PST');
    expect(exposedNames(screen.container)).not.toContain(nativeUiText(language)('Resend the invitation to {name}', { name: 'River Fixture' }));
    expect(exposedNames(screen.container)).not.toContain(nativeUiText(language)('Revoke the invitation to {name}', { name: 'River Fixture' }));
    await press(button);
    expect(text(screen)).not.toContain(first.normalizedEmail);
    expect(backend.requests).toHaveLength(0);
  });

  it('folds normalized addresses but keeps same-name people and other campaigns independent', async () => {
    chapterRows();
    backend.rows = [
      { ...first, normalizedEmail: '  NEW@EXAMPLE.TEST ' }, { ...latest, replacesId: null },
      { ...latest, id: 'different', replacesId: null, normalizedEmail: 'different@example.test' },
      { ...latest, id: 'foreign', chapterId: 'chapter-transport', fullName: 'Other campaign' },
    ];
    const screen = await open();
    expect(text(screen)).toContain(nativeUiText(language)('Showing {count} invitations for {chapter}.',
      { count: 2, chapter: 'Tamarack Valley Campaign' }));
    expect(text(screen)).toContain('different@example.test');
    expect(text(screen)).not.toContain('Other campaign');
    await press(disclosure(screen, one));
    expect(text(screen)).toContain('NEW@EXAMPLE.TEST');
    await press(getExposed(screen.container, 'Transportation & Facilities'));
    expect(text(screen)).toContain('Other campaign');
    expect(text(screen)).not.toContain(one);
    expect(text(screen)).not.toContain('NEW@EXAMPLE.TEST');
    await press(getExposed(screen.container, 'Tamarack Valley Campaign'));
    expect(disclosure(screen, one).getAttribute('aria-expanded')).toBe('false');
  });

  it('orders a chain newest first, without guessing an expiry from a revoked first link', async () => {
    const middle = invitationHistoryRow('m', 'middle@example.test', 'revoked', '2026-05-01T10:00:00Z', first.id);
    backend.rows = [{ ...latest, replacesId: middle.id }, { ...first, status: 'revoked', createdAt: '' }, middle];
    const screen = await open();
    expect(text(screen)).not.toContain(why);
    await press(disclosure(screen, two));
    expect(text(screen).indexOf(middle.normalizedEmail)).toBeLessThan(text(screen).indexOf(first.normalizedEmail));
    expect(text(screen)).toContain(es ? 'Fecha de invitación no disponible' : 'Invitation date unavailable');
  });

  it('keeps Load older and the cap tied to raw invitation rows', async () => {
    backend.rows = [latest, ...Array.from({length: 99}, (_, i) => ({ ...first, id: 'earlier-' + i, normalizedEmail: latest.normalizedEmail }))];
    const screen = await open();
    expect(text(screen)).toContain(es ? 'Invitaciones anteriores (49)' : 'Earlier invitations (49)');
    await press(getExposed(screen.container, nativeUiText(language)('Load older invitations')));
    await settle();
    expect(text(screen)).toContain(es ? 'Invitaciones anteriores (99)' : 'Earlier invitations (99)');
    expect(text(screen)).toContain(nativeUiText(language)('History shows up to 100 recent invitations per campaign.'));
  });

  it.each<'resend' | 'revoke'>(['resend', 'revoke'])('keeps %s and its refusal on the current invitation', async action => {
    backend.rows = [first, { ...latest, status: 'pending', expiresAt: '2026-12-30T11:00:00Z' }];
    backend.failAction = { action, status: 403, error: 'not-permitted' };
    const screen = await open();
    await press(disclosure(screen, one));
    const label = nativeUiText(language)(action === 'resend' ? 'Resend the invitation to {name}' : 'Revoke the invitation to {name}', { name: 'River Fixture' });
    expect(exposedNames(screen.container).filter((item) => item === label)).toHaveLength(1);
    await press(getExposed(screen.container, label));
    if (action === 'revoke') {
      await press(getExposed(screen.container, nativeUiText(language)('Confirm revoking the invitation to {name}', { name: 'River Fixture' })));
    }
    await settle();
    expect(backend.requests.map((request) => request.body)).toEqual([{ action, invitationId: latest.id }]);
    const refusal = action === 'resend'
      ? (es ? 'Tu cuenta no tiene permiso para reenviar esta invitación.' : 'Your account does not have permission to resend this invitation.')
      : (es ? 'Tu cuenta no tiene permiso para revocar esta invitación.' : 'Your account does not have permission to revoke this invitation.');
    expect(text(screen)).toContain(refusal);
    expect(screen.container.querySelector('[role="alert"]')?.textContent).toContain(refusal);
  });
});


describe.each<'ios' | 'android'>(['ios', 'android'])('#14087 expansion on %s', platform => {
  beforeEach(() => {
    setPlatform(platform);
    backend.chapters = [north, south];
    backend.memberships = [north, south].map((chapter) => ({
      chapterID: chapter.id,
      organizationID: 'org-fixture',
      name: chapter.name,
      selected: chapter.id === north.id,
      chapterRoles: ['admin'],
      organizationRoles: [],
    }));
    backend.rows = chain();
  });
  async function expand(screen: Rendered) {
    await press(getExposed(screen.container, 'Load older invitations'));
    await settle();
  }
  const history = (screen: Rendered, count: number) => getExposed(screen.container,
    (count === 1 ? 'Earlier invitation (1)' : 'Earlier invitations (' + count + ')') + ', Person current');
  it('connects the previously hidden bridge once and leaves only its newest action', async () => {
    const screen = await open();
    await press(history(screen, 1));
    expect(exposedNames(screen.container)).toContain('Revoke the invitation to Person old');
    await expand(screen);
    expect(history(screen, 3).getAttribute('aria-expanded')).toBe('true');
    expect(text(screen).split('original@example.test')).toHaveLength(2);
    expect(text(screen)).toContain('middle@example.test');
    expect(exposedNames(screen.container)).not.toContain('Revoke the invitation to Person old');
    await press(getExposed(screen.container, 'Resend the invitation to Person current'));
    await settle();
    expect(backend.requests.map(r => r.body)).toEqual([{ action: 'resend', invitationId: 'current' }]);
  });

  it.each(['old', 'current'])('checks whether %s still leads its row before confirming revoke', async target => {
    const screen = await open();
    let release!: () => void;
    backend.holdNextList = new Promise<void>(resolve => { release = resolve; });
    await expand(screen);
    await press(getExposed(screen.container, 'Revoke the invitation to Person ' + target));
    expect(text(screen)).toContain('Revoke this invitation?');
    await act(async () => { release(); });
    await settle();
    expect(history(screen, 3)).toBeTruthy();
    if (target === 'old') {
      expect(text(screen)).not.toContain('Revoke this invitation?');
      expect(exposedNames(screen.container)).not.toContain('Confirm revoking the invitation to Person old');
    } else {
      await press(getExposed(screen.container, 'Confirm revoking the invitation to Person current'));
      await settle();
    }
    expect(backend.requests.map(r => r.body)).toEqual(target === 'old' ? [] : [{ action: 'revoke', invitationId: 'current' }]);
  });

  it('follows a campaign change during expansion and drops the open disclosure', async () => {
    const screen = await open();
    await press(history(screen, 1));
    let release!: () => void;
    backend.holdNextList = new Promise<void>(resolve => { release = resolve; });
    await expand(screen);
    await press(getExposed(screen.container, south.name));
    await act(async () => { release(); });
    await settle();
    expect(text(screen)).toContain('Person foreign');
    expect(text(screen)).not.toContain('Person current');
    expect(text(screen)).not.toContain('original@example.test');
    await press(getExposed(screen.container, north.name));
    expect(history(screen, 3).getAttribute('aria-expanded')).toBe('false');
  });

  it('replaces the open head when a different invitation leads the next page', async () => {
    const screen = await open();
    await press(history(screen, 1));
    backend.rows = [makeInvitation('replacement', 'accepted', 0, 'last', 'current'), ...chain()];
    await expand(screen);
    expect(text(screen)).toContain('Person replacement');
    expect(text(screen)).not.toContain('Person current');
    expect(getExposed(screen.container, 'Earlier invitations (4), Person replacement').getAttribute('aria-expanded')).toBe('false');
    expect(exposedNames(screen.container).filter(name => name.includes('the invitation to Person'))).toEqual([]);
  });

  it('shows a tied explicit replacement instead of the expired predecessor', async () => {
    backend.rows = [
      ...Array.from({ length: 49 }, (_, i) => makeInvitation('f' + i, 'accepted', i, 'filler')),
      makeInvitation('a', 'expired', 50), makeInvitation('b', 'accepted', 50, 'changed', 'a'),
    ];
    const screen = await open();
    expect(exposedNames(screen.container)).toContain('Resend the invitation to Person a');
    await expand(screen);
    expect(text(screen)).toContain('Person b');
    expect(exposedNames(screen.container)).not.toContain('Resend the invitation to Person a');
  });
});

describe('#14087 chapter changes on expansion', () => {
  it('does not silently revive the prior selection after it leaves the read', async () => {
    backend.chapters = [north, south];
    backend.memberships = [north, south].map((chapter) => ({
      chapterID: chapter.id,
      organizationID: 'org-fixture',
      name: chapter.name,
      selected: chapter.id === north.id,
      chapterRoles: ['admin'],
      organizationRoles: [],
    }));
    backend.rows = chain();
    const screen = await open();
    let release!: () => void;
    backend.holdNextList = new Promise<void>(resolve => { release = resolve; });
    backend.chapters = [north];
    backend.rows = chain().filter(row => row.chapterId === north.id);
    await press(getExposed(screen.container, 'Load older invitations'));
    await settle();
    await press(getExposed(screen.container, south.name));
    await type(field(screen, 'Full name'), 'Bound Draft');
    await type(field(screen, 'Email'), 'draft@example.test');
    await act(async () => { release(); });
    await settle();
    expect(text(screen)).toContain('Person current');
    expect(text(screen)).not.toContain('Person foreign');
    backend.chapters = [north, south];
    backend.rows = chain();
    await press(getExposed(screen.container, 'Resend the invitation to Person current'));
    await settle();
    expect(text(screen)).not.toContain('Person foreign');
    expect(text(screen)).toContain('Person current');
    expect(field(screen, 'Full name').value).toBe('Bound Draft');
    expect(field(screen, 'Email').value).toBe('draft@example.test');
    await press(getExposed(screen.container, 'Send invitation'));
    expect(creates()).toHaveLength(0);
    await press(getExposed(screen.container, south.name));
    expect(text(screen)).toContain('Person foreign');
    await press(getExposed(screen.container, 'Send invitation'));
    await settle();
    expect(creates()[0]?.body.chapterId).toBe(south.id);
  });
});

it('#14087 expansion uses the remaining listed chapter if the open one leaves the list', async () => {
  backend.chapters = [north, south];
  backend.memberships = [north, south].map((chapter) => ({
    chapterID: chapter.id,
    organizationID: 'org-fixture',
    name: chapter.name,
    selected: chapter.id === north.id,
    chapterRoles: ['admin'],
    organizationRoles: [],
  }));
  backend.rows = chain();
  const screen = await open();
  backend.chapters = [south];
  backend.rows = chain().filter(row => row.chapterId === south.id);
  await press(getExposed(screen.container, 'Load older invitations'));
  await settle();
  expect(text(screen)).not.toContain('Person current');
  expect(text(screen)).toContain('Person foreign');
});

describe('#14474 cross-chapter grant revocation and read refusals on ChapterInvitationsScreen', () => {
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
      chapterID: 'chapter-transport',
      organizationID: 'org-fixture',
      name: 'Transportation & Facilities',
      selected: false,
      pinned: false,
      lastSelectedAt: '2026-11-18T18:00:00Z',
      joinedAt: '2026-02-01T00:00:00Z',
      chapterRoles: chapterBRoles,
      organizationRoles: [] as string[],
    }]),
  ];

  const seedTwoChapters = () => {
    backend.chapters = [
      { id: 'chapter-fixture', name: 'Tamarack Valley Campaign' },
      { id: 'chapter-transport', name: 'Transportation & Facilities' },
    ];
    backend.rows = [
      { ...statusRow('inv-a1', 'Avery ChapterA', 'pending', '2026-11-25T19:00:00Z'), normalizedEmail: 'avery.a@example.org', chapterId: 'chapter-fixture', chapterName: 'Tamarack Valley Campaign' },
      { ...statusRow('inv-b1', 'Toni ChapterB', 'pending', '2026-11-25T19:00:00Z'), normalizedEmail: 'toni.b@example.org', chapterId: 'chapter-transport', chapterName: 'Transportation & Facilities' },
    ];
  };

  it.each<['grant-loss' | 'departure', string[] | null]>([
    ['grant-loss', []],
    ['departure', null],
  ])('clears non-selected campaign rows, held confirmation and late answer on %s with selected campaign unchanged', async (_kind, nextBRoles) => {
    backend.memberships = twoChapterMemberships(['admin']);
    seedTwoChapters();
    const screen = await open();
    await press(getExposed(screen.container, 'Transportation & Facilities'));
    await settle();
    expect(text(screen)).toContain('Toni ChapterB');
    expect(text(screen)).toContain('toni.b@example.org');
    expect(exposedNames(screen.container)).toContain('Revoke the invitation to Toni ChapterB');

    // Open the controlled Revoke confirmation for B (never presenting a native Alert.alert).
    await press(getExposed(screen.container, 'Revoke the invitation to Toni ChapterB'));
    expect(Alert.alert).not.toHaveBeenCalled();
    expect(text(screen)).toContain('Revoke this invitation?');
    expect(exposedNames(screen.container)).toContain('Confirm revoking the invitation to Toni ChapterB');

    // Start an in-flight list read carrying B's stale data (late answer) via Cancel + Resend, then reopen Revoke confirmation.
    await press(getExposed(screen.container, 'Cancel'));
    expect(text(screen)).not.toContain('Revoke this invitation?');
    let releaseLateB!: () => void;
    backend.holdNextList = new Promise<void>((resolve) => { releaseLateB = resolve; });
    await press(getExposed(screen.container, 'Resend the invitation to Toni ChapterB'));
    await settle();
    await press(getExposed(screen.container, 'Revoke the invitation to Toni ChapterB'));
    expect(text(screen)).toContain('Revoke this invitation?');

    // In-session refresh confirms chapter B lost its grant (or departed), while A stays selected.
    backend.memberships = twoChapterMemberships(nextBRoles);
    backend.chapters = [{ id: 'chapter-fixture', name: 'Tamarack Valley Campaign' }];
    backend.rows = [
      { ...statusRow('inv-a1', 'Avery ChapterA', 'pending', '2026-11-25T19:00:00Z'), normalizedEmail: 'avery.a@example.org', chapterId: 'chapter-fixture', chapterName: 'Tamarack Valley Campaign' },
    ];
    let releaseFreshA!: () => void;
    backend.holdNextList = new Promise<void>((resolve) => { releaseFreshA = resolve; });
    await screen.rerender(h(ChapterInvitationsScreen, { title: 'Invitations' }));

    // Synchronously cleared: B's rows, emails AND the open Revoke confirmation are all gone before the fresh read settles.
    expect(text(screen)).not.toContain('Revoke this invitation?');
    expect(text(screen)).not.toContain('Toni ChapterB');
    expect(text(screen)).not.toContain('toni.b@example.org');
    expect(exposedNames(screen.container)).not.toContain('Revoke the invitation to Toni ChapterB');
    expect(exposedNames(screen.container)).not.toContain('Confirm revoking the invitation to Toni ChapterB');

    // Late pre-revocation B response settles: must NOT repaint B or its confirmation.
    await act(async () => { releaseLateB(); });
    await settle();
    expect(text(screen)).not.toContain('Revoke this invitation?');
    expect(text(screen)).not.toContain('Toni ChapterB');
    expect(text(screen)).not.toContain('toni.b@example.org');

    // Fresh A-only response settles: A is shown, B stays gone.
    await act(async () => { releaseFreshA(); });
    await settle();
    expect(text(screen)).toContain('Avery ChapterA');
    expect(text(screen)).not.toContain('Toni ChapterB');
    expect(text(screen)).not.toContain('Transportation & Facilities');
  });

  it('preserves an in-progress draft without reloading on campaign reorder, pin or label changes alone', async () => {
    backend.memberships = twoChapterMemberships(['admin']);
    seedTwoChapters();
    const screen = await open();
    await press(getExposed(screen.container, 'Transportation & Facilities'));
    await settle();
    await type(field(screen, 'Full name'), 'Draft Person');
    await type(field(screen, 'Email'), 'draft.person@example.org');
    const callsBefore = backend.listCalls;

    // Reorder memberships, pin chapter B, rename labels and bump timestamps: grants unchanged.
    backend.memberships = [
      {
        chapterID: 'chapter-transport',
        organizationID: 'org-fixture',
        name: 'Transport Renamed',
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
    await screen.rerender(h(ChapterInvitationsScreen, { title: 'Invitations' }));
    await settle();

    expect(backend.listCalls).toBe(callsBefore);
    expect(field(screen, 'Full name').value).toBe('Draft Person');
    expect(field(screen, 'Email').value).toBe('draft.person@example.org');
    expect(text(screen)).toContain('Toni ChapterB');
  });

  it.each<['en' | 'es', number, string, string]>([
    ['en', 401, 'PGRST301', 'Sign in again to view invitations.'],
    ['es', 403, 'forbidden', 'El servicio de invitaciones rechazó esta solicitud.'],
    ['en', 403, '42501', 'Your account doesn’t have access to this invitation list.'],
  ])('clears held invitations immediately on a %s %s (%s) read refusal', async (language, status, code, expected) => {
    backend.language = language;
    backend.memberships = twoChapterMemberships(null);
    backend.chapters = [{ id: 'chapter-fixture', name: 'Tamarack Valley Campaign' }];
    backend.rows = [
      ...Array.from({ length: 50 }, (_, index) => ({
        ...statusRow(`inv-a-${index}`, index === 0 ? 'Avery ChapterA' : `Worker ${index}`, 'pending', '2026-11-25T19:00:00Z'),
        chapterId: 'chapter-fixture', chapterName: 'Tamarack Valley Campaign',
      })),
    ];
    const screen = await open();
    expect(text(screen)).toContain('Avery ChapterA');

    backend.listFailure = { status, error: { code, message: 'refused' } };
    await press(getExposed(screen.container, nativeUiText(language)('Load older invitations')));
    await settle();

    expect(text(screen)).not.toContain('Avery ChapterA');
    expect(text(screen)).toContain(expected);
  });

  it('withholds a server-returned campaign absent from published memberships and clears all held rows on membership sync refusal', async () => {
    // Published memberships show only A with admin; B has no chapter grant.
    backend.memberships = twoChapterMemberships([]);
    seedTwoChapters();
    let syncRefusal: ((error: unknown) => void) | undefined;
    backend.refreshChapterMemberships.mockImplementation(async (options) => {
      syncRefusal = options?.onRefusal;
    });

    const screen = await open();
    // Server returned both A and B, but B is withheld while A loads.
    expect(text(screen)).toContain('Avery ChapterA');
    expect(text(screen)).not.toContain('Toni ChapterB');
    expect(text(screen)).not.toContain('Transportation & Facilities');
    expect(backend.refreshChapterMemberships).toHaveBeenCalledTimes(1);

    // A later confirmed membership refusal (revoked session, even post-deadline via onRefusal) clears A too.
    expect(syncRefusal).toBeTypeOf('function');
    await act(async () => {
      syncRefusal?.({ code: '42501', status: 403, message: 'member session required' });
    });
    await settle();

    expect(text(screen)).not.toContain('Avery ChapterA');
    expect(text(screen)).toContain('Your account doesn’t have access to this invitation list.');
  });

  it('clears non-member campaign invitations when organization grant drops and on post-deadline 403/42501 refusal', async () => {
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
    seedTwoChapters();
    const screen = await open();
    // Org admin can open non-member chapter B.
    await press(getExposed(screen.container, 'Transportation & Facilities'));
    await settle();
    expect(text(screen)).toContain('Toni ChapterB');

    // In-session refresh reports organizationRoles dropped on memberships while selected chapter A remains admin.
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
    backend.chapters = [{ id: 'chapter-fixture', name: 'Tamarack Valley Campaign' }];
    backend.rows = [
      { ...statusRow('inv-a1', 'Avery ChapterA', 'pending', '2026-11-25T19:00:00Z'), normalizedEmail: 'avery.a@example.org', chapterId: 'chapter-fixture', chapterName: 'Tamarack Valley Campaign' },
    ];
    await screen.rerender(h(ChapterInvitationsScreen, { title: 'Invitations' }));
    await settle();
    expect(text(screen)).not.toContain('Toni ChapterB');
    expect(text(screen)).toContain('Avery ChapterA');

    // Session restriction immediately conceals held rows.
    backend.sessionRestricted = true;
    await screen.rerender(h(ChapterInvitationsScreen, { title: 'Invitations' }));
    expect(text(screen)).not.toContain('Avery ChapterA');
  });

  it('clears held invitations when an underlying read refuses with 42501 after the read deadline', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-19T19:00:00Z'));
    backend.memberships = twoChapterMemberships(null);
    backend.chapters = [{ id: 'chapter-fixture', name: 'Tamarack Valley Campaign' }];
    backend.rows = Array.from({ length: 50 }, (_, index) => ({
      ...statusRow(`inv-a-${index}`, index === 0 ? 'Avery ChapterA' : `Worker ${index}`, 'pending', '2026-11-25T19:00:00Z'),
      chapterId: 'chapter-fixture', chapterName: 'Tamarack Valley Campaign',
    }));
    const screen = await open();
    expect(text(screen)).toContain('Avery ChapterA');

    let releaseRefusal!: () => void;
    backend.holdNextList = new Promise<void>((resolve) => { releaseRefusal = resolve; });
    backend.listFailure = { status: 403, error: { code: '42501', message: 'member session required' } };
    await press(getExposed(screen.container, 'Load older invitations'));
    await act(async () => { await vi.advanceTimersByTimeAsync(READ_DEADLINE_MS + 50); });
    await settle();
    // Deadline alone keeps loaded data retryable.
    expect(text(screen)).toContain('Avery ChapterA');

    // Underlying RPC then answers 42501 after the deadline -> clears held invitations immediately.
    await act(async () => { releaseRefusal(); });
    await settle();
    expect(text(screen)).not.toContain('Avery ChapterA');
    expect(text(screen)).toContain('Your account doesn’t have access to this invitation list.');
  });

  it('dismisses an open controlled Revoke confirmation synchronously on read refusal in English and Spanish', async () => {
    const languages: readonly ('en' | 'es')[] = ['en', 'es'];
    for (const language of languages) {
      backend.language = language;
      backend.memberships = twoChapterMemberships(null);
      backend.chapters = [{ id: 'chapter-fixture', name: 'Tamarack Valley Campaign' }];
      backend.rows = Array.from({ length: 50 }, (_, index) => ({
        ...statusRow(`inv-a-${index}`, index === 0 ? 'Avery ChapterA' : `Worker ${index}`, 'pending', '2026-11-25T19:00:00Z'),
        chapterId: 'chapter-fixture', chapterName: 'Tamarack Valley Campaign',
      }));
      const t = nativeUiText(language);
      const screen = await open();
      await press(getExposed(screen.container, t('Revoke the invitation to {name}', { name: 'Avery ChapterA' })));
      expect(text(screen)).toContain(t('Revoke this invitation?'));
      expect(Alert.alert).not.toHaveBeenCalled();

      backend.listFailure = { status: 403, error: { code: '42501', message: 'member session required' } };
      await press(getExposed(screen.container, t('Load older invitations')));
      await settle();

      expect(text(screen)).not.toContain(t('Revoke this invitation?'));
      expect(text(screen)).not.toContain('Avery ChapterA');
      expect(text(screen)).toContain(t('Your account doesn’t have access to this invitation list.'));
      await screen.unmount();
      view = null;
      backend.listFailure = null;
      syncResumeDraftContext({ mode: 'signedOut', session: null, organizationID: null });
    }
  });
});


// BUG-UNIONGROUND-PRESIDENT-INVITATIONS-LIST-ADVISED-CHAPTERS-20261221 (#15250):
// the read also lists what the caller reaches as an Advisor. A President keeps
// only plain-member invitations of the chapters they preside over, with
// Resend and Revoke on those rows alone; an Admin keeps every row of a chapter
// they administer.
describe.each<'ios' | 'android'>(['ios', 'android'])('#15250 a President who is also an Advisor on %s', (platform) => {
  const presided = { id: 'chapter-presided', name: 'Presided Campaign' };
  const administered = { id: 'chapter-admin', name: 'Administered Campaign' };
  const advised = { id: 'chapter-advised', name: 'Advised Campaign' };
  const pending = (id: string, chapter: { id: string; name: string }, initialRole: string | null, kind = 'provision'): Row => ({
    id, normalizedEmail: `${id}@example.org`, fullName: `Person ${id}`, chapterId: chapter.id, chapterName: chapter.name,
    status: 'pending', expiresAt: '2026-11-25T19:00:00Z', acceptedAt: null, revokedAt: null, kind, initialRole,
  });
  const membership = (chapter: { id: string; name: string }, role: string, selected: boolean) => ({
    chapterID: chapter.id, organizationID: 'org-fixture', name: chapter.name, selected, chapterRoles: [role], organizationRoles: ['advisor'],
  });
  beforeEach(() => {
    setPlatform(platform);
    backend.hasChapter = false;
    backend.organizationRoles = ['advisor'];
    backend.memberships = [membership(presided, 'vp', true)];
    backend.rows = [
      pending('p-member', presided, null), pending('p-steward', presided, 'steward'),
      pending('p-reactivation', presided, null, 'reactivation'), pending('x-member', advised, null),
    ];
  });

  for (const flagged of [true, false]) {
    it(`keeps a presided campaign's plain-member rows and their actions only (${flagged ? 'with' : 'without'} the presides flag)`, async () => {
      backend.chapters = [
        { ...presided, grantsAccess: false, ...(flagged ? { presides: true } : {}) },
        { ...advised, grantsAccess: false, ...(flagged ? { presides: false } : {}) },
      ];
      const screen = await open();
      expect(text(screen)).toContain('Person p-member');
      for (const hidden of ['Person p-steward', 'Person p-reactivation', 'Person x-member', 'Advised Campaign']) expect(text(screen)).not.toContain(hidden);
      const names = exposedNames(screen.container);
      expect(names).not.toContain('Resend the invitation to Person p-steward');
      expect(names).not.toContain('Revoke the invitation to Person p-reactivation');
      await press(getExposed(screen.container, 'Resend the invitation to Person p-member'));
      await settle();
      expect(backend.requests.at(-1)?.body).toEqual({ action: 'resend', invitationId: 'p-member' });
      await press(getExposed(screen.container, 'Revoke the invitation to Person p-member'));
      await press(getExposed(screen.container, 'Confirm revoking the invitation to Person p-member'));
      await settle();
      expect(backend.requests.at(-1)?.body).toEqual({ action: 'revoke', invitationId: 'p-member' });
      expect(backend.requests.map((request) => request.body.invitationId)).not.toContain('p-steward');
    });
  }

  it.each([40, 0])('pages a full campaign read even when only %i worker invitations survive the role filter', async (members) => {
    backend.memberships = [membership(presided, 'vp', true), membership(administered, 'admin', false)];
    backend.chapters = [
      { ...presided, grantsAccess: false, presides: true },
      { ...administered, grantsAccess: true, presides: false },
    ];
    const history = (id: string, role: string | null) => ({
      ...pending(id, presided, role), status: 'revoked', revokedAt: '2025-12-03T19:00:00Z',
    });
    backend.rows = [
      ...Array.from({ length: 50 }, (_, index) =>
        index < members ? history(`member-${index}`, null) : history(`role-${index}`, 'steward')),
      history('older-member', null),
      ...Array.from({ length: 49 }, (_, index) => history(`role-older-${index}`, 'advisor')),
      pending('another-chapter', administered, null),
    ];
    const screen = await open();
    const label = 'Load older invitations';
    expect(text(screen)).toContain(`Showing ${members} invitations for Presided Campaign.`);
    expect(text(screen)).not.toContain('Person role-');
    expect(text(screen)).not.toContain('Person older-member');
    await press(getExposed(screen.container, administered.name));
    expect(exposedNames(screen.container)).not.toContain(label);
    await press(getExposed(screen.container, presided.name));
    await press(getExposed(screen.container, label));
    await settle();
    expect(text(screen)).toContain('Person older-member');
    expect(text(screen)).toContain('History shows up to 100 recent invitations per campaign.');
    expect(text(screen)).not.toContain('Person role-');
    expect(text(screen)).not.toContain('Person another-chapter');
    expect(exposedNames(screen.container)).not.toContain(label);
  });

  it('keeps every row of a campaign the caller administers', async () => {
    backend.memberships = [membership(administered, 'admin', true)];
    backend.chapters = [{ ...administered, grantsAccess: true, presides: false }];
    backend.rows = [pending('a-steward', administered, 'steward'), pending('a-reactivation', administered, null, 'reactivation')];
    const screen = await open();
    expect(text(screen)).toContain('Person a-steward');
    expect(text(screen)).toContain('Person a-reactivation');
    await press(getExposed(screen.container, 'Resend the invitation to Person a-steward'));
    await settle();
    expect(backend.requests.at(-1)?.body).toEqual({ action: 'resend', invitationId: 'a-steward' });
  });

  it('opens Invite people to this campaign on the tapped campaign over an idle retained campaign pick, and labels a typed draft for another campaign (#16328)', async () => {
    const birch = { id: 'birch', name: 'Birch', grantsAccess: true, grantableRoles: ['advisor'] };
    const cedar = { id: 'cedar', name: 'Cedar', grantsAccess: true, grantableRoles: ['advisor'] };
    backend.organizationRoles = ['advisor'];
    backend.chapters = [
      { id: 'chapter-fixture', name: 'Tamarack Valley Campaign', grantsAccess: true, grantableRoles: ['advisor'] },
      birch,
      cedar,
    ];
    backend.rows = [];
    // First visit: pick Birch and send an invitation, leaving an idle retained pick for Birch.
    view = await render(h(ChapterInvitationsScreen, { title: 'Invite people', advisor: { organizationWide: true, chapterId: null } }));
    await settle();
    await press(getExposed(view.container, 'Campaign: Tamarack Valley Campaign'));
    await press(getExposed(view.container, 'Birch'));
    await invite(view, 'Birch Person', 'birch.person@example.org');
    expect(creates().at(-1)?.body).toMatchObject({ chapterId: 'birch' });
    await view.unmount();

    // Second visit: "Invite people to this chapter" for Cedar overrides the idle Birch pick.
    const v1 = `${platform}-inv-v1`;
    const v2 = `${platform}-inv-v2`;
    const v3 = `${platform}-inv-v3`;
    const v4 = `${platform}-inv-v4`;
    const v5 = `${platform}-inv-v5`;
    const v6 = `${platform}-inv-v6`;
    view = await render(h(ChapterInvitationsScreen, { title: 'Invite people', advisor: { organizationWide: true, chapterId: null }, initialChapter: 'cedar', initialChapterVisit: v1 }));
    await settle();
    await invite(view, 'Cedar Person', 'cedar.person@example.org');
    expect(creates().at(-1)?.body).toMatchObject({ chapterId: 'cedar' });
    // Manual pick of Birch + starting role on Cedar's link survives an unmount/remount of the same visit (foreground resume).
    await press(getExposed(view.container, 'Campaign: Cedar'));
    await press(getExposed(view.container, 'Birch'));
    await press(getExposed(view.container, 'Starting role: Worker'));
    await press(getExposed(view.container, 'Advisor'));
    await view.unmount();

    view = await render(h(ChapterInvitationsScreen, { title: 'Invite people', advisor: { organizationWide: true, chapterId: null }, initialChapter: 'cedar', initialChapterVisit: v1 }));
    await settle();
    expect(getExposed(view.container, 'Campaign: Birch')).toBeTruthy();
    expect(getExposed(view.container, 'Starting role: Advisor')).toBeTruthy();
    // Sending to Birch and then foreground-resuming the SAME visit keeps Birch selected for the next invitation.
    await invite(view, 'Birch Again', 'birch.again@example.org');
    expect(creates().at(-1)?.body).toMatchObject({ chapterId: 'birch' });
    await view.unmount();

    view = await render(h(ChapterInvitationsScreen, { title: 'Invite people', advisor: { organizationWide: true, chapterId: null }, initialChapter: 'cedar', initialChapterVisit: v1 }));
    await settle();
    expect(getExposed(view.container, 'Campaign: Birch')).toBeTruthy();
    await view.unmount();

    // A brand-new tap on Cedar's link (new visit id) resets the idle Birch pick and opens Cedar.
    view = await render(h(ChapterInvitationsScreen, { title: 'Invite people', advisor: { organizationWide: true, chapterId: null }, initialChapter: 'cedar', initialChapterVisit: v2 }));
    await settle();
    expect(getExposed(view.container, 'Campaign: Cedar')).toBeTruthy();
    await view.unmount();

    // Third visit: type a draft for Birch without sending, then open Cedar (new visit id) -> keep Birch draft and name Birch.
    view = await render(h(ChapterInvitationsScreen, { title: 'Invite people', advisor: { organizationWide: true, chapterId: null }, initialChapter: 'birch', initialChapterVisit: v3 }));
    await settle();
    await type(field(view, 'Full name'), 'Unsent Birch');
    await view.unmount();

    view = await render(h(ChapterInvitationsScreen, { title: 'Invite people', advisor: { organizationWide: true, chapterId: null }, initialChapter: 'cedar', initialChapterVisit: v4 }));
    await settle();
    expect(field(view, 'Full name').value).toBe('Unsent Birch');
    expect(text(view)).toContain('Your unsent invitation draft is for Birch.');
    // While the keyboard is up it stands beside Send.
    await focusField(field(view, 'Full name'));
    await liftLeavesCovered();
    expect(keyboardActionDock(view.container)?.textContent).toContain('Your unsent invitation draft is for Birch.');
    await blurField(field(view, 'Full name'));
    await view.unmount();

    // Fourth visit: an unconfirmed send for Birch shows neutral chapter wording (not "unsent") when opened on Cedar.
    backend.loseNextReply = true;
    view = await render(h(ChapterInvitationsScreen, { title: 'Invite people', advisor: { organizationWide: true, chapterId: null }, initialChapter: 'birch', initialChapterVisit: v5 }));
    await settle();
    await type(field(view, 'Email'), 'unconfirmed.birch@example.org');
    await press(getExposed(view.container, 'Send invitation'));
    await settle();
    expect(text(view)).toContain(unconfirmed);
    await view.unmount();

    view = await render(h(ChapterInvitationsScreen, { title: 'Invite people', advisor: { organizationWide: true, chapterId: null }, initialChapter: 'cedar', initialChapterVisit: v6 }));
    await settle();
    expect(text(view)).toContain('Campaign: Birch');
    expect(text(view)).not.toContain('Your unsent invitation draft is for Birch.');
  });
});
