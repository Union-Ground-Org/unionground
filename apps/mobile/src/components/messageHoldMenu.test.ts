import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

vi.mock('react-native', () => ({
  Animated: { Value: class { setValue() {} interpolate() { return 1; } }, View: 'div', timing: () => ({ start() {} }), multiply: () => 1 },
  Easing: { out: () => () => 0, cubic: () => 0 },
  Modal: 'div', Pressable: 'button', ScrollView: 'div', View: 'div',
  StyleSheet: { create: <T,>(styles: T) => styles, absoluteFill: {}, hairlineWidth: 1 },
  useWindowDimensions: () => ({ width: 390, height: 844 }),
}));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }) }));
vi.mock('./MessageReactions', () => ({ MessageReactionIcon: 'span' }));
vi.mock('./Text', () => ({ Text: 'span' }));
vi.mock('../lib/messagingShared', () => ({ MESSAGE_REACTION_CHOICES: [], messageReactionLabel: (kind: string) => kind }));
vi.mock('../lib/useNativeUi', () => ({ useNativeUi: () => ({ t: (key: string) => key }) }));
vi.mock('../lib/reduceMotion', () => ({ useReduceMotion: () => false }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => ({}) }));
vi.mock('../theme/elevation', () => ({ elevation: { level3: {} } }));
vi.mock('../theme/typeface', () => ({ typeface: { control: {} } }));

const { estimatedMenuHeight, holdMenuLayout } = await import('./MessageHoldMenu');
const phone = { width: 390, height: 844 };
const insets = { top: 47, bottom: 34 };
const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

