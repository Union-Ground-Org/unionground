// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, createElement as h, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { NativeLanguage } from '../lib/nativeUiCopy';
import { workplaceIssueWords } from '../lib/workplaceIssuesCopy';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { exposedNames, getExposed, press, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';
import palette from '../theme/palette.json';

// UX-UG-NATIVE-TITLE-BESIDE-BACK-CONTROL-20261115: a pushed screen's
// title sits on one row beside the back control, on iPhone (the frosted circle)
// and Android (the arrow). It is painted once, read before Back, and the
// scene's own heading with the same words is not drawn again.
const port = vi.hoisted(() => ({
  back: vi.fn(),
  replace: vi.fn(),
  canGoBack: true,
  fontScale: 1,
  // null keeps the stand-in's 390pt window.
  width: null as number | null,
  theme: 'union-ground' as keyof typeof palette,
  // The page's scroll handler and each text's layout handler, so
  // a test can drive what the stand-in never fires.
  onScroll: null as null | ((event: { nativeEvent: { contentOffset: { y: number } } }) => void),
  textLayouts: new Map<string, (event: { nativeEvent: { layout: { height: number } } }) => void>(),
}));
// The shared stand-in drops styles, so this file wraps the hosts the row and
// the page are made of: each records its flattened style (and a scroll view
// its content style) on a plain wrapper, where the tests read the row's real
// position and type size.
vi.mock('react-native', async () => {
  const rn = await import('../testing/reactNativeStandIn');
  type Styled = { style?: unknown; contentContainerStyle?: unknown; onScroll?: unknown; onLayout?: unknown; numberOfLines?: number; ellipsizeMode?: string; children?: unknown };
  const styled = <P extends object>(Base: (props: P) => ReturnType<typeof h>) => (props: P & Styled) => {
    if (props.contentContainerStyle !== undefined) {
      port.onScroll = typeof props.onScroll === 'function' ? props.onScroll as typeof port.onScroll : null;
    }
    if (typeof props.onLayout === 'function' && typeof props.children === 'string') port.textLayouts.set(props.children, props.onLayout as never);
    return h('div', {
      'data-lines': props.numberOfLines,
      'data-ellipsize': props.ellipsizeMode,
      'data-style': JSON.stringify(rn.StyleSheet.flatten(props.style) ?? {}),
      'data-content-style': props.contentContainerStyle === undefined ? undefined : JSON.stringify(rn.StyleSheet.flatten(props.contentContainerStyle)),
    }, h(Base, props));
  };
  const View = styled(rn.View);
  const Text = styled(rn.Text);
  const ScrollView = styled(rn.ScrollView);
  return {
    ...rn,
    View, Text, ScrollView,
    Animated: { ...rn.Animated, View, Text, ScrollView },
    useWindowDimensions: () => ({ ...rn.Dimensions.get(), ...(port.width === null ? {} : { width: port.width }), fontScale: port.fontScale }),
  };
});
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 62, bottom: 34, left: 0, right: 0 }),
  SafeAreaView: ({ children }: { children?: ReactNode }) => h('div', null, children),
}));
vi.mock('react-native-screens/experimental', () => ({ ScrollViewMarker: ({ children }: { children?: ReactNode }) => h('div', null, children) }));
vi.mock('expo-router', () => ({ useRouter: () => ({ back: port.back, replace: port.replace, canGoBack: () => port.canGoBack }), useIsFocused: () => true }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: ({ name }: { name: string }) => h('i', { 'data-icon': name }) }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette[port.theme] }));
vi.mock('../services/haptics', () => ({ haptics: { select: async () => undefined } }));
vi.mock('./TopChrome', () => ({
  FrostedCapsule: ({ children }: { children?: ReactNode }) => h('div', { 'data-testid': 'frosted-circle' }, children),
  TopRamp: () => null,
  withAlpha: (hex: string) => hex,
}));

const { PinnedHeaderScreen } = await import('./PinnedHeader');
const { OutsidePinnedHeader } = await import('./pinnedHeaderContext');
const { Heading, Screen, StatusPill } = await import('./ui');
const { PinnedHeaderTitle } = await import('./PinnedHeaderTitle');
const { CompactRolePillProvider, compactRolePillShown, useHoldDemoPill } = await import('../lib/trailingControl');

