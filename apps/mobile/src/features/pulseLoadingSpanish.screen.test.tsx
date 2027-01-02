// @vitest-environment jsdom
import { act, createElement as h, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('expo-router', () => ({ Redirect: () => null }));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('react-native-safe-area-context', () => ({ SafeAreaView: () => null, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock('../components/PinnedHeader', () => ({ usePinnedHeaderChrome: () => null, useScreenNameAlreadySpoken: () => false }));
vi.mock('../components/charts', () => ({ ActivityRings: () => null, ClusterBadges: () => null, DonutChart: () => null, DualLineChart: () => null, PeriodBarChart: () => null, StackedAreaChart: () => null, TrendSpotlight: () => null }));
vi.mock('../components/ArrivingBars', () => ({ ArrivingBars: () => null }));
vi.mock('../components/NumberFlow', () => ({ NumberFlow: () => null }));
vi.mock('../services/haptics', () => ({ haptics: {} }));
vi.mock('./guideLayers/GuideLayers', () => ({ NativeFeatureGuide: () => null }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: () => '#123456' }) }));
vi.mock('../lib/chrome', () => ({ useNativeTabContentInset: () => 24, screenBottomInset: () => 24, contentStartInset: () => 0 }));
vi.mock('../lib/leadershipPulse', () => ({ leadershipHat: () => null }));
vi.mock('../state/AppProvider', () => ({
  useApp: () => ({ mode: 'booting', memberLanguage: 'es', sessionRestricted: false, authorizedRoles: [] }),
}));
vi.mock('../components/ui', () => ({
  SparkBars: () => null,
  Screen: ({ children }: { children?: ReactNode }) => h('div', null, children),
  Heading: ({ children }: { children?: ReactNode }) => h('h1', null, children),
  StateMessage: ({ title, body }: { title: string; body: string }) => h('section', null, h('h2', null, title), h('p', null, body)),
}));
vi.mock('./StewardPulseScreen', () => ({ default: () => null }));
vi.mock('./MemberPulseScreen', () => ({ default: () => null }));
vi.mock('./LeadershipPulseScreen', () => ({ default: () => null }));
import PulseScreen from './PulseScreen';

let root: Root;
let container: HTMLDivElement;

afterEach(async () => { await root.unmount(); container.remove(); });

it('shows the Spanish Pulse loading state while the session settles', async () => {
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
  await act(async () => root.render(h(PulseScreen)));
  expect(container.textContent).toContain('Se está cargando Pulso de la campaña');
  expect(container.textContent).toContain('Los gráficos aparecerán cuando se cargue tu espacio de trabajo.');
});
