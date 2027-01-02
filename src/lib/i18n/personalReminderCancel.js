import { lookup } from "./runtime.js";

const cancelCopy = {
  en: {
    verifySignIn: "Verify your sign-in before cancelling this reminder.",
    unconfirmed: "We couldn’t confirm that your reminder was cancelled. Check the list before trying again.",
    gone: "That reminder is no longer scheduled. If it repeats, look for the next one after refreshing the list.",
  },
  es: {
    verifySignIn: "Verifica tu inicio de sesión antes de cancelar este recordatorio.",
    unconfirmed: "No pudimos confirmar que se cancelara tu recordatorio. Revisa la lista antes de intentarlo de nuevo.",
    gone: "Ese recordatorio ya no está programado. Si se repite, busca el siguiente después de actualizar la lista.",
  },
};

export function personalReminderCancelText(lang, outcome) {
  return lookup(cancelCopy, lang, outcome);
}
