// The one name under which /api/runtime-config leaves the site's settings on
// the page (api/_lib/runtimeConfig.js writes it, and the static demo's own
// answer in scripts/lib/demo-site.mjs). Every reader goes through here, so the
// writer and its readers cannot drift apart.
export const RUNTIME_CONFIG_NAME = "__UNIONGROUND_RUNTIME_CONFIG__";

/** The settings object, or undefined while the settings script has not run. */
export function runtimeConfigOf(scope = globalThis) {
  return scope[RUNTIME_CONFIG_NAME];
}
