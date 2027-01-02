// @vitest-environment jsdom
// BUG-UNIONGROUND-PHONE-NO-CHAPTER-SCREENS-BLAME-THE-ROLE-OR-NAME-A-CHAPTER-20261202
// (#11708, background #9594): Settings showed the server's fallback "SMS is
// not configured for this chapter." to a person who has no chapter. The mocks
// follow accountPushRead.screen.test.tsx.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement, type ReactNode } from 'react';
import { act } from 'react';
import { getExposed, press, render, type, type Rendered } from '../testing/reactNativeStandIn';
import { firstChapterSetupCopy } from '../lib/chapterAdministrationCopy';
import { noChapterYetCopy, noChapterYetLine } from '../lib/noChapterYetCopy';
import AccountScreen from '../../app/(tabs)/account';
import type { NativeUiKey } from '../lib/nativeUiCopy';

const port = vi.hoisted(() => ({
  language: 'en',
  mode: 'authenticated' as 'authenticated' | 'booting' | 'mfaRequired',
  sampleHat: null as 'member' | null,
  authorizedRoles: [] as string[],
  hasProfile: false,
  saveProfile: vi.fn<(names: unknown) => Promise<string>>(),
  consent: vi.fn<() => Promise<unknown>>(),
  read: vi.fn(),
  readSms: vi.fn().mockResolvedValue(null),
  enable: vi.fn(),
  disable: vi.fn(),
  test: vi.fn(),
  refreshBiometrics: vi.fn().mockResolvedValue(undefined),
  session: { user: { id: 'sample-member' }, access_token: 'fixture-token' },
  chapterless: false,
  scopeConfirmed: true,
  organizationRoles: [] as string[],
  adminScope: null as unknown,
}));
vi.mock('expo-blur', () => ({ BlurView: () => null }));
vi.mock('expo-constants', () => ({ default: { expoConfig: null } }));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock('expo-linking', () => ({ openURL: vi.fn() }));
vi.mock('expo-router', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('../components/Text', () => import('../testing/reactNativeStandIn'));
vi.mock('../components/ui', async () => ({
  ...await import('../testing/uiStandIn'),
  Notice: ({ children }: { children: string }) => createElement('div', { 'aria-live': 'polite' }, children),
}));
vi.mock('../components/PinnedHeader', () => ({ PinnedHeaderScreen: ({ children }: { children: ReactNode }) => children }));
vi.mock('../theme/ThemeProvider', async () => {
  const { defaultThemeKey, resolveTheme } = await import('../theme/tokens');
  return { useTheme: () => resolveTheme(defaultThemeKey), useNativeFreeCosmetics: () => ({ workspace: null }),
    useThemePreference: () => ({ selectedTheme: defaultThemeKey, effectiveTheme: defaultThemeKey, appearance: 'light', ready: true, chooseTheme: async () => undefined }) };
});
const NO_CHAPTER_READ = [{ organizationID: 'org-fixture', chapterID: null }];
const IN_CHAPTER_READ = [{ organizationID: 'org-fixture', chapterID: 'chapter-fixture' }];
vi.mock('../state/AppProvider', () => ({
  useApp: () => ({
    mode: port.mode, sampleHat: port.sampleHat, memberLanguage: port.language, session: port.session, authorizedRoles: port.authorizedRoles, chosenStaffRole: null,
    dashboard: port.hasProfile ? { member: { firstName: 'Seed', fullName: 'Seed worker', initials: 'SM', language: port.language } } : null,
    saveProfile: port.saveProfile, captureAccountSessionGuard: () => () => true,
    refreshBiometricAvailability: port.refreshBiometrics, biometricAvailable: false,
    organizationID: 'org-fixture', organizationRoles: port.organizationRoles, sessionRestricted: false,
    // The provider keeps one array per membership read; a new array is a new read.
    confirmedMembershipScope: port.chapterless ? NO_CHAPTER_READ : port.scopeConfirmed ? IN_CHAPTER_READ : null,
  }),
}));
vi.mock('../services/notifications', () => ({
  readNativePushState: port.read, enableNativePushNotifications: port.enable,
  disableNativePushNotifications: port.disable, sendTestNotification: port.test,
}));
vi.mock('../services/supabase', () => ({
  captureSessionWriter: () => ({ check: async () => 'current' }),
  setMobileSmsConsent: port.consent,
  loadMobileSmsPreference: port.readSms, normalizeMobileSmsPhone: () => '',
  loadMobileAdminChapterScope: async () => port.adminScope,
}));
vi.mock('../services/analyticsPreference', () => ({ useProductAnalyticsEnabled: () => false }));
vi.mock('../services/haptics', () => ({ haptics: {} }));
vi.mock('../components/AccountUnavailable', () => ({ AccountUnavailable: () => null }));
vi.mock('../components/LanguageSettingsCard', () => ({ LanguageSettingsCard: () => null }));
vi.mock('../components/CustomNavLinksCard', () => ({ CustomNavLinksCard: () => null }));
vi.mock('../components/DisabledStateBoundary', () => ({ DisabledStateBoundary: () => null }));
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

let screen: Rendered | undefined;
afterEach(async () => {
  await screen?.unmount();
  screen = undefined;
  port.mode = 'authenticated';
  port.session = { user: { id: 'sample-member' }, access_token: 'fixture-token' };
  port.sampleHat = null;
  port.authorizedRoles = [];
  port.hasProfile = false;
  port.read.mockReset();
  port.readSms.mockReset().mockResolvedValue(null);
  port.chapterless = false;
  port.scopeConfirmed = true;
  port.organizationRoles = [];
  port.adminScope = null;
  vi.clearAllMocks();
});

const SERVER_FALLBACK = 'SMS is not configured for this campaign.';
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
async function openSettings(language: 'en' | 'es', activationStatus: 'unset' | 'active' = 'unset'): Promise<string> {
  port.language = language;
  port.read.mockResolvedValue({ enabled: false, registered: false, provider: null });
  port.readSms.mockResolvedValue({ activationStatus, publicMessage: SERVER_FALLBACK, consented: false, phoneLast4: null, updatedAt: null });
  screen = await render(<AccountScreen />);
  await settle();
  await settle();
  return screen.container.textContent ?? '';
}

it('explains in familiar Spanish that campaign SMS updates are optional and off', async () => {
  expect(await openSettings('es', 'active')).toContain('Opcional y desactivado. Añade un número móvil solo si quieres recibir SMS de la campaña.');
});

describe.each(['en', 'es'] as const)('the Settings SMS row for a person in no campaign, in %s', (language) => {
  it('says text updates come from a campaign and the person is not in one, not the server line about this campaign', async () => {
    port.chapterless = true;
    const shown = await openSettings(language);
    expect(shown).toContain(noChapterYetLine(language, 'sms', false));
    expect(shown).toContain(noChapterYetCopy[language].whoAdds);
    expect(shown).not.toContain(SERVER_FALLBACK);
  });

  it('gives an administrator of an organization with no campaigns the first-chapter setup directions', async () => {
    port.chapterless = true;
    port.organizationRoles = ['admin'];
    port.adminScope = { scope: 'organization', chapterID: null, chapters: [] };
    const shown = await openSettings(language);
    expect(shown).toContain(noChapterYetLine(language, 'sms', true));
    expect(shown).toContain(firstChapterSetupCopy[language].directions);
    expect(shown).not.toContain(SERVER_FALLBACK);
  });

  it('keeps the server line for a person in a campaign and while the membership read is unconfirmed', async () => {
    expect(await openSettings(language)).toContain(SERVER_FALLBACK);
    await screen?.unmount();
    port.scopeConfirmed = false;
    const pending = await openSettings(language);
    expect(pending).toContain(SERVER_FALLBACK);
    expect(pending).not.toContain(noChapterYetCopy[language].title);
  });
});

// #12824 (ios-steward-004, android-admin-098): the profile card never named the
// union role being worn.
describe.each<'en' | 'es'>(['en', 'es'])('the Account profile card in %s', (language) => {
  it.each<[string[], NativeUiKey | null]>([[[], null], [['steward'], 'Committee'], [['admin'], 'Admin'], [['vp'], 'Campaign chair']])(
    'names the hat worn (roles %j)', async (roles, role) => {
      const { nativeUiText } = await import('../lib/nativeUiCopy');
      const t = nativeUiText(language);
      port.hasProfile = true;
      port.authorizedRoles = roles;
      const shown = await openSettings(language);
      const working = t('Working as {role}', { role: '' }).trim();
      if (role) expect(shown).toContain(t('Working as {role}', { role: t(role) }));
      else expect(shown).not.toContain(working);
    },
  );
});

// #15694: both editors close on a save's success, so their fields hold until then.
describe('typing while Settings saves', () => {
  const held = (labels: string[]) => labels.map((label) => {
    const field = getExposed(screen!.container, label) as HTMLInputElement;
    return [field.disabled, field.value];
  });

  it('holds the names during the save and gives them back when it fails', async () => {
    port.hasProfile = true;
    await openSettings('en');
    await press(getExposed(screen!.container, 'Edit profile'));
    const names = ['Preferred first name', 'Full name'];
    await type(getExposed(screen!.container, 'Full name'), 'Seed Q. Worker');
    let refuse!: () => void;
    port.saveProfile.mockReturnValueOnce(new Promise((_resolve, reject) => { refuse = () => reject(new Error('offline')); }));
    await press(getExposed(screen!.container, 'Save profile'));
    expect(held(names)).toEqual([[true, 'Seed'], [true, 'Seed Q. Worker']]);
    refuse();
    await settle();
    expect(held(names)).toEqual([[false, 'Seed'], [false, 'Seed Q. Worker']]);
  });

  it('holds the mobile number while SMS is being turned on and gives it back when that fails', async () => {
    await openSettings('en', 'active');
    await type(getExposed(screen!.container, 'Mobile number'), '+15085550123');
    let refuse!: () => void;
    port.consent.mockReturnValueOnce(new Promise((_resolve, reject) => { refuse = () => reject(new Error('denied', { cause: 'signIn' })); }));
    await press(getExposed(screen!.container, 'Turn on SMS'));
    expect(held(['Mobile number'])).toEqual([[true, '+15085550123']]);
    refuse();
    await settle();
    expect(held(['Mobile number'])).toEqual([[false, '+15085550123']]);
  });
});
