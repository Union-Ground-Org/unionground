import { loadLanguage, t } from "./i18n.js";
import { SHIPPED_LANGUAGES } from "./languages.js";
import { compassAssistantCatalogue, COMPASS_NO_SOURCE_KEYS } from "./i18n/compassAssistant.js";
import { validDataTopics } from "../features/compass/dataTopics.js";
import { staffFigureReply } from "./staffFigureReply.js";
import { CASE_HELP_KEYS, COMPASS_PAGE_KEYS } from "../features/compass/pageHelp.js";
import { questionWithheldReasons } from "../features/compass/questionWithheld.js";

// Server-side refusals the Guide sheet explains in its own copy.
const COMPASS_REFUSAL_CODES = new Set([
  "compass_paused", "question_withheld", "staff_required", "feature_disabled", "no_data_topic",
  "role_rate_limit", "shared_rate_limit",
]);
const CASE_HELP_REFUSAL_CODES = new Set(["compass_paused", "feature_disabled", "case_unavailable", "role_rate_limit", "shared_rate_limit"]);

// The one fixed staff-figures reply the browser may translate. Only
// the server's exact envelope qualifies (api/guide.js staffDataAnswer: code
// no_figures, this English sentence, no sources, the data gate and no model
// usage); any other text, a model's answer or a privacy reason is shown as it
// came.
const STAFF_NO_FIGURES_KEY = "compass.numbers.no_figures";
function isStaffNoFiguresEnvelope(payload) {
  return payload?.code === "no_figures"
    && payload.answer === compassAssistantCatalogue.en[STAFF_NO_FIGURES_KEY]
    && Array.isArray(payload.sources) && payload.sources.length === 0
    && Boolean(payload.figures) && typeof payload.figures === "object" && Array.isArray(payload.figures.topics)
    && payload.meta?.model === "data-gate" && payload.meta.usage === null;
}

// The refusal of a case figure, alone or after an answer about other
// figures. Only the server's own fixed lines are put in the person's language;
// every other line stays as it came.
const STAFF_FIXED_LINE_KEYS = ["compass.numbers.no_case_figures", "compass.numbers.case_role_unconfirmed", STAFF_NO_FIGURES_KEY];
function noCaseFiguresAnswer(answer, lang) {
  return answer.split("\n").map((line) => {
    const key = STAFF_FIXED_LINE_KEYS.find((candidate) => line === compassAssistantCatalogue.en[candidate]);
    return key ? t(lang, key) : line;
  }).join("\n");
}