// Stands in for the DEMO role switcher on screen (HatSwitcher holds the same
// store while a role is worn; hatSwitcherAccessibility.test.ts pins that).
function WornRole() {
  useHoldDemoPill(true);
  return null;
}

let screen: Rendered | null = null;
afterEach(async () => {
  await screen?.unmount();
  screen = null;
  setPlatform('ios');
  port.back.mockReset();
  port.replace.mockReset();
  port.canGoBack = true;
  port.fontScale = 1;
  port.width = null;
  port.theme = 'union-ground';
});

type Style = Record<string, unknown>;
const styleOf = (element: Element | null | undefined): Style => JSON.parse(element?.getAttribute('data-style') ?? '{}') as Style;

describe.each([1, 3.571])('tab viewport at text scale %s (K9)', (fontScale) => {
  it.each([false, true])('keeps the iPhone feed full-edge with its top inset in padding, Home=%s', async (home) => {
    port.fontScale = fontScale;
    screen = await render(h(Screen, { tabRoot: true, scrollsTopChrome: home }, h(Heading, null, 'Home')));
    const scroll = screen.container.querySelector('[data-content-style]');
    const viewport = styleOf(scroll);
    const content = JSON.parse(scroll!.getAttribute('data-content-style')!) as { paddingTop: number };
    expect(viewport).toEqual({ marginBottom: 0 });
    expect(content.paddingTop).toBe(90);
  });

  it('retains the Android host-owned scene insets', async () => {
    port.fontScale = fontScale;
    setPlatform('android');
    screen = await render(h(Screen, { tabRoot: true }, h(Heading, null, 'Work')));
    const scroll = screen.container.querySelector('[data-content-style]');
    expect(styleOf(scroll)).toEqual({ marginBottom: 0 });
    expect(JSON.parse(scroll!.getAttribute('data-content-style')!)).toMatchObject({ paddingTop: 90 });
  });
});

// The painted title's own style, and the style of the row that places it.
function paintedTitle(container: Element, words: string): { text: Style; row: Style } {
  const span = [...container.querySelectorAll('span')].find((node) => node.textContent === words && node.closest('[aria-hidden="true"]'));
  const textHost = span?.parentElement;
  const rowHost = textHost?.parentElement?.parentElement;
  return { text: styleOf(textHost), row: styleOf(rowHost) };
}

function paintedCount(container: Element, words: string): number {
  return [...container.querySelectorAll('span')].filter((span) => span.textContent === words).length;
}

describe.each<'ios' | 'android'>(['ios', 'android'])('the title row on %s', (os) => {
  it('paints the screen name once, beside Back, and reads it before Back', async () => {
    setPlatform(os);
    screen = await render(h(PinnedHeaderScreen, { language: 'en', screenName: 'Account' },
      h(Screen, null, h(Heading, null, 'Account'), h(Heading, { level: 2 }, 'Profile'))));
    const { container } = screen;
    // The scene's own "Account" heading is gone; the row's copy is the one painted.
    expect(paintedCount(container, 'Account')).toBe(1);
    const painted = [...container.querySelectorAll('span')].find((span) => span.textContent === 'Account');
    expect(painted?.closest('[aria-hidden="true"]')).not.toBeNull();
    // Inside the row the name comes before Back (the scene sits below the row
    // on screen; the frame order across them is pinned in voiceoverQ19).
    const names = exposedNames(container);
    expect(names.filter((name) => name === 'Account')).toHaveLength(1);
    expect(names.indexOf('Account')).toBe(names.indexOf('Back') - 1);
    expect(names).toContain('Profile');
    expect(getExposed(container, 'Account').getAttribute('role')).toBe('header');
    // The platform's own glyph, the chevron on iPhone and the arrow on
    // Android, each on its own capsule: nothing is drawn behind the row, so a
    // bare arrow would sit on scrolled text (#9607 unit 2).
    expect(container.querySelector('[data-testid="frosted-circle"] [data-icon]')?.getAttribute('data-icon')).toBe(os === 'ios' ? 'chevron-back' : 'arrow-back');
  });

  it('keeps Back working, and goes Home when there is nothing to go back to', async () => {
    setPlatform(os);
    screen = await render(h(PinnedHeaderScreen, { language: 'en', title: 'Saved guides and notes' }, h(Screen, null)));
    await press(getExposed(screen.container, 'Back'));
    expect(port.back).toHaveBeenCalledTimes(1);
    await screen.unmount();
    port.canGoBack = false;
    screen = await render(h(PinnedHeaderScreen, { language: 'en', title: 'Saved guides and notes' }, h(Screen, null)));
    await press(getExposed(screen.container, 'Home'));
    expect(port.replace).toHaveBeenCalledWith('/(tabs)/home');
  });

  it('keeps a scene heading whose words differ from the name', async () => {
    setPlatform(os);
    screen = await render(h(PinnedHeaderScreen, { language: 'en', screenName: 'Campaign' },
      h(Screen, null, h(Heading, null, 'North Fork campaign'))));
    expect(paintedCount(screen.container, 'Campaign')).toBe(1);
    const names = exposedNames(screen.container);
    expect(names.indexOf('Campaign')).toBe(names.indexOf('Back') - 1);
    expect(names).toContain('North Fork campaign');
  });

  it('exposes the route test ID on the same node as the accessible heading', async () => {
    setPlatform(os);
    screen = await render(h(PinnedHeaderScreen, { language: 'en', screenName: 'Capítulos', headingTestID: 'public-directory' },
      h(Screen, null, h(Heading, null, 'Encuentra una campaña'))));
    const heading = getExposed(screen.container, 'Capítulos');
    expect(heading.getAttribute('data-testid')).toBe('public-directory');
    expect(screen.container.querySelectorAll('[data-testid="public-directory"]')).toHaveLength(1);
  });
});

