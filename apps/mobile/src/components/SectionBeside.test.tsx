// @vitest-environment jsdom
import { createElement, useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resolveTheme } from '../theme/tokens';

const recorded = vi.hoisted(() => ({ views: [] as { style?: unknown; testID?: string }[], mounts: 0 }));
vi.mock('react-native', async () => {
  const standIn = await import('../testing/reactNativeStandIn');
  return {
    ...standIn,
    View: (props: Parameters<typeof standIn.View>[0]) => { recorded.views.push(props as never); return standIn.View(props); },
  };
});
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => resolveTheme('union-ground') }));

import { StyleSheet } from 'react-native';
import { getExposed, press, render, setPlatform } from '../testing/reactNativeStandIn';
import { ReadingFrame, WindowMetrics } from '../lib/readingRegions';
import { SectionBeside } from './SectionBeside';

type Section = 'pay' | 'leave' | 'safety';
const options = [
  { key: 'pay' as const, label: 'Pay and hours' },
  { key: 'leave' as const, label: 'Time off' },
  { key: 'safety' as const, label: 'Health and safety' },
];

function Content() {
  useEffect(() => { recorded.mounts += 1; }, []);
  return createElement('span', null, 'Requesting leave');
}

function page(width: number, selected: Section, onSelect: (key: Section) => void, frameWidth?: number) {
  const body = createElement(SectionBeside<Section>, { options, selected, onSelect, testID: 'guide', accessibilityLabel: 'Topics' }, createElement(Content));
  const framed = frameWidth === undefined ? body : createElement(ReadingFrame.Provider, { value: { width: frameWidth, height: 820, contentWidth: frameWidth } }, body);
  return createElement(WindowMetrics.Provider, { value: { width, height: 820, fontScale: 1 } }, framed);
}

function styleOf(testID: string) {
  const view = recorded.views.filter((entry) => entry.testID === testID).at(-1);
  return view ? StyleSheet.flatten(view.style as never) as Record<string, unknown> : null;
}

beforeEach(() => { recorded.views.length = 0; recorded.mounts = 0; setPlatform('ios'); });
afterEach(() => setPlatform('ios'));

describe('SectionBeside', () => {
  it('stacks the sections beside the content on a wide phone of either kind and keeps the selection', async () => {
    const systems: ('ios' | 'android')[] = ['ios', 'android'];
    for (const os of systems) {
      setPlatform(os);
      const onSelect = vi.fn();
      const screen = await render(page(951, 'leave', onSelect));
      try {
        expect(styleOf('guide-layout')).toMatchObject({ flexDirection: 'row' });
        expect(styleOf('guide')).toMatchObject({ flexDirection: 'column' });
        expect(getExposed(screen.container, 'Time off').getAttribute('aria-selected')).toBe('true');
        await press(getExposed(screen.container, 'Health and safety'));
        expect(onSelect).toHaveBeenCalledWith('safety');
      } finally { await screen.unmount(); }
    }
  });

  it('keeps the sections above the content on a phone, in a narrow detail pane and on a foldable\'s cover', async () => {
    for (const [width, frame, os] of [[390, undefined, 'ios'], [951, 537, 'ios'], [443, undefined, 'android']] as const) {
      recorded.views.length = 0;
      setPlatform(os);
      const screen = await render(page(width, 'pay', () => undefined, frame));
      try {
        expect(styleOf('guide-layout')?.flexDirection).not.toBe('row');
        expect(styleOf('guide')).toMatchObject({ flexDirection: 'row' });
        expect(styleOf('guide-beside')).toBeNull();
      } finally { await screen.unmount(); }
    }
  });

  it('mounts the content once across a fold or rotation', async () => {
    const screen = await render(page(390, 'pay', () => undefined));
    try {
      await screen.rerender(page(951, 'pay', () => undefined));
      expect(styleOf('guide-layout')).toMatchObject({ flexDirection: 'row' });
      await screen.rerender(page(390, 'pay', () => undefined));
      expect(recorded.mounts).toBe(1);
    } finally { await screen.unmount(); }
  });
});
