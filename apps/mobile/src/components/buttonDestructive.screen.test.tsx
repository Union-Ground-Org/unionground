// @vitest-environment jsdom
// UX-UNIONGROUND-AUDIT-APPS-DESTRUCTIVE-NOT-MARKED-20261207 (#12821): the one
// destructive Button style, read from what the shared Button actually renders
// (#12950: no source-text checks). It is quiet but marked: the card
// fill, destructive words and a destructive edge. Disabled, it takes the one
// empty dashed outline every disabled button shares (#12816), so it no longer
// reads as a filled control (android-admin-014: Revoke membership and Remove
// role looked exactly like the filled Grant while nothing was selected).
import { createElement as h, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import palette from '../theme/palette.json';
import { button } from '../theme/buttonSystem';

const pressed = vi.hoisted(() => ({ styles: new Map<string, Record<string, unknown>>() }));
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
  // Records the flattened style each Button hands to its pressable surface.
  PressableScale: ({ style, accessibilityLabel, accessibilityHint, onPress, children }: {
    style?: unknown; accessibilityLabel?: string; accessibilityHint?: string; onPress?: () => void; children?: ReactNode;
  }) => {
    const flat = Object.assign({}, ...([style].flat(Infinity) as Record<string, unknown>[]).filter(Boolean));
    pressed.styles.set(String(accessibilityLabel), flat);
    return h('div', { role: 'button', 'aria-label': accessibilityLabel, 'aria-description': accessibilityHint, onClick: onPress }, children);
  },
}));
const { getExposed, press, render } = await import('../testing/reactNativeStandIn');
const { Button } = await import('./ui');
const { HomeAccountButton } = await import('../features/HomeAccountButton');
const theme = palette['union-ground'];

let unmount: (() => Promise<void>) | null = null;
afterEach(async () => { await unmount?.(); unmount = null; pressed.styles.clear(); });

async function draw(...buttons: ReturnType<typeof h>[]) {
  const view = await render(h('div', null, ...buttons));
  unmount = () => view.unmount();
}

describe('the destructive Button style', () => {
  it.each([['Cancel', 'Signing out…'], ['Cancelar', 'Cerrando sesión…']])('explains a held %s without invoking it', async (label, reason) => {
    const onPress = vi.fn();
    const view = await render(h(HomeAccountButton, { label, variant: 'quiet', disabled: true, disabledReason: reason, onPress }));
    unmount = () => view.unmount();
    const action = getExposed(view.container, label);
    expect(action.getAttribute('aria-description')).toBe(reason);
    expect(action.nextElementSibling?.textContent).toBe(reason);
    expect(pressed.styles.get(label)).toMatchObject({ borderStyle: 'dashed', borderColor: button.disabled.edge });
    await press(action);
    expect(onPress).not.toHaveBeenCalled();
  });

  // #17019: where a keyboard must find the reason, it stands under the shared Button from the start.
  it('shows a standing reason once, before and after a press, and none on a busy or ready button', async () => {
    const reason = 'Escribe un comentario primero.';
    const element = (state: { disabled?: boolean; busy?: boolean }) => h('div', null,
      h(Button, { label: 'Publicar comentario', disabledReason: reason, disabledReasonInline: 'always', onPress: vi.fn(), ...state }),
      h(Button, { label: 'Otra', disabled: true, disabledReason: 'Espera.', onPress: vi.fn() }));
    const view = await render(element({ disabled: true }));
    unmount = () => view.unmount();
    const under = () => getExposed(view.container, 'Publicar comentario').nextElementSibling;
    expect(under()?.textContent).toBe(reason);
    expect(view.container.textContent).not.toContain('Espera.');
    await press(getExposed(view.container, 'Publicar comentario'));
    expect((view.container.textContent ?? '').split(reason)).toHaveLength(2);
    await view.rerender(element({ disabled: true, busy: true }));
    expect(view.container.textContent).not.toContain(reason);
    await view.rerender(element({}));
    expect(view.container.textContent).not.toContain(reason);
  });

  it('shows the blocked reason before a press and limits System B to Home and Account actions', async () => {
    const reason = 'Escribe DELETE MY ACCOUNT para confirmar.';
    const view = await render(h('div', null,
      h(HomeAccountButton, { label: 'Eliminar mi cuenta', variant: 'destructive', onPress: vi.fn() }),
      h(HomeAccountButton, { label: 'Confirmar', variant: 'danger', disabled: true, disabledReason: reason, onPress: vi.fn() }),
      h(Button, { label: 'Other area', variant: 'destructive', onPress: vi.fn() }),
    ));
    unmount = () => view.unmount();
    expect(pressed.styles.get('Eliminar mi cuenta')).toMatchObject({
      backgroundColor: button.destructive.fill, borderColor: button.destructive.edge,
      borderWidth: button.edgeWidth, borderRadius: button.radius,
    });
    expect(pressed.styles.get('Confirmar')).toMatchObject({
      borderStyle: 'dashed', borderColor: button.disabled.edge, backgroundColor: button.disabled.fill,
    });
    expect(view.container.textContent).toContain(reason);
    expect(pressed.styles.get('Other area')?.borderWidth).toBe(1);
  });

  it('is the card fill with a destructive edge, never a filled control', async () => {
    await draw(h(Button, { label: 'Revoke membership', variant: 'destructive', onPress: () => undefined }));
    const style = pressed.styles.get('Revoke membership')!;
    expect(style.backgroundColor).toBe(theme.card);
    expect(style.borderColor).toBe(theme.destructive);
    expect(style.borderWidth).toBe(1);
  });

  it('takes the shared empty dashed outline while disabled, never a filled slab', async () => {
    await draw(
      h(Button, { label: 'Grant membership', disabled: true, onPress: () => undefined }),
      h(Button, { label: 'Revoke membership', variant: 'destructive', disabled: true, onPress: () => undefined }),
    );
    const grant = pressed.styles.get('Grant membership')!;
    const revoke = pressed.styles.get('Revoke membership')!;
    for (const style of [grant, revoke]) {
      expect(style.backgroundColor).toBe(theme.card);
      expect(style.borderStyle).toBe('dashed');
      expect(style.borderColor).toBe(theme.quietForeground);
      expect(style.borderWidth).toBe(1);
    }
  });
});

// #13762, seen on an Android release build: a choice's shadow turned into a
// square once it was chosen, because its hairline's width was left out instead
// of set to none. Android then reads the width as not-a-number.
it('names an edge width for every look, so a chosen pill keeps a round shadow on Android', async () => {
  await draw(
    h(Button, { label: 'Open', variant: 'secondary', selected: false, onPress: vi.fn() }),
    h(Button, { label: 'Closed', variant: 'secondary', selected: true, onPress: vi.fn() }),
    h(Button, { label: 'Save', onPress: vi.fn() }),
  );
  expect(pressed.styles.get('Open')?.borderWidth).toBeGreaterThan(0);
  expect(pressed.styles.get('Closed')).toMatchObject({ borderWidth: 0 });
  expect(pressed.styles.get('Save')).toMatchObject({ borderWidth: 0 });
});
