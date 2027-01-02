// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, type ReactNode } from 'react';
import { AccessibilityInfo, getExposed, press, render, setPlatform, type as enterText, type Rendered } from '../testing/reactNativeStandIn';
import { nativeUiText } from '../lib/nativeUiCopy';
import { RefreshButtonPreferenceProvider } from '../lib/refreshButtonPreference';
import { button } from '../theme/buttonSystem';
import AccountScreen from '../../app/(tabs)/account';
import { AppCoverContext } from '../lib/appCover';

type PressStyle = Record<string, unknown>;

const flattenStyle = (style: unknown): PressStyle => {
  if (Array.isArray(style)) {
    return (style as readonly unknown[]).reduce<PressStyle>((acc, item) => ({ ...acc, ...flattenStyle(item) }), {});
  }
  if (style && typeof style === 'object') {
    const out: PressStyle = {};
    for (const [key, value] of Object.entries<unknown>(style as PressStyle)) {
      if (value !== undefined) out[key] = value;
    }
    return out;
  }
  return {};
};

const port = vi.hoisted(() => ({
  keptStyles: new Map<string, PressStyle>(),
  language: 'en',
  mode: 'authenticated' as 'authenticated' | 'booting' | 'mfaRequired',
  sampleHat: null as 'member' | null,
  hasProfile: false,
  saveProfile: vi.fn(),
  profileCurrent: true,
  read: vi.fn(),
  readSms: vi.fn().mockResolvedValue(null),
  writeSms: vi.fn(),
  smsProof: vi.fn(async (): Promise<'current' | 'changed' | 'unavailable'> => 'current'),
  enable: vi.fn(),
  disable: vi.fn(),
  test: vi.fn(),
  refreshBiometrics: vi.fn().mockResolvedValue(undefined),
  lockEnabled: false,
  setBiometricLock: vi.fn().mockResolvedValue(false),
  session: { user: { id: 'sample-member' }, access_token: 'fixture-token' },
}));
vi.mock('expo-blur', () => ({ BlurView: () => null }));
vi.mock('expo-constants', () => ({ default: { expoConfig: null } }));
vi.mock('react-native', async () => {
  const rn: typeof import('../testing/reactNativeStandIn') = await import('../testing/reactNativeStandIn');
  const Pressable = (props: Parameters<typeof rn.Pressable>[0]) => {
    if (props.accessibilityLabel && props.style !== undefined) {
      const resolved = typeof props.style === 'function'
        ? (props.style as (input: { pressed: boolean }) => unknown)({ pressed: false })
        : props.style;
      // Model Android's sticky view properties: omitted keys survive from earlier renders.
      port.keptStyles.set(props.accessibilityLabel, {
        ...(port.keptStyles.get(props.accessibilityLabel) ?? {}),
        ...flattenStyle(resolved),
      });
    }
    return rn.Pressable(props);
  };
  return { ...rn, Pressable };
});
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock('react-native-screens/experimental', () => ({ ScrollViewMarker: () => null }));
vi.mock('expo-linking', () => ({ openURL: vi.fn() }));
vi.mock('expo-router', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('../components/Text', () => import('../testing/reactNativeStandIn'));
vi.mock('../components/ui', async (importOriginal) => {
  const actual: typeof import('../components/ui') = await importOriginal();
  return { ...await import('../testing/uiStandIn'), Notice: actual.Notice };
});
vi.mock('../components/PinnedHeader', () => ({ PinnedHeaderScreen: ({ children }: { children: ReactNode }) => children }));
vi.mock('../theme/ThemeProvider', async () => {
  const { defaultThemeKey, resolveTheme } = await import('../theme/tokens');
  return { useTheme: () => resolveTheme(defaultThemeKey), useNativeFreeCosmetics: () => ({ workspace: null }),
    useThemePreference: () => ({ selectedTheme: defaultThemeKey, effectiveTheme: defaultThemeKey, appearance: 'light', ready: true, chooseTheme: async () => undefined }) };
});
vi.mock('../state/AppProvider', () => ({
  useApp: () => ({
    mode: port.mode, sampleHat: port.sampleHat, memberLanguage: port.language, session: port.session, authorizedRoles: [], chosenStaffRole: null,
    dashboard: port.hasProfile ? { member: { firstName: 'Seed', fullName: 'Seed worker', initials: 'SM', language: port.language } } : null,
    refreshBiometricAvailability: port.refreshBiometrics, biometricAvailable: false,
    saveProfile: port.saveProfile, captureAccountSessionGuard: () => () => port.profileCurrent,
    biometricLockEnabled: port.lockEnabled, setBiometricLock: port.setBiometricLock,
  }),
}));
vi.mock('../services/notifications', () => ({
  readNativePushState: port.read, enableNativePushNotifications: port.enable,
  disableNativePushNotifications: port.disable, sendTestNotification: port.test,
}));
vi.mock('../services/supabase', () => ({
  captureSessionWriter: () => ({ check: port.smsProof }),
  loadMobileSmsPreference: port.readSms, normalizeMobileSmsPhone: () => '',
  setMobileSmsConsent: port.writeSms,
}));
vi.mock('../services/analyticsPreference', () => ({ useProductAnalyticsEnabled: () => false }));
vi.mock('../services/haptics', () => ({ haptics: { warning: vi.fn() } }));
vi.mock('../components/AccountUnavailable', () => ({ AccountUnavailable: () => null }));
vi.mock('../components/LanguageSettingsCard', () => ({ LanguageSettingsCard: () => null }));
vi.mock('../components/CustomNavLinksCard', () => ({ CustomNavLinksCard: () => null }));
vi.mock('../components/SupportLink', () => ({ SupportLink: () => null }));
vi.mock('../components/ReportProblem', () => ({ ReportProblem: () => null }));
vi.mock('../features/NativePlatformAnnouncements', () => ({ NativePlatformAnnouncements: () => null }));
vi.mock('../features/NativeLearningPeriod', () => ({ NativeLearningPeriodCard: () => null }));
vi.mock('../features/DataSettingsCard', () => ({ DataSettingsCard: () => null }));
vi.mock('../features/NativeAccountDeletion', () => ({ NativeAccountDeletion: () => null }));
vi.mock('../features/PasswordChangeCard', () => ({ PasswordChangeCard: () => null }));
vi.mock('../features/ProfilePhoneCard', () => ({ ProfilePhoneCard: () => null }));
vi.mock('../features/NativeShortcutsGuideCard', () => ({ NativeShortcutsGuideCard: () => null }));
vi.mock('../features/PendingPasswordResetCard', () => ({ PendingPasswordResetCard: () => null }));
vi.mock('../features/NativeSessionsCard', () => ({ NativeSessionsCard: () => null }));
vi.mock('../features/NativeSignOut', () => ({ NativeSignOut: () => null }));
vi.mock('../features/learning/LearningContentManager', () => ({ LearningContentManager: () => null }));
vi.mock('../features/learning/useLearningContent', () => ({
  useLearningAdministration: () => ({ allowed: false }), useLearningCopy: () => ({}),
}));
vi.mock('../features/NotificationPreferencesCard', () => ({ NotificationPreferencesCard: () => null }));
vi.mock('../features/HapticPreferencesCard', () => ({ HapticPreferencesCard: () => null }));
vi.mock('../features/HomeWidgetSharingCard', () => ({ HomeWidgetSharingCard: () => null }));
vi.mock('../features/PulseScorePrivacyCard', () => ({ PulseScorePrivacyCard: () => null }));
vi.mock('../features/home/NavUsage', () => ({ NavUsageResetCard: () => null }));
vi.mock('../features/PulseOpeningPreference', () => ({ PulseOpeningPreferenceCard: () => null }));
vi.mock('../features/HomeGuidePreference', () => ({ HomeGuidePreference: () => null }));
vi.mock('../features/guideLayers/GuideLayers', () => ({ NativeFeatureGuide: () => null }));

const flushAnnouncements = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });

let screen: Rendered | undefined;
afterEach(async () => {
  await screen?.unmount();
  screen = undefined;
  port.keptStyles.clear();
  port.mode = 'authenticated';
  port.session = { user: { id: 'sample-member' }, access_token: 'fixture-token' };
  port.sampleHat = null;
  port.hasProfile = false;
  port.saveProfile.mockReset();
  port.profileCurrent = true;
  port.lockEnabled = false;
  port.read.mockReset();
  port.readSms.mockReset().mockResolvedValue(null);
  port.writeSms.mockReset();
  port.smsProof.mockReset().mockResolvedValue('current');
  setPlatform('ios');
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

// #15548: the notification itself is written in the reader's language.
describe('native Account test notification', () => {
  it.each<['en' | 'es', string, string, string]>([
    ['en', 'Send test notification', 'Union Ground test', 'Notifications are working. Protected worker details never appear in previews.'],
    ['es', 'Enviar notificación de prueba', 'Prueba de Union Ground', 'Las notificaciones funcionan. Los datos protegidos de los trabajadores nunca aparecen en las vistas previas.'],
  ])('sends the title and body in %s', async (language, button, title, body) => {
    port.language = language;
    port.read.mockResolvedValue({ enabled: true, registered: true, provider: 'fcm' });
    port.test.mockResolvedValueOnce(true);
    screen = await render(<AccountScreen />);
    await press(getExposed(screen.container, button));
    expect(port.test).toHaveBeenCalledExactlyOnceWith({ title, body });
  });
});

describe('native Account re-lock without available biometrics', () => {
  it.each<['ios' | 'android', 'en' | 'es', string, string, string]>([
    ['ios', 'en', 'Biometric re-lock', 'Face ID and Touch ID are unavailable. Use your device passcode.', 'Biometric re-lock is still on.'],
    ['ios', 'es', 'Bloqueo biométrico', 'Face ID y Touch ID no están disponibles. Usa el código del dispositivo.', 'El bloqueo biométrico sigue activado.'],
    ['android', 'en', 'Biometric re-lock', 'Fingerprint and face unlock are unavailable. Use your screen lock.', 'Biometric re-lock is still on.'],
    ['android', 'es', 'Bloqueo biométrico', 'La huella y el desbloqueo facial no están disponibles. Usa el bloqueo de pantalla.', 'El bloqueo biométrico sigue activado.'],
  ])('keeps the switch usable and explains a failed confirmation on %s in %s', async (os, language, label, hint, notice) => {
    setPlatform(os);
    port.language = language;
    port.lockEnabled = true;
    port.read.mockResolvedValue({ enabled: false, registered: false, provider: null });
    screen = await render(<AccountScreen />);
    const toggle = getExposed(screen.container, label);
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    expect(toggle.getAttribute('aria-disabled')).toBeNull();
    await press(toggle);
    expect(port.setBiometricLock).toHaveBeenCalledWith(false, language);
    expect(screen.container.textContent).toContain(notice);
    expect(getExposed(screen.container, label).getAttribute('aria-checked')).toBe('true');
    expect(screen.container.textContent).toContain(hint);
    expect(toggle.getAttribute('aria-description')).toBe(hint);
  });
});

describe('native Account refresh button setting', () => {
  it.each([
    ['en', 'Show a Refresh button', 'Add a button to screens you can pull down to refresh.'],
    ['es', 'Mostrar un botón de actualización', 'Añade un botón en las pantallas que puedes actualizar al deslizar hacia abajo.'],
  ])('defaults off and persists in %s for this account only', async (language, label, description) => {
    port.language = language;
    port.read.mockResolvedValue({ enabled: false, registered: false, provider: null });
    const saved = new Map<string, string>();
    const storage = {
      getItemAsync: async (key: string) => saved.get(key) ?? null,
      setItemAsync: async (key: string, value: string) => { saved.set(key, value); },
    };
    const account = (userID: string) => <RefreshButtonPreferenceProvider userID={userID} storage={storage}>
      <AccountScreen />
    </RefreshButtonPreferenceProvider>;
    const setting = () => getExposed(screen!.container, label);

    screen = await render(account(port.session.user.id));
    expect(setting().getAttribute('aria-checked')).toBe('false');
    expect(setting().getAttribute('aria-description')).toBe(description);
    expect(screen.container.textContent).toContain(description);
    await press(setting());
    expect(setting().getAttribute('aria-checked')).toBe('true');

    // Recreate the provider so the setting must come from storage.
    await screen.unmount();
    screen = await render(account(port.session.user.id));
    expect(setting().getAttribute('aria-checked')).toBe('true');
    const firstUser = port.session.user.id;
    port.session = { ...port.session, user: { id: 'next-member' } };
    await screen.rerender(account(port.session.user.id));
    expect(setting().getAttribute('aria-checked')).toBe('false');
    port.session = { ...port.session, user: { id: firstUser } };
    await screen.rerender(account(firstUser));
    expect(setting().getAttribute('aria-checked')).toBe('true');
    await press(setting());
    await screen.unmount();
    screen = await render(account(firstUser));
    expect(setting().getAttribute('aria-checked')).toBe('false');
  });

  it.each([
    ['en', 'Show a Refresh button', 'Retry loading the Refresh setting'],
    ['es', 'Mostrar un botón de actualización', 'Volver a cargar el ajuste de actualización'],
  ])('retries a failed preference read in %s without overwriting the saved choice', async (language, label, retryLabel) => {
    port.language = language;
    port.read.mockResolvedValue({ enabled: false, registered: false, provider: null });
    const getItemAsync = vi.fn()
      .mockRejectedValueOnce(new Error('storage unavailable'))
      .mockRejectedValueOnce(new Error('storage still unavailable'))
      .mockResolvedValueOnce('true');
    const storage = { getItemAsync, setItemAsync: vi.fn() };

    screen = await render(<RefreshButtonPreferenceProvider userID={port.session.user.id} storage={storage}>
      <AccountScreen />
    </RefreshButtonPreferenceProvider>);
    const { container } = screen;
    const retry = () => getExposed(container, retryLabel);
    const unavailableSwitch = getExposed(container, label);
    expect(unavailableSwitch.getAttribute('aria-checked')).toBe('false');
    expect(unavailableSwitch.getAttribute('aria-disabled')).toBe('true');
    await press(unavailableSwitch);
    expect(storage.setItemAsync).not.toHaveBeenCalled();

    await press(retry());
    await press(retry());
    expect(getItemAsync).toHaveBeenCalledTimes(3);
    expect(storage.setItemAsync).not.toHaveBeenCalled();
    expect(getExposed(container, label).getAttribute('aria-checked')).toBe('true');
    expect(getExposed(container, label).getAttribute('aria-disabled')).toBeNull();
    expect(container.querySelector(`[aria-label="${retryLabel}"]`)).toBeNull();
  });

  it('shows the selected toggle while saving and restores the previous value on failure', async () => {
    port.language = 'en';
    port.read.mockResolvedValue({ enabled: false, registered: false, provider: null });
    let rejectWrite: (error: Error) => void = () => {};
    const setItemAsync = vi.fn()
      .mockImplementationOnce(() => new Promise<void>((_resolve, reject) => { rejectWrite = reject; }))
      .mockResolvedValueOnce(undefined);
    const storage = { getItemAsync: vi.fn().mockResolvedValue(null), setItemAsync };

    screen = await render(<RefreshButtonPreferenceProvider userID={port.session.user.id} storage={storage}>
      <AccountScreen />
    </RefreshButtonPreferenceProvider>);
    const setting = () => getExposed(screen!.container, 'Show a Refresh button');
    await press(setting());
    expect(setting().getAttribute('aria-checked')).toBe('true');
    expect(setting().getAttribute('aria-disabled')).toBe('true');
    await press(setting());
    expect(setItemAsync).toHaveBeenCalledOnce();

    await act(async () => rejectWrite(new Error('storage unavailable')));
    expect(setting().getAttribute('aria-checked')).toBe('false');
    expect(screen.container.textContent).toContain('Your refresh setting could not be saved. Try again.');
    await press(setting());
    expect(setting().getAttribute('aria-checked')).toBe('true');
    expect(setting().getAttribute('aria-disabled')).toBeNull();
    expect(setItemAsync).toHaveBeenCalledTimes(2);
  });
});

describe('native Account notification status', () => {
  it.each([
    ['en', 'Private notifications', 'Send test notification', 'Wait for notification settings to update.', 'Wait for the test notification to finish.'],
    ['es', 'Notificaciones privadas', 'Enviar notificación de prueba', 'Espera a que se actualice la configuración de notificaciones.', 'Espera a que se envíe la notificación de prueba.'],
  ])('only marks the action in progress as busy in %s', async (language, title, test, changing, sending) => {
    port.language = language;
    port.read.mockResolvedValue({ enabled: false, registered: false, provider: null });
    let finishChange = () => {};
    port.enable.mockReturnValueOnce(new Promise((resolve) => {
      finishChange = () => resolve({ enabled: true, registered: true, provider: 'apns' });
    }));
    let finishTest = () => {};
    port.test.mockReturnValueOnce(new Promise((resolve) => { finishTest = () => resolve(true); }));
    screen = await render(<AccountScreen />);
    const { container } = screen;
    const checkWait = (active: string, blocked: string, reason: string) => {
      expect(getExposed(container, active).getAttribute('aria-busy')).toBe('true');
      const waiting = getExposed(container, blocked);
      expect(waiting.getAttribute('aria-disabled')).toBe('true');
      expect(waiting.getAttribute('aria-busy')).not.toBe('true');
      expect(waiting.getAttribute('aria-description')).toBe(reason);
      expect(container.textContent).toContain(reason);
    };
    await press(getExposed(container, title));
    checkWait(title, test, changing);
    await press(getExposed(container, test));
    expect(port.test).not.toHaveBeenCalled();
    await act(async () => finishChange());
    await press(getExposed(container, test));
    checkWait(test, title, sending);
    await press(getExposed(container, title));
    expect(port.disable).not.toHaveBeenCalled();
    await act(async () => finishTest());
    expect(container.textContent).not.toContain(sending);
    expect(getExposed(container, title).getAttribute('aria-disabled')).toBeNull();
  });

  it.each([
    ['en', 'Practice only. The demo did not keep this.', 'Private notifications', 'Send test notification'],
    ['es', 'Solo para practicar. La demostración no guardó esto.', 'Notificaciones privadas', 'Enviar notificación de prueba'],
  ])('keeps personal push controls out of a shared visit in %s', async (language, message, title, test) => {
    port.sampleHat = 'member';
    port.language = language;
    port.read.mockResolvedValue({ enabled: false, registered: false, provider: null });
    screen = await render(<AccountScreen />);
    expect(screen.container.textContent).toContain(message);
    expect(screen.container.querySelector(`[role="switch"][aria-label="${title}"]`)).toBeNull();
    expect(screen.container.querySelector(`[role="button"][aria-label="${test}"]`)).toBeNull();
    expect(port.read).not.toHaveBeenCalled();
    expect(port.enable).not.toHaveBeenCalled();
  });

  it.each([
    { language: 'en', message: 'We couldn’t load this phone’s notification status.', retry: 'Try again', title: 'Private notifications', test: 'Send test notification', checked: true },
    { language: 'es', message: 'No se pudo cargar el estado de las notificaciones de este teléfono.', retry: 'Reintentar', title: 'Notificaciones privadas', test: 'Enviar notificación de prueba', checked: false },
  ])('announces a failed status read in $language before letting the user change it', async ({ language, message, retry, title, test, checked }) => {
    port.language = language;
    setPlatform('ios');
    const spoken = vi.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions');
    port.read.mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({ enabled: checked, registered: checked, provider: 'apns' });
    screen = await render(<AccountScreen />);
    const { container } = screen;
    const pushSwitch = () => container.querySelector(`[role="switch"][aria-label="${title}"]`);
    expect(container.textContent).toContain(message);
    await flushAnnouncements();
    expect(spoken).toHaveBeenCalledWith(message, { queue: true });
    expect(pushSwitch()).toBeNull();
    expect(container.querySelector(`[role="button"][aria-label="${test}"]`)?.getAttribute('aria-disabled')).toBe('true');
    expect(container.textContent).toContain(language === 'es'
      ? 'Vuelve a cargar el estado de las notificaciones para enviar una prueba.'
      : 'Reload notification status to send a test.');
    await press(container.querySelector(`[role="button"][aria-label="${retry}"]`)!);
    expect(port.read).toHaveBeenCalledTimes(2);
    expect(container.textContent).not.toContain(message);
    expect(pushSwitch()?.getAttribute('aria-checked')).toBe(String(checked));
    expect(port.enable).not.toHaveBeenCalled();
    expect(port.disable).not.toHaveBeenCalled();
    expect(port.test).not.toHaveBeenCalled();
  });
});

describe('native Account SMS', () => {
  it.each([
    ['en', 'SMS updates', 'Practice only. The demo did not keep this.', 'Consent to SMS'],
    ['es', 'Actualizaciones por SMS', 'Solo para practicar. La demostración no guardó esto.', 'Consentimiento para SMS'],
  ])('shows practice before a visitor can enter a number in %s', async (language, title, message, consent) => {
    port.sampleHat = 'member';
    port.language = language;
    port.readSms.mockResolvedValue({ activationStatus: 'active', consented: false });
    screen = await render(<AccountScreen />);
    expect(screen.container.textContent).not.toContain(consent);
    expect(port.readSms).not.toHaveBeenCalled();
    const label = [...screen.container.querySelectorAll('span')].find((element) => element.textContent === title);
    expect(label?.parentElement?.textContent).toContain(message);
  });

  it('offers live consent when SMS is active for a regular account', async () => {
    port.language = 'en';
    port.read.mockResolvedValue({ enabled: false, registered: false, provider: null });
    port.readSms.mockResolvedValue({ activationStatus: 'active', consented: false });
    screen = await render(<AccountScreen />);
    expect(screen.container.textContent).toContain('Consent to SMS');
    expect(port.readSms).toHaveBeenCalledOnce();
  });

  it('keeps an unsaved number through same-account foreground revalidation', async () => {
    port.language = 'en';
    port.read.mockResolvedValue({ enabled: false, registered: false, provider: null });
    port.readSms.mockResolvedValue({ activationStatus: 'active', consented: false });
    screen = await render(<AccountScreen />);
    const input = () => screen!.container.querySelector<HTMLInputElement>('input[aria-label="Mobile number"]');
    await enterText(input()!, '+1 202 555 0123');
    expect(input()?.value).toBe('+1 202 555 0123');

    port.mode = 'booting';
    await screen.rerender(<AccountScreen />);
    expect(input()).toBeNull();
    port.session = { ...port.session, access_token: 'refreshed-token' };
    await screen.rerender(<AccountScreen />);
    port.mode = 'authenticated';
    await screen.rerender(<AccountScreen />);

    expect(port.readSms).toHaveBeenCalledTimes(2);
    expect(input()?.value).toBe('+1 202 555 0123');
  });

  it.each(['different account', 'shared demo', 'MFA challenge'])('clears an SMS number draft on entry to a %s', async (change) => {
    port.language = 'en';
    port.read.mockResolvedValue({ enabled: false, registered: false, provider: null });
    port.readSms.mockResolvedValue({ activationStatus: 'active', consented: false });
    screen = await render(<AccountScreen />);
    const input = () => screen!.container.querySelector<HTMLInputElement>('input[aria-label="Mobile number"]');
    await enterText(input()!, '+1 202 555 0123');
    if (change === 'shared demo') {
      port.sampleHat = 'member';
      await screen.rerender(<AccountScreen />);
      expect(input()).toBeNull();
      port.sampleHat = null;
    } else if (change === 'different account') {
      port.session = { user: { id: 'other-member' }, access_token: 'other-token' };
    } else {
      port.mode = 'mfaRequired';
      await screen.rerender(<AccountScreen />);
      expect(input()).toBeNull();
      port.mode = 'authenticated';
    }
    await screen.rerender(<AccountScreen />);
    expect(input()?.value).toBe('');
  });
});

describe.each<'en' | 'es'>(['en', 'es'])('native SMS status feedback in %s', (language) => {
  it.each([
    { cause: 'connection', en: 'Check your connection and try refreshing SMS settings again.', es: 'Revisa tu conexión e intenta actualizar los ajustes de SMS de nuevo.' },
    { cause: 'signIn', en: 'Sign in again to check your SMS status.', es: 'Vuelve a iniciar sesión para comprobar el estado de SMS.' },
    { cause: 'access', en: 'The service refused access to your SMS status.', es: 'El servicio denegó el acceso al estado de SMS.' },
    { cause: 'rateLimit', en: 'The service is limiting SMS status requests. Wait a moment and try again.', es: 'El servicio está limitando las solicitudes del estado de SMS. Espera un momento y vuelve a intentarlo.' },
    { cause: 'service', en: 'The service couldn’t load your SMS status. Try again in a moment.', es: 'El servicio no pudo cargar el estado de SMS. Vuelve a intentarlo en un momento.' },
    { cause: 'proofUnavailable', en: 'We couldn’t verify your sign-in on this device to check SMS status. Try again.', es: 'No pudimos verificar tu inicio de sesión en este dispositivo para comprobar el estado de SMS. Vuelve a intentarlo.' },
  ])('shows and announces the $cause failure and retries', async ({ cause, ...copy }) => {
    setPlatform(language === 'es' ? 'ios' : 'android');
    port.language = language;
    port.read.mockResolvedValue({ enabled: false, registered: false, provider: null });
    port.readSms.mockResolvedValue({ activationStatus: 'active', consented: false });
    if (cause === 'proofUnavailable') port.smsProof.mockResolvedValueOnce('unavailable');
    else port.readSms.mockRejectedValueOnce(Object.assign(new Error('SMS status could not be loaded.'), { cause }));
    const spoken = vi.spyOn(AccessibilityInfo, language === 'es' ? 'announceForAccessibilityWithOptions' : 'announceForAccessibility');
    try {
      screen = await render(<AccountScreen />);
      expect(screen.container.textContent).toContain(copy[language]);
      await flushAnnouncements();
      if (language === 'es') {
        expect(spoken).toHaveBeenCalledWith(copy.es, { queue: true });
      } else {
        expect(spoken).toHaveBeenCalledWith(copy.en);
      }
      await press(getExposed(screen.container, language === 'es' ? 'Actualizar los ajustes de SMS' : 'Refresh SMS settings'));
      expect(screen.container.textContent).not.toContain(copy[language]);
      expect(port.readSms).toHaveBeenCalledTimes(cause === 'proofUnavailable' ? 1 : 2);
    } finally {
      spoken.mockRestore();
    }
  });
});

it('translates an existing SMS status warning when the screen language changes', async () => {
  setPlatform('android');
  port.language = 'en';
  port.read.mockResolvedValue({ enabled: false, registered: false, provider: null });
  port.readSms.mockRejectedValueOnce(Object.assign(new Error('SMS status could not be loaded.'), { cause: 'service' }));
  const spoken = vi.spyOn(AccessibilityInfo, 'announceForAccessibility');
  screen = await render(<AccountScreen />);
  await flushAnnouncements();
  expect(spoken).toHaveBeenCalledWith('The service couldn’t load your SMS status. Try again in a moment.');

  port.language = 'es';
  await screen.rerender(<AccountScreen />);
  await flushAnnouncements();
  expect(screen.container.textContent).toContain('El servicio no pudo cargar el estado de SMS. Vuelve a intentarlo en un momento.');
  expect(spoken).toHaveBeenCalledWith('El servicio no pudo cargar el estado de SMS. Vuelve a intentarlo en un momento.');
  expect(port.readSms).toHaveBeenCalledOnce();
});

describe.each<'en' | 'es'>(['en', 'es'])('native SMS consent failure feedback in %s', (language) => {
  it.each([
    { cause: 'notSent', proof: 'current', feedback: {
      en: 'This phone could not prepare the SMS consent change. It was not sent. Try again.',
      es: 'Este teléfono no pudo preparar el cambio de consentimiento para SMS. No se envió. Vuelve a intentarlo.',
    } },
    { cause: 'notSent', proof: 'unavailable', feedback: {
      en: 'This phone could not verify your sign-in. The SMS consent change was not sent. Try again.',
      es: 'Este teléfono no pudo verificar tu inicio de sesión. El cambio de consentimiento para SMS no se envió. Vuelve a intentarlo.',
    } },
    { cause: 'invalidPhone', proof: 'current', feedback: {
      en: 'The number’s format was not accepted. Check the country code and digits, then try again.',
      es: 'No se aceptó el formato del número. Revisa el código de país y los dígitos y vuelve a intentarlo.',
    } },
    { cause: 'chapterUnavailable', proof: 'current', feedback: {
      en: 'SMS is no longer active for your campaign. Refresh SMS settings to check its availability.',
      es: 'El servicio de SMS ya no está activo para tu campaña. Actualiza los ajustes de SMS para comprobar si está disponible.',
    } },
    { cause: 'unconfirmed', proof: 'current', feedback: {
      en: 'We could not confirm the SMS consent change. Tap Refresh SMS settings to check before trying again.',
      es: 'No pudimos confirmar el cambio de consentimiento para SMS. Pulsa Actualizar los ajustes de SMS para comprobarlo antes de volver a intentarlo.',
    } },
  ] satisfies { cause: string; proof: 'current' | 'unavailable'; feedback: Record<'en' | 'es', string> }[])('shows and announces $cause after $proof proof', async ({ cause, proof, feedback }) => {
    setPlatform(language === 'es' ? 'ios' : 'android');
    port.language = language;
    port.read.mockResolvedValue({ enabled: false, registered: false, provider: null });
    port.readSms.mockResolvedValue({ activationStatus: 'active', consented: false });
    const spoken = vi.spyOn(AccessibilityInfo, language === 'es' ? 'announceForAccessibilityWithOptions' : 'announceForAccessibility');
    screen = await render(<AccountScreen />);
    port.smsProof.mockResolvedValueOnce(proof);
    port.writeSms.mockRejectedValueOnce(new Error('Private transport detail', { cause }));
    const t = nativeUiText(language);
    const input = getExposed(screen.container, t('Mobile number')) as HTMLInputElement;
    await enterText(input, '+1 202 555 0123');
    await press(getExposed(screen.container, t('Turn on SMS')));
    await flushAnnouncements();

    expect(screen.container.textContent).toContain(feedback[language]);
    if (language === 'es') expect(spoken).toHaveBeenCalledWith(feedback.es, { queue: true });
    else expect(spoken).toHaveBeenCalledWith(feedback.en);
    if (cause === 'unconfirmed') {
      expect(screen.container.querySelector('input[aria-label="' + t('Mobile number') + '"]')).toBeNull();
      await press(getExposed(screen.container, t('Refresh SMS settings')));
    }
    expect((getExposed(screen.container, t('Mobile number')) as HTMLInputElement).value).toBe('+1 202 555 0123');
    expect(port.writeSms).toHaveBeenCalledOnce();
    expect(port.readSms).toHaveBeenCalledTimes(cause === 'unconfirmed' ? 2 : 1);
  });
});

it('translates and speaks a retained SMS consent error when the language changes', async () => {
  setPlatform('android');
  port.language = 'en';
  port.read.mockResolvedValue({ enabled: false, registered: false, provider: null });
  port.readSms.mockResolvedValue({ activationStatus: 'active', consented: true, phoneLast4: '0123' });
  port.writeSms.mockRejectedValueOnce(new Error('private reply', { cause: 'signIn' }));
  const spoken = vi.spyOn(AccessibilityInfo, 'announceForAccessibility');
  screen = await render(<AccountScreen />);
  await press(getExposed(screen.container, 'Turn off SMS consent'));
  await flushAnnouncements();
  expect(spoken).toHaveBeenCalledWith('Your sign-in could not be verified. Sign in again to change SMS consent.');

  port.language = 'es';
  await screen.rerender(<AccountScreen />);
  await flushAnnouncements();
  const message = 'No se pudo verificar tu inicio de sesión. Vuelve a iniciar sesión para cambiar el consentimiento para SMS.';
  expect(screen.container.textContent).toContain(message);
  expect(spoken).toHaveBeenCalledWith(message);
  expect(port.readSms).toHaveBeenCalledOnce();
  expect(port.writeSms).toHaveBeenCalledOnce();
});

it('keeps SMS consent hidden if sign-in cannot be confirmed after the status read', async () => {
  port.language = 'en';
  port.read.mockResolvedValue({ enabled: false, registered: false, provider: null });
  port.readSms.mockResolvedValue({ activationStatus: 'active', consented: false });
  port.smsProof.mockResolvedValueOnce('current').mockResolvedValueOnce('unavailable');
  screen = await render(<AccountScreen />);

  expect(port.readSms).toHaveBeenCalledOnce();
  expect(screen.container.textContent).toContain('We couldn’t verify your sign-in on this device to check SMS status. Try again.');
  expect(screen.container.textContent).not.toContain('Consent to SMS');

  await press(getExposed(screen.container, 'Refresh SMS settings'));
  expect(port.readSms).toHaveBeenCalledTimes(2);
  expect(screen.container.textContent).toContain('Consent to SMS');
});

// Ledger 1839: on Android React Native, borderStyle is sticky across renders —
// omitting borderStyle when smsWait clears leaves Turn off outlined with a
// stale dashed edge after refreshing SMS settings.
describe.each<'en' | 'es'>(['en', 'es'])('native Account SMS Turn off border transition on Android in %s (ledger 1839)', (language) => {
  it('resets borderStyle explicitly to solid when SMS refresh finishes', async () => {
    setPlatform('android');
    port.language = language;
    const t = nativeUiText(language);
    const turnOffLabel = t('Turn off SMS consent');
    const refreshLabel = t('Refresh SMS settings');
    const waitReason = t('Refreshing SMS settings…');
    const activeConsent = { activationStatus: 'active', consented: true, phoneLast4: '0123' };

    port.read.mockResolvedValue({ enabled: false, registered: false, provider: null });
    let finishRefresh: (value: typeof activeConsent) => void = () => {};
    port.readSms
      .mockResolvedValueOnce(activeConsent)
      .mockImplementationOnce(() => new Promise<typeof activeConsent>((resolve) => { finishRefresh = resolve; }));

    screen = await render(<AccountScreen />);
    const { container } = screen;
    const turnOff = () => getExposed(container, turnOffLabel);

    expect(turnOff().getAttribute('aria-disabled')).toBeNull();
    expect(container.textContent).not.toContain(waitReason);
    expect(port.keptStyles.get(turnOffLabel)).toMatchObject({
      backgroundColor: button.secondary.fill,
      borderColor: button.secondary.edge,
      borderStyle: 'solid',
    });

    await press(getExposed(container, refreshLabel));
    expect(turnOff().getAttribute('aria-disabled')).toBe('true');
    expect(turnOff().getAttribute('aria-busy')).not.toBe('true');
    expect(turnOff().getAttribute('aria-description')).toBe(waitReason);
    expect(container.textContent).toContain(waitReason);
    expect(port.keptStyles.get(turnOffLabel)).toMatchObject({
      backgroundColor: button.disabled.fill,
      borderColor: button.disabled.edge,
      borderStyle: 'dashed',
    });

    await act(async () => finishRefresh(activeConsent));
    expect(turnOff().getAttribute('aria-disabled')).toBeNull();
    expect(container.textContent).not.toContain(waitReason);
    expect(port.keptStyles.get(turnOffLabel)).toMatchObject({
      backgroundColor: button.secondary.fill,
      borderColor: button.secondary.edge,
      borderStyle: 'solid',
    });
  });
});

describe('native Account profile', () => {
  // #15979: said by the shared way of a form's result (lib/spokenResult.ts).
  describe.each<['ios' | 'android', 'en' | 'es', string, string, string, string]>([
    ['ios', 'en', 'Edit profile', 'Cancel profile editing', 'Save profile', 'Your profile changes were not confirmed. Check the names and try again.'],
    ['ios', 'es', 'Editar perfil', 'Cancelar la edición del perfil', 'Guardar perfil', 'No se confirmaron los cambios del perfil. Revisa los nombres y vuelve a intentarlo.'],
    ['android', 'en', 'Edit profile', 'Cancel profile editing', 'Save profile', 'Your profile changes were not confirmed. Check the names and try again.'],
    ['android', 'es', 'Editar perfil', 'Cancelar la edición del perfil', 'Guardar perfil', 'No se confirmaron los cambios del perfil. Revisa los nombres y vuelve a intentarlo.'],
  ])('a refused save on %s in %s', (os, language, edit, cancel, save, expected) => {
    const page = (covered = false) =>
      <AppCoverContext.Provider value={covered ? 'covered' : 'none'}><AccountScreen /></AppCoverContext.Provider>;
    const heard: string[] = [];
    const open = async () => {
      setPlatform(os);
      port.hasProfile = true;
      port.language = language;
      port.read.mockResolvedValue({ enabled: false, registered: false, provider: null });
      screen = await render(page());
      await press(getExposed(screen.container, edit));
      await flushAnnouncements();
      heard.length = 0;
      vi.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation((...words: unknown[]) => { heard.push(String(words[0])); });
      vi.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions').mockImplementation((...words: unknown[]) => { heard.push(String(words[0])); });
    };
    const late = async () => {
      let fail!: () => void;
      port.saveProfile.mockImplementationOnce(() => new Promise((_, reject) => { fail = () => reject(new Error('private')); }));
      await open();
      await press(getExposed(screen!.container, save));
      return async () => { await act(async () => fail()); await flushAnnouncements(); };
    };

    it('is said once for each press, without the names or the reply', async () => {
      port.saveProfile.mockRejectedValue(new Error('private reply about Seed worker'));
      await open();
      for (const count of [1, 2]) {
        await press(getExposed(screen!.container, save));
        await screen!.rerender(page());
        await flushAnnouncements();
        expect(screen!.container.textContent).toContain(expected);
        expect(heard).toEqual(Array.from({ length: count }, () => expected));
      }
      port.profileCurrent = false;
      await press(getExposed(screen!.container, save));
      await flushAnnouncements();
      expect(port.saveProfile).toHaveBeenCalledTimes(3);
      expect(heard).toHaveLength(2);
    });

    it('waits behind the app lock and is said once on return', async () => {
      const fail = await late();
      await screen!.rerender(page(true));
      await fail();
      expect(heard).toEqual([]);
      await screen!.rerender(page());
      await flushAnnouncements();
      await screen!.rerender(page(true));
      await screen!.rerender(page());
      await flushAnnouncements();
      expect(heard).toEqual([expected]);
    });

    it('is not said once that editing was cancelled, also when it is opened again', async () => {
      const fail = await late();
      await press(getExposed(screen!.container, cancel));
      await press(getExposed(screen!.container, edit));
      await fail();
      expect(screen!.container.textContent).toContain(expected);
      expect(heard).toEqual([]);
    });
  });

  it.each([
    ['en', 'Edit profile', 'Practice only. The demo did not keep this.'],
    ['es', 'Editar perfil', 'Solo para practicar. La demostración no guardó esto.'],
  ])('keeps the seeded name visible with a practice notice in %s', async (language, edit, notice) => {
    port.sampleHat = 'member';
    port.hasProfile = true;
    port.language = language;
    screen = await render(<AccountScreen />);
    const name = [...screen.container.querySelectorAll('[role=heading]')].find((heading) => heading.textContent === 'Seed worker');
    expect(screen.container.querySelector(`[aria-label="${edit}"]`)).toBeNull();
    expect(name?.parentElement?.textContent).toContain(notice);
  });
});
