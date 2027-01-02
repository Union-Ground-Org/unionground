// @vitest-environment jsdom
import { createElement as h } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getExposed, press, render, type Rendered } from '../testing/reactNativeStandIn';
import palette from '../theme/palette.json';

// #10230: the Home "Relevant right now" card was English on a phone set to
// Spanish. It now takes every word from the shared issue-intelligence
// catalogue in the member's language; English is unchanged.
const app = vi.hoisted(() => ({ memberLanguage: 'en' as 'en' | 'es' }));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-router', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../services/haptics', () => ({ haptics: { select: vi.fn(async () => undefined) } }));
vi.mock('../state/AppProvider', () => ({ useApp: () => ({ memberLanguage: app.memberLanguage, dashboard: null }) }));
vi.mock('../services/supabase', () => ({
  loadMobileMemberIssueSignals: async () => ({ enabled: true, signals: [{ family: 'retaliation_protected_activity_pressure' }] }),
}));

import { IssueSignalHomeCard } from './IssueSignalHomeCard';

let screen: Rendered | null = null;
afterEach(async () => { await screen?.unmount(); screen = null; app.memberLanguage = 'en'; });

describe.each<['en' | 'es', Record<'kicker' | 'headline' | 'open' | 'close' | 'guide' | 'form', string>]>([
  ['en', {
    kicker: 'Relevant right now', headline: 'You may be dealing with protected-activity pressure.', open: 'Why this matters now', close: 'Hide details',
    guide: 'Organizing rights', form: 'Helpful forms',
  }],
  ['es', {
    kicker: 'Importante ahora', headline: 'Podrías estar enfrentando presión por una actividad protegida.', open: 'Por qué importa ahora', close: 'Ocultar detalles',
    guide: 'Derechos de organización', form: 'Formularios útiles',
  }],
])('the Home issue card in %s', (language, words) => {
  it('shows and speaks the card, its toggle and its guidance in the worker language', async () => {
    app.memberLanguage = language;
    screen = await render(h(IssueSignalHomeCard, { refreshKey: 1 }));
    const text = () => screen!.container.textContent ?? '';
    expect(text()).toContain(words.kicker);
    expect(text()).toContain(words.headline);
    await press(getExposed(screen.container, words.open));
    expect(getExposed(screen.container, words.close)).toBeTruthy();
    expect(text()).toContain(words.form);
    expect(getExposed(screen.container, new RegExp(`^${words.guide}\\. `, 'u'))).toBeTruthy();
    if (language === 'es') expect(text()).not.toMatch(/Relevant right now|Why this matters now|Hide details|Helpful forms|protected-activity/u);
  });
});
