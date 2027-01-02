import { lookup } from "./runtime.js";

const saveCopy = {
  en: {
    changedZone: "Your group’s time zone changed. Check the time shown and add the reminder again.",
    checkZone: "We couldn’t confirm your group’s time zone. Check the time and try again.",
    draftChanged: "The reminder changed before it was saved. Check it and try again.",
    titleMissing: "Enter what you want to remember.",
    unconfirmed: "We couldn’t confirm that your reminder was saved. Reopen Reminders and check the list before adding it again.",
    limited: "The service is limiting requests. Wait a moment, then reopen Reminders to check whether it was saved.",
    verify: "Verify your sign-in before adding this reminder.",
  },
  es: {
    changedZone: "Cambió la zona horaria de tu grupo. Revisa la hora indicada y vuelve a añadir el recordatorio.",
    checkZone: "No pudimos confirmar la zona horaria de tu grupo. Revisa la hora e inténtalo de nuevo.",
    draftChanged: "El recordatorio cambió antes de guardarse. Revísalo e inténtalo de nuevo.",
    titleMissing: "Escribe qué quieres recordar.",
    unconfirmed: "No pudimos confirmar que se guardara tu recordatorio. Vuelve a abrir Recordatorios y revisa la lista antes de añadirlo de nuevo.",
    limited: "El servicio está limitando las solicitudes. Espera un momento y vuelve a abrir Recordatorios para ver si se guardó.",
    verify: "Verifica tu inicio de sesión antes de añadir este recordatorio.",
  },
};

export function personalReminderSaveText(lang, reason) {
  return lookup(saveCopy, lang, reason);
}
