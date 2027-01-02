// @vitest-environment jsdom
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { resolveTheme, minimumTouchTarget } from '../theme/tokens';

// Record 12818: a switch between sections of
// one screen is equal segments across the full width, the selected one green,
// fills with no edge.
const recorded = vi.hoisted(() => ({ pressables: [] as { style?: unknown; accessibilityLabel?: string }[], views: [] as { style?: unknown; testID?: string }[] }));
const textLayout = vi.hoisted(() => ({
  fontScale: 1,
  labels: [] as { children?: unknown; allowFontScaling?: boolean; maxFontSizeMultiplier?: number; numberOfLines?: number; adjustsFontSizeToFit?: boolean }[],
}));
vi.mock('react-native', async () => {
  const standIn = await import('../testing/reactNativeStandIn');
  return {
    ...standIn,
    useWindowDimensions: () => ({ ...standIn.Dimensions.get(), fontScale: textLayout.fontScale }),
    Text: (props: Parameters<typeof standIn.Text>[0]) => { textLayout.labels.push(props); return standIn.Text(props); },
    Pressable: (props: Parameters<typeof standIn.Pressable>[0]) => { recorded.pressables.push(props as never); return standIn.Pressable(props); },
    View: (props: Parameters<typeof standIn.View>[0]) => { recorded.views.push(props as never); return standIn.View(props); },
  };
});
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => resolveTheme('union-ground') }));

import { StyleSheet } from 'react-native';
import { getExposed, press, render } from '../testing/reactNativeStandIn';
import { SectionSwitch, type SectionSwitchOption } from './SectionSwitch';

const theme = resolveTheme('union-ground');
type Section = 'charts' | 'timeline' | 'connections';
const options: readonly SectionSwitchOption<Section>[] = [
  { key: 'charts', label: 'Charts' },
  { key: 'timeline', label: 'Timeline' },
  { key: 'connections', label: 'Connections', accessibilityLabel: 'Connections between campaigns' },
];

function segmentStyle(label: string): Record<string, unknown> {
  const props = recorded.pressables.filter((entry) => entry.accessibilityLabel === label).at(-1)!;
  const style = typeof props.style === 'function' ? (props.style as (state: { pressed: boolean }) => unknown)({ pressed: false }) : props.style;
  return StyleSheet.flatten(style as never) as Record<string, unknown>;
}

beforeEach(() => {
  recorded.pressables.length = 0;
  recorded.views.length = 0;
  textLayout.labels.length = 0;
  textLayout.fontScale = 1;
});

describe('SectionSwitch (record 12818, item 13 A)', () => {
  it('draws equal segments that share the full width, the selected one green and none with an edge', async () => {
    const screen = await render(createElement(SectionSwitch<Section>, { options, selected: 'timeline', onSelect: () => undefined, testID: 'sections' }));
    try {
      const track = StyleSheet.flatten(recorded.views.find((entry) => entry.testID === 'sections')!.style as never) as Record<string, unknown>;
      expect(track).toMatchObject({ flexDirection: 'row', alignSelf: 'stretch', backgroundColor: theme.secondary });
      expect(track).not.toHaveProperty('flexWrap');
      const segments = options.map((option) => segmentStyle(option.accessibilityLabel ?? option.label));
      for (const segment of segments) {
        expect(segment).toMatchObject({ flexGrow: 1, width: '0%', minWidth: minimumTouchTarget, minHeight: minimumTouchTarget });
        expect(segment).not.toHaveProperty('borderWidth');
      }
      expect(segments.map((segment) => segment.backgroundColor)).toEqual([undefined, theme.primary, undefined]);
      const tabs = [...screen.container.querySelectorAll('[role="tablist"] > [role="button"]')];
      expect(screen.container.querySelector('[role="tablist"]')).toBeTruthy();
      expect(tabs.map((tab) => tab.getAttribute('aria-selected'))).toEqual(['false', 'true', 'false']);
      expect(tabs.map((tab) => tab.textContent)).toEqual(['Charts', 'Timeline', 'Connections']);
    } finally {
      await screen.unmount();
    }
  });

  // Ledger 1731. These are the maximum scales seen on the iPhone and Pixel.
  // Native layout is checked on the devices; this guards what reaches Text.
  it.each([3.57, 3.20])('keeps the four Spanish labels scalable and selectable at %sx', async (scale) => {
    textLayout.fontScale = scale;
    const labels = ['Gráficos', 'Mapa de relaciones', 'Cronología', 'Conexiones'];
    const choices = labels.map((label) => ({ key: label, label }));
    const onSelect = vi.fn();
    const draw = (selected: string) => createElement(SectionSwitch<string>, { options: choices, selected, onSelect, testID: 'sections' });
    const screen = await render(draw('Gráficos'));
    try {
      expect(textLayout.labels.map((item) => item.children)).toEqual(labels);
      for (const item of textLayout.labels) {
        expect(item.allowFontScaling).not.toBe(false);
        expect(item.maxFontSizeMultiplier ?? 0).toBe(0);
        expect(item.numberOfLines ?? 0).toBe(0);
        expect(item.adjustsFontSizeToFit).not.toBe(true);
      }
      for (const label of labels) {
        const segment = segmentStyle(label);
        expect(segment).toMatchObject({ flexGrow: 1, width: '0%', minHeight: minimumTouchTarget, minWidth: minimumTouchTarget });
        expect(segment).not.toHaveProperty('height');
        expect(segment).not.toHaveProperty('maxHeight');
      }
      await press(getExposed(screen.container, 'Mapa de relaciones'));
      expect(onSelect).toHaveBeenCalledExactlyOnceWith('Mapa de relaciones');
      await screen.rerender(draw('Mapa de relaciones'));
      const buttons = [...screen.container.querySelectorAll('[role="tablist"] > [role="button"]')];
      expect(buttons.map((item) => item.getAttribute('aria-label'))).toEqual(labels);
      expect(buttons.map((item) => item.getAttribute('aria-selected'))).toEqual(['false', 'true', 'false', 'false']);
    } finally {
      await screen.unmount();
    }
  });

  it('selects another section, and does nothing for the one already selected', async () => {
    const onSelect = vi.fn();
    const screen = await render(createElement(SectionSwitch<Section>, { options, selected: 'charts', onSelect }));
    try {
      await press(getExposed(screen.container, 'Charts'));
      expect(onSelect).not.toHaveBeenCalled();
      await press(getExposed(screen.container, 'Connections between campaigns'));
      expect(onSelect).toHaveBeenCalledExactlyOnceWith('connections');
    } finally {
      await screen.unmount();
    }
  });
});
