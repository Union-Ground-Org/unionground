// The signed-in website's one motion set, script half. Loaded lazily by
// src/lib/useViewMotion.js for the the workspace layout look only, with its stylesheet. It
// marks a view's cards so they rise in on every switch to the view, and runs a
// tab switch inside a View Transition so the selected pill slides and the
// leaving view fades. It never delays input: cards are only drawn moving, a
// click acts at once, and the switch itself is never held back.
import { flushSync } from "react-dom";
import { prefersReducedMotion } from "./reducedMotion.js";
import "./viewMotion.css";

// What rises and lifts is a view's cards. Pages name their cards in many ways
// (each family its own class, a desk's summary tiles, an explainer aside), so
// a card is either an element whose class names one (`card`, a token ending in
// `-card`, the figure tiles) or the outermost card-sized surface: a box with
// its own fill, edge or shadow, at least CARD_MIN_WIDTH by CARD_MIN_HEIGHT
// pixels and not taller than the screen. A card inside a card moves with its
// parent. Each card found is marked data-sg-card, which the sheet lifts.
export const CARD = ":is(.card, [class$=\"-card\"], [class*=\"-card \"], .home-tile, .ug-kpi)";
// Task cards (data-task-id, and their drag clones' data-status) have their own
// view transition; cards that tilt under the pointer keep their own transform.
const NOT_RISING = "[data-task-id], [data-status], [data-reactive-depth], [role=\"dialog\"], [role=\"dialog\"] *";
// Never a card: controls, media, page headers, tab strips and overlays, a
// dialog's backdrop included (the layer that holds a dialog surface).
// Named by element, role and attribute only: a class name written here would
// tell the route sheet splitter (scripts/lib/route-styles.mjs) that it can sit
// on a card.
const NEVER_CARD = "button, input, select, textarea, label, img, svg, video, canvas, header, nav, [role=\"tablist\"], [role=\"dialog\"], [aria-modal=\"true\"], [role=\"status\"], [aria-live=\"polite\"][aria-atomic=\"true\"], :has(> [aria-modal=\"true\"]), :has(> [role=\"dialog\"])";
const CARD_MIN_WIDTH = 140;
const CARD_MIN_HEIGHT = 64;
// The walk looks at most this many elements on one switch.
const WALK_LIMIT = 600;
// At most this many cards rise on one switch; the rest show at once. The
// stagger itself stops at the theme's staggerTotal (src/lib/viewMotion.css).
export const RISE_CARD_LIMIT = 24;
// A page whose cards arrive later (a lazy page, a slow answer) still has them
// found as they come, for this many rise durations.
const LATE_CARD_WINDOWS = 2;
// Something that says the page is waiting or failed: its cards are not drawn
// rising empty.
const NOT_READY = "[aria-busy=\"true\"], [role=\"alert\"]";

let parity = "a";
let stopWatching = null;

function riseDurationMs(doc) {
  try {
    const value = doc.defaultView.getComputedStyle(doc.documentElement).getPropertyValue("--sg-motion-duration-rise").trim();
    const ms = value.endsWith("ms") ? Number.parseFloat(value) : Number.parseFloat(value) * 1000;
    return Number.isFinite(ms) && ms > 0 ? ms : 0;
  } catch {
    // swallow-ok: without a readable token there is no late-card window; the visible cards still rise.
    return 0;
  }
}

function motionAllowed(doc) {
  return !prefersReducedMotion({ fallback: true, win: doc.defaultView }) && doc.visibilityState !== "hidden";
}

function isSurface(element, win) {
  const style = win.getComputedStyle(element);
  const fill = style.backgroundColor;
  if (fill && fill !== "transparent" && !/^rgba\(.*,\s*0\)$/.test(fill)) return true;
  if (style.boxShadow && style.boxShadow !== "none") return true;
  return Number.parseFloat(style.borderTopWidth) > 0 && Number.parseFloat(style.borderLeftWidth) > 0;
}