// The numbers the row must keep, written out rather than read back from
// chromeGeometry, so a drifted constant or a row drawn at x=0 fails here
// (#8944: both mutations survived the first tests).
describe('where the row draws the title', () => {
  // useSafeAreaInsets reports a 62pt top inset (iPhone 17).
  it('starts the title just past the 48pt back target and stops clear of the hat column', async () => {
    screen = await render(h(PinnedHeaderScreen, { language: 'en', title: 'Account' }, h(Screen, null)));
    const { row, text } = paintedTitle(screen.container, 'Account');
    expect(row).toMatchObject({ position: 'absolute', left: 53, right: 68, top: 53 });
    expect(text).toMatchObject({ fontSize: 22, lineHeight: 28, fontWeight: '800' });
  });

  it('starts at the page gutter on a screen with no back control', async () => {
    screen = await render(h(PinnedHeaderScreen, { language: 'en', title: 'Account', onBack: null }, h(Screen, null)));
    expect(paintedTitle(screen.container, 'Account').row).toMatchObject({ left: 16, right: 68 });
    expect(screen.container.querySelector('[aria-label="Back"]')).toBeNull();
  });

  it('stops growing at 1.6 times, font and line together: 35.2 on 44.8 at font scale 2', async () => {
    port.fontScale = 2;
    screen = await render(h(PinnedHeaderScreen, { language: 'en', title: 'Account' }, h(Screen, null)));
    const { text } = paintedTitle(screen.container, 'Account');
    expect(text.fontSize).toBeCloseTo(35.2, 5);
    expect(text.lineHeight).toBeCloseTo(44.8, 5);
  });

  it('paints nothing behind the row, puts the title in the page, and starts the page 48pt below the safe area, at the back band', async () => {
    // No canvas backing behind the row; the title is the first thing in the
    // page's scroll content, so it scrolls away with the page.
    screen = await render(h(PinnedHeaderScreen, { language: 'en', title: 'Account' }, h(Screen, null)));
    // The pinned row and Back's touch target both let the page show through.
    const pageFills = [...screen.container.querySelectorAll('[data-style]')]
      .filter((node) => { const style = styleOf(node); return style.backgroundColor === palette['union-ground'].background && style.top === 0; });
    expect(pageFills).toHaveLength(0);
    const page = screen.container.querySelector('[data-content-style]');
    expect(JSON.parse(page?.getAttribute('data-content-style') ?? '{}')).toMatchObject({ paddingTop: 62 + 48 });
    const title = [...screen.container.querySelectorAll('span')].find((span) => span.textContent === 'Account');
    expect(title && page?.contains(title)).toBe(true);
    // The row itself only frames the back control's tap band: 53 + 48 + 9.
    const frame = [...screen.container.querySelectorAll('[data-style]')].map(styleOf)
      .find((style) => style.position === 'absolute' && style.zIndex === 30);
    expect(frame).toMatchObject({ top: 0, height: 110 });
  });

  it('draws the title only for a pushed screen, and reports its height to the row', async () => {
    screen = await render(h('div', null, h(PinnedHeaderTitle, { chrome: null })));
    expect(screen.container.querySelectorAll('span')).toHaveLength(0);
    await screen.unmount();
    const heights: number[] = [];
    port.textLayouts.clear();
    screen = await render(h(PinnedHeaderTitle, { chrome: { contentInset: 126, title: 'Saved guides and notes', hasBack: false, onTitleLayout: (height: number) => heights.push(height) } }));
    expect(paintedTitle(screen.container, 'Saved guides and notes').row).toMatchObject({ position: 'absolute', left: 16, right: 68, top: 53 });
    // The measured height goes to the row, which moves the content start line.
    port.textLayouts.get('Saved guides and notes')?.({ nativeEvent: { layout: { height: 56 } } });
    expect(heights).toEqual([56]);
  });

  it('moves the page down when the painted title takes two lines at the largest size', async () => {
    port.textLayouts.clear();
    screen = await render(h(PinnedHeaderScreen, { language: 'en', title: 'Saved guides and notes' }, h(Screen, null)));
    const page = () => JSON.parse(screen!.container.querySelector('[data-content-style]')?.getAttribute('data-content-style') ?? '{}') as { paddingTop: number };
    // One line: the back band's bottom (62 + 48), 29pt under the title (#13103).
    expect(page().paddingTop).toBe(62 + 48);
    // Two lines at the 1.6 cap: 53 + 89.6 + 16.
    await act(async () => { port.textLayouts.get('Saved guides and notes')?.({ nativeEvent: { layout: { height: 89.6 } } }); });
    expect(page().paddingTop).toBeCloseTo(53 + 89.6 + 16, 5);
  });

  it.each<['ios' | 'android', NativeLanguage, string]>([
    ['android', 'es', 'Atrás'],
    ['ios', 'en', 'Back'],
  ])('keeps the status below a two-line worksite issue replacing a two-line placeholder on %s (%s, #15752)', async (os, language, back) => {
    setPlatform(os);
    port.fontScale = 2;
    port.textLayouts.clear();
    const loading = workplaceIssueWords(language, 'title');
    const title = 'Broken door in bay 3';
    const label = workplaceIssueWords(language, 'status.open');
    const page = (name: string) => h(PinnedHeaderScreen, { title: name, language },
      h(Screen, null, name === title ? h(Heading, null, title) : null, name === title ? h(StatusPill, { label }) : null));
    const measure = async (name: string) => {
      await act(async () => { port.textLayouts.get(name)?.({ nativeEvent: { layout: { height: 89.6 } } }); });
    };
    screen = await render(page(loading));
    const { container } = screen;
    await measure(loading);
    const previous = container.querySelector('[aria-hidden="true"] span');
    expect(previous?.textContent).toBe(loading);
    await screen.rerender(page(title));
    // Native layout reports a mount or a changed frame, not new words in
    // the same two-line frame. Do not supply a second event on a reused node.
    if (!previous?.isConnected) await measure(title);
    const content = JSON.parse(container.querySelector('[data-content-style]')!.getAttribute('data-content-style')!) as { paddingTop: number };
    expect(content.paddingTop).toBeCloseTo(53 + 89.6 + 16, 5);
    expect(container.textContent).toContain(label);
    expect(paintedCount(container, title)).toBe(1);
    const names = exposedNames(container);
    expect(names.filter((name) => name === title)).toHaveLength(1);
    expect(names.indexOf(title)).toBe(names.indexOf(back) - 1);
  });

  it.each<'ios' | 'android'>(['ios', 'android'])('shows a wholeTitle in full without ellipsis and fits long words at the largest size on %s (#15973)', async (os) => {
    setPlatform(os);
    port.fontScale = 3.571;
    port.textLayouts.clear();
    const title = 'Tus representantes electos';
    screen = await render(h(PinnedHeaderScreen, { language: 'es', screenName: title, wholeTitle: true }, h(Screen, null)));
    const span = [...screen.container.querySelectorAll('span')].find((node) => node.textContent === title && node.closest('[aria-hidden="true"]'));
    const textHost = span?.parentElement;
    expect(textHost?.getAttribute('data-lines')).toBeNull();
    expect(textHost?.getAttribute('data-ellipsize')).toBeNull();
    // "representantes" is fitted below 35.2pt so it never clips mid-word on a 390pt screen (269pt row).
    expect(styleOf(textHost).fontSize as number).toBeLessThan(35.2);
    expect(styleOf(textHost).fontSize as number).toBeGreaterThanOrEqual(22);
    // When a 3-line whole title lays out, the page shifts below all 3 lines.
    await act(async () => { port.textLayouts.get(title)?.({ nativeEvent: { layout: { height: 105 } } }); });
    const page = JSON.parse(screen.container.querySelector('[data-content-style]')?.getAttribute('data-content-style') ?? '{}') as { paddingTop: number };
    expect(page.paddingTop).toBeCloseTo(53 + 105 + 16, 5);
  });

  it.each<[keyof typeof palette, NativeLanguage, string, string]>([
    ['union-ground', 'en', 'Long campaign meeting thread and announcements for the next meeting', 'Back'],
    ['union-ground', 'es', 'Conversación de la sección sobre las próximas reuniones y anuncios', 'Atrás'],
    ['union-ground-dark', 'en', 'Long campaign meeting thread and announcements for the next meeting', 'Back'],
    ['union-ground-dark', 'es', 'Conversación de la sección sobre las próximas reuniones y anuncios', 'Atrás'],
  ])('keeps the name above an anchored history at the largest text size (%s, %s)', async (theme, language, title, back) => {
    port.theme = theme;
    port.fontScale = 3.571;
    screen = await render(h(PinnedHeaderScreen, { title, language, historyTitle: true },
      h(Screen, { onContentHeight: () => undefined },
        ...Array.from({ length: 30 }, (_, index) => h('div', { key: index }, `Message ${index + 1}`)))));
    const { container } = screen;
    const page = container.querySelector('[data-content-style]');
    await act(async () => { port.onScroll?.({ nativeEvent: { contentOffset: { y: 2400 } } }); });
    const painted = [...container.querySelectorAll('span')].find((span) => span.textContent === title);
    expect(painted?.closest('[data-testid="frosted-circle"]')).not.toBeNull();
    expect(page?.contains(painted ?? null)).toBe(false);
    expect(paintedCount(container, title)).toBe(1);
    const textHost = painted?.parentElement;
    expect(textHost?.getAttribute('data-lines')).toBe('1');
    expect(textHost?.getAttribute('data-ellipsize')).toBe('tail');
    expect(styleOf(textHost)).toMatchObject({ color: palette[theme].foreground, fontSize: 24 });
    const slot = painted?.closest('[aria-hidden="true"]')?.parentElement;
    expect(styleOf(slot)).toMatchObject({ position: 'absolute', left: 53, right: 68 });
    const backing = [...container.querySelectorAll('[data-style]')].map(styleOf)
      .find((style) => style.top === 0 && style.backgroundColor === palette[theme].background && typeof style.height === 'number');
    expect(backing).toBeUndefined();
    const names = exposedNames(container);
    expect(names.filter((name) => name === title)).toHaveLength(1);
    expect(names.indexOf(title)).toBe(names.indexOf(back) - 1);
  });

  it('keeps the title in any other page, however it scrolls', async () => {
    screen = await render(h(PinnedHeaderScreen, { language: 'en', title: 'Account' }, h(Screen, null)));
    const page = screen.container.querySelector('[data-content-style]');
    await act(async () => { port.onScroll?.({ nativeEvent: { contentOffset: { y: 400 } } }); });
    const title = [...screen.container.querySelectorAll('span')].find((span) => span.textContent === 'Account');
    expect(title && page?.contains(title)).toBe(true);
    expect(paintedCount(screen.container, 'Account')).toBe(1);
  });

  it.each<'ios' | 'android'>(['ios', 'android'])('keeps the Back circle over scrolled content on %s without painting its touch rectangle', async (os) => {
    setPlatform(os);
    screen = await render(h(PinnedHeaderScreen, { language: 'en', title: 'Account' }, h(Screen, null, h(Heading, { level: 2 }, 'Phone number'))));
    await act(async () => { port.onScroll?.({ nativeEvent: { contentOffset: { y: 400 } } }); });
    const back = getExposed(screen.container, 'Back');
    expect(back.querySelector('[data-testid="frosted-circle"]')).not.toBeNull();
    const fills = [...back.querySelectorAll('[data-style]')].map(styleOf)
      .filter((style) => style.position === 'absolute' && style.top === 0 && style.bottom === 0 && style.left === 0 && style.right === 0
        && style.backgroundColor === palette['union-ground'].background);
    expect(fills).toHaveLength(0);
    await press(back);
    expect(port.back).toHaveBeenCalledTimes(1);
  });

  it('keeps the accessible heading and never paints a fallback band without scroll content', async () => {
    screen = await render(h(PinnedHeaderScreen, { language: 'en', title: 'Messages' }, h('div', null, 'thread')));
    const backing = [...screen.container.querySelectorAll('[data-style]')].map(styleOf)
      .find((style) => style.top === 0 && style.backgroundColor === palette['union-ground'].background && typeof style.height === 'number');
    expect(backing).toBeUndefined();
    expect(paintedCount(screen.container, 'Messages')).toBe(0);
    const names = exposedNames(screen.container);
    expect(names.indexOf('Messages')).toBe(names.indexOf('Back') - 1);
  });

  it('paints the page title once, never again inside a sheet opened over the page', async () => {
    screen = await render(h(PinnedHeaderScreen, { language: 'en', title: 'Account' },
      h(Screen, null, h(Heading, { level: 2 }, 'Profile')),
      h(OutsidePinnedHeader, null, h(Screen, null, h(Heading, null, 'Account')))));
    // The page's painted title, plus the sheet's own heading, which is not
    // dropped as a repeat of the page's name.
    expect(paintedCount(screen.container, 'Account')).toBe(2);
    const pages = [...screen.container.querySelectorAll('[data-content-style]')].map((node) => JSON.parse(node.getAttribute('data-content-style') ?? '{}') as { paddingTop: number });
    expect(pages.map((page) => page.paddingTop)).toEqual([62 + 48, 90]);
  });
});

