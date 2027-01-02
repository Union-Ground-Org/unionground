// @vitest-environment jsdom
// #12816: a build or test that cannot load the system date picker keeps the
// screen's own typed field and its validation copy (DateField's `fallback`).
// Its own file: DateField keeps the picker module it loads first, and
// dateField.screen.test.tsx loads a stand-in picker.
import { createElement as h } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import palette from '../theme/palette.json';

vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../lib/useNativeUi', async () => {
  const { nativeUiText } = await import('../lib/nativeUiCopy');
  return { useNativeUi: () => ({ language: 'en', locale: 'en-US', t: nativeUiText('en') }) };
});
const { exposedNames, getExposed, render } = await import('../testing/reactNativeStandIn');
const { DateField } = await import('./DateField');

let view: Awaited<ReturnType<typeof render>> | null = null;
afterEach(async () => { await view?.unmount(); view = null; });

it('keeps the screen\'s typed field when the build has no date picker', async () => {
  view = await render(h(DateField, {
    label: 'Due date', title: 'Due date', value: '2026-03-15', onChange: () => undefined,
    fallback: h('input', { 'aria-label': 'Due date (YYYY-MM-DD)' }),
  }));
  expect(getExposed(view.container, 'Due date (YYYY-MM-DD)').tagName).toBe('INPUT');
  expect(view.container.textContent).not.toContain('Due date');
  expect(exposedNames(view.container)).not.toContain('Due date: Mar 15, 2026');
});
