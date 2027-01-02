// @vitest-environment jsdom
import { createElement as h } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

// The DEMO pill's one-time tip: its sentence
// opens the role menu and its close button only spends the tip, in English
// and Spanish, as two separate controls for VoiceOver and TalkBack.
const ui = vi.hoisted(() => ({ language: 'en' as 'en' | 'es' }));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: () => '#123456' }) }));
vi.mock('../lib/useNativeUi', async () => {
  const { nativeUiText } = await import('../lib/nativeUiCopy');
  return { useNativeUi: () => ({ language: ui.language, t: nativeUiText(ui.language) }) };
});

import { exposedNames, getExposed, press, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';
import { DemoRoleTip } from './DemoRoleTip';

let view: Rendered | null = null;
afterEach(async () => { await view?.unmount(); view = null; setPlatform('ios'); ui.language = 'en'; });

describe.each(['ios', 'android'] as const)('the DEMO pill tip on %s', (os) => {
  it.each([
    { language: 'en' as const, message: 'Tap DEMO to see the app as a committee member, campaign lead or another role.', close: 'Close tip' },
    { language: 'es' as const, message: 'Toca DEMO para ver la aplicación como miembro del comité, líder de campaña u otro rol.', close: 'Cerrar el consejo' },
  ])('opens the role menu from its sentence and only closes from ✕ ($language)', async ({ language, message, close }) => {
    setPlatform(os);
    ui.language = language;
    const onOpenMenu = vi.fn();
    const onClose = vi.fn();
    view = await render(h(DemoRoleTip, { onOpenMenu, onClose }));
    expect(exposedNames(view.container)).toEqual([message, close]);
    const sentence = getExposed(view.container, message);
    expect(sentence.getAttribute('role')).toBe('button');
    await press(getExposed(view.container, close));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onOpenMenu).not.toHaveBeenCalled();
    await press(sentence);
    expect(onOpenMenu).toHaveBeenCalledTimes(1);
  });
  // Ledger 1178: on a 320pt phone the tip is 192pt wide and says the short form.
  it.each<{ language: 'en' | 'es'; message: string; close: string }>([
    { language: 'en', message: 'Tap DEMO to switch roles.', close: 'Close tip' },
    { language: 'es', message: 'Toca DEMO para cambiar de rol.', close: 'Cerrar el consejo' },
  ])('says the short form on a narrow phone and still opens the role menu ($language)', async ({ language, message, close }) => {
    setPlatform(os);
    ui.language = language;
    const onOpenMenu = vi.fn();
    view = await render(h(DemoRoleTip, { onOpenMenu, onClose: vi.fn(), width: 192 }));
    expect(exposedNames(view.container)).toEqual([message, close]);
    await press(getExposed(view.container, message));
    expect(onOpenMenu).toHaveBeenCalledTimes(1);
  });
  // Ledger 1180, re-measured for #14689 at the largest text size: a 375pt
  // phone (a 247pt tip) says the short form in both languages; a 402pt phone
  // (274pt) keeps the full English sentence (four lines) and the short
  // Spanish one (the full one ran five lines there).
  it.each<{ language: 'en' | 'es'; width: number; message: string }>([
    { language: 'en', width: 247, message: 'Tap DEMO to switch roles.' },
    { language: 'es', width: 247, message: 'Toca DEMO para cambiar de rol.' },
    { language: 'en', width: 274, message: 'Tap DEMO to see the app as a committee member, campaign lead or another role.' },
    { language: 'es', width: 274, message: 'Toca DEMO para cambiar de rol.' },
  ])('picks the sentence by language on a $width pt tip ($language)', async ({ language, width, message }) => {
    setPlatform(os);
    ui.language = language;
    view = await render(h(DemoRoleTip, { onOpenMenu: vi.fn(), onClose: vi.fn(), width }));
    expect(exposedNames(view.container)[0]).toBe(message);
  });
});
