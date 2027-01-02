// REQ-UNIONGROUND-LANGUAGES-ARE-A-PAIR-NOT-A-LIST-20261122 (#9520), database
// step A: migration 20261206104040 re-emits each function that refused any
// language outside English and Spanish, changing only that test from
// `x not in ('en','es')` to `not private.is_language(x)`. A test that pins a
// function's body byte for byte compares both sides through this fold, so the
// pin still proves nothing else changed. The pair's spacing differs between
// older migrations, so both spellings fold to one text.
export const LANGUAGE_REGISTRY_MIGRATION = "20261206104040_languages_registry_and_record_translations";

export function foldLanguageRegistry(text) {
  return String(text)
    .replace(/not private\.is_language\(([^()]*(?:\([^()]*\)[^()]*)*)\)/g, "$1 not in ('en', 'es')")
    .replace(/not in \(\s*'en'\s*,\s*'es'\s*\)/g, "not in ('en', 'es')")
    .replace(/array array\(select code from private\.languages order by position\)/g, "array array['en', 'es']")
    .replace(/array\[\s*'en'\s*,\s*'es'\s*\]/g, "array['en', 'es']");
}
