// @vitest-environment jsdom
// docs/contracts/visible-control-honesty.md, rule (a): a control that cannot act
// yet says why, in the reader's language, on the screen and to a screen reader.
import { act, createElement as h } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

import { press, render, type as enter, type Rendered } from '../testing/reactNativeStandIn';
import palette from '../theme/palette.json';

const port = vi.hoisted(() => ({ app: {} as Record<string, unknown>, announced: [] as string[] }));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-crypto', () => ({ randomUUID: () => '00000000-0000-4000-8000-000000000000' }));
vi.mock('expo-router', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), useIsFocused: () => true,
  useNavigation: () => ({ addListener: () => () => undefined }), useFocusEffect: () => undefined, useLocalSearchParams: () => ({}), usePathname: () => '/',
}));
vi.mock('../state/AppProvider', () => ({ useApp: () => port.app }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => ({ ...palette['union-ground'], appearance: 'light' }), useAppTheme: () => ({}) }));
vi.mock('../services/haptics', () => ({ haptics: { select: vi.fn(), success: vi.fn() } }));
vi.mock('../lib/announce', () => ({
  useAccessibilityAnnouncementQueue: () => (text: string) => { port.announced.push(text); }, queueAccessibilityAnnouncement: vi.fn(),
}));
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('../services/supabase', () => ({ loadMobileHealthPortfolio: async () => [] }));
vi.mock('../services/observability', () => ({ captureNativeScreen: vi.fn() }));
vi.mock('../services/analyticsPreference', () => ({ gatePageViewRecorder: (record: unknown) => record, useProductAnalyticsEnabled: () => false }));
vi.mock('../lib/useFeaturePageView', () => ({ useFeaturePageView: () => undefined }));
vi.mock('../lib/useBusinessWriter', () => ({
  useBusinessWriter: () => ({}), useBusinessRequests: () => ({}), useBusinessOperation: () => [async () => undefined, { current: false }],
  useBusinessState: (value: unknown) => [value, vi.fn()],
}));
vi.mock('./noticePendingSend', () => ({ usePendingNoticeSend: () => null }));
vi.mock('./forms/keptFormEditor', () => ({ useKeptFormEditor: () => null }));
vi.mock('../data/useChannels', () => ({ useChannelStore: () => ({}) }));
vi.mock('./mi1/OrganizationIntelligenceScreens', () => ({ CollectiveActionsScreen: () => null, OrganizationIntelligenceScreen: () => null }));
vi.mock('./LiveLivedInScreens', () => ({ ContributionsSections: () => null }));
vi.mock('./LiveFeatureScreens', () => ({}));
vi.mock('./MemberSupportScreen', () => ({ MemberSupportScreen: () => null }));
vi.mock('./ChapterMembershipsScreen', () => ({ ChapterMembershipsScreen: () => null }));
vi.mock('./OrgStructureScreen', () => ({ OrgStructureScreen: () => null }));
vi.mock('./mi1/PayToolsScreen', () => ({ PayToolsRoute: () => null }));
vi.mock('./mi1/Mi1FeatureScreen', () => ({ Mi1FeatureScreen: () => null }));
vi.mock('./mi1/Mi1AnalyticsScreen', () => ({ Mi1AnalyticsScreen: () => null }));
vi.mock('./mi1/ConnectionSuggestionsPanel', () => ({ ConnectionSuggestionsPanel: () => null }));
vi.mock('./mi1/Mi1QaFeatureScreen', () => ({ Mi1QaFeatureScreen: () => null }));
vi.mock('./learning/LearningContentManager', () => ({ LearningContentManager: () => null }));
vi.mock('./learning/LearningLibrarySection', () => ({ LearningLibrarySection: () => null }));
vi.mock('./guideLayers/GuideLayers', () => ({ NativeFeatureGuide: () => null }));
vi.mock('./StewardDeskSectionsScreen', () => ({ StewardDeskSectionsScreen: () => null }));
vi.mock('../components/StaffRolePicker', () => ({ StaffRolePicker: () => null }));
vi.mock('../components/AskCompassButton', () => ({ AskCompassButton: () => null }));

import { previewDashboardFor, previewDeskFor } from '../data/preview';
import type { FeatureKey } from '../lib/featureCatalog';
import { PreviewFeatureScreen } from './PreviewFeatureScreen';

let screen: Rendered | null = null;
afterEach(async () => { await screen?.unmount(); screen = null; port.announced = []; });

async function open(key: FeatureKey, hat: 'member' | 'steward' | 'admin', language: 'en' | 'es') {
  port.app = {
    memberLanguage: language, dashboard: previewDashboardFor(hat), previewDesk: previewDeskFor(hat), previewHat: hat, mode: 'preview',
    error: null, refreshing: false, refresh: vi.fn(), session: null, authorizedRoles: [], staffRoleChoices: [], chosenStaffRole: null,
    chapterRoles: [], organizationRoles: [], organizationID: null, chapterMemberships: [], locked: false, assuranceUnavailable: false,
  };
  screen = await render(h(PreviewFeatureScreen, { featureKey: key }));
  return screen;
}
const named = (container: HTMLElement, label: string) => {
  const found = [...container.querySelectorAll<HTMLElement>('button, [role="button"]')].filter((node) => (node.getAttribute('aria-label') ?? node.textContent)?.trim() === label);
  expect(found.length, label).toBeGreaterThan(0);
  return found[0]!;
};

const BLOCKED: [FeatureKey, 'member' | 'steward' | 'admin', string[], string, string, string][] = [
  ['voting', 'member', [], 'Verify receipt', 'Enter your receipt code first.', 'Escribe primero el código de tu comprobante.'],
  ['voting', 'member', [], 'Cast secret vote', 'Choose an option first.', 'Elige primero una opción.'],
  ['workload', 'member', [], 'Log this shift', 'Enter your hours for today first.', 'Escribe primero tus horas de hoy.'],
  ['voice', 'member', [], 'Send to the campaign', 'Choose a topic and add a few words to send.', 'Elige un tema y escribe unas palabras para enviar.'],
  ['events-desk', 'steward', [], 'Save draft meeting', 'Enter a title first.', 'Escribe primero un título.'],
  ['partners', 'admin', ['Start an agreement'], 'Send request', 'Enter a title first.', 'Escribe primero un título.'],
];
it.each(BLOCKED.flatMap((row) => (['en', 'es'] as const).map((language) => [...row, language] as const)))(
  '%s as %s %j: "%s" says why it cannot act yet (%s | %s, %s)', async (key, hat, first, label, english, spanish, language) => {
    const { container } = await open(key, hat, language);
    for (const step of first) await press(named(container, step));
    if (key === 'workload') await enter(container.querySelector('[aria-label="Hours today"]')!, '');
    const reason = language === 'es' ? spanish : english;
    const control = named(container, label);
    expect(control.getAttribute('aria-disabled')).toBe('true');
    // What a screen reader hears with the button, then what a press writes under it.
    expect(control.getAttribute('aria-description')).toBe(reason);
    await act(async () => { control.click(); });
    expect(container.textContent).toContain(reason);
  },
);