// Record #13584: press and hold lifts the message in place, with
// the reactions above it and one menu below, all on screen.
describe('where the lifted message, its reactions and its menu go', () => {
  it.each([[60, 0], [0, 60]])('fits an old wide-window anchor after a resize with left %i and right %i reserved', (left, right) => {
    const window = { width: 466, height: 678 };
    const safe = { top: 24, bottom: 24, left, right };
    for (const x of [0, 660]) {
      const next = holdMenuLayout({ x, y: 460, width: 270, height: 80 }, estimatedMenuHeight(6, 2), window, safe);
      const bounds: [number, number][] = [[next.menuLeft, next.menuWidth], [next.reactionsLeft, next.reactionsWidth], [next.messageLeft, next.messageWidth]];
      for (const [start, width] of bounds) {
        expect(start).toBeGreaterThanOrEqual(left);
        expect(start + width).toBeLessThanOrEqual(window.width - right);
      }
    }
  });

  it('keeps six targets reachable when the side bar leaves less room than a reaction row', () => {
    const menu = holdMenuLayout({ x: 16, y: 260, width: 250, height: 60 }, estimatedMenuHeight(4),
      { width: 334, height: 569 }, { top: 30, bottom: 24, left: 50, right: 0 });
    expect(menu.reactionsScroll).toBe(true);
    expect(menu.reactionsLeft).toBeGreaterThanOrEqual(50);
    expect(menu.reactionsLeft + menu.reactionsWidth).toBeLessThanOrEqual(334);
  });

  it('keeps a message that fits where it was, reactions above and menu below', () => {
    const layout = holdMenuLayout({ x: 16, y: 300, width: 240, height: 60 }, estimatedMenuHeight(3), phone, insets);
    expect(layout.messageTop).toBe(300);
    expect(layout.reactionsTop).toBeLessThan(300);
    expect(layout.menuTop).toBeGreaterThanOrEqual(360);
    expect(layout.alignEnd).toBe(false);
    expect(layout.menuLeft).toBe(16);
  });

  it('moves a message near the top down so its reactions stay below the status bar', () => {
    const layout = holdMenuLayout({ x: 16, y: 50, width: 240, height: 60 }, estimatedMenuHeight(3), phone, insets);
    expect(layout.reactionsTop).toBeGreaterThanOrEqual(insets.top);
  });

  it('moves a message near the bottom up so its menu stays above the home indicator', () => {
    const layout = holdMenuLayout({ x: 120, y: 760, width: 250, height: 60 }, estimatedMenuHeight(4), phone, insets);
    expect(layout.menuTop + layout.menuHeight).toBeLessThanOrEqual(phone.height - insets.bottom);
    expect(layout.alignEnd).toBe(true);
    expect(layout.menuLeft + layout.menuWidth).toBeLessThanOrEqual(phone.width - 16);
  });

  it('clips a message taller than the room left, keeping the reactions and menu on screen', () => {
    const layout = holdMenuLayout({ x: 16, y: 100, width: 300, height: 2000 }, estimatedMenuHeight(4), phone, insets);
    expect(layout.reactionsTop).toBeGreaterThanOrEqual(insets.top);
    expect(layout.menuTop + layout.menuHeight).toBeLessThanOrEqual(phone.height - insets.bottom);
    expect(layout.messageHeight).toBeLessThan(2000);
  });

  // Ledger 1438: at the largest text sizes the menu is taller than its rows'
  // 48 pt minimum; it keeps on screen and scrolls past the room it has.
  it('keeps a menu measured at the largest text size on screen, scrolling past its room', () => {
    const tall = estimatedMenuHeight(4, 3.1);
    expect(tall).toBeGreaterThan(4 * 48 + 8);
    for (const y of [60, 400, 780]) {
      const layout = holdMenuLayout({ x: 16, y, width: 300, height: 120 }, tall * 2, phone, insets);
      expect(layout.reactionsTop).toBeGreaterThanOrEqual(insets.top);
      expect(layout.menuTop + layout.menuHeight).toBeLessThanOrEqual(phone.height - insets.bottom);
      expect(layout.messageHeight).toBeGreaterThanOrEqual(48);
      expect(layout.menuScrolls).toBe(true);
    }
  });

  it('fits a short phone at large text: everything on screen, nothing overlapping', () => {
    const small = { width: 320, height: 568 };
    const layout = holdMenuLayout({ x: 16, y: 300, width: 280, height: 90 }, estimatedMenuHeight(4, 2), small, { top: 20, bottom: 0 });
    expect(layout.reactionsTop).toBeGreaterThanOrEqual(20);
    expect(layout.reactionsTop + layout.reactionsHeight).toBeLessThanOrEqual(layout.messageTop);
    expect(layout.messageTop + layout.messageHeight).toBeLessThanOrEqual(layout.menuTop);
    expect(layout.menuTop + layout.menuHeight).toBeLessThanOrEqual(small.height);
  });

  it('draws the six reactions in one row of cells of at least 48 pt, even on a 320 pt phone', () => {
    for (const width of [320, 390, 430]) {
      const layout = holdMenuLayout({ x: 16, y: 300, width: 200, height: 60 }, estimatedMenuHeight(3), { width, height: 844 }, insets);
      expect((layout.reactionsWidth - 8) / 6).toBeGreaterThanOrEqual(48);
      expect(layout.reactionsLeft).toBeGreaterThanOrEqual(8);
      expect(layout.reactionsLeft + layout.reactionsWidth).toBeLessThanOrEqual(width - 8);
    }
    const menu = source('./MessageHoldMenu.tsx');
    expect(menu).toContain('numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7} allowFontScaling={false}');
    expect(menu).toContain('const nameScale = Math.min(window.fontScale, REACTION_NAME_CAP);');
    expect(menu).not.toContain('flexWrap');
  });

  it('keeps every menu row at the 48 pt minimum', () => {
    expect(holdMenuLayout({ x: 0, y: 300, width: 200, height: 40 }, estimatedMenuHeight(3), phone, insets).menuHeight).toBeGreaterThanOrEqual(3 * 48);
  });

  // Record #13572: a Messages row's menu (RowHoldMenu) has no reactions, so a
  // row near the top stays where it is instead of making room for them.
  it('gives no room to reactions when a menu has none', () => {
    const anchor = { x: 0, y: 70, width: 390, height: 84 };
    const without = holdMenuLayout(anchor, estimatedMenuHeight(1), phone, insets, false);
    expect(without.messageTop).toBe(70);
    expect(holdMenuLayout(anchor, estimatedMenuHeight(1), phone, insets).messageTop).toBeGreaterThan(70);
    expect(without.menuTop).toBe(70 + 84 + 8);
  });
});

