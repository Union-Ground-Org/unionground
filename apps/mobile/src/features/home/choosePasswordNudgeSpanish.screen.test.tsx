// @vitest-environment jsdom
import { createElement as h } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

import { render } from '../../testing/reactNativeStandIn';
import { nativeUiText } from '../../lib/nativeUiCopy';

const port = vi.hoisted(() => ({
  push: vi.fn(),
  language: 'es' as 'en' | 'es',
  session: { user: { id: 'member-a', user_metadata: { union_ground_password_issued_at: '2026-11-30T10:00:00Z' } } },
}));

vi.mock('react-native', () => import('../../testing/reactNativeStandIn'));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-router', () => ({ useRouter: () => ({ push: port.push }) }));
vi.mock('../../theme/ThemeProvider', async () => {
  const { resolveTheme } = await import('../../theme/tokens');
  return { useTheme: () => resolveTheme() };
});
vi.mock('../../services/haptics', () => ({ haptics: { select: vi.fn() } }));
vi.mock('../../services/homeNudges', () => ({
  isPasswordPromptDismissed: async () => false,
  dismissPasswordPrompt: async () => undefined,
}));
vi.mock('../../state/AppProvider', () => ({ useApp: () => ({ mode: 'authenticated', session: port.session }) }));
vi.mock('../../lib/useNativeUi', () => ({ useNativeUi: () => ({ language: port.language, t: nativeUiText(port.language) }) }));
vi.mock('../../components/ui', async () => import('../../testing/uiStandIn'));

import { ChoosePasswordNudge } from './ChoosePasswordNudge';

afterEach(() => port.push.mockReset());

it('shows the Spanish password reminder on Home', async () => {
  const screen = await render(h(ChoosePasswordNudge));
  try {
    await new Promise((resolve) => setTimeout(resolve, 20));
    const text = screen.container.textContent ?? '';
    expect(text).toContain('Elige tu propia contraseña');
    expect(text).toContain('Sigues iniciando sesión con la contraseña que te enviamos.');
    expect(text).toContain('Usa al menos 24 caracteres.');
    expect(text).toContain('Elegir una contraseña');
    expect(text).toContain('Ahora no');
    expect(text).not.toContain('Choose your own password');
  } finally {
    await screen.unmount();
  }
});
