import "../../src/lib/i18n/allLanguages.js";
import { catalogue } from "../../src/lib/i18n.js";

// The English a public page serves before any script runs: its own heading and
// opening text, from the copy the page itself draws, so the two cannot drift.
// Before this, every page served Home's words under its own title. A page that
// draws its words from data, or that has no such copy, serves its registered
// title and description.
const escape = (value) => String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const p = (text) => `<p>${escape(text)}</p>`;
const link = ([href, name]) => `<a href="${escape(href)}">${escape(name)}</a>`;

const PAGE_LINKS = [["/about", "About"], ["/contact", "Contact"], ["/privacy", "Privacy"], ["/terms", "Terms"]];

// Each page's own title key and opening text key.
const PAGE_COPY = {
  "/about": ["about.title", "about.intro"],
  "/contact": ["contact.title", "contact.intro"],
  "/privacy": ["legal.privacy.title", "legal.privacy.intro"],
  "/terms": ["legal.terms.title", "legal.terms.intro"],
  "/accessibility": ["legal.accessibility.title", "legal.accessibility.intro"],
  "/accessibility/statement": ["legal.accessibilityStatement.title", "legal.accessibilityStatement.intro"],
  "/ai-disclosure": ["legal.aiDisclosure.title", "legal.aiDisclosure.intro"],
  "/retention": ["legal.retention.title", "legal.retention.intro"],
  "/privacy/deletion-request": ["legal.deletionRequest.title", "legal.deletionRequest.intro"],
  "/subprocessors": ["subprocessors.title", "subprocessors.intro"],
  "/telemetry": ["telemetry.title", "telemetry.intro"],
  "/pilot": ["pilot.title", "pilot.intro"],
  "/press": ["press.title", "press.intro"],
  "/pricing": ["pricing.title", "pricing.intro"],
};

function words(key) {
  const text = key ? catalogue.en[key] : null;
  return typeof text === "string" && text ? text : null;
}

export function servedPageText(route, metadata) {
  const [title, intro] = PAGE_COPY[route] ?? [];
  const heading = words(title) ?? metadata.title.replace(/ \| Union Ground$/, "");
  return [`<h1>${escape(heading)}</h1>`, p(words(intro) ?? metadata.description), `<p>${PAGE_LINKS.map(link).join(" · ")}</p>`].join("\n        ");
}
