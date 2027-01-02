import { createElement, type ReactNode } from 'react';
import { createRequire } from 'node:module';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// A11Y-UG-NATIVE-STAFF-CASE-QUEUE-ROWS-SPEAK-ONLY-THE-REFERENCE-20261109:
// a staff case queue row was announced only as "Open GR-2026-81524". The
// mobile lane has no React Native renderer, so the native host is replaced by
// a plain element that carries the accessibility props it receives. That a
// row in the staff and member case lists opens its case when pressed is
// executed on the shared stand-in in src/features/caseRowOpens.screen.test.tsx.

const { renderToStaticMarkup } = createRequire(import.meta.url)('react-dom/server') as {
  renderToStaticMarkup: (element: ReactNode) => string;
};

type HostProps = { children?: ReactNode; accessibilityRole?: string; accessibilityLabel?: string; accessibilityHint?: string };

const member = vi.hoisted(() => ({ memberLanguage: 'en' as 'en' | 'es' }));
vi.mock('../state/AppProvider', () => ({ useApp: () => member }));

vi.mock('react-native', () => ({
  Pressable: ({ children, accessibilityRole, accessibilityLabel, accessibilityHint }: HostProps) => createElement(
    'button',
    { 'data-role': accessibilityRole, 'aria-label': accessibilityLabel, 'data-hint': accessibilityHint },
    typeof children === 'function' ? null : children,
  ),
  // CaseRowOpens (#12816) shares the module; these stand-ins only let it load.
  StyleSheet: { create: <T,>(styles: T) => styles },
  View: ({ children }: HostProps) => createElement('div', null, children),
}));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => ({ mutedForeground: '#5e6a64' }) }));

const { CaseRowPressable } = await import('./CaseRowPressable');

function attribute(markup: string, name: string): string | undefined {
  return markup.match(new RegExp(`${name}="([^"]*)"`))?.[1]?.replaceAll('&amp;', '&');
}

describe('issue queue row', () => {
  beforeEach(() => { member.memberLanguage = 'en'; });

  it('is named by its visible reference, status, issue line and updated time', () => {
    const markup = renderToStaticMarkup(createElement(CaseRowPressable, {
      reference: 'GR-2026-81524',
      visible: ['Active', 'Discipline · Arbitration', 'Updated Nov 9, 2026 · 8:05 AM ET'],
      onPress: () => undefined,
    }));
    expect(attribute(markup, 'aria-label')).toBe('GR-2026-81524, Active, Discipline · Arbitration, Updated Nov 9, 2026 · 8:05 AM ET');
    expect(attribute(markup, 'data-role')).toBe('button');
    expect(attribute(markup, 'data-hint')).toBe('Opens the issue.');
  });

  it('starts with the visible reference and skips parts a row does not show', () => {
    const markup = renderToStaticMarkup(createElement(CaseRowPressable, {
      reference: 'GR-2026-41960',
      visible: ['Pay · Step 1', null, '  '],
      onPress: () => undefined,
    }));
    expect(attribute(markup, 'aria-label')).toBe('GR-2026-41960, Pay · Step 1');
  });

  it('reads the default hint in Spanish and keeps a caller-specific hint', () => {
    member.memberLanguage = 'es';
    const props = { reference: 'GR-2026-81524', visible: ['Activo', 'Horarios · Recepción'] };
    const markup = renderToStaticMarkup(createElement(CaseRowPressable, props));
    expect(attribute(markup, 'aria-label')).toBe('GR-2026-81524, Activo, Horarios · Recepción');
    expect(attribute(markup, 'data-hint')).toBe('Abre el asunto.');
    const custom = renderToStaticMarkup(createElement(CaseRowPressable, { ...props, accessibilityHint: 'Abre la ficha.' }));
    expect(attribute(custom, 'data-hint')).toBe('Abre la ficha.');
  });
});
