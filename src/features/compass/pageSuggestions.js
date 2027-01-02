// Full Compass opened from a
// known page offers only the supported suggestions that fit that page, in
// English and Spanish, and none when nothing fits. Every page is a known page,
// Home (today) and the role desks included: they have no subject here, so
// they offer none. Only a Compass with no originating page keeps the role's
// suggestions. "Supported" is decided before this
// (./suggestedQuestions.js groundedSuggestions); this only decides relevance.
// The page-help switch does not change it.
//
// Keep TOPIC_WORDS and COMPASS_PAGE_TOPICS identical to the phone copy in
// apps/mobile/src/lib/compassPageSuggestions.ts (tests/compass-page-suggestions.test.js).
import { classifyDataTopics } from "./dataTopics.js";

// Whole words or phrases, compared without case or accents.
export const TOPIC_WORDS = Object.freeze({
  contract: Object.freeze(["contract", "contracts", "agreement", "article", "articles", "clause", "clauses", "overtime",
    "contrato", "contratos", "convenio", "articulo", "articulos", "clausula", "clausulas", "horas extra"]),
  discipline: Object.freeze(["discipline", "disciplinary", "weingarten", "loudermill", "investigatory",
    "disciplina", "disciplinaria", "disciplinario"]),
  grievance: Object.freeze(["grievance", "grievances", "arbitration", "issue", "issues",
    "queja formal", "quejas formales", "arbitraje", "asunto", "asuntos"]),
  rights: Object.freeze(["right", "rights", "law", "laws", "organizing",
    "derecho", "derechos", "ley", "leyes", "organizar", "organizarnos"]),
  steward: Object.freeze(["steward", "stewards", "committee", "comite", "delegado", "delegada", "delegados", "delegadas"]),
  elections: Object.freeze(["election", "elections", "constitution", "bylaws", "ballot", "vote", "voting",
    "eleccion", "elecciones", "constitucion", "estatutos", "votacion", "voto"]),
});

// The pages whose subject a suggestion can fit. Any other known page offers none.
export const COMPASS_PAGE_TOPICS = Object.freeze({
  rights: Object.freeze(["rights", "discipline", "grievance", "contract"]),
  cases: Object.freeze(["grievance", "discipline"]),
  memberSupport: Object.freeze(["steward", "grievance"]),
  voting: Object.freeze(["elections"]),
  numbers: Object.freeze(["figures"]),
});

function normalized(text) {
  return ` ${String(text).normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
}

export function questionTopics(question) {
  const text = normalized(question);
  const topics = Object.keys(TOPIC_WORDS).filter((topic) => TOPIC_WORDS[topic].some((word) => text.includes(` ${word} `)));
  if (classifyDataTopics(String(question)).length) topics.push("figures");
  return topics;
}

// The suggestions to offer for an originating page key (null: no known page).
export function compassPageSuggestions(list, page) {
  if (!Array.isArray(list) || !page) return list;
  const topics = Object.hasOwn(COMPASS_PAGE_TOPICS, page) ? COMPASS_PAGE_TOPICS[page] : [];
  if (!topics.length) return [];
  return list.filter((question) => questionTopics(question).some((topic) => topics.includes(topic)));
}
