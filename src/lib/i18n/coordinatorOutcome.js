// What the coordinator's outcome form says on the website. The
// phones never load this file: they have their own words, and caseOutcome.js, which they
// do load, counts toward their byte budget (scripts/lib/mobile-import-graph.mjs).
// The only declaration of every `coordinatorOutcome.` key.
import { lookup } from "./runtime.js";

export const coordinatorOutcomeCatalogue = {
  en: {
    "coordinatorOutcome.confirm": "I confirm this outcome will resolve the issue. The worker will see the outcome and summary.",
    "coordinatorOutcome.changed": "This issue has changed since you opened it, so the outcome was not saved. Your summary is still here. Check the issue as it is now, then confirm and save again.",
    "coordinatorOutcome.notSavedThisTime": "{reference}: this press saved no outcome, because the issue has changed. Open the issue to see what is recorded.",
    "coordinatorOutcome.unconfirmed": "We couldn’t confirm that your outcome was saved. Your summary is still here. Check the issue before trying again.",
    "coordinatorOutcome.unchecked": "We couldn’t check whether an outcome is already recorded for this issue, so this press sent nothing. Your summary is still here. Try again.",
    "coordinatorOutcome.found": "An outcome is already recorded for this issue, so this press did not send yours. Your summary is still here. Read the recorded outcome on this issue first. To replace it, confirm and save again.",
    "coordinatorOutcome.recordedByName": "Recorded by {name}",
    "coordinatorOutcome.recordedByYou": "Recorded by you",
    "coordinatorOutcome.recordedByCoordinator": "Recorded by another campaign lead",
  },
  es: {
    "coordinatorOutcome.confirm": "Confirmo que este resultado resolverá el asunto. El trabajador verá el resultado y el resumen.",
    "coordinatorOutcome.changed": "Este asunto cambió después de que lo abriste, así que no se guardó el resultado. Tu resumen sigue aquí. Revisa cómo está el asunto ahora y luego confirma y guarda de nuevo.",
    "coordinatorOutcome.notSavedThisTime": "{reference}: esta vez no se guardó ningún resultado, porque el asunto cambió. Abre el asunto para ver lo que está registrado.",
    "coordinatorOutcome.unconfirmed": "No pudimos confirmar si se guardó tu resultado. Tu resumen sigue aquí. Revisa el asunto antes de volver a intentarlo.",
    "coordinatorOutcome.unchecked": "No pudimos comprobar si ya hay un resultado registrado para este asunto, así que esta vez no se envió nada. Tu resumen sigue aquí. Inténtalo de nuevo.",
    "coordinatorOutcome.found": "Ya hay un resultado registrado para este asunto, así que esta vez no se envió el tuyo. Tu resumen sigue aquí. Lee primero el resultado registrado en este asunto. Para reemplazarlo, confirma y guarda de nuevo.",
    "coordinatorOutcome.recordedByName": "Registrado por {name}",
    "coordinatorOutcome.recordedByYou": "Registrado por ti",
    "coordinatorOutcome.recordedByCoordinator": "Registrado por otra persona con el rol de líder de campaña",
  },
};

export function coordinatorOutcomeT(lang, key, vars) {
  return lookup(coordinatorOutcomeCatalogue, lang, key, vars);
}

// Who recorded the outcome a coordinator sees. Empty when no person is stored
// with it any more, for example after their account was deleted.
export function outcomeAuthorText(lang, outcome, readerId) {
  if (!outcome?.recordedBy) return "";
  if (outcome.recordedBy === readerId) return coordinatorOutcomeT(lang, "coordinatorOutcome.recordedByYou");
  return outcome.recordedByName
    ? coordinatorOutcomeT(lang, "coordinatorOutcome.recordedByName", { name: outcome.recordedByName })
    : coordinatorOutcomeT(lang, "coordinatorOutcome.recordedByCoordinator");
}
