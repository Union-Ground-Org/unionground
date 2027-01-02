// Every person can rearrange their own Home cards, for free.
//
// Home renders one ordered list of cards. With no saved order it follows the
// default below, which keeps today's reading order: the overview hero, the
// overview cards, What matters now, the week's actions, the side cards, then
// the full-width sections; "Your guides" stays last, outside the list. A saved order (public.open_my_home_layout, one per
// person for the website) wins. A card the person has not placed yet, such as
// a new card, joins after the nearest card that comes before it in the
// default. The database keeps only card keys, so a new card needs no
// migration. Nothing here writes to browser storage.

export const HOME_SURFACE = "web";

// Desktop and phone-width web share the saved order; each has its own default.
export const HOME_DEFAULT_ORDER = Object.freeze({
  // Standards 2.12, the simple form: the hero, then the announcement, the open votes,
  // the stewards and the next deadline, then the task lists; Your week and
  // Tier progress, the two reward figures, come after the first action.
  desktop: Object.freeze([
    "overview", "steward-deadline", "announcement", "ballots", "team", "deadline",
    "what-matters", "week-actions", "week", "tier",
    "vote", "receipt", "nudges", "learning", "steward", "tasks", "coming-up",
    "next-steps", "extra-overview", "chapter", "feed",
  ]),
  // Phone width has no This week's actions: the two figures follow What
  // matters now.
  phone: Object.freeze([
    "overview", "steward-deadline", "announcement", "ballots", "deadline", "team",
    "what-matters", "week", "tier", "vote", "receipt", "second-vote", "quorum", "nudges", "learning",
    "steward", "tasks", "chapter", "extra-overview", "next-steps", "coming-up", "feed",
  ]),
});

// Slice B2: everyone in every role rearranges their Home. On the
// website's desktop and tablet rail a staff hat's Home is its desk overview, so
// each desk's cards carry its own prefix ("steward-home-") and share the one
// website order with member Home's cards. Each Home reads, saves and resets
// only its own keys and keeps the other Homes' keys as they are.
export const STAFF_HOMES = Object.freeze(["steward", "coordinator", "advisor", "vp", "admin"]);
const STAFF_KEY = new RegExp(`^(${STAFF_HOMES.join("|")})-home-`);

export function homeOwnsKey(home, key) {
  return home === "member" ? !STAFF_KEY.test(key) : key.startsWith(`${home}-home-`);
}

// The steward desk overview, in today's reading order. Its case signals
// (issue signals, needs attention, next actions) stay one card so their own
// grid is drawn as it is.
export const STEWARD_HOME_ORDER = Object.freeze([
  "steward-home-summary", "steward-home-hint", "steward-home-signals", "steward-home-pages",
]);

// Each staff Home's default is its desk overview's order today; only the
// person's own saved order changes it (the default
// layout is not settled here).
export const STAFF_HOME_ORDER = Object.freeze({
  steward: STEWARD_HOME_ORDER,
  coordinator: Object.freeze([
    "coordinator-home-summary", "coordinator-home-setup", "coordinator-home-next", "coordinator-home-information-requests",
    "coordinator-home-settlements", "coordinator-home-pages", "coordinator-home-breakdown", "coordinator-home-docket",
  ]),
  admin: Object.freeze([
    "admin-home-summary", "admin-home-checklist", "admin-home-learning", "admin-home-attention",
    "admin-home-signals", "admin-home-settlements", "admin-home-pages",
  ]),
  // "Your local" at the top, shown to an
  // organization-wide Advisor only.
  advisor: Object.freeze(["advisor-home-local", "advisor-home-summary", "advisor-home-settlements", "advisor-home-pages"]),
  vp: Object.freeze(["vp-home-summary", "vp-home-settlements", "vp-home-pages", "vp-home-invitations"]),
});

const ORDER_LIMIT = 40;
const KEY = /^[a-z][a-z0-9-]{0,39}$/;

// The saved order as the server returns it, or null when it is not one.
export function cleanHomeOrder(order) {
  if (!Array.isArray(order) || order.length < 1 || order.length > ORDER_LIMIT) return null;
  if (!order.every((key) => typeof key === "string" && KEY.test(key))) return null;
  return new Set(order).size === order.length ? [...order] : null;
}

