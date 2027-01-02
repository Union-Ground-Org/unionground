// The recorded case outcome as the member reads it.
// Web only, outside the src/lib/i18n.js barrel: the barrel and its Spanish
// table are published legal surface that changes only in a legal release, and
// the native app (English only) keeps its own copy. This file is the ONLY
// declaration of every `caseOutcome.` key; read them through caseOutcomeT.
// The phones load this file with the case packet, inside a byte budget: words that only
// the coordinator's page shows stand in coordinatorOutcome.js.
import { lookup } from "./runtime.js";

export const caseOutcomeCatalogue = {
  en: {
    "caseOutcome.title": "How your issue ended",
    "caseOutcome.recordedOn": "Recorded {date}",
    "caseOutcome.kind.upheld": "Upheld",
    "caseOutcome.kind.settled": "Settled",
    "caseOutcome.kind.withdrawn": "Withdrawn",
    "caseOutcome.kind.denied": "Denied",
    "caseOutcome.kind.other": "Other",
    "caseOutcome.loadError": "The outcome of your issue could not be loaded.",
    "caseOutcome.staleError": "The outcome could not be refreshed. What is shown may be out of date.",
    "caseOutcome.loading": "Loading the outcome of your issue…",
    "caseOutcome.none": "There is no outcome to show for your issue yet.",
    "caseOutcome.retry": "Try again",
  },
  es: {
    "caseOutcome.title": "Cómo terminó tu asunto",
    "caseOutcome.recordedOn": "Registrado el {date}",
    "caseOutcome.kind.upheld": "Sostenido",
    "caseOutcome.kind.settled": "Acuerdo",
    "caseOutcome.kind.withdrawn": "Retirado",
    "caseOutcome.kind.denied": "Denegado",
    "caseOutcome.kind.other": "Otro",
    "caseOutcome.loadError": "No se pudo cargar el resultado de tu asunto.",
    "caseOutcome.staleError": "No se pudo actualizar el resultado. Lo que se muestra puede estar desactualizado.",
    "caseOutcome.loading": "Cargando el resultado de tu asunto…",
    "caseOutcome.none": "Todavía no hay un resultado que mostrar para tu asunto.",
    "caseOutcome.retry": "Intentar de nuevo",
  },
};

export function caseOutcomeT(lang, key, vars) {
  return lookup(caseOutcomeCatalogue, lang, key, vars);
}

// The label key for a stored outcome. Own-property lookup only; an unknown
// value reads as Other rather than a raw key.
const OUTCOME_KINDS = Object.freeze(["upheld", "settled", "withdrawn", "denied", "other"]);
export function caseOutcomeLabelKey(outcome) {
  return `caseOutcome.kind.${OUTCOME_KINDS.includes(outcome) ? outcome : "other"}`;
}
