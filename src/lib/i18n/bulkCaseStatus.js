import { MemberApiError } from "../memberApiError.js";
import { lookup } from "./runtime.js";

const copy = {
  en: {
    unconfirmed: "We couldn’t confirm the status change. Reload the issue list and check the statuses before trying again.",
    verify: "Verify your sign-in before changing these issue statuses.",
    unavailable: "This selection isn’t available for a status change. Reload the issue list and select again.",
    conflict: "A selected issue’s status changed. Reload the issue list before trying again.",
    newer: "Someone changed a selected issue after you opened this list, so no status was changed. Reload the issue list, check the issues and select again.",
    refused: "The status change wasn’t accepted. Reload the issue list before trying again.",
    refresh: "The statuses were saved, but the issue list couldn’t refresh. Reload the list to see the changes.",
    noneSelected: "Select at least one issue in the list above.",
    chooseStatus: "Choose the new status for the selected issues.",
  },
  es: {
    unconfirmed: "No pudimos confirmar el cambio de estado. Recarga la lista de asuntos y revisa los estados antes de volver a intentarlo.",
    verify: "Verifica tu inicio de sesión antes de cambiar el estado de estos asuntos.",
    unavailable: "No se puede cambiar el estado de los asuntos seleccionados. Recarga la lista de asuntos y vuelve a seleccionarlos.",
    conflict: "Cambió el estado de un asunto seleccionado. Recarga la lista de asuntos antes de volver a intentarlo.",
    newer: "Alguien cambió un asunto seleccionado después de que abriste esta lista, así que no se cambió ningún estado. Recarga la lista de asuntos, revísalos y vuelve a seleccionarlos.",
    refused: "No se aceptó el cambio de estado. Recarga la lista de asuntos antes de volver a intentarlo.",
    refresh: "Se guardaron los estados, pero no se pudo actualizar la lista de asuntos. Recarga la lista para ver los cambios.",
    noneSelected: "Selecciona al menos un asunto de la lista de arriba.",
    chooseStatus: "Elige el nuevo estado para los asuntos seleccionados.",
  },
};

// The adapter keeps the SQLSTATE and labelled message, but not HTTP status.
// These exact refusals happen before the RPC writes the batch.
const refusalKeys = new Map([
  ["42501 Bulk update cases: mfa required", "verify"],
  ["P0002 Bulk update cases: case selection is not authorized", "unavailable"],
  ["PT409 Bulk update cases: case status changed", "conflict"],
  ["PT409 Bulk update cases: case changed", "newer"],
  ["22023 Bulk update cases: select 1 to 100 cases", "refused"],
  ["22023 Bulk update cases: invalid status", "refused"],
]);

export function bulkCaseStatusFailureText(lang, error) {
  const key = error instanceof MemberApiError ? refusalKeys.get(`${error.code} ${error.message}`) : undefined;
  return lookup(copy, lang, key ?? "unconfirmed");
}

export function bulkCaseStatusRefreshText(lang) {
  return lookup(copy, lang, "refresh");
}

// Why Update selected is held before any request. A mixed selection
// keeps its own caseBulk.mixedStatus line, passed in by the caller.
export function bulkCaseStatusHoldText(lang, { selectedCount, nextStatus, mixedStatusText }) {
  if (selectedCount === 0) return lookup(copy, lang, "noneSelected");
  if (mixedStatusText) return mixedStatusText;
  return nextStatus ? null : lookup(copy, lang, "chooseStatus");
}