// Ledger 1704 / 1834: on Android above the default text size the compact DEMO
// pill grows past its 58pt column (70pt at its cap). While a role is worn,
// a pushed screen's title and a channel's name capsule keep that width clear
// (including synchronously on the first render via CompactRolePillProvider); a
// live account keeps 68.
describe('the title row beside the compact DEMO pill', () => {
  const rows: { os: 'ios' | 'android'; fontScale: number; right: number }[] = [
    { os: 'android', fontScale: 1, right: 78 },
    { os: 'android', fontScale: 1.15, right: 85 },
    { os: 'android', fontScale: 1.3, right: 90 },
    { os: 'android', fontScale: 2, right: 90 },
    { os: 'android', fontScale: 3.571, right: 90 },
    { os: 'ios', fontScale: 1.3, right: 78 },
    { os: 'ios', fontScale: 3.571, right: 78 },
  ];
  const titles: Record<'en' | 'es', string> = { en: 'Saved guides and notes', es: 'Guías y notas guardadas' };
  const languages: ('en' | 'es')[] = ['en', 'es'];

  for (const language of languages) {
    it.each(rows)(`keeps a long Task title clear as More appears and disappears on $os at $fontScale (${language})`, async ({ os, fontScale, right }) => {
      setPlatform(os);
      port.width = 320;
      port.fontScale = fontScale;
      const title = language === 'es'
        ? 'Revisar la propuesta de horarios y documentar las preguntas pendientes'
        : 'Review the updated scheduling proposal and document the outstanding questions';
      const more = { onPress: vi.fn() };
      const task = (loaded: boolean, shown = true) => h(CompactRolePillProvider, { shown },
        h(PinnedHeaderScreen, { title, language, more: loaded ? more : null }, h(Screen, null)));
      screen = await render(task(false));
      const { container } = screen;
      expect(paintedTitle(container, title).row.right).toBe(right);
      await screen.rerender(task(true));
      // More takes the outer 48pt column, with 4pt between the two controls.
      expect(paintedTitle(container, title).row).toMatchObject({ left: 53, right: right + 52 });
      expect(getExposed(container, title).getAttribute('role')).toBe('header');
      await press(getExposed(container, language === 'es' ? 'Más opciones' : 'More options'));
      expect(more.onPress).toHaveBeenCalledOnce();
      await screen.rerender(task(true, false));
      expect(paintedTitle(container, title).row.right).toBe(68);
      await screen.rerender(task(true));
      await screen.rerender(task(false));
      expect(paintedTitle(container, title).row.right).toBe(right);
      await press(getExposed(container, language === 'es' ? 'Atrás' : 'Back'));
      expect(port.back).toHaveBeenCalledOnce();
    });

    it.each(rows)(`keeps the pill clear on $os at $fontScale with a role worn (${language})`, async ({ os, fontScale, right }) => {
      setPlatform(os);
      port.fontScale = fontScale;
      screen = await render(h('div', null, h(WornRole), h(PinnedHeaderScreen, { title: titles[language], language }, h(Screen, null))));
      expect(paintedTitle(screen.container, titles[language]).row).toMatchObject({ position: 'absolute', left: 53, right });
      expect(paintedTitle(screen.container, titles[language]).text.fontSize).toBeCloseTo(22 * Math.min(fontScale, 1.6), 5);
    });

    it(`keeps a channel name clear of the grown pill (${language})`, async () => {
      setPlatform('android');
      port.fontScale = 3.571;
      screen = await render(h('div', null, h(WornRole), h(PinnedHeaderScreen, { title: titles[language], language, historyTitle: true }, h(Screen, null))));
      const name = [...screen.container.querySelectorAll('span')].find((span) => span.textContent === titles[language]);
      expect(styleOf(name?.closest('[aria-hidden="true"]')?.parentElement)).toMatchObject({ position: 'absolute', left: 53, right: 90 });
    });

    it(`keeps a channel name clear of the pill once More moves it in (${language})`, async () => {
      setPlatform('ios');
      const channel = (worn: boolean, more: boolean) => h(CompactRolePillProvider, { shown: worn },
        h(PinnedHeaderScreen, { title: titles[language], language, historyTitle: true, more: more ? { onPress: vi.fn() } : null }, h(Screen, null)));
      const right = () => {
        const name = [...screen!.container.querySelectorAll('span')].find((span) => span.textContent === titles[language]);
        return styleOf(name?.closest('[aria-hidden="true"]')?.parentElement)?.right;
      };
      screen = await render(channel(true, false));
      expect(right()).toBe(78);
      await screen.rerender(channel(true, true));
      expect(right()).toBe(130);
      // No pill steps in for a live account.
      await screen.rerender(channel(false, true));
      expect(right()).toBe(68);
    });

    it(`reserves the grown Android role pill width on the very first render via CompactRolePillProvider (${language})`, () => {
      setPlatform('android');
      port.width = 320;
      port.fontScale = 2.0;
      const shown = compactRolePillShown({ sampleHat: 'coordinator', locked: false, privacyCovered: false, pathname: '/issue/123' });
      expect(shown).toBe(true);
      const html = renderToStaticMarkup(
        h(CompactRolePillProvider, { shown }, h(PinnedHeaderScreen, { title: titles[language], language }, h(Screen, null))),
      );
      const host = document.createElement('div');
      host.innerHTML = html;
      expect(paintedTitle(host, titles[language]).row).toMatchObject({ position: 'absolute', left: 53, right: 90 });
    });
  }

  it('activates CompactRolePillProvider only when HatSwitcher is drawn compact on a pushed screen', () => {
    expect(compactRolePillShown({ sampleHat: 'coordinator', locked: false, privacyCovered: false, pathname: '/peer-conversation/1' })).toBe(true);
    expect(compactRolePillShown({ sampleHat: 'coordinator', locked: false, privacyCovered: false, pathname: '/home' })).toBe(false);
    expect(compactRolePillShown({ sampleHat: 'coordinator', locked: false, privacyCovered: false, pathname: '/offline' })).toBe(false);
    expect(compactRolePillShown({ sampleHat: 'coordinator', locked: true, privacyCovered: false, pathname: '/issue/1' })).toBe(false);
    expect(compactRolePillShown({ sampleHat: 'coordinator', locked: false, privacyCovered: true, pathname: '/issue/1' })).toBe(false);
    expect(compactRolePillShown({ sampleHat: null, locked: false, privacyCovered: false, pathname: '/issue/1' })).toBe(false);
  });

  it.each<'ios' | 'android'>(['android', 'ios'])('keeps the 68pt column for a live account on %s at the largest size', async (os) => {
    setPlatform(os);
    port.fontScale = 3.571;
    screen = await render(h(PinnedHeaderScreen, { language: 'en', title: 'Account' }, h(Screen, null)));
    expect(paintedTitle(screen.container, 'Account').row).toMatchObject({ left: 53, right: 68 });
  });
});

