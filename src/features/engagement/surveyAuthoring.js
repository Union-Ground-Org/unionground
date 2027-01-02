// BUG-UG-SURVEY-CHOICE-QUESTIONS-NOT-SAVED-20261030: the staff survey
// builder's authoring rules. The "Options, one per line" box used to re-parse
// its text on every keystroke, so a typed line break or trailing space was
// trimmed away before the next character arrived ("Yes", "No", "Not sure"
// became one "YesNoNotsure" option) and save_organization_survey_draft
// refused the single-option choice question with HTTP 400. The editor now
// keeps the raw text and parses it here. The bounds below mirror
// private.mi1_w2_replace_survey_questions and save_organization_survey_draft, which
// stay the authority; checking them first lets a failed save name the
// question, the field and the reason.
import { optionLabel, optionValue } from "./surveyModel.js";

export const SURVEY_CHOICE_TYPES = Object.freeze(["radio", "checkbox", "dropdown"]);
export const SURVEY_AUTHORING_LIMITS = Object.freeze({
  titleMin: 3, titleMax: 200, descriptionMax: 4000,
  privacyMin: 3, privacyMax: 50,
  questionsMin: 1, questionsMax: 85,
  promptMax: 400,
  choiceOptionsMin: 2, optionsMax: 20, dropdownOptionsMax: 50, optionMax: 160,
});

// REQ-UG-SURVEY-RESPONSE-FLOOR-25-SERVER-SIDE-20261104: the survey
// readers hold reports, exports, the worksite split and response review at
// greatest(25, the organization floor, the survey's own floor)
// (supabase/migrations/20261104095000_survey_report_floor_25_server_side.sql).
export const SURVEY_REPORT_MINIMUM = 25;

const L = SURVEY_AUTHORING_LIMITS;

