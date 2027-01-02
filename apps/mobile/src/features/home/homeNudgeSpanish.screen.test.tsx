// @vitest-environment jsdom
import { createElement as h } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

import { render, setPlatform } from '../../testing/reactNativeStandIn';
import { nativeUiText } from '../../lib/nativeUiCopy';

const port = vi.hoisted(() => ({
  router: vi.fn(),
  read: vi.fn(),
  language: 'es' as 'en' | 'es',
  nativeAuth: false,
  client: null as unknown,
  session: { user: { id: 'member-a', last_sign_in_at: '2026-11-30T10:00:00Z' } },
}));

vi.mock('react-native', () => import('../../testing/reactNativeStandIn'));
vi.mock('react-native-url-polyfill', () => ({ URL: globalThis.URL, URLSearchParams: globalThis.URLSearchParams, setupURLPolyfill: () => undefined }));
vi.mock('react-native-url-polyfill/auto', () => ({}));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-router', () => ({ useRouter: () => ({ push: port.router }) }));
vi.mock('../../theme/ThemeProvider', async () => {
  const { resolveTheme } = await import('../../theme/tokens');
  return { useTheme: () => resolveTheme() };
});
vi.mock('../../services/haptics', () => ({ haptics: { select: vi.fn() } }));
vi.mock('../../services/supabase', () => ({ getSupabaseClient: () => port.client }));
vi.mock('../../services/homeNudges', () => ({
  loadHomeNudges: port.read,
  readHomeNudgeHistory: async () => ({}),
  markHomeNudgeShown: async () => undefined,
  dismissHomeNudge: async () => undefined,
}));
vi.mock('../../state/AppProvider', () => ({ useApp: () => ({
  mode: 'authenticated',
  session: port.session,
}) }));
vi.mock('../../lib/useNativeUi', () => ({ useNativeUi: () => ({
  language: port.language,
  t: nativeUiText(port.language),
}) }));
vi.mock('../../components/ui', async () => import('../../testing/uiStandIn'));

import { HomeNudge } from './HomeNudge';

afterEach(() => {
  port.read.mockReset();
  port.router.mockReset();
  port.language = 'es';
  port.nativeAuth = false;
  port.client = null;
  setPlatform('ios');
});

it('shows the Spanish onboarding nudge copy and controls', async () => {
  port.read.mockResolvedValue({
    passkey: false,
    onboarding: { completed: 1, total: 4 },
    starterList: false,
    guidedFirstRun: false,
    snoozeDays: 0,
  });
  const screen = await render(h(HomeNudge));
  try {
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.container.textContent).toContain('Completa tu incorporación');
    expect(screen.container.textContent).toContain('Paso 2 de 4. Retoma tu lista donde la dejaste.');
    expect(screen.container.textContent).toContain('Continuar la incorporación');
    expect(screen.container.textContent).toContain('Ahora no');
    expect(screen.container.textContent).not.toContain('Complete your onboarding');
    expect(screen.container.textContent).not.toContain('Continue onboarding');
  } finally {
    await screen.unmount();
  }
});

// #12885: the passkey nudge names each platform's own biometrics; Android has
// no Face ID or Touch ID.
const passkeyCases: Array<['ios' | 'android', 'en' | 'es', string, string]> = [
  ['ios', 'en', 'Use Face ID, Touch ID or a security key instead of typing your password.', 'fingerprint'],
  ['android', 'en', 'Use your fingerprint, face unlock or a security key instead of typing your password.', 'Face ID'],
  ['android', 'es', 'Usa tu huella, el desbloqueo facial o una llave de seguridad en lugar de escribir tu contraseña.', 'Face ID'],
];
