// The languages Union Ground ships, in one list
// (REQ-UG-LANGUAGES-ARE-A-PAIR-NOT-A-LIST-20261122). A reader that
// accepts, refuses or normalises a language code takes it from here, so adding
// a language is translation work plus one entry in this list, not an edit in
// every reader. The shipped list is English and Spanish: an entry is added only on purpose, never
// by a setting. No imports: the API and the phone import this module too.
// The ordered entries identify shipped languages and their display names.
export const LANGUAGE_NAME_KEYS = Object.freeze({ en: "auth.langEnglish", es: "auth.langSpanish" });
export const SHIPPED_LANGUAGES = Object.freeze(Object.keys(LANGUAGE_NAME_KEYS));
// Each shipped language named in itself, the label on the phone's language
// buttons (Account, member and chapter invitations). Same codes, same order.
export const LANGUAGE_SELF_NAMES = Object.freeze({ en: "English", es: "Español" });
export const DEFAULT_LANGUAGE = "en";

export function isShippedLanguage(code, languages = SHIPPED_LANGUAGES) {
  return typeof code === "string" && languages.includes(code);
}

// The language a one-tap toggle switches to: the next one in the list, and
// after the last the first. A code outside the list switches to the first.
// An empty fixture list still returns the default rather than undefined.
export function nextLanguage(code, languages = SHIPPED_LANGUAGES) {
  if (!languages.length) return DEFAULT_LANGUAGE;
  return languages[(languages.indexOf(code) + 1) % languages.length];
}

// An outside language tag (an identity provider's preferredLanguage, "es-MX",
// "en_US") as a shipped code: the longest shipped code the tag starts with,
// otherwise the default. A shorter code must not shadow a longer list entry.
export function languageFromTag(tag, languages = SHIPPED_LANGUAGES) {
  const text = typeof tag === "string" ? tag.trim().toLowerCase() : "";
  let matched;
  for (const code of languages) {
    if (text.startsWith(code) && (!matched || code.length > matched.length)) matched = code;
  }
  return matched ?? DEFAULT_LANGUAGE;
}
