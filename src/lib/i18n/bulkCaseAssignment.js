import { MemberApiError } from "../memberApiError.js";
import { lookup } from "./runtime.js";

const copy = {
  en: {
    summary: "Assignment confirmed for {done} of {total} issues.",
    unconfirmed: "We couldn't confirm the assignment. Check this issue before trying again.",
    access: "You need issue assignment access and two-step verification. The assignment wasn't saved.",
    missing: "This issue is unavailable for assignment. The assignment wasn't saved.",
    assignee: "A selected person is outside this issue's scope or does not hold the selected role. The assignment wasn't saved.",
  },
  es: {
    summary: "Asignación confirmada en {done} de {total} asuntos.",
    unconfirmed: "No pudimos confirmar la asignación. Revisa este asunto antes de volver a intentarlo.",
    access: "Necesitas acceso para asignar asuntos y verificación en dos pasos. No se guardó la asignación.",
    missing: "Este asunto no está disponible para asignarlo. No se guardó la asignación.",
    assignee: "Una de las personas elegidas está fuera del alcance de este asunto o no tiene el rol seleccionado. No se guardó la asignación.",
  },
};

// Match only refusals raised by assign_member_case. It deliberately returns
// the same P0002 for a missing case and one outside the caller's scope.
// MemberApiError keeps the code and message, but drops the HTTP status.
const refusalKeys = new Map([
  ["42501 Case assignment: coordinator role and MFA required", "access"],
  ["P0002 Case assignment: case not found", "missing"],
  ["23514 Case assignment: steward is outside case scope or lacks role", "assignee"],
  ["23514 Case assignment: coordinator is outside case scope or lacks role", "assignee"],
]);

export function bulkCaseAssignmentFailureText(lang, error) {
  const key = error instanceof MemberApiError
    ? refusalKeys.get(`${error.code} ${error.message}`) ?? "unconfirmed"
    : "unconfirmed";
  return lookup(copy, lang, key);
}

export function bulkCaseAssignmentSummary(lang, done, total) {
  return lookup(copy, lang, "summary", { done, total });
}
