import { lookup } from "./runtime.js";

const catalogue = {
  en: {
    "automationSource.invalidLink": "This link doesn’t identify an automation source. Go back and open the record again.",
    "automationSource.refused": "This session can’t use the selected source. Go back to the record to check whether you can still access it.",
    "automationSource.unconfirmed": "The selected source couldn’t be checked. Reload this page to try again.",
    "automationSource.browseAll": "You can still browse recipes for all workflows.",
  },
  es: {
    "automationSource.invalidLink": "Este enlace no identifica un origen para la automatización. Regresa y vuelve a abrir el registro.",
    "automationSource.refused": "Esta sesión no puede usar el origen seleccionado. Vuelve al registro para comprobar si todavía tienes acceso.",
    "automationSource.unconfirmed": "No se pudo comprobar el origen seleccionado. Vuelve a cargar esta página para intentarlo de nuevo.",
    "automationSource.browseAll": "Puedes seguir explorando las recetas de todos los flujos.",
  },
};

export function automationSourceT(lang, key) {
  return lookup(catalogue, lang, `automationSource.${key}`);
}
