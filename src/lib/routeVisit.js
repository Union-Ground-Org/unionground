// Which visit of a page the reader is on: switching to a view or a tab replays its entrance every time, charts and
// counting numbers included, while a data refresh on the same page never does.
// A visit is one stay on one address (its path; the query and hash are
// filters and anchors, not pages). App notes every route change; a chart or
// number that renders first on a new address notes it itself, so the count is
// right whichever reads it first.
let lastPath = null;
let visit = 0;

function normalPath(path) {
  const bare = String(path ?? "").split(/[?#]/, 1)[0];
  return bare.replace(/\/+$/, "") || "/";
}

function currentPath() {
  return normalPath(globalThis.window?.location?.pathname ?? "/");
}

/** Notes the address being shown; returns that stay's visit number. */
export function noteRouteVisit(path = currentPath()) {
  const next = normalPath(path);
  if (next !== lastPath) {
    lastPath = next;
    visit += 1;
  }
  return visit;
}

/** The current visit number (noting the address first). */
export function currentRouteVisit() {
  return noteRouteVisit();
}

/** True once the reader has switched page at least once since the load. */
export function switchedSinceLoad() {
  return currentRouteVisit() > 1;
}

// The motion set comes with the workspace layout's layout, which this theme shares (owner): charts draw again and
// figure tiles count in on a switch wherever the page is drawn in that layout,
// in the classic shell. Everywhere else a chart arrives once per page load.
const MOTION_SET_SCOPE = ".sg-app[data-fern-layout]:not(.ugalt)";

/** True when the page is drawn in the look that has the motion set. */
export function motionSetShown(doc = globalThis.document) {
  try {
    return Boolean(doc?.querySelector?.(MOTION_SET_SCOPE));
  } catch {
    // swallow-ok: a document that cannot be queried has no motion set.
    return false;
  }
}

// Test-only: forget every visit.
export function resetRouteVisits() {
  lastPath = null;
  visit = 0;
}
