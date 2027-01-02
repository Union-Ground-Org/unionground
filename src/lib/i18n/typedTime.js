import { lookup } from "./runtime.js";

const typedTimeCopy = {
  en: {
    review: "Check the time zone and enter the time again.",
    clock: "Times here are in {zone}.",
    kept: "The saved time stays as it is. You can change it once your group's time zone has loaded.",
    unavailable: "Your group's time zone is not available yet, so a time can't be saved. Reload the page and try again.",
  },
  es: {
    review: "Revisa la zona horaria y vuelve a ingresar la hora.",
    clock: "Las horas de este formulario usan la zona {zone}.",
    kept: "La hora guardada se queda como está. Podrás cambiarla cuando se cargue la zona horaria de tu grupo.",
    unavailable: "La zona horaria de tu grupo todavía no está disponible, así que no se puede guardar una hora. Vuelve a cargar la página e inténtalo de nuevo.",
  },
};

export function typedTimeText(lang, key, values = {}) {
  return lookup(typedTimeCopy, lang, key, values);
}
