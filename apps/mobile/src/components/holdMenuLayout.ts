import { minimumTouchTarget, spacing } from '../theme/tokens';

// Where a press-and-hold menu goes on the screen (record #13584): shared by
// the message menu (MessageHoldMenu, with its row of reactions) and the
// Messages inbox row's menu (RowHoldMenu, record #13572, with none). Kept apart
// from both so the inbox does not load the reaction artwork.

export type HoldAnchor = { x: number; y: number; width: number; height: number };

// Ledger 1438: the six reactions sit in one row of fixed cells, a round mark
// with its name under it, so the
// row never wraps and its height is known before it is drawn. The names are
// capped at 1.2 times the base size and shrink to fit their cell; each cell
// still says its full name to a screen reader.
export const REACTION_CELL = 60;
export const REACTION_ROW = REACTION_CELL + 2 * spacing.xs;
const REACTION_CELL_MAX = 56;
export const GAP = spacing.sm;
const MENU_WIDTH = 260;
export const LIFT_SCALE = 1.03;
// The copy sits on a rounded patch of the page colour, 4 pt round its words, which stay exactly in place.
export const LIFT_PAD = spacing.xs;

/** The menu's height before it is measured: 48 pt rows, taller when the text is larger. */
export function estimatedMenuHeight(items: number, fontScale = 1) {
  return items * Math.max(minimumTouchTarget, Math.ceil(22 * fontScale) + 2 * spacing.sm) + 2 * spacing.xs;
}

/**
 * Where the lifted group goes: the message stays where it was when it fits,
 * and the group slides as one so the reactions and the menu stay on screen.
 * The menu takes the height it needs up to the room left beside one 48 pt
 * band of the message, and scrolls past that (large text, a short screen).
 * A message taller than the room left keeps its top and is clipped below.
 * Exported for the tests.
 */
export function holdMenuLayout(anchor: HoldAnchor, menuContentHeight: number, window: { width: number; height: number }, insets: { top: number; bottom: number; left?: number; right?: number }, withReactions = true) {
  // The reactions row and the gap under it; a menu with no reactions (a
  // Messages inbox row's, record #13572) gives them no room.
  const reactionRoom = withReactions ? REACTION_ROW + GAP : 0;
  const top = insets.top + GAP;
  const bottom = window.height - insets.bottom - GAP;
  const menuRoom = Math.max(minimumTouchTarget + 2 * spacing.xs, bottom - top - reactionRoom - minimumTouchTarget - GAP);
  const menuHeight = Math.min(menuContentHeight, menuRoom);
  const room = bottom - top - reactionRoom - menuHeight - GAP;
  const messageHeight = Math.max(Math.min(minimumTouchTarget, room), Math.min(anchor.height, room));
  let messageTop = anchor.y;
  if (messageTop - reactionRoom < top) messageTop = top + reactionRoom;
  if (messageTop + messageHeight + GAP + menuHeight > bottom) messageTop = bottom - menuHeight - GAP - messageHeight;
  // A hold can outlive its original window. Fit the enlarged copy as
  // well as both controls between the current edges, even when the tab
  // bar moves from one edge to the other in Split View.
  const left = insets.left ?? 0;
  const right = window.width - (insets.right ?? 0);
  const usable = Math.max(0, right - left);
  const messageWidth = Math.max(0, Math.min(anchor.width, usable / LIFT_SCALE - 2 * LIFT_PAD));
  const edge = LIFT_PAD + (messageWidth + 2 * LIFT_PAD) * (LIFT_SCALE - 1) / 2;
  const messageLeft = Math.max(left + edge, Math.min(anchor.x, right - edge - messageWidth));
  const alignEnd = anchor.x + anchor.width / 2 > left + usable / 2;
  const aligned = (width: number, gutter: number) => {
    const target = alignEnd ? messageLeft + messageWidth - width : messageLeft;
    return Math.max(left + gutter, Math.min(target, right - gutter - width));
  };
  const menuWidth = Math.max(0, Math.min(MENU_WIDTH, usable - 2 * spacing.lg));
  const menuLeft = aligned(menuWidth, spacing.lg);
  const reactionsWidth = Math.max(0, Math.min(usable - 2 * spacing.sm, 6 * REACTION_CELL_MAX + 2 * spacing.xs));
  const reactionsLeft = aligned(reactionsWidth, spacing.sm);
  const reactionsScroll = reactionsWidth < 6 * minimumTouchTarget + 2 * spacing.xs;
  return {
    messageLeft, messageWidth, reactionsScroll,
    messageTop, messageHeight, reactionsTop: messageTop - GAP - REACTION_ROW, reactionsHeight: REACTION_ROW, reactionsLeft, reactionsWidth,
    menuTop: messageTop + messageHeight + GAP, menuLeft, menuWidth, menuHeight, menuScrolls: menuContentHeight > menuHeight, alignEnd,
  };
}
