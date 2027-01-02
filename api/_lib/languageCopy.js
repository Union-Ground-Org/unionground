import { DEFAULT_LANGUAGE, isShippedLanguage } from "../../src/lib/languages.js";

const ENGLISH_LANGUAGE_NAMES = new Intl.DisplayNames("en", { type: "language", fallback: "none" });

export function languageOrDefault(requested) {
  return isShippedLanguage(requested) ? requested : DEFAULT_LANGUAGE;
}

export function languageNameInEnglish(requested) {
  const language = languageOrDefault(requested);
  return ENGLISH_LANGUAGE_NAMES.of(language) ?? language;
}

// These mail formats use the US locale variant. Callers supply their own time zone.
export function usDateLocale(requested) {
  return new Intl.Locale(languageOrDefault(requested), { region: "US" }).toString();
}

export function languageForCopy(copy, requested) {
  return isShippedLanguage(requested) && Object.hasOwn(copy, requested) ? requested : DEFAULT_LANGUAGE;
}

export function copyForLanguage(copy, requested) {
  return copy[languageForCopy(copy, requested)];
}
