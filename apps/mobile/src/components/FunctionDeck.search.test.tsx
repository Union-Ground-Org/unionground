// @vitest-environment jsdom
import { act, createElement as h, Fragment, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { exposedNames, getExposed, press, render, setPlatform, type, type Rendered } from '../testing/reactNativeStandIn';

const port = vi.hoisted(() => ({
  language: 'en' as 'en' | 'es',
  session: null as { access_token: string; user: { id: string } } | null,
  pinned: null as string | null,
  push: vi.fn<(href: string) => void>(),
  rpc: vi.fn<(name: string) => Promise<{ data: unknown; error: null }>>(),
}));

// BUG-UG-NATIVE-FEATURE-SEARCH-MISSES-EXISTING-FEATURES-20261111
// (#8231), executed on the shared stand-in (#8319): All features search
// matched only the row's label, so the words people typed ("Civic",
// "Compass", "Sign out") found nothing.
vi.mock('react-native', async () => {
  const native = await import('../testing/reactNativeStandIn');
  return { ...native, Keyboard: { ...native.Keyboard, dismiss: () => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  } } };
});
vi.mock('../state/AppProvider', () => ({ useApp: () => ({
  memberLanguage: port.language, mode: 'authenticated', session: port.session, organizationID: 'org-a',
}) }));
vi.mock('./ui', () => import('../testing/uiStandIn'));
vi.mock('expo-router', () => ({ useRouter: () => ({ push: port.push, replace: vi.fn() }) }));
// Real defaults: a pinned destination appears once before search and remains
// searchable after search replaces the rail with matching directory rows.
vi.mock('expo-secure-store', () => ({ getItemAsync: async () => port.pinned, setItemAsync: vi.fn(async () => undefined) }));
vi.mock('../services/supabase', () => ({ createCapturedSessionRpcClient: () => ({ rpc: port.rpc }) }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('../services/haptics', () => ({ haptics: { select: vi.fn(), success: vi.fn() } }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: () => '#123456' }) }));
vi.mock('./FontScaleRelayout', () => ({ FontScaleRelayout: ({ children }: { children?: ReactNode }) => h(Fragment, null, children) }));
vi.mock('./RowHighlight', () => ({
  HighlightList: ({ children }: { children?: ReactNode }) => h(Fragment, null, children),
  HighlightRow: ({ children }: { children?: ReactNode }) => h(Fragment, null, children),
}));

import { featureGroupsForRoles, MEMBER_FEATURE_GROUPS, withMyCampaignGroup } from '../lib/hatFunctions';
import { FunctionDeck } from './FunctionDeck';

const groups = withMyCampaignGroup(MEMBER_FEATURE_GROUPS);
const labelOf = (key: string) => groups.flatMap((group) => group.items).find((item) => item.key === key)?.label ?? key;

let screen: Rendered | null = null;
afterEach(async () => {
  await screen?.unmount();
  screen = null;
  port.language = 'en';
  port.session = null;
  port.pinned = null;
  port.push.mockClear();
  port.rpc.mockReset();
  setPlatform('ios');
});

it.each([
  ['en', 'ios', 'Notifications', 'Search features', 'Activity'],
  ['es', 'android', 'Notificaciones', 'Buscar funciones', 'Actividad'],
] as const)('names the pinned Notifications destination and keeps its old search term in %s', async (language, platform, title, search, oldName) => {
  setPlatform(platform);
  port.language = language;
  port.pinned = JSON.stringify(['notifications']);
  screen = await render(h(FunctionDeck, { width: 390, height: 844, topPad: 0, bottomPad: 0, groups, onHome: vi.fn(), shortcutScope: 'test' }));

  expect(exposedNames(screen.container).filter((name) => name === title)).toHaveLength(1);
  expect(exposedNames(screen.container)).not.toContain(oldName);
  await type(getExposed(screen.container, search), oldName);
  await press(getExposed(screen.container, title));
  expect(port.push).toHaveBeenCalledExactlyOnceWith('/notifications');
});

