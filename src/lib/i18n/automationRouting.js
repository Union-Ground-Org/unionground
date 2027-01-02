import { lookup } from "./runtime.js";

const catalogue = {
  en: { "automation.routing.duplicateName": "A routing rule already uses that name. Use a different name." },
  es: { "automation.routing.duplicateName": "Ya hay una regla de enrutamiento con ese nombre. Usa otro nombre." },
};

export function automationRoutingDuplicateName(lang) {
  return lookup(catalogue, lang, "automation.routing.duplicateName");
}
