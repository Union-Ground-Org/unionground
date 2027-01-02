// @vitest-environment jsdom
// BUG-UNIONGROUND-BLOCKED-BUTTON-GIVES-NO-REASON-SIGN-IN-AND-ACCOUNT-20261122
// (#9458, the phone twin of W1-2, from the record's Nov 22 comment): on the
// phone's two-step challenge, "Recover account" stayed grey until the hidden
// 18 to 32 character rule passed, and the box stripped characters with no
// sentence. The box now says what a code looks like and the button carries
// its reason (the shared Button keeps it pressable and shows it on a press).
import { act, createElement as h, type ClipboardEvent, type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type PropsWithChildren } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RECOVERY_CODE_MAX, RECOVERY_CODE_MIN } from '../../../../src/lib/authenticatorCode.js';
import { MFA_RECOVERY_CODE_MAX, MFA_RECOVERY_CODE_MIN, mfaRecoveryCodeAccepted } from './mfaRecovery';

const app = vi.hoisted(() => ({
  memberLanguage: 'en' as 'en' | 'es' | null,
  privacyCoverLanguage: null as 'en' | 'es' | null,
  deviceLanguage: 'en' as 'en' | 'es',
  assuranceUnavailable: false,
  reason: null as 'offline' | 'assurance' | null,
  connected: null as boolean | null,
  openURL: vi.fn<() => Promise<void>>(),
  signOut: vi.fn<() => Promise<void>>(),
  signOutError: null as string | null,
  retrySessionAuthentication: vi.fn<() => Promise<void>>(),
  verifyMfa: vi.fn<(code: string) => Promise<void>>(),
  beginMfaRecovery: vi.fn(() => ({ userID: 'member-fictional' })),
  finishMfaRecovery: vi.fn<() => Promise<boolean>>(),
}));
vi.mock('../state/AppProvider', () => ({ useApp: () => ({
  session: { access_token: 'fixture-token', user: { id: 'member-fictional' } }, mode: 'mfa', memberLanguage: app.memberLanguage, privacyCoverLanguage: app.privacyCoverLanguage, dashboard: null,
  assuranceUnavailable: app.assuranceUnavailable, assuranceUnavailableReason: app.reason, signOutError: app.signOutError,
  verifyMfa: app.verifyMfa, beginMfaRecovery: app.beginMfaRecovery, finishMfaRecovery: app.finishMfaRecovery, confirmMfaRecoveryGlobalSignOut: vi.fn(),
  retrySessionAuthentication: app.retrySessionAuthentication, signOut: app.signOut,
}) }));
vi.mock('expo-router', () => ({ Redirect: () => null, useLocalSearchParams: () => ({}), useRouter: () => ({ push: vi.fn(), replace: vi.fn(), dismissTo: vi.fn() }) }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock('../lib/announce', () => ({ announceForAccessibility: vi.fn(), queueAccessibilityAnnouncement: () => () => undefined }));
vi.mock('../lib/config', async () => {
  const { TEST_BACKENDS } = await import('../test/backends');
  return { mobileConfig: { backendConfigured: true, supabaseUrl: TEST_BACKENDS.sample.supabaseUrl, portalBaseUrl: 'https://sample.unionground.example' } };
});
vi.mock('../state/useLowData', () => ({ useLowData: () => ({ signals: { connected: app.connected } }) }));
vi.mock('../lib/storeDemoCopy', () => ({ deviceLanguage: () => app.deviceLanguage }));
vi.mock('../services/nativeQuickActionRoutes', () => ({ nativeQuickActionDestinationPath: () => null }));
vi.mock('../services/supabase', () => ({ getSupabaseClient: () => ({
  auth: { getSession: async () => ({ data: { session: { access_token: 'fixture-token', user: { id: 'member-fictional' } } } }) },
}) }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => ({ background: '#fff', foreground: '#111', border: '#333', input: '#fff', primary: '#111', destructive: '#900', appearance: 'light' }) }));
vi.mock('../theme/typeface', () => ({ typeface: { controlStrong: {} } }));
vi.mock('../lib/useBusinessWriter', () => ({ useBusinessOperation: (setKind: (kind: string | null) => void) => [
  async (kind: string, run: () => Promise<void>) => {
    setKind(kind);
    try { await run(); } finally { setKind(null); }
  },
] }));
vi.mock('../components/ui', () => ({
  Heading: ({ children }: PropsWithChildren) => h('h2', null, children),
  Notice: ({ children }: PropsWithChildren) => h('p', { role: 'alert' }, children),
  Body: ({ children, accessibilityRole }: PropsWithChildren<{ accessibilityRole?: string }>) => h('p', { role: accessibilityRole }, children),
  Button: ({ label, disabled, disabledReason, onPress }: { label: string; disabled?: boolean; disabledReason?: string; onPress: () => void }) =>
    h('button', { disabled, 'data-disabled-reason': disabledReason || undefined, onClick: onPress }, label),
}));
vi.mock('react-native', () => ({
  StyleSheet: { create: <T,>(styles: T) => styles },
  Platform: { OS: 'android' },
  Linking: { openURL: app.openURL },
  View: ({ children }: PropsWithChildren) => h('div', null, children),
  ScrollView: ({ children }: PropsWithChildren) => h('div', null, children),
  KeyboardAvoidingView: ({ children }: PropsWithChildren) => h('div', null, children),
  Pressable: ({ children, accessibilityLabel, onPress }: PropsWithChildren<{ accessibilityLabel: string; onPress: () => void }>) => h('button', { 'aria-label': accessibilityLabel, onClick: onPress }, children),
  Text: ({ children }: PropsWithChildren) => h('span', null, children),
  TextInput: ({ accessibilityLabel, value, onChangeText, editable }: { accessibilityLabel: string; value: string; onChangeText: (value: string) => void; editable?: boolean }) =>
    h('input', { 'aria-label': accessibilityLabel, value, disabled: editable === false, onInput: (event: FormEvent<HTMLInputElement>) => onChangeText(event.currentTarget.value) }),
}));
vi.mock('../components/Text', () => ({
  Text: ({ children }: PropsWithChildren) => h('span', null, children),
  TextInput: ({ accessibilityLabel, value, onChangeText, onSubmitEditing, editable, maxLength }: {
    accessibilityLabel: string; value: string; onChangeText: (value: string) => void;
    onSubmitEditing?: () => void; editable?: boolean; maxLength?: number;
  }) => {
    // React Native applies maxLength to the raw update before calling onChangeText.
    const change = (raw: string) => onChangeText(raw.slice(0, maxLength));
    return h('input', {
      'aria-label': accessibilityLabel, value, disabled: editable === false,
      onInput: (event: FormEvent<HTMLInputElement>) => change(event.currentTarget.value),
      onPaste: (event: ClipboardEvent<HTMLInputElement>) => change(event.clipboardData.getData('text')),
      onKeyDown: (event: ReactKeyboardEvent<HTMLInputElement>) => {
        if (event.key === 'Enter') onSubmitEditing?.();
      },
    });
  },
}));

import MfaChallengeScreen from '../../app/mfa-challenge';
import { setPhoneFeatureReleasesForTests } from '../services/phoneFeatureRelease';
import { globalSignOutIncompleteSignedOutMessage } from '../services/signOutFailure';
import { nativeCatalogLabel } from './nativeUiCopy';

let root: Root;
let host: HTMLDivElement;
const recoverButton = () => [...host.querySelectorAll('button')].find(item => item.textContent === (app.memberLanguage === 'es' ? 'Recuperar la cuenta' : 'Recover account'))!;
const recoveryInput = () => host.querySelector<HTMLInputElement>(`input[aria-label="${app.memberLanguage === 'es' ? 'Código de recuperación de un solo uso' : 'One-time recovery code'}"]`)!;
async function openRecovery() {
  const label = app.memberLanguage === 'es' ? 'Usar un código de recuperación' : 'Use a recovery code';
  await act(async () => host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!.click());
}
async function typeCode(value: string) {
  const input = recoveryInput();
  await act(async () => { input.value = value; input.dispatchEvent(new Event('input', { bubbles: true })); });
}
async function pasteCode(value: string) {
  const paste = Object.assign(new Event('paste', { bubbles: true }), { clipboardData: { getData: () => value } });
  await act(async () => recoveryInput().dispatchEvent(paste));
}
// The offline guides are released unless a case holds them (#12991).
beforeEach(() => { setPhoneFeatureReleasesForTests(['phone_offline_and_low_data']); app.verifyMfa.mockReset(); app.retrySessionAuthentication.mockReset(); app.assuranceUnavailable = false; app.reason = null; app.connected = null; app.openURL.mockReset().mockResolvedValue(undefined); app.signOut.mockReset(); app.signOutError = null; app.memberLanguage = 'en'; app.privacyCoverLanguage = null; app.deviceLanguage = 'en'; Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }); host = document.createElement('div'); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

describe('two-step fallback actions use the current language (#9502)', () => {
  const button = (label: string) => [...host.querySelectorAll('button')].find(item => item.textContent === label);

  it.each<['en' | 'es', boolean, string]>([
    ['en', false, 'Saved guides and notes'], ['es', false, 'Guías y notas guardadas'],
    ['en', true, 'Saved guides and notes'], ['es', true, 'Guías y notas guardadas'],
  ])('labels public downloads in %s when the security check is unavailable: %s', async (language, unavailable, label) => {
    app.memberLanguage = language;
    app.assuranceUnavailable = unavailable;
    await act(async () => root.render(h(MfaChallengeScreen)));
    expect(button(label)).toBeDefined();
    if (language === 'es') expect(button('Saved guides and notes')).toBeUndefined();
  });

  it.each<['en' | 'es', string, string]>([
    ['en', 'Try again', 'Checking…'], ['es', 'Reintentar', 'Comprobando…'],
  ])('labels the security retry and its pending state in %s', async (language, retry, checking) => {
    app.memberLanguage = language;
    app.assuranceUnavailable = true;
    let release!: () => void;
    app.retrySessionAuthentication.mockReturnValue(new Promise<void>(resolve => { release = resolve; }));
    await act(async () => root.render(h(MfaChallengeScreen)));
    const action = button(retry);
    try {
      expect.soft(action).toBeDefined();
      await act(async () => (action ?? button('Try again'))?.click());
      expect(button(checking)?.disabled).toBe(true);
      expect(app.retrySessionAuthentication).toHaveBeenCalledOnce();
    } finally { await act(async () => release()); }
    expect(button(retry)?.disabled).toBe(false);
  });
});

describe('the support line follows the current language (#15510)', () => {
  // #16989: an unanswered check on return clears the profile. The person's last known language still decides, not the phone's.
  it.each<['en' | 'es', 'en' | 'es', string, string]>([
    ['es', 'en', 'Confirmando la seguridad de la cuenta', 'Reintentar'],
    ['en', 'es', 'Confirming account security', 'Try again'],
  ])('keeps %s after an unanswered session check on a phone set to %s', async (remembered, deviceLanguage, shown, retry) => {
    app.memberLanguage = null;
    app.privacyCoverLanguage = remembered;
    app.deviceLanguage = deviceLanguage;
    app.assuranceUnavailable = true;
    app.reason = 'assurance';
    await act(async () => root.render(h(MfaChallengeScreen)));
    expect(host.textContent).toContain(shown);
    expect([...host.querySelectorAll('button')].map((button) => button.textContent)).toContain(retry);
  });
});

describe('a joined sign-out warning on the two-step screen (#15510)', () => {
  it('reads in Spanish from end to end', async () => {
    app.memberLanguage = 'es';
    app.signOutError = globalSignOutIncompleteSignedOutMessage('An interrupted attachment upload could not be recovered securely. Keep protected data locked and try again.');
    await act(async () => root.render(h(MfaChallengeScreen)));
    const shown = host.querySelector('[role="alert"]')?.textContent ?? '';
    expect(shown).toBe(globalSignOutIncompleteSignedOutMessage('An interrupted attachment upload could not be recovered securely. Keep protected data locked and try again.', (text) => nativeCatalogLabel('es', text)));
    expect(shown).not.toMatch(/interrupted|did not finish/);
  });
});

describe('offline account access and online two-step setup (#12137)', () => {
  const button = (label: string) => [...host.querySelectorAll('button')].find(item => item.textContent === label);

  it('offers only public downloads when the account check confirms the phone is offline', async () => {
    app.assuranceUnavailable = true;
    app.reason = 'offline';
    app.connected = true;
    await act(async () => root.render(h(MfaChallengeScreen)));
    expect(host.querySelector('h2')?.textContent).toBe("You're offline");
    expect([...host.querySelectorAll('button')].map(item => item.textContent)).toEqual(['Saved guides and notes']);
  });

  it('offers no public downloads while the offline guides are held (#12991)', async () => {
    setPhoneFeatureReleasesForTests([]);
    app.assuranceUnavailable = true;
    app.reason = 'offline';
    app.connected = true;
    await act(async () => root.render(h(MfaChallengeScreen)));
    expect(host.querySelector('h2')?.textContent).toBe("You're offline");
    expect(host.textContent).not.toContain('Saved guides and notes');
  });

  it('keeps a usable code challenge on an unvalidated Android network', async () => {
    app.connected = false;
    await act(async () => root.render(h(MfaChallengeScreen)));
    expect(host.querySelector('h2')?.textContent).toBe('Enter your authenticator code');
    expect(button('Verify code')).toBeDefined();
  });

  it('can finish accepted recovery locally after a connection drops', async () => {
    const send = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ recovered: true, sessionsRevoked: true }));
    vi.stubGlobal('fetch', send);
    app.finishMfaRecovery.mockReset().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    await act(async () => root.render(h(MfaChallengeScreen)));
    await openRecovery();
    await typeCode('UG-AAAA-BBBB-CCCC-DDDD');
    await act(async () => recoverButton().click());
    expect(app.finishMfaRecovery).toHaveBeenCalledTimes(1);

    app.assuranceUnavailable = true;
    app.reason = 'offline';
    await act(async () => root.render(h(MfaChallengeScreen)));
    expect(host.textContent).toContain('Recovery code accepted. Finish signing out on this device');
    expect([...host.querySelectorAll('button')].map(item => item.textContent)).toEqual(['Saved guides and notes', 'Finish signing out']);
    await act(async () => button('Finish signing out')?.click());
    expect(app.finishMfaRecovery).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenCalledOnce();
  });

  it.each<['en' | 'es', string]>([
    ['en', 'You’re still signed in on this phone. Reconnect to sign out; it won’t happen automatically.'],
    ['es', 'La sesión sigue abierta en este teléfono. Vuelve a conectarte para cerrarla; no se cerrará automáticamente.'],
  ])('explains the offline sign-out result in %s', async (language, expected) => {
    app.memberLanguage = language;
    app.assuranceUnavailable = true;
    app.reason = 'offline';
    await act(async () => root.render(h(MfaChallengeScreen)));
    expect(host.textContent).toContain(expected);
    expect(app.signOut).not.toHaveBeenCalled();
  });

  it.each([false, true])('explains the extra check and why it protects the account when online (unavailable=%s)', async (unavailable) => {
    app.assuranceUnavailable = unavailable;
    app.connected = true;
    await act(async () => root.render(h(MfaChallengeScreen)));
    expect(host.textContent).toContain('Two-step sign-in adds a code from an authenticator app to protect your account if someone learns your password.');
  });

  it('names the Union Ground website and keeps the demo destination even if a browser does not open', async () => {
    app.connected = true;
    app.openURL.mockRejectedValueOnce(new Error('browser unavailable'));
    await act(async () => root.render(h(MfaChallengeScreen)));
    const setup = button('Set up two-step sign-in on the Union Ground website');
    expect(setup).toBeDefined();
    await act(async () => setup?.click());
    expect(app.openURL).toHaveBeenCalledWith('https://sample.unionground.example/m/settings/security');
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Settings > Security on the Union Ground website');
  });

  it('says the online sign-out applies to this phone and reports a failed attempt in Spanish', async () => {
    app.connected = true;
    app.memberLanguage = 'es';
    app.assuranceUnavailable = true;
    app.reason = 'assurance';
    await act(async () => root.render(h(MfaChallengeScreen)));
    const signOut = button('Cerrar sesión en este teléfono');
    expect(signOut).toBeDefined();
    await act(async () => signOut?.click());
    expect(app.signOut).toHaveBeenCalledOnce();
    app.signOutError = 'You are still signed in on this phone. Sign-out is incomplete. Notifications may be paused; reconnect and finish signing out.';
    await act(async () => root.render(h(MfaChallengeScreen)));
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Tu sesión sigue abierta en este teléfono. No se completó el cierre de sesión');
  });
});

