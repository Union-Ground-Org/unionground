import { lookup } from "./runtime.js";

const catalogue = {
  en: {
    "automation.run.previewExpired": "This preview expired. Select Cancel, then Preview to create a new one.",
    "automation.run.previewVersionMismatch": "This preview doesn't match an active, approved version. Select Cancel and reload the page to check the latest version.",
  },
  es: {
    "automation.run.previewExpired": "Esta vista previa venció. Selecciona Cancelar y luego Vista previa para crear una nueva.",
    "automation.run.previewVersionMismatch": "Esta vista previa no corresponde a una versión activa y aprobada. Selecciona Cancelar y recarga la página para revisar la versión más reciente.",
  },
};

export function automationRunPreviewExpired(lang) {
  return lookup(catalogue, lang, "automation.run.previewExpired");
}

export function automationRunPreviewVersionMismatch(lang) {
  return lookup(catalogue, lang, "automation.run.previewVersionMismatch");
}
