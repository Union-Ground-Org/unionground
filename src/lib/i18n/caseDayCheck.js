// The words beside a date that was counted from another day than the one it
// should count from. The phone app reads them; its retry button uses `again`.
export const DAY_CHECK_WORDS = Object.freeze({
  en: Object.freeze({
    check: "This date was worked out from another day. Check it.",
    unread: "We could not check what this date was counted from.",
    again: "Try again",
    reading: "Checking what this date was counted from…",
  }),
  es: Object.freeze({
    check: "Esta fecha se calculó a partir de otro día. Revísala.",
    unread: "No pudimos comprobar desde qué día se contó esta fecha.",
    again: "Inténtalo de nuevo",
    reading: "Comprobando desde qué día se contó esta fecha…",
  }),
});

export const dayCheckWords = (lang) => DAY_CHECK_WORDS[lang === "es" ? "es" : "en"];

/** The sentence for one answer of the reader; "" where nothing is to be said. */
export const dayCheckText = (answer, lang) => (answer === "none" ? "" : dayCheckWords(lang)[answer] ?? "");
