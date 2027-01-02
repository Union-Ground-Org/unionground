// The command palette's notice presenters. notificationBody.js holds
// every system notice's wording and stays out of the member shell, so the
// palette loads it as it opens. A successful load is kept for the page's life.
// A failed one is dropped, so the next opening asks again rather than
// replaying the stored rejection. Inside one load, a failure is retried once
// after a short pause, as lazyView does for route chunks. Chromium keeps a
// failed module fetch for the document, so a chunk the deploy rotated away
// only comes back after a reload; until then notices are simply left out of
// the palette's results.
const RETRY_MS = 600;
let pending = null;

const presenters = ({ notificationBody, notificationPresentation }) => ({ notificationBody, notificationPresentation });

/** @param {() => Promise<any>} [load] @param {number} [retryMs] */
export function loadPaletteNotices(load = () => import("./notificationBody.js"), retryMs = RETRY_MS) {
  pending ??= load()
    .catch(() => new Promise((resolve) => { setTimeout(resolve, retryMs); }).then(load))
    .then(presenters)
    .catch((error) => {
      pending = null;
      throw error;
    });
  return pending;
}