function isCard(element, win) {
  if (element.matches(NOT_RISING)) return false;
  if (element.matches(CARD)) return true;
  if (element.matches(NEVER_CARD)) return false;
  const box = element.getBoundingClientRect();
  if (box.width < CARD_MIN_WIDTH || box.height < CARD_MIN_HEIGHT) return false;
  // A screen-tall box (a page canvas such as Tasks' 100dvh screen) is the page,
  // not a card in it; the walk still looks inside it for its cards.
  // innerHeight is whole pixels while 100dvh can lay out a fraction under it.
  if (box.height >= (win.innerHeight || Infinity) - 1) return false;
  // A fixed layer (an overlay's backdrop, a toast) sits over the page, not in it.
  if (win.getComputedStyle(element).position === "fixed") return false;
  return isSurface(element, win);
}

// The outermost cards under `root`, in page order.
function outerCards(root, scope) {
  const win = scope.ownerDocument.defaultView;
  const inCard = root.parentElement?.closest("[data-sg-card]");
  if (inCard && scope.contains(inCard)) return [];
  const cards = [];
  let visited = 0;
  const walk = (element) => {
    if (visited >= WALK_LIMIT) return;
    visited += 1;
    if (element !== scope && isCard(element, win)) {
      cards.push(element);
      return;
    }
    if (element.matches(NOT_RISING) || (element !== scope && element.matches(NEVER_CARD))) return;
    for (const child of element.children) walk(child);
  };
  walk(root);
  return cards;
}

function ready(card, scope) {
  if (card.closest(NOT_READY) && scope.contains(card.closest(NOT_READY))) return false;
  return !card.querySelector(NOT_READY);
}

// Hands `take` the cards under `scope` now, and those that render a moment
// later (a lazy view, a slow answer) for a short window. A MutationObserver
// answers before the next paint, so a late card is handled before it is ever
// drawn.
function watchCards(scope, take) {
  stopWatching?.();
  stopWatching = null;
  const doc = scope.ownerDocument;
  take(outerCards(scope, scope));
  const windowMs = riseDurationMs(doc) * LATE_CARD_WINDOWS;
  const Observer = doc.defaultView?.MutationObserver;
  if (!windowMs || typeof Observer !== "function") return;
  const observer = new Observer((records) => {
    for (const record of records) {
      for (const node of record.addedNodes) if (node.nodeType === 1) take(outerCards(node, scope));
    }
  });
  observer.observe(scope, { childList: true, subtree: true });
  const timer = doc.defaultView.setTimeout(() => stopWatching?.(), windowMs);
  stopWatching = () => {
    observer.disconnect();
    doc.defaultView.clearTimeout(timer);
    stopWatching = null;
  };
}

// A rise belongs to one entrance. When it ends, or is cancelled (a dialog
// opened in the card stills it), the card keeps data-sg-card for the lift but
// loses data-sg-rise, so closing that dialog later never replays the entrance
// without a switch. A timer settles a rise that never
// ran (its card held a dialog from the start).
const SETTLE_SLACK_MS = 1000;
// Each card's one waiting settle (tooling ledger 1543 (a)). The mark only
// alternates "a" and "b", so a settle left from two switches back (a rise
// that never ran) carries the same mark as the newest one and could cut that
// rise short; a card's earlier settle is stopped before it is marked again.
const settles = new WeakMap();

function settleRise(card, mark, win, riseMs) {
  settles.get(card)?.();
  let timer = 0;
  const wait = (ms) => {
    win.clearTimeout(timer);
    timer = win.setTimeout(() => done(), ms);
  };
  const ours = (event) => event.target === card && String(event.animationName ?? "").startsWith("sg-view-rise");
  // Timed from the rise's own start once it starts, so a slow first frame
  // (or a long stagger delay) never settles a rise before its end.
  const started = (event) => { if (ours(event)) wait(riseMs + SETTLE_SLACK_MS); };
  const stop = () => {
    card.removeEventListener("animationstart", started);
    card.removeEventListener("animationend", done);
    card.removeEventListener("animationcancel", done);
    win.clearTimeout(timer);
    if (settles.get(card) === stop) settles.delete(card);
  };
  function done(event) {
    if (event && !ours(event)) return;
    stop();
    if (card.getAttribute("data-sg-rise") !== mark) return;
    card.removeAttribute("data-sg-rise");
    card.style.removeProperty("--view-rise-i");
  }
  settles.set(card, stop);
  card.addEventListener("animationstart", started);
  card.addEventListener("animationend", done);
  card.addEventListener("animationcancel", done);
  wait(riseMs + SETTLE_SLACK_MS);
}

