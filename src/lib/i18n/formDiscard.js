import { isOfflineError } from "../outbox.js";
import { lookup } from "./runtime.js";

const discardFailureCopy = {
  en: {
    unavailable: "This draft isn’t available to discard. Reload Forms to see the current list.",
    pendingFiles: "Wait for attachments to finish uploading, being checked, or being removed before discarding the draft.",
    unconfirmed: "We couldn’t confirm the draft was discarded. Reload Forms and check before trying again.",
  },
  es: {
    unavailable: "Este borrador no se puede descartar. Recarga Formularios para ver la lista actual.",
    pendingFiles: "Espera a que termine la carga, la revisión o la eliminación de los archivos adjuntos antes de descartar el borrador.",
    unconfirmed: "No pudimos confirmar que se descartara el borrador. Recarga Formularios y compruébalo antes de volver a intentarlo.",
  },
};

export function formDiscardFailure(error) {
  if (error?.code === "22023") {
    if (error.message === "Form: form not found") return "unavailable";
    if (error.message === "Form: wait for every attachment to finish") return "pendingFiles";
  }
  if (!error?.code && (!error?.status || error.status === 0) && isOfflineError(error, null)) return "unconfirmed";
  return "failed";
}

export function formDiscardFailureText(lang, reason) {
  return reason === "failed" ? null : lookup(discardFailureCopy, lang, reason);
}
