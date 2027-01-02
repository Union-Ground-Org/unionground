// The case procedure tree's words, shared by the website and both phone apps without the full
// catalogue, as ./memberCasework.js is. The only declaration of every
// `procedureTree.` key.
import { lookup } from "./runtime.js";

export const caseProcedureTreeCatalogue = {
  en: {
  },
  es: {
  },
};

export function caseProcedureTreeT(lang, key, vars) {
  return lookup(caseProcedureTreeCatalogue, lang, key, vars);
}
