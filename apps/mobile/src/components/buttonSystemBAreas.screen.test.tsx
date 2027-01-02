// @vitest-environment jsdom
// Record #13874, phone areas 12 to 14: an area's signed-in screens draw the
// shared Button in button system B's roles (theme/buttonSystem.ts) under the
// scope its routes set. Read from what the Button renders and hands to its
// pressable surface, and checked against the function map's ids.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, createElement as h, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import palette from '../theme/palette.json';

type Surface = { style: Record<string, unknown>; onPress?: () => void; disabled?: boolean; hint?: string; state?: { disabled?: boolean; busy?: boolean } };
const pressed = vi.hoisted(() => ({ surfaces: new Map<string, Surface>() }));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('react-native-safe-area-context', () => ({ SafeAreaView: 'div', useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock('react-native-screens/experimental', () => ({ ScrollViewMarker: 'div' }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-router', () => ({ useRouter: () => ({ back: () => undefined, replace: () => undefined, canGoBack: () => false }) }));
vi.mock('../services/haptics', () => ({ haptics: { select: async () => undefined } }));
vi.mock('./TopChrome', () => ({ FrostedCapsule: () => null, TopRamp: () => null, withAlpha: (hex: string) => hex }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
// Named first: the pinned Semgrep parser refuses an inline `typeof import()` generic.
type PressableScaleModule = typeof import('./PressableScale');
vi.mock('./PressableScale', async (original) => ({
  ...(await original<PressableScaleModule>()),
  // Records what each Button hands to its pressable surface: the flattened
  // style, the press handler native would call, and the accessibility state.
  PressableScale: ({ style, accessibilityLabel, accessibilityHint, accessibilityState, onPress, disabled, children }: {
    style?: unknown; accessibilityLabel?: string; accessibilityHint?: string; accessibilityState?: Surface['state']; onPress?: () => void; disabled?: boolean; children?: ReactNode;
  }) => {
    const flat = Object.assign({}, ...([style].flat(Infinity) as Record<string, unknown>[]).filter(Boolean));
    pressed.surfaces.set(String(accessibilityLabel), { style: flat, onPress, disabled, hint: accessibilityHint, state: accessibilityState });
    return h('div', { role: 'button', 'aria-label': accessibilityLabel }, children);
  },
}));
const { render } = await import('../testing/reactNativeStandIn');
const { Button } = await import('./ui');
const { button: systemB, SystemBButtons } = await import('../theme/buttonSystem');
const { SignedOutLayoutContext } = await import('../theme/signedOutLayout');
const { FEATURE_KEYS, SYSTEM_B_AREA_FEATURE_KEYS, isSystemBAreaFeatureKey } = await import('../lib/featureCatalog');
const theme = palette['union-ground'];
const style = (label: string) => pressed.surfaces.get(label)!.style;

let unmount: (() => Promise<void>) | null = null;
afterEach(async () => { await unmount?.(); unmount = null; pressed.surfaces.clear(); });

async function draw(scope: boolean | null, ...buttons: ReturnType<typeof h>[]) {
  const body = h('div', null, ...buttons);
  const view = await render(scope === null ? body : h(SystemBButtons, { enabled: scope }, body));
  unmount = () => view.unmount();
  return view.container;
}
const press = () => undefined;
const WAIT = 'Wait for the current action to finish.';

describe('System B in the phone areas', () => {
  it('draws each role from the shared tokens in one 10 shape', async () => {
    await draw(true,
      h(Button, { label: 'Save', onPress: press }),
      h(Button, { label: 'Refresh the issue', variant: 'secondary', onPress: press }),
      h(Button, { label: 'Remove keyword', variant: 'destructive', onPress: press }),
      h(Button, { label: 'Discard notice', variant: 'danger', onPress: press }),
      h(Button, { label: 'Cancel', variant: 'quiet', onPress: press }));
    const expected = { Save: systemB.primary, 'Refresh the issue': systemB.secondary, 'Remove keyword': systemB.destructive, 'Discard notice': systemB.destructiveConfirm };
    for (const [label, role] of Object.entries(expected)) {
      expect(style(label).backgroundColor, label).toBe(role.fill);
      expect(style(label).borderColor, label).toBe(role.edge);
      expect(style(label).borderWidth, label).toBe(systemB.edgeWidth);
      expect(style(label).borderRadius, label).toBe(systemB.radius);
      expect(style(label).minHeight, label).toBe(systemB.minHeight);
    }
    // A secondary never rests on the old tint.
    expect(style('Refresh the issue').backgroundColor).not.toBe(theme.secondary);
    expect(style('Cancel').backgroundColor).toBe('transparent');
    expect(style('Cancel').borderWidth).toBe(0);
  });

  it('writes a disabled button’s reason under it and draws the dashed edge', async () => {
    const container = await draw(true, h(Button, { label: 'Add keyword', variant: 'secondary', disabled: true, disabledReason: 'Type a keyword to add it.', onPress: press }));
    expect(style('Add keyword').borderStyle).toBe(systemB.disabled.edgeStyle);
    expect(style('Add keyword').borderColor).toBe(systemB.disabled.edge);
    expect(style('Add keyword').backgroundColor).toBe(systemB.disabled.fill);
    expect(container.textContent).toContain('Type a keyword to add it.');
  });

  it('keeps the action doing the work in its own fill, and a sibling it holds disabled with the wait', async () => {
    const container = await draw(true,
      h(Button, { label: 'Block', variant: 'danger', busy: true, onPress: press }),
      h(Button, { label: 'Cancel', variant: 'quiet', disabled: true, disabledReason: WAIT, onPress: press }));
    // The working action: its fill, no dashed edge, the busy state, no reason.
    expect(style('Block').backgroundColor).toBe(systemB.destructiveConfirm.fill);
    expect(style('Block').borderStyle).not.toBe('dashed');
    expect(pressed.surfaces.get('Block')!.state).toMatchObject({ disabled: true, busy: true });
    // The sibling: same label, the disabled look and the actual wait under it.
    expect(container.textContent).toContain('Cancel');
    expect(style('Cancel').borderStyle).toBe(systemB.disabled.edgeStyle);
    expect(pressed.surfaces.get('Cancel')!.state).toMatchObject({ disabled: true, busy: false });
    expect(pressed.surfaces.get('Cancel')!.hint).toBe(WAIT);
    expect(container.textContent).toContain(WAIT);
  });

  it('never performs the underlying action when a control with a reason is pressed', async () => {
    const action = vi.fn();
    const container = await draw(true, h(Button, { label: 'Mute channel', disabled: true, disabledReason: WAIT, onPress: action }));
    const surface = pressed.surfaces.get('Mute channel')!;
    // Reachable: no host `disabled`, so the press reaches the Button, which
    // answers with the reason instead of the action.
    expect(surface.disabled).toBeUndefined();
    expect(surface.state?.disabled).toBe(true);
    await act(async () => { surface.onPress?.(); surface.onPress?.(); });
    expect(action).not.toHaveBeenCalled();
    expect(container.textContent).toContain(WAIT);
  });

  it('leaves a choice in its separate treatment', async () => {
    await draw(true,
      h(Button, { label: 'Unassigned', variant: 'secondary', selected: true, onPress: press }),
      h(Button, { label: 'Any committee member', variant: 'secondary', selected: false, onPress: press }));
    expect(style('Unassigned').backgroundColor).toBe(theme.primary);
    expect(style('Any committee member').backgroundColor).toBe(theme.secondary);
    expect(style('Any committee member').borderRadius).not.toBe(systemB.radius);
  });

  it('changes nothing outside the areas', async () => {
    await draw(false, h(Button, { label: 'Off', variant: 'secondary', onPress: press }));
    expect(style('Off').backgroundColor).toBe(theme.secondary);
    await unmount?.(); unmount = null;
    await draw(null, h(Button, { label: 'Outside', variant: 'secondary', onPress: press }));
    expect(style('Outside').backgroundColor).toBe(theme.secondary);
  });

  it('cannot style a control twice where area 11’s per-control opt-in meets the area scope', async () => {
    // Area 11 wraps one Button in the signed-out layout context; under an
    // area route as well, the Button must draw exactly what either draws alone.
    const optIn = (label: string, extra: Record<string, unknown> = {}) =>
      h(SignedOutLayoutContext.Provider, { value: { gutter: 0 } }, h(Button, { label, variant: 'secondary', onPress: press, ...extra }));
    await draw(null, optIn('Alone'), optIn('Alone disabled', { disabled: true, disabledReason: WAIT }));
    const alone = style('Alone'), aloneDisabled = style('Alone disabled');
    await unmount?.(); unmount = null; pressed.surfaces.clear();
    const container = await draw(true, optIn('Alone'), optIn('Alone disabled', { disabled: true, disabledReason: WAIT }));
    expect(style('Alone')).toEqual(alone);
    expect(style('Alone disabled')).toEqual(aloneDisabled);
    expect(container.textContent!.split(WAIT)).toHaveLength(2);
  });
});

// The function map (config/function-map.json) is the one function list (standards 2.18).
const map = JSON.parse(readFileSync(join(__dirname, '../../../../config/function-map.json'), 'utf8')) as {
  functions: { id: string; apps?: { keys?: string[] } }[];
};
const keysOf = (...ids: string[]) => ids.flatMap((id) => map.functions.find((entry) => entry.id === id)?.apps?.keys ?? [])
  .filter((key) => (FEATURE_KEYS as readonly string[]).includes(key)).sort();
const app = (path: string) => readFileSync(join(__dirname, '../../app', path), 'utf8');

describe('area 12: Issues, Forms and Messages', () => {
  it('opens exactly its functions’ feature screens', () => {
    expect([...SYSTEM_B_AREA_FEATURE_KEYS['12']!].sort()).toEqual(keysOf('cases', 'member-support', 'forms', 'messages'));
  });
  it.each(['messages.tsx', 'issue/[id].tsx', 'catch-up.tsx', 'channel/[id].tsx', 'conversation/[id].tsx', 'later.tsx', 'mentions.tsx', 'peer-conversation/[id].tsx', 'task-conversation/[id].tsx'])(
    'wraps the %s route in the Button-only scope', (path) => {
      const source = app(path);
      expect(source).toContain("import { SystemBButtons } from '");
      expect(source).toMatch(/<SystemBButtons>/u);
    });
  it('scopes the feature route by the area keys alone', () => {
    expect(app('feature/[key].tsx')).toContain('<SystemBButtons enabled={isSystemBAreaFeatureKey(key)}>');
    for (const key of ['rewards', 'dues', 'rights', 'campaigns', 'events-desk', 'chapter-notices', 'analytics', 'tasks']) expect(isSystemBAreaFeatureKey(key), key).toBe(false);
  });
});

describe('area 13: Votes, Meetings, One-on-ones and Collective actions', () => {
  it('opens exactly its functions’ feature screens', () => {
    expect([...SYSTEM_B_AREA_FEATURE_KEYS['13']!].sort()).toEqual(keysOf('voting', 'events', 'appointments', 'actions'));
  });
});

describe('area 14: the staff desks and Guide', () => {
  it('opens exactly its functions’ feature screens', () => {
    expect([...SYSTEM_B_AREA_FEATURE_KEYS['14']!].sort()).toEqual(keysOf('steward-desk', 'coordinator-desk', 'coordinator-people', 'regional-rep-desk', 'advisor-desk', 'advisor-regions', 'admin-desk', 'president-desk'));
  });
  it('wraps the Guide route in the Button-only scope', () => {
    const source = app('(tabs)/compass.tsx');
    expect(source).toContain("import { SystemBButtons } from '");
    expect(source).toMatch(/<SystemBButtons>/u);
  });
});