const connectionMessage = 'Could not reach Union Ground. Check your connection and try again.';
const unavailableMessage = 'Two-step sign-in is unavailable right now. Try again later.';
const rateLimitMessage = 'Too many sign-in attempts. Wait a while, then try again.';
const codeRefusal = 'That authenticator code could not be verified.';
it.each<['en' | 'es', string, string, string, string]>([
  ['en', 'Authenticator code', 'Verify code', connectionMessage, connectionMessage],
  ['es', 'Código del autenticador', 'Verificar código', connectionMessage, 'No se pudo conectar con Union Ground. Revisa tu conexión y vuelve a intentarlo.'],
  ['en', 'Authenticator code', 'Verify code', unavailableMessage, unavailableMessage],
  ['es', 'Código del autenticador', 'Verificar código', unavailableMessage, 'El inicio de sesión en dos pasos no está disponible ahora. Vuelve a intentarlo más tarde.'],
  ['en', 'Authenticator code', 'Verify code', rateLimitMessage, rateLimitMessage],
  ['es', 'Código del autenticador', 'Verificar código', rateLimitMessage, 'Demasiados intentos de inicio de sesión. Se puede volver a intentar en un rato.'],
  ['en', 'Authenticator code', 'Verify code', codeRefusal, 'That code could not be verified. Try the current code from your authenticator app.'],
  ['es', 'Código del autenticador', 'Verificar código', codeRefusal, 'No se pudo verificar ese código. Inténtalo con el código actual de tu aplicación de autenticación.'],
])('keeps the code and announces the %s two-step failure', async (language, field, action, failure, message) => {
  app.memberLanguage = language;
  app.verifyMfa.mockRejectedValueOnce(new Error(failure));
  await act(async () => root.render(h(MfaChallengeScreen)));
  const input = host.querySelector<HTMLInputElement>(`input[aria-label="${field}"]`)!;
  await act(async () => { input.value = '582914'; input.dispatchEvent(new Event('input', { bubbles: true })); });
  const verify = [...host.querySelectorAll('button')].find((button) => button.textContent === action)!;
  await act(async () => verify.click());
  expect(app.verifyMfa).toHaveBeenCalledWith('582914');
  expect(input.value).toBe('582914');
  expect(verify.disabled).toBe(false);
  expect(host.querySelector('[role="alert"]')?.textContent).toBe(message);
});

