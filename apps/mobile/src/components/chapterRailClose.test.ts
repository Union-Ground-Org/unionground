// @vitest-environment jsdom
import { act, createElement as h, type ReactNode } from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { Alert, getExposed, press, render, type } from '../testing/reactNativeStandIn';
import palette from '../theme/palette.json';

const fixture = vi.hoisted(() => ({
  language: 'en',
  waiting: false,
  unconfirmed: false,
  preview: false,
  offices: undefined as string[] | undefined,
  refresh: vi.fn(async () => undefined),
  switchChapter: vi.fn(async () => { throw new Error('campaign unavailable'); }),
  setChapterPinned: vi.fn(async () => { throw new Error('campaign unavailable'); }),
}));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 60, bottom: 34, left: 0, right: 0 }) }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-router', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('../lib/reduceMotion', () => ({ useReduceMotion: () => true }));
vi.mock('../lib/leftWords', () => ({ unsentWordsWait: () => fixture.waiting, unconfirmedMessagesWait: () => fixture.unconfirmed }));
vi.mock('../services/haptics', () => ({ haptics: { select: vi.fn() } }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('./ui', () => import('../testing/uiStandIn'));
vi.mock('./SwipeDownKeyboardDismiss', () => ({ SwipeDownKeyboardDismiss: ({ children }: { children: ReactNode }) => children }));
vi.mock('../state/AppProvider', () => ({ useApp: () => ({
  mode: 'authenticated', memberLanguage: fixture.language, refreshChapterMemberships: fixture.refresh,
  ...(fixture.preview ? { mode: 'preview' } : {}),
  switchChapter: fixture.switchChapter, setChapterPinned: fixture.setChapterPinned,
  chapterMemberships: [
    { chapterID: 'ch-a', name: 'Tamarack North', selected: true, pinned: true, roles: [] },
    { chapterID: 'ch-b', name: 'Tamarack South', selected: false, roles: [], ...(fixture.offices ? { offices: fixture.offices } : {}) },
  ],
}) }));

import { ChapterRail } from './ChapterRail';

describe('Home campaign picker', () => {
  it.each([
    ['en', 'Your campaigns', 'Switching refreshes every role and record for that campaign.', 'Search campaigns', 'Current campaign', 'No matching campaign'],
    ['es', 'Tus campañas', 'Al cambiar se actualizan todos los roles y registros de esa campaña.', 'Buscar campañas', 'Campaña actual', 'No se encontró ninguna campaña'],
  ])('shows the campaign picker and empty search in %s', async (language, title, instructions, placeholder, current, empty) => {
    fixture.language = language;
    const view = await render(h(ChapterRail, { open: true, onClose: vi.fn() }));
    try {
      expect(view.container.textContent).toContain(title);
      expect(view.container.textContent).toContain(instructions);
      expect(view.container.textContent).toContain(current);
      expect(view.container.textContent).toContain('Tamarack North');
      const spanish = language === 'es';
      expect(getExposed(view.container, spanish ? 'Tamarack North, campaña actual' : 'Tamarack North, current campaign').getAttribute('aria-disabled')).toBe('true');
      expect(getExposed(view.container, spanish ? 'Tamarack South, cambiar a esta campaña' : 'Tamarack South, switch campaign').hasAttribute('aria-disabled')).toBe(false);
      expect(getExposed(view.container, spanish ? 'Desfijar Tamarack North' : 'Unpin Tamarack North')).toBeDefined();
      expect(getExposed(view.container, spanish ? 'Fijar Tamarack South' : 'Pin Tamarack South')).toBeDefined();
      const input = view.container.querySelector('input');
      expect(input?.placeholder).toBe(placeholder);
      await type(input!, 'unmatched');
      expect(view.container.textContent).toContain(empty);
      expect(view.container.textContent).not.toContain('Tamarack North');
    } finally {
      await view.unmount();
    }
  });

  it.each([
    ['en', 'We couldn\'t switch to that campaign. Refresh your campaign list and try again.', 'We couldn\'t change the campaign pin. Refresh your campaign list and try again.'],
    ['es', 'No pudimos cambiar a esa campaña. Actualiza la lista de campañas e inténtalo de nuevo.', 'No pudimos cambiar la campaña fijada. Actualiza la lista de campañas e inténtalo de nuevo.'],
  ])('maps switch and pin refusals to honest copy in %s', async (language, switchMessage, pinMessage) => {
    fixture.language = language;
    const view = await render(h(ChapterRail, { open: true, onClose: vi.fn() }));
    try {
      await press(getExposed(view.container, language === 'es' ? 'Tamarack South, cambiar a esta campaña' : 'Tamarack South, switch campaign'));
      expect(view.container.textContent).toContain(switchMessage);
      await press(getExposed(view.container, language === 'es' ? 'Fijar Tamarack South' : 'Pin Tamarack South'));
      expect(view.container.textContent).toContain(pinMessage);
      expect(view.container.textContent).not.toContain('chapter unavailable');
    } finally {
      await view.unmount();
    }
  });

  it.each([['en', 'Worker', 'Secretary · Treasurer'], ['es', 'Trabajador', 'Secretario/a · Tesorero/a']])(
    'names a campaign office instead of calling its holder a worker (%s)', async (language, member, offices) => {
      fixture.language = language; fixture.offices = ['secretary', 'treasurer'];
      const view = await render(h(ChapterRail, { open: true, onClose: vi.fn() }));
      try {
        // The other chapter, where they hold nothing, still says Member.
        // Strip word joiners (\u2060) that Text inserts after "/" in Spanish role names (#15926 / #16289).
        expect([...view.container.querySelectorAll('span')].map((node) => node.textContent?.replaceAll('\u2060', '')).filter((text) => text === member || text === offices)).toEqual([member, offices]);
      } finally {
        await view.unmount();
        fixture.offices = undefined;
      }
    });

  const switches: Record<'en' | 'es', readonly [string, string, string]> = { en: ['Tamarack South, switch campaign', 'Stay', 'Switch'], es: ['Tamarack South, cambiar a esta campaña', 'Quedarme', 'Cambiar'] };
  it.each<['en' | 'es', string, boolean, boolean, string, string]>([
    ['en', 'unsent words', true, false, 'You have words you did not send.', 'If you switch, they are gone.'],
    ['es', 'unsent words', true, false, 'Tienes palabras que no enviaste.', 'Si cambias de campaña, se pierden.'],
    // #16797: a message whose answer never came ends with the open chapter too.
    ['en', 'a message without an answer', false, true, 'We have not confirmed yet that a message of yours was sent.', 'If you switch, this phone no longer keeps it. Check its chat first.'],
    ['es', 'a message without an answer', false, true, 'Aún no hemos confirmado que se envió un mensaje tuyo.', 'Si cambias de campaña, este teléfono ya no lo guarda. Revisa antes la conversación.'],
    ['en', 'both', true, true, 'You have words you did not send.', 'If you switch, they are gone. So is a message we have not confirmed yet.'],
    ['es', 'both', true, true, 'Tienes palabras que no enviaste.', 'Si cambias de campaña, se pierden. También se pierde un mensaje que aún no hemos confirmado.'],
  ])('asks before they are lost with the open campaign (%s, %s)', async (language, _what, waiting, unconfirmed, title, body) => {
    const [row, stay, go] = switches[language];
    fixture.language = language; fixture.waiting = waiting; fixture.unconfirmed = unconfirmed; fixture.switchChapter.mockClear();
    const said: unknown[][] = [];
    const asked = vi.spyOn(Alert, 'alert').mockImplementation((...args: unknown[]) => { said.push(args); });
    const view = await render(h(ChapterRail, { open: true, onClose: vi.fn() }));
    try {
      // The row, then the tile in the narrow rail.
      const tile = [...view.container.querySelectorAll<HTMLElement>('[aria-label]')].find((node) => node.getAttribute('aria-label') === (language === 'es' ? 'Campaña TS' : 'TS campaign'))!;
      for (const control of [getExposed(view.container, row), tile]) {
        said.length = 0; fixture.switchChapter.mockClear();
        await press(control);
        expect(said).toHaveLength(1);
        const [saidTitle, saidBody, buttons] = said[0] as [string, string, { text: string; style?: string; onPress?: () => void }[]];
        expect([saidTitle, saidBody, ...buttons.map((button) => button.text)]).toEqual([title, body, stay, go]);
        expect(buttons[0]).toEqual({ text: stay, style: 'cancel' });
        expect(fixture.switchChapter).not.toHaveBeenCalled();
        await act(async () => { buttons[1]!.onPress!(); });
        expect(fixture.switchChapter.mock.calls).toEqual([['ch-b']]);
      }
      fixture.waiting = false; fixture.unconfirmed = false; said.length = 0; fixture.switchChapter.mockClear();
      await press(getExposed(view.container, row));
      expect(said).toHaveLength(0);
      expect(fixture.switchChapter).toHaveBeenCalledOnce();
    } finally {
      await view.unmount(); asked.mockRestore(); fixture.waiting = false; fixture.unconfirmed = false;
    }
  });

  it('localizes the preview rail chrome in Spanish', async () => {
    fixture.language = 'es'; fixture.preview = true;
    const view = await render(h(ChapterRail, { open: true, onClose: vi.fn() }));
    try {
      expect(view.container.textContent).toContain('Harborview Care United');
      expect(view.container.textContent).toContain('EN LÍNEA AHORA');
      expect(view.container.textContent).toContain('CANALES');
      expect(view.container.textContent?.replaceAll('\u2060', '')).toContain('Las invitaciones las gestiona quien sea Administrador/a de la campaña');
      expect(view.container.textContent).not.toContain('ONLINE NOW');
      expect(view.container.textContent).not.toContain('CHANNELS');
    } finally {
      await view.unmount();
      fixture.preview = false;
    }
  });
});

// A11Y-UG-NATIVE-CHAPTER-RAIL-CLOSE-IGNORES-ASSISTIVE-PRESS-20261111:
// "Close chapter rail" was the full-screen dimmed backdrop. A screen reader
// activates an element at its centre, which the rail panel covers, so an
// assistive press never closed the rail and an iPhone user could not leave it.
// The native geometry and gesture props are pinned in source, as in
// chromeContract.test.ts.
const rail = readFileSync(resolve('src/components/ChapterRail.tsx'), 'utf8');
const pressables = [...rail.matchAll(/<Pressable\b[\s\S]*?>/g)].map(([tag]) => tag);

describe('campaign rail close for assistive technology', () => {
  it('has exactly one control named "Close campaign rail", and it is a real button that closes the rail', () => {
    const closers = pressables.filter((tag) => tag.includes("accessibilityLabel={t('Close campaign rail')}"));
    expect(closers).toHaveLength(1);
    expect(closers[0]).toContain('accessibilityRole="button"');
    expect(closers[0]).toContain('onPress={onClose}');
    expect(closers[0]).toContain('style={styles.closeButton}');
  });

  it('puts that button inside the rail panel, where its centre is on screen and uncovered', () => {
    const panelStart = rail.indexOf('<View style={[styles.panel, { backgroundColor: theme.card }]}>');
    const closeAt = rail.indexOf("accessibilityLabel={t('Close campaign rail')}");
    expect(panelStart).toBeGreaterThan(-1);
    expect(closeAt).toBeGreaterThan(panelStart);
    // It comes before both the live and the preview panel content, so it is
    // the first thing a screen reader reaches in the panel in either mode.
    expect(closeAt).toBeLessThan(rail.indexOf('{live ? (', panelStart));
    // A 48 dp square target (touch-target audit and the native contract).
    expect(rail).toContain("closeButton: { alignSelf: 'flex-end', width: minimumTouchTarget, height: minimumTouchTarget, alignItems: 'center', justifyContent: 'center' },");
  });

  it('leaves the dimmed backdrop as a touch-only way out that screen readers skip', () => {
    const scrim = pressables.find((tag) => tag.includes('styles.scrim'));
    expect(scrim).toBeDefined();
    expect(scrim).toContain('accessible={false}');
    expect(scrim).toContain('importantForAccessibility="no"');
    expect(scrim).toContain('onPress={onClose}');
    expect(scrim).not.toContain('accessibilityLabel');
    expect(scrim).not.toContain('accessibilityRole');
  });

  it('closes with each platform\'s standard dismiss and keeps focus inside the rail while open', () => {
    // Android Back (and the iPhone hardware-keyboard escape) through the Modal.
    expect(rail).toContain('<Modal visible={open} transparent animationType="none" onRequestClose={onClose}>');
    // The VoiceOver escape gesture (two-finger scrub), and no focus behind the rail.
    expect(rail).toContain('<View style={styles.overlay} accessibilityViewIsModal onAccessibilityEscape={onClose}>');
  });
});
