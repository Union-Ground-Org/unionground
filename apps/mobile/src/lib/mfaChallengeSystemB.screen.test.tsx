// @vitest-environment jsdom
// UX-UNIONGROUND-PHONE-AUTHENTICATOR-CODE-SCREEN-OLD-BUTTONS-20261223
// (#15615): the code screen kept the old round mint buttons between two
// screens that draw button system B (standards 2.17). Mounts the screen with
// the real shared Button and reads what each one hands to its pressable
// surface, in both languages; what the buttons do is unchanged.
import { act, createElement as h, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccessibilityInfo, getExposed, render, setPlatform, type, type Rendered } from '../testing/reactNativeStandIn';
import { AppCoverContext } from './appCover';
import { button as systemB } from '../theme/buttonSystem';
import palette from '../theme/palette.json';

type Surface = { style: Record<string, unknown>; onPress?: () => void; disabled?: boolean; hint?: string; testID?: string; state?: { disabled?: boolean; busy?: boolean } };
const port = vi.hoisted(() => ({
  language: 'en' as 'en' | 'es',
  assuranceUnavailable: false,
  reason: 'assurance' as 'assurance' | 'offline',
  signOutBusy: false,
  surfaces: new Map<string, unknown>(),
  titleLines: new Map<string, number | undefined>(),
  verifyMfa: vi.fn<(code: string) => Promise<void>>(),
  retry: vi.fn<() => Promise<void>>(),
  signOut: vi.fn<(options: object) => Promise<void>>(),
  finishMfaRecovery: vi.fn<() => Promise<boolean>>(),
  replace: vi.fn<(href: string) => void>(),
}));
type StandIn = typeof import('../testing/reactNativeStandIn');
vi.mock('react-native', async () => {
  const kit: StandIn = await import('../testing/reactNativeStandIn');
  return { ...kit, Text: (props: Parameters<StandIn['Text']>[0]) => {
    if (props.accessibilityRole === 'header') port.titleLines.set(String(props.children), props.numberOfLines);
    return kit.Text(props);
  } };
});
vi.mock('react-native-safe-area-context', () => ({ SafeAreaView: 'div', useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock('react-native-screens/experimental', () => ({ ScrollViewMarker: 'div' }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-router', () => ({
  Redirect: () => null,
  useLocalSearchParams: () => ({}),
  useRouter: () => ({ push: vi.fn(), replace: port.replace, dismissTo: vi.fn(), back: vi.fn(), canGoBack: () => false }),
}));
vi.mock('../services/haptics', () => ({ haptics: { select: async () => undefined } }));
vi.mock('../components/TopChrome', () => ({ FrostedCapsule: () => null, TopRamp: () => null, withAlpha: (hex: string) => hex }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../state/AppProvider', () => ({ useApp: () => ({
  session: { access_token: 'fixture-token', user: { id: 'member-fictional' } }, mode: 'mfaRequired', memberLanguage: port.language, dashboard: null,
  assuranceUnavailable: port.assuranceUnavailable, assuranceUnavailableReason: port.assuranceUnavailable ? port.reason : null,
  signOutBusy: port.signOutBusy, signOutError: null, verifyMfa: port.verifyMfa, retrySessionAuthentication: port.retry, signOut: port.signOut,
  beginMfaRecovery: () => ({ userID: 'member-fictional' }), finishMfaRecovery: port.finishMfaRecovery, confirmMfaRecoveryGlobalSignOut: vi.fn(),
}) }));
vi.mock('../services/supabase', () => ({ getSupabaseClient: () => ({
  auth: { getSession: async () => ({ data: { session: { access_token: 'fixture-token', user: { id: 'member-fictional' } } } }) },
}) }));
vi.mock('../lib/config', async () => {
  const { TEST_BACKENDS } = await import('../test/backends');
  return { mobileConfig: { backendConfigured: true, supabaseUrl: TEST_BACKENDS.sample.supabaseUrl, portalBaseUrl: 'https://sample.unionground.example' } };
});
vi.mock('../state/useLowData', () => ({ useLowData: () => ({ signals: { connected: true } }) }));
vi.mock('../lib/storeDemoCopy', () => ({ deviceLanguage: () => port.language }));
vi.mock('../services/nativeQuickActionRoutes', () => ({ nativeQuickActionDestinationPath: () => null }));
vi.mock('../lib/useBusinessWriter', () => ({ useBusinessOperation: (setKind: (kind: string | null) => void) => [
  async (kind: string, run: () => Promise<void>) => { setKind(kind); try { await run(); } finally { setKind(null); } },
] }));
// Named first: the pinned Semgrep parser refuses an inline `typeof import()` generic.
type PressableScaleModule = typeof import('../components/PressableScale');
vi.mock('../components/PressableScale', async (original) => ({
  ...(await original<PressableScaleModule>()),
  PressableScale: ({ style, accessibilityLabel, accessibilityHint, accessibilityState, onPress, disabled, testID, children }: {
    style?: unknown; accessibilityLabel?: string; accessibilityHint?: string; accessibilityState?: Surface['state']; onPress?: () => void; disabled?: boolean; testID?: string; children?: ReactNode;
  }) => {
    const flat = Object.assign({}, ...([style].flat(Infinity) as Record<string, unknown>[]).filter(Boolean));
    port.surfaces.set(String(accessibilityLabel), { style: flat, onPress, disabled, hint: accessibilityHint, state: accessibilityState, testID } satisfies Surface);
    return h('div', { role: 'button', 'aria-label': accessibilityLabel }, children);
  },
}));