// The keys of the cards on screen, in the order to show them.
export function orderHomeCards(presentKeys, savedOrder, defaultOrder) {
  const present = presentKeys.filter((key, index) => presentKeys.indexOf(key) === index);
  const saved = cleanHomeOrder(savedOrder);
  const rank = (key) => {
    const at = defaultOrder.indexOf(key);
    return at === -1 ? defaultOrder.length + present.indexOf(key) : at;
  };
  const byDefault = [...present].sort((a, b) => rank(a) - rank(b));
  if (!saved) return byDefault;
  const placed = saved.filter((key) => present.includes(key));
  for (const key of byDefault) {
    if (placed.includes(key)) continue;
    // After the nearest card that comes before it in the default and is placed.
    let at = 0;
    for (let index = placed.length - 1; index >= 0; index -= 1) {
      if (rank(placed[index]) < rank(key)) { at = index + 1; break; }
    }
    placed.splice(at, 0, key);
  }
  return placed;
}

// The order after moving one card by `delta` places (-1 up, 1 down), or the
// same order when it cannot move that way.
export function moveHomeCard(order, key, delta) {
  const from = order.indexOf(key);
  const to = from + delta;
  if (from === -1 || to < 0 || to >= order.length || to === from) return order;
  const next = [...order];
  next.splice(from, 1);
  next.splice(to, 0, key);
  return next;
}

// The order to save after a move: the cards on screen in their new order, with
// each saved card that is off screen for now (a list still being read, a card
// with nothing to show) kept after the card it followed in the saved order.
// Saving only the cards on screen dropped the others' places, and they came
// back at their default ones.
export function keepAbsentHomeCards(savedOrder, order) {
  const saved = cleanHomeOrder(savedOrder);
  if (!saved) return order;
  const next = [...order];
  saved.forEach((key, index) => {
    if (next.includes(key)) return;
    const before = saved.slice(0, index).reverse().find((earlier) => next.includes(earlier));
    next.splice(before === undefined ? 0 : next.indexOf(before) + 1, 0, key);
  });
  return next;
}

// The order after a drag that dropped `key` where `overKey` was.
export function dropHomeCard(order, key, overKey) {
  const from = order.indexOf(key);
  const to = order.indexOf(overKey);
  if (from === -1 || to === -1 || from === to) return order;
  return moveHomeCard(order, key, to - from);
}

function settle(request) {
  if (!request || typeof request.then !== "function") return Promise.reject(new Error("home_layout_unavailable"));
  return request.then(({ data, error }) => {
    if (error) throw error;
    return data;
  });
}

function normalize(value) {
  const order = cleanHomeOrder(value?.order);
  return { order, customized: Boolean(order && value?.customized), offerSimpleForm: Boolean(order && value?.offerSimpleForm) };
}

// One write queue per client keeps this page's intent in order. The server
// merges a named Home against its authoritative row, including hidden cards;
// another browser tab's cached read never supplies the other Homes' keys.
const sharedOrders = new WeakMap();

function sharedOrder(client) {
  let shared = sharedOrders.get(client);
  if (!shared) {
    shared = { known: false, order: null, queue: Promise.resolve() };
    sharedOrders.set(client, shared);
  }
  return shared;
}

// The three calls, each for the caller's own order only, and for one Home
// ("member" or a staff hat in STAFF_HOMES). Null without a client (the fixture
// and demo previews), where an order lives only while the page is open.
export function createHomeLayoutApi(client, home = "member") {
  if (!client || typeof client.rpc !== "function") return null;
  const shared = sharedOrder(client);
  // Calls run in the order they were made, a failed one included.
  const inTurn = (task) => {
    const run = shared.queue.then(task, task);
    shared.queue = run.then(() => undefined, () => undefined);
    return run;
  };
  const read = () => settle(client.rpc("open_my_home_layout", { p_surface: HOME_SURFACE })).then(normalize);
  const keep = (value) => {
    shared.known = true;
    shared.order = value.order;
    return value;
  };
  const own = (value) => {
    keep(value);
    const order = value.order ? value.order.filter((key) => homeOwnsKey(home, key)) : [];
    const mine = order.length ? order : null;
    // "Back to the simple form" is the member page's offer.
    return { order: mine, customized: Boolean(mine && value.customized), offerSimpleForm: home === "member" && Boolean(mine && value.offerSimpleForm) };
  };
  const whole = () => (shared.known ? Promise.resolve(shared.order) : read().then(keep).then((value) => value.order));
  // A write whose answer did not arrive may still have landed: the copy is no longer known, so the next write reads the order
  // again before it merges, and a failed read stops that write.
  const forget = (error) => {
    shared.known = false;
    throw error;
  };
  const write = (order) => settle(client.rpc("set_my_home_layout_for_home", { p_surface: HOME_SURFACE, p_home: home, p_order: order })).then(normalize).then(own, forget);
  return {
    open: () => inTurn(() => read().then(own)),
    save: (order) => inTurn(() => whole().then(() => write(order))),
    // Reset returns this Home to its default; the other Homes keep theirs.
    reset: () => inTurn(() => whole().then(() => write(null))),
  };
}
