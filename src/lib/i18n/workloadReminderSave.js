import { MemberApiError } from "../memberApiError.js";
import { lookup } from "./runtime.js";

const copy = {
  en: {
    unconfirmed: "We couldn’t confirm that the reminder schedule was saved. Reload and check the schedule before trying again.",
    verify: "Verify your sign-in before saving the reminder schedule.",
    invalid: "The schedule wasn’t saved. Check the frequency, day, time and time zone.",
    calculation: "The next reminder time couldn’t be calculated. The schedule wasn’t saved.",
  },
  es: {
    unconfirmed: "No pudimos confirmar que se guardara la programación. Recarga y compruébala antes de volver a intentarlo.",
    verify: "Verifica tu inicio de sesión antes de guardar la programación de recordatorios.",
    invalid: "No se guardó la programación. Revisa la frecuencia, el día, la hora y la zona horaria.",
    calculation: "No se pudo calcular la hora del próximo recordatorio. No se guardó la programación.",
  },
};

// These are the endpoint's own refusals. The adapter preserves their text
// and code, but a lost reply or a gateway failure cannot prove a save failed.
const refusals = new Map([
  ["42501 Workload reminders: authentication required", "verify"],
  ["22023 Workload reminders: invalid workload reminder schedule", "invalid"],
  ["22023 Workload reminders: could not calculate workload reminder", "calculation"],
]);

export function workloadReminderSaveFailureText(lang, error) {
  const key = error instanceof MemberApiError ? refusals.get(`${error.code} ${error.message}`) : undefined;
  return lookup(copy, lang, key ?? "unconfirmed");
}
