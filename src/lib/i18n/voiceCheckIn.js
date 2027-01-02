import { lookup } from "./runtime.js";

const pulseResponseCopy = {
  en: {
    invalidChoice: "That answer isn’t one of the current choices. Reload the page before answering.",
  },
  es: {
    invalidChoice: "Esa respuesta no es una de las opciones actuales. Vuelve a cargar la página antes de responder.",
  },
};

export function voiceCheckInRefusalText(lang, reason) {
  return lookup(pulseResponseCopy, lang, reason);
}