describe('phone recovery code: Recover account says why it is unavailable (#9458)', () => {
  it.each<['profile' | 'device', 'en' | 'es' | null, 'en' | 'es']>([
    ['profile', 'es', 'en'],
    ['device', null, 'es'],
  ])('uses Spanish for the whole code prompt from the %s language', async (_, profile, device) => {
    app.memberLanguage = profile;
    app.deviceLanguage = device;
    await act(async () => root.render(h(MfaChallengeScreen)));
    expect.soft(host.querySelector('h2')?.textContent).toBe('Introduce el código de tu autenticador');
    expect.soft(host.textContent).toContain('Abre tu aplicación de autenticación');
    expect.soft(host.querySelector('input[aria-label="Código del autenticador"]')).not.toBeNull();
    const verify = [...host.querySelectorAll('button')].find(item => item.textContent === 'Verificar código');
    expect.soft(verify?.getAttribute('data-disabled-reason')).toBe('Escribe los 6 dígitos del código de tu autenticador para continuar.');
    const recovery = host.querySelector<HTMLButtonElement>('button[aria-label="Usar un código de recuperación"]');
    expect(recovery).not.toBeNull();
    await act(async () => recovery!.click());
    expect(host.querySelector('input[aria-label="Código de recuperación de un solo uso"]')).not.toBeNull();
    expect(host.textContent).toContain('Recuperar la cuenta');
  });
  it('uses the web policy bounds', () => {
    expect([MFA_RECOVERY_CODE_MIN, MFA_RECOVERY_CODE_MAX]).toEqual([RECOVERY_CODE_MIN, RECOVERY_CODE_MAX]);
    expect(mfaRecoveryCodeAccepted('UG-AAAA-BBBB-CCCC-DDDD')).toBe(true);
    expect(mfaRecoveryCodeAccepted('UG-AAAA')).toBe(false);
    // Spaces do not count toward the length, as the hint says.
    expect(mfaRecoveryCodeAccepted('UG-AAAA-BBBB-CCCC  ')).toBe(false);
    expect(mfaRecoveryCodeAccepted('UG AAAA BBBB CCCC DDDD')).toBe(true);
  });

  it.each([
    ['en', 'Type it as you saved it: 18 to 32 letters, numbers and dashes. Spaces do not count, and other characters are left out.',
      'Enter your whole recovery code (18 to 32 characters) to continue.'],
    ['es', 'Escríbelo como lo guardaste: de 18 a 32 letras, números y guiones. Los espacios no cuentan y los demás caracteres se omiten.',
      'Escribe tu código de recuperación completo (de 18 a 32 caracteres) para continuar.'],
  ] as const)('names the code shape and the unmet rule in %s', async (language, hint, reason) => {
    app.memberLanguage = language;
    await act(async () => root.render(h(MfaChallengeScreen)));
    await openRecovery();
    // An empty box and a short code both carry the reason.
    expect(recoverButton().getAttribute('data-disabled-reason')).toBe(reason);
    await typeCode('UG-AAAA');
    expect(host.textContent).toContain(hint);
    expect(recoverButton().getAttribute('data-disabled-reason')).toBe(reason);
    await typeCode('UG-AAAA-BBBB-CCCC-DDDD');
    // A complete code has no reason: the button is simply available.
    expect(recoverButton().getAttribute('data-disabled-reason')).toBeNull();
  });
});

