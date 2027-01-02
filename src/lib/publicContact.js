import { OFFICIAL_SITE } from "./officialSite.js";

// The published contacts of this deployment. Only the official build has any
// (src/lib/officialSite.js); everywhere else there is no contact here and every
// page that would show one says so instead. Each entry is a frozen
// { email, href: "mailto:<email>" } keyed by role (owner, sales, support).
export const PUBLIC_CONTACTS = Object.freeze(Object.fromEntries(
  Object.entries(OFFICIAL_SITE?.contacts ?? {}).map(([role, email]) => [role, Object.freeze({ email, href: `mailto:${email}` })]),
));

// The postal address a commercial page or a footer would print. None yet.
export const PUBLIC_POSTAL_ADDRESS = null;

// The published contact for a role, or null while none is published. Callers
// render their "no address published yet" copy for null; nothing invents one.
export function publicContact(role) {
  const entry = Object.hasOwn(PUBLIC_CONTACTS, role) ? PUBLIC_CONTACTS[role] : null;
  return entry && typeof entry.email === "string" && entry.email ? entry : null;
}