// One option per line; surrounding spaces and blank lines are dropped, the
// spaces inside an option are kept.
export function parseSurveyOptionLines(text) {
  return String(text ?? "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
}

export function surveyOptionLinesText(options) {
  return (options || []).map((option) => typeof option === "object" && option !== null ? option.label ?? option.value : option).join("\n");
}

// A bargaining-template survey keeps plain label options on every question,
// including questions staff added to it: its results read
// (get_bargaining_survey_results and bargainingSurvey.js choiceRows) covers
// the whole survey and matches answers to those labels, and the migration
// leaves the whole survey as it is.
const BARGAINING_SECTION_PREFIX = "bargaining-v1:";
const isBargainingQuestion = (question) => String(question?.sectionKey ?? "").startsWith(BARGAINING_SECTION_PREFIX);

// The language a survey saved before authored languages existed was written
// in, read from its own sentences: the title, description,
// question prompts and section titles. Common Spanish and English words are
// counted, and ¿ ¡ ñ or an accented vowel inside a word add to the Spanish
// side, so a Spanish survey typed without accents still reads as Spanish.
// Choices often name a place ("San José depot"), so they count only to break
// a tie: a survey whose only Spanish is in its choices keeps
// reading as Spanish, as it did before. In a choice of several words, a
// capitalized accented word is taken for a proper name and does not count; a one-word choice or a
// lowercase accented word does ("Mañana", "Turno de mañana"). A tie there too
// is English, the language the product launched in.
const SPANISH_SURVEY_WORDS = new Set(["el", "la", "los", "las", "de", "del", "en", "que", "qué", "y", "para", "por", "con", "una", "es", "su", "sus", "cómo", "como", "cuál", "cuáles", "tu", "tus", "usted", "se", "al", "lo", "más", "este", "esta", "estos", "sobre", "cuando", "dónde", "donde", "porque", "nuestro", "nuestra", "trabajo", "sindicato", "encuesta", "pregunta", "sí"]);
const ENGLISH_SURVEY_WORDS = new Set(["the", "and", "of", "to", "for", "with", "is", "your", "you", "what", "how", "which", "are", "do", "does", "this", "that", "about", "when", "where", "because", "our", "we", "work", "union", "survey", "question", "yes"]);
function surveyLanguageScore(parts) {
  const text = parts.filter((part) => typeof part === "string").join(" ").toLowerCase();
  return surveyTextScore(text);
}
function surveyTextScore(text) {
  let spanish = (text.match(/[¿¡]/g) || []).length * 2;
  let english = 0;
  for (const word of text.match(/[\p{L}]+/gu) || []) {
    if (SPANISH_SURVEY_WORDS.has(word)) spanish += 1;
    else if (ENGLISH_SURVEY_WORDS.has(word)) english += 1;
    if (/[ñáéíóúü]/.test(word)) spanish += 1;
  }
  return spanish - english;
}
export function inferSurveyLanguage(survey) {
  const questions = survey?.questions || [];
  const sentences = surveyLanguageScore([survey?.title, survey?.description,
    ...questions.flatMap((question) => [question?.label, question?.sectionTitle])]);
  if (sentences !== 0) return sentences > 0 ? "es" : "en";
  const choices = questions.flatMap((question) => (question?.options || []).map((option) => optionLabel(option)))
    .filter((label) => typeof label === "string")
    .map((label) => {
      const words = label.match(/[\p{L}]+/gu) || [];
      // A capitalized accented word that is not a listed Spanish word is taken
      // for a proper name; listed words ("Sí", "Qué", "Más") and the ¿ ¡ marks
      // are kept.
      if (words.length < 2) return label;
      return words.reduce((kept, word) => (/^\p{Lu}/u.test(word) && /[ñáéíóúüÑÁÉÍÓÚÜ]/.test(word) && !SPANISH_SURVEY_WORDS.has(word.toLowerCase())
        ? kept.replace(word, "") : kept), label);
    });
  return surveyTextScore(choices.join(" ").toLowerCase()) > 0 ? "es" : "en";
}

// A bargaining-template survey saves every choice as its plain label (see
// isBargainingQuestion above), so a choice translation typed for it would be
// dropped; the editor does not offer one.
export function surveyKeepsPlainChoices(questions) {
  return (questions || []).some(isBargainingQuestion);
}

// The highest choice-N a loaded question already used. A new option is
// numbered above it, so a value freed by removing an option is never handed
// to a different one (a conditional question would silently follow it).
export function surveyChoiceFloor(options) {
  let floor = 0;
  for (const option of options || []) {
    const match = /^choice-(\d+)$/.exec(String(optionValue(option) ?? ""));
    if (match) floor = Math.max(floor, Number(match[1]));
  }
  return floor;
}

export function surveyQuestionsForSave(questions) {
  const choiceValues = new Map();
  const bargainingSurvey = questions.some(isBargainingQuestion);
  return questions.map(({ optionsText: _optionsText, choiceFloor = 0, ...question }, sortIndex) => {
    const options = question.options || [];
    if (bargainingSurvey) {
      return { ...question, sortIndex, label: question.label.trim(), options };
    }
    const values = new Map();
    choiceValues.set(question.clientKey, values);
    const used = new Set(options.map((option) => String(optionValue(option))));
    let nextChoice = Math.max(choiceFloor, surveyChoiceFloor(options)) + 1;
    const choices = options.map((option) => {
      if (option?.value !== undefined) return option;
      const originalValue = String(optionValue(option));
      if (["scale", "rating"].includes(question.type) && /^\d+$/.test(originalValue)) {
        return option?.translations ? { ...option, value: originalValue } : option;
      }
      while (used.has(`choice-${nextChoice}`)) nextChoice++;
      const value = `choice-${nextChoice++}`;
      values.set(originalValue, value);
      return { ...(option?.translations ? { translations: option.translations } : {}), value, label: String(optionLabel(option)) };
    });
    const branchValue = choiceValues.get(question.branchParentKey)?.get(String(question.branchValue)) ?? question.branchValue;
    return { ...question, sortIndex, label: question.label.trim(), options: choices, branchValue };
  });
}

// The database's own option reading: value or label, control characters as
// spaces, trimmed.
function storedOptionValue(option) {
  const raw = typeof option === "object" && option !== null ? option.value ?? option.label : option;
  return Array.from(String(raw ?? ""), (character) => {
    const code = character.codePointAt(0);
    return code < 32 || code === 127 ? " " : character;
  }).join("").trim();
}

function questionProblem(question, number, earlier) {
  const problem = (field, reason) => ({ question: number, field, reason });
  const type = question.type;
  const options = Array.isArray(question.options) ? question.options : [];
  const label = String(question.label ?? "").trim();
  if (label.length < 1 || label.length > L.promptMax) return problem("prompt", "promptLength");
  if (["text", "paragraph"].includes(type) && options.length) return problem("options", "textOptions");
  const maximumOptions = type === "dropdown" ? L.dropdownOptionsMax : L.optionsMax;
  if (type === "dropdown" && (options.length < L.choiceOptionsMin || options.length > maximumOptions)) {
    return problem("options", "dropdownOptionCount");
  }
  if (SURVEY_CHOICE_TYPES.includes(type) && (options.length < L.choiceOptionsMin || options.length > maximumOptions)) {
    return problem("options", "choiceOptionCount");
  }
  if (type === "yes_no" && ![0, 2].includes(options.length)) return problem("options", "yesNoOptions");
  if (options.length > maximumOptions) return problem("options", "optionCount");
  const seen = new Set();
  for (const option of options) {
    const value = storedOptionValue(option);
    if (value.length < 1 || value.length > L.optionMax) return problem("options", "optionLength");
    if (seen.has(value)) return problem("options", "optionDuplicate");
    seen.add(value);
  }
  const maxSelections = question.maxSelections;
  if (maxSelections !== null && maxSelections !== undefined && maxSelections !== "") {
    const limit = Number(maxSelections);
    if (type !== "checkbox" || !Number.isInteger(limit) || limit < 1 || limit > options.length) {
      return problem("maxSelections", "maxSelections");
    }
  }
  const branchValue = String(question.branchValue ?? "").trim();
  if (question.branchParentKey) {
    if (!earlier.has(question.branchParentKey)) return problem("showAfter", "branchParent");
    if (!branchValue) return problem("answerEquals", "branchValue");
    // The answer it follows was removed from the earlier question: ask again
    // instead of saving a question that can never show.
    const parentOptions = earlier.get(question.branchParentKey)?.options;
    if (Array.isArray(parentOptions) && parentOptions.length
      && !parentOptions.some((option) => String(optionValue(option)) === branchValue)) {
      return problem("answerEquals", "branchValue");
    }
  } else if (branchValue) {
    return problem("showAfter", "branchParent");
  }
  return null;
}

// The first rule the draft payload breaks, as { question, field, reason }
// (question is the 1-based number, or null for a survey-level field), or null.
export function surveyDraftProblem(payload) {
  const title = String(payload?.title ?? "").trim();
  if (title.length < L.titleMin || title.length > L.titleMax) return { question: null, field: "title", reason: "titleLength" };
  if (String(payload?.description ?? "").trim().length > L.descriptionMax) return { question: null, field: "description", reason: "descriptionLength" };
  const privacy = Number(payload?.privacyMinResponses);
  if (!Number.isInteger(privacy) || privacy < L.privacyMin || privacy > L.privacyMax) return { question: null, field: "privacyFloor", reason: "privacyFloor" };
  const questions = Array.isArray(payload?.questions) ? payload.questions : [];
  if (questions.length < L.questionsMin || questions.length > L.questionsMax) return { question: null, field: "questions", reason: "questionCount" };
  const selectable = new Map();
  for (const [index, question] of questions.entries()) {
    const found = questionProblem(question, index + 1, selectable);
    if (found) return found;
    if (question.type !== "text" && question.type !== "paragraph") selectable.set(question.clientKey, question);
  }
  return null;
}

// The database's refusal messages (22023), read into the same field and
// reason so the notice uses catalogue copy instead of echoing the database.
const SERVER_REFUSALS = [
  ["choice questions require 2 to 20 options", "options", "choiceOptionCount"],
  ["dropdown questions require 2 to 50 options", "options", "dropdownOptionCount"],
  ["survey option values must be unique", "options", "optionDuplicate"],
  ["invalid survey option", "options", "optionLength"],
  ["yes/no questions use the standard choices or two labels", "options", "yesNoOptions"],
  ["text questions do not accept options", "options", "textOptions"],
  ["invalid multiple-choice selection limit", "maxSelections", "maxSelections"],
  ["conditional questions require a comparison value", "answerEquals", "branchValue"],
  ["branch parent must be an earlier selectable question", "showAfter", "branchParent"],
  ["branch value requires a parent question", "showAfter", "branchParent"],
  ["survey requires 1 to 85 questions", "questions", "questionCount"],
  ["survey requires 1 to 60 questions", "questions", "legacyQuestionCount"],
  ["invalid survey question", "questions", "questionInvalid"],
  ["privacy floor must be between 3 and 50", "privacyFloor", "privacyFloor"],
  ["A draft needs valid title and description copy.", "title", "titleDescription"],
];

// The server refuses a grievance coordinator's
// organization-wide survey, live poll or delivery with 42501 and this hint.
export function isCoordinatorChapterOnlyRefusal(error) {
  return error?.code === "42501" && error?.hint === "coordinator-chapter-only";
}

export function surveySaveRefusal(error) {
  if (error?.code !== "22023") return null;
  const message = String(error?.message ?? "");
  const match = SERVER_REFUSALS.find(([text]) => message.includes(text));
  return match ? { question: null, field: match[1], reason: match[2] } : null;
}

const FIELD_LABEL_KEYS = Object.freeze({
  title: "engagement.title",
  description: "engagement.description",
  privacyFloor: "engagement.privacyFloor",
  questions: "engagement.questionsSections",
  prompt: "engagement.prompt",
  options: "engagement.optionsLines",
  maxSelections: "engagement.maximumSelections",
  showAfter: "engagement.showAfter",
  answerEquals: "engagement.answerEquals",
});

// The notice a refused save shows: the question (when known), the field and
// the reason, or the plain failure line when the cause is not a known rule.
export function surveySaveFailureNotice(t, problem) {
  if (!problem) return t("engagement.surveySaveFailed");
  const field = t(FIELD_LABEL_KEYS[problem.field]);
  const reason = t(`engagement.surveyProblem.${problem.reason}`, {
    minimum: problem.reason === "dropdownOptionCount" ? L.choiceOptionsMin : L.questionsMin,
    maximum: problem.reason === "dropdownOptionCount" ? L.dropdownOptionsMax : L.questionsMax,
  });
  return problem.question
    ? t("engagement.surveySaveFailedQuestion", { number: problem.question, field, reason })
    : t("engagement.surveySaveFailedField", { field, reason });
}