describe('phone recovery code input length', () => {
  const savedCode = 'UG-AAAA-BBBB-CCCC-DDDD';
  const spacedCode = [...savedCode.slice(0, 11)].join(' ') + ' ' + savedCode.slice(11);

  beforeEach(async () => {
    app.memberLanguage = 'en';
    await act(async () => root.render(h(MfaChallengeScreen)));
    await openRecovery();
  });

  it.each(['typed', 'pasted'])('posts the full 22-character code when %s with spaces', async (entry) => {
    const send = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 400 }));
    vi.stubGlobal('fetch', send);
    expect(spacedCode).toHaveLength(33);
    if (entry === 'typed') {
      for (const character of spacedCode) await typeCode(recoveryInput().value + character);
    } else {
      await pasteCode(spacedCode.replace(' ', '\t').replace(' ', '\u00a0'));
    }
    expect(recoverButton().disabled).toBe(false);
    await act(async () => recoverButton().click());
    expect(send).toHaveBeenCalledExactlyOnceWith('https://sample.unionground.example/api/mfa-recovery',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ code: savedCode }) }));
    expect(recoveryInput().value).toBe(savedCode);
  });

  it('keeps a complete code at the upper bound when a paste has trailing spaces', async () => {
    const code = savedCode.padEnd(MFA_RECOVERY_CODE_MAX, 'A');
    await pasteCode(code.slice(0, -1) + ' ' + code.slice(-1) + '  ');
    expect(recoveryInput().value).toBe(code);
    expect(recoverButton().disabled).toBe(false);
  });

  it.each<['en' | 'es', string]>([
    ['en', 'Enter your whole recovery code (18 to 32 characters) to continue.'],
    ['es', 'Escribe tu código de recuperación completo (de 18 a 32 caracteres) para continuar.'],
  ])('blocks 33 code characters with the reason in %s', async (language, reason) => {
    const send = vi.fn<typeof fetch>();
    app.beginMfaRecovery.mockClear();
    vi.stubGlobal('fetch', send);
    app.memberLanguage = language;
    await act(async () => root.render(h(MfaChallengeScreen)));
    const code = savedCode.padEnd(MFA_RECOVERY_CODE_MAX + 1, 'A');
    await pasteCode(code);
    expect(recoverButton().getAttribute('data-disabled-reason')).toBe(reason);
    expect(recoverButton().disabled).toBe(true);
    expect(recoveryInput().value).toBe(code);
    await act(async () => recoveryInput().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(reason);
    expect(app.beginMfaRecovery).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it.each<['en' | 'es', string]>([
    ['en', 'Enter your whole recovery code (18 to 32 characters) to continue.'],
    ['es', 'Escribe tu código de recuperación completo (de 18 a 32 caracteres) para continuar.'],
  ])('clears only the recovery bounds alert when typing an acceptable code in %s', async (language, reason) => {
    const send = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 400 }));
    vi.stubGlobal('fetch', send);
    app.memberLanguage = language;
    await act(async () => root.render(h(MfaChallengeScreen)));
    const alert = () => host.querySelector('[role="alert"]');

    await typeCode('UG-AAAA');
    await act(async () => recoveryInput().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    expect(alert()?.textContent).toBe(reason);
    await typeCode('UG-AAAA-BBBB');
    expect(alert()?.textContent).toBe(reason);
    await typeCode(savedCode);
    expect(recoverButton().disabled).toBe(false);
    expect(alert()).toBeNull();
    expect(send).not.toHaveBeenCalled();

    await act(async () => recoverButton().click());
    expect(alert()?.textContent).toBe(language === 'es'
      ? 'Ese código de recuperación no fue aceptado. Revisa el código que guardaste o prueba con otro.'
      : 'That recovery code was not accepted. Check the code you saved, or try another one.');
    // Tooling ledger 938: the refusal is about the code that was sent, so
    // editing the code retires it (no new request is made).
    await typeCode(savedCode.slice(0, -1));
    expect(alert()).toBeNull();
    expect(send).toHaveBeenCalledTimes(1);
  });
});