it.each([
  { language: 'en', platform: 'ios', term: 'Shop', title: 'My shop', search: 'Search features', defaultQuery: 'campaign',
    customize: 'Customize shortcuts', remove: 'Remove My shop shortcut', add: 'Add My shop shortcut' },
  { language: 'es', platform: 'android', term: 'Sección', title: 'Mi sección', search: 'Buscar funciones', defaultQuery: 'campaña',
    customize: 'Personalizar accesos directos', remove: 'Quitar el acceso directo a Mi sección', add: 'Añadir acceso directo a Mi sección' },
] satisfies { language: 'en' | 'es'; platform: 'ios' | 'android'; [key: string]: string }[])(
  'uses the organization’s campaign term in pins and search on $platform',
  async ({ language, platform, term, title, search, defaultQuery, customize, remove, add }) => {
    setPlatform(platform);
    port.language = language;
    port.session = { access_token: `drawer-chapter-${language}`, user: { id: 'member-a' } };
    port.pinned = JSON.stringify(['hub']);
    port.rpc.mockResolvedValue({ data: { organizationId: 'org-a', labelOverrides: { 'term.chapter': term } }, error: null });
    const staffGroups = featureGroupsForRoles(['steward']);
    screen = await render(h(FunctionDeck, { width: 390, height: 844, topPad: 0, bottomPad: 0, groups: staffGroups, onHome: vi.fn(), shortcutScope: 'test' }));
    expect(exposedNames(screen.container).filter((label) => label === title)).toHaveLength(1);

    const field = getExposed(screen.container, search);
    await type(field, term);
    const result = getExposed(screen.container, title);
    await press(result);
    expect(port.push).toHaveBeenCalledExactlyOnceWith('/feature/chapter');

    await type(field, defaultQuery);
    expect(getExposed(screen.container, title)).toBeTruthy();

    await type(field, language === 'es' ? 'Organizar' : 'Organize');
    expect(exposedNames(screen.container).filter((label) => label === title)).toHaveLength(1);

    await type(field, '');
    await press(getExposed(screen.container, customize));
    await press(getExposed(screen.container, remove));
    expect(getExposed(screen.container, add)).toBeTruthy();
  },
);

it.each([
  ['en', 'ios', 'My issues ledger', 'Search features', 'My issues'],
  ['es', 'android', 'Mis asuntos', 'Buscar funciones', 'asuntos'],
] as const)('uses the issue destination label in pins and search in %s', async (language, platform, title, search, defaultQuery) => {
  setPlatform(platform);
  port.language = language;
  port.session = { access_token: `drawer-cases-${language}`, user: { id: 'member-a' } };
  port.pinned = JSON.stringify(['cases']);
  port.rpc.mockResolvedValue({ data: { organizationId: 'org-a', labelOverrides: { 'nav.myCases': 'My issues ledger' } }, error: null });
  screen = await render(h(FunctionDeck, { width: 390, height: 844, topPad: 0, bottomPad: 0, groups, onHome: vi.fn(), shortcutScope: 'test' }));
  expect(exposedNames(screen.container).filter((label) => label === title)).toHaveLength(1);
  const field = getExposed(screen.container, search);
  if (language === 'en') {
    await type(field, 'ledger');
    expect(getExposed(screen.container, title)).toBeTruthy();
  } else {
    expect(exposedNames(screen.container)).not.toContain('My issues ledger');
  }
  await type(field, defaultQuery);
  await press(getExposed(screen.container, title));
  expect(port.push).toHaveBeenCalledExactlyOnceWith('/feature/cases');
});

it.each<['en' | 'es', 'ios' | 'android', string, string, string]>([
  ['en', 'ios', 'Contract & rights', 'Search features', 'contract'],
  ['es', 'android', 'Derechos de organización', 'Buscar funciones', 'organizac'],
])('uses the rights destination label in pins and search in %s', async (language, platform, title, search, query) => {
  setPlatform(platform);
  port.language = language;
  port.session = { access_token: `drawer-rights-${language}`, user: { id: 'member-a' } };
  port.pinned = JSON.stringify(['rights']);
  port.rpc.mockResolvedValue({ data: { organizationId: 'org-a', labelOverrides: { 'nav.knowRights': 'Contract & rights' } }, error: null });
  screen = await render(h(FunctionDeck, { width: 390, height: 844, topPad: 0, bottomPad: 0, groups, onHome: vi.fn(), shortcutScope: 'test' }));
  expect(exposedNames(screen.container).filter((label) => label === title)).toHaveLength(1);
  const field = getExposed(screen.container, search);
  await type(field, query);
  expect(getExposed(screen.container, title)).toBeTruthy();
  await type(field, language === 'en' ? 'Organizing rights' : 'Derechos de organización');
  await press(getExposed(screen.container, title));
  expect(port.push).toHaveBeenCalledExactlyOnceWith('/feature/rights');
  if (language === 'es') expect(exposedNames(screen.container)).not.toContain('Contract & rights');
});

