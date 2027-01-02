import { DEFAULT_DEMO_HOST, isDemoHost } from "./demoOrigin.js";

// The Product analytics switch, the demo's ?sg_analytics= command and the
// abort signal workspace page views wait on. Vendor-free, so the entry chunk
// honors the switch before src/lib/observability.js (Sentry and PostHog) has
// loaded; both modules share this one state.
export const DEMO_ANALYTICS_PREFERENCE_KEY = "sg-demo-analytics-disabled";
const DEMO_ANALYTICS_QUERY_KEY = "sg_analytics";

function defaultBrowserStorage() {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

// REQ-UG-VISIBLE-ANALYTICS-OPT-OUT-20261016: this browser's Product
// analytics switch governs every product-analytics producer on this website
// (workspace page views, and PostHog on the public demo). The stored key is the
// authority, shared by every tab; a choice the browser refused to save holds
// for this page; an unreadable store counts as off.
// The browser can grant or revoke access during this page's lifetime. Keep
// one override for the page, not one per result of the localStorage getter.
// Explicitly supplied stores (including null) are independent of that page.
const browserPage = {};
const noStore = {};
const unsavedChoices = new WeakMap();
let analyticsAbort = new AbortController();

function preferenceScope(storage = browserPage) {
  return storage ?? noStore;
}

function storedDisabled(storage = defaultBrowserStorage()) {
  if (!storage) return null;
  try {
    // Enabling removes the key. An unexpected value is not permission.
    return storage.getItem(DEMO_ANALYTICS_PREFERENCE_KEY) !== null;
  } catch { // swallow-ok: an unreadable preference is unknown, which keeps analytics off.
    return null;
  }
}

function writeAnalyticsPreference(storage, disabled) {
  if (!storage) return false;
  try {
    if (disabled) storage.setItem(DEMO_ANALYTICS_PREFERENCE_KEY, "true");
    else storage.removeItem(DEMO_ANALYTICS_PREFERENCE_KEY);
    return true;
  } catch {
    return false;
  }
}

// A browser override affects collection, never the choice shown in Settings.
export function browserPrivacySignal(navigatorLike = typeof navigator === "undefined" ? null : navigator,
  windowLike = typeof window === "undefined" ? null : window) {
  const dnt = String(navigatorLike?.doNotTrack ?? windowLike?.doNotTrack ?? navigatorLike?.msDoNotTrack ?? "");
  return dnt === "1" || dnt === "yes" || navigatorLike?.globalPrivacyControl === true;
}

export function isDemoAnalyticsEnabled({ storage } = {}) {
  const scope = preferenceScope(storage);
  const unsaved = unsavedChoices.get(scope);
  if (unsaved?.disabled) return false;
  const stored = storedDisabled(storage);
  if (unsaved) {
    // A refused On applies here, but cannot mask a newly readable Off or
    // revive after access changes and the saved preference takes over.
    if (unsaved.prior === stored) return true;
    unsavedChoices.delete(scope);
  }
  return stored === false;
}

// Returns whether the choice was saved; one the browser refused to save still
// holds for this page.
export function recordAnalyticsChoice(storage, disabled) {
  const scope = preferenceScope(storage);
  const target = storage === undefined ? defaultBrowserStorage() : storage;
  const wrote = writeAnalyticsPreference(target, disabled);
  const prior = storedDisabled(target);
  if (wrote && prior === disabled) {
    unsavedChoices.delete(scope);
    return true;
  }
  // A write that appeared to succeed but disagrees with the readback is
  // ambiguous. Never report it as saved or use it to enable capture.
  unsavedChoices.set(scope, { disabled: disabled || wrote, prior });
  return false;
}

// Aborted the moment analytics is turned off, so a page-view request still
// waiting on authentication never reaches the network.
export function productAnalyticsSignal() {
  return analyticsAbort.signal;
}

export function setProductAnalyticsSignal(enabled) {
  if (!enabled) analyticsAbort.abort();
  else if (analyticsAbort.signal.aborted) analyticsAbort = new AbortController();
}

// Settings follows the switch through this, so a change made in another tab
// shows on a Settings page that is already open.
const analyticsListeners = new Set();

export function subscribeDemoAnalytics(listener) {
  analyticsListeners.add(listener);
  return () => { analyticsListeners.delete(listener); };
}

export function notifyDemoAnalyticsListeners() {
  analyticsListeners.forEach((listener) => listener());
}

// Use synchronous expiry for both scopes used by the SDK. A queued Cookie
// Store deletion could race a new opt-in and erase the replacement identity.
function expireDemoCookie(name) {
  if (!/^ph_[A-Za-z0-9._-]+_posthog$/.test(name)) return;
  try {
    document.cookie = `${name}=; Max-Age=0; Path=/; Secure; SameSite=Lax`;
  } catch { /* swallow-ok: the domain cookie may still be accessible */ }
  try {
    document.cookie = `${name}=; Max-Age=0; Path=/; Domain=${DEFAULT_DEMO_HOST}; Secure; SameSite=Lax`;
  } catch { /* swallow-ok: cookie refusal must not prevent tab cleanup */ }
}

// Withdrawal must also work before the SDK loads or when its release is
// held. Match the pinned SDK's parseName, split entries and tab identifiers;
// never sweep ph_* or delete the switch, consent marker or another project.
export function clearDemoAnalyticsIdentifiers({
  storage = defaultBrowserStorage(),
  hostname = globalThis.window?.location?.hostname,
  preserveSharedIdentity = false,
} = {}) {
  const token = import.meta.env.VITE_POSTHOG_PROJECT_TOKEN?.trim();
  if (!token || !isDemoHost(hostname)) return;
  const encoded = token.replaceAll("+", "PL").replaceAll("/", "SL").replaceAll("=", "EQ");
  const name = `ph_${encoded}_posthog`;
  if (!preserveSharedIdentity) {
    for (const entry of [name, `${name}__flags`, `${name}__surveys`]) {
      try { storage?.removeItem(entry); } catch { /* swallow-ok: still clear the tab if local storage is blocked */ }
    }
    expireDemoCookie(name);
  }
  try {
    const tab = window.sessionStorage;
    tab.removeItem(name);
    tab.removeItem(`${name}_cookie_identity_change_pending`);
    // Masked replay the SDK parked before a reload.
    tab.removeItem(`ph_replay_pending_buffer_${JSON.stringify([token, token])}`);
    for (const suffix of ["window_id", "primary_window_exists", "session_registered_properties"]) {
      tab.removeItem(`ph_${token}_${suffix}`);
    }
  } catch { /* swallow-ok: a blocked session store cannot be cleared */ }
}

export function applyDemoAnalyticsPreferenceFromUrl({
  location = typeof window === "undefined" ? null : window.location,
  history = typeof window === "undefined" ? null : window.history,
  storage,
  hostname = null,
} = {}) {
  if (!location?.href) return null;

  let url;
  try {
    url = new URL(location.href);
  } catch {
    return null;
  }

  const requested = url.searchParams.get(DEMO_ANALYTICS_QUERY_KEY)?.trim().toLowerCase();
  if (requested !== "off" && requested !== "on") return null;

  // Only the public demo honors the URL command; elsewhere the parameter is
  // stripped and the member's Settings switch alone decides.
  const command = isDemoHost(hostname ?? url.hostname) ? requested : null;
  if (command) {
    recordAnalyticsChoice(storage, command === "off");
    if (command === "off") clearDemoAnalyticsIdentifiers({ storage, hostname: hostname ?? url.hostname });
  }

  url.searchParams.delete(DEMO_ANALYTICS_QUERY_KEY);
  try {
    history?.replaceState(history.state, "", `${url.pathname}${url.search}${url.hash}`);
  } catch {
    // Analytics policy must not break navigation in storage/history-restricted browsers.
  }
  return command;
}
