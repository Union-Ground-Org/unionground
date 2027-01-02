// @vitest-environment jsdom
import { createElement as h } from 'react';
import { readFileSync } from 'node:fs';
import { fileURLToPath, URL as NodeURL } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { press, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';

// Ledger 119 follow-up to UX-UG-NATIVE-MESSAGE-ACTIONS-POLISH-BATCH-20261111
// (#8304): the reaction chips' hints and the iOS announcement of a failed
// conversation send stayed English for a member who saved Spanish.
const state = vi.hoisted(() => ({ language: 'es' as 'en' | 'es' }));
const announce = vi.hoisted(() => vi.fn());
vi.mock('../lib/announce', () => ({ useAccessibilityAnnouncementQueue: () => announce }));
vi.mock('react-native', async () => {
  const rn = await import('../testing/reactNativeStandIn');
  // Like native Pressable, only the disabled prop prevents a press. The
  // stand-in normally also suppresses presses for accessibilityState.
  return { ...rn, Pressable: (props: Parameters<typeof rn.Pressable>[0]) =>
    h('button', { disabled: props.disabled, 'aria-disabled': props.accessibilityState?.disabled,
      'aria-description': props.accessibilityHint, onClick: () => props.onPress?.({ nativeEvent: {} }) },
      typeof props.children === 'function' ? props.children({ pressed: false }) : props.children) };
});
vi.mock('react-native-svg', () => {
  const Shape = () => null;
  return { default: Shape, Circle: Shape, Line: Shape, Path: Shape, Polygon: Shape, Rect: Shape };
});
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('../state/AppProvider', () => ({ useApp: () => ({ memberLanguage: state.language, dashboard: null }) }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: () => '#123456' }) }));
vi.mock('../lib/reduceMotion', () => ({ useReduceMotion: () => true }));
vi.mock('./NumberFlow', () => ({ NumberFlow: () => null }));

import { MessageReactionButton } from './MessageReactions';
import { nativeCatalogLabel } from '../lib/nativeUiCopy';

let screen: Rendered | null = null;
afterEach(async () => { await screen?.unmount(); screen = null; setPlatform('ios'); });

const hints = () => [...screen!.container.querySelectorAll('[aria-description]')].map((node) => node.getAttribute('aria-description'));

describe.each(['ios', 'android'] as const)('reaction hints in the saved language on %s', (os) => {
  it.each<['en' | 'es', string]>([
    ['en', 'Wait for the current action to finish.'],
    ['es', 'Espera a que termine la acción en curso.'],
  ])('explains a pending reaction in %s without toggling it again', async (language, reason) => {
    setPlatform(os); state.language = language;
    announce.mockClear();
    const onPress = vi.fn();
    const chip = (disabled: boolean) => h(MessageReactionButton, {
      entry: { kind: 'heart', mine: true, count: 2 }, chip: true, showCount: true, disabled, onPress,
    });
    screen = await render(chip(true));
    const target = screen.container.querySelector('button')!;
    expect(target.getAttribute('aria-disabled')).toBe('true');
    expect(hints()).toEqual([reason]);
    expect(screen.container.textContent).toContain(reason);
    await press(target);
    expect(announce).toHaveBeenCalledWith(reason);
    expect(onPress).not.toHaveBeenCalled();
    await screen.rerender(chip(false));
    expect(screen.container.textContent).not.toContain(reason);
    expect(hints()).not.toContain(reason);
    await press(screen.container.querySelector('button')!);
    expect(onPress).toHaveBeenCalledOnce();
  });

  it.each([
    ['es', ['Quita tu reacción.', 'Agrega tu reacción.']],
    ['en', ['Removes your reaction.', 'Adds your reaction.']],
  ] as const)('reads the %s hints', async (language, expected) => {
    setPlatform(os); state.language = language;
    screen = await render(h('div', null,
      h(MessageReactionButton, { entry: { kind: 'thumbs_up', mine: true, count: 2 }, onPress: () => undefined, showCount: true, chip: true }),
      h(MessageReactionButton, { entry: { kind: 'heart', mine: false, count: 1 }, onPress: () => undefined, showCount: true, chip: true })));
    expect(hints()).toEqual(expected);
  });
});

describe('the announcement of a failed conversation send', () => {
  const source = readFileSync(fileURLToPath(new NodeURL('../../app/conversation/[id].tsx', import.meta.url)), 'utf8');
  it('announces the saved-language text the alert shows', () => {
    // voiceoverQ19.test.ts pins the announcement line itself.
    // Spoken on both platforms (#10918).
    expect(source).toContain('useAlertAnnouncement(sendError ? nativeCatalogLabel(language, sendError) : null);');
    expect(source).not.toContain("Platform.OS === 'ios') announceFor");
    const errors = [...source.matchAll(/setSendError\('([^']+)'\)/g)].map((match) => match[1]!);
    expect(errors.length).toBeGreaterThanOrEqual(3);
    for (const error of errors) {
      expect(nativeCatalogLabel('es', error), error).not.toBe(error);
      expect(nativeCatalogLabel('en', error)).toBe(error);
    }
  });
});
