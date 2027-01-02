import { stubSessionWriter } from '../testing/stubSessionWriter';
import { readFileSync } from 'node:fs';
import { fileURLToPath, URL as NodeURL } from 'node:url';
// @vitest-environment jsdom
import { act, createElement as h, type PropsWithChildren } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccessibilityInfo, exposedNames, getExposed, press, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';
import { focusField, keyboardActionDock, lastRevealedBlock, liftLeavesCovered, resetKeyboardReveal, RevealPage } from '../testing/keyboardRevealStandIn';

// BUG-UG-NATIVE-IOS-ACCOUNT-HAS-NO-PHONE-NUMBER-FIELD-20261117 (#9084):
// a member changes their own phone number and who sees it on Account, and the
// save never sends the other details back from an old screen.
const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('react-native', async () => (await import('../testing/keyboardRevealStandIn')).reactNativeWithRevealBlocks);
vi.mock('../components/ScreenKeyboardReveal', async () => (await import('../testing/keyboardRevealStandIn')).screenKeyboardRevealStandIn);
vi.mock('../services/supabase', () => ({ captureSessionWriter: (session: { user?: { id?: string } } | null) => stubSessionWriter(() => ({ rpc: mocks.rpc }), session?.user?.id ?? 'member-a'),  getSupabaseClient: () => ({ rpc: mocks.rpc }) }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => ({ foreground: '#21152C', input: '#FFFFFF', border: '#827486', mutedForeground: '#615568', primary: '#3D2A4F', primaryForeground: '#FFFFFF', destructive: '#9A1B1B', appearance: 'light' }) }));
vi.mock('../components/ui', async () => {
  const { Text, View, Pressable } = await import('../testing/reactNativeStandIn');
  return {
    Card: View, Body: Text, Heading: Text,
    Button: ({ label, onPress, disabled, busy, selected }: { label: string; onPress: () => void; disabled?: boolean; busy?: boolean; selected?: boolean }) => h(Pressable, { accessibilityLabel: label, onPress, disabled: disabled || busy, accessibilityRole: selected === undefined ? 'button' : 'radio', accessibilityState: { disabled: disabled || busy, busy, selected } }),
  };
});

type App = { mode: string; session: { user: { id: string } } | null; sessionRestricted: boolean; memberLanguage: 'en' | 'es'; dashboard: { member: { chapterID: string | null } } | null; sharedDemoVisit: object | null; organizationID?: string; authorizedRoles?: string[]; organizationRoles?: string[]; chapterRoles?: string[] };
let app: App;
vi.mock('../state/AppProvider', () => ({ useApp: () => app }));
import { ProfilePhoneCard } from './ProfilePhoneCard';
import { AppCoverContext, appCover } from '../lib/appCover';
import { NavigationContext } from 'expo-router/build/react-navigation/core/NavigationContext';
import { PROFILE_PHONE_MAX_LENGTH, PROFILE_PHONE_MIN_LENGTH } from '../services/profileDetails';

const savedRow = {
  pronouns: 'they/them', jobTitle: 'Clerk', worksite: 'North office', shift: 'Days', classification: 'Clerk II',
  workplaceOptions: { worksite: ['North office'], shift: ['Days'], classification: ['Clerk II'] },
  phone: '555 0100', detailsVisibility: 'admins', phoneVisibility: 'only_me',
};

