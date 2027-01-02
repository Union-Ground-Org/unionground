// @vitest-environment jsdom
// #15873: a person with several staff roles opened the app on the member Home
// with no word that a role has to be chosen.
import { createElement as h } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AccessibilityInfo, getExposed, press, render, type Rendered } from '../../testing/reactNativeStandIn';
import type * as Chrome from '../../lib/chrome';
import { resolveTheme } from '../../theme/tokens';

const app = vi.hoisted(() => ({
  sessionRestricted: false, staffRoleChoices: [] as string[], chosenStaffRole: null as string | null,
  chooseStaffRole: vi.fn(), memberLanguage: 'en', dashboard: null, regionalFormats: null,
}));
const scroll = vi.hoisted(() => ({ toTop: vi.fn() }));
vi.mock('../../lib/chrome', async (original) => ({ ...(await original<typeof Chrome>()), requestHomeScrollToTop: scroll.toTop }));
vi.mock('react-native', () => import('../../testing/reactNativeStandIn'));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock('react-native-screens/experimental', () => ({ ScrollViewMarker: () => null }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-router', () => ({ useRouter: () => ({}) }));
vi.mock('../../components/TopChrome', () => ({ TopRamp: () => null }));
vi.mock('../../theme/ThemeProvider', () => ({ useTheme: () => resolveTheme('union-ground', false) }));
vi.mock('../../state/AppProvider', () => ({ useApp: () => app }));
vi.mock('../../services/haptics', () => ({ haptics: { select: vi.fn() } }));
// The real picker is drawn and pressed inside the real Home in
// src/components/homeUnreadMetric.test.ts; here a stand-in shows it was asked for.
vi.mock('../../components/StaffRolePicker', async () => {
  const { Button } = await import('../../components/ui');
  return { StaffRolePicker: ({ asked }: { asked?: boolean }) => h(Button, { label: asked ? 'Picker, already asked' : 'Picker', onPress: () => app.chooseStaffRole('vp') }) };
});
import { ChooseStaffRoleCard } from './ChooseStaffRoleCard';

let view: Rendered | null = null;
const text = () => view!.container.textContent ?? '';
afterEach(async () => {
  await view?.unmount(); view = null;
  Object.assign(app, { sessionRestricted: false, staffRoleChoices: [], chosenStaffRole: null, memberLanguage: 'en' });
  app.chooseStaffRole.mockReset(); scroll.toTop.mockReset(); vi.restoreAllMocks();
});

describe('the role question on Home', () => {
  it.each([
    ['en', 'Choose the role you work as', 'You can switch later under My work.', 'Working as Campaign chair'],
    ['es', 'Elige el rol con el que trabajas', 'Puedes cambiarlo después en Mi trabajo.', 'Trabajando como Presidencia de campaña'],
  ])('asks once, takes the choice, says it aloud, leaves and brings Home back to its top (%s)', async (language, title, later, said) => {
    const announce = vi.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions');
    Object.assign(app, { staffRoleChoices: ['steward', 'vp'], memberLanguage: language });
    view = await render(h(ChooseStaffRoleCard));
    expect(text()).toContain(title);
    expect(text()).toContain(later);
    await press(getExposed(view.container, 'Picker, already asked'));
    expect(app.chooseStaffRole).toHaveBeenCalledExactlyOnceWith('vp');
    expect(scroll.toTop).not.toHaveBeenCalled();
    app.chosenStaffRole = 'vp';
    await view.rerender(h(ChooseStaffRoleCard));
    expect(text()).toBe('');
    expect(scroll.toTop).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(announce).toHaveBeenCalledWith(said, { queue: true }));
  });

  it.each([
    ['one staff role', { staffRoleChoices: [] }],
    ['a role chosen before Home opened', { staffRoleChoices: ['steward', 'vp'], chosenStaffRole: 'vp' }],
    ['a PIN session, whose Home shows no desk', { staffRoleChoices: ['steward', 'vp'], sessionRestricted: true }],
  ])('stays away with %s', async (_, state) => {
    const announce = vi.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions');
    Object.assign(app, state);
    view = await render(h(ChooseStaffRoleCard));
    expect(text()).toBe('');
    await new Promise((resolve) => { setTimeout(resolve, 50); });
    expect(announce).not.toHaveBeenCalled();
    expect(scroll.toTop).not.toHaveBeenCalled();
  });
});