/**
 * Rises the cards of the view inside `scope` (the main region): on every
 * switch, never on the page's first load. Cards that render a moment later
 * rise as they come. Nothing happens under Reduce Motion, in a hidden tab, or
 * where the page shows an error.
 */
export function playViewEntrance(scope) {
  const doc = scope?.ownerDocument;
  if (!doc || !motionAllowed(doc)) return;
  if (scope.querySelector(":scope > [role=\"alert\"], :scope .data-error")) return;
  parity = parity === "a" ? "b" : "a";
  const mark = parity;
  const riseMs = riseDurationMs(doc);
  let index = 0;
  watchCards(scope, (cards) => {
    for (const card of cards) {
      card.setAttribute("data-sg-card", "");
      if (index >= RISE_CARD_LIMIT || !ready(card, scope)) continue;
      card.style.setProperty("--view-rise-i", String(index));
      card.setAttribute("data-sg-rise", mark);
      settleRise(card, mark, doc.defaultView, riseMs);
      index += 1;
    }
  });
}

/** Marks the cards of the page shown at load so they lift too; nothing rises. */
export function markViewCards(scope) {
  if (!scope?.ownerDocument?.defaultView) return;
  watchCards(scope, (cards) => {
    for (const card of cards) card.setAttribute("data-sg-card", "");
  });
}

const PILL = "sg-tab-pill";
// The switch that owns the root marker and the pill names now. A newer switch
// takes them over; a superseded switch's late finish leaves them alone.
let activeSwitch = null;
const SELECTED = "[aria-current=\"page\"], [aria-selected=\"true\"]";

/**
 * Runs `update` (the tab switch) inside a View Transition: the selected tab's
 * pill slides to the new tab and the leaving view fades while the new one
 * fades in. Without View Transitions, under Reduce Motion or in a hidden tab
 * the switch happens at once. `strip` is the tab list the reader used.
 */
export function runTabSwitch(strip, update) {
  const doc = strip?.ownerDocument;
  if (!doc || typeof doc.startViewTransition !== "function" || !motionAllowed(doc)) {
    update();
    return;
  }
  const root = doc.documentElement;
  const named = new Set();
  const owner = {
    clear() {
      for (const element of named) element.style.removeProperty("view-transition-name");
      named.clear();
    },
  };
  // A switch still running hands over its names before this one names its own.
  activeSwitch?.clear();
  activeSwitch = owner;
  const name = (element) => {
    if (!element || activeSwitch !== owner) return;
    element.style.setProperty("view-transition-name", PILL);
    named.add(element);
  };
  const clear = () => owner.clear();
  const finish = () => {
    // Only the switch that still owns the marker and the names clears them.
    if (activeSwitch !== owner) return;
    clear();
    activeSwitch = null;
    root.removeAttribute("data-sg-tab-switch");
  };
  const classes = [...strip.classList].map((token) => `.${globalThis.CSS?.escape ? CSS.escape(token) : token}`).join("");
  const locator = strip.id ? `#${globalThis.CSS?.escape ? CSS.escape(strip.id) : strip.id}` : classes || null;
  root.setAttribute("data-sg-tab-switch", "");
  name(strip.querySelector(SELECTED));
  let transition;
  try {
    transition = doc.startViewTransition(() => {
      clear();
      flushSync(update);
      // A page that re-renders its tab list hands back a new element.
      const list = strip.isConnected ? strip : (locator ? doc.querySelector(locator) : null);
      name(list?.querySelector(SELECTED));
    });
  } catch {
    finish();
    update();
    return;
  }
  // A newer switch supersedes this one (AbortError); the update still stands.
  transition?.ready?.catch?.(() => {});
  transition?.updateCallbackDone?.catch?.(() => {});
  const done = transition?.finished;
  if (done?.then) done.then(finish, finish);
  else finish();
}