// Ledger 1834: on a 320dp phone at font scale 2.0 with More and the grown DEMO
// pill, constraining the person slot symmetrically to the top-row right inset
// (120pt -> 80pt slot / 64pt text) squeezed "Alex Ramirez" to "Alex / Ram...".
// Because the name capsule sits 18pt below every painted control
// (pointerEvents="none"), the slot spans the 16pt page gutters (288pt slot /
// 272pt max text on 320dp) while the 40pt avatar remains centred on the row
// and Back/More targets remain intact.
describe('a conversation between two people beside More and the grown DEMO pill', () => {
  const people = [
    { name: 'Alex Ramirez', initials: 'AR' },
    { name: 'Aurelio Rodríguez', initials: 'AR' },
  ];
  const scales = [1, 1.15, 1.3, 1.4, 2, 3.571];
  const words: Record<'en' | 'es', { back: string; more: string }> = {
    en: { back: 'Back', more: 'More options' },
    es: { back: 'Atrás', more: 'Más opciones' },
  };
  const platforms: ('android' | 'ios')[] = ['android', 'ios'];
  const personLanguages: ('en' | 'es')[] = ['en', 'es'];
  const cases = platforms.flatMap((os) => [true, false].flatMap((worn) =>
    personLanguages.flatMap((language) => scales.map((fontScale) => ({ os, worn, language, fontScale })))));

  it.each(cases)('spans the page gutters (288pt on 320pt $os at $fontScale, role worn $worn, $language) without squeezing the name or disturbing Back/More', async ({ os, worn, language, fontScale }) => {
    setPlatform(os);
    port.width = 320;
    port.fontScale = fontScale;
    const more = { onPress: vi.fn() };
    const painted: string[] = [];
    for (const person of people) {
      screen = await render(h('div', null, worn ? h(WornRole) : null, h(PinnedHeaderScreen, { language, person, more }, h(Screen, null))));
      const slot = screen.container.querySelector('[data-testid="conversation-person"]');
      // Left/right at the settled 16pt page gutter: 320 - 32 = 288pt slot (272pt max text).
      expect(styleOf(slot?.parentElement)).toMatchObject({ position: 'absolute', left: 16, right: 16, alignItems: 'center' });
      const name = [...(slot?.querySelectorAll('span') ?? [])].find((span) => span.textContent === person.name);
      expect(name, person.name).toBeDefined();
      expect(name?.parentElement?.getAttribute('data-lines')).toBe(fontScale >= 1.3 ? '2' : '1');
      expect(styleOf(name?.parentElement)).toMatchObject({ textAlign: 'center' });
      expect([...(slot?.querySelectorAll('span') ?? [])].some((span) => span.textContent === person.initials)).toBe(true);
      painted.push(name?.textContent ?? '');
      const names = exposedNames(screen.container);
      expect(names).toContain(words[language].back);
      expect(names).toContain(words[language].more);
      expect(names.filter((label) => label === person.name)).toHaveLength(1);
      await press(getExposed(screen.container, words[language].more));
      expect(more.onPress).toHaveBeenCalledTimes(1);
      more.onPress.mockClear();
      await screen.unmount();
      screen = null;
    }
    expect(painted).toEqual(['Alex Ramirez', 'Aurelio Rodríguez']);
  });
});