let screen: Rendered | null = null;
async function fill(label: string, value: string) {
  const input = getExposed(screen!.container, label);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
function answer(name: string, data: unknown, error: unknown = null) {
  mocks.rpc.mockImplementation(async (called: string) => (called === name ? { data, error } : { data: savedRow, error: null }));
}

beforeEach(() => {
  vi.clearAllMocks();
  app = { mode: 'authenticated', session: { user: { id: 'member-a' } }, sessionRestricted: false, memberLanguage: 'en', dashboard: null, sharedDemoVisit: null };
  mocks.rpc.mockResolvedValue({ data: savedRow, error: null });
});
afterEach(async () => { await screen?.unmount(); screen = null; setPlatform('ios'); });

describe.each(['ios', 'android'] as const)('Account phone number on %s', (os) => {
  it.each<['en' | 'es', string, string, string]>([
    ['en', 'Phone number', 'Save phone number', 'Your phone number was not saved. Try again in a moment.'],
    ['es', 'Número de teléfono', 'Guardar número de teléfono', 'No se guardó tu número de teléfono. Vuelve a intentarlo en un momento.'],
  ])('keeps Save and a save failure with the focused phone field in %s', async (language, fieldLabel, actionLabel, failure) => {
    setPlatform(os);
    app.memberLanguage = language;
    resetKeyboardReveal();
    screen = await render(h(RevealPage, null, h(ProfilePhoneCard)));
    const { container } = screen;
    const field = getExposed(container, fieldLabel);
    await focusField(field);
    expect(lastRevealedBlock().contains(getExposed(container, actionLabel))).toBe(true);
    await liftLeavesCovered();

    const dock = keyboardActionDock(container);
    expect(dock).not.toBeNull();
    expect(exposedNames(container).filter((name) => name === actionLabel)).toEqual([actionLabel]);
    await fill(fieldLabel, '555 0199');
    answer('set_my_profile_details_v2', null, { code: '57014', message: 'statement timeout' });
    await press(getExposed(dock!, actionLabel));
    expect(mocks.rpc).toHaveBeenLastCalledWith('set_my_profile_details_v2', { p_details: {
      phone: '555 0199', expected: { phone: '555 0100', phoneVisibility: 'only_me' },
    } });
    expect(dock?.textContent).toContain(failure);
    expect(field).toHaveProperty('value', '555 0199');
  });

  it.each<['en' | 'es', string, string, string, string]>([
    ['en', 'Phone number', 'Save phone number', 'Me, Admins and campaign officers', 'Nothing was saved.'],
    ['es', 'Número de teléfono', 'Guardar número de teléfono', 'Yo, Administradores/as y dirigentes de la campaña', 'No se guardó nada.'],
  ])('refreshes an unchanged number and refuses stale sharing in %s', async (language, field, save, share, conflict) => {
    setPlatform(os);
    app.memberLanguage = language;
    mocks.rpc.mockResolvedValueOnce({ data: { ...savedRow, phoneVisibility: 'admins' }, error: null });
    screen = await render(h(ProfilePhoneCard));
    const { container } = screen;
    answer('set_my_profile_details_v2', { ...savedRow, phone: '555 0122', shift: 'Nights' });
    await press(getExposed(container, save));
    expect(mocks.rpc).toHaveBeenLastCalledWith('set_my_profile_details_v2', { p_details: { expected: {} } });
    expect(getExposed(container, field)).toHaveProperty('value', '555 0122');
    expect(getExposed(container, share).getAttribute('aria-selected')).toBe('false');
    answer('set_my_profile_details_v2', null, { code: 'PT409', message: 'profile details changed' });
    await press(getExposed(container, share));
    await press(getExposed(container, save));
    expect(mocks.rpc).toHaveBeenLastCalledWith('set_my_profile_details_v2', { p_details: {
      phoneVisibility: 'admins', expected: { phone: '555 0122', phoneVisibility: 'only_me' },
    } });
    expect(container.textContent).toContain(conflict);
    expect(getExposed(container, share).getAttribute('aria-selected')).toBe('true');
  });

  it('changes the phone number and its visibility and keeps every other saved detail', async () => {
    setPlatform(os);
    screen = await render(h(ProfilePhoneCard));
    expect(mocks.rpc).toHaveBeenCalledWith('get_my_profile_details');
    expect((getExposed(screen.container, 'Phone number') as HTMLInputElement).value).toBe('555 0100');
    expect(getExposed(screen.container, 'Only me').getAttribute('aria-selected')).toBe('true');

    const saved = { ...savedRow, phone: '+1 (508) 555-0123', phoneVisibility: 'admins' };
    answer('set_my_profile_details_v2', saved);
    await fill('Phone number', '  +1 (508) 555-0123 ');
    await press(getExposed(screen.container, 'Me, Admins and campaign officers'));
    expect(getExposed(screen.container, 'Me, Admins and campaign officers').getAttribute('aria-selected')).toBe('true');
    await press(getExposed(screen.container, 'Save phone number'));

    expect(mocks.rpc).toHaveBeenCalledWith('set_my_profile_details_v2', {
      p_details: {
        expected: { phone: '555 0100', phoneVisibility: 'only_me' },
        phone: '+1 (508) 555-0123', phoneVisibility: 'admins',
      },
    });
    expect(screen.container.textContent).toContain('Phone number saved.');
    expect((getExposed(screen.container, 'Phone number') as HTMLInputElement).value).toBe('+1 (508) 555-0123');
  });
});

it('sends an explicit clear even without workplace fields', async () => {
  const { shift: _shift, classification: _classification, workplaceOptions: _options, ...older } = savedRow;
  mocks.rpc.mockResolvedValue({ data: older, error: null });
  screen = await render(h(ProfilePhoneCard));
  await fill('Phone number', '   ');
  await press(getExposed(screen.container, 'Save phone number'));
  expect(mocks.rpc).toHaveBeenLastCalledWith('set_my_profile_details_v2', {
    p_details: { phone: null, expected: { phone: '555 0100', phoneVisibility: 'only_me' } },
  });
});

it("names the phone rule only when the server refuses the number's format", async () => {
  screen = await render(h(ProfilePhoneCard));
  answer('set_my_profile_details_v2', null, { code: '22023', message: 'invalid phone number' });
  await fill('Phone number', 'call me');
  await press(getExposed(screen.container, 'Save phone number'));
  expect(screen.container.textContent).toContain('Check it: 7 to 40 characters');

  answer('set_my_profile_details_v2', null, { code: '57014', message: 'canceling statement due to statement timeout' });
  await press(getExposed(screen.container, 'Save phone number'));
  expect(screen.container.textContent).toContain('Your phone number was not saved. Try again in a moment.');
  expect(screen.container.textContent).not.toContain('Check it: 7 to 40 characters');
});

it('offers a retry when the profile cannot be read, and saves nothing', async () => {
  mocks.rpc.mockResolvedValueOnce({ data: null, error: { code: '42501', message: 'authentication required' } });
  screen = await render(h(ProfilePhoneCard));
  expect(screen.container.textContent).toContain('Your phone number could not be loaded.');
  expect(() => getExposed(screen!.container, 'Save phone number')).toThrow();
  await press(getExposed(screen.container, 'Retry'));
  expect((getExposed(screen.container, 'Phone number') as HTMLInputElement).value).toBe('555 0100');
});

it('asks a PIN session to sign in with the password and reads nothing', async () => {
  app.sessionRestricted = true;
  screen = await render(h(ProfilePhoneCard));
  expect(screen.container.textContent).toContain('Sign in with your password to change your phone number.');
  expect(mocks.rpc).not.toHaveBeenCalled();
});

const sharedDemoPhoneCases: Array<[App['memberLanguage'], string, string]> = [
  ['en', 'Demo practice: phone number changes are not saved to your profile.', 'Practice only: kept for this demo visit, and nothing was saved.'],
  ['es', 'Práctica de demostración: los cambios del número de teléfono no se guardan en tu perfil.', 'Solo práctica: se mantiene en esta visita de demostración y no se guardó nada.'],
];
describe.each<'ios' | 'android'>(['ios', 'android'])('profile practice on %s', (platform) => {
  it.each(sharedDemoPhoneCases)('explains the practice boundary before Save and keeps the edit local (%s)', async (language, boundary, notice) => {
    setPlatform(platform);
    app = { ...app, memberLanguage: language };
    screen = await render(h(ProfilePhoneCard));
    expect(screen.container.textContent).not.toContain(boundary);
    await screen.unmount();

    mocks.rpc.mockClear();
    app = { ...app, sharedDemoVisit: {} };
    screen = await render(h(ProfilePhoneCard));
    expect(screen.container.textContent).toContain(boundary);
    expect(screen.container.textContent).not.toContain(notice);
    const fieldLabel = language === 'en' ? 'Phone number' : 'Número de teléfono';
    await fill(fieldLabel, '555 0199');
    await press(getExposed(screen.container, language === 'en' ? 'Save phone number' : 'Guardar número de teléfono'));
    expect(screen.container.textContent).toContain(notice);
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect((getExposed(screen.container, fieldLabel) as HTMLInputElement).value).toBe('555 0199');
  });

  it.each(sharedDemoPhoneCases)('rejects an invalid practice number and lets the worker correct it (%s)', async (language, _boundary, notice) => {
    setPlatform(platform);
    app = { ...app, memberLanguage: language, sharedDemoVisit: {} };
    screen = await render(h(ProfilePhoneCard));
    const fieldLabel = language === 'en' ? 'Phone number' : 'Número de teléfono';
    const actionLabel = language === 'en' ? 'Save phone number' : 'Guardar número de teléfono';
    for (const invalid of ['1', '555x0199']) {
      await fill(fieldLabel, invalid);
      await press(getExposed(screen.container, actionLabel));
      expect(screen.container.textContent).toContain(language === 'en' ? 'Check it: 7 to 40 characters' : 'Revísalo: de 7 a 40 caracteres');
      expect(screen.container.textContent).not.toContain(notice);
      expect(getExposed(screen.container, fieldLabel)).toHaveProperty('value', invalid);
    }
    await fill(fieldLabel, '555.0199');
    await press(getExposed(screen.container, actionLabel));
    expect(screen.container.textContent).toContain(notice);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});

it.each(['anonymous', 'preview', 'mfaRequired'])('draws nothing in %s mode', async (mode) => {
  app.mode = mode;
  screen = await render(h(ProfilePhoneCard));
  expect(screen.container.textContent).toBe('');
  expect(mocks.rpc).not.toHaveBeenCalled();
});

it('speaks Spanish for a Spanish profile', async () => {
  app.memberLanguage = 'es';
  screen = await render(h(ProfilePhoneCard));
  expect(screen.container.textContent).toContain('Número de teléfono');
  expect(getExposed(screen.container, 'Guardar número de teléfono')).toBeTruthy();
  expect(getExposed(screen.container, 'Quién ve tu número de teléfono')).toBeTruthy();
});

// UX-UG-LIMITS-NEVER-STATED-BEFORE-THEY-ARE-TRIPPED-20261122 (#9467,
// M2-5): the save's phone rule is said under the field, and read with the
// field, before any save, not only after the server refuses the number.
const phoneHints: Array<[App['memberLanguage'], string]> = [
  ['en', 'Digits, spaces and + ( ) . - only, 7 to 40 characters.'],
  ['es', 'Solo dígitos, espacios y + ( ) . -, de 7 a 40 caracteres.'],
];
it.each(phoneHints)('states the phone number rule before a save and ties it to the field in %s', async (language: App['memberLanguage'], hint: string) => {
  app = { ...app, memberLanguage: language };
  screen = await render(h(ProfilePhoneCard));
  expect(screen.container.textContent).toContain(hint);
  const field = getExposed(screen.container, language === 'en' ? 'Phone number' : 'Número de teléfono');
  expect(field.getAttribute('aria-description')).toBe(hint);
  const saves: unknown[][] = mocks.rpc.mock.calls.filter((call: unknown[]) => call[0] === 'set_my_profile_details_v2');
  expect(saves).toHaveLength(0);
});

it('states the same rule the server checks a saved phone number against', () => {
  const sql = readFileSync(fileURLToPath(new NodeURL('../../../../supabase/migrations/20261104113000_learning_period_membership_roles_settings.sql', import.meta.url)), 'utf8');
  const rule = sql.match(/char_length\(clean_phone\) not between ([0-9]+) and ([0-9]+) or clean_phone !~ '\^\[([^\]]+)\]\+\$'/);
  expect(rule).not.toBeNull();
  expect([PROFILE_PHONE_MIN_LENGTH, PROFILE_PHONE_MAX_LENGTH]).toEqual([Number(rule?.[1]), Number(rule?.[2])]);
  // Digits, space, and exactly + ( ) . - besides: the characters the hint lists.
  const allowed = rule?.[3] ?? '';
  expect([...allowed.replace('0-9', '').replace('\\-', '-')].sort()).toEqual([' ', '(', ')', '+', '-', '.'].sort());
});

// UX-UNIONGROUND-PHONE-SAVE-RESULTS-NOT-SAID-ALOUD-20261230: the card says what
// became of a save in the shared way (src/lib/spokenResult.ts), once for each
// save on both systems, and draws no live region that could say it again.
type SaveOutcome = 'saved' | 'saveError' | 'phoneError' | 'conflict';
// A refused number is drawn with its rule; aloud it is only the plain outcome.
const plainRefusal = { en: 'The change could not be saved.', es: 'No se pudo guardar el cambio.' };
const spokenOutcomes: Array<[App['memberLanguage'], SaveOutcome, string]> = [
  ['en', 'saved', 'Phone number saved.'],
  ['es', 'saved', 'Número de teléfono guardado.'],
  ['en', 'saveError', 'Your phone number was not saved. Try again in a moment.'],
  ['es', 'saveError', 'No se guardó tu número de teléfono. Vuelve a intentarlo en un momento.'],
  ['en', 'phoneError', 'Your phone number was not saved. Check it: 7 to 40 characters, using digits, spaces and + ( ) . - only.'],
  ['es', 'phoneError', 'No se guardó tu número de teléfono. Revísalo: de 7 a 40 caracteres, solo dígitos, espacios y + ( ) . -.'],
  ['en', 'conflict', 'Your phone number or sharing changed elsewhere. Nothing was saved. Copy your edits, then tap Refresh to review the latest number.'],
  ['es', 'conflict', 'Tu número de teléfono o con quién lo compartes cambió en otro lugar. No se guardó nada. Copia tus cambios y pulsa Actualizar para revisar el número actual.'],
];
const refusals: Record<Exclude<SaveOutcome, 'saved'>, { code: string; message: string }> = {
  saveError: { code: '57014', message: 'statement timeout' },
  phoneError: { code: '22023', message: 'invalid phone number' },
  conflict: { code: 'PT409', message: 'profile details changed' },
};
function heardWords() {
  const heard: string[] = [];
  const queued = vi.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions').mockImplementation((...args: unknown[]) => { heard.push(String(args[0])); });
  const plain = vi.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation((...args: unknown[]) => { heard.push(String(args[0])); });
  return { heard, restore: () => { queued.mockRestore(); plain.mockRestore(); } };
}
// The announcement queue speaks on the next timer.
const spoken = () => act(async () => { await new Promise((resolve) => { setTimeout(resolve, 5); }); });

describe.each<'ios' | 'android'>(['ios', 'android'])('what a screen reader hears after Save on %s', (os) => {
  it.each(spokenOutcomes)('says it once per save: %s, %s', async (language, outcome, words) => {
    setPlatform(os);
    app = { ...app, memberLanguage: language };
    const { heard, restore } = heardWords();
    try {
      screen = await render(h(ProfilePhoneCard));
      const save = language === 'en' ? 'Save phone number' : 'Guardar número de teléfono';
      await fill(language === 'en' ? 'Phone number' : 'Número de teléfono', '555 0199');
      await spoken();
      expect(heard).toEqual([]);
      answer('set_my_profile_details_v2', outcome === 'saved' ? { ...savedRow, phone: '555 0199' } : null, outcome === 'saved' ? null : refusals[outcome]);
      await press(getExposed(screen.container, save));
      await spoken();
      expect(screen.container.textContent).toContain(words);
      const said = outcome === 'phoneError' ? plainRefusal[language] : words;
      expect(heard).toEqual([said]);
      await press(getExposed(screen.container, save));
      await spoken();
      expect(heard).toEqual([said, said]);
    } finally { restore(); }
  });

  it('says the practice sentences of a shared demo visit', async () => {
    setPlatform(os);
    app = { ...app, sharedDemoVisit: {} };
    const { heard, restore } = heardWords();
    try {
      screen = await render(h(ProfilePhoneCard));
      await fill('Phone number', '1');
      await press(getExposed(screen.container, 'Save phone number'));
      await spoken();
      await fill('Phone number', '555 0199');
      await press(getExposed(screen.container, 'Save phone number'));
      await spoken();
      expect(heard).toEqual([
        'The change could not be saved.',
        'Practice only: kept for this demo visit, and nothing was saved.',
      ]);
    } finally { restore(); }
  });

  it('says nothing about a save to the next person on the phone', async () => {
    setPlatform(os);
    const { heard, restore } = heardWords();
    try {
      screen = await render(h(ProfilePhoneCard));
      let finish: (value: { data: unknown; error: null }) => void = () => {};
      mocks.rpc.mockImplementation((called: string) => (called === 'set_my_profile_details_v2'
        ? new Promise((resolve) => { finish = resolve; }) : Promise.resolve({ data: savedRow, error: null })));
      await fill('Phone number', '555 0199');
      await press(getExposed(screen.container, 'Save phone number'));
      app = { ...app, session: { user: { id: 'member-b' } } };
      await screen.rerender(h(ProfilePhoneCard));
      await act(async () => { finish({ data: { ...savedRow, phone: '555 0199' }, error: null }); });
      await spoken();
      expect(heard).toEqual([]);
    } finally { restore(); }
  });
});

// A save may answer after the app's cover rose (a sign-out waits for the server
// with this card still mounted, the lock, the session check), while another page
// is in front, after the role or the language changed.
describe.each<'ios' | 'android'>(['ios', 'android'])('a save that answers late on %s', (os) => {
  type Cover = Partial<Parameters<typeof appCover>[0]>;
  type Page = { front: boolean; listeners: Map<string, () => void> };
  const account = (): Page => ({ front: true, listeners: new Map() });
  const card = (over: Cover = {}, page: Page | null = null) => h(AppCoverContext.Provider, {
    value: appCover({ deletionShown: false, privacyCovered: false, locked: false, signingOut: false, pathname: '/account', ...over }).windows,
  }, page ? h(NavigationContext.Provider, { value: {
    isFocused: () => page.front,
    addListener: (event: string, listener: () => void) => { page.listeners.set(event, listener); return () => { page.listeners.delete(event); }; },
  } as never }, h(ProfilePhoneCard)) : h(ProfilePhoneCard));
  const turn = async (page: Page, front: boolean) => { page.front = front; await act(async () => { page.listeners.get(front ? 'focus' : 'blur')?.(); }); };
  const steward = { organizationID: 'org-1', authorizedRoles: ['steward'], organizationRoles: [], chapterRoles: ['steward'], dashboard: { member: { chapterID: 'chapter-1' } } };
  const admin = { organizationID: 'org-1', authorizedRoles: ['admin'], organizationRoles: ['admin'], chapterRoles: [], dashboard: { member: { chapterID: null } } };
  const covers: Array<[string, Cover]> = [['a sign-out', { signingOut: true }], ['the lock', { locked: true }], ['the session check', { privacyCovered: true }]];
  type Outcome = 'saved' | 'saveError';
  const answers: Array<[Outcome]> = [['saved'], ['saveError']];
  const said = { saved: 'Phone number saved.', saveError: 'Your phone number was not saved. Try again in a moment.' };
  const slowSave = async (person: Partial<App> = steward, page: Page | null = null) => {
    setPlatform(os);
    app = { ...app, ...person };
    screen = await render(card({}, page));
    let finish: (value: { data: unknown; error: unknown }) => void = () => {};
    mocks.rpc.mockImplementation((called: string) => (called === 'set_my_profile_details_v2'
      ? new Promise((resolve) => { finish = resolve; }) : Promise.resolve({ data: savedRow, error: null })));
    await fill('Phone number', '555 0199');
    await press(getExposed(screen.container, 'Save phone number'));
    return async (outcome: Outcome) => {
      await act(async () => { finish(outcome === 'saved' ? { data: { ...savedRow, phone: '555 0199' }, error: null } : { data: null, error: refusals.saveError }); });
    };
  };

  describe.each(covers)('under %s', (_name, over) => {
    it.each(answers)('is not spoken over it when it was %s, and once when the same person has the page back', async (outcome) => {
      const { heard, restore } = heardWords();
      try {
        const finish = await slowSave();
        await screen!.rerender(card(over));
        await finish(outcome); await spoken();
        expect(heard).toEqual([]);
        await screen!.rerender(card()); await spoken();
        await screen!.rerender(card(over)); await screen!.rerender(card()); await spoken();
        expect(heard).toEqual([said[outcome]]);
      } finally { restore(); }
    });
    it.each(answers)('is taken back when it was %s and the cover rises before it is spoken', async (outcome) => {
      const { heard, restore } = heardWords();
      try {
        const finish = await slowSave();
        vi.useFakeTimers();
        await finish(outcome);
        await screen!.rerender(card(over));
        await act(async () => { vi.runAllTimers(); });
        expect(heard).toEqual([]);
      } finally { vi.useRealTimers(); restore(); }
    });
    it.each(answers)('is never spoken to the next person when it was %s', async (outcome) => {
      const { heard, restore } = heardWords();
      try {
        const finish = await slowSave();
        await screen!.rerender(card(over));
        await finish(outcome);
        app = { ...app, session: { user: { id: 'member-b' } } };
        await screen!.rerender(card(over)); await screen!.rerender(card()); await spoken();
        expect(heard).toEqual([]);
      } finally { restore(); }
    });
  });

  it.each(answers)('waits when it was %s behind another page and is spoken once on the way back', async (outcome) => {
    const { heard, restore } = heardWords();
    try {
      const page = account();
      const finish = await slowSave(steward, page);
      await turn(page, false);
      await finish(outcome); await spoken();
      expect(heard).toEqual([]);
      await turn(page, true); await spoken();
      await turn(page, false); await turn(page, true); await spoken();
      expect(heard).toEqual([said[outcome]]);
    } finally { restore(); }
  });

  // An Admin without a chapter has no workspace of their own; the role still counts.
  describe.each<[string, Partial<App>, Partial<App>]>([
    ['a committee member', steward, { authorizedRoles: ['president'], chapterRoles: ['president'] }],
    ['an Admin without a campaign', admin, { authorizedRoles: [], organizationRoles: [] }],
    ['an Admin without a campaign, now of a campaign only', admin, { organizationRoles: [], chapterRoles: ['admin'] }],
  ])('of %s', (_who, person, changed) => {
    it.each(answers)('is not spoken when it was %s after a change of role', async (outcome) => {
      const { heard, restore } = heardWords();
      try {
        const finish = await slowSave(person);
        app = { ...app, ...changed }; await screen!.rerender(card());
        await finish(outcome); await spoken();
        expect(heard).toEqual([]);
        expect(screen!.container.textContent).not.toContain(said[outcome]);
        app = { ...app, ...person }; await screen!.rerender(card()); await spoken();
        expect(heard).toEqual([]);
      } finally { restore(); }
    });
    it.each(answers)('is not spoken when it was %s and the role changes while it waits', async (outcome) => {
      const { heard, restore } = heardWords();
      try {
        const page = account();
        const finish = await slowSave(person, page);
        await turn(page, false);
        await finish(outcome);
        app = { ...app, ...changed }; await screen!.rerender(card({}, page));
        await turn(page, true); await spoken();
        expect(heard).toEqual([]);
      } finally { restore(); }
    });
    it.each(answers)('is spoken once when it was %s after a check that changed nothing', async (outcome) => {
      const { heard, restore } = heardWords();
      try {
        const finish = await slowSave(person);
        // The provider reads the person's facts again; the card stays as it is.
        const before = app;
        app = { ...app, dashboard: null, authorizedRoles: [], organizationRoles: [], chapterRoles: [] };
        await screen!.rerender(card({ privacyCovered: true }));
        await finish(outcome); await spoken();
        expect(heard).toEqual([]);
        app = before; await screen!.rerender(card()); await spoken();
        expect(heard).toEqual([said[outcome]]);
      } finally { restore(); }
    });
  });

  // The field values of an old answer came back over newer ones, without a word.
  describe('and no longer counts', () => {
    const admins = 'Me, Admins and campaign officers';
    const number = () => (getExposed(screen!.container, 'Phone number') as HTMLInputElement).value;
    const shared = () => getExposed(screen!.container, admins).getAttribute('aria-checked') ?? getExposed(screen!.container, admins).getAttribute('aria-selected');
    const readsOf = () => mocks.rpc.mock.calls.filter((call: unknown[]) => call[0] !== 'set_my_profile_details_v2').length;
    const hold = async (first: object = savedRow) => {
      setPlatform(os);
      const server = { row: first };
      app = { ...app, ...steward };
      screen = await render(card());
      let finish: (value: { data: unknown; error: null }) => void = () => {};
      mocks.rpc.mockImplementation((called: string) => (called === 'set_my_profile_details_v2'
        ? new Promise((resolve) => { finish = resolve; }) : Promise.resolve({ data: server.row, error: null })));
      await fill('Phone number', '555 0199');
      await press(getExposed(screen.container, 'Save phone number'));
      return { server, finish: () => act(async () => { finish({ data: { ...savedRow, phone: '555 0199', phoneVisibility: 'only_me' }, error: null }); }) };
    };
    const awayAndBack = async () => {
      const before = app;
      app = { ...app, authorizedRoles: ['coordinator'], chapterRoles: ['coordinator'] }; await screen!.rerender(card());
      app = before; await screen!.rerender(card());
    };

    it('changes neither the number nor who sees it after the role went and came back', async () => {
      const { heard, restore } = heardWords();
      try {
        const { server, finish } = await hold();
        // A second device changes both, and the page reads them when the role is back.
        server.row = { ...savedRow, phone: '555 0777', phoneVisibility: 'admins' };
        await awayAndBack();
        expect([number(), shared()]).toEqual(['555 0777', 'true']);
        await finish(); await spoken();
        expect([number(), shared()]).toEqual(['555 0777', 'true']);
        expect(screen!.container.textContent).not.toContain(said.saved);
        expect(heard).toEqual([]);
        // The card is not left busy: the next save starts from what is stored now.
        await fill('Phone number', '555 0888');
        await press(getExposed(screen!.container, 'Save phone number'));
        expect(mocks.rpc.mock.calls.at(-1)).toEqual(['set_my_profile_details_v2', { p_details: { phone: '555 0888', expected: { phone: '555 0777', phoneVisibility: 'admins' } } }]);
      } finally { restore(); }
    });

    it('has the stored values read again, also when the page read before the save was stored', async () => {
      const { server, finish } = await hold();
      await awayAndBack();
      expect(number()).toBe('555 0100');
      server.row = { ...savedRow, phone: '555 0199' };
      await finish(); await spoken();
      expect(number()).toBe('555 0199');
      expect(screen!.container.textContent).not.toContain(said.saved);
    });

    it('changes nothing after a newer read in the same role', async () => {
      const { server, finish } = await hold();
      server.row = { ...savedRow, phone: '555 0777', phoneVisibility: 'admins' };
      app = { ...app, sessionRestricted: true }; await screen!.rerender(card());
      app = { ...app, sessionRestricted: false }; await screen!.rerender(card());
      expect([number(), shared()]).toEqual(['555 0777', 'true']);
      await finish(); await spoken();
      expect([number(), shared()]).toEqual(['555 0777', 'true']);
    });

    it('reads nothing for the next person and leaves what they typed', async () => {
      const { finish } = await hold();
      app = { ...app, session: { user: { id: 'member-b' } } }; await screen!.rerender(card());
      await fill('Phone number', '555 0333');
      const before = readsOf();
      await finish(); await spoken();
      expect([number(), readsOf()]).toEqual(['555 0333', before]);
    });
  });

  it.each(answers)('is not spoken when it was %s and the card asks for the password by then', async (outcome) => {
    const { heard, restore } = heardWords();
    try {
      const finish = await slowSave();
      app = { ...app, sessionRestricted: true }; await screen!.rerender(card());
      await finish(outcome); await spoken();
      expect(screen!.container.textContent).toContain('Sign in with your password to change your phone number.');
      expect(screen!.container.textContent).not.toContain(said[outcome]);
      expect(heard).toEqual([]);
    } finally { restore(); }
  });

  it('is spoken in the language the card shows by then, and not again when that changes', async () => {
    const { heard, restore } = heardWords();
    try {
      const finish = await slowSave();
      app = { ...app, memberLanguage: 'es' }; await screen!.rerender(card());
      await finish('saved'); await spoken();
      expect(screen!.container.textContent).toContain('Número de teléfono guardado.');
      expect(heard).toEqual(['Número de teléfono guardado.']);
      app = { ...app, memberLanguage: 'en' }; await screen!.rerender(card()); await spoken();
      expect(screen!.container.textContent).toContain('Phone number saved.');
      expect(heard).toEqual(['Número de teléfono guardado.']);
    } finally { restore(); }
  });

  it('is spoken in the new language when that changes while it waits', async () => {
    const { heard, restore } = heardWords();
    try {
      const finish = await slowSave();
      await screen!.rerender(card({ locked: true }));
      await finish('saveError'); await spoken();
      app = { ...app, memberLanguage: 'es' };
      await screen!.rerender(card({ locked: true })); await screen!.rerender(card()); await spoken();
      expect(heard).toEqual(['No se guardó tu número de teléfono. Vuelve a intentarlo en un momento.']);
    } finally { restore(); }
  });
});

it('draws the result of a save without a live region', () => {
  const source = readFileSync(fileURLToPath(new NodeURL('./ProfilePhoneCard.tsx', import.meta.url)), 'utf8');
  const feedback = source.slice(source.indexOf('const feedback ='), source.indexOf('// #9467 M2-5'));
  expect(feedback).toContain('{message}');
  expect(feedback).not.toContain('accessibilityLiveRegion');
});
