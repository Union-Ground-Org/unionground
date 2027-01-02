// REQ-UG-NEUTRAL-NOTIFICATION-AND-CASE-ROWS-SERVER-COPY-20261104:
// a case list row or search hit names the case by its reference, type and
// step, never by its topic; the topic belongs to the case record. The server
// sends the same line in English (private.case_row_line in the row's title);
// this one says the type and step in the reader's language.
// When the chapter's leadership or the case's own steward turned the topic on
// for this reader, the server says so (topicShown) and its title is the topic.
import { caseDeadlinePhrase, sentenceStart } from "./caseNextDeadline.js";
import { caseRowStep, procedureStepLabel } from "./caseStepName.js";
import { caseTypeLabel } from "./caseTypes.js";

// The case types and their labels live in caseTypes.js; these names
// stay for the screens and the phone that import them from here.
export { STARTER_CASE_TYPES as CASE_TYPES, caseTypeLabel } from "./caseTypes.js";

export function caseRowLine({ caseType, step, stepLabel, title, topicShown } = {}, t) {
  const topic = topicShown === true ? String(title ?? "").trim() : "";
  if (topic) return topic;
  const type = String(caseType ?? "").trim();
  const typeLabel = caseTypeLabel(type, t) || t("cases.rowFallback");
  const stepText = String(caseRowStep({ step, stepLabel }, t) ?? "").trim();
  return stepText ? `${typeLabel} · ${stepText}` : typeLabel;
}

export function stepDeadlineText(tr, { label, dueOn }, lang) {
  return sentenceStart(caseDeadlinePhrase(tr, { kind: "step", label: procedureStepLabel(label, tr), dueOn }, lang, { year: true }));
}