import MfaChallengeScreen from '../../app/mfa-challenge';
import { setPhoneFeatureReleasesForTests } from '../services/phoneFeatureRelease';

const COPY = {
  en: {
    field: 'Authenticator code', verify: 'Verify code', verifying: 'Verifying…', setup: 'Set up two-step sign-in on the Union Ground website',
    signOut: 'Sign out on this phone', guides: 'Saved guides and notes', digits: 'Enter all 6 digits of the code from your authenticator app to continue.',
    wait: 'Wait for the current action to finish.', wrong: 'That code could not be verified. Try the current code from your authenticator app.',
    recovery: 'Use a recovery code', recoveryField: 'One-time recovery code', recover: 'Recover account', recovering: 'Recovering…', finish: 'Finish signing out',
    checking: 'Checking…', retry: 'Try again',
  },
  es: {
    field: 'Código del autenticador', verify: 'Verificar código', verifying: 'Verificando…', setup: 'Configurar el inicio de sesión en dos pasos en el sitio web de Union Ground',
    signOut: 'Cerrar sesión en este teléfono', guides: 'Guías y notas guardadas', digits: 'Escribe los 6 dígitos del código de tu autenticador para continuar.',
    wait: 'Espera a que termine la acción en curso.', wrong: 'No se pudo verificar ese código. Inténtalo con el código actual de tu aplicación de autenticación.',
    recovery: 'Usar un código de recuperación', recoveryField: 'Código de recuperación de un solo uso', recover: 'Recuperar la cuenta', recovering: 'Recuperando…', finish: 'Terminar de cerrar la sesión',
    checking: 'Comprobando…', retry: 'Reintentar',
  },
} as const;
const surface = (label: string) => {
  const found = port.surfaces.get(label) as Surface | undefined;
  if (!found) throw new Error(`No button "${label}"; drawn: ${JSON.stringify([...port.surfaces.keys()])}`);
  return found;
};

let view: Rendered | null = null;
async function open() {
  view = await render(h(MfaChallengeScreen));
  return view.container;
}
const pressButton = (label: string) => act(async () => { surface(label).onPress?.(); });

beforeEach(() => {
  setPhoneFeatureReleasesForTests(['phone_offline_and_low_data']);
  port.language = 'en'; port.assuranceUnavailable = false; port.reason = 'assurance'; port.signOutBusy = false;
  port.verifyMfa.mockReset().mockResolvedValue(undefined); port.retry.mockReset(); port.signOut.mockReset().mockResolvedValue(undefined);
  port.finishMfaRecovery.mockReset().mockResolvedValue(false); port.replace.mockReset(); port.surfaces.clear();
});
afterEach(async () => { await view?.unmount(); view = null; setPlatform('ios'); vi.unstubAllGlobals(); });

function expectRole(label: string, role: 'primary' | 'secondary') {
  expect(surface(label).style, label).toMatchObject({
    backgroundColor: systemB[role].fill, borderColor: systemB[role].edge, borderStyle: 'solid',
    borderWidth: systemB.edgeWidth, borderRadius: systemB.radius, minHeight: systemB.minHeight,
  });
}
function expectHeld(label: string, reason: string) {
  expect(surface(label).style, label).toMatchObject({
    backgroundColor: systemB.disabled.fill, borderColor: systemB.disabled.edge, borderStyle: systemB.disabled.edgeStyle, borderRadius: systemB.radius,
  });
  expect(surface(label).state, label).toMatchObject({ disabled: true, busy: false });
  expect(surface(label).hint, label).toBe(reason);
}

