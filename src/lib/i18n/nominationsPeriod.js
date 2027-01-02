import { lookup } from "./runtime.js";

const copy = {
  en: { draftUnavailable: "This ballot is no longer available as a draft here. Reopen Campaigns to check it." },
  es: { draftUnavailable: "Esta votación ya no está disponible aquí como borrador. Vuelve a abrir Campañas para revisarla." },
};

export function nominationsPeriodText(lang, key) {
  return lookup(copy, lang, key);
}
