// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement as h } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { paySignalCopy as webPaySignalCopy } from '../../../../src/lib/i18n/payPracticeSignals.js';
import { issueSignalCopy, normalizeMemberIssueSignals, paySignalCopy } from './issueIntelligence';
import { nativeCatalogLabel } from './nativeUiCopy';
import { press, render } from '../testing/reactNativeStandIn';
import { IssueSignalHomeCard } from '../features/IssueSignalHomeCard';

const port = vi.hoisted(() => ({ language: 'en', read: vi.fn() }));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-router', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('../theme/ThemeProvider', async () => {
  const { defaultThemeKey, resolveTheme } = await import('../theme/tokens');
  return { useTheme: () => resolveTheme(defaultThemeKey) };
});
vi.mock('../components/ui', async () => ({
  ...await import('../testing/uiStandIn'),
  Notice: ({ children }: { children: string }) => h('div', { 'aria-live': 'polite' }, children),
}));
vi.mock('../state/AppProvider', () => ({ useApp: () => ({ memberLanguage: port.language }) }));
vi.mock('../services/haptics', () => ({ haptics: { select: vi.fn() } }));
vi.mock('../services/supabase', () => ({ loadMobileMemberIssueSignals: port.read }));

describe('worker issue signals on the phone', () => {
  it('uses the same consent, group draft and pattern wording in both languages as the website', () => {
    expect(paySignalCopy).toEqual(webPaySignalCopy);
  });

  it.each([
    ['en', 'Issue patterns could not be loaded.', 'Try again', 'Relevant right now'],
    ['es', 'No se pudieron cargar los patrones.', 'Intentar de nuevo', 'Importante ahora'],
  ])('announces a failed read and retries in %s', async (language, message, retry, kicker) => {
    port.language = language;
    port.read.mockReset().mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ enabled: true, signals: [{ family: 'contract_rights_confusion' }] });
    const screen = await render(h(IssueSignalHomeCard, { refreshKey: 'fixture' }));
    try {
      expect(screen.container.querySelector('[aria-live="polite"]')?.textContent).toBe(message);
      await press(screen.container.querySelector(`[role="button"][aria-label="${retry}"]`)!);
      expect(port.read).toHaveBeenCalledTimes(2);
      expect(screen.container.querySelector('[aria-live="polite"]')).toBeNull();
      expect(screen.container.textContent).toContain(kicker);
    } finally {
      await screen.unmount();
    }
  });
  it('keeps only known families, retaliation first, and never staff detail', () => {
    const signals = normalizeMemberIssueSignals({
      enabled: true,
      viewer: 'staff',
      signals: [
        { family: 'contract_rights_confusion', confidence: 'strong', evidenceFamilies: ['qa'], contributors: 30 },
        { family: 'retaliation_protected_activity_pressure' },
        { family: 'contract_rights_confusion' },
        { family: 'invented' },
        null,
      ],
    });
    expect(signals).toEqual([
      { family: 'retaliation_protected_activity_pressure', threadKey: 'retaliation-protected-activity-pressure' },
      { family: 'contract_rights_confusion', threadKey: 'contract-rights-confusion' },
    ]);
  });

  it('shows nothing when the switch is off or the payload is malformed', () => {
    expect(normalizeMemberIssueSignals({ enabled: false, signals: [{ family: 'contract_rights_confusion' }] })).toEqual([]);
    expect(normalizeMemberIssueSignals(null)).toEqual([]);
    expect(normalizeMemberIssueSignals({ enabled: true, signals: 'x' })).toEqual([]);
  });

  it('restores the old member-safe copy and routes guidance to existing native features', () => {
    const copy = issueSignalCopy({ family: 'retaliation_protected_activity_pressure', threadKey: 'retaliation-protected-activity-pressure' });
    expect(copy.headline).toBe('You may be dealing with protected-activity pressure.');
    expect(copy.guidance.map((link) => link.route)).toEqual(['/feature/rights', '/feature/cases', '/feature/member-support', '/feature/forms']);
    for (const family of ['contract_rights_confusion', 'retaliation_protected_activity_pressure'] as const) {
      for (const link of issueSignalCopy({ family, threadKey: '' }).guidance) {
        expect(link.route).toMatch(/^\/feature\/(rights|qa|cases|forms|member-support)$/);
      }
    }
  });

  // #10230: the same copy in Spanish, through the native catalogue.
  it('gives the worker copy in Spanish with the same guidance routes', () => {
    const signal: Parameters<typeof issueSignalCopy>[0] = { family: 'contract_rights_confusion', threadKey: 'contract-rights-confusion' };
    const english = issueSignalCopy(signal), spanish = issueSignalCopy(signal, (text) => nativeCatalogLabel('es', text));
    expect(spanish.headline).toBe('Están surgiendo muchas preguntas sobre los derechos de organización.');
    expect(spanish.guidance.map((link) => link.route)).toEqual(english.guidance.map((link) => link.route));
    expect(spanish.guidance.map((link) => link.title)).toEqual(['Derechos de organización', 'Preguntas y respuestas: conversaciones activas', 'Qué hacer después']);
    for (const family of ['contract_rights_confusion', 'retaliation_protected_activity_pressure'] satisfies Parameters<typeof issueSignalCopy>[0]['family'][]) {
      const en = issueSignalCopy({ family, threadKey: '' });
      const es = issueSignalCopy({ family, threadKey: '' }, (text) => nativeCatalogLabel('es', text));
      for (const [from, to] of [[en.headline, es.headline], [en.reason, es.reason], [en.whatItIs, es.whatItIs], [en.whyItMatters, es.whyItMatters],
        ...en.guidance.flatMap((link, index) => [[link.title, es.guidance[index]?.title], [link.description, es.guidance[index]?.description]])]) {
        expect(to, `no Spanish for: ${from}`).not.toBe(from);
      }
    }
  });

  it('wires every visible banner control with a role, label and handler', () => {
    const source = readFileSync(join(__dirname, '..', 'features', 'IssueSignalHomeCard.tsx'), 'utf8');
    const pressables = source.match(/<Pressable[\s\S]*?>/g) ?? [];
    expect(pressables.length).toBe(2);
    for (const pressable of pressables) {
      expect(pressable).toContain('accessibilityRole="button"');
      expect(pressable).toContain('accessibilityLabel=');
      expect(pressable).toContain('onPress=');
    }
    expect(source).toContain("loadMobileMemberIssueSignals");
  });
});
