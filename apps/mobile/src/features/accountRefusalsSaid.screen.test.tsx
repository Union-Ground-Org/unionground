// @vitest-environment jsdom
// #15979: the refusals of the account cards that sign in, change a password,
// a PIN or a key were drawn and never said. The real cards, the real waiting
// and the platform's own calls, on fictional data.
import { act, type ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccessibilityInfo, exposedElements, getExposed, press, render, setPlatform, type, type Rendered } from '../testing/reactNativeStandIn';
import { liveRegionOf } from '../testing/liveRegion';
import { AppCoverContext } from '../lib/appCover';
import { nativeCatalogLabel } from '../lib/nativeUiCopy';
import { PasswordChangeCard } from './PasswordChangeCard';

const app = vi.hoisted(() => ({
  memberLanguage: 'en' as 'en' | 'es', mode: 'authenticated', dashboard: null, sampleHat: null, liveSampleBackend: false, sampleEntryBusy: false,
  session: { user: { id: 'member-a', email: 'pat@example.test', identities: [] }, access_token: 'synthetic' },
  sessionRestricted: false, sessionPinRestrictionConfirmed: true, signOut: async () => undefined,
  signInWithNativeProvider: vi.fn(), stepUpWithPassword: vi.fn(), updatePassword: vi.fn(), addNativeSecurityKey: vi.fn(),
}));
const pinSave = vi.hoisted(() => vi.fn());
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('expo-router', () => ({ useIsFocused: () => true }));
vi.mock('expo-apple-authentication', () => ({ AppleAuthenticationButton: () => null, AppleAuthenticationButtonType: {}, AppleAuthenticationButtonStyle: {} }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('../components/Text', () => import('../testing/reactNativeStandIn'));
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('../lib/expansion', () => ({ configureExpansion: () => undefined }));
vi.mock('../state/AppProvider', () => ({ useApp: () => app }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => ({}) }));
vi.mock('../lib/config', () => ({ mobileConfig: { backendConfigured: true, supabaseUrl: 'https://example.test' } }));
vi.mock('../services/memberSwitches', () => ({ useMemberSwitch: () => true }));
vi.mock('../services/supabase', () => ({
  captureSessionWriter: () => ({ check: async () => 'current' }),
  getSupabaseClient: () => ({ auth: { passkey: { list: async () => ({ data: [], error: null }) } } }),
  loadMyMemberPinStatus: async () => ({ available: true, hasPin: false, reason: null, updatedAt: null, lockedUntil: null, sessionRestricted: false, otherPinSessions: 0 }),
  saveMyMemberPin: pinSave, endMyMemberPinSessions: vi.fn(), removeMyMemberPin: vi.fn(),
}));

let screen: Rendered | undefined;
const heard: string[] = [];
const settle = () => act(async () => { await new Promise((done) => { setTimeout(done, 5); }); });
beforeEach(() => {
  heard.length = 0;
  app.mode = 'authenticated';
  for (const call of [app.signInWithNativeProvider, app.stepUpWithPassword, app.updatePassword, app.addNativeSecurityKey, pinSave]) call.mockReset();
  vi.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation((...words: unknown[]) => { heard.push(String(words[0])); });
  vi.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions').mockImplementation((...words: unknown[]) => { heard.push(String(words[0])); });
});
afterEach(async () => { await screen?.unmount(); screen = undefined; setPlatform('ios'); vi.restoreAllMocks(); });

const UNKNOWN = 'Row for pat@example.test was refused.';
const PASSWORD = 'fictional passphrase 4711';
type Refusal = { card: ReactElement; fields?: [string, string][]; action: string; refuse: () => void; line: string; said?: string };
const CASES: [string, () => Refusal][] = [
  ['two different new passwords', () => ({ card: <PasswordChangeCard />, fields: [['Current password', 'old one'], ['New password', PASSWORD], ['Confirm new password', `${PASSWORD}x`]],
    action: 'Change password', refuse: () => undefined, line: 'The passwords do not match.' })],
  ['a new password', () => ({ card: <PasswordChangeCard />, fields: [['Current password', 'old one'], ['New password', PASSWORD], ['Confirm new password', PASSWORD]], action: 'Change password',
    refuse: () => { app.updatePassword.mockRejectedValue(new Error('For your security, sign out, sign in again, then try changing your password.')); },
    line: 'For your security, sign out, sign in again, then try changing your password.' })],
  ["a new password, in the server's own words", () => ({ card: <PasswordChangeCard />, fields: [['Current password', 'old one'], ['New password', PASSWORD], ['Confirm new password', PASSWORD]], action: 'Change password',
    refuse: () => { app.updatePassword.mockRejectedValue(new Error(UNKNOWN)); }, line: UNKNOWN, said: 'Your password change could not be confirmed. Try again.' })],
];

describe.each<['ios' | 'android', 'en' | 'es']>([['ios', 'en'], ['ios', 'es'], ['android', 'en'], ['android', 'es']])('on %s in %s', (os, language) => {
  const words = (english: string) => nativeCatalogLabel(language, english);
  const page = (card: ReactElement, covered = false) => <AppCoverContext.Provider value={covered ? 'covered' : 'none'}>{card}</AppCoverContext.Provider>;
  const open = async (card: ReactElement) => {
    setPlatform(os);
    app.memberLanguage = language;
    screen = await render(page(card));
    await settle();
    heard.length = 0;
  };
  // A card's heading can carry the words of its button.
  const tap = (action: string) => press(exposedElements(screen!.container).find((element) => element.getAttribute('role') === 'button'
    && [element.getAttribute('aria-label'), element.textContent].includes(words(action)))!);
  const submit = async ({ fields = [], action }: Refusal) => {
    for (const [label, value] of fields) await type(getExposed(screen!.container, words(label)), value);
    await tap(action);
  };
  const lines = (line: string) => [...screen!.container.querySelectorAll('span')].filter((element) => element.textContent === line);

  it.each(CASES)('says a refusal of %s once for each press, and no private word', async (_what, make) => {
    const refusal = make();
    refusal.refuse();
    await open(refusal.card);
    const said = words(refusal.said ?? refusal.line);
    for (const times of [1, 2]) {
      await submit(refusal);
      await settle();
      await screen!.rerender(page(refusal.card));
      await settle();
      expect(screen!.container.textContent).toContain(words(refusal.line));
      expect(heard).toEqual(Array.from({ length: times }, () => said));
    }
    expect(heard.join(' ')).not.toMatch(/pat@|4711|5829|old one/);
    // The line of the press stands in no live region; the match line under Confirm keeps its own.
    expect(lines(words(refusal.line)).some((line) => liveRegionOf(line) === undefined)).toBe(true);
    await screen!.rerender(page(refusal.card, true));
    await screen!.rerender(page(refusal.card));
    await settle();
    expect(heard).toHaveLength(2);
  });

  // The server's answer makes the app check the same account once more.
  it.each([true, false])('says a changed password once across the session check (answer during the check: %s)', async (during) => {
    let finish!: () => void;
    app.updatePassword.mockImplementation(() => new Promise<void>((resolve) => { finish = resolve; }));
    await open(<PasswordChangeCard />);
    await submit(CASES.find(([name]) => name === 'a new password')![1]());
    const check = async (mode: string) => { app.mode = mode; await screen!.rerender(page(<PasswordChangeCard />)); await settle(); };
    if (during) { await check('booting'); await act(async () => finish()); await settle(); expect(heard).toEqual([]); await check('authenticated'); }
    else { await act(async () => finish()); await settle(); await check('booting'); await check('authenticated'); }
    expect(heard).toEqual([words('Your password was changed.')]);
  });
});
