// REQ-UG-COMPASS-STAFF-DATA-ANSWERS-20261001
//
// The closed set of organization-figure topics Compass can answer for staff,
// and a deterministic classifier shared by /api/guide (authoritative) and the
// web client (which only uses it to pre-select "Our numbers" for a suggested
// question). The old app let the model pick tools
// (de7df4b57c^ lib/claude/tools/index.ts:83-99); here the server decides which
// existing aggregate reads run, so the model never chooses a data access.
import { isFeatureEnabled } from "../../lib/featureSwitches.js";

export const STAFF_DATA_TOPICS = Object.freeze(["caseload", "outcomes", "membership", "health", "bargaining"]);

// Union Ground has no arbitration, no contract articles and no grievance
// steps, so those words select no topic.
const TOPIC_PATTERNS = Object.freeze({
  outcomes: /\b(win|wins|won|winning|outcomes?|resolved|resolutions?|resolution rate|sustained|upheld|settled|settlements?|denied|withdrawn|tasa de éxito|tasa\s+de\s+resoluci[oó]n|ganad\w*|resultados?|resuelt\w*)\b/iu,
  caseload: /\b(caseloads?|overdue|deadlines?|due|backlog|open cases|open issues|queue|workload|vencid\w*|plazos?|casos abiertos|asuntos abiertos|carga)\b/iu,
  membership: /\b(member stats|membership|members|workers|units?|stewards? count|how many members|headcount|miembros|trabajador(?:es|as)|afiliad\w*|unidad(es)?)\b/iu,
  health: /\b(health|engagement|attendance|participation|trends?|trending|active (users|members)|salud|participación|asistencia|tendencias?|evoluciona)\b/iu,
  bargaining: /\b(bargain\w*|proposals?|negotiat\w*|tentative agreement|counter ?proposals?|negociaci\w*|propuestas?|contrapropuestas?)\b/iu,
});

export function classifyDataTopics(question) {
  const text = typeof question === "string" ? question.normalize("NFKC").slice(0, 1200) : "";
  if (!text.trim()) return [];
  return STAFF_DATA_TOPICS.filter((topic) => TOPIC_PATTERNS[topic].test(text));
}

export function validDataTopics(value) {
  if (!Array.isArray(value)) return [];
  return STAFF_DATA_TOPICS.filter((topic) => value.includes(topic));
}

// An Advisor, Admin or President cannot open the cases that are
// counted, so Compass gives them no case figure of any size. Grievance
// coordinators and Stewards keep theirs. A person who also holds one of the
// three roles is counted under that role's wider reach, so the refusal wins.
export const CASE_FIGURE_TOPICS = Object.freeze(["caseload", "outcomes"]);
export const CASE_FIGURE_ROLES = Object.freeze(["steward", "coordinator"]);
export const NO_CASE_FIGURE_ROLES = Object.freeze(["advisor", "admin", "vp"]);
const CASE_WORDS = /\b(cases?|issues?|casework|grievances?|casos?|asuntos?|quejas?|agravios?)\b/iu;

export function asksCaseFigures(question, topics = classifyDataTopics(question)) {
  return topics.some((topic) => CASE_FIGURE_TOPICS.includes(topic))
    || typeof question === "string" && CASE_WORDS.test(question.normalize("NFKC"));
}

// "overdue", "withdrawn" or "steps" also belong to bargaining, members and
// health. Such a word alone still keeps the case topics unread for the three
// roles, but it is not a request for case figures: when another topic answers
// the question, Compass answers it and says nothing about cases.
const SHARED_WORDS = /\b(overdue|due|deadlines?|steps?|queue|workload|resolved|resolutions?|settled|settlements?|denied|withdrawn|articles?|vencid\w*|plazos?|pasos?|carga|resuelt\w*|art[ií]culos?)\b/giu;
export function namesCaseFigures(question) {
  if (typeof question !== "string") return false;
  return asksCaseFigures(question.normalize("NFKC").replace(SHARED_WORDS, " "));
}

// The browser's own copy of the rule, from the roles the account holds; the
// server checks again (api/_lib/compassStaffData.js caseFigureAccess).
export function rolesHaveCaseFigures(roles) {
  const held = Array.isArray(roles) ? roles : [];
  return CASE_FIGURE_ROLES.some((role) => held.includes(role))
    && !NO_CASE_FIGURE_ROLES.some((role) => held.includes(role));
}

// REQ-UG-COMPASS-STAFF-DATA-ANSWERS-20261001: whether to offer "Our
// numbers" to a staff hat. The server enforces both switches and the role;
// this keeps the toggle honest (it is hidden whenever the server would refuse).
export const STAFF_DATA_ANSWERS_SWITCH = "features.ai_assistant.staff_data_answers";

export function staffDataAnswersEnabled(configuration) {
  return Boolean(configuration && typeof configuration === "object")
    && isFeatureEnabled(configuration, "features.ai_assistant.enabled", true)
    && isFeatureEnabled(configuration, STAFF_DATA_ANSWERS_SWITCH, false);
}
