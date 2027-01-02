import { MemberApiError } from "../memberApiError.js";
import { isOfflineError } from "../outbox.js";
import { lookup } from "./runtime.js";

const copy = {
  en: {
    unconfirmed: "We couldn't confirm the status change. Reload the page to check the task before trying again.",
    signIn: "The status change wasn't saved. Verify your sign-in, then try again.",
    staff: "You need a staff role to change this task's status. The status change wasn't saved.",
    unavailable: "This task is unavailable for editing. The status change wasn't saved.",
  },
  es: {
    unconfirmed: "No pudimos confirmar el cambio de estado. Vuelve a cargar la página para revisar la tarea antes de volver a intentarlo.",
    signIn: "No se guardó el cambio de estado. Verifica tu inicio de sesión y vuelve a intentarlo.",
    staff: "Necesitas un rol de personal para cambiar el estado de esta tarea. No se guardó el cambio de estado.",
    unavailable: "No se puede editar esta tarea. No se guardó el cambio de estado.",
  },
};

// update_chapter_task_fields raises these exact refusals before writing.
// The adapter preserves the code and labelled message, not HTTP status.
const refusalKeys = new Map([
  ["42501 Update task: authentication required", "signIn"],
  ["42501 Update task: staff role required", "staff"],
  ["22023 Update task: task unavailable", "unavailable"],
]);

export function taskStatusFailureText(lang, patch, error) {
  // Board reordering and undo can include status in a larger patch, but those
  // actions have their own write paths and should keep their existing copy.
  if (!Object.hasOwn(patch, "status") || Object.keys(patch).length !== 1) return null;
  if (error instanceof MemberApiError) {
    const key = refusalKeys.get(`${error.code} ${error.message}`);
    if (key) return lookup(copy, lang, key);
    // A coded refusal keeps the caller's existing copy. Without a code, the
    // adapter cannot distinguish a lost reply from an intermediary failure.
    if (error.code != null && error.code !== "") return null;
  } else if (!isOfflineError(error, null)) {
    return null;
  }
  return lookup(copy, lang, "unconfirmed");
}
