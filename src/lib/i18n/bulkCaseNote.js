import { MemberApiError } from "../memberApiError.js";
import { lookup } from "./runtime.js";

const copy = {
  en: {
    summary: "Confirmed: note saved for {done} of {total} issues.",
    unconfirmed: "We couldn't confirm this note was saved. Check this issue before trying again.",
    access: "You need campaign lead access and a verified sign-in. The note wasn't saved.",
    unavailable: "This issue is unavailable for adding a note. The note wasn't saved.",
    length: "Enter a note with 1 to 4,000 characters. The note wasn't saved.",
  },
  es: {
    summary: "Confirmado: nota guardada en {done} de {total} asuntos.",
    unconfirmed: "No pudimos confirmar si se guardó la nota. Revisa este asunto antes de volver a intentarlo.",
    access: "Necesitas acceso de líder de campaña y un inicio de sesión verificado. No se guardó la nota.",
    unavailable: "No se puede añadir una nota a este asunto. No se guardó la nota.",
    length: "Escribe una nota de 1 a 4000 caracteres. No se guardó la nota.",
  },
};

// coordinator_add_case_note and its case check raise these refusals before
// inserting the note. The adapter keeps their code and message, not HTTP
// status; a lost response alone cannot establish whether a note was saved.
const refusalKeys = new Map([
  ["42501 Add coordinator case note: coordinator role required", "access"],
  ["42501 Add coordinator case note: case unavailable", "unavailable"],
  ["22023 Add coordinator case note: case unavailable", "unavailable"],
  ["22023 Add coordinator case note: note must be 1-4000 characters", "length"],
]);

export function bulkCaseNoteFailureText(lang, error) {
  const key = error instanceof MemberApiError
    ? refusalKeys.get(`${error.code} ${error.message}`) ?? "unconfirmed"
    : "unconfirmed";
  return lookup(copy, lang, key);
}

export function bulkCaseNoteSummary(lang, done, total) {
  return lookup(copy, lang, "summary", { done, total });
}
