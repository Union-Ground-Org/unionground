import { lookup } from "./runtime.js";

const catalogue = {
  en: { "automation.run.previewUnavailable": "This preview is no longer available. Select Cancel, then View runs to check whether the automation already ran." },
  es: { "automation.run.previewUnavailable": "Esta vista previa ya no está disponible. Selecciona Cancelar y luego Ver ejecuciones para comprobar si la automatización ya se ejecutó." },
};

export function automationPreviewUnavailable(lang) {
  return lookup(catalogue, lang, "automation.run.previewUnavailable");
}