describe('only actions that work here appear (W1)', () => {
  const actions = source('./NativeMessageActions.tsx');
  it('offers Reply to a screen reader only where a reply can be sent (#16430)', () => {
    expect(actions).toContain("...(offerReply ? [{ name: 'reply', label: t('Reply') }] : [])");
  });
  it('lists the working actions and offers Make a task only after its capability read', () => {
    expect(actions).toContain("if (reply) items.push({ id: 'reply'");
    expect(actions).toContain("if (save) items.push({ id: 'save'");
    expect(actions).toContain("const remind = !onConnectedActions ? (pick('remind') ?? pick('unremind')) : undefined;");
    expect(actions).toContain("if (edit) items.push({ id: 'edit'");
    expect(actions).not.toMatch(/id: 'copy'|id: 'task'/);
    expect(actions).toContain("if (linkedTask && onOpenLinkedTask) items.push({ id: 'openTask'");
    expect(actions).toContain("if (canMakeTask && onMakeTask) items.push({ id: 'makeTask'");
  });
  it('puts reactions in the row above, not in the menu', () => {
    expect(actions).not.toContain("pick('react')");
    expect(actions).toContain("onReact={(kind) => { closeHold(); void perform('react', kind); }}");
  });
  it('keeps the double tap that likes', () => {
    expect(actions).toContain("void perform('react', MESSAGE_QUICK_ACTION);");
  });
});

describe('Reduce Motion', () => {
  it('draws the message in place without lifting or scaling it', () => {
    const menu = source('./MessageHoldMenu.tsx');
    expect(menu).toContain('if (reduceMotion) { progress.setValue(1); return; }');
    expect(menu).toContain("const scale = reduceMotion ? 1 : progress.interpolate");
  });
});

// Ledger 1438: the review leftovers of record #13584.
describe('the hold menu follow-ups', () => {
  const actions = source('./NativeMessageActions.tsx');
  const menu = source('./MessageHoldMenu.tsx');
  it('measures the message content itself, so the lifted copy sits exactly over it', () => {
    expect(menu).toContain('height: layout.messageHeight + 2 * LIFT_PAD, backgroundColor: theme.background, transform: [{ scale }]');
    expect(actions).toContain('<View ref={target} collapsable={false}>{body}</View>');
    expect(actions).toContain('setTimeout(() => resolve(null), MEASURE_TIMEOUT_MS)');
  });
  it('opens a sheet that follows a menu choice only once the menu has left the screen', () => {
    expect(actions).toContain("if (id === 'remind' || id === 'connected' || id === 'makeTask' || id === 'openTask') closeHold(() => { void go(); });");
    expect(actions).toContain('onDismissed={flushAfterClose}');
    expect(menu).toContain('onDismiss={onDismissed}');
  });
  it('lets the named Remind me action open the time only when Remind me is what the state offers', () => {
    expect(actions).toContain("if (name === 'remind') { void remindNamed(); return; }");
    expect(actions).toContain("if (!choices.some((choice) => choice.id === 'remind')) { await openHold(current, version); return; }");
  });
  it('says a failed menu open could not show the actions, not that something was not saved', () => {
    expect(actions).toContain("t('Actions unavailable: Union Ground could not read this message just now. Try again.')");
  });
  it('draws a live chart in the lifted copy as a still card', () => {
    expect(menu).toContain('<LiftedCopyContext.Provider value>{message}</LiftedCopyContext.Provider>');
    expect(source('../features/SavedPulseCharts.tsx')).toContain("if (lifted) return <Card><Heading fitWords level={3}>{t('Live chart')}</Heading></Card>;");
  });
  it('names the person a reply row answered from inside a thread', () => {
    expect(source('../../app/channel/[id].tsx')).toContain('startReply(row.id, postAuthorName(row.author_name, t))');
    expect(source('../../app/conversation/[id].tsx')).toContain("composeAction?.author ?? null");
  });
});
