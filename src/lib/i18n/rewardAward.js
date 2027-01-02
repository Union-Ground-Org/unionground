// The Award's words. The
// only declaration of every `rewardAward.` key.
import { lookup } from "./runtime.js";

export const rewardAwardCatalogue = {
  en: {
  },
  es: {
  },
};

export function rewardAwardT(lang, key, vars) {
  return lookup(rewardAwardCatalogue, lang, key, vars);
}