// #10120, found by the pattern search of #10118: Verify code on the same
// screen stayed grey until all six digits were typed and named no reason.
describe('phone Verify code says why it is unavailable (#10120)', () => {
  const verifyButton = () => [...host.querySelectorAll('button')].find(item => item.textContent === (app.memberLanguage === 'es' ? 'Verificar código' : 'Verify code'))!;
  async function typeDigits(value: string) {
    const label = app.memberLanguage === 'es' ? 'Código del autenticador' : 'Authenticator code';
    const input = host.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
    await act(async () => { input.value = value; input.dispatchEvent(new Event('input', { bubbles: true })); });
  }

  it.each<['en' | 'es', string]>([
    ['en', 'Enter all 6 digits of the code from your authenticator app to continue.'],
    ['es', 'Escribe los 6 dígitos del código de tu autenticador para continuar.'],
  ])('names the unmet digit rule in %s', async (language, reason) => {
    app.memberLanguage = language;
    await act(async () => root.render(h(MfaChallengeScreen)));
    // An empty box and a short entry both carry the reason.
    expect(verifyButton().getAttribute('data-disabled-reason')).toBe(reason);
    await typeDigits('12345');
    expect(verifyButton().getAttribute('data-disabled-reason')).toBe(reason);
    await typeDigits('123456');
    // Every digit typed: no reason, the button is simply available.
    expect(verifyButton().getAttribute('data-disabled-reason')).toBeNull();
  });
});

