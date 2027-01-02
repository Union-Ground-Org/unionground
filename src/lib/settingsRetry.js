import { runtimeConfigOf } from "./runtimeConfigName.js";

// index.html loads the site's settings once, from a script tag
// before the app. A connection that changes at that moment (Wi-Fi to mobile, a
// VPN) loses that one request, and the app then has no server to talk to.
// These helpers ask for the settings again. The app's modules read them while
// they load, so a page that got them late has to load once more.
const SETTINGS_URL = "/api/runtime-config";

// The pause before each try, about seven seconds in all.
export const SETTINGS_RETRY_PAUSES_MS = Object.freeze([0, 700, 2_000, 4_000]);

// True when the script never ran. A server that answered without a backend
// left an object, which another load cannot change. Local development and unit
// tests take their settings from VITE_* values, so nothing is missing there.
export function settingsNeverArrived(scope = globalThis, fromScript = !import.meta.env.DEV) {
  return fromScript && !runtimeConfigOf(scope);
}

export async function settingsAnswer({ fetchImpl = globalThis.fetch, timeoutMs = 5_000 } = {}) {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), timeoutMs);
  try {
    const response = await fetchImpl(SETTINGS_URL, { cache: "no-store", signal: abort.signal });
    return response.ok && (await response.text()).includes('"configured":true');
  } catch { // swallow-ok: a lost request is this helper's ordinary case; the caller tries again and then says so on the page.
    return false;
  } finally {
    clearTimeout(timer);
  }
}

// The page reloads by itself once: a load that was already a reload leaves the
// next one to the person, so a settings request that keeps getting lost can
// never turn into a page that reloads forever. Nothing is stored for it.
export function mayReloadByItself(performance = globalThis.performance) {
  // Safari 14 has only the older performance.navigation (1 is a reload).
  const type = performance?.getEntriesByType?.("navigation")?.[0]?.type ?? performance?.navigation?.type;
  return type !== undefined && type !== "reload" && type !== 1;
}