it('releases the focused All tools filter before opening Search', async () => {
  screen = await render(h(FunctionDeck, { width: 390, height: 844, topPad: 0, bottomPad: 0, groups, onHome: vi.fn(), shortcutScope: 'test' }));
  const field = getExposed(screen.container, 'Search features');
  await type(field, 'Search');
  field.focus();
  expect(document.activeElement).toBe(field);
  let focusedAtPush: Element | null = null;
  port.push.mockImplementationOnce(() => { focusedAtPush = document.activeElement; });

  await press(getExposed(screen.container, 'Search'));

  expect(port.push).toHaveBeenCalledExactlyOnceWith('/feature/search');
  expect(focusedAtPush).not.toBe(field);
});

describe.each(['ios', 'android'] as const)('All tools search on %s', (os) => {
  it.each([
    ['Compass', 'rights'],
    ['Sign out', 'settings'],
  ])('keeps the row people mean when they type %s', async (query, key) => {
    setPlatform(os);
    screen = await render(h(FunctionDeck, { width: 390, height: 844, topPad: 0, bottomPad: 0, groups, onHome: vi.fn(), shortcutScope: 'test' }));
    await act(async () => { await Promise.resolve(); });
    const label = labelOf(key);
    // Exactly one control by that name, before and during search.
    const named = () => exposedNames(screen!.container).filter((name) => name === label);
    expect(named()).toHaveLength(1);
    await type(getExposed(screen.container, 'Search features'), query);
    expect(named()).toHaveLength(1);
  });
});

it.each<[typeof port.language, 'ios' | 'android', string[], string, string, string, string, string[]]>([
  ['en', 'ios', ['profile'], 'Settings', 'Search features', 'Customize shortcuts', 'Remove Settings shortcut', ['Profile', 'Account']],
  ['es', 'android', ['profile', 'settings'], 'Ajustes', 'Buscar funciones', 'Personalizar accesos directos', 'Quitar el acceso directo a Ajustes', ['Perfil', 'Cuenta']],
])('shows one Settings destination and keeps saved shortcuts in %s', async (language, os, pins, name, search, customize, remove, oldNames) => {
  setPlatform(os);
  port.language = language;
  port.pinned = JSON.stringify(pins);
  screen = await render(h(FunctionDeck, { width: 390, height: 844, topPad: 0, bottomPad: 0, groups, onHome: vi.fn(), shortcutScope: 'account' }));

  const names = () => exposedNames(screen!.container);
  expect(names().filter((label) => label === name)).toHaveLength(1);
  for (const oldName of oldNames) expect(names()).not.toContain(oldName);
  await press(getExposed(screen.container, customize));
  expect(names().filter((label) => label === remove)).toHaveLength(1);
  await press(getExposed(screen.container, remove));
  expect(names().filter((label) => label === name)).toHaveLength(1);

  const field = getExposed(screen.container, search);
  for (const query of [name, ...oldNames]) {
    await type(field, query);
    expect(names().filter((label) => label === name)).toHaveLength(1);
    await press(getExposed(screen.container, name));
  }
  expect(port.push.mock.calls).toEqual([['/account'], ['/account'], ['/account']]);
});

it.each([
  ['en', 'ios', 'Search features', 'One-on-ones', 'One-on-one desk'],
  ['es', 'android', 'Buscar funciones', 'Reuniones individuales', 'Reuniones individuales del comité'],
] as const)('distinguishes personal and committee member one-on-ones in the %s feature menu', async (language, os, search, personalName, deskName) => {
  setPlatform(os);
  port.language = language;
  const staffGroups = featureGroupsForRoles(['steward']);
  screen = await render(h(FunctionDeck, { width: 390, height: 844, topPad: 0, bottomPad: 0, groups: staffGroups, onHome: vi.fn(), shortcutScope: 'steward' }));

  await type(getExposed(screen.container, search), personalName);
  const labels = exposedNames(screen.container);
  expect(labels.filter((label) => label === personalName)).toHaveLength(1);
  expect(labels.filter((label) => label === deskName)).toHaveLength(1);
  await press(getExposed(screen.container, personalName));
  await press(getExposed(screen.container, deskName));
  expect(port.push.mock.calls).toEqual([['/feature/appointments'], ['/feature/steward-appointments']]);
});

it.each<['en' | 'es', 'ios' | 'android', string]>([
  ['en', 'ios', 'Be heard'],
  ['es', 'android', 'Hazte oír'],
])('opens Be heard by its website name from All tools in %s', async (language, os, name) => {
  setPlatform(os);
  port.language = language;
  screen = await render(h(FunctionDeck, { width: 390, height: 844, topPad: 0, bottomPad: 0, groups, onHome: vi.fn(), shortcutScope: 'test' }));
  await press(getExposed(screen.container, name));
  expect(port.push).toHaveBeenCalledExactlyOnceWith('/feature/voice');
});
