import { PUBLIC_ROUTE_METADATA } from "../lib/publicPageMetadata.js";

// Public copy names email addresses, the deletion-request address and the
// site's own pages as plain words ("email support@example.org", "at
// /join", "at example.org/privacy/deletion-request"). The signed-out audit
// of December 7, 2026 found them printed as plain text that does not look or
// act like a link. This renders such a sentence with each of them as
// a real link, and leaves the published wording exactly as it is: the legal
// summaries are versioned text, so only the presentation changes.
//
// A path is linked only when it is one of the site's public routes
// (PUBLIC_ROUTE_METADATA), so "and/or" or a date never turns into a link.

const PUBLIC_PATHS = new Set(Object.keys(PUBLIC_ROUTE_METADATA).filter((path) => path !== "/"));

// One pass over the text: an email address, the site's own address with a
// path, or a bare path that starts a word. Trailing sentence punctuation is
// never part of the match.
const TOKEN = /([A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,})|(?:https?:\/\/)?(?:www\.)?unionground\.(?:org|net)(\/[a-z0-9/-]*[a-z0-9])|(?<![\w/.:-])(\/[a-z0-9]+(?:[/-][a-z0-9]+)*)(?![\w/-])/gu;

/** The parts of `text`: strings, and { href, label } for each link found. */
export function linkParts(text) {
  const source = String(text ?? "");
  const parts = [];
  let last = 0;
  for (const match of source.matchAll(TOKEN)) {
    const [whole, email, sitePath, barePath] = match;
    let href = null;
    if (email) {
      href = `mailto:${email}`;
    } else if (sitePath && PUBLIC_PATHS.has(sitePath)) {
      href = sitePath;
    } else if (barePath && PUBLIC_PATHS.has(barePath)) {
      href = barePath;
    }
    if (!href) continue;
    if (match.index > last) parts.push(source.slice(last, match.index));
    parts.push({ href, label: whole });
    last = match.index + whole.length;
  }
  if (last < source.length) parts.push(source.slice(last));
  return parts;
}

export function LinkedText({ text }) {
  return linkParts(text).map((part, index) => (typeof part === "string"
    ? part
    // A key per position: the same address can appear twice in one sentence.
    : <a key={`${index}-${part.href}`} href={part.href}>{part.label}</a>));
}
