import { lookup } from "./runtime.js";

// The Grievance coordinator's desk asks before a case with unsaved text goes
// away: its row pressed again, another case, another page, chapter or role.
const copy = {
  en: {
    eyebrow: "Unsaved text",
    title: "Leave {reference} without saving?",
    effect: "What you wrote and did not save is discarded.",
    confirm: "Discard and leave",
    saving: "{reference} is still being saved. It stays open until there is an answer.",
  },
  es: {
    eyebrow: "Texto sin guardar",
    title: "¿Salir de {reference} sin guardar?",
    effect: "Se descarta lo que escribiste y no guardaste.",
    confirm: "Descartar y salir",
    saving: "{reference} todavía se está guardando. Sigue abierto hasta que haya una respuesta.",
  },
};

export function caseLeaveText(lang, key, vars) {
  return lookup(copy, lang, key, vars);
}
