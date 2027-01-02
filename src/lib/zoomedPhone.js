// The zoomed-phone tier: a 390 pixel phone at 200% zoom lays a
// page out 195 pixels wide. Its sheets (src/zoomedPhone, named by main.jsx) load
// only when the page is narrower than 320 pixels, so nobody else downloads
// them. A person who zooms in later gets them then. A load that
// fails is tried once more at once, then again when the page next becomes
// narrower than 320 pixels. Never rejects: without the sheets the page still
// opens, less tidy.
export const ZOOMED_PHONE_QUERY = "(max-width: 319px)";

export function watchZoomedPhone(view, load) {
  const query = view.matchMedia?.(ZOOMED_PHONE_QUERY);
  if (!query) return Promise.resolve();
  const apply = () => (query.matches
    ? Promise.resolve().then(load).catch(load).then(() => query.removeEventListener?.("change", apply), () => {}) // swallow-ok: layout only; the next time the page gets narrow tries again
    : Promise.resolve());
  query.addEventListener?.("change", apply);
  return apply();
}