describe.each(['ios', 'android'] as const)('the authenticator code screen on %s', (os) => {
  beforeEach(() => setPlatform(os));

  // #15979: TalkBack never said a refused code.
  it.each(['en', 'es'] as const)('says a refused code once for each press in %s, and only where it is drawn', async (language) => {
    const heard: string[] = [];
    const hear = (...words: unknown[]) => { heard.push(String(words[0])); };
    vi.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(hear);
    vi.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions').mockImplementation(hear);
    const settle = () => act(async () => { await new Promise((done) => { setTimeout(done, 5); }); });
    port.language = language;
    const copy = COPY[language];
    const page = (covered = false) => h(AppCoverContext.Provider, { value: covered ? 'covered' : 'none' }, h(MfaChallengeScreen));
    view = await render(page());
    port.verifyMfa.mockRejectedValue(new Error('private reply'));
    await type(getExposed(view.container, copy.field), '582914');
    for (const times of [1, 2]) {
      await pressButton(copy.verify);
      await settle();
      expect(heard).toEqual(Array.from({ length: times }, () => copy.wrong));
    }
    // It waits behind the cover; the offline page that comes then does not draw it.
    await view.rerender(page(true));
    await pressButton(copy.verify);
    port.assuranceUnavailable = true; port.reason = 'offline';
    await view.rerender(page());
    await settle();
    expect(view.container.textContent).not.toContain(copy.wrong);
    expect(heard).toHaveLength(2);
    port.assuranceUnavailable = false;
    for (const covered of [false, true, false]) { await view.rerender(page(covered)); await settle(); }
    expect(view.container.textContent).toContain(copy.wrong);
    expect(heard).toEqual([copy.wrong, copy.wrong, copy.wrong]);
    vi.restoreAllMocks();
  });

  it.each(['en', 'es'] as const)('draws its buttons in system B in %s', async (language) => {
    port.language = language;
    const copy = COPY[language];
    const container = await open();
    // Before six digits: the dashed look with the rule written under it.
    expectHeld(copy.verify, copy.digits);
    expect(container.textContent).toContain(copy.digits);
    for (const label of [copy.setup, copy.guides, copy.signOut]) expectRole(label, 'secondary');
    await type(getExposed(container, copy.field), '582914');
    expectRole(copy.verify, 'primary');
    expect(container.textContent).not.toContain(copy.digits);
    // Monday's function score signs in through this handle.
    expect(surface(copy.signOut).testID).toBe('native-security-sign-out');
    await pressButton(copy.signOut);
    expect(port.signOut).toHaveBeenCalledExactlyOnceWith({ showDeviceNotice: true });
  });

  it.each(['en', 'es'] as const)('says a wrong code is wrong and stays on the screen in %s', async (language) => {
    port.language = language;
    const copy = COPY[language];
    let refuse!: (error: Error) => void;
    port.verifyMfa.mockReturnValue(new Promise<void>((_resolve, reject) => { refuse = reject; }));
    const container = await open();
    await type(getExposed(container, copy.field), '582914');
    await pressButton(copy.verify);
    // The working button keeps its green fill and says it is busy; Sign out waits.
    expectRole(copy.verifying, 'primary');
    expect(surface(copy.verifying).state).toMatchObject({ disabled: true, busy: true });
    expectHeld(copy.signOut, copy.wait);
    expect(container.textContent).toContain(copy.wait);
    await pressButton(copy.signOut);
    expect(port.signOut).not.toHaveBeenCalled();

    await act(async () => { refuse(new Error('Invalid TOTP code entered')); });
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(copy.wrong);
    expect((getExposed(container, copy.field) as HTMLInputElement).value).toBe('582914');
    expect(port.verifyMfa).toHaveBeenCalledExactlyOnceWith('582914');
    expect(port.replace).not.toHaveBeenCalled();
    expectRole(copy.verify, 'primary');
    expectRole(copy.signOut, 'secondary');
  });
});

