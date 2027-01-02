import { OFFICIAL_SITE } from "./officialSite.js";

// Sentences that say no operator or address is published yet, and what the
// same place says once they are.
const PUBLISHED = Object.freeze({
  "about.company.title": "publicSite.about.company.title",
  "about.company.body": "publicSite.about.company.body",
  "contact.intro": "publicSite.contact.intro",
  "legal.deletionRequest.email.body": "publicSite.legal.deletionEmail",
  "legal.terms.support.body": "publicSite.legal.termsSupport",
  "legal.accessibilityStatement.feedback.body": "publicSite.legal.accessibilityFeedback",
});

export function publishedCopyKey(key) {
  return OFFICIAL_SITE && Object.hasOwn(PUBLISHED, key) ? PUBLISHED[key] : key;
}
