// @vitest-environment jsdom
// UX-UNIONGROUND-AUDIT-APPS-BUTTON-STYLE-MIXED-20261207 (#12851): the shared
// Button set, read from what the shared Button actually renders. A minor
// action is quiet (no fill, the hairline edge, pine words, only as wide as its
// words); Ask Compass is the pine primary, not a fifth, brighter green fill;
// actions that belong together sit side by side at equal widths.
import { createElement as h, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import palette from '../theme/palette.json';
import { contrastRatio } from '../theme/contrast';

const pressed = vi.hoisted(() => ({ styles: new Map<string, Record<string, unknown>>() }));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('react-native-safe-area-context', () => ({ SafeAreaView: 'div', useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock('react-native-screens/experimental', () => ({ ScrollViewMarker: 'div' }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-router', () => ({ useRouter: () => ({ back: () => undefined, push: () => undefined, replace: () => undefined, canGoBack: () => false }) }));
vi.mock('../lib/useNativeUi', () => ({ useNativeUi: () => ({ t: (text: string) => text }) }));
vi.mock('../services/haptics', () => ({ haptics: { select: async () => undefined } }));
vi.mock('./TopChrome', () => ({ FrostedCapsule: () => null, TopRamp: () => null, withAlpha: (hex: string) => hex }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
// Named first: the pinned Semgrep parser refuses an inline `typeof import()` generic.
type PressableScaleModule = typeof import('./PressableScale');
vi.mock('./PressableScale', async (original) => ({
  ...(await original<PressableScaleModule>()),
  // Records the flattened style each Button hands to its pressable surface.
  PressableScale: ({ style, accessibilityLabel, children }: { style?: unknown; accessibilityLabel?: string; children?: ReactNode }) => {
    const flat = Object.assign({}, ...([style].flat(Infinity) as Record<string, unknown>[]).filter(Boolean));
    pressed.styles.set(String(accessibilityLabel), flat);
    return h('div', { role: 'button', 'aria-label': accessibilityLabel }, children);
  },
}));
const { render } = await import('../testing/reactNativeStandIn');
const { Button, ButtonRow, uiStyles } = await import('./ui');
const { AskCompassButton } = await import('./AskCompassButton');
const { elevation } = await import('../theme/elevation');
const theme = palette['union-ground'];

let unmount: (() => Promise<void>) | null = null;
afterEach(async () => { await unmount?.(); unmount = null; pressed.styles.clear(); });

async function draw(...nodes: ReturnType<typeof h>[]) {
  const view = await render(h('div', null, ...nodes));
  unmount = () => view.unmount();
  return view;
}

describe('the shared Button set (#12851)', () => {
  it('draws a quiet minor action with no fill, the hairline edge and pine words, only as wide as its words', async () => {
    await draw(h(Button, { label: 'Show older notices', variant: 'quiet', onPress: () => undefined }));
    const style = pressed.styles.get('Show older notices')!;
    expect(style.backgroundColor).toBe('transparent');
    expect(style.borderColor).toBe(theme.border);
    expect(style.alignSelf).toBe('flex-start');
    expect(contrastRatio(theme.primary, theme.card)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(theme.primary, theme.background)).toBeGreaterThanOrEqual(4.5);
  });

  it('rests a quiet action flat, so no shadow falls on its words with no fill under them', async () => {
    await draw(h(Button, { label: 'Customize your Pulse', variant: 'quiet', onPress: () => undefined }));
    const style = pressed.styles.get('Customize your Pulse')!;
    expect(style).toMatchObject(elevation.level0);
  });

  it('caps the text growth of every Button in a row, so a long word never breaks inside its share', () => {
    const row = ButtonRow({ children: [h(Button, { key: 'a', label: 'Acknowledge', onPress: () => undefined }), h('span', { key: 'b' }, 'note')] }) as ReturnType<typeof h>;
    const cells = (row.props as { children: ReturnType<typeof h>[] }).children;
    expect((cells[0]!.props as { children: ReturnType<typeof h> }).children.props).toMatchObject({ fitWords: true });
    expect((cells[1]!.props as { children: ReturnType<typeof h> }).children.props).not.toHaveProperty('fitWords');
  });

  it('keeps the shared dashed outline for a disabled quiet action', async () => {
    await draw(h(Button, { label: 'Load more', variant: 'quiet', disabled: true, onPress: () => undefined }));
    const style = pressed.styles.get('Load more')!;
    expect(style.backgroundColor).toBe(theme.card);
    expect(style.borderStyle).toBe('dashed');
  });

  it('draws Ask the Guide as the pine primary, not the brighter Guide green', async () => {
    await draw(h(AskCompassButton));
    const style = pressed.styles.get('Ask the Guide')!;
    expect(style.backgroundColor).toBe(theme.primary);
    expect(style.backgroundColor).not.toBe(theme.compass);
  });

  it('lays actions that belong together side by side at equal widths, skipping an absent one', async () => {
    const view = await draw(h(ButtonRow, { accessibilityRole: 'radiogroup', accessibilityLabel: 'RSVP for Picnic' },
      h(Button, { key: 'going', label: 'Going', onPress: () => undefined }),
      null,
      h(Button, { key: 'not', label: "Can't go", variant: 'secondary', onPress: () => undefined }),
    ));
    expect(view.container.querySelector('[role="radiogroup"]')?.getAttribute('aria-label')).toBe('RSVP for Picnic');
    expect([...view.container.querySelectorAll('[role="button"]')].map((node) => node.getAttribute('aria-label'))).toEqual(['Going', "Can't go"]);
    expect(uiStyles.buttonRow).toMatchObject({ flexDirection: 'row' });
    expect(uiStyles.buttonRowItem).toMatchObject({ flex: 1, flexBasis: 0, minWidth: 0 });
  });

  // #15403: three or more single choices wrap as a grid sized in shares of
  // the pane, so a narrow cover display never breaks a label mid-word.
  it('keeps a group of four choices one named radiogroup in a wrapping grid that fills its pane', async () => {
    const view = await draw(h(ButtonRow, { accessibilityRole: 'radiogroup', accessibilityLabel: 'Status' },
      ...['Pending', 'Reviewing', 'Accepted', 'Rejected'].map((label, index) => h(Button, { key: label, label, selected: index === 0, onPress: () => undefined }))));
    const groups = view.container.querySelectorAll('[role="radiogroup"]');
    expect(groups).toHaveLength(1);
    expect(groups[0]?.getAttribute('aria-label')).toBe('Status');
    expect(groups[0]?.querySelectorAll('[role="button"]')).toHaveLength(4);
    expect(uiStyles.choiceGrid).toMatchObject({ flexDirection: 'row', flexWrap: 'wrap', alignSelf: 'stretch', marginHorizontal: -uiStyles.choiceGridCell.paddingHorizontal });
  });
});