describe('buttons held by other work on the code screen', () => {
  it.each(['en', 'es'] as const)('names the wait while a recovery runs, then the unfinished sign-out, in %s', async (language) => {
    port.language = language;
    const copy = COPY[language];
    let answer!: (response: Response) => void;
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => { answer = resolve; })));
    const container = await open();
    await type(getExposed(container, copy.field), '582914');
    await act(async () => { getExposed(container, copy.recovery).click(); });
    await type(getExposed(container, copy.recoveryField), 'UG-AAAA-BBBB-CCCC-DDDD');
    expectRole(copy.recover, 'primary');
    await pressButton(copy.recover);
    expectRole(copy.recovering, 'primary');
    expect(surface(copy.recovering).state).toMatchObject({ disabled: true, busy: true });
    for (const label of [copy.verify, copy.signOut]) expectHeld(label, copy.wait);

    // Accepted, but this phone has not finished signing out: only that is left to do.
    await act(async () => { answer(Response.json({ recovered: true, sessionsRevoked: true })); });
    expectRole(copy.finish, 'primary');
    for (const label of [copy.verify, copy.signOut]) expectHeld(label, copy.finish);
    await pressButton(copy.verify);
    expect(port.verifyMfa).not.toHaveBeenCalled();
  });

  it.each(['en', 'es'] as const)('draws the security check retry the same way in %s', async (language) => {
    port.language = language;
    port.assuranceUnavailable = true;
    const copy = COPY[language];
    let release!: () => void;
    port.retry.mockReturnValue(new Promise<void>((resolve) => { release = resolve; }));
    await open();
    expectRole(copy.retry, 'primary');
    expectRole(copy.signOut, 'secondary');
    await pressButton(copy.retry);
    expectRole(copy.checking, 'primary');
    expectHeld(copy.signOut, copy.wait);
    await act(async () => { release(); });
    expectRole(copy.signOut, 'secondary');
  });

  // #16989: at the largest text both titles lost their end after two lines, in both languages.
  it.each<'en' | 'es'>(['en', 'es'])('never cuts its title in %s', async (language) => {
    port.language = language;
    port.titleLines.clear();
    await open();
    await view?.unmount();
    port.assuranceUnavailable = true;
    await open();
    expect([...port.titleLines]).toEqual((language === 'es'
      ? ['Introduce el código de tu autenticador', 'Confirmando la seguridad de la cuenta']
      : ['Enter your authenticator code', 'Confirming account security']).map((title) => [title, undefined]));
  });

  // #15658: Try again showed a spinner for whatever action was running.
  it.each(['en', 'es'] as const)('holds the security check retry, without a spinner, while a recovery runs in %s', async (language) => {
    port.language = language;
    const copy = COPY[language];
    let answer!: (response: Response) => void;
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => { answer = resolve; })));
    const container = await open();
    await act(async () => { getExposed(container, copy.recovery).click(); });
    await type(getExposed(container, copy.recoveryField), 'UG-AAAA-BBBB-CCCC-DDDD');
    await pressButton(copy.recover);
    // The session check fails while the recovery is still being sent.
    port.assuranceUnavailable = true;
    await view!.rerender(h(MfaChallengeScreen));
    expectHeld(copy.retry, copy.wait);
    expect(container.textContent).toContain(copy.wait);
    await pressButton(copy.retry);
    expect(port.retry).not.toHaveBeenCalled();
    // Refused: the retry is available again and works.
    await act(async () => { answer(new Response(null, { status: 400 })); });
    expectRole(copy.retry, 'primary');
    expect(container.textContent).not.toContain(copy.wait);
    port.retry.mockResolvedValue(undefined);
    await pressButton(copy.retry);
    expect(port.retry).toHaveBeenCalledOnce();
  });

  it('holds the security check retry while this phone signs out', async () => {
    port.assuranceUnavailable = true;
    port.signOutBusy = true;
    await open();
    expectHeld(COPY.en.retry, COPY.en.wait);
    await pressButton(COPY.en.retry);
    expect(port.retry).not.toHaveBeenCalled();
    expect(surface(COPY.en.signOut).state).toMatchObject({ disabled: true, busy: true });
  });

  it('holds Finish signing out, without a spinner, while a retry ends offline', async () => {
    const copy = COPY.en;
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ recovered: true, sessionsRevoked: true })));
    const container = await open();
    await act(async () => { getExposed(container, copy.recovery).click(); });
    await type(getExposed(container, copy.recoveryField), 'UG-AAAA-BBBB-CCCC-DDDD');
    await pressButton(copy.recover);
    port.assuranceUnavailable = true;
    await view!.rerender(h(MfaChallengeScreen));
    let release!: () => void;
    port.retry.mockReturnValue(new Promise<void>((resolve) => { release = resolve; }));
    await pressButton(copy.retry);
    port.reason = 'offline';
    await view!.rerender(h(MfaChallengeScreen));
    expectHeld(copy.finish, copy.wait);
    await act(async () => { release(); });
    expectRole(copy.finish, 'secondary');
  });

  it('shows the sign-out itself as the working button', async () => {
    port.signOutBusy = true;
    await open();
    expectRole(COPY.en.signOut, 'secondary');
    expect(surface(COPY.en.signOut).state).toMatchObject({ disabled: true, busy: true });
  });
});
