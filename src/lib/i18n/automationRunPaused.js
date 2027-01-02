import { lookup } from "./runtime.js";

const catalogue = {
  en: { "automation.run.paused": "Organization automation is paused. Select Cancel and reload the page to check the master switch." },
  es: { "automation.run.paused": "La automatización de la organización está en pausa. Selecciona Cancelar y recarga la página para comprobar el estado del interruptor general." },
};

export function automationRunPaused(lang) {
  return lookup(catalogue, lang, "automation.run.paused");
}
