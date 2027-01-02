// @vitest-environment jsdom
// REQ-UNIONGROUND-LANGUAGES-ARE-A-PAIR-NOT-A-LIST-20261122, #9520, #12604:
// the member invitation card renders one language choice
// per entry in the one list and sends the one chosen. A stub third language
// exists only inside this test; the shipped list stays English and Spanish.
import { act, createElement as h, type PropsWithChildren } from 'react';
import type { Session } from '@supabase/supabase-js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { exposedNames, getExposed, press, render, type Rendered } from '../testing/reactNativeStandIn';
import { syncResumeDraftContext, type ResumeDraftReads } from '../lib/resumeDraftHolder';
import type * as shipped from '../../../../src/lib/languages.js';

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), fetch: vi.fn<typeof fetch>() }));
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
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../lib/useRequestGeneration', async () => {
  const { useLayoutEffect, useMemo } = await import('react');
  const { createRequestGeneration } = await import('../lib/requestGeneration');
  return { useRequestGeneration(scope: unknown) {
    const requests = useMemo(() => createRequestGeneration(), [scope]);
    useLayoutEffect(() => { requests.activate(); return requests.dispose; }, [requests]);
    return requests;
  } };
});
vi.mock('../lib/useNativeGroupClock', () => ({ useNativeGroupClock: () => ({ viewerZone: 'America/New_York' }) }));
vi.mock('expo-router', () => ({ useIsFocused: () => true }));
vi.mock('../lib/config', () => ({ mobileConfig: { backendConfigured: true, supabaseUrl: 'https://unionground-live.supabase.co', portalBaseUrl: 'https://app.unionground.example' } }));
vi.mock('../services/supabase', () => ({ createCapturedSessionRpcClient: () => ({ rpc: mocks.rpc }) }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => ({ foreground: '#21152C', input: '#FFFFFF', border: '#827486', mutedForeground: '#615568' }) }));
vi.mock('./ui', async () => {
  const { Text, View, Pressable } = await import('../testing/reactNativeStandIn');
  return {
    Card: View, Body: Text, Heading: Text,
    Notice: ({ children }: PropsWithChildren) => h(Text, { accessibilityRole: 'alert' }, children),
    Button: ({ label, onPress, disabled, selected }: { label: string; onPress: () => void; disabled?: boolean; selected?: boolean }) => h(Pressable, { accessibilityLabel: label, accessibilityRole: 'button', accessibilityState: { disabled: !!disabled, selected: !!selected }, disabled, onPress }, h(Text, null, label)),
  };
});

const session = { access_token: 'session-a', user: { id: 'member-a' } } as Session;
const app = { mode: 'authenticated', session, organizationID: 'org-a', dashboard: { member: { chapterID: 'chapter-a' } }, chapterMemberships: [{ chapterID: 'chapter-a', selected: true }], memberLanguage: 'en', authorizedRoles: [] as string[], resumeDraftReads: undefined as ResumeDraftReads | undefined };
vi.mock('../state/AppProvider', () => ({ useApp: () => { syncResumeDraftContext(app); return app; } }));
import { MemberInvitationCard } from './MemberInvitationCard';

let screen: Rendered | null = null;
async function fill(label: string, value: string) {
  const input = getExposed(screen!.container, label);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
beforeEach(() => {
  vi.clearAllMocks();
  syncResumeDraftContext({ mode: 'anonymous', session: null, organizationID: null });
  mocks.rpc.mockResolvedValue({ data: { switches: { 'features.member_invitations.enabled': true } }, error: null });
  mocks.fetch.mockResolvedValue(new Response(JSON.stringify({ accepted: true }), { status: 202 }));
  vi.stubGlobal('fetch', mocks.fetch);
});
afterEach(async () => { await screen?.unmount(); screen = null; vi.unstubAllGlobals(); });

it('offers one language choice per listed language, in list order, and sends the one chosen', async () => {
  screen = await render(h(MemberInvitationCard));
  // Exactly the listed languages, in list order, and nothing else in the group.
  expect(exposedNames(getExposed(screen.container, 'Their language')).filter((name) => name !== 'Their language')).toEqual(['English', 'Español', 'Stubbish']);
  expect(getExposed(screen.container, 'English').getAttribute('aria-selected')).toBe('true');
  await fill('Their name', 'Alex worker');
  await fill('Their email address', 'alex@example.test');
  await press(getExposed(screen.container, 'Stubbish'));
  expect(getExposed(screen.container, 'Stubbish').getAttribute('aria-selected')).toBe('true');
  expect(getExposed(screen.container, 'English').getAttribute('aria-selected')).toBe('false');
  await press(getExposed(screen.container, 'Send invitation'));
  expect(JSON.parse(String(mocks.fetch.mock.calls[0]?.[1]?.body))).toEqual({ action: 'member-send', fullName: 'Alex worker', email: 'alex@example.test', locale: 'xx' });
});
