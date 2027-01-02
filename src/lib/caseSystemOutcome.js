// A step move the product recorded itself carries a token, not a person's
// words. The website names it from its catalogue (caseworkApi.js,
// formatCaseworkOutcome); the case packet and the phone apps, which cannot load
// that catalogue, name it here in the same words.
const SYSTEM_OUTCOMES = {
  board_move: { en: "Moved on the issue board.", es: "Movido en el tablero de asuntos." },
  procedure_migration: { en: "The issue moved to a step in the updated procedure.", es: "El asunto pasó a un paso del procedimiento actualizado." },
};

// A move that takes back the one before it carries its reason after
// this prefix, written by casework_take_back_step.
const TAKEN_BACK = "Taken back: ";
const TAKEN_BACK_WORDS = { en: "Taken back: {reason}", es: "Deshecho: {reason}" };

/**
 * @param {unknown} outcome
 * @returns {string | null} the reason a move was taken back for, else null
 */
export function takenBackReason(outcome) {
  return typeof outcome === "string" && outcome.startsWith(TAKEN_BACK) ? outcome.slice(TAKEN_BACK.length).trim() : null;
}

/**
 * @param {unknown} outcome
 * @param {string} lang
 * @returns {string} the sentence for a token, else the recorded text as written
 */
export function caseMoveOutcomeText(outcome, lang) {
  const text = typeof outcome === "string" ? outcome.trim() : "";
  const reason = takenBackReason(text);
  if (reason !== null) return TAKEN_BACK_WORDS[lang === "es" ? "es" : "en"].replace("{reason}", () => reason);
  if (!Object.hasOwn(SYSTEM_OUTCOMES, text)) return text;
  return SYSTEM_OUTCOMES[text][lang === "es" ? "es" : "en"];
}
