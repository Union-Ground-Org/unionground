import { lookup } from "./runtime.js";

const copy = {
  en: {
    taskTitleMissing: "Enter a task title.",
    calendarTitleMissing: "Enter a title for the calendar item.",
  },
  es: {
    taskTitleMissing: "Escribe un título para la tarea.",
    calendarTitleMissing: "Escribe un título para el elemento del calendario.",
  },
};

export function taskQuickAddText(lang, key) {
  return lookup(copy, lang, key);
}
