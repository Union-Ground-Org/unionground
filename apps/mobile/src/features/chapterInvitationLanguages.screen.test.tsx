// @vitest-environment jsdom
// REQ-UNIONGROUND-LANGUAGES-ARE-A-PAIR-NOT-A-LIST-20261122, #9520, #12604:
// the chapter invitation screen renders one language choice
// per entry in the one list and sends the one chosen. A stub third language
// exists only inside this test; the shipped list stays English and Spanish.
// The stand-in backend is the smallest part of
// chapterInvitations.screen.test.tsx that lets the screen load and send.
import { act, createElement as h, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { exposedNames, getExposed, press, render, type, type Rendered } from '../testing/reactNativeStandIn';
import { resetKeyboardReveal } from '../testing/keyboardRevealStandIn';
import { stubSessionWriter } from '../testing/stubSessionWriter';
import type * as shipped from '../../../../src/lib/languages.js';

const backend = vi.hoisted(() => ({ creates: [] as Record<string, unknown>[] }));
vi.mock('../../../../src/lib/languages.js', async (original) => {
  const real = (await original()) as typeof shipped;
  const LANGUAGE_NAME_KEYS = Object.freeze({ ...real.LANGUAGE_NAME_KEYS, xx: 'auth.langStub' });
  const SHIPPED_LANGUAGES = Object.freeze(Object.keys(LANGUAGE_NAME_KEYS));
  return {
    ...real,
    LANGUAGE_NAME_KEYS,
    SHIPPED_LANGUAGES,
    LANGUAGE_SELF_NAMES: Object.freeze({ ...real.LANGUAGE_SELF_NAMES, xx: 'Stubbish' }),
    isShippedLanguage: (code: unknown) => real.isShippedLanguage(code, SHIPPED_LANGUAGES),
  };
});

function rpc(name: string) {
  if (name === 'get_group_time_zones') return { data: { released: false }, error: null };
  if (name === 'get_member_invitations') return { data: { chapter: { id: 'chapter-fixture', name: 'Tamarack Valley Campaign' }, chapters: [], items: [] }, error: null };
  return { data: null, error: { code: 'PGRST202', message: `unexpected ${name}` } };
}
async function route(_url: string, init: { body: string }) {
  const body = JSON.parse(init.body) as Record<string, unknown>;
  if (body.action === 'create') backend.creates.push(body);
  return { ok: true, status: 202, json: async () => ({ accepted: true }) };
}

vi.mock('react-native', async () => {
  const standIn: typeof import('../testing/keyboardRevealStandIn') = await import('../testing/keyboardRevealStandIn');
  return { ...standIn.reactNativeWithRevealBlocks, TextInput: standIn.TextInputWithChangingRef };
});
vi.mock('../components/ScreenKeyboardReveal', async () => (await import('../testing/keyboardRevealStandIn')).screenKeyboardRevealStandIn);
vi.mock('../components/ui', async () => {
  const standIn: typeof import('../testing/keyboardRevealStandIn') = await import('../testing/keyboardRevealStandIn');
  const { Text, Pressable } = await import('../testing/reactNativeStandIn');
  const SharedButton = standIn.uiWithRevealScreen.Button;
  // The shared stand-in Button draws no selected state. A choice that has one
  // (the language buttons) is drawn as the member invitation test draws it.
  const Button = (props: Parameters<typeof SharedButton>[0] & { selected?: boolean }) => props.selected === undefined
    ? h(SharedButton, props)
    : h(Pressable, { accessibilityRole: 'button', accessibilityLabel: props.label, accessibilityState: { disabled: !!props.disabled, selected: props.selected }, disabled: props.disabled, onPress: props.onPress }, h(Text, null, props.label));
  return { ...standIn.uiWithRevealScreen, Button, Body: ({ children, accessibilityRole }: { children: ReactNode; accessibilityRole?: string }) => h(Text, { accessibilityRole }, children) };
});
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: () => '#123456' }) }));
vi.mock('../services/haptics', () => ({ haptics: { success: vi.fn(async () => undefined), select: vi.fn() } }));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'attempt-fixture' }));
vi.mock('expo-router', () => ({ useRouter: () => ({}) }));
vi.mock('../state/AppProvider', async () => {
  const { syncResumeDraftContext } = await import('../lib/resumeDraftHolder');
  return {
    useApp: () => {
      const app = {
        mode: 'authenticated', memberLanguage: 'en',
        session: { access_token: 'member-session-fixture', user: { id: 'officer-fixture' } },
        dashboard: { member: { id: 'officer-fixture', chapterID: 'chapter-fixture', language: 'en' } },
        organizationID: 'org-fixture', chapterMemberships: [{ chapterID: 'chapter-fixture', organizationID: 'org-fixture', selected: true }],
        authorizedRoles: ['admin'], chapterRoles: ['admin'], organizationRoles: [],
        resumeDraftReads: { dashboard: true, memberships: true, staff: true },
      };
      syncResumeDraftContext(app);
      return app;
    },
  };
});
vi.mock('../services/supabase', () => ({
  loadMobileAdminChapterScope: vi.fn(async () => null),
  captureSessionWriter: () => stubSessionWriter(() => ({ rpc }), 'officer-fixture'),
  getSupabaseClient: () => ({
    rpc: async (name: string) => rpc(name),
    auth: { getSession: async () => ({ data: { session: { access_token: 'officer-fixture-token', user: { id: 'officer-fixture' } } }, error: null }) },
  }),
}));
vi.mock('../services/privateFileAccess', () => ({ privateFileApiOrigin: () => 'https://demo.example.com' }));

import { ChapterInvitationsScreen } from './ChapterInvitationsScreen';
import { syncResumeDraftContext } from '../lib/resumeDraftHolder';

let view: Rendered | null = null;
const settle = () => act(async () => { for (let index = 0; index < 5; index += 1) await Promise.resolve(); await new Promise((resolve) => { setTimeout(resolve, 0); }); });

beforeEach(() => {
  resetKeyboardReveal();
  syncResumeDraftContext({ mode: 'signedOut', session: null, organizationID: null });
  backend.creates = [];
  vi.stubGlobal('fetch', vi.fn((url: string, init: { body: string }) => route(url, init)));
});
afterEach(async () => {
  await view?.unmount();
  view = null;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('offers one language choice per listed language, in list order, and sends the one chosen', async () => {
  view = await render(h(ChapterInvitationsScreen, { title: 'Invitations' }));
  await settle();
  // Exactly the listed languages, in list order, and nothing else in the group.
  expect(exposedNames(getExposed(view.container, 'Invitation language')).filter((name) => name !== 'Invitation language')).toEqual(['English', 'Español', 'Stubbish']);
  expect(getExposed(view.container, 'English').getAttribute('aria-selected')).toBe('true');
  await type(getExposed(view.container, 'Full name') as HTMLInputElement, 'Robin Fixture');
  await type(getExposed(view.container, 'Email') as HTMLInputElement, 'robin.fixture@example.org');
  await press(getExposed(view.container, 'Stubbish'));
  expect(getExposed(view.container, 'Stubbish').getAttribute('aria-selected')).toBe('true');
  expect(getExposed(view.container, 'English').getAttribute('aria-selected')).toBe('false');
  await press(getExposed(view.container, 'Send invitation'));
  await settle();
  expect(backend.creates).toEqual([{ action: 'create', email: 'robin.fixture@example.org', fullName: 'Robin Fixture', chapterId: 'chapter-fixture', initialRole: null, locale: 'xx' }]);
});