// Tooling ledger 938: a message about what was typed (a refused authenticator
// code, a refused recovery code) goes once the person edits that field; a
// message about the service stays while they type.
describe('phone two-step messages after an attempt (tooling ledger 938)', () => {
  const rejectedCode = 'That code could not be verified. Try the current code from your authenticator app.';
  const rejectedRecovery = 'That recovery code was not accepted. Check the code you saved, or try another one.';
  const verifyButton = () => [...host.querySelectorAll('button')].find(item => item.textContent === 'Verify code')!;
  const shown = () => host.textContent ?? '';
  async function typeDigits(value: string) {
    const input = host.querySelector<HTMLInputElement>('input[aria-label="Authenticator code"]')!;
    await act(async () => { input.value = value; input.dispatchEvent(new Event('input', { bubbles: true })); });
  }

  it.each([
    ['12345', '12345'],
    ['1234567', '123456'],
    ['123 456', '123456'],
  ])('clears a refused authenticator code when the field receives %s', async (edited, cleaned) => {
    app.verifyMfa.mockRejectedValue(new Error('Invalid TOTP code entered'));
    await act(async () => root.render(h(MfaChallengeScreen)));
    await typeDigits('123456');
    await act(async () => verifyButton().click());
    expect(shown()).toContain(rejectedCode);
    await typeDigits(edited);
    expect(shown()).not.toContain(rejectedCode);
    expect(host.querySelector<HTMLInputElement>('input[aria-label="Authenticator code"]')?.value).toBe(cleaned);
    expect(app.verifyMfa).toHaveBeenCalledTimes(1);
  });

  it('keeps a service message while a new code is typed', async () => {
    const { PASSWORD_SIGN_IN_RATE_LIMITED } = await import('../services/passwordSignIn');
    app.verifyMfa.mockRejectedValue(new Error(PASSWORD_SIGN_IN_RATE_LIMITED));
    await act(async () => root.render(h(MfaChallengeScreen)));
    await typeDigits('123456');
    await act(async () => verifyButton().click());
    expect(shown()).toContain(PASSWORD_SIGN_IN_RATE_LIMITED);
    await typeDigits('12345');
    expect(shown()).toContain(PASSWORD_SIGN_IN_RATE_LIMITED);
  });

  it('clears a refused recovery code once the code is edited, and not before', async () => {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 400 })));
    await act(async () => root.render(h(MfaChallengeScreen)));
    await openRecovery();
    await typeCode('UG-AAAA-BBBB-CCCC-DDDD');
    await act(async () => recoverButton().click());
    expect(shown()).toContain(rejectedRecovery);
    await typeDigits('1');
    expect(shown()).toContain(rejectedRecovery);
    await typeCode('UG-AAAA-BBBB-CCCC-DDDE');
    expect(shown()).not.toContain(rejectedRecovery);
  });
});
