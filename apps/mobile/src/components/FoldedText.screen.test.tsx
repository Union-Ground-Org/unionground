// @vitest-environment jsdom
import { createElement as h, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

// #12813 (ios-member-142, ios-advisor-433): an event agenda printed as a
// six-line run-on paragraph on every card. Long text now folds to its first
// three lines behind one tap; short text shows whole with no control.
vi.mock('react-native', async () => import('../testing/reactNativeStandIn'));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: () => '#123456' }) }));
// The real Body draws a Text; this one shows its line cap so a test can read it.
vi.mock('./ui', () => ({
  Body: ({ children, numberOfLines }: { children?: ReactNode; numberOfLines?: number }) =>
    h('p', { 'data-lines': numberOfLines === undefined ? 'all' : String(numberOfLines) }, children),
}));

import { getExposed, press, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';
import { FOLDED_TEXT_LINES, FOLDED_TEXT_THRESHOLD, FoldedText } from './FoldedText';
import { nativeUiText } from '../lib/nativeUiCopy';

let view: Rendered | null = null;
afterEach(async () => { await view?.unmount(); view = null; setPlatform('ios'); });

const agenda = 'Welcome and introductions — Bienvenida y presentaciones. Review of the relief coverage pilot and the shift-swap board. '
  + 'Open floor for workers on the break-room schedule. Next steps and the date of the follow-up session. Chair: the campaign secretary.';

describe.each<'ios' | 'android'>(['ios', 'android'])('folded agenda text on %s', (platform) => {
  it.each<'en' | 'es'>(['en', 'es'])('folds a long agenda to three lines behind one tap and opens it again (%s)', async (language) => {
    setPlatform(platform);
    const t = nativeUiText(language);
    const more = t('Show the whole agenda');
    const less = t('Show less of the agenda');
    expect(agenda.length).toBeGreaterThan(FOLDED_TEXT_THRESHOLD);
    view = await render(h(FoldedText, { text: agenda, moreLabel: more, lessLabel: less }));
    const line = () => view!.container.querySelector('p');
    expect(line()?.textContent).toBe(agenda);
    expect(line()?.getAttribute('data-lines')).toBe(String(FOLDED_TEXT_LINES));
    const toggle = getExposed(view.container, more);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    await press(toggle);
    expect(line()?.getAttribute('data-lines')).toBe('all');
    expect(getExposed(view.container, less).getAttribute('aria-expanded')).toBe('true');
    await press(getExposed(view.container, less));
    expect(line()?.getAttribute('data-lines')).toBe(String(FOLDED_TEXT_LINES));
  });

  it('shows short text whole, with no control', async () => {
    setPlatform(platform);
    view = await render(h(FoldedText, { text: 'Bring a friend.', moreLabel: 'Show the whole agenda', lessLabel: 'Show less of the agenda' }));
    expect(view.container.querySelector('p')?.getAttribute('data-lines')).toBe('all');
    expect(view.container.querySelector('[role="button"]')).toBeNull();
  });
});

it('has Spanish for both labels', () => {
  const es = nativeUiText('es');
  expect(es('Show the whole agenda')).toBe('Ver toda la agenda');
  expect(es('Show less of the agenda')).toBe('Ver menos de la agenda');
});
