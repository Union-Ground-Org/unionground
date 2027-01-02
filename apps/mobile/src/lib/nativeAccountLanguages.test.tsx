// @vitest-environment jsdom
// REQ-UNIONGROUND-LANGUAGES-ARE-A-PAIR-NOT-A-LIST-20261122 (#9520), native
// account: the Account language choice and the demo's saved and device
// language read the one list. A stub third language exists only inside this test; the shipped list
// stays English and Spanish.
import { act, createElement as h, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as shipped from '../../../../src/lib/languages.js';

const state = vi.hoisted(() => ({ platform: 'ios', language: 'en', save: vi.fn<(input: { language: string }) => Promise<'current'>>() }));
vi.mock('../../../../src/lib/languages.js', async (original) => {
  const real = (await original()) as typeof shipped;
  const LANGUAGE_NAME_KEYS = Object.freeze({ ...real.LANGUAGE_NAME_KEYS, xx: 'auth.langStub' });
  const SHIPPED_LANGUAGES = Object.freeze(Object.keys(LANGUAGE_NAME_KEYS));
  return {
    ...real,
    LANGUAGE_NAME_KEYS,
    SHIPPED_LANGUAGES,
    LANGUAGE_SELF_NAMES: Object.freeze({ ...real.LANGUAGE_SELF_NAMES, xx: 'Stubbish' }),
    isShippedLanguage: (code: unknown) => real.isShippedLanguage(code, SHIPPED_LANGUAGES),
  };
});
vi.mock('react-native', () => ({ Platform: { get OS() { return state.platform; } }, View: ({ children }: { children?: ReactNode }) => h('div', null, children), StyleSheet: { create: (value: unknown) => value } }));
vi.mock('../state/AppProvider', () => ({ useApp: () => ({
  memberLanguage: state.language,
  dashboard: { member: { id: 'A', firstName: 'Casey', fullName: 'Casey Fixtureperson', language: state.language } },
  saveProfile: state.save,
  captureAccountSessionGuard: () => () => true,
  sampleHat: null,
}) }));
vi.mock('../components/ui', () => {
  const Host = ({ children, testID }: { children?: ReactNode; testID?: string }) => h('div', { 'data-testid': testID }, children);
  return { Card: Host, Body: Host, Heading: Host, Notice: Host,
    Button: ({ label, selected, onPress, testID }: { label: string; selected: boolean; onPress: () => void; testID?: string }) => h('button', { 'aria-pressed': selected, onClick: onPress, 'data-testid': testID }, label) };
});

import { LanguageSettingsCard } from '../components/LanguageSettingsCard';
import { deviceLanguage, storeDemoLanguage } from './storeDemoCopy';
import type { NativeLanguage } from './nativeUiCopy';

let root: Root; let container: HTMLDivElement;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  state.platform = 'ios';
  state.language = 'en';
  state.save.mockReset();
  state.save.mockImplementation(async (input) => { state.language = input.language; return 'current'; });
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

describe('the native account languages come from the one list', () => {
  it('ships exactly English and Spanish, named in themselves, in the list order', async () => {
    const real = await vi.importActual<typeof shipped>('../../../../src/lib/languages.js');
    expect(real.SHIPPED_LANGUAGES).toEqual(['en', 'es']);
    expect(real.LANGUAGE_SELF_NAMES).toEqual({ en: 'English', es: 'Español' });
    expect(Object.keys(real.LANGUAGE_SELF_NAMES)).toEqual(real.SHIPPED_LANGUAGES);
    expect(Object.isFrozen(real.LANGUAGE_SELF_NAMES)).toBe(true);
  });

  it('offers every listed language on Account and saves the one chosen', async () => {
    await act(async () => root.render(h(LanguageSettingsCard)));
    const buttons = Array.from(container.querySelectorAll('button'));
    expect(buttons.map((button) => button.textContent)).toEqual(['English', 'Español', 'Stubbish']);
    // The shipped choices keep the explicit selectors the phone flows tap.
    expect(buttons.slice(0, 2).map((button) => button.dataset.testid)).toEqual(['account-language-en', 'account-language-es']);
    await act(async () => buttons[2]!.click());
    expect(state.save).toHaveBeenCalledWith({ firstName: 'Casey', fullName: 'Casey Fixtureperson', language: 'xx' });
    await act(async () => root.render(h(LanguageSettingsCard)));
    const pressed = Array.from(container.querySelectorAll('button')).filter((button) => button.getAttribute('aria-pressed') === 'true');
    expect(pressed.map((button) => button.textContent)).toEqual(['Stubbish']);
    expect(container.textContent).toContain('Language saved.');
  });

  // A future language gets its own selectors on both phones; English and Spanish keep the literal IDs the flows tap.
  it.each(['ios', 'android'])('gives each listed language its own button and saved-line IDs on %s', async (platform) => {
    state.platform = platform;
    await act(async () => root.render(h(LanguageSettingsCard)));
    const ids = () => Array.from(container.querySelectorAll('button')).map((button) => button.dataset.testid);
    expect(ids()).toEqual(['account-language-en', 'account-language-es', 'account-language-xx']);
    const saved = () => Array.from(container.querySelectorAll<HTMLElement>('[data-testid^="account-language-saved-"]')).map((node) => node.dataset.testid);
    const choices: Array<[number, string]> = [[2, 'xx'], [1, 'es'], [0, 'en']];
    for (const [index, code] of choices) {
      await act(async () => container.querySelectorAll('button')[index]!.click());
      await act(async () => root.render(h(LanguageSettingsCard)));
      expect(saved()).toEqual([`account-language-saved-${code}`]);
      expect(ids()).toEqual(['account-language-en', 'account-language-es', 'account-language-xx']);
    }
  });

  it('keeps a saved listed language and falls back to the device for any other', () => {
    const device = () => 'es' as NativeLanguage;
    expect(storeDemoLanguage('xx', device)).toBe('xx');
    expect(storeDemoLanguage('en', device)).toBe('en');
    for (const saved of ['fr', 'ES', '', null, undefined]) expect(storeDemoLanguage(saved, device)).toBe('es');
  });

  it.each([['xx-YY', 'xx'], ['es-MX', 'es'], ['en-US', 'en'], ['es', 'es'], ['fr-CA', 'en'], ['esu-US', 'en'], ['xxx', 'en']])('reads device locale %s as %s', (locale, expected) => {
    vi.spyOn(Intl, 'DateTimeFormat').mockReturnValue({ resolvedOptions: () => ({ locale }) } as Intl.DateTimeFormat);
    expect(deviceLanguage()).toBe(expected);
  });

  it('reads the device as English when the locale cannot be read', () => {
    vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(() => { throw new Error('no Intl'); });
    expect(deviceLanguage()).toBe('en');
  });
});
