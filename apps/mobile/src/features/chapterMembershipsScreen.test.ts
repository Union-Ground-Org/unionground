// @vitest-environment jsdom
import { act, createElement as h, type ReactNode } from 'react';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MobileAdminScope, MobileChapterUnit, MobileDirectoryMember } from '../lib/chapterAdministration';
import { READ_DEADLINE_MS } from '../lib/readDeadline';
import type { MobileDirectoryPage } from '../services/supabase';
import { liveRegionOf } from '../testing/liveRegion';
import { AccessibilityInfo, Alert, Dimensions, getExposed, press, render, setPlatform, type, type Rendered } from '../testing/reactNativeStandIn';
import { membershipRpcFailure } from '../lib/chapterAdministration';
import { chapterMembershipCopy } from '../lib/chapterAdministrationCopy';
import { stubSessionWriter } from '../testing/stubSessionWriter';
import palette from '../theme/palette.json';
import { ChapterMembershipsScreen } from './ChapterMembershipsScreen';

const port = vi.hoisted(() => ({
  language: 'en' as 'en' | 'es',
  savedLanguage: undefined as 'en' | 'es' | undefined,
  session: { user: { id: 'admin-a' }, access_token: undefined as string | undefined },
  configurationRead: vi.fn(),
  loadScope: vi.fn<() => Promise<MobileAdminScope | null>>(),
  loadUnits: vi.fn<() => Promise<MobileChapterUnit[]>>(),
  searchDirectory: vi.fn<() => Promise<MobileDirectoryPage>>(),
  setRole: undefined as (() => Promise<void>) | undefined,
  rpc: vi.fn(),
  held: vi.fn(),
}));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
  SafeAreaView: ({ children }: { children?: ReactNode }) => h('div', null, children),
}));
vi.mock('react-native-screens/experimental', () => ({ ScrollViewMarker: () => null }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
const contacts = vi.hoisted(() => ({
  push: vi.fn(),
  share: vi.fn<() => Promise<unknown>>(),
  ask: vi.fn<(writer: unknown, language: string, key: string) => Promise<string>>(),
}));
vi.mock('expo-router', () => ({ useRouter: () => ({ push: contacts.push }) }));
vi.mock('../components/TopChrome', () => ({ TopRamp: () => null }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../state/AppProvider', () => ({
  useApp: () => ({
    mode: 'authenticated', session: port.session, organizationID: 'org-a',
    captureAccountSessionGuard: () => () => true,
    chapterRoles: [], organizationRoles: ['admin'],
    memberLanguage: port.savedLanguage,
    dashboard: { member: { id: 'admin-a', chapterID: 'chapter-a', language: port.language } },
  }),
}));
vi.mock('../services/supabase', () => ({
  captureSessionWriter: () => stubSessionWriter(() => ({
    // The chosen person's chapters are read beside the calls a test queues.
    rpc: (name: string, params: unknown) => (name === 'get_member_chapter_memberships_for_admin' ? port.held : port.rpc)(name, params),
  })),
  createCapturedSessionRpcClient: () => ({ rpc: port.configurationRead }),
  loadMobileAdminChapterScope: port.loadScope,
  loadMobileChapterUnits: port.loadUnits,
  loadMobileStewardUnitAssignment: async () => null,
  searchMobileAdminMemberDirectory: port.searchDirectory,
  setMobileChapterRole: async () => { if (port.setRole) return port.setRole(); throw membershipRpcFailure({ code: '42501', hint: 'admin-approval-required' }, 'chapter-role-refused'); },
}));
vi.mock('../services/haptics', () => ({ haptics: { select: vi.fn(), success: vi.fn() } }));
vi.mock('../services/memberDirectoryExport', () => ({ DIRECTORY_EXPORT_LIMIT: 5000, shareMemberDirectory: contacts.share, requestDirectoryExport: contacts.ask }));
vi.mock('./NativeUnitSettings', () => ({ NativeUnitSettingsEditor: () => null }));
vi.mock('./ActingOfficers', () => ({ ActingOfficers: () => null }));
vi.mock('../components/BottomSheet', () => import('../testing/bottomSheetStandIn'));

const scope: MobileAdminScope = {
  scope: 'organization',
  chapterID: null,
  chapters: [{ id: 'chapter-a', name: 'Tamarack Transit' }],
};
let mountedView: Rendered | undefined;
afterEach(async () => {
  await mountedView?.unmount();
  // Flush the shared announcement queue's scheduled callback before the
  // deadline tests discard their fake timers, even for cancelled messages.
  if (vi.isFakeTimers()) await vi.runOnlyPendingTimersAsync();
  mountedView = undefined;
  setPlatform('ios');
  port.language = 'en';
  port.savedLanguage = undefined;
  port.session = { user: { id: 'admin-a' }, access_token: undefined };
  port.configurationRead.mockReset();
  port.loadScope.mockReset();
  port.loadUnits.mockReset();
  port.searchDirectory.mockReset();
  port.setRole = undefined;
  port.rpc.mockReset();
  port.held.mockReset();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it.each<['en' | 'es', string, string, string, string]>([
  ['en', 'This organization has no campaigns yet', 'On the website, open Organization & campaigns under Admin and choose Add campaign.', 'Find a worker by name', 'Confirm time zone'],
  ['es', 'Esta organización todavía no tiene campañas', 'En el sitio web, abre Organización y campañas en Admin y elige Añadir campaña.', 'Buscar a un trabajador por nombre', 'Confirmar zona horaria'],
])('explains first campaign setup and keeps organization time zone confirmation (%s)', async (language, title, directions, search, confirmZone) => {
  port.savedLanguage = language;
  port.loadScope.mockResolvedValue({ ...scope, chapters: [] });
  port.rpc.mockResolvedValue({ data: {
    released: true,
    organization: { timeZone: 'America/Chicago', confirmed: false, canChange: true },
    chapters: [],
    units: [],
  }, error: null });
  const view = await render(h(ChapterMembershipsScreen));
  mountedView = view;
  await vi.waitFor(() => expect(getExposed(view.container, confirmZone)).toBeTruthy());
  expect(view.container.textContent).toContain(title);
  expect(view.container.textContent).toContain(directions);
  expect(() => getExposed(view.container, search)).toThrow(/Nothing exposed/);
  expect(port.searchDirectory).not.toHaveBeenCalled();
  expect(port.rpc).toHaveBeenCalledExactlyOnceWith('get_group_time_zones', {});
});

it('does not infer that the organization has no campaigns from an empty campaign scope', async () => {
  port.loadScope.mockResolvedValue({ scope: 'chapter', chapterID: 'chapter-a', chapters: [] });
  mountedView = await render(h(ChapterMembershipsScreen));
  const { container } = mountedView;
  expect(container.textContent).toContain('No campaign is inside your Admin scope.');
  expect(container.textContent).not.toContain('This organization has no campaigns yet');
});

// #12816 (ios-admin-239, ios-admin-021): the Member card was a heading over two
// disabled buttons. It says what to do first, and both buttons carry that reason.
it.each<['en' | 'es', string, string, string]>([
  ['en', 'Choose a worker above and a campaign to grant or revoke a membership.', 'Grant membership', 'Revoke membership'],
  ['es', 'Elige un trabajador arriba y una campaña para otorgar o revocar una membresía.', 'Otorgar membresía', 'Revocar membresía'],
])('tells the administrator to choose a worker first (%s)', async (language, hint, grant, revoke) => {
  port.savedLanguage = language;
  port.loadScope.mockResolvedValue({ ...scope, chapters: [{ id: 'chapter-a', name: 'Campaign Transit' }] });
  port.loadUnits.mockResolvedValue([]);
  mountedView = await render(h(ChapterMembershipsScreen));
  const { container } = mountedView;
  await vi.waitFor(() => expect(container.textContent).toContain(hint));
  for (const label of [grant, revoke]) {
    expect(getExposed(container, label).getAttribute('aria-description')).toBe(hint);
  }
});

it.each<['en' | 'es', string, string, string, string]>([
  ['en', 'Branch memberships', 'Branch: Campaign Transit', 'Same as the branch (Pacific/Honolulu)', 'A unit or depot'],
  ['es', 'Afiliaciones a campañas', 'Campaña: Campaign Transit', 'Igual que la campaña (Pacific/Honolulu)', 'Una unidad o lugar de trabajo'],
])('uses the scoped English terms and preserves group names and Spanish (%s)', async (language, title, picker, inherit, worksite) => {
  port.savedLanguage = language;
  port.session = { user: { id: 'admin-a' }, access_token: `chapter-memberships-${language}` };
  port.configurationRead.mockResolvedValue({ data: { organizationId: 'org-a', labelOverrides: {
    'term.chapter': 'Branch', 'term.worksite': 'Depot',
  } }, error: null });
  port.loadScope.mockResolvedValue({ ...scope, chapters: [{ id: 'chapter-a', name: 'Campaign Transit' }] });
  port.loadUnits.mockResolvedValue([]);
  port.rpc.mockResolvedValue({ data: {
    released: true,
    organization: { timeZone: 'America/Chicago', confirmed: true, canChange: true },
    chapters: [{ chapterId: 'chapter-a', name: 'Campaign Transit', ownTimeZone: 'Pacific/Honolulu', timeZone: 'Pacific/Honolulu', canChange: true }],
    units: [{ unitId: 'shop', chapterId: 'chapter-a', name: 'Depot One', ownTimeZone: null, timeZone: 'Pacific/Honolulu' }],
  }, error: null });
  mountedView = await render(h(ChapterMembershipsScreen));
  const { container } = mountedView;
  await vi.waitFor(() => expect(container.textContent).toContain(inherit));
  expect(container.textContent).toContain(title);
  expect(container.textContent).toContain(worksite);
  expect(container.textContent).toContain('Campaign Transit');
  expect(getExposed(container, picker).getAttribute('aria-selected')).toBe('true');
  // Both languages read the approval switch. Absent stays held.
  expect(port.configurationRead).toHaveBeenCalledExactlyOnceWith('get_member_organization_configuration');
  expect(port.rpc).not.toHaveBeenCalledWith('list_admin_approval_requests', expect.anything());
});

it.each<['en' | 'es', string, string, string]>([
  ['en', 'Find a worker by name', 'Search workers', 'No worker matched that search.'],
  ['es', 'Buscar a un trabajador por nombre', 'Buscar trabajadores', 'Ningún trabajador coincide con esa búsqueda.'],
])('shows an empty result only after a successful directory search in saved language %s', async (language, input, search, empty) => {
  port.savedLanguage = language;
  port.language = language === 'es' ? 'en' : 'es';
  port.loadScope.mockResolvedValue(scope);
  port.loadUnits.mockResolvedValue([]);
  let finish!: (page: MobileDirectoryPage) => void;
  port.searchDirectory.mockReturnValue(new Promise<MobileDirectoryPage>((resolvePage) => { finish = resolvePage; }));
  const view = await render(h(ChapterMembershipsScreen));
  mountedView = view;
  expect(view.container.textContent).not.toContain(empty);
  await type(getExposed(view.container, input), 'No match');
  expect(view.container.textContent).not.toContain(empty);
  await press(getExposed(view.container, search));
  expect(port.searchDirectory).toHaveBeenCalledExactlyOnceWith('No match', null);
  expect(view.container.textContent).not.toContain(empty);
  await act(async () => { finish({ members: [], nextCursor: null, truncated: false }); });
  expect(view.container.textContent).toContain(empty);
});

it('shows a search error without an empty result when the directory rejects the search', async () => {
  port.loadScope.mockResolvedValue(scope);
  port.loadUnits.mockResolvedValue([]);
  port.searchDirectory.mockRejectedValueOnce(new Error('Directory search denied'));
  const view = await render(h(ChapterMembershipsScreen));
  mountedView = view;
  await type(getExposed(view.container, 'Find a worker by name'), 'Alex');
  await press(getExposed(view.container, 'Search workers'));
  expect(port.searchDirectory).toHaveBeenCalledExactlyOnceWith('Alex', null);
  expect(view.container.textContent).toContain('The worker directory could not be searched through your current authorization.');
  expect(view.container.textContent).not.toContain('No worker matched that search.');
});

it.each<['en' | 'es', string, string, string, string]>([
  ['en', 'Your Admin scope could not be confirmed through this campaign.', 'Try again', 'Find a worker by name', 'No campaign is inside your Admin scope.'],
  ['es', 'No se pudo confirmar tu alcance de administración en esta campaña.', 'Reintentar', 'Buscar a un trabajador por nombre', 'Ninguna campaña está dentro de tu alcance de administración.'],
])('announces a failed campaign check and retries it in %s', async (language, warning, retry, search, empty) => {
  port.language = language;
  port.loadScope.mockRejectedValueOnce(new Error('offline')).mockResolvedValue(scope);
  port.loadUnits.mockResolvedValue([]);
  const announce = vi.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions');
  const view = await render(h(ChapterMembershipsScreen));
  mountedView = view;
  expect(view.container.textContent).toContain(warning);
  expect(view.container.textContent).not.toContain(empty);
  const button = getExposed(view.container, retry);
  await vi.waitFor(() => expect(announce).toHaveBeenCalledWith(warning, { queue: true }));
  await press(button);
  expect(port.loadScope).toHaveBeenCalledTimes(2);
  expect(port.loadUnits).toHaveBeenCalledOnce();
  expect(view.container.textContent).not.toContain(warning);
  expect(getExposed(view.container, search)).toBeTruthy();
});

it('ends a hung campaign check and discards its result after a successful retry', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  let finishFirst!: (value: MobileAdminScope) => void;
  const first = new Promise<MobileAdminScope>((resolve) => { finishFirst = resolve; });
  port.loadScope.mockReturnValueOnce(first).mockResolvedValue(scope);
  port.loadUnits.mockResolvedValue([]);
  const view = await render(h(ChapterMembershipsScreen));
  mountedView = view;
  expect(view.container.textContent).toContain('Checking your Admin scope');
  await act(async () => { await vi.advanceTimersByTimeAsync(READ_DEADLINE_MS); });
  await press(getExposed(view.container, 'Try again'));
  expect(port.loadScope).toHaveBeenCalledTimes(2);
  await act(async () => { finishFirst({ ...scope, chapters: [{ id: 'late', name: 'Late campaign' }] }); });
  expect(view.container.textContent).not.toContain('Late campaign');
  expect(port.loadUnits).toHaveBeenCalledExactlyOnceWith('chapter-a');
});

it('keeps the scope warning when a timed-out read answers before retry', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  let finishRead!: (value: MobileAdminScope) => void;
  const pending = new Promise<MobileAdminScope>((resolveRead) => { finishRead = resolveRead; });
  port.loadScope.mockReturnValueOnce(pending);
  const view = await render(h(ChapterMembershipsScreen));
  mountedView = view;
  await act(async () => { await vi.advanceTimersByTimeAsync(READ_DEADLINE_MS); });
  const retry = getExposed(view.container, 'Try again');
  await act(async () => { finishRead(scope); });
  expect(view.container.textContent).toContain('Your Admin scope could not be confirmed through this campaign.');
  expect(getExposed(view.container, 'Try again')).toBe(retry);
  expect(port.loadScope).toHaveBeenCalledTimes(1);
  expect(port.loadUnits).not.toHaveBeenCalled();
});

// Seen on a phone, Dec 24, 2026: the first chapter of the list stood chosen, not
// the Admin's own, so one press changed the wrong chapter.
it('chooses no campaign for an administrator of several, and waits for one', async () => {
  port.loadScope.mockResolvedValue({ ...scope, chapters: [{ id: 'chapter-z', name: 'Alder Falls' }, ...scope.chapters] });
  port.loadUnits.mockResolvedValue([]);
  port.searchDirectory.mockResolvedValue({ members: [
    { userID: 'member-b', fullName: 'Bea Soto', chapterID: 'chapter-a', chapterName: 'Tamarack Transit', roles: [] },
  ], nextCursor: null, truncated: false });
  mountedView = await render(h(ChapterMembershipsScreen));
  const { container } = mountedView;
  await press(getExposed(container, 'Search workers'));
  await press(getExposed(container, 'Worker: Bea Soto'));
  for (const name of ['Alder Falls', 'Tamarack Transit']) expect(getExposed(container, `Campaign: ${name}`).getAttribute('aria-selected')).not.toBe('true');
  expect(getExposed(container, 'Grant membership').getAttribute('aria-disabled')).toBe('true');
  expect(port.loadUnits).not.toHaveBeenCalled();
  expect(container.textContent).not.toMatch(/Loading units/iu);
  await press(getExposed(container, 'Campaign: Alder Falls'));
  expect(getExposed(container, 'Grant membership').getAttribute('aria-disabled')).not.toBe('true');
});

// #15873: Grant membership was offered for a chapter the person belongs to.
it.each<['en' | 'es', string, string, string, string, string]>([
  ['en', 'Search workers', 'Worker: Bea Soto', 'Campaign', 'Grant membership', 'Grant membership is off: Bea Soto is already a worker of Campaign North.'],
  ['es', 'Buscar trabajadores', 'Trabajador: Bea Soto', 'Campaña', 'Otorgar membresía', 'Otorgar membresía no está disponible: Bea Soto ya es trabajador de Campaign North.'],
])('says when the chosen person already belongs to the campaign, home or not (%s)', async (language, search, member, chapter, grant, reason) => {
  port.savedLanguage = language;
  port.loadScope.mockResolvedValue({ ...scope, chapters: [
    { id: 'chapter-n', name: 'Campaign North' }, { id: 'chapter-z', name: 'Alder Falls' }, ...scope.chapters,
  ] });
  port.loadUnits.mockResolvedValue([]);
  port.searchDirectory.mockResolvedValue({ members: [
    { userID: 'member-b', fullName: 'Bea Soto', chapterID: 'chapter-a', chapterName: 'Tamarack Transit', roles: [] },
  ], nextCursor: null, truncated: false });
  port.held.mockResolvedValue({ data: { userId: 'member-b', scope: 'organization', chapters: [
    { chapterId: 'chapter-a', home: true, lastChapter: false, roles: [] }, { chapterId: 'chapter-n', home: false, lastChapter: false, roles: [] },
  ] } });
  mountedView = await render(h(ChapterMembershipsScreen));
  const { container } = mountedView;
  await press(getExposed(container, search));
  await press(getExposed(container, member));
  expect(port.held).toHaveBeenCalledExactlyOnceWith('get_member_chapter_memberships_for_admin', { p_user_id: 'member-b' });
  await press(getExposed(container, `${chapter}: Campaign North`));
  await vi.waitFor(() => expect(container.textContent).toContain(reason));
  expect(getExposed(container, grant).getAttribute('aria-disabled')).toBe('true');
  expect(getExposed(container, grant).getAttribute('aria-description')).toBe(reason);
  await press(getExposed(container, `${chapter}: Alder Falls`));
  expect(getExposed(container, grant).getAttribute('aria-disabled')).not.toBe('true');
  expect(container.textContent).not.toContain(reason);
});

it('falls back to the home campaign when the membership read fails', async () => {
  port.loadScope.mockResolvedValue({ ...scope, chapters: [{ id: 'chapter-z', name: 'Alder Falls' }, ...scope.chapters] });
  port.loadUnits.mockResolvedValue([]);
  port.searchDirectory.mockResolvedValue({ members: [
    { userID: 'member-b', fullName: 'Bea Soto', chapterID: 'chapter-a', chapterName: 'Tamarack Transit', roles: [] },
  ], nextCursor: null, truncated: false });
  port.held.mockResolvedValue({ data: null, error: { code: '42501' } });
  mountedView = await render(h(ChapterMembershipsScreen));
  const { container } = mountedView;
  await press(getExposed(container, 'Search workers'));
  await press(getExposed(container, 'Worker: Bea Soto'));
  await press(getExposed(container, 'Campaign: Tamarack Transit'));
  expect(getExposed(container, 'Grant membership').getAttribute('aria-disabled')).toBe('true');
  await press(getExposed(container, 'Campaign: Alder Falls'));
  expect(getExposed(container, 'Grant membership').getAttribute('aria-disabled')).not.toBe('true');
});

// Seen on an iPhone, Dec 24, 2026: a Secretary's page said "roles none", on the
// list an Admin is sent to when a role change could not be confirmed.
it.each<['en' | 'es', string, string, string]>([
  ['en', 'Search workers', 'Worker', 'roles Secretary, Treasurer, Records only, Roster officer, Campaign chair, Night lead'],
  ['es', 'Buscar trabajadores', 'Trabajador', 'Secretario/a, Tesorero/a, Solo registros, Encargado/a de la lista, Presidencia de campaña, Night lead'],
])('names every role a person holds, campaign offices included (%s)', async (language, search, member, words) => {
  port.savedLanguage = language;
  port.loadScope.mockResolvedValue(scope);
  port.loadUnits.mockResolvedValue([]);
  port.searchDirectory.mockResolvedValue({ members: [
    { userID: 'member-b', fullName: 'Bea Soto', chapterID: 'chapter-a', chapterName: 'Tamarack Transit', roles: ['secretary', 'treasurer', 'records', 'roster', 'vp', 'night_lead'] },
  ], nextCursor: null, truncated: false });
  mountedView = await render(h(ChapterMembershipsScreen));
  const { container } = mountedView;
  await press(getExposed(container, search));
  await press(getExposed(container, `${member}: Bea Soto`));
  expect(container.textContent?.replaceAll('\u2060', '')).toContain(words);
});

describe('where the answer to a press stands', () => {
  const twoChapters = { ...scope, chapters: [{ id: 'chapter-z', name: 'Alder Falls' }, ...scope.chapters] };
  const found = { members: [
    { userID: 'member-b', fullName: 'Bea Soto', chapterID: 'chapter-a', chapterName: 'Tamarack Transit', roles: ['coordinator'] },
  ], nextCursor: null, truncated: false };
  async function open() {
    port.loadScope.mockResolvedValue(twoChapters);
    port.loadUnits.mockResolvedValue([]);
    port.searchDirectory.mockResolvedValue(found);
    mountedView = await render(h(ChapterMembershipsScreen));
    const { container } = mountedView;
    await press(getExposed(container, 'Search workers'));
    await press(getExposed(container, 'Worker: Bea Soto'));
    await press(getExposed(container, 'Campaign: Tamarack Transit'));
    await press(getExposed(container, 'Campaign role: Campaign lead'));
    return container;
  }
  async function change(container: HTMLElement, label: 'Grant role' | 'Remove role') {
    await press(getExposed(container, label));
    await press(getExposed(container.querySelector('[role="dialog"]')!, label));
  }
  // The words, once, right after the button that was pressed.
  function expectBeside(container: HTMLElement, label: string, words: string) {
    const all = container.textContent ?? '';
    expect(all.split(words)).toHaveLength(2);
    const range = document.createRange();
    range.setStartBefore(container);
    range.setEndAfter(getExposed(container, label));
    const before = range.toString().length;
    expect(all.indexOf(words)).toBeGreaterThanOrEqual(before);
    expect(all.indexOf(words) - before).toBeLessThan(40);
  }

  it.each<['Grant role' | 'Remove role', string]>([
    ['Grant role', 'Role granted to Bea Soto in this campaign.'],
    ['Remove role', 'Role removed from Bea Soto in this campaign.'],
  ])('confirms %s under that button, and forgets it when another campaign is chosen', async (label, words) => {
    const container = await open();
    port.setRole = async () => undefined;
    const announce = vi.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions');
    await change(container, label);
    expectBeside(container, label, words);
    // The name is drawn, never said: not by the queue, and not by a live region.
    const spoken = () => announce.mock.calls.map((call) => String((call as unknown[])[0]));
    await vi.waitFor(() => expect(spoken().some((said) => said.includes(words.replace('Bea Soto', 'this person')))).toBe(true));
    expect(spoken().filter((said) => said.includes('Bea'))).toEqual([]);
    const line = [...container.querySelectorAll('*')].filter((element) => element.textContent === words).pop();
    expect(liveRegionOf(line) ?? liveRegionOf(line?.parentElement)).toBeUndefined();
    await press(getExposed(container, 'Campaign: Alder Falls'));
    expect(container.textContent).not.toContain(words);
  });

  it.each<['en' | 'es', 'grantRole' | 'revokeRole']>([['en', 'grantRole'], ['en', 'revokeRole'], ['es', 'grantRole'], ['es', 'revokeRole']])('asks about a role in a sheet that names the person, and says it without the name (%s, %s)', async (language, action) => {
    port.savedLanguage = language;
    const copy = chapterMembershipCopy[language];
    port.loadScope.mockResolvedValue(twoChapters);
    port.loadUnits.mockResolvedValue([]);
    port.searchDirectory.mockResolvedValue(found);
    port.setRole = vi.fn(async () => undefined);
    const system = vi.spyOn(Alert, 'alert');
    const announce = vi.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions');
    mountedView = await render(h(ChapterMembershipsScreen));
    const { container } = mountedView;
    const [search, member, chapter, role] = language === 'en' ? ['Search workers', 'Worker', 'Campaign', 'Campaign role'] : ['Buscar trabajadores', 'Trabajador', 'Campaña', 'Función en la campaña'];
    await press(getExposed(container, search!));
    await press(getExposed(container, `${member}: Bea Soto`));
    await press(getExposed(container, `${chapter}: Tamarack Transit`));
    const roleName = copy.roleNames.coordinator!;
    await press(getExposed(container, `${role}: ${roleName}`));
    announce.mockClear();
    await press(getExposed(container, copy[action]));
    const sheet = container.querySelector('[role="dialog"]')!;
    expect(sheet.getAttribute('aria-label')).toBe(copy[action]);
    // Without the invisible joiner that keeps a word with a slash on one line.
    const drawn = sheet.textContent!.replaceAll('\u2060', '');
    expect(drawn).toContain(copy.confirmRoleTitle('Bea Soto', roleName, action === 'grantRole'));
    expect(drawn).toContain(copy.confirmRoleBody(roleName, action === 'grantRole'));
    const spoken = () => announce.mock.calls.map((call) => String((call as unknown[])[0]));
    const plain = copy.confirmRoleTitle(language === 'en' ? 'this person' : 'esta persona', roleName, action === 'grantRole');
    await vi.waitFor(() => expect(spoken().some((words) => words.includes(plain) && words.includes(copy.confirmRoleBody(roleName, action === 'grantRole')))).toBe(true));
    expect(spoken().filter((words) => words.includes('Bea'))).toEqual([]);
    expect(system).not.toHaveBeenCalled();
    // Cancel changes nothing; the confirm button does.
    await press(getExposed(sheet, copy.cancel));
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(port.setRole).not.toHaveBeenCalled();
    await press(getExposed(container, copy[action]));
    await press(getExposed(container.querySelector('[role="dialog"]')!, copy[action]));
    expect(port.setRole).toHaveBeenCalledTimes(1);
  });

  it('asks before removing a membership without saying whose', async () => {
    const container = await open();
    const announce = vi.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions');
    await press(getExposed(container, chapterMembershipCopy.en.revokeMembership));
    expect(container.textContent).toContain('Revoke Bea Soto from this campaign?');
    const spoken = () => announce.mock.calls.map((call) => String((call as unknown[])[0]));
    await vi.waitFor(() => expect(spoken().some((said) => said.includes('Revoke this person from this campaign?'))).toBe(true));
    expect(spoken().filter((said) => said.includes('Bea'))).toEqual([]);
  });

  it('forgets the answer when another role is chosen, since it names none', async () => {
    const container = await open();
    port.setRole = async () => undefined;
    await change(container, 'Grant role');
    await press(getExposed(container, 'Campaign role: Admin'));
    expect(container.textContent).not.toContain('Role granted to Bea Soto');
  });

  it('says under Load more that the list goes no further, not under the last button pressed', async () => {
    const container = await open();
    port.searchDirectory.mockResolvedValue({ ...found, nextCursor: { name: 'Bea Soto', id: 'member-b' }, truncated: true });
    await press(getExposed(container, 'Search workers'));
    const more = chapterMembershipCopy.en.loadMore;
    for (let page = 1; page < 10; page += 1) await press(getExposed(container, more));
    await press(getExposed(container, 'Worker: Bea Soto'));
    port.setRole = async () => undefined;
    await change(container, 'Grant role');
    await press(getExposed(container, more));
    expectBeside(container, more, chapterMembershipCopy.en.directoryLimit);
  });

  it.each<'en' | 'es'>(['en', 'es'])('points up to the roles and memberships, which stand above the buttons (%s)', (language) => {
    const { roleUnconfirmed, membershipUnconfirmed } = chapterMembershipCopy[language];
    for (const say of [roleUnconfirmed, membershipUnconfirmed]) expect(say('Bea')).toMatch(language === 'es' ? /arriba antes/ : /above before/);
  });

  it('says a refused or unconfirmed change under the button', async () => {
    const container = await open();
    port.setRole = async () => { throw membershipRpcFailure({ code: '22023' }, 'chapter-role-refused'); };
    await change(container, 'Grant role');
    expectBeside(container, 'Grant role', chapterMembershipCopy.en.roleError);
    port.setRole = async () => { throw membershipRpcFailure(null, 'chapter-role-refused'); };
    await change(container, 'Remove role');
    expectBeside(container, 'Remove role', chapterMembershipCopy.en.roleUnconfirmed('Bea Soto'));
    expect(container.textContent).not.toContain(chapterMembershipCopy.en.roleError);
  });

  it('offers the refresh there too when the directory cannot be read again', async () => {
    const container = await open();
    port.setRole = async () => undefined;
    port.searchDirectory.mockRejectedValueOnce(new Error('offline'));
    await change(container, 'Remove role');
    const { refresh, staleDirectory } = chapterMembershipCopy.en;
    const position = getExposed(container, 'Remove role').compareDocumentPosition(getExposed(container, refresh));
    expect(position & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await press(getExposed(container, refresh));
    expect(container.textContent).not.toContain(staleDirectory);
    expect(getExposed(container, 'Remove role').getAttribute('aria-disabled')).not.toBe('true');
  });
});

describe('organization directory role changes', () => {
  const person = (userID: string, fullName: string): MobileDirectoryMember => ({
    userID, fullName, chapterID: 'chapter-a', chapterName: 'Tamarack Transit', roles: ['steward', 'coordinator'],
  });
  const members = [person('member-a', 'Alex'), person('member-b', 'Bea'), person('member-c', 'Cam')];
  const plan = {
    organizationId: 'org-a', userId: 'member-b', fingerprint: 'old', sessions: 2, organizationRoles: ['admin'],
    chapterRoles: [], stewardUnits: [], regions: [], budgetOffices: [], caseAccess: [], leadershipClaims: [],
    handoffs: [], staleCases: [], staleCoverage: [], blocked: [],
    invitations: [{ chapterId: 'chapter-a', invitationId: 'invite', fullName: 'Lee', initialRole: null, action: 'keep' }],
    cases: [{ chapterId: 'chapter-a', caseId: 'case', reference: 'G-3', steward: true, coordinator: true }],
    tasks: [{ chapterId: 'chapter-a', taskId: 'task', title: 'Call' }],
    coverage: [{ chapterId: 'chapter-a', memberUserId: 'member-a', memberName: 'Alex' }],
  };
  async function directory() {
    port.loadScope.mockResolvedValue(scope);
    port.loadUnits.mockResolvedValue([]);
    port.searchDirectory.mockResolvedValue({ members, nextCursor: null, truncated: false });
    mountedView = await render(h(ChapterMembershipsScreen));
    const { container } = mountedView;
    const get = (name: string | RegExp) => getExposed(container, name);
    const tap = (name: string | RegExp) => press(get(name));
    await tap(port.savedLanguage === 'es' ? 'Buscar trabajadores' : 'Search workers');
    port.rpc.mockReset();
    return { container, get, tap };
  }

  // Seen on a phone, Dec 24, 2026: every place, change and role had the filled
  // green of a chosen button. The shared Button fills a chosen secondary itself.
  it('fills only the chosen place, change and role', () => {
    const source = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), 'DirectoryRoleTools.tsx'), 'utf8');
    const choices = source.match(/<Button\b[^>]*?selected=/gsu) ?? [];
    expect(choices).toHaveLength(4);
    for (const choice of choices) expect(choice).toContain('variant="secondary"');
  });

  // #15873: Whole organization stood chosen before anyone chose it.
  it.each<['en' | 'es', string, RegExp, string, string, string, string]>([
    ['en', 'Change roles', /^Select Bea/, 'Whole organization', 'Advisor', 'Preview changes', 'Choose where first: the whole organization or one campaign.'],
    ['es', 'Cambiar roles', /^Seleccionar a Bea/, 'Toda la organización', 'Asesor/a', 'Revisar cambios', 'Elige primero el ámbito: toda la organización o una campaña.'],
  ])('starts Change roles with no place chosen and asks for one (%s)', async (language, start, bea, organization, role, preview, reason) => {
    port.savedLanguage = language;
    const { tap, get, container } = await directory();
    await tap(start);
    await tap(bea);
    for (const place of [organization, 'Tamarack Transit']) expect(get(place).getAttribute('aria-selected')).not.toBe('true');
    expect(() => get(role)).toThrow();
    expect(container.textContent).toContain(reason);
    expect(get(preview).getAttribute('aria-disabled')).toBe('true');
    expect(get(preview).getAttribute('aria-description')).toBe(reason);
    await tap(preview);
    expect(port.rpc).not.toHaveBeenCalled();
    await tap(organization);
    expect(get(organization).getAttribute('aria-selected')).toBe('true');
    expect(container.textContent).not.toContain(reason);
    await tap(role);
    expect(get(preview).getAttribute('aria-disabled')).not.toBe('true');
  });

  it.each<['en' | 'es', string, string, string, string, string, string, RegExp]>([
    ['en', 'Change roles', 'Committee', 'Role to change', 'Change for everyone: Remove role', 'Change for everyone: Add role',
      'Roles, units and committees',
      /change or remove committee access one campaign at a time.*doesn’t revoke an organization-wide committee role.*coverage carried over for all units, you can’t restore it/],
    ['es', 'Cambiar roles', 'Comité', 'Rol que se cambiará', 'Cambio para todos: Quitar rol', 'Cambio para todos: Agregar rol',
      'Roles, unidades y comités',
      /cambiar o quitar el acceso de miembro del comité campaña por campaña.*Cambiar de unidad no quita el rol.*cobertura anterior de todas las unidades, no podrás recuperarla/],
  ])('excludes committee member at both scopes and announces individual removal guidance only on Remove (%s)',
    async (language, start, steward, roleLabel, remove, add, web, coverage) => {
      port.savedLanguage = language;
      const announce = vi.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions');
      const { tap, get, container } = await directory();
      // Without the invisible joiner that keeps "Asesor/a" on one line.
      const shown = () => container.textContent!.replaceAll('\u2060', '');
      await tap(start);
      await tap(language === 'en' ? 'Whole organization' : 'Toda la organización');
      const picker = container.querySelector('[role="radiogroup"]');
      expect(picker?.getAttribute('aria-label')).toBe(roleLabel);
      function checkChoices(removing: boolean) {
        expect(() => get(steward)).toThrow();
        const hint = picker?.getAttribute('aria-description');
        if (removing) {
          expect(hint).toContain(web);
          expect(hint).toMatch(coverage);
          expect(hint).not.toMatch(/Campaign memberships|Afiliaciones a campañas|\{\w+\}/);
          expect(shown()).toContain(hint);
        } else {
          expect(hint).toBeNull();
          expect(shown()).not.toContain(web);
        }
      }
      checkChoices(false);
      await tap(remove);
      checkChoices(true);
      await vi.waitFor(() => expect(announce).toHaveBeenCalledWith(expect.stringContaining(web), { queue: true }));
      await tap('Tamarack Transit');
      checkChoices(true);
      await tap(add);
      checkChoices(false);
      await tap(remove);
      checkChoices(true);
      await tap(language === 'en' ? 'Whole organization' : 'Toda la organización');
      checkChoices(true);
      expect(port.rpc).not.toHaveBeenCalled();
    });

  it.each(['Whole organization', 'Tamarack Transit'])('sends only the reviewed role through overrides, apply and retry in %s', async where => {
    const { tap, get, container } = await directory();
    await tap('Change roles');
    await tap(/^Select Bea/);
    await tap(/^Select Cam/);
    await tap('Change for everyone: Remove role');
    await tap(where === 'Whole organization' ? 'Tamarack Transit' : 'Whole organization');
    await tap('Admin');
    await tap(/^Change for Bea.*Add role/);
    expect(() => get('Committee')).toThrow();
    await tap(where);
    await tap('Preview changes');
    expect(port.rpc).not.toHaveBeenCalled();
    await tap('Admin');
    await tap(/^Change for Cam.*Add role/);
    expect(() => get('Committee')).toThrow();
    await tap('Advisor');

    const chapter = where === 'Tamarack Transit';
    const changes = ['member-b', 'member-c'].map(userId => ({
      userId, action: 'remove', role: 'advisor', scope: chapter ? 'chapter' : 'organization', chapterId: chapter ? 'chapter-a' : null,
    }));
    const retry = changes.slice(1);
    const rows = changes.map(change => ({ ...change, status: 'change' }));
    const context = { organizationId: 'org-a', actorId: 'member-a' };
    const success = { userId: 'member-c', changed: true, retry: false };
    port.rpc.mockResolvedValueOnce({ data: { ...context, fingerprint: 'first', rows } })
      .mockResolvedValueOnce({ data: { ...context, results: [
        { userId: 'member-b', changed: true, retry: false },
        { userId: 'member-c', changed: false, retry: true, reason: 'active organization membership required' },
      ] } })
      .mockResolvedValueOnce({ data: { ...context, fingerprint: 'fresh', rows: rows.slice(1) } })
      .mockResolvedValueOnce({ data: { ...context, results: [success] } });
    await tap('Preview changes');
    await tap('Apply changes');
    await tap('Retry the rest');
    await tap('Apply changes');
    expect(container.textContent).toContain('Remove role · Changed');
    expect(port.rpc.mock.calls).toEqual([
      ['preview_bulk_role_changes', { p_changes: changes }],
      ['apply_bulk_role_changes', { p_changes: changes, p_expected: 'first' }],
      ['preview_bulk_role_changes', { p_changes: retry }],
      ['apply_bulk_role_changes', { p_changes: retry, p_expected: 'fresh' }],
    ]);
  });

  it('clears a valid Admin role and all overrides when the scope or action changes', async () => {
    const { get, tap } = await directory();
    await tap('Change roles');
    await tap(/^Select Bea/);
    await tap(/^Select Cam/);
    await tap('Tamarack Transit');
    for (const next of ['Whole organization', 'Change for everyone: Remove role']) {
      await tap('Admin');
      await tap(/^Change for Bea.*Remove role/);
      await tap(/^Change for Cam.*Remove role/);
      await tap(next);
      expect(() => get(/^Change for Bea/)).toThrow();
      expect(() => get(/^Change for Cam/)).toThrow();
      await tap('Preview changes');
      expect(port.rpc).not.toHaveBeenCalled();
    }
    await tap('Change for everyone: Add role');
    await tap('Admin');
    const changes = ['member-b', 'member-c'].map(userId => ({
      userId, action: 'add', role: 'admin', chapterId: null, scope: 'organization',
    }));
    port.rpc.mockResolvedValueOnce({ data: { organizationId: 'org-a', actorId: 'member-a',
      fingerprint: 'new', rows: changes.map(row => ({ ...row, status: 'change' })) } })
      .mockResolvedValueOnce({ data: { organizationId: 'org-a',
        results: changes.map(({ userId }) => ({ userId, changed: true, retry: false })) } });
    await tap('Preview changes');
    await tap('Apply changes');
    expect(port.rpc.mock.calls).toEqual([
      ['preview_bulk_role_changes', { p_changes: changes }],
      ['apply_bulk_role_changes', { p_changes: changes, p_expected: 'new' }],
    ]);
  });

  it('keeps only the receipt after self-removal and rechecks scope on dismissal', async () => {
    const { tap, get, container } = await directory();
    await tap('Change roles');
    await tap(/^Select Bea/);
    await tap(/^Select Alex/);
    await tap('Whole organization');
    await tap('Change for everyone: Remove role');
    await tap('Admin');
    const rows = ['member-a', 'member-b'].map(userId => ({
      userId, scope: 'organization', chapterId: null, action: 'remove', role: 'admin', status: 'change',
    }));
    port.rpc.mockResolvedValueOnce({ data: { organizationId: 'org-a', actorId: 'member-a', fingerprint: 'own', rows } })
      .mockResolvedValueOnce({ data: { organizationId: 'org-a', results: [
        { userId: 'member-a', changed: true, retry: false },
        { userId: 'member-b', changed: false, retry: true, reason: 'cannot remove the last organization admin' },
      ] } });
    await tap('Preview changes');
    await tap('Apply changes');
    expect(container.textContent).toContain('You no longer have the organization Admin role');
    expect(container.textContent).toContain('Remove role · Changed');
    expect(container.textContent).toContain('Make someone else an Admin of the organization first');
    expect(() => get('Retry the rest')).toThrow();
    expect(port.loadScope).toHaveBeenCalledTimes(1);
    let resolveScope!: (value: MobileAdminScope) => void;
    port.loadScope.mockReturnValueOnce(new Promise(resolve => { resolveScope = resolve; }));
    await tap('Back to the directory');
    expect(port.loadScope).toHaveBeenCalledTimes(2);
    expect(() => get('Change roles')).toThrow();
    expect(container.textContent).toContain('Checking your Admin scope');
    await act(async () => resolveScope({ ...scope, scope: 'chapter', chapterID: 'chapter-a' }));
    expect(() => get('Worker: Bea')).toThrow();
    await tap('Search workers');
    await tap('Worker: Bea');
    expect(() => get('Change roles')).toThrow();
    expect(() => get('Offboard Bea')).toThrow();
    expect(get('Grant role')).toBeTruthy();
  });

  it('keeps Roster officer out of both campaign actions even when enabled, but names the office in inventory', async () => {
    port.session = { user: { id: 'admin-a' }, access_token: 'roster-enabled' };
    port.configurationRead.mockResolvedValue({ data: { organizationId: 'org-a',
      switches: { 'features.member_invitations.roster_office': true } } });
    const { tap, get, container } = await directory();
    await tap('Change roles');
    await tap('Tamarack Transit');
    expect(() => get('Roster officer')).toThrow();
    await tap('Change for everyone: Remove role');
    expect(() => get('Roster officer')).toThrow();
    await tap('Cancel');
    await tap('Worker: Bea');
    port.rpc.mockResolvedValueOnce({ data: { ...plan, chapterRoles: [{ chapterId: 'chapter-a', role: 'roster' }] } });
    await tap('Offboard Bea');
    expect(container.textContent).toContain('Roster officer · Tamarack Transit');
  });

  it('keeps the full visible and accessible worker search label at maximum text size', async () => {
    vi.spyOn(Dimensions, 'get').mockReturnValue({ width: 390, height: 844, scale: 3, fontScale: 3.1 });
    const { tap, container } = await directory();
    function checkSearch() {
      expect(container.textContent).toContain('Find a worker by name');
      expect(container.querySelector('input[aria-label="Find a worker by name"]')?.getAttribute('placeholder')).toBe('');
    }
    checkSearch();
    await tap('Change roles');
    checkSearch();
    await tap('Cancel');
    await tap('Worker: Bea');
    port.rpc.mockResolvedValueOnce({ data: plan });
    await tap('Offboard Bea');
    await tap(/^Choose for Call/);
    checkSearch();
  });

  it('distinguishes namesakes and duplicate task titles even with common ID endings', async () => {
    const { tap, get, container } = await directory();
    await tap('Worker: Bea');
    port.rpc.mockResolvedValueOnce({ data: { ...plan, cases: [],
      tasks: ['a123456', 'b123456'].map(taskId => ({ chapterId: 'chapter-a', title: 'File appeal', taskId })),
      coverage: ['c123456', 'd123456'].map(memberUserId => ({ chapterId: 'chapter-a', memberName: 'Sam Park', memberUserId })),
    } });
    await tap('Offboard Bea');
    for (const label of ['File appeal · Task ID ending A123456', 'File appeal · Task ID ending B123456',
      'Sam Park · Worker ID ending C123456', 'Sam Park · Worker ID ending D123456']) {
      expect(container.textContent).toContain(label);
      expect(get(new RegExp('^Choose for ' + label))).toBeTruthy();
    }
  });

  it('hides both tools without a confirmed organization desk despite a cached Admin grant', async () => {
    port.loadScope.mockResolvedValueOnce({ ...scope, scope: 'chapter' });
    const { tap, get } = await directory();
    await tap('Worker: Bea');
    expect(() => get('Change roles')).toThrow();
    expect(() => get('Offboard Bea')).toThrow();
    expect(get('Grant role')).toBeTruthy();
  });

  it('returns accessibility focus to the original directory action on cancel', async () => {
    const { tap, get } = await directory();
    const focus = vi.spyOn(AccessibilityInfo, 'sendAccessibilityEvent');
    await tap('Change roles');
    await tap('Cancel');
    await vi.waitFor(() => expect(focus).toHaveBeenLastCalledWith(get('Change roles'), 'focus'));
    await tap('Worker: Bea');
    port.rpc.mockResolvedValueOnce({ data: plan });
    await tap('Offboard Bea');
    await tap('Back to the directory');
    await vi.waitFor(() => expect(focus).toHaveBeenLastCalledWith(get('Offboard Bea'), 'focus'));
  });

  // The page asks with the person's name from the first moment, before the server answers.
  it.each<['en' | 'es', string, string, string, string]>([
    ['en', 'Worker: Bea', 'Offboard Bea', 'Offboard Bea?', 'Offboard this person?'],
    ['es', 'Trabajador: Bea', 'Retirar funciones a Bea', '¿Retirar las funciones de Bea?', '¿Retirar las funciones de esta persona?'],
  ])('says no name while an offboarding is read, nor when that read fails (%s)', async (language, member, start, drawn, asked) => {
    port.savedLanguage = language;
    const { tap, container } = await directory();
    await tap(member);
    let fail: (answer: object) => void = () => {};
    port.rpc.mockImplementationOnce(() => new Promise((resolve) => { fail = resolve; }));
    const announce = vi.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions');
    const spoken = () => announce.mock.calls.map((call) => String((call as unknown[])[0]));
    await tap(start);
    // Held: the queue has had its turn, and the name is on the page only.
    const checking = language === 'en' ? 'Checking roles and assignments…' : 'Comprobando roles y asignaciones…';
    await vi.waitFor(() => expect(spoken().some((words) => words.includes(`${asked} ${checking}`))).toBe(true));
    expect(container.textContent).toContain(drawn);
    expect(spoken().filter((words) => words.includes('Bea'))).toEqual([]);
    const held = spoken().length;
    await act(async () => { fail({ error: { code: '57014', message: 'timeout' } }); });
    await vi.waitFor(() => expect(spoken().length).toBeGreaterThan(held));
    expect(spoken().at(-1)).toContain(asked);
    expect(container.textContent).toContain(drawn);
    expect(spoken().filter((words) => words.includes('Bea'))).toEqual([]);
  });

  it('draws the campaign a removal is blocked in, and says only why', async () => {
    const { tap, container } = await directory();
    await tap('Worker: Bea');
    port.rpc.mockResolvedValueOnce({ data: { ...plan, blocked: [{ chapterId: 'chapter-a', reason: 'something the phone does not know' }] } });
    const announce = vi.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions');
    await tap('Offboard Bea');
    const why = 'Resolve the issues above before offboarding.';
    expect(container.textContent).toContain(`Tamarack Transit: ${why}`);
    const spoken = () => announce.mock.calls.map((call) => String((call as unknown[])[0]));
    await vi.waitFor(() => expect(spoken().some((words) => words.includes(why))).toBe(true));
    expect(spoken().filter((words) => words.includes('Tamarack Transit'))).toEqual([]);
  });

  it('requires all assignments and rebuilds only current work after a stale refusal', async () => {
    const { get, tap, container } = await directory();
    await tap('Worker: Alex');
    expect(get('Offboard Alex').getAttribute('aria-disabled')).toBe('true');
    await tap('Worker: Bea');
    port.rpc.mockResolvedValueOnce({ data: plan })
      .mockResolvedValueOnce({ error: { details: 'offboarding:preview_again' } })
      .mockResolvedValueOnce({ data: { ...plan, fullName: 'Bea Lee', tasks: [], fingerprint: 'fresh' } })
      .mockResolvedValueOnce({ data: { userId: 'member-b', organizationId: 'org-a', offboarded: true,
        counts: { casesWithoutAnyone: 2 }, casesWithoutAnyone: [{ caseId: 'case-9', chapterId: 'chapter-a', reference: 'G-9' }] } });
    await tap('Offboard Bea');
    expect(container.textContent).toContain('Lee · Tamarack Transit · Worker · Keep');
    const confirm = 'Remove roles and end sessions';
    expect(get(confirm).getAttribute('aria-disabled')).toBe('true');
    const picking = vi.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions');
    for (const label of [/^Choose for Issue G-3 .*Committee/, /^Choose for Issue G-3 .*lead/, /^Choose for Call/, /^Choose for Alex/]) {
      await tap(label);
      expect(() => get(/^Select Bea/)).toThrow();
      if (String(label).includes('Alex')) expect(() => get(/^Select Alex/)).toThrow();
      await tap(/^Select Cam/);
    }
    // The page shows who was chosen; said is only that somebody was.
    const chosen = () => picking.mock.calls.map((call) => String((call as unknown[])[0]));
    await vi.waitFor(() => expect(chosen().some((words) => words.includes('Selected: this person'))).toBe(true));
    expect(chosen().filter((words) => words.includes('Cam'))).toEqual([]);
    await tap(confirm);
    expect(port.rpc).toHaveBeenCalledTimes(2);
    expect(container.textContent).toContain('Roles or assignments changed');
    await tap('Preview again');
    expect(container.textContent).toContain('Offboard Bea Lee?');
    expect(container.textContent).toContain('Bea Lee · Tamarack Transit · Worker ID ending MBER-B');
    expect(port.rpc).toHaveBeenCalledTimes(3);
    const announce = vi.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions');
    await tap(confirm);
    expect(port.rpc).toHaveBeenLastCalledWith('offboard_member', {
      p_expected: 'fresh', p_user_id: 'member-b',
      p_plan: { tasks: [], cases: [{ caseId: 'case', stewardUserId: 'member-c', coordinatorUserId: 'member-c' }],
        coverage: [{ chapterId: 'chapter-a', memberUserId: 'member-a', stewardUserId: 'member-c' }] },
    });
    expect(container.textContent).toContain('Bea Lee keeps their membership');
    // #16112: a case nobody covers any more is named, one this Admin cannot open only counted.
    expect(container.textContent).toContain('no committee member and no campaign lead now: 2.');
    expect(container.textContent).toContain('Issue G-9 · Tamarack Transit');
    expect(container.textContent).toContain('Give somebody the campaign lead role for the whole campaign');
    expect(container.textContent).toContain('Restricted issues and issues you can’t open are counted here but not named.');
    expect(container.textContent).toContain('Bea Lee · Tamarack Transit · Worker ID ending MBER-B');
    // A screen reader reads each part and each case by itself; what was done and the count are said once, together.
    const parts = Array.from(container.querySelectorAll('*')).filter(node => !node.children.length).map(node => node.textContent);
    expect(parts).toContain('Bea Lee keeps their membership. Roles were removed and all sessions ended.');
    expect(parts).toContain('Issue G-9 · Tamarack Transit');
    expect(parts).toContain('Restricted issues and issues you can’t open are counted here but not named.');
    const spoken = () => announce.mock.calls.map((call) => String((call as unknown[])[0]));
    await vi.waitFor(() => expect(spoken().filter((words) => words.includes('this person keeps their membership'))).toHaveLength(1));
    // The name is drawn, and read by whoever moves to it, but never said by itself.
    expect(spoken().filter((words) => /Bea Lee (keeps|·)|Offboard Bea/u.test(words))).toEqual([]);
    const said = spoken().join('\n');
    expect(said.match(/no committee member and no campaign lead now: 2\./g)).toHaveLength(1);
    expect(said).not.toContain('Issue G-9');
    expect(port.searchDirectory).toHaveBeenCalledTimes(1);
    await tap('Back to the directory');
    expect(port.searchDirectory).toHaveBeenCalledTimes(2);
  });

  it('reports a cleared issue without claiming a transfer in Spanish', async () => {
    port.savedLanguage = 'es';
    const { tap, container } = await directory();
    await tap('Trabajador: Bea');
    port.rpc.mockResolvedValueOnce({ data: { ...plan, cases: [], tasks: [], coverage: [], staleCases: plan.cases } })
      .mockResolvedValueOnce({ data: { userId: 'member-b', organizationId: 'org-a', offboarded: true,
        counts: { casesWithoutAnyone: 1 }, casesWithoutAnyone: plan.cases } });
    await tap('Retirar funciones a Bea');
    await tap('Quitar roles y cerrar sesiones');
    expect(container.textContent).toContain('Bea conserva su membresía. Se quitaron los roles y se cerraron todas las sesiones.');
    expect(container.textContent).toContain('ni líder de campaña: 1.');
    expect(container.textContent).toContain('Asunto G-3 · Tamarack Transit');
  });

  // #16158: a restricted case this Admin cannot open has a number for a name,
  // and no chapter where the chapter alone would show whose it is.
  type Words = { member: string; offboard: string; first: RegExp; second: RegExp; pick: RegExp; access: string; clear: string; confirm: string | null; replace: string };
  it.each<['en' | 'es', Words]>([
    ['en', { member: 'Worker: Bea', offboard: 'Offboard Bea', first: /^Choose for Restricted issue 1 · Tamarack Transit · Committee/, second: /^Choose for Restricted issue 2 · Campaign not shown · Committee/, pick: /^Select Cam/,
      access: 'Revoke access to restricted issue 1 · Tamarack Transit', clear: 'Clear assignment on restricted issue 2 · Worker left its campaign · Campaign not shown', confirm: 'Remove roles and end sessions', replace: 'Check the replacement for this assignment.' }],
    ['es', { member: 'Trabajador: Bea', offboard: 'Retirar funciones a Bea', first: /Asunto restringido 1 · Tamarack Transit · Comité/, second: /Asunto restringido 2 · Campaña no mostrada · Comité/, pick: /^Seleccionar a Cam/,
      access: 'Revocar acceso al asunto restringido 1 · Tamarack Transit', clear: 'Quitar asignación del asunto restringido 2 · El trabajador salió de su campaña · Campaña no mostrada', confirm: null, replace: 'Revisa el reemplazo para esta asignación.' }],
  ])('tells restricted issues apart by number (%s)', async (language: 'en' | 'es', words: Words) => {
    port.savedLanguage = language;
    const { get, tap, container } = await directory();
    await tap(words.member);
    const hidden = (caseId: string, restrictedNumber: number, more = {}) => ({ chapterId: 'chapter-a', caseId, reference: `Restricted ${restrictedNumber}`, restrictedNumber, steward: true, coordinator: false, ...more });
    const away = { chapterHidden: true, chapterId: 'Campaign not shown' };
    port.rpc.mockResolvedValueOnce({ data: { ...plan, tasks: [], coverage: [], cases: [hidden('c1', 1), hidden('c2', 2, away)],
      caseAccess: [{ grantId: 'g', caseId: '1', restrictedNumber: 1, chapterId: 'chapter-a' }], staleCases: [hidden('c2', 2, away)] } })
      .mockResolvedValueOnce({ error: { code: '23514', details: 'case:c2', message: 'successor cannot take this issue' } });
    await tap(words.offboard);
    expect(container.textContent).toContain(words.access);
    expect(container.textContent).toContain(words.clear);
    for (const field of [words.first, words.second]) { await tap(field); await tap(words.pick); }
    if (!words.confirm) return;
    await tap(words.confirm);
    expect(get(words.second).getAttribute('aria-label') ?? get(words.second).textContent).toContain(words.replace);
    expect(get(words.first).getAttribute('aria-label') ?? get(words.first).textContent).not.toContain(words.replace);
    expect(port.rpc).toHaveBeenLastCalledWith('offboard_member', expect.objectContaining({
      p_plan: { tasks: [], coverage: [], cases: [{ caseId: 'c1', stewardUserId: 'member-c' }, { caseId: 'c2', stewardUserId: 'member-c' }] },
    }));
  });

  it('matches reordered decisions by person and retries only the failed change with a new preview', async () => {
    const { tap, container } = await directory();
    await tap('Change roles');
    await tap(/^Select Bea/);
    await tap(/^Select Alex/);
    await tap('Tamarack Transit');
    await tap('Admin');
    await tap(/^Change for Bea.*Remove role/);
    const changes = ['member-b', 'member-a'].map((userId, i) => ({
      userId, action: i ? 'add' : 'remove', role: 'admin', chapterId: 'chapter-a', scope: 'chapter', status: 'change',
    }));
    const preview = { organizationId: 'org-a', actorId: 'member-a', fingerprint: 'review', rows: [...changes].reverse() };
    port.rpc.mockResolvedValueOnce({ data: preview }).mockResolvedValueOnce({ data: { organizationId: 'org-a', results: [
      { userId: 'member-a', changed: true, retry: false },
      { userId: 'member-b', changed: false, retry: true, reason: 'cannot remove the last chapter admin' },
    ] } }).mockResolvedValueOnce({ data: { ...preview, rows: changes.slice(0, 1), fingerprint: 'retry' } });
    await tap('Preview changes');
    expect(container.textContent).toContain('Remove role · Will be removed');
    await tap('Apply changes');
    const handover = [
      { userId: 'member-b', action: 'remove', role: 'admin', chapterId: 'chapter-a', scope: 'chapter' },
      { userId: 'member-a', action: 'add', role: 'admin', chapterId: 'chapter-a', scope: 'chapter' },
    ];
    expect(port.rpc.mock.calls).toEqual([
      ['preview_bulk_role_changes', { p_changes: handover }],
      ['apply_bulk_role_changes', { p_changes: handover, p_expected: 'review' }],
    ]);
    expect(container.textContent).toContain('Add role · Changed');
    expect(container.textContent).toContain('Remove role · Make another worker');
    expect(port.searchDirectory).toHaveBeenCalledTimes(1);
    await tap('Retry the rest');
    expect(port.rpc).toHaveBeenLastCalledWith('preview_bulk_role_changes', { p_changes: [
      { userId: 'member-b', action: 'remove', role: 'admin', scope: 'chapter', chapterId: 'chapter-a' },
    ] });
    expect(port.rpc).toHaveBeenCalledTimes(3);
    expect(port.searchDirectory).toHaveBeenCalledTimes(1);
    port.searchDirectory.mockRejectedValueOnce(new Error('Offline'));
    await tap('Back to the directory');
    expect(port.searchDirectory).toHaveBeenCalledTimes(2);
  });

  it('explains a held Admin grant and offers no approval or working apply action', async () => {
    const { tap, get, container } = await directory();
    await tap('Change roles');
    await tap(/^Select Bea/);
    await tap('Whole organization');
    await tap('Admin');
    port.rpc.mockResolvedValueOnce({ data: { organizationId: 'org-a', actorId: 'member-a', fingerprint: 'review', rows: [
      { userId: 'member-b', action: 'add', role: 'admin', chapterId: null, scope: 'organization',
        status: 'refused', reason: "needs a second Admin's approval" },
    ] } });
    await tap('Preview changes');
    expect(container.textContent).toContain('Another Admin must approve this grant');
    expect(get('Apply changes').getAttribute('aria-disabled')).toBe('true');
    expect(container.textContent).not.toContain('Ask another Admin to approve');
  });

  it.each(['42883', 'PGRST202'])('keeps single roles reachable during rollout (%s)', async code => {
    port.savedLanguage = 'es';
    const { tap, get, container } = await directory();
    await tap('Trabajador: Bea');
    port.rpc.mockResolvedValueOnce({ error: { code } });
    await tap('Retirar funciones a Bea');
    expect(container.textContent).toContain('Esta acción aún no está disponible');
    await tap('Volver al directorio');
    expect(get('Otorgar función')).toBeTruthy();
  });
});

