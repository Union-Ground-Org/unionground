// Every signed-in web page carries a stable page id that a
// person can read out to support. The id is the page's explainer key
// (./registry.js), which is already unique per page and test-guarded, written
// in kebab case under "w." for the web: adminJobHealth is w.admin-job-health.
// The phone's screens use "p." (apps/mobile/src/lib/screenIds.ts), with the
// same key part where both show the same page (w.messages, p.messages).
// An id never holds a record id, a person, an organization or a query.
export const WEB_PAGE_ID_PATTERN = /^w\.[a-z0-9]+(?:-[a-z0-9]+)*$/u;

export function webPageId(entry) {
  const key = typeof entry?.key === "string" ? entry.key : "";
  if (!/^[A-Za-z0-9]+$/u.test(key)) return null;
  return `w.${key.replace(/([a-z0-9])([A-Z])/gu, "$1-$2").toLowerCase()}`;
}