// Saved legacy conversations are not organization-bound. Ask using the current
// question and authorized server sources; do not forward prior workspace text.
// `options.mode === "staff_data"` asks for an answer from the organization's
// own figures (REQ-UG-COMPASS-STAFF-DATA-ANSWERS-20261001); the server
// decides the topics and refuses members. Older callers pass a history array
// in this position, which is ignored as before.
export async function requestGuideReply(session, question, options = {}) {
  if (!session?.access_token) throw new Error("Your session expired. Sign in again.");
  const settings = options && typeof options === "object" && !Array.isArray(options) ? options : {};
  const lang = settings.lang || "en";
  const body = { question };
  if (settings.mode === "staff_data") {
    body.mode = "staff_data";
    if (lang === "es") body.lang = "es";
    const topics = validDataTopics(settings.topics);
    if (topics.length) body.topics = topics;
  } else if (COMPASS_PAGE_KEYS.includes(settings.page)) {
    // Page-aware help: the page key only; the server honors it only while the
    // organization switch is on.
    body.page = settings.page;
  }

  const response = await fetch("/api/guide", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${session.access_token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });

  const payload = await response.json().catch(() => ({}));
  // The server says which language its answer is in, the question's.
  // What is added to that answer here follows it, and a fixed reply is not
  // translated again. Without it, the reader's own language is used.
  const answerLang = SHIPPED_LANGUAGES.includes(payload.answer_language) ? payload.answer_language : null;
  // The website fetches Spanish on demand; an English reader may ask in it.
  if (answerLang && answerLang !== lang) await loadLanguage(answerLang);
  const scopeNotices = [...new Set(Array.isArray(payload.scope_notices) ? payload.scope_notices : [])]
    .filter((code) => ["local_fallback", "other_organization", "library_unavailable"].includes(code))
    .map((code) => t(answerLang ?? lang, `compass.scope.${code}`));
  if (!response.ok) {
    // Search-only degraded reply: the answer service was unreachable but the
    // verified sources were found. Nothing is saved (there is no answer); the
    // sheet shows them with a plain notice. Only the bounded source fields the
    // API already minimized are kept.
    const outage = (response.status === 504 && payload.code === "gateway_timeout")
      || (response.status === 502 && payload.code === "gateway_unavailable");
    if (outage && payload.degraded === "search_only" && Array.isArray(payload.sources)) {
      const sources = payload.sources
          .filter((source) => source && typeof source === "object" && !Array.isArray(source)
            && typeof source.id === "string" && source.id.trim()
            && ((typeof source.title === "string" && source.title.trim())
              || (typeof source.ref === "string" && source.ref.trim())))
          .slice(0, 6)
          .map((source) => ({
            id: source.id.slice(0, 160),
            kind: String(source.kind || "").slice(0, 40),
            title: String(source.title || "").slice(0, 160),
            ref: String(source.ref || "").slice(0, 80),
          }));
      if (sources.length) return { answer: null, degraded: payload.code, sources, ...(scopeNotices.length ? { scopeNotices } : {}) };
    }
    const error = new Error(payload.error || "Union Ground Guide is unavailable right now.");
    if (COMPASS_REFUSAL_CODES.has(payload.code)) error.code = payload.code;
    if (payload.code === "question_withheld") {
      const reasons = questionWithheldReasons(payload);
      if (reasons.length) Object.assign(error, { reason: reasons[0], reasons });
    }
    throw error;
  }
  if (!payload.answer) throw new Error("Union Ground Guide returned an empty answer.");
  if (settings.mode === "staff_data" && payload.code === "staff_figures") {
    const answer = staffFigureReply(payload.staff_reply, answerLang ?? lang);
    if (!answer) throw new Error("Invalid staff figure reply");
    return { answer: [answer, ...scopeNotices].join("\n"), sources: [] };
  }
  if (settings.mode === "staff_data" && isStaffNoFiguresEnvelope(payload)) {
    return { answer: [t(answerLang ?? lang, STAFF_NO_FIGURES_KEY), ...scopeNotices].join("\n"), sources: [] };
  }
  if (settings.mode === "staff_data" && payload.code === "no_case_figures") {
    return { answer: [noCaseFiguresAnswer(String(payload.answer), answerLang ?? lang), ...scopeNotices].join("\n"), sources: [] };
  }
  const sources = Array.isArray(payload.sources) ? payload.sources : [];
  // Only the fixed, shared catalogue replies can be localized here, and only
  // when the question's words did not say its language.
  // Other uncited answers still carry the text the answer service returned.
  const noSourceKey = !answerLang && sources.length === 0
    ? Object.values(COMPASS_NO_SOURCE_KEYS).find((key) => payload.answer === compassAssistantCatalogue.en[key])
    : null;
  const answer = noSourceKey ? t(lang, noSourceKey) : payload.answer;
  return { answer: [answer, ...scopeNotices].join("\n"), sources };
}