const screenPath = resolve(dirname(fileURLToPath(import.meta.url)), 'ChapterMembershipsScreen.tsx');
const screen = readFileSync(screenPath, 'utf8');

describe('ChapterMembershipsScreen outcome wiring', () => {
  it('routes every outcome through one reporter that queues an announcement without the name', () => {
    expect(screen).toMatch(/function report\(kind: MembershipOutcomeKind, name: string\) \{\s*const next = describeMembershipOutcome\(kind, copy, name\);\s*setMessage\(next\);[^{}]*queueAnnouncement\(describeMembershipOutcome\(kind, copy, somebody\)\.text\);/u);
    expect(screen).toMatch(/<View accessibilityRole=\{message\.tone === 'error' \? 'alert' : 'text'\}/u);
    expect(screen).not.toContain('accessibilityLiveRegion=');
    for (const kind of ['search-error', 'stale', 'directory-limit', 'refresh-failed']) expect(screen).toContain(`report('${kind}'`);
    expect(screen).toContain("'granted', 'refused-membership', 'unconfirmed-membership'");
    expect(screen).toContain("'revoked', 'refused-membership', 'unconfirmed-membership'");
    expect(screen).toContain("'role-granted', 'refused-role', 'unconfirmed-role'");
    // #14933 line 1: a revoke names its refusal from the refusal itself.
    expect(screen).toContain("'role-revoked', 'refused-role', 'unconfirmed-role'");
    expect(screen).not.toMatch(/setError\(|setNotice\(/u);
  });

  it('announces nothing for a completion that arrives after the target changed or the screen left', () => {
    expect(screen).toMatch(/const startedFor = \{ userID, chapterID \};/u);
    expect(screen).toMatch(/completionStillCurrent\(\{ startedFor, current: target\.current, mounted: mounted\.current \}\)/u);
    expect(screen.match(/if \(!current\(\)\) return;/gu)).toHaveLength(2);
    expect(screen).toContain("const proof = await checkBusinessContinuation(writer, current);\n      if (proof === 'changed') return;\n      if (proof === 'unavailable') { report('stale', name); return; }");
    expect(screen).toMatch(/useAccessibilityAnnouncementQueue\(`chapter-memberships:\$\{userID \|\| 'none'\}`\)/u);
  });

  it('separates a refusal from an unconfirmed transport outcome, attempts a re-read after the latter, and reports a failed re-read as such', () => {
    expect(screen).toMatch(/if \(classifyMembershipFailure\(failure\) === 'refused'\) \{\s*report\(typeof refused === 'function' \? refused\(failure\) : refused, name\);\s*return;/u);
    expect(screen).toMatch(/report\(unconfirmed, name\);\s*if \(await checkBusinessContinuation\(writer, current\) !== 'current'\) return;\s*try \{\s*await readDirectory\(forQuery, depth\);\s*\} catch \{\s*if \(current\(\)\) report\('refresh-failed', name\);/u);
    expect(screen).not.toMatch(/catch \{ \/\* the notice already says to re-read \*\/ \}/u);
  });

  it('binds rows, cursor and refresh to the submitted query and drops reads that a newer read overtook', () => {
    expect(screen).toMatch(/const \[submittedQuery, setSubmittedQuery\] = useBusinessDraftState<string \| null>\(null\);/u);
    expect(screen).toMatch(/function editQuery\(next: string\) \{\s*setQuery\(next\);\s*if \(submittedQuery !== null && next\.trim\(\) !== submittedQuery\) setNextCursor\(null\);/u);
    expect(screen).toMatch(/onChangeText=\{editQuery\}/u);
    expect(screen).not.toMatch(/onChangeText=\{setQuery\}/u);
    expect(screen).toMatch(/loadMoreIsContinuation\(\{ draft: query, submitted: submittedQuery, cursor: nextCursor \}\)/u);
    expect(screen).toMatch(/searchMobileAdminMemberDirectory\(submittedQuery, nextCursor\)/u);
    expect(screen).toMatch(/const startedSequence = \+\+readSequence\.current;/u);
    expect(screen.match(/directoryReadIsCurrent\(\{ startedSequence, currentSequence: readSequence\.current \}\)/gu)).toHaveLength(2);
    expect(screen).toMatch(/const forQuery = submittedQuery \?\? '';/u);
    expect(screen).toMatch(/copy\.resultsFor\(submittedQuery\)/u);
  });

  it('follows the directory cursor with a bounded Load more and re-reads to the same depth after a mutation', () => {
    expect(screen).toMatch(/searchMobileAdminMemberDirectory\(forQuery, cursor\)/u);
    expect(screen).toMatch(/while \(cursor !== null && pages < Math\.min\(depth, DIRECTORY_MAX_PAGES\)\)/u);
    expect(screen).toMatch(/if \(pagesLoaded >= DIRECTORY_MAX_PAGES\) \{ report\('directory-limit', ''\); return; \}/u);
    expect(screen).toMatch(/const depth = Math\.max\(1, pagesLoaded\);/u);
    expect(screen).toMatch(/setUserID\(\(current\) => retainedMemberSelection\(collected, current\)\)/u);
    expect(screen).toMatch(/label=\{busy === 'more' \? copy\.loadingMore : copy\.loadMore\}/u);
  });
});

// The website's import and export of member contacts, on the Admin's own page
// (record #16162). Who may do what is the server's to decide.
describe('worker contact details', () => {
  afterEach(() => { for (const call of Object.values(contacts)) call.mockReset(); });
  async function open(kind: 'organization' | 'chapter' = 'organization') {
    port.loadScope.mockResolvedValue({ ...scope, scope: kind });
    port.loadUnits.mockResolvedValue([]);
    mountedView = await render(h(ChapterMembershipsScreen));
    return mountedView.container;
  }
  const words = (container: HTMLElement) => (container.textContent ?? '').replaceAll('\u2060', '');

  it.each<['en' | 'es', string, string, string]>([
    ['en', 'Export as CSV', 'Email, unshared contact details, issues and votes are never included, and each export is logged.', 'The file with 1,204 workers was handed to the share menu.'],
    ['es', 'Exportar como CSV', 'cada exportación queda registrada', 'El archivo con 1204 trabajadores se entregó al menú para compartir.'],
  ])('says what the file holds before the press and what became of it after (%s)', async (language, action, note, shared) => {
    port.savedLanguage = language;
    contacts.share.mockResolvedValue({ state: 'shared', count: 1204 });
    const container = await open();
    expect(words(container)).toContain(note);
    expect(words(container)).toMatch(/5[.,]?000/);
    await press(getExposed(container, action));
    expect(contacts.share).toHaveBeenCalledExactlyOnceWith(expect.anything(), 'org-a', null, language, action, expect.any(Function));
    expect(words(container)).toContain(shared);
  });

  it('opens the import for an organization Admin and offers it to nobody else', async () => {
    const container = await open();
    await press(getExposed(container, 'Import worker contacts'));
    expect(contacts.push).toHaveBeenCalledExactlyOnceWith('/feature/chapter-memberships?source=import');
    await mountedView!.unmount();
    const own = await open('chapter');
    expect(() => getExposed(own, 'Import worker contacts')).toThrow();
    // A chapter Admin's file is of the chapter this page shows.
    contacts.share.mockResolvedValue({ state: 'changed' });
    await press(getExposed(own, 'Export as CSV'));
    expect(contacts.share).toHaveBeenLastCalledWith(expect.anything(), 'org-a', scope.chapterID, 'en', 'Export as CSV', expect.any(Function));
  });

  it('asks another Admin when the rule needs one, once, and under the same key after a lost answer', async () => {
    contacts.share.mockResolvedValue({ state: 'approval', hint: 'admin-approval-required' });
    contacts.ask.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce('asked');
    const container = await open();
    await press(getExposed(container, 'Export as CSV'));
    expect(words(container)).toContain('Another Admin must approve this action.');
    await press(getExposed(container, 'Ask another Admin to approve'));
    expect(words(container)).toContain('We couldn’t confirm the request.');
    await press(getExposed(container, 'Ask another Admin to approve'));
    expect(contacts.ask.mock.calls[0]?.[2]).toBe(contacts.ask.mock.calls[1]?.[2]);
    expect(words(container)).toContain('Request sent. It waits under Approvals');
    expect(() => getExposed(container, 'Ask another Admin to approve')).toThrow();
  });
});

describe('Campaign memberships approvals', () => {
  const grant = {
    id: 'request', kind: 'grant_chapter_admin', targetUserId: 'member-b', targetName: 'Bea Soto', chapterId: 'chapter-a',
    status: 'pending', requestedBy: 'member-a', requestedByName: 'Alex', requestedAt: '2026-12-01T15:00:00Z',
    expiresAt: new Date(Date.now() + 3600000).toISOString(), canCancel: true, canDecide: false, approvers: [{ name: 'Dani' }],
  };
  function prepare(token: string, initial: object[] = []) {
    port.session = { user: { id: 'member-a' }, access_token: token };
    port.loadScope.mockResolvedValue(scope);
    port.loadUnits.mockResolvedValue([]);
    port.configurationRead.mockImplementation(async (name: string) => ({ data: name === 'get_group_time_zones'
      ? { released: true, personTimeZone: 'America/Chicago', organization: { timeZone: 'America/Denver' }, chapters: [], units: [] }
      : { organizationId: 'org-a', switches: { 'features.admin_desk.two_person_rule': true } } }));
    let requests = initial;
    port.rpc.mockImplementation(async (name: string, args: { p_approve?: boolean }) => {
      if (name === 'list_admin_approval_requests') return { data: { enabled: true, requests } };
      if (name === 'request_admin_approval') {
        requests = [grant];
        return { data: { request: grant, required: true } };
      }
      if (name === 'cancel_admin_approval' || name === 'decide_admin_approval') {
        requests = [];
        return { data: { request: { ...grant, status: args.p_approve === undefined ? 'cancelled' : args.p_approve ? 'used' : 'refused' } } };
      }
      return { data: { released: false } };
    });
  }

  it.each([true, false])('asks on a refused bulk grant, preserving the key and checking who asked (campaign: %s)', async chapter => {
    prepare('bulk');
    port.searchDirectory.mockResolvedValue({ members: [
      { userID: 'member-b', fullName: 'Bea Soto', chapterID: 'chapter-a', chapterName: 'Tamarack Transit', roles: [] },
    ], nextCursor: null, truncated: false });
    mountedView = await render(h(ChapterMembershipsScreen));
    const { container } = mountedView;
    const tap = (label: string | RegExp) => press(getExposed(container, label));
    await tap('Search workers');
    await tap('Change roles');
    await tap(/^Select Bea/);
    await tap(chapter ? 'Tamarack Transit' : 'Whole organization');
    await tap('Admin');
    const row = chapter ? grant : { ...grant, kind: 'grant_organization_admin', chapterId: null, requestedBy: 'another' };
    port.rpc.mockResolvedValueOnce({ data: { organizationId: 'org-a', actorId: 'member-a', fingerprint: 'review', rows: [
      { userId: 'member-b', action: 'add', role: 'admin', chapterId: row.chapterId, scope: chapter ? 'chapter' : 'organization',
        status: 'refused', reason: "needs a second Admin's approval" },
    ] } }).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ data: { required: true, request: row } })
      .mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ data: { enabled: true, requests: [row] } });
    await tap('Preview changes');
    expect(port.rpc).not.toHaveBeenCalledWith('request_admin_approval', expect.anything());
    await tap(/^Ask another Admin to approve.*Bea/);
    await tap(/^Try again.*Bea/);
    expect(container.textContent).toContain('couldn’t load approvals');
    await tap(/^Try again.*Bea/);
    const calls: readonly (readonly unknown[])[] = port.rpc.mock.calls;
    const writes = calls.filter(([name]) => name === 'request_admin_approval');
    expect(writes).toHaveLength(2);
    expect(writes[0]![1]).toEqual({ p_target_user: 'member-b', p_chapter_id: row.chapterId,
      p_kind: row.kind, p_details: {}, p_request_key: expect.any(String) });
    expect(writes[1]).toEqual(writes[0]);
    expect(container.textContent).toContain(chapter ? 'Can approve: Dani' : 'Another Admin has already asked');
    expect(container.textContent!.includes('Waiting for approval')).toBe(chapter);
  });

  it.each<['ios' | 'android', 'en' | 'es', boolean]>([
    ['ios', 'en', true], ['ios', 'es', false], ['android', 'en', false], ['android', 'es', true],
  ])('announces an expiring bulk grant in the open review (%s, %s, duplicate: %s)', async (platform, language, duplicate) => {
    setPlatform(platform);
    prepare('expiry');
    port.savedLanguage = language;
    const es = language === 'es';
    const expired = es ? 'Solicitud vencida' : 'Request expired';
    const ios = vi.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions');
    const android = vi.spyOn(AccessibilityInfo, 'announceForAccessibility');
    port.searchDirectory.mockResolvedValue({ members: [
      { userID: 'member-b', fullName: 'Bea Soto', chapterID: 'chapter-a', chapterName: 'Tamarack Transit', roles: [] },
    ], nextCursor: null, truncated: false });
    mountedView = await render(h(ChapterMembershipsScreen));
    const { container } = mountedView;
    const tap = (label: string | RegExp) => press(getExposed(container, label));
    await tap(es ? 'Buscar trabajadores' : 'Search workers');
    await tap(es ? 'Cambiar roles' : 'Change roles');
    await tap(es ? /^Seleccionar a Bea/ : /^Select Bea/);
    await tap('Tamarack Transit');
    await tap(es ? 'Administrador/a' : 'Admin');
    port.rpc.mockResolvedValueOnce({ data: { organizationId: 'org-a', actorId: 'member-a', fingerprint: 'review', rows: [
      { userId: 'member-b', action: 'add', role: 'admin', chapterId: 'chapter-a', scope: 'chapter',
        status: 'refused', reason: "needs a second Admin's approval" },
    ] } });
    await tap(es ? 'Revisar cambios' : 'Preview changes');
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    const row = { ...grant, requestedBy: duplicate ? 'another' : grant.requestedBy, expiresAt: new Date(Date.now() + 50).toISOString() };
    port.rpc.mockResolvedValueOnce({ data: { required: true, request: row } })
      .mockResolvedValueOnce({ data: { enabled: true, requests: [row] } });
    await tap(es ? /^Pedir la aprobación.*Bea/ : /^Ask another Admin.*Bea/);
    const before = duplicate ? /already asked|ya lo solicitó/ : /Dani/;
    expect(container.textContent).toMatch(before);
    const calls = port.rpc.mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    expect(container.textContent).toContain(expired);
    expect(container.textContent).not.toMatch(before);
    await vi.advanceTimersByTimeAsync(1);
    if (platform === 'ios') expect(ios).toHaveBeenCalledWith(expired, { queue: true });
    else expect(android).toHaveBeenCalledWith(expired);
    expect(port.rpc).toHaveBeenCalledTimes(calls);
  });

  it('asks only on press for the refused grant, names the approver and lets the requester cancel', async () => {
    prepare('offer');
    port.searchDirectory.mockResolvedValue({ members: [
      { userID: 'member-b', fullName: 'Bea Soto', chapterID: 'chapter-a', chapterName: 'Tamarack Transit', roles: [] },
    ], nextCursor: null, truncated: false });
    mountedView = await render(h(ChapterMembershipsScreen));
    const { container } = mountedView;
    const tap = (label: string | RegExp) => press(getExposed(container, label));
    await tap('Search workers');
    await tap('Worker: Bea Soto');
    await tap('Campaign role: Admin');
    await tap('Grant role');
    await press(getExposed(container.querySelector('[role="dialog"]')!, 'Grant role'));
    expect(port.rpc).not.toHaveBeenCalledWith('request_admin_approval', expect.anything());
    const announce = vi.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions');
    await tap('Ask another Admin to approve');
    expect(port.rpc).toHaveBeenCalledWith('request_admin_approval', {
      p_kind: 'grant_chapter_admin', p_target_user: 'member-b', p_chapter_id: 'chapter-a', p_details: {}, p_request_key: expect.any(String),
    });
    expect(container.textContent).toContain('Can approve: Dani');
    // Who can approve is drawn, never said by itself.
    const spoken = () => announce.mock.calls.map((call) => String((call as unknown[])[0]));
    await vi.waitFor(() => expect(spoken().some((words) => words.includes('Waiting for approval'))).toBe(true));
    expect(spoken().filter((words) => words.includes('Dani'))).toEqual([]);
    expect(container.textContent).toContain('CST');
    expect(() => getExposed(container, /^Approve:/)).toThrow();
    await tap(/^Cancel: Make Bea/);
    expect(port.rpc).toHaveBeenCalledWith('cancel_admin_approval', { p_request_id: 'request' });
    expect(container.textContent).toContain('Request cancelled');
  });

  it('explains export limits in Spanish without offering a decision', async () => {
    port.savedLanguage = 'es';
    const row = { ...grant, kind: 'full_export', exportKind: 'filtered', requestedBy: 'someone', canDecide: false, canCancel: false };
    prepare('export-limits', [{ ...row, decisionHint: 'export-hourly-limit' }, { ...row, id: 'large', decisionHint: 'export-row-limit' }]);
    mountedView = await render(h(ChapterMembershipsScreen));
    const { container } = mountedView;
    expect(container.textContent).toContain('límite de exportaciones por hora');
    expect(container.textContent).toContain('límite de filas');
    expect(() => getExposed(container, /^Aprobar:/)).toThrow();
    expect(() => getExposed(container, /^Rechazar:/)).toThrow();
  });

  it.each([true, false])('honors server reach and ended sessions in Spanish (approve: %s)', async approve => {
    port.savedLanguage = 'es';
    const other = { ...grant, requestedBy: 'someone', canDecide: true, canCancel: false };
    prepare('decide-' + approve, [other, { ...other, id: 'ended', targetName: 'Sol', decisionHint: 'requester-session-ended' },
      { ...other, id: 'outside', targetName: 'Out of scope', canDecide: false }]);
    mountedView = await render(h(ChapterMembershipsScreen));
    const { container } = mountedView;
    expect(container.textContent).toContain('La sesión de quien hizo la solicitud terminó');
    expect(container.textContent).not.toContain('Out of scope');
    expect(() => getExposed(container, /Aprobar: .*Sol/)).toThrow();
    await press(getExposed(container, approve ? /^Aprobar: .*Bea/ : /^Rechazar: .*Bea/));
    expect(port.rpc).toHaveBeenCalledWith('decide_admin_approval', { p_request_id: 'request', p_approve: approve });
    expect(container.textContent).toContain(approve ? 'Aprobada' : 'Solicitud rechazada');
  });
});


it.each<['en' | 'es', string, string, string]>([
  ['en', 'Find a worker by name', 'Search workers', 'No worker matched that search.'],
  ['es', 'Buscar a un trabajador por nombre', 'Buscar trabajadores', 'Ningún trabajador coincide con esa búsqueda.'],
])('shows an empty result only after a successful directory search in %s', async (language, input, search, empty) => {
  port.language = language;
  port.loadScope.mockResolvedValue(scope);
  port.loadUnits.mockResolvedValue([]);
  let finish!: (page: MobileDirectoryPage) => void;
  port.searchDirectory.mockReturnValue(new Promise<MobileDirectoryPage>((resolvePage) => { finish = resolvePage; }));
  const view = await render(h(ChapterMembershipsScreen));
  mountedView = view;
  expect(view.container.textContent).not.toContain(empty);
  await type(getExposed(view.container, input), 'No match');
  expect(view.container.textContent).not.toContain(empty);
  await press(getExposed(view.container, search));
  expect(port.searchDirectory).toHaveBeenCalledExactlyOnceWith('No match', null);
  expect(view.container.textContent).not.toContain(empty);
  await act(async () => { finish({ members: [], nextCursor: null, truncated: false }); });
  expect(view.container.textContent).toContain(empty);
});
