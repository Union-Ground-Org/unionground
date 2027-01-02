// @vitest-environment jsdom
import { createElement as h, type ComponentType } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { NativeLanguage } from '../lib/nativeUiCopy';
import { focusField, keyboardActionDock, lastRevealedBlock, liftLeavesCovered, resetKeyboardReveal, RevealPage } from '../testing/keyboardRevealStandIn';
import { getExposed, press, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';

const fixture = vi.hoisted(() => ({
  language: 'en' as NativeLanguage,
  session: { user: { id: 'person-a', email: 'member@example.test', factors: [] }, access_token: 'fixture' },
}));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('react-native', async () => (await import('../testing/keyboardRevealStandIn')).reactNativeWithRevealBlocks);
vi.mock('../components/ScreenKeyboardReveal', async () => (await import('../testing/keyboardRevealStandIn')).screenKeyboardRevealStandIn);
vi.mock('../components/ui', async () => (await import('../testing/keyboardRevealStandIn')).uiWithRevealScreen);
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: () => '#123456' }) }));
vi.mock('../components/SupportLink', () => ({ SupportLink: () => null }));
vi.mock('../services/memberSwitches', () => ({ useMemberSwitch: () => true }));
vi.mock('../services/supabase', () => ({
  captureSessionWriter: () => ({ check: async () => 'current' }),
}));
vi.mock('../state/AppProvider', () => ({ useApp: () => ({
  mode: 'authenticated', memberLanguage: fixture.language, session: fixture.session, sessionRestricted: false,
}) }));

import { NativeAccountDeletion } from './NativeAccountDeletion';
import { PasswordChangeCard } from './PasswordChangeCard';

let page: Rendered | null = null;
afterEach(async () => {
  await page?.unmount();
  page = null;
  setPlatform('ios');
  resetKeyboardReveal();
});

describe.each<'ios' | 'android'>(['ios', 'android'])('account forms on %s', (os) => {
  const cases: {
    language: NativeLanguage;
    component: ComponentType;
    open?: string;
    fields: string[];
    action: string;
  }[] = [
    { language: 'en', component: PasswordChangeCard, fields: ['Current password', 'New password', 'Confirm new password'], action: 'Change password' },
    { language: 'es', component: PasswordChangeCard, fields: ['Contraseña actual', 'Nueva contraseña', 'Confirma la nueva contraseña'], action: 'Cambiar la contraseña' },
    { language: 'en', component: NativeAccountDeletion, open: 'Delete my account', fields: ['Your password', 'Type DELETE MY ACCOUNT to confirm'], action: 'Permanently delete my account' },
    { language: 'es', component: NativeAccountDeletion, open: 'Eliminar mi cuenta', fields: ['Contraseña', 'Escribe DELETE MY ACCOUNT para confirmar'], action: 'Eliminar mi cuenta para siempre' },
  ];
  it.each(cases)('reveals and docks $action in $language', async ({ language, component, fields, action, open }) => {
    setPlatform(os);
    fixture.language = language;
    page = await render(h(RevealPage, null, h(component)));
    if (open) await press(getExposed(page.container, open));
    for (const field of fields) {
      const input = getExposed(page.container, field);
      await focusField(input);
      const block = lastRevealedBlock();
      expect(block.contains(input)).toBe(true);
      expect(block.contains(getExposed(page.container, action))).toBe(true);
      await liftLeavesCovered();
      const dock = keyboardActionDock(page.container);
      expect(dock).not.toBeNull();
      expect(getExposed(dock!, action)).toBeTruthy();
    }
  });
});

// #15611: the website's delete screen says the same (hub.lifecycle.deleteRetained).
it.each<[NativeLanguage, string]>([
  ['en', "Your campaign's monthly total of workers who left may include your departure, without your name."],
  ['es', 'El total mensual de trabajadores que se fueron de tu campaña puede incluir tu salida, sin tu nombre.'],
])('says before an account is deleted that the monthly total may include it, in %s', async (language, sentence) => {
  fixture.language = language;
  page = await render(h(RevealPage, null, h(NativeAccountDeletion)));
  expect(page.container.textContent).toContain(sentence);
});