// "Ask the Guide about this case" (REQ-UG-COMPASS-PAGE-AND-CASE-AWARE-HELP-20261001).
// Only the case id and a fixed question key leave the browser; the server
// re-reads the case through the caller's own authorization. Nothing is saved., LEDGER-1694: which suggested questions the question path would
// ground for this member (api/_lib/compassSuggestionCheck.js). Returns the
// grounded questions; any failure throws, so the caller offers none of them.
export async function requestSuggestionCheck(session, questions) {
  if (!Array.isArray(questions) || questions.length === 0) return [];
  if (!session?.access_token) throw new Error("Your session expired. Sign in again.");
  const response = await fetch("/api/guide", {
    method: "POST",
    headers: { Authorization: `Bearer ${session.access_token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ mode: "suggestion_check", questions }),
  });
  const payload = await response.json().catch(() => ({})); // swallow-ok: an unreadable body has no grounded list, so the check throws below
  if (!response.ok || !Array.isArray(payload.grounded)) throw new Error("Compass could not check its suggested questions.");
  return payload.grounded.filter((question) => questions.includes(question));
}

export async function requestCaseHelp(session, caseId, questionKey) {
  if (!session?.access_token) throw new Error("Your session expired. Sign in again.");
  if (!CASE_HELP_KEYS.includes(questionKey)) throw new Error("Choose one of the suggested questions.");
  const response = await fetch("/api/guide", {
    method: "POST",
    headers: { Authorization: `Bearer ${session.access_token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ mode: "case_help", caseId, questionKey }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || typeof payload.answer !== "string" || !payload.answer) {
    const error = new Error(payload.error || "Union Ground Guide is unavailable right now.");
    if (CASE_HELP_REFUSAL_CODES.has(payload.code)) error.code = payload.code;
    throw error;
  }
  const sources = Array.isArray(payload.sources)
    ? payload.sources
      .filter((source) => source && typeof source === "object" && (typeof source.title === "string" || typeof source.ref === "string"))
      .slice(0, 6)
      .map((source) => ({ id: String(source.id || "").slice(0, 160), title: String(source.title || "").slice(0, 160), ref: String(source.ref || "").slice(0, 80) }))
    : [];
  return { answer: payload.answer, sources };
}

// REQ-UG-FIELD-NOTES-AI-PACKET-20261001. The draft is for review: nothing
// is saved here and the returned citations are only the markers the server
// itself put in the prompt.
const PACKET_REFUSAL_CODES = new Set(["feature_disabled", "staff_required", "notes_unavailable", "no_notes"]);

export async function requestFieldNotesPacket(session, taskId, noteIds) {
  if (!session?.access_token) throw new Error("Your session expired. Sign in again.");
  const selected = Array.isArray(noteIds) ? [...new Set(noteIds.filter((id) => typeof id === "string" && id))] : [];
  if (!taskId || selected.length < 1) throw new Error("Choose at least one field note.");
  const response = await fetch("/api/guide", {
    method: "POST",
    headers: { Authorization: `Bearer ${session.access_token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ mode: "field_notes_packet", taskId, noteIds: selected }),
  });
  const payload = await response.json().catch(() => ({}));
  const packet = payload?.packet;
  if (!response.ok || !packet || typeof packet !== "object" || typeof packet.headline !== "string" || !packet.headline) {
    const error = new Error(payload.error || "Union Ground Guide is unavailable right now.");
    if (PACKET_REFUSAL_CODES.has(payload.code)) error.code = payload.code;
    throw error;
  }
  const list = (value, maximum, limit) => (Array.isArray(value) ? value : [])
    .filter((item) => typeof item === "string" && item.trim())
    .slice(0, maximum)
    .map((item) => item.slice(0, limit));
  return {
    packet: {
      headline: String(packet.headline).slice(0, 120),
      summary: String(packet.summary || "").slice(0, 600),
      plainLanguage: String(packet.plainLanguage || "").slice(0, 1200),
      checklist: list(packet.checklist, 10, 200),
      questions: list(packet.questions, 8, 200),
      citations: (Array.isArray(packet.citations) ? packet.citations : [])
        .filter((item) => item && typeof item === "object" && typeof item.marker === "string" && typeof item.title === "string")
        .slice(0, 20)
        .map((item) => ({ marker: item.marker.slice(0, 8), title: item.title.slice(0, 200) })),
    },
    sources: (Array.isArray(payload.sources) ? payload.sources : [])
      .filter((source) => source && typeof source === "object")
      .slice(0, 6)
      .map((source) => ({
        marker: String(source.marker || "").slice(0, 8),
        id: String(source.id || "").slice(0, 160),
        title: String(source.title || "").slice(0, 160),
        ref: String(source.ref || "").slice(0, 80),
      })),
  };
}
