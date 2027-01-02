import { WorksiteSurveyReport } from "../../components/WorksiteSurveyReport.jsx";
import { termRules, useLang } from "../../lib/LanguageContext.jsx";
import { formatCalendarDay, formatGroupMoment } from "../../lib/i18n/zonedDates.js";
import { formatReaderMoment } from "../../lib/i18n/readerMoment.js";
import { useRoutedTab, RoutedTabLink } from "../../components/WorkspacePages.jsx";
import { Fragment, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { BarChart3, Bot, ClipboardList, Mail, Radio, Users } from "lucide-react";
import { zonedDateTimeInputToIso, zonedDateTimeInputValue } from "../../lib/localDateTime.js";
import { useGroupEntryZone, useGroupTimeZones, itemTimeZone, useViewerTimeZone, viewerTimeZone } from "../../lib/groupTimeZones.js";
import { useZoneCalendarDay } from "../../lib/useZoneCalendarDay.js";
import { addDays, nextZoneMidnight, zoneDay, zoneMidnight } from "../../lib/zoneTime.js";
import { zoneForGroup } from "../../lib/groupTimeZoneModel.js";
import { GroupClockNote, GroupInstantInput, unresolvedTime } from "../../components/GroupTimeInput.jsx";
import { typedTimeText } from "../../lib/i18n/typedTime.js";
import { formatCount } from "../../lib/formatCount.js";
import { getMyProfileDetails } from "../../lib/memberApi.js";
import { revealCurrentInStrip, revealFocusedInStrip } from "../../lib/stripReveal.js";
import { readResult } from "../../lib/readResult.js";
import { rpcRefusalKey, sharedDemoPracticeRefusalKey } from "../../lib/rpcErrorText.js";
import { isOfflineError, isUnconfirmedWrite } from "../../lib/outbox.js";
import { useModalIsolation } from "../../lib/useModalIsolation.js";
import { BusyButton } from "../../components/BusyControls.jsx";
import { runBusyWrite, useBusyScope } from "../../lib/busyWrite.js";
import { useChoiceLoss } from "../../lib/draftChapter.js";
import { useKeptAgain, useKeptEdit, useKeptForm, useKeptScope, useKeptWaiting, useLeaveForms } from "../../lib/keptDrafts.jsx";
import { useKeptNotes } from "../../lib/keptNotes.js";
import { downloadJson, engagementApi, loadEngagementDeliveryStatus, requestPollDraft } from "./api.js";
import { KeptClashes } from "../../components/KeptClashes.jsx";
import { downloadSurveyExport } from "./surveyExport.js";
import { ChannelPostingRule } from "./ChannelPostingRule.jsx";
import { channelModerationApi } from "../messaging/channelModeration.js";
import { useChannelPostingRules } from "../messaging/useChannelModeration.js";
import { SURVEY_AUTHORING_LIMITS, isCoordinatorChapterOnlyRefusal, SURVEY_REPORT_MINIMUM, inferSurveyLanguage, parseSurveyOptionLines, surveyChoiceFloor, surveyKeepsPlainChoices, surveyDraftProblem, surveyOptionLinesText, surveyQuestionsForSave, surveySaveFailureNotice, surveySaveRefusal } from "./surveyAuthoring.js";
import { bilingualQuarterlyPulseDraft } from "./quarterlyPulseTemplate.js";
import { localizeSurvey, optionLabel, optionValue } from "./surveyModel.js";
import { DEFAULT_PULSE_CONTEXT, PULSE_CONTEXTS, isProductPulseContext, pulseContextLabelKey } from "./contextualPulse.js";
import { ISSUE_DRAFT_PARAM, readIssueDraft } from "../issueIntelligence/model.js";
import { surveyPeriodLabel } from "./surveyPeriodLabel.js";
import { ParetoCard } from "../../components/charts/ParetoCard.jsx";
import { buildPareto, paretoFloor } from "../charts/pareto.js";
import { Pager } from "../../components/Pager.jsx";
import { usePagedList } from "../../lib/usePagedQueue.js";
import "./engagement.css";
import "./livePollList.css";
import { Chip } from "../../components/Chip.jsx";
import { RailIcon } from "../../components/RailIcons.jsx";
import { DecisionGuideAttach } from "../decisionGuides/DecisionGuideAttach.jsx";

// A pulse prompt's Active or Paused
// and a poll's state are toned chips: open blue, closed with results green, a
// draft not yet sent amber, cancelled neutral.
const POLL_TONES = new Map([["open", "info"], ["active", "info"], ["scheduled", "info"], ["closed", "ok"], ["draft", "due"]]);
// The live-broadcast icon marks a poll that is live now; a closed, scheduled
// or draft poll says its state in words only, never with the live icon.
const LIVE_POLL_STATES = new Set(["open", "active"]);
import SpokenMessage from "../../components/SpokenMessage.jsx";

function statusLabel(t, state) {
  const key = `engagement.state.${state}`;
  const label = t(key);
  return label === key ? t("engagement.state.unknown") : label;
}

// The card names the quarter in words, including
// keys with archive suffixes. Custom identifiers stay in the editor.
const QUARTER_PREFIX = /^(\d{4}-Q[1-4])[._:-]/;

function quarterlyKicker(t, periodKey) {
  const key = typeof periodKey === "string" ? periodKey.trim() : "";
  return surveyPeriodLabel(key, t)
    || surveyPeriodLabel(QUARTER_PREFIX.exec(key)?.[1], t)
    || t("engagement.quarterly");
}

function taskReasonLabel(t, reason) {
  const key = `engagement.reason.${reason}`;
  const label = t(key);
  return label === key ? t("engagement.reason.unknown") : label;
}

// An attention level or reason the screen does not know gets a readable
// fallback instead of the raw translation key.
function knownOrFallback(t, key, fallbackKey, values) {
  const label = t(key, values);
  return label === key ? t(fallbackKey) : label;
}

function surveyAnswerLabel(value) {
  if (typeof value === "string") return value.trim() || "—";
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) return value.length ? value.map(surveyAnswerLabel).join(", ") : "—";
  return "—";
}

function reportBucketLabel(question, bucket) {
  const choice = question.options.find((option) => String(optionValue(option)) === String(bucket.answerValue ?? bucket.value));
  return surveyAnswerLabel(choice ? optionLabel(choice) : bucket.value);
}

// The reasons a survey asked for (a "select all that apply" or
// "select up to 3" question) as a Pareto chart. The survey floor counts the whole survey's respondents, not one
// answer, so every reason the server counts is drawn with its count. Only a
// reason the server itself withheld (a server from before 20261211232500) is
// drawn as Hidden under the report's floor, never as zero.
function surveyReasonsPareto(question, report) {
  if (question.type !== "checkbox" || question.withheld || !(question.distribution?.length > 1)) return null;
  const rows = question.distribution.map((bucket) => ({
    key: String(bucket.answerValue ?? bucket.value),
    label: reportBucketLabel(question, bucket),
    value: Number.isSafeInteger(bucket.count) ? bucket.count : null,
  }));
  const serverWithheld = rows.some((row) => row.value === null);
  return buildPareto(rows, { floor: serverWithheld ? paretoFloor({ floor: report.privacyMinResponses }) : 1 });
}

const MIN_POLL_OPTIONS = 2;
const MAX_POLL_OPTIONS = 10;

function newSurveyDraft(t) {
  return {
    title: "", description: "", privacyMinResponses: 3,
    cadence: "quarterly", periodKey: null,
    questions: [newSurveyQuestion(0, t)],
  };
}

function newSurveyQuestion(index, t) {
  return {
    clientKey: `question-${globalThis.crypto?.randomUUID?.() || `${Date.now()}-${index}`}`,
    type: "paragraph", label: "", required: index === 0, options: [],
    sectionKey: `section-${index + 1}`, sectionTitle: index === 0 ? t("engagement.experience") : "",
    branchParentKey: "", branchValue: "", maxSelections: null,
  };
}

function normalizeSurveyDraft(initial, t) {
  // Match the keeper's blank audience so late chapter-only scope isn't an edit.
  if (!initial) return { ...newSurveyDraft(t), chapterId: null };
  return {
    ...newSurveyDraft(t),
    ...initial,
    questions: (initial.questions || []).map((question, index) => ({
      ...newSurveyQuestion(index, t),
      ...question,
      clientKey: question.clientKey || question.id || `question-${index}`,
      branchParentKey: question.branchParentKey || "",
      options: Array.isArray(question.options) ? question.options : [],
      choiceFloor: surveyChoiceFloor(question.options),
      // The options box edits this raw text; options is parsed from it, so a
      // typed line break or space survives until the next keystroke.
      optionsText: surveyOptionLinesText(Array.isArray(question.options) ? question.options : []),
    })),
  };
}

// The rules the
// weekly selection policy accepts; weighted_random is the old app's draw.
const WEEKLY_PRIORITY_RULES = ["weighted_random", "support_then_oldest"];

function newPollDraft() {
  return {
    title: "", description: "", eligibility: "organization",
    resultsVisibility: "after_close", scheduledAt: "", opensAt: "", closesAt: "",
    quorumTarget: "", options: [{ label: "" }, { label: "" }],
    // An optional decision guide members can read before answering.
    decisionGuide: null,
  };
}

function SurveyKeyField({ label, value, onChange }) {
  const { t } = useLang();
  const id = useId();
  const hint = t("engagement.surveyKeyFormat");
  return <div className="eng-field">
    <label htmlFor={id}>{label}</label>
    <input id={id} required pattern="[A-Za-z0-9._:\-]+" value={value} title={hint} aria-describedby={`${id}-hint`} onChange={(event) => onChange(event.target.value)} />
    <small className="eng-field__hint" id={`${id}-hint`}>{hint}</small>
  </div>;
}

function QuarterlyPulseButton({ client, onStart, onError }) {
  const { lang, t, labelOverrides } = useLang();
  const scope = useMemo(() => ({ client, lang, labelOverrides }), [client, lang, labelOverrides]);
  const { generation, isCurrent } = useBusyScope(scope);
  const [busyGeneration, setBusyGeneration] = useState(null);
  const writes = useRef(new Set());
  const busy = busyGeneration === generation;
  const start = () => runBusyWrite(writes, generation, async () => {
    setBusyGeneration(generation);
    try {
      // Configured lists are optional; the draft has editable choices of its own.
      const { value: profile } = await readResult(() => getMyProfileDetails(client));
      if (isCurrent(generation)) onStart(bilingualQuarterlyPulseDraft(lang, profile?.workplaceOptions, termRules("en", labelOverrides)));
    } catch {
      if (isCurrent(generation)) onError(t("engagement.draftLoadFailed"), true);
    } finally {
      if (isCurrent(generation)) setBusyGeneration(null);
    }
  });
  return <BusyButton type="button" className="eng-btn eng-btn--quiet" pending={busy} onClick={start}>{t(busy ? "engagement.quarterlyPulseLoading" : "engagement.useQuarterlyPulse")}</BusyButton>;
}

function SurveyTranslationDetails({ language, children }) {
  const { t } = useLang();
  const [open, setOpen] = useState(false);
  return <details className="eng-survey-translation" onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary>{t("engagement.surveyTranslation", { language })}</summary>
    {open && children}
  </details>;
}

const SURVEY_LABELS = { title: "engagement.title", description: "engagement.description", cadence: "engagement.cadence", periodKey: "engagement.periodKey", privacyMinResponses: "engagement.privacyFloor", chapterId: "engagement.surveyAudience", questions: "engagement.questionsSections", decisionGuide: "decisionGuide.attachHeading" };
// What a
// survey's `chapterId` holds while its audience is gone and the person has not
// chosen again. null there is the whole organization.
const GONE_CHAPTER = "gone";
const surveyDraftName = (id) => `survey:${id || "new"}`;

function useLeft() {
  const live = useRef(false);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  return () => (live.current ? undefined : "left");
}

function SurveyEditor({ initial: given, settingsPending = false, client, chapters = [], chapterOnly = false, onDone, onNotice, onStored }) {
  const { lang, t } = useLang();
  const [initial, setInitial] = useState(given);
  const left = useLeft();
  // A new survey is written in the editor's language. A survey saved before
  // authored languages existed is read from its own text, so opening it in a
  // Spanish screen does not mark English copy as Spanish for good.
  const startDraft = (/** @type {any} */ survey) => ({
    ...normalizeSurveyDraft(survey, t),
    // A grievance coordinator's new survey starts on their first
    // chapter; an existing whole-organization draft keeps its audience.
    ...(chapterOnly && !survey?.id && !survey?.chapterId && chapters?.find((chapter) => chapter?.id) ? { chapterId: chapters.find((chapter) => chapter?.id).id } : {}),
    authoredLanguage: survey?.authoredLanguage || (survey?.id ? inferSurveyLanguage(survey) : lang),
  });
  const [draft, setDraft] = useState(() => startDraft(initial));
  // A published survey's guide is frozen in the database.
  const surveyGuideFrozen = Boolean(initial?.status) && initial.status !== "draft";
  const translationLanguage = draft.authoredLanguage === "es" ? "en" : "es";
  const translationLanguageLabel = t(translationLanguage === "es" ? "engagement.languageSpanish" : "engagement.languageEnglish");
  const plainChoices = surveyKeepsPlainChoices(draft.questions);
  const translated = (item, field) => item.translations?.[translationLanguage]?.[field] || "";
  const translationsWith = (item, field, value) => ({
    ...item.translations,
    [translationLanguage]: { ...item.translations?.[translationLanguage], [field]: value },
  });
  // The audience and
  // the answer window were stored by the server and set by no control. The
  // window is kept as instants, in one spelling so that a copy read again
  // after a save here is not taken for somebody else's change.
  const startWindow = (/** @type {any} */ survey) => ({ opens: instantOrNull(survey?.opensAt) ?? "", closes: instantOrNull(survey?.closesAt) ?? "" });
  const [answerWindow, setAnswerWindow] = useState(() => startWindow(initial));
  const chapterChoices = (chapters || []).filter((chapter) => chapter?.id);
  // A stored survey left with its own chapter stays there, listed or not.
  const chapterGone = draft.chapterId === GONE_CHAPTER || (Boolean(draft.chapterId) && !chapterChoices.some((chapter) => chapter.id === draft.chapterId)
    && !(draft.id && (!Object.hasOwn(given ?? {}, "title") || draft.chapterId === initial?.chapterId)));
  const zone = useGroupEntryZone(groupOf(chapterGone ? undefined : draft.chapterId || null));
  const clockNoteId = useId();
  const setWindow = (key) => (value) => {
    setSaveError("");
    setAnswerWindow((current) => ({ ...current, [key]: typedOver(startWindow(initial)[key], value, zone) }));
  };
  const audienceNoteId = useId();
  const chapterGoneId = useId();
  // What is written stays over a menu press and another tab (keptDrafts.jsx).
  // The chapter a coordinator's survey starts on is filled in for them.
  const ownChapter = chapterOnly && !draft.id;
  const chosenChapter = useRef(draft.chapterId);
  const pickedChapter = useRef(given?.chapterId);
  // Once a new survey is stored, the next save updates it, also when its
  // settings were refused or more was typed while it was sent. The kept words
  // hold this very object (the poll does the same).
  const created = useRef(/** @type {{id:string|null, savedChapter?:string|null, savedPeriodKey?:string|null}} */ ({ id: null }));
  // Null on a new survey means automatic. Keep it out of the
  // compared fields so a clock change alone never fixes a chapter or asks
  // to save. An empty string is a deliberate edit.
  const [retained, setRetained] = useState(/** @type {{chapterId?:string|null, key:string}|null} */ (null));
  const now = useZoneCalendarDay(zone ? [zone] : []);
  const day = zone && !chapterGone && (!ownChapter || draft.chapterId) ? zoneDay(now, zone) : null;
  const quarter = day ? `${day.slice(0, 4)}-Q${Math.ceil(Number(day.slice(5, 7)) / 3)}` : "";
  const automatic = !draft.id && draft.periodKey == null;
  // A content ID lets us retry. Only successful settings fix the period.
  const retainedKey = retained && retained.chapterId === draft.chapterId ? retained.key : null;
  const periodKey = automatic ? (created.current.savedPeriodKey ?? retainedKey ?? quarter) : draft.periodKey;
  const periodToKeep = automatic && draft.cadence === "quarterly" && periodKey ? { chapterId: draft.chapterId, key: periodKey } : retained;
  const chapterLoss = useChoiceLoss();
  const restoring = useRef(false);
  const kept = useKeptEdit(surveyDraftName(given?.id), {
    // Compare the person's pick, not a changing default or the blocked
    // placeholder. Carry the displayed audience separately across visits.
    draft: !initial || ownChapter ? { ...draft, chapterId: null } : draft, answerWindow,
    // Automatic defaults are not edits. Keep a deliberate choice, including
    // the empty string for Whole organization, even before any words.
    ...(!initial && pickedChapter.current !== undefined ? { pickedChapter: pickedChapter.current } : {}),
  }, (value) => {
    // A menu return restores carry immediately before these fields. Discard
    // instead restores the baseline, including the absence of a deliberate pick.
    if (!restoring.current && !initial && !value.draft.id) {
      pickedChapter.current = value.pickedChapter;
      chapterLoss.restore(null);
      if (value.draft.title) {
        // A successful save has a title even before draft.id exists.
        chosenChapter.current = created.current.savedChapter ?? (chapterOnly ? GONE_CHAPTER : null);
      } else {
        // Only the original blank baseline ends a partial save's retry.
        created.current = { id: null };
        chosenChapter.current = chapterOnly ? chapterChoices[0]?.id ?? null : null;
      }
    }
    restoring.current = false;
    setDraft({ ...value.draft, chapterId: value.draft.chapterId ?? (value.draft.id ? null : chosenChapter.current) });
    setAnswerWindow(value.answerWindow);
  }, (value) => (value.draft.title.trim() ? t("leave.quoted", { text: value.draft.title.trim() }) : t("leave.survey")), {
    late: true,
    groups: [["draft.cadence", "draft.periodKey"], ["answerWindow.opens", "answerWindow.closes"]],
    carry: {
      read: () => ({ initial, quarter: periodToKeep, chapterId: draft.chapterId, created: created.current, picked: pickedChapter.current, lost: chapterLoss.lost }),
      restore: (value) => {
        restoring.current = true;
        setRetained(value.quarter);
        setInitial(value.initial);
        chosenChapter.current = value.chapterId;
        created.current = value.created;
        pickedChapter.current = value.picked;
        chapterLoss.restore(value.lost);
      },
    },
  });
  // Only a blank start has an empty baseline. A template starts populated,
  // and after a save, done() means the words match the stored survey.
  const emptyNewSurvey = () => !initial && !created.current.id && kept.done();
  useLayoutEffect(() => {
    if (retained && !initial && !created.current.id && kept.done()) setRetained(null);
  }, [initial, kept, retained]);
  // The scope can answer after a new survey opened: move it onto a chapter
  // then. One already written was for the whole organization, so the person
  // chooses its chapter.
  useEffect(() => {
    if (ownChapter && !draft.chapterId && chapterChoices[0]?.id) set("chapterId", emptyNewSurvey() ? chapterChoices[0].id : GONE_CHAPTER);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chapterOnly, draft.id, draft.chapterId, chapterChoices[0]?.id]);
  // A stored survey that opened over kept words, or comes after them: what is
  // saved now goes under them. Until it is read, nothing can be saved over it.
  const unread = Boolean(given?.id) && !Object.hasOwn(given, "title");
  const laid = useRef(null);
  useEffect(() => {
    if (!given?.id || unread || laid.current === given) return;
    laid.current = given;
    setInitial(given);
    kept.loaded({ draft: startDraft(given), answerWindow: startWindow(given) });
  // eslint-disable-next-line react-hooks/exhaustive-deps -- once for each copy of the survey
  }, [given, unread]);
  useKeptAgain(surveyDraftName(given?.id), ({ done }) => { if (done) void onDone(); });
  const [running, setBusy] = useState(false);
  const busy = running || kept.saving || unread || settingsPending;
  // Published or archived by somebody else while the words waited.
  const notDraft = Boolean(given?.notDraft);
  const [saveError, setSaveError] = useState("");
  const atQuestionLimit = draft.questions.length >= SURVEY_AUTHORING_LIMITS.questionsMax;
  const questionLimit = t("engagement.surveyQuestionLimit", { maximum: SURVEY_AUTHORING_LIMITS.questionsMax });
  // Synchronous write lock (record 8435): refuses a second activation before
  // React commits the busy state.
  const busyWriteRef = useRef(new Set());
  const set = (key, value) => setDraft((current) => ({ ...current, [key]: value }));
  // The chapter may be listed again later: the person still chooses. A new
  // survey with nothing written follows the list.
  const [asked, setAsked] = useState(0);
  useLayoutEffect(() => {
    const waiting = draft.chapterId === GONE_CHAPTER;
    const went = chapterLoss.went(draft.chapterId, chapterGone && !waiting, busy);
    if (busy) return;
    // An empty new survey follows the first chapter, unless the person
    // deliberately picked another chapter that is still available.
    // Losing a stored audience blocks the next write, but isn't a new edit.
    if (went && !created.current.id) pickedChapter.current = undefined;
    const first = chapterChoices[0]?.id ?? null;
    if (ownChapter && emptyNewSurvey() && (went || waiting || draft.chapterId !== pickedChapter.current)) {
      if (draft.chapterId !== first) set("chapterId", first);
    } else if (went) set("chapterId", GONE_CHAPTER);
  });
  const updateQuestion = (index, key, value) => set("questions", draft.questions.map((question, at) => at === index ? { ...question, [key]: value } : question));
  const updateQuestionOptions = (index, text) => {
    const current = draft.questions[index];
    const options = parseSurveyOptionLines(text).map((label) => (
      current.options.find((option) => String(optionLabel(option)) === label) ?? label
    ));
    set("questions", draft.questions.map((question, at) => at === index ? { ...question, optionsText: text, options } : question));
  };
  const updateOptionTranslation = (index, optionIndex, value) => {
    const question = draft.questions[index];
    const options = question.options.map((option, at) => {
      if (at !== optionIndex) return option;
      const previous = typeof option === "object" && option !== null ? option : { label: String(option) };
      return { ...previous, translations: translationsWith(previous, "label", value) };
    });
    updateQuestion(index, "options", options);
  };
  const updateQuestionType = (index, type) => setDraft((current) => {
    const changedKey = current.questions[index].clientKey;
    const remainsSelectable = !["text", "paragraph"].includes(type);
    return {
      ...current,
      questions: current.questions.map((question, at) => {
        if (at === index) {
          const options = ["text", "paragraph"].includes(type)
            ? []
            : type === "yes_no" && question.options.length !== 2 ? [] : question.options;
          return { ...question, type, options, optionsText: options === question.options ? question.optionsText : "", maxSelections: type === "checkbox" ? question.maxSelections : null };
        }
        return !remainsSelectable && question.branchParentKey === changedKey
          ? { ...question, branchParentKey: "", branchValue: "" }
          : question;
      }),
    };
  });
  const moveQuestion = (index, offset) => {
    const target = index + offset;
    if (target < 0 || target >= draft.questions.length) return;
    const questions = [...draft.questions];
    [questions[index], questions[target]] = [questions[target], questions[index]];
    set("questions", questions);
  };
  function save(event, publish = false) {
    return runBusyWrite(busyWriteRef, "survey", () => saveNow(event, publish), event);
  }

  async function saveNow(event, publish = false) {
    event.preventDefault();
    if (busy) return;
    setSaveError("");
    // The line at the audience says why; each press says it again.
    if (chapterGone) {
      setAsked((count) => count + 1);
      return;
    }
    const stored = created.current;
    const id = draft.id || stored.id;
    const payload = {
      ...(id ? { id } : {}),
      // The save rewrites chapter_id on every call: always send the audience
      // the editor shows (no chapter is the whole organization).
      chapterId: draft.chapterId || null,
      title: draft.title.trim(), description: draft.description.trim(),
      authoredLanguage: draft.authoredLanguage,
      translations: draft.translations,
      privacyMinResponses: Number(draft.privacyMinResponses),
      questions: draft.questions,
      // A draft sends its guide (null removes it). A published
      // survey's guide is frozen, so the key is left out and kept as it is.
      ...(surveyGuideFrozen ? {} : { decisionGuide: draft.decisionGuide ?? null }),
    };
    // A draft the database would refuse names its question, field and reason
    // here instead of round-tripping to a bare HTTP 400.
    const problem = surveyDraftProblem(payload);
    if (problem) {
      setSaveError(surveySaveFailureNotice(t, problem));
      return;
    }
    if (chapterOnly && !payload.chapterId && !payload.id) {
      setSaveError(t("engagement.audienceChapterOnly"));
      return;
    }
    if (draft.cadence === "quarterly" && automatic && (!zone || !periodKey)) {
      setSaveError(typedTimeText(lang, "unavailable"));
      return;
    }
    payload.questions = surveyQuestionsForSave(payload.questions);
    const timeProblem = typedTimeProblem(t, lang, zone, [[answerWindow.opens, initial?.opensAt], [answerWindow.closes, initial?.closesAt]]);
    if (timeProblem) {
      setSaveError(timeProblem);
      return;
    }
    const windowProblem = surveyWindowProblem(answerWindow, publish);
    if (windowProblem) {
      setSaveError(t(windowProblem));
      return;
    }
    // An unchanged start or close keeps its stored value to the second, so a
    // save never reads as a window move.
    const windowForSave = surveyWindowForSave(answerWindow, initial);
    // The server refuses a coordinator-only caller's window move on a survey
    // that reaches the whole organization. The draft saves in two calls, so
    // say so before either one runs instead of saving the text alone.
    if (!publish && chapterOnly && payload.id && !payload.chapterId && windowForSave.moved && initial?.status !== "closed") {
      setSaveError(t("engagement.coordinatorWindowOrganizationRefused"));
      return;
    }
    setBusy(true);
    if (automatic && draft.cadence === "quarterly") setRetained(periodToKeep);
    let contentSaved = false;
    try {
      const operations = {
        cadence: draft.cadence,
        periodKey: draft.cadence === "quarterly" ? periodKey : null,
        operationsState: publish ? "ready" : "draft",
        opensAt: windowForSave.opensAt,
        closesAt: windowForSave.closesAt,
        // Keep the owner and review date the operations form set; the RPC
        // rewrites every operations field it is given.
        ownerUserId: draft.ownerUserId || null,
        reviewDueAt: draft.reviewDueAt || null,
        readinessDueAt: draft.readinessDueAt || null,
      };
      if (publish) {
        // One atomic RPC: status and operating configuration commit or roll
        // back together, so a failure notice can never describe a survey that
        // is already live to members.
        const published = await kept.save(() => engagementApi.publishSurvey(client, payload, operations));
        if (published?.id) { stored.id = published.id; onStored(published.id, operations); }
      } else {
        await kept.save(async () => {
          const saved = await engagementApi.saveSurveyDraft(client, payload);
          contentSaved = true;
          stored.id = saved.id;
          await engagementApi.configureSurvey(client, saved.id, operations);
          onStored(saved.id, operations);
          return saved;
        });
      }
      // Capture the submitted chapter and period (even automatic ones) only
      // when both writes succeeded. The live editor may already differ.
      stored.savedChapter = payload.chapterId;
      stored.savedPeriodKey = operations.periodKey;
      kept.forget();
      onNotice(publish ? t("engagement.surveyPublished") : t("engagement.surveySaved"));
      // Words typed while it was sent are still to be saved: stay open.
      if (kept.done()) await onDone(left());
      else if (publish) setSaveError(t("engagement.surveyNotDraft"));
    } catch (error) {
      // 23505 is the quarterly period pre-check (or the unique index itself);
      // name the conflict in catalogue copy instead of echoing the database.
      if (publish && error?.code === "23505") setSaveError(t("engagement.surveyPeriodConflict", { period: periodKey }));
      else if (isCoordinatorChapterOnlyRefusal(error)) setSaveError(t(contentSaved ? "engagement.coordinatorWindowNotSaved" : "engagement.coordinatorChapterOnlyRefused"));
      else setSaveError(surveySaveFailureNotice(t, surveySaveRefusal(error)));
    }
    finally { setBusy(false); }
  }
  const clashLabel = (/** @type {string} */ name) => {
    const [part, field, language, text] = name.split(".");
    if (part === "answerWindow") return t(field === "opens" ? "engagement.starts" : "engagement.surveyCloses");
    if (field !== "translations") return SURVEY_LABELS[field] ? t(SURVEY_LABELS[field]) : "";
    return t("engagement.surveyTranslationField", { field: t(SURVEY_LABELS[text] ?? "engagement.title"), language: t(language === "es" ? "engagement.languageSpanish" : "engagement.languageEnglish") });
  };
  const shownSaved = (/** @type {string} */ name, /** @type {any} */ value) => {
    if (name.startsWith("answerWindow.")) return value ? formatGroupMoment(value, lang, zone) : "";
    if (name === "draft.questions") return value.map((/** @type {any} */ question, /** @type {number} */ index) => `${index + 1}. ${question.label}`).join("\n");
    if (name === "draft.chapterId") return value ? chapterChoices.find((chapter) => chapter.id === value)?.name ?? t("engagement.surveyAudienceSavedChapter") : t("engagement.surveyAudienceOrganization");
    if (name === "draft.cadence") return t(value === "quarterly" ? "engagement.quarterly" : "engagement.oneOff");
    return name.startsWith("draft.decisionGuide") ? value?.title ?? "" : value;
  };
  return <form className="eng-card eng-editor" onSubmit={save}>
    <div className="eng-card__head"><div><span className="eng-kicker">{t("engagement.longForm")}</span><h3>{draft.id ? t("engagement.editSurvey") : t("engagement.newSurvey")}</h3></div><button type="button" className="eng-link" onClick={() => kept.leave(onDone)}>{t("engagement.cancel")}</button></div>
    <div className="eng-grid">
      <label className="eng-field"><span>{t("engagement.title")}</span><input required minLength="3" maxLength="200" value={draft.title} onChange={(event) => set("title", event.target.value)} /></label>
      <label className="eng-field"><span>{t("engagement.cadence")}</span><select value={draft.cadence} onChange={(event) => set("cadence", event.target.value)}><option value="quarterly">{t("engagement.quarterly")}</option><option value="one_off">{t("engagement.oneOff")}</option></select></label>
      {draft.cadence === "quarterly" && <SurveyKeyField label={t("engagement.periodKey")} value={periodKey ?? ""} onChange={(value) => set("periodKey", value)} />}
      <label className="eng-field"><span>{t("engagement.privacyFloor")}</span><input type="number" min="3" max="50" value={draft.privacyMinResponses} aria-describedby="survey-editor-floor-hint" onChange={(event) => set("privacyMinResponses", event.target.value)} /></label>
      <p className="eng-field eng-field--wide eng-field__hint" id="survey-editor-floor-hint">{t("engagement.privacyFloorReportMinimum", { minimum: SURVEY_REPORT_MINIMUM })}</p>
      <label className="eng-field"><span>{t("engagement.surveyAudience")}</span><select value={chapterGone ? GONE_CHAPTER : draft.chapterId || ""} aria-invalid={chapterGone || undefined} aria-describedby={[chapterGone && chapterGoneId, chapterOnly && audienceNoteId].filter(Boolean).join(" ") || undefined} onChange={(event) => { setSaveError(""); chapterLoss.restore(null); pickedChapter.current = event.target.value; set("chapterId", event.target.value || null); }}>{chapterGone && <option value={GONE_CHAPTER} disabled>{t("engagement.audienceChooseChapter")}</option>}{(!chapterOnly || !draft.chapterId) && <option value="">{chapterOnly && !draft.id ? t("engagement.audienceChooseChapter") : t("engagement.surveyAudienceOrganization")}</option>}{chapterChoices.map((chapter) => <option key={chapter.id} value={chapter.id}>{chapter.name || chapter.id}</option>)}{draft.chapterId && !chapterGone && !chapterChoices.some((chapter) => chapter.id === draft.chapterId) && <option value={draft.chapterId}>{t("engagement.surveyAudienceSavedChapter")}</option>}</select></label>{chapterGone && <p key={asked} className="eng-notice eng-notice--error" role="alert" id={chapterGoneId}>{t("engagement.surveyChapterGone")}</p>}{chapterOnly && <p className="eng-row" id={audienceNoteId}>{t("engagement.audienceChapterOnly")}</p>}
      <label className="eng-field"><span>{t("engagement.starts")}</span><GroupInstantInput value={answerWindow.opens} onChange={setWindow("opens")} zone={zone} noteId={clockNoteId} /></label>
      <label className="eng-field"><span>{t("engagement.surveyCloses")}</span><GroupInstantInput value={answerWindow.closes} onChange={setWindow("closes")} zone={zone} noteId={clockNoteId} /></label>
      {chapterGone && (answerWindow.opens || answerWindow.closes) ? <p id={clockNoteId} className="eng-field eng-field--wide eng-field__hint"><small>{t("engagement.timesKept")}</small></p>
        : <GroupClockNote id={clockNoteId} zone={zone} className="eng-field eng-field--wide eng-field__hint" />}
      <p className="eng-field eng-field--wide eng-field__hint">{t("engagement.surveyWindowHelp")} {t("engagement.surveyRemindersHelp")}</p>
      <label className="eng-field eng-field--wide"><span>{t("engagement.description")}</span><textarea rows="3" maxLength="4000" value={draft.description} onChange={(event) => set("description", event.target.value)} /></label>
    </div>
    <SurveyTranslationDetails language={translationLanguageLabel}>
      <div className="eng-grid">
        <label className="eng-field"><span>{t("engagement.surveyTranslationField", { field: t("engagement.title"), language: translationLanguageLabel })}</span><input maxLength="200" value={translated(draft, "title")} onChange={(event) => set("translations", translationsWith(draft, "title", event.target.value))} /></label>
        <label className="eng-field"><span>{t("engagement.surveyTranslationField", { field: t("engagement.description"), language: translationLanguageLabel })}</span><textarea rows="3" maxLength="4000" value={translated(draft, "description")} onChange={(event) => set("translations", translationsWith(draft, "description", event.target.value))} /></label>
      </div>
    </SurveyTranslationDetails>
    <div className="eng-editor__questions"><div className="eng-card__head"><div><h4>{t("engagement.questionsSections")}</h4><p>{t("engagement.questionsHelp")} {!atQuestionLimit && questionLimit}</p></div><BusyButton type="button" className="eng-btn eng-btn--quiet" disabled={atQuestionLimit} disabledReason={questionLimit} onClick={() => set("questions", [...draft.questions, newSurveyQuestion(draft.questions.length, t)])}>{t("engagement.addQuestion")}</BusyButton></div>
      {draft.questions.map((question, index) => {
        const possibleParents = draft.questions.slice(0, index).filter((candidate) => ["radio", "checkbox", "dropdown", "scale", "rating", "yes_no"].includes(candidate.type));
        const parent = possibleParents.find((candidate) => candidate.clientKey === question.branchParentKey);
        const parentOptions = parent?.type === "yes_no" && !(parent.options || []).length ? ["yes", "no"] : ["scale", "rating"].includes(parent?.type) && !(parent.options || []).length ? [1, 2, 3, 4, 5] : (parent?.options || []);
        return <fieldset className="eng-question-editor" key={question.clientKey}>
        <legend>{t("engagement.questionNumber", { number: index + 1 })}</legend>
        <div className="eng-question-editor__order">{/* blocked-control: the question's legend, "Question 1", shows it is already first */}<button type="button" className="eng-link" disabled={index === 0} onClick={() => moveQuestion(index, -1)}>{t("engagement.moveUp")}</button>{/* blocked-control: the question's legend shows the highest number, so it is already last */}<button type="button" className="eng-link" disabled={index === draft.questions.length - 1} onClick={() => moveQuestion(index, 1)}>{t("engagement.moveDown")}</button></div>
        <label className="eng-field"><span>{t("engagement.prompt")}</span><input required maxLength="400" value={question.label} onChange={(event) => updateQuestion(index, "label", event.target.value)} /></label>
        <div className="eng-grid"><label className="eng-field"><span>{t("engagement.type")}</span><select value={question.type} onChange={(event) => updateQuestionType(index, event.target.value)}><option value="paragraph">{t("engagement.longAnswer")}</option><option value="text">{t("engagement.shortAnswer")}</option><option value="radio">{t("engagement.oneChoice")}</option><option value="checkbox">{t("engagement.multipleChoice")}</option><option value="dropdown">{t("engagement.dropdown")}</option><option value="scale">{t("engagement.scale")}</option><option value="rating">{t("engagement.rating")}</option><option value="yes_no">{t("engagement.yesNo")}</option></select></label><SurveyKeyField label={t("engagement.sectionKey")} value={question.sectionKey || ""} onChange={(value) => updateQuestion(index, "sectionKey", value)} /><label className="eng-field eng-field--wide"><span>{t("engagement.sectionTitle")}</span><input maxLength="200" value={question.sectionTitle || ""} onChange={(event) => updateQuestion(index, "sectionTitle", event.target.value)} /></label></div>
        {["radio", "checkbox", "dropdown", "scale", "rating"].includes(question.type) && <label className="eng-field"><span>{t("engagement.optionsLines")}{["scale", "rating"].includes(question.type) ? t("engagement.blankScale") : ""}</span><textarea rows="3" required={["radio", "checkbox", "dropdown"].includes(question.type)} aria-describedby={question.type === "dropdown" ? `${question.clientKey}-option-limit` : undefined} value={question.optionsText ?? surveyOptionLinesText(question.options)} onChange={(event) => updateQuestionOptions(index, event.target.value)} />{question.type === "dropdown" && <small className="eng-field__hint" id={`${question.clientKey}-option-limit`}>{t("engagement.surveyDropdownLimit", { minimum: SURVEY_AUTHORING_LIMITS.choiceOptionsMin, maximum: SURVEY_AUTHORING_LIMITS.dropdownOptionsMax })}</small>}</label>}
        {question.type === "checkbox" && <label className="eng-field"><span>{t("engagement.maximumSelections")}</span><input type="number" min="1" max={(question.options || []).length || 1} value={question.maxSelections || ""} onChange={(event) => updateQuestion(index, "maxSelections", event.target.value ? Number(event.target.value) : null)} /></label>}
        <SurveyTranslationDetails language={translationLanguageLabel}>
          <div className="eng-grid">
            <label className="eng-field"><span>{t("engagement.surveyTranslationField", { field: t("engagement.prompt"), language: translationLanguageLabel })}</span><input maxLength="400" value={translated(question, "label")} onChange={(event) => updateQuestion(index, "translations", translationsWith(question, "label", event.target.value))} /></label>
            <label className="eng-field"><span>{t("engagement.surveyTranslationField", { field: t("engagement.sectionTitle"), language: translationLanguageLabel })}</span><input maxLength="200" value={translated(question, "sectionTitle")} onChange={(event) => updateQuestion(index, "translations", translationsWith(question, "sectionTitle", event.target.value))} /></label>
            {plainChoices
              ? question.options.length > 0 && <p className="eng-field__hint">{t("engagement.surveyBargainingChoicesUntranslated")}</p>
              : question.options.map((option, optionIndex) => <label className="eng-field" key={`${optionValue(option)}-${optionIndex}`}><span>{t("engagement.surveyOptionTranslation", { option: optionLabel(option), language: translationLanguageLabel })}</span><input maxLength="160" value={translated(option, "label")} onChange={(event) => updateOptionTranslation(index, optionIndex, event.target.value)} /></label>)}
          </div>
        </SurveyTranslationDetails>
        {possibleParents.length > 0 && <div className="eng-grid eng-branch"><label className="eng-field"><span>{t("engagement.showAfter")}</span><select value={question.branchParentKey || ""} onChange={(event) => set("questions", draft.questions.map((item, at) => at === index ? { ...item, branchParentKey: event.target.value, branchValue: "" } : item))}><option value="">{t("engagement.alwaysShow")}</option>{possibleParents.map((candidate) => <option key={candidate.clientKey} value={candidate.clientKey}>{t("engagement.branchQuestion", { number: draft.questions.indexOf(candidate) + 1, label: candidate.label || t("engagement.untitled") })}</option>)}</select></label>{question.branchParentKey && <label className="eng-field"><span>{t("engagement.answerEquals")}</span>{parentOptions.length ? <select required value={question.branchValue || ""} onChange={(event) => updateQuestion(index, "branchValue", event.target.value)}><option value="">{t("engagement.chooseAnswer")}</option>{parentOptions.map((option) => { const value = typeof option === "object" ? option.value ?? option.label : option; const label = parent?.type === "yes_no" && !(parent.options || []).length ? t(`engagement.${value}`) : typeof option === "object" ? option.label ?? option.value : option; return <option key={String(value)} value={String(value)}>{label}</option>; })}</select> : <input required maxLength="200" value={question.branchValue || ""} onChange={(event) => updateQuestion(index, "branchValue", event.target.value)} />}</label>}</div>}
        <label className="eng-check"><input type="checkbox" checked={Boolean(question.required)} onChange={(event) => updateQuestion(index, "required", event.target.checked)} /> {t("engagement.required")}</label>
        {draft.questions.length > 1 && <button type="button" className="eng-link eng-link--danger" onClick={() => set("questions", draft.questions.filter((_, at) => at !== index))}>{t("engagement.removeQuestion")}</button>}
      </fieldset>;})}
    </div>
    <DecisionGuideAttach guide={draft.decisionGuide ?? null} frozen={surveyGuideFrozen} disabled={busy} hint="decisionGuide.attachHintEngagement" onChange={(next) => set("decisionGuide", next)} />
    {notDraft ? <div className="eng-notice eng-notice--error" role="alert">{t("engagement.surveyNotDraft")}</div>
      : <div className="eng-actions"><BusyButton type="submit" className="eng-btn eng-btn--quiet" pending={busy}>{t("engagement.saveDraft")}</BusyButton><BusyButton type="button" className="eng-btn" pending={busy} onClick={(event) => save(event, true)}>{t("engagement.publishSurvey")}</BusyButton></div>}
    {saveError && <div className="eng-notice eng-notice--error" role="alert">{saveError}</div>}
    <KeptClashes className="eng-notice eng-notice--error" kept={kept} label={clashLabel} show={shownSaved} />
  </form>;
}

// A flagged response is read through get_organization_survey_review_detail
// before the review state can change: the select only renders once the
// answers have been shown. Below the survey's privacy floor the server
// answers "collecting" with no answers, and the row says so instead of offering triage.
function SurveyReviewRow({ review, client, zone = null, onNotice, onUpdate }) {
  const { t, lang } = useLang();
  const viewerZone = useViewerTimeZone();
  const [detail, setDetail] = useState(null);
  const [loading, setLoading] = useState(false);
  async function readResponse() {
    setLoading(true);
    try { setDetail(await engagementApi.loadSurveyReview(client, review.sessionId)); }
    catch { onNotice(t("engagement.responseLoadFailed"), true); }
    finally { setLoading(false); }
  }
  if (detail?.state === "collecting") {
    return <p className="eng-row">{t("engagement.reviewCollecting", { count: detail.responseCount ?? 0, minimum: detail.privacyMinResponses ?? 3 })}</p>;
  }
  const answers = Array.isArray(detail?.answers) ? detail.answers : [];
  const followUp = formatReaderMoment(review.followUpDueAt, lang, viewerZone, zone);
  return <div>
    <div className="eng-row eng-row--survey-review"><span><strong>{statusLabel(t, review.state)}</strong><small>{followUp ? t("engagement.followUpDate", { date: followUp }) : t("engagement.noFollowUp")}</small></span>{detail
      ? <select aria-label={t("engagement.reviewState")} value={review.state} onChange={(event) => onUpdate(event.target.value)}><option value="unreviewed">{t("engagement.unreviewed")}</option><option value="assigned">{t("engagement.assigned")}</option><option value="follow_up">{t("engagement.followUp")}</option><option value="resolved">{t("engagement.resolved")}</option><option value="dismissed">{t("engagement.dismissed")}</option></select>
      : <span className="eng-reasoned"><BusyButton type="button" className="eng-link" pending={loading} disabled={!review.sessionId} disabledReason={t("engagement.responseUnavailable")} onClick={readResponse}>{t("engagement.readResponse")}</BusyButton></span>}</div>
    {detail && (answers.length
      ? answers.map((answer, index) => <div className="eng-row" key={answer.questionId || index}><span><strong>{answer.label}</strong><small>{surveyAnswerLabel(answer.value)}</small></span></div>)
      : <p>{t("engagement.responseNoAnswers")}</p>)}
  </div>;
}

// The operations fields configure_organization_survey_operations rewrites on
// every call, read from the staff snapshot so one form never clears another's.
export function surveyOperationsFields(survey) {
  return {
    cadence: survey?.cadence || "one_off",
    periodKey: survey?.cadence === "quarterly" ? survey?.periodKey || null : null,
    operationsState: survey?.operationsState || "draft",
    opensAt: survey?.opensAt || null,
    closesAt: survey?.closesAt || null,
    ownerUserId: survey?.ownerUserId || null,
    reviewDueAt: survey?.reviewDueAt || null,
    readinessDueAt: (survey?.tasks || []).find((task) => task?.reason === "readiness")?.dueAt || null,
  };
}

// A save here sends every operations field, so it must start from what is
// stored. A row whose read began before the last save here ended may not have
// it, so that save stands over the row: in the settings, in the editor and
// after another tab. Reads and saves are counted together.
let surveySteps = 0;
const nextSurveyStep = () => { surveySteps += 1; return surveySteps; };
const surveyReadAt = new WeakMap();
const markSurveysRead = (/** @type {any} */ surveys, /** @type {number} */ step) => { for (const survey of Array.isArray(surveys) ? surveys : []) surveyReadAt.set(survey, step); };
function operationsSinceRead(/** @type {any} */ survey, /** @type {{step:number,operations:any}|undefined} */ saved) {
  return saved && (surveyReadAt.get(survey) ?? 0) < saved.step ? saved.operations : null;
}
function storedOperations(/** @type {any} */ survey, /** @type {{step:number,operations:any}|undefined} */ saved) {
  return { ...surveyOperationsFields(survey), ...operationsSinceRead(survey, saved) };
}

// A time here is kept as an instant and shown on the clock of the group
// it is for: its chapter's, or the organization's (`null`). `undefined` is a
// chapter that is not known, which has no clock to type on.
const groupOf = (chapterId) => (chapterId === null ? null : { chapterId });

// A list row that does not name its chapter keeps the labelled default clock.
function useRowZone(chapterId) {
  const zones = useGroupTimeZones()?.zones;
  return chapterId === undefined ? undefined : zoneForGroup(zones, { chapterId });
}

const instantOrNull = (value) => {
  const at = value && !unresolvedTime(value) ? Date.parse(value) : NaN;
  return Number.isNaN(at) ? null : new Date(at).toISOString();
};
const minuteOf = (value) => Math.floor(Date.parse(instantOrNull(value) ?? "") / 60_000);
const sameMinute = (one, other) => minuteOf(one) === minuteOf(other);

// Typing a stored time's own text back means that stored time: its seconds, and
// its own one of two repeated hours, which the field cannot show. Text that is
// no time yet, as a skipped hour, stays for the form to refuse.
function typedOver(stored, next, zone) {
  return stored && next && zone && !unresolvedTime(next) && zonedDateTimeInputValue(next, zone) === zonedDateTimeInputValue(stored, zone) ? stored : next;
}

// Why the times typed here, as [value, stored] pairs, cannot be saved yet.
function typedTimeProblem(t, lang, zone, times) {
  const typed = times.filter(([value, stored]) => value && !sameMinute(value, stored));
  if (typed.length && !zone) return typedTimeText(lang, "unavailable");
  const unresolved = typed.filter(([value]) => unresolvedTime(value));
  if (!unresolved.length) return "";
  return unresolved.every(([value]) => zonedDateTimeInputToIso(value, zone)) ? typedTimeText(lang, "review") : t("inbox.scheduleTimeInvalid");
}

// The start and close a save sends: a field the person left as it loaded keeps
// its stored time (which may carry seconds the minute input cannot show), and
// `moved` says whether either one changed.
export function surveyWindowForSave({ opens = "", closes = "" } = {}, initial = null) {
  const keep = (chosen, stored) => (sameMinute(chosen, stored) || (!chosen && !stored) ? { value: stored || null, moved: false } : { value: instantOrNull(chosen), moved: true });
  const start = keep(opens, initial?.opensAt);
  const end = keep(closes, initial?.closesAt);
  return { opensAt: start.value, closesAt: end.value, moved: start.moved || end.moved };
}

// The answer window the database accepts (opens_at < closes_at), checked here
// so the author reads which field to change; a published survey's close time
// must still be ahead.
export function surveyWindowProblem({ opens = "", closes = "" } = {}, publish = false, now = Date.now()) {
  const opensAt = instantOrNull(opens);
  const closesAt = instantOrNull(closes);
  if ((opens && !opensAt) || (closes && !closesAt)) return "engagement.surveyWindowInvalid";
  if (opensAt && closesAt && Date.parse(opensAt) >= Date.parse(closesAt)) return "engagement.surveyWindowOrder";
  if (publish && closesAt && Date.parse(closesAt) <= now) return "engagement.surveyClosesPast";
  return null;
}

const SURVEY_TIMES = { opens: "opensAt", closes: "closesAt", readinessDue: "readinessDueAt", reviewDue: "reviewDueAt" };

// The chapter a survey is for. The staff list does not name it, so once group
// clocks are released the open settings read it from the survey itself: again
// with each new row of a draft, whose chapter can change, and once after that.
function useSurveyChapter(client, survey, open) {
  const listed = Object.hasOwn(survey, "chapterId");
  const [read, setRead] = useState(/** @type {{survey:any,chapterId?:string|null}|null} */ (null));
  const known = Boolean(read) && (read.survey === survey || read.survey.status !== "draft");
  const wanted = useGroupTimeZones()?.zones?.released === true && open && !listed && !known;
  useEffect(() => {
    if (!wanted) return undefined;
    let active = true;
    engagementApi.loadSurveyDraft(client, survey.id).then(
      (saved) => { if (active) setRead({ survey, chapterId: saved?.chapterId ?? null }); },
      () => { if (active) setRead(null); }, // no chapter, no clock: the form says so
    );
    return () => { active = false; };
  }, [client, survey, wanted]);
  if (listed) return survey.chapterId ?? null;
  return known ? read.chapterId : undefined;
}

// The
// privacy floor after publish, the survey owner and the review and readiness
// due dates had write paths and no control.
// Unsaved values and
// the open panel are mirrored into the survey list's draft store, so a card
// that leaves the page (a filter change) comes back as it was left. A save that
// succeeds clears its fields from the store.
function SurveyOperationSettings({ survey, saved, client, members, busy, onSaveFloor, onSaveWaiver, onSaveOperations, draft = null, onDraft = () => {} }) {
  const { t, lang } = useLang();
  const fields = storedOperations(survey, saved);
  const [floor, setFloor] = useState(draft?.floor ?? String(survey.privacyMinResponses ?? 3));
  // The page owns these edits, so a save can settle after the card
  // has been taken down and opened again. Untouched fields follow storage.
  const owner = draft?.owner ?? (fields.ownerUserId || "");
  const timeEdits = Object.fromEntries(Object.keys(SURVEY_TIMES).filter((key) => typeof draft?.[key] === "string").map((key) => [key, draft[key]]));
  const time = (/** @type {string} */ key) => timeEdits[key] ?? fields[SURVEY_TIMES[key]] ?? "";
  const timeForSave = (/** @type {string} */ key) => {
    const stored = fields[SURVEY_TIMES[key]];
    return timeEdits[key] === undefined || sameMinute(timeEdits[key], stored) ? stored : instantOrNull(timeEdits[key]);
  };
  const windowOpen = survey.status !== "closed";
  const [initiallyOpen] = useState(Boolean(draft?.settingsOpen));
  const [open, setOpen] = useState(initiallyOpen);
  const zone = useGroupEntryZone(groupOf(useSurveyChapter(client, survey, open)));
  const clockNoteId = useId();
  // A survey can stay open past its close time (closeout due); the close must
  // be ahead only when this form changes it, so owner and due-date saves still
  // work on an expired window.
  const windowProblem = windowOpen ? surveyWindowProblem({ opens: time("opens"), closes: time("closes") }, survey.status === "open" && timeEdits.closes !== undefined) : null;
  const timeProblem = typedTimeProblem(t, lang, zone, Object.keys(timeEdits).filter((key) => windowOpen || !["opens", "closes"].includes(key)).map((key) => [timeEdits[key], fields[SURVEY_TIMES[key]]]))
    || (windowProblem ? t(windowProblem) : "");
  // The
  // control follows the saved owner when a reload changes it and nothing is
  // being edited, and a saved owner missing from the member list is still
  // shown as chosen; a select whose value has no option shows "No owner".
  const ownerListed = !owner || (members || []).some((member) => member.id === owner);
  const edit = (setter, key) => (event) => { setter(event.target.value); onDraft({ [key]: event.target.value }); };
  const timeInput = (/** @type {string} */ key) => <GroupInstantInput value={time(key)} zone={zone} noteId={clockNoteId} aria-invalid={(key === "closes" && Boolean(windowProblem)) || undefined} onChange={(typed) => {
    const value = typedOver(fields[SURVEY_TIMES[key]], typed, zone);
    onDraft({ [key]: value });
  }} />;
  function saveOperations() {
    const times = {
      opensAt: windowOpen ? timeForSave("opens") : fields.opensAt, closesAt: windowOpen ? timeForSave("closes") : fields.closesAt,
      reviewDueAt: timeForSave("reviewDue"), readinessDueAt: timeForSave("readinessDue"),
    };
    return onSaveOperations({ ...fields, ownerUserId: owner || null, ...times }, { owner, ...timeEdits });
  }
  const floorNumber = Number(floor);
  const { privacyMin: min, privacyMax: max } = SURVEY_AUTHORING_LIMITS;
  const floorValid = Number.isInteger(floorNumber) && floorNumber >= min && floorNumber <= max;
  const floorChanged = floorNumber !== survey.privacyMinResponses;
  const cannotLower = survey.floorWaived && (survey.status !== "draft" || !survey.floorWaivable);
  const unsavedWaiverFloor = !survey.floorWaived && floorChanged;
  const floorRange = t("engagement.privacyFloorRange", { min, max });
  const rangeId = `survey-floor-range-${survey.id}`;
  const minimumId = `survey-floor-hint-${survey.id}`;
  // Keep the reason stable so BusyButton can track and announce each refused press.
  const invalidFloorReason = useMemo(() => <span id={rangeId}>{floorRange}</span>, [rangeId, floorRange]);
  const floorReason = !floorValid ? invalidFloorReason : cannotLower && floorNumber < survey.privacyMinResponses ? t("engagement.floorLowerBlocked") : !floorChanged ? t("engagement.privacyFloorUnchanged") : null;
  return <details className="eng-details" open={initiallyOpen || undefined} onToggle={(event) => { setOpen(event.currentTarget.open); onDraft({ settingsOpen: event.currentTarget.open }); }}><summary>{t("engagement.operationsSettings")}</summary>
    <div className="eng-grid">
      <div className="eng-field">
        <label className="eng-field"><span>{t("engagement.privacyFloor")}</span><input type="number" inputMode="numeric" min={min} max={max} step="1" value={floor} aria-invalid={!floorValid || undefined} aria-describedby={`${rangeId} ${minimumId}`} onChange={edit(setFloor, "floor")} /></label>
        {(floorValid || busy) && <small className="eng-field__hint" id={rangeId}>{floorRange}</small>}
      </div>
      <div>
        <BusyButton type="button" className="eng-btn eng-btn--quiet" pending={busy} disabled={Boolean(floorReason)} disabledReason={floorReason} onClick={async () => { if (await onSaveFloor(floorNumber)) onDraft({ floor: undefined }); }}>{t("engagement.savePrivacyFloor")}</BusyButton>
      </div>
      {/* The creator's
          waiver, a checkbox under the floor field, before the survey opens. */}
      {survey.floorWaivable && <label className="eng-check eng-field--wide"><input type="checkbox" checked={Boolean(survey.floorWaived)} disabled={busy || unsavedWaiverFloor} aria-describedby={minimumId} onChange={(event) => onSaveWaiver(event.target.checked)} /> {t("engagement.waiveFloorMinimum", { minimum: SURVEY_REPORT_MINIMUM })}</label>}
      {survey.floorWaived && !survey.floorWaivable && <p className="eng-field eng-field--wide">{t("engagement.floorWaivedByCreator", { minimum: SURVEY_REPORT_MINIMUM })}</p>}
      <p className="eng-field eng-field--wide eng-field__hint" id={minimumId}>{survey.floorWaivable && unsavedWaiverFloor && t("engagement.saveBeforeWaiver") + " "}{t(survey.floorWaived ? "engagement.privacyFloorWaivedMinimum" : "engagement.privacyFloorReportMinimum", { minimum: SURVEY_REPORT_MINIMUM })}</p>
    </div>
    <div className="eng-grid">
      <label className="eng-field"><span>{t("engagement.surveyOwner")}</span><select value={owner} onChange={(event) => onDraft({ owner: event.target.value })}><option value="">{t("engagement.noOwner")}</option>{!ownerListed && <option value={owner}>{t("engagement.savedOwner")}</option>}{(members || []).map((member) => <option key={member.id} value={member.id}>{member.name}</option>)}</select></label>
      <label className="eng-field"><span>{t("engagement.readinessDue")}</span>{timeInput("readinessDue")}</label>
      <label className="eng-field"><span>{t("engagement.reviewDue")}</span>{timeInput("reviewDue")}</label>
      {windowOpen && <><label className="eng-field"><span>{t("engagement.starts")}</span>{timeInput("opens")}</label>
      <label className="eng-field"><span>{t("engagement.surveyCloses")}</span>{timeInput("closes")}</label></>}
      <GroupClockNote id={clockNoteId} zone={zone} className="eng-field eng-field--wide eng-field__hint" />
      {timeProblem && <p className="eng-field eng-field--wide" role="alert">{timeProblem}</p>}
      {/* blocked-control: the alert just above names the date rule the save waits for */}
      <BusyButton type="button" className="eng-btn eng-btn--quiet" pending={busy} disabled={Boolean(timeProblem)} onClick={saveOperations}>{t("engagement.saveOperations")}</BusyButton>
    </div>
  </details>;
}

// The derived
// attention for one survey (coverage escalation, low-response follow-up and
// reminder cadence), worded from configured day thresholds only.
function SurveyAttention({ attention, zone }) {
  const { t, lang } = useLang();
  if (!attention) return null;
  const lines = [];
  const escalation = attention.escalation;
  if (escalation) {
    lines.push(<p key="escalation" className={`eng-attention eng-attention--${escalation.level}`}><strong>{knownOrFallback(t, `engagement.level.${escalation.level}`, "engagement.level.unknown")}</strong> {knownOrFallback(t, `engagement.escalation.${escalation.reason}`, "engagement.escalation.unknown", { days: escalation.thresholdDays ?? 0 })}</p>);
  }
  if (attention.lowResponse) {
    lines.push(<p key="low" className="eng-attention">{t(attention.lowResponse.state === "no_responses" ? "engagement.followUpNoResponses" : "engagement.followUpLowResponses", { threshold: attention.lowResponse.threshold })}</p>);
  }
  if (attention.reminder) {
    const when = formatGroupMoment(attention.reminder.dueAt, lang, zone);
    lines.push(<p key="reminder" className="eng-attention">{attention.reminder.due ? t("engagement.reminderDue") : t("engagement.reminderScheduled", { date: when })} {t(attention.reminder.scheduledSending ? "engagement.reminderAutoSend" : "engagement.reminderManualSend")}</p>);
  }
  return lines.length ? <div className="eng-attention-list">{lines}</div> : null;
}

// The first or the last instant of a typed day on the survey group's clock, never the browser's. A day the zone skipped begins with the next one.
function dayBoundary(value, endOfDay, zone) {
  if (!value) return null;
  const start = zoneMidnight(value, zone) ?? zoneMidnight(addDays(value, 1), zone);
  return (endOfDay ? new Date(nextZoneMidnight(start, zone).getTime() - 1) : start).toISOString();
}

function SurveyOperations({ survey, saved = undefined, onStored, client, members = [], onUpdated, onNotice, onEdit, attention = null, exportsEnabled = true, draft = null, onDraft = () => {} }) {
  const { t, lang } = useLang();
  // Tooling ledger 289: several writes can run on one card at once (Mark done
  // and the review state are not held by busy), so busy counts the writes in
  // flight; the first to finish no longer frees the card while another runs.
  const [inFlight, setInFlight] = useState(0);
  const busy = inFlight > 0 || Boolean(draft?.saving);
  const setBusy = (on) => setInFlight((count) => (on ? count + 1 : Math.max(0, count - 1)));
  // Synchronous write lock (record 8435): refuses a second activation before
  // React commits the busy state.
  const busyWriteRef = useRef(new Set());
  const [report, setReport] = useState(null);
  const [reportFailure, setReportFailure] = useState("");
  const localizedReportQuestions = report ? localizeSurvey(report, lang).questions : [];
  const [exportResult, setExportResult] = useState("");
  const exportSucceeded = exportResult === "engagement.exportDownloaded";
  const [range, setRange] = useState(draft?.range ?? { from: "", to: "" });
  const editRange = (key) => (event) => { const next = { ...range, [key]: event.target.value }; setRange(next); onDraft({ range: next }); };
  // The snapshot
  // returns coverage null where it withholds the totals; that is not zero.
  const coverageWithheld = survey.coverage === null;
  const coverage = survey.coverage || {};
  // Only the operations whose controls show busy take the lock; a task or
  // review update still runs alongside them, as it did (record 8435).
  function lockedAct(work, message) {
    return runBusyWrite(busyWriteRef, "survey-ops", () => act(work, message));
  }

  async function act(work, message) {
    setBusy(true);
    try { await work(); onNotice(message); await onUpdated(); return true; }
    catch (error) { onNotice(t(isCoordinatorChapterOnlyRefusal(error) ? "engagement.coordinatorChapterOnlyActionRefused" : "engagement.surveyOperationFailed"), true); return false; }
    finally { setBusy(false); }
  }
  function saveSettings(operations, sent) {
    return lockedAct(async () => {
      onDraft({ saving: true });
      try {
        await engagementApi.configureSurvey(client, survey.id, operations);
        onStored(survey.id, operations);
        // Clear only the edits this write confirmed, even after a remount.
        onDraft((current) => Object.fromEntries(Object.keys(sent)
          .filter((key) => current[key] === sent[key]).map((key) => [key, undefined])));
      } finally {
        onDraft({ saving: false });
      }
    }, t("engagement.operationsSaved"));
  }

  function markDone(task) {
    // Saving survey settings also assigns the readiness task and sets its due date.
    // Only a newer confirmed write supersedes the task itself. A null is
    // an explicit clearing; a missing field leaves the task value alone.
    const confirmed = task.reason === "readiness" ? operationsSinceRead(survey, saved) : null;
    const { ownerUserId: assignedTo = task.assignedTo, readinessDueAt: dueAt = task.dueAt } = confirmed ?? {};
    return act(() => engagementApi.updateSurveyTask(client, task.id, { ...task, assignedTo, dueAt, status: "done" }), t("engagement.taskCompleted"));
  }

  function showReport() {
    return runBusyWrite(busyWriteRef, "survey-ops", () => showReportNow());
  }

  function showWholeSurvey() {
    return runBusyWrite(busyWriteRef, "survey-ops", () => {
      const whole = { from: "", to: "" };
      setRange(whole);
      onDraft({ range: whole });
      return showReportNow(whole);
    });
  }

  async function showReportNow(selectedRange = range) {
    setBusy(true);
    setExportResult("");
    setReportFailure("");
    try {
      // Dated reports must cover the same whole-survey cohort.
      setReport(exportsEnabled && (selectedRange.from || selectedRange.to)
        ? await engagementApi.loadSurveyReportWindow(client, survey.id, dayBoundary(selectedRange.from, false, rangeZone), dayBoundary(selectedRange.to, true, rangeZone))
        : await engagementApi.loadSurveyReport(client, survey.id));
    }
    catch (error) {
      setReport(null);
      setReportFailure(error?.code === "22023" && /survey report requires whole survey/.test(error?.message || "")
        ? "engagement.reportWholeSurveyRequired" : "engagement.reportFailed");
    }
    finally { setBusy(false); }
  }
  // CSV/XLSX for the
  // chosen date range; the server refuses a range below the privacy floor.
  function exportReport(format) {
    return runBusyWrite(busyWriteRef, "survey-ops", () => exportReportNow(format));
  }

  async function exportReportNow(format) {
    setBusy(true);
    setExportResult("");
    try {
      if (format === "json") downloadJson(`survey-${survey.id}.json`, await engagementApi.exportSurvey(client, survey.id));
      else downloadSurveyExport(await engagementApi.exportSurveyWindow(client, survey.id, dayBoundary(range.from, false, rangeZone), dayBoundary(range.to, true, rangeZone), format), format, t, lang);
      setExportResult("engagement.exportDownloaded");
    } catch (error) {
      // The JSON export takes no range and its server function never refuses
      // below the floor (it returns the report unavailable, with no
      // responses), so the range sentence is only for CSV and XLSX.
      setExportResult(error?.code === "22023" && /survey report requires whole survey/.test(error?.message || "")
        ? "engagement.reportWholeSurveyRequired"
        : format !== "json" && /privacy floor/i.test(error?.message || "") ? "engagement.exportBelowFloor" : "engagement.exportFailed");
    } finally { setBusy(false); }
  }
  const zone = useRowZone(Object.hasOwn(survey, "chapterId") ? survey.chapterId ?? null : undefined);
  const viewerZone = useViewerTimeZone();
  const rangeZone = zone ?? viewerZone;
  return <article className="eng-card eng-ops-card">
    <div className="eng-card__head"><div><span className="eng-kicker">{survey.cadence === "quarterly" ? quarterlyKicker(t, survey.periodKey) : t("engagement.oneOff")}</span><h3 id={`eng-survey-${survey.id}`} tabIndex={-1}>{survey.title}</h3></div><span className={`eng-status eng-status--${survey.status}`}>{statusLabel(t, survey.status)}</span></div>
    {coverageWithheld
      ? <p className="eng-row">{t("engagement.coverageWithheld")}</p>
      : <div className="eng-metrics"><div><span>{t("engagement.responses")}</span><strong>{formatCount(survey.reviewLane?.responseCount ?? 0, lang)}</strong></div><div><span>{t("engagement.audience")}</span><strong>{formatCount(coverage.total || 0, lang)}</strong></div><div><span>{t("engagement.sent")}</span><strong>{formatCount(coverage.sent || 0, lang)}</strong></div><div><span>{t("engagement.engaged")}</span><strong>{formatCount(coverage.engaged || 0, lang)}</strong></div><div><span>{t("engagement.failed")}</span><strong>{formatCount(coverage.failed || 0, lang)}</strong></div></div>}
    {!coverageWithheld && !coverage.total && (survey.reviewLane?.responseCount ?? 0) > 0 && <p className="eng-row">{t("engagement.coverageUntracked")}</p>}
    {survey.closesAt && <p className="eng-row">{t(survey.status === "closed" ? "engagement.surveyClosedAt" : "engagement.surveyClosesAt", { date: formatGroupMoment(survey.closesAt, lang, zone) })}</p>}
    <SurveyAttention attention={attention} zone={zone} />
    <div className="eng-actions">
      {survey.status === "draft" && <button type="button" className="eng-btn eng-btn--quiet" onClick={() => onEdit(survey)}>{t("engagement.edit")}</button>}
      {survey.status === "open" && <><BusyButton type="button" className="eng-btn" pending={busy} onClick={() => lockedAct(() => engagementApi.prepareDistribution(client, survey.id), t("engagement.distributionQueued"))}>{t("engagement.distribute")}</BusyButton><BusyButton type="button" className="eng-btn eng-btn--quiet" pending={busy} onClick={() => lockedAct(() => engagementApi.queueReminders(client, survey.id), t("engagement.remindersQueued"))}>{t("engagement.remind")}</BusyButton>{<BusyButton type="button" className="eng-btn eng-btn--quiet" pending={busy} onClick={showReport}>{t("engagement.report")}</BusyButton>}<BusyButton type="button" className="eng-btn eng-btn--quiet" pending={busy} onClick={() => lockedAct(() => engagementApi.closeSurvey(client, survey.id), t("engagement.surveyClosed"))}>{t("engagement.close")}</BusyButton></>}
      {survey.status === "closed" && <BusyButton type="button" className="eng-btn eng-btn--quiet" pending={busy} onClick={() => lockedAct(() => engagementApi.reopenSurvey(client, survey.id), t("engagement.surveyReopened"))}>{t("engagement.reopen")}</BusyButton>}
    </div>
    {survey.status !== "draft" && <WorksiteSurveyReport surveyId={survey.id} client={client} />}
    <SurveyOperationSettings survey={survey} saved={saved} client={client} members={members} busy={busy} draft={draft} onDraft={onDraft}
      onSaveFloor={(value) => lockedAct(() => engagementApi.setSurveyPrivacyFloor(client, survey.id, value), t("engagement.privacyFloorSaved"))}
      onSaveWaiver={(waived) => lockedAct(() => engagementApi.setSurveyFloorWaiver(client, survey.id, waived), t(waived ? "engagement.floorWaiverSaved" : "engagement.floorWaiverRemoved", { minimum: SURVEY_REPORT_MINIMUM }))}
      onSaveOperations={saveSettings} />
    {(survey.tasks || []).length > 0 && <details className="eng-details"><summary>{t("engagement.reviewTasks")}</summary>{survey.tasks.map((task) => <div className="eng-row" key={task.id}><span><strong>{taskReasonLabel(t, task.reason)}</strong><small>{statusLabel(t, task.status)}</small></span>{task.status !== "done" && <button type="button" className="eng-link" onClick={() => markDone(task)}>{t("engagement.markDone")}</button>}</div>)}</details>}
    {survey.status !== "draft" && survey.reviewLane?.state === "collecting" && <p className="eng-row">{t("engagement.reviewCollecting", { count: survey.reviewLane.responseCount ?? 0, minimum: survey.reviewLane.privacyMinResponses ?? survey.privacyMinResponses ?? 3 })}</p>}
    {(survey.reviews || []).length > 0 && <details className="eng-details"><summary>{t("engagement.reviewLane", { count: survey.reviews.length })}</summary>{survey.reviews.map((review) => <SurveyReviewRow key={review.id} review={review} client={client} zone={zone} onNotice={onNotice} onUpdate={(state) => act(() => engagementApi.updateSurveyReview(client, review.id, { ...review, state }), t("engagement.reviewUpdated"))} />)}</details>}
    {(report || reportFailure) && <div className="eng-report"><div className="eng-card__head"><h4>{t("engagement.surveyReport")}</h4><div className="eng-actions">{exportsEnabled && <><BusyButton type="button" className="eng-link" pending={busy} disabled={!report?.available} disabledReason={t(reportFailure || "engagement.aggregation", { minimum: report?.privacyMinResponses, count: report?.responseCount })} onClick={() => exportReport("csv")}>{t("engagement.exportCsv")}</BusyButton><BusyButton type="button" className="eng-link" pending={busy} disabled={!report?.available} disabledReason={t(reportFailure || "engagement.aggregation", { minimum: report?.privacyMinResponses, count: report?.responseCount })} onClick={() => exportReport("xlsx")}>{t("engagement.exportXlsx")}</BusyButton></>}<BusyButton type="button" className="eng-link" pending={busy} onClick={() => exportReport("json")}>{t("engagement.exportJson")}</BusyButton></div></div>
      <SpokenMessage className={exportSucceeded ? "eng-notice" : "visually-hidden"}>{exportSucceeded && t(exportResult)}</SpokenMessage>
      {reportFailure && <p className="eng-notice eng-notice--error" role="alert">{t(reportFailure)}</p>}
      {exportResult && !exportSucceeded && <p className="eng-notice eng-notice--error" role="alert">{t(exportResult)}</p>}
      {exportsEnabled && <div className="eng-grid eng-report-range"><label className="eng-field"><span>{t("engagement.reportFrom")}</span><input type="date" value={range.from} onChange={editRange("from")} /></label><label className="eng-field"><span>{t("engagement.reportTo")}</span><input type="date" value={range.to} onChange={editRange("to")} /></label><BusyButton type="button" className="eng-btn eng-btn--quiet" pending={busy} onClick={showReport}>{t("engagement.applyRange")}</BusyButton>{(range.from || range.to) && <BusyButton type="button" className="eng-btn eng-btn--quiet" pending={busy} onClick={showWholeSurvey}>{t("engagement.reportWholeSurvey")}</BusyButton>}</div>}{report?.available ? <>{localizedReportQuestions.map((question) => <Fragment key={question.id}><div className="eng-row"><span><strong>{question.label}</strong><small>{question.withheld ? t("engagement.questionWithheld", { minimum: report.privacyMinResponses }) : t("engagement.answerCount", { count: question.answered })}</small></span><span>{question.distribution?.map((bucket) => `${reportBucketLabel(question, bucket)}: ${Number.isSafeInteger(bucket.count) ? bucket.count : t("engagement.optionWithheld", { minimum: report.privacyMinResponses })}`).join(" · ")}</span></div>{surveyReasonsPareto(question, report) && <ParetoCard name={`survey:${survey.id}:${question.id}`} use="survey" headingLevel={5} pareto={surveyReasonsPareto(question, report)} />}</Fragment>)}</> : report && <p>{t("engagement.aggregation", { minimum: report.privacyMinResponses, count: report.responseCount })}</p>}</div>}
  </article>;
}

// The tab drew every
// survey as a full card (420 surveys made a 130,000px page). The snapshot now
// carries the first page (open, then draft, then closed), the server's counts
// by status and a cursor; the status filter and Show more read further pages
// from get_staff_engagement_surveys. A snapshot without counts (a database
// that has not applied 20261003046000) still holds every survey, so the same
// filter and pages run over it locally. Unsaved settings, a report range and
// an open settings panel are kept per survey, so a filter change or the reload
// after an action never discards them; Show more moves focus to the first new
// card, and a reload re-reads as many rows as are on screen.
const SURVEY_FILTERS = ["all", "open", "draft", "closed"];
const SURVEY_PAGE = 20;
const SURVEY_STATUS_RANK = { open: 0, draft: 1, closed: 2 };

function localSurveyPage(all, filter, offset, limit) {
  const ordered = all
    .map((survey, index) => ({ survey, index }))
    .sort((a, b) => ((SURVEY_STATUS_RANK[a.survey.status] ?? 3) - (SURVEY_STATUS_RANK[b.survey.status] ?? 3)) || (a.index - b.index))
    .map(({ survey }) => survey);
  const matching = filter === "all" ? ordered : ordered.filter((survey) => survey.status === filter);
  const end = offset + limit;
  const counts = { all: all.length, open: 0, draft: 0, closed: 0 };
  for (const survey of all) if (survey.status in SURVEY_STATUS_RANK) counts[survey.status] += 1;
  return { surveys: matching.slice(offset, end), cursor: end < matching.length ? end : null, counts };
}

function firstSurveyPage(snapshot) {
  const surveys = Array.isArray(snapshot.surveys) ? snapshot.surveys : [];
  return snapshot.surveyCounts
    ? { filter: "all", surveys, cursor: snapshot.surveyCursor || null, counts: snapshot.surveyCounts }
    : { filter: "all", ...localSurveyPage(surveys, "all", 0, SURVEY_PAGE) };
}

async function readSurveyPages(client, filter, minimum, after) {
  let surveys = [];
  let cursor = after;
  let counts = null;
  do {
    const step = nextSurveyStep();
    const page = await engagementApi.loadStaffSurveys(client, {
      status: filter === "all" ? null : filter,
      after: cursor,
      limit: Math.min(100, Math.max(SURVEY_PAGE, minimum - surveys.length)),
    });
    markSurveysRead(page?.surveys, step);
    surveys = surveys.concat(Array.isArray(page?.surveys) ? page.surveys : []);
    cursor = page?.nextCursor || null;
    counts = page?.counts || counts;
  } while (cursor && surveys.length < minimum);
  return { surveys, cursor, counts };
}

// One survey as the staff list shows it, also from beyond the list's first page.
async function readSurveyRow(client, snapshot, id) {
  let rows = snapshot.surveys || [];
  let after = null;
  for (;;) {
    const row = rows.find((survey) => survey.id === id);
    if (row && row.status !== "draft") break;
    if (row) return row;
    const step = nextSurveyStep();
    const page = await engagementApi.loadStaffSurveys(client, { status: "draft", after, limit: 100 });
    markSurveysRead(page?.surveys, step);
    rows = page?.surveys || [];
    after = page?.nextCursor || null;
    if (!after && !rows.some((survey) => survey.id === id)) break;
  }
  throw Object.assign(new Error("survey is no longer a draft"), { notDraft: true });
}

function SurveyList({ snapshot, saved, drafts, onDraft, onStored, client, onUpdated, onNotice, onEdit, attention }) {
  const { t } = useLang();
  const [list, setList] = useState(() => firstSurveyPage(snapshot));
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const listRef = useRef(list);
  const request = useRef(0);
  const focusId = useRef("");
  const appliedSnapshot = useRef(snapshot);
  // Synced during the commit, not after it: Show more is enabled in the same
  // render that adds the rows, and a click before passive effects ran would
  // otherwise read the previous page's cursor and fetch that page again.
  useLayoutEffect(() => { listRef.current = list; }, [list]);
  const show = useCallback(async (filter, minimum, append, focusNew = true) => {
    const ticket = request.current + 1;
    request.current = ticket;
    const current = listRef.current;
    setLoading(true);
    setFailed(false);
    try {
      const all = Array.isArray(snapshot.surveys) ? snapshot.surveys : [];
      const next = snapshot.surveyCounts
        ? await readSurveyPages(client, filter, minimum, append ? current.cursor : null)
        : localSurveyPage(all, filter, append ? current.cursor : 0, Math.max(minimum, SURVEY_PAGE));
      if (ticket !== request.current) return;
      if (append && focusNew && next.surveys[0]) focusId.current = next.surveys[0].id;
      setList({ ...next, filter, counts: next.counts || current.counts, surveys: append ? current.surveys.concat(next.surveys) : next.surveys });
    } catch {
      if (ticket === request.current) setFailed(true);
    } finally {
      if (ticket === request.current) setLoading(false);
    }
  }, [client, snapshot]);
  useEffect(() => {
    if (appliedSnapshot.current === snapshot) return;
    appliedSnapshot.current = snapshot;
    const { filter, surveys } = listRef.current;
    if (snapshot.surveyCounts && filter === "all" && surveys.length <= (snapshot.surveys || []).length) {
      request.current += 1;
      setLoading(false);
      setFailed(false);
      setList(firstSurveyPage(snapshot));
      return;
    }
    show(filter, Math.max(surveys.length, SURVEY_PAGE), false);
  }, [snapshot, show]);
  useEffect(() => {
    if (!focusId.current) return;
    document.getElementById(`eng-survey-${focusId.current}`)?.focus();
    focusId.current = "";
  }, [list]);
  const counts = list.counts || {};
  const total = counts[list.filter] ?? list.surveys.length;
  return <>
    <div className="eng-choice-row" role="group" aria-label={t("engagement.surveyFilter")}>{SURVEY_FILTERS.map((value) => <button type="button" className="eng-chip" key={value} aria-pressed={list.filter === value} onClick={() => { if (list.filter !== value || loading || failed) show(value, SURVEY_PAGE, false); }}>{t(`engagement.surveyFilter.${value}`)} <span className="eng-chip__count">{counts[value] ?? 0}</span></button>)}</div>
    {list.surveys.length === 0 && !loading && <p className="eng-state">{t("engagement.surveysEmptyFilter")}</p>}
    {/* Discard displayed answers and worksite splits when the saved floor changes. */}
    {list.surveys.map((survey) => <SurveyOperations key={`${survey.id}:${survey.floorWaived === true}:${survey.privacyMinResponses}`} survey={survey} saved={saved[survey.id]} onStored={onStored} client={client} members={snapshot.members || []} onUpdated={onUpdated} onNotice={onNotice} onEdit={onEdit} attention={attention?.bySurvey[survey.id] || null} exportsEnabled={attention?.exports !== false} draft={drafts[survey.id]} onDraft={(patch) => onDraft(survey.id, patch)} />)}
    {list.surveys.length > 0 && <SpokenMessage className="eng-survey-total">{t("engagement.surveysShowing", { shown: list.surveys.length, total })}</SpokenMessage>}
    {failed && <p className="eng-notice eng-notice--error" role="alert">{t("engagement.surveysLoadFailed")}</p>}
    {list.cursor != null && <button type="button" className="eng-btn eng-btn--quiet" disabled={loading} aria-busy={loading} onClick={() => show(list.filter, SURVEY_PAGE, true)}>{loading ? t("engagement.surveysLoadingMore") : t("engagement.surveysShowMore")}</button>}
  </>;
}

// The meeting's own zone when the answer names it; it may be another chapter's.
function meetingLabel(meeting, lang, zones) {
  const when = meeting?.startsAt ? new Date(meeting.startsAt) : null;
  return when && !Number.isNaN(when.getTime()) ? `${meeting.title} · ${formatReaderMoment(meeting.startsAt, lang, viewerTimeZone(zones), itemTimeZone(zones, meeting))}` : String(meeting?.title || "");
}

function LivePollEditor({ client, session, members, chapters, chapterOnly = false, meetings = null, onDone, onNotice, autoSchedule = true }) {
  const { t, lang } = useLang();
  const optionHintId = useId();
  // A grievance coordinator's poll is for one chapter.
  const zones = useGroupTimeZones()?.zones;
  const [draft, setDraft] = useState(() => (chapterOnly ? { ...newPollDraft(), eligibility: "chapter" } : newPollDraft()));
  const eligibilityNoteId = useId();
  // The meeting the
  // poll is taken at, chosen from events, not people.
  const [meetingId, setMeetingId] = useState("");
  // Once the poll is created, a retry updates it instead of creating another.
  // The kept words hold this very object, so a poll that was created after
  // the person left is updated, too, when they come back and save again.
  const createdRef = useRef({ id: null });
  const [topic, setTopic] = useState("");
  const [selectedMembers, setSelectedMembers] = useState([]);
  const blank = newPollDraft();
  const written = JSON.stringify({ ...draft, eligibility: blank.eligibility, chapterId: undefined }) !== JSON.stringify(blank)
    || Boolean(topic.trim() || meetingId || selectedMembers.length);
  const chapterLoss = useChoiceLoss();
  const pickedChapter = useRef(undefined);
  const kept = useKeptForm("poll:new", {
    read: () => (written ? { draft, meetingId, topic, selectedMembers, created: createdRef.current, picked: pickedChapter.current, lost: chapterLoss.lost } : null),
    restore: (value) => { setDraft(value.draft); setMeetingId(value.meetingId); setTopic(value.topic); setSelectedMembers(value.selectedMembers); createdRef.current = value.created; pickedChapter.current = value.picked; chapterLoss.restore(value.lost); },
    label: (value) => (value.draft.title.trim() ? t("leave.quoted", { text: value.draft.title.trim() }) : t("leave.poll")),
    reset: onDone,
  });
  useKeptAgain("poll:new", ({ done }) => { if (done) void onDone(); });
  const wordsIn = (/** @type {any} */ value) => JSON.stringify([value.draft, value.meetingId, value.topic, value.selectedMembers]);
  const typed = wordsIn({ draft, meetingId, topic, selectedMembers });
  const typedNow = useRef(typed);
  const left = useLeft();
  useLayoutEffect(() => { typedNow.current = typed; });
  const [running, setBusy] = useState(false);
  const busy = running || kept.saving;
  const [failure, setFailure] = useState(null);
  // Synchronous write lock (record 8435): refuses a second activation before
  // React commits the busy state.
  const busyWriteRef = useRef(new Set());
  const chapterChoices = (chapters || []).filter((chapter) => chapter?.id);
  // An
  // untouched poll takes the first chapter; the first word fixes the one shown.
  // `chapterId: null` waits for the person: the audience it was for is gone.
  const chapterLost = Boolean(draft.chapterId) && !chapterChoices.some((chapter) => chapter.id === draft.chapterId);
  const chapterGone = draft.chapterId === null || chapterLost;
  const chapterGoneId = useId();
  const [asked, setAsked] = useState(0);
  const resolvedChapter = chapterGone ? "" : draft.chapterId || chapterChoices[0]?.id || "";
  // One written while no chapter was listed was for none of them.
  useLayoutEffect(() => {
    const went = chapterLoss.went(draft.chapterId, chapterLost, busy);
    if (went) pickedChapter.current = undefined;
    if (written && draft.eligibility === "chapter" && draft.chapterId === undefined) set("chapterId", resolvedChapter || null);
    else if (went || (!busy && !written && draft.chapterId !== undefined && draft.chapterId !== pickedChapter.current)) {
      set("chapterId", written ? null : undefined);
    }
  });
  const zone = useGroupEntryZone(groupOf(draft.eligibility === "chapter" ? resolvedChapter || undefined : null));
  const clockNoteId = useId();
  const timeProblem = typedTimeProblem(t, lang, zone, [[draft.opensAt], [draft.closesAt]]);
  const resolvedChapterLabel = chapterChoices.find((chapter) => chapter.id === resolvedChapter)?.name || resolvedChapter;
  const set = (key, value) => setDraft((current) => ({ ...current, [key]: value }));
  const atOptionLimit = draft.options.length >= MAX_POLL_OPTIONS;
  const setEligibility = (value, ask = false) => setDraft((current) => ({
    ...current,
    eligibility: value,
    ...(value === "chapter" && current.chapterId === undefined && chapterChoices[0]?.id ? { chapterId: ask ? null : chapterChoices[0].id } : {}),
  }));
  // A coordinator-only poll stays on Chapter, also after a Compass
  // draft (which proposes the organization) or a scope that answered after
  // the editor opened; otherwise the picker would show Chapter over a draft
  // the server refuses. One already written for more people than a chapter
  // waits for the person to choose it.
  useEffect(() => {
    if (chapterOnly && draft.eligibility !== "chapter") setEligibility("chapter", written);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chapterOnly, draft.eligibility]);
  function aiDraft() {
    return runBusyWrite(busyWriteRef, "poll", () => aiDraftNow());
  }

  async function aiDraftNow() {
    setBusy(true);
    try {
      const { draft: suggestion } = await requestPollDraft(session, topic);
      // The sender chooses the audience, even while waiting.
      // The reply's organization default must never widen that choice.
      const { title, description, options, resultsVisibility } = suggestion;
      setDraft((current) => ({ ...current, title, description, options, resultsVisibility }));
      onNotice(t("engagement.compassReady"));
    }
    catch { onNotice(t("engagement.compassFailed"), true); }
    finally { setBusy(false); }
  }
  function save(event) {
    return runBusyWrite(busyWriteRef, "poll", () => saveNow(event), event);
  }

  async function saveNow(event) {
    event.preventDefault();
    if (busy) return;
    // Without a chapter the server would take the sender's own.
    if (draft.eligibility === "chapter" && !resolvedChapter) {
      // The line at the chapter says why; each press says it again.
      if (chapterChoices.length) setAsked((count) => count + 1);
      else setFailure("engagement.pollChapterRequired");
      return;
    }
    if (timeProblem) {
      setFailure("typedTime");
      return;
    }
    setBusy(true);
    setFailure(null);
    const created = createdRef.current;
    try {
      const payload = {
        ...draft,
        scheduledAt: instantOrNull(draft.scheduledAt),
        opensAt: instantOrNull(draft.opensAt),
        closesAt: instantOrNull(draft.closesAt),
        quorumTarget: draft.quorumTarget || null,
        options: draft.options.map((option) => ({ label: option.label.trim() })),
      };
      if (draft.eligibility === "chapter") payload.chapterId = resolvedChapter;
      else delete payload.chapterId;
      if (created.id) payload.id = created.id;
      const meetingTied = await kept.save(async () => {
        const saved = await engagementApi.saveLivePoll(client, payload);
        created.id = saved.id;
        if (draft.eligibility === "roster") await engagementApi.setLivePollRoster(client, saved.id, selectedMembers);
        if (!meetingId) return true;
        return engagementApi.setLivePollMeeting(client, saved.id, meetingId).then(() => true, () => false);
      });
      if (!meetingTied) {
        setFailure("engagement.pollMeetingFailed");
        return;
      }
      kept.forget((value) => wordsIn(value) === typed);
      onNotice(t("engagement.pollSaved"));
      if (typedNow.current === typed) await onDone(left());
    } catch (error) {
      const message = String(error?.message || "");
      const prefix = error?.label ? `${error.label}: ` : "";
      const reply = message.startsWith(prefix) ? message.slice(prefix.length) : message;
      if (isCoordinatorChapterOnlyRefusal(error)) {
        setFailure("engagement.coordinatorChapterOnlyRefused");
      } else if (error?.code === "55000" && reply === "an active or closed poll cannot be edited") {
        setFailure("engagement.pollAlreadyStarted");
      } else if (error?.code === "22023" && reply === "live polls require between 2 and 10 options") {
        setFailure("engagement.pollOptionCount");
      } else {
        setFailure(/chapter scope requires a specific chapter/i.test(message) ? "engagement.pollChapterRequired" : "engagement.pollSaveFailed");
      }
    }
    finally { setBusy(false); }
  }
  return <form className="eng-card eng-editor" onSubmit={save}>
    <div className="eng-card__head"><div><span className="eng-kicker">{t("engagement.meetingPoll")}</span><h3>{t("engagement.authorPoll")}</h3></div><button className="eng-link" type="button" onClick={() => kept.leave(onDone)}>{t("engagement.cancel")}</button></div>
    <div className="eng-ai-draft"><Bot /><label className="eng-field"><span>{t("engagement.draftCompass")}</span><input value={topic} maxLength="500" placeholder={t("engagement.pollTopic")} onChange={(event) => setTopic(event.target.value)} /></label><span className="eng-reasoned"><BusyButton type="button" className="eng-btn eng-btn--quiet" pending={busy} disabled={!topic.trim()} disabledReason={t("engagement.pollTopicFirst")} onClick={aiDraft}>{t("engagement.createDraft")}</BusyButton></span></div>
    <div className="eng-grid"><label className="eng-field"><span>{t("engagement.question")}</span><input required maxLength="240" value={draft.title} onChange={(event) => set("title", event.target.value)} /></label><label className="eng-field"><span>{t("engagement.eligibility")}</span><select value={draft.eligibility} aria-describedby={chapterOnly ? eligibilityNoteId : undefined} onChange={(event) => setEligibility(event.target.value)}>{!chapterOnly && <option value="organization">{t("engagement.organization")}</option>}<option value="chapter">{t("engagement.chapter")}</option>{!chapterOnly && <option value="roster">{t("engagement.meetingRoster")}</option>}</select>{chapterOnly && <small id={eligibilityNoteId}>{t("engagement.audienceChapterOnly")}</small>}</label><label className="eng-field eng-field--wide"><span>{t("engagement.context")}</span><textarea rows="2" value={draft.description} onChange={(event) => set("description", event.target.value)} /></label><label className="eng-field"><span>{t("engagement.results")}</span><select value={draft.resultsVisibility} onChange={(event) => set("resultsVisibility", event.target.value)}><option value="live">{t("engagement.live")}</option><option value="after_close">{t("engagement.afterClose")}</option><option value="staff_only">{t("engagement.staffOnly")}</option></select></label><label className="eng-field"><span>{t("engagement.starts")}</span><GroupInstantInput value={draft.opensAt} onChange={(value) => set("opensAt", value)} zone={zone} noteId={clockNoteId} /></label><label className="eng-field"><span>{t("engagement.closes")}</span><GroupInstantInput value={draft.closesAt} onChange={(value) => set("closesAt", value)} zone={zone} noteId={clockNoteId} /></label></div>
    {draft.eligibility === "chapter" && !resolvedChapter && (draft.opensAt || draft.closesAt) ? <p id={clockNoteId}><small>{t("engagement.timesKept")}</small></p>
      : <GroupClockNote id={clockNoteId} zone={zone} />}
    <p>{t(autoSchedule ? "engagement.pollScheduleHelp" : "engagement.pollScheduleManual")}</p>
    {Array.isArray(meetings?.events) && <label className="eng-field"><span>{t("engagement.pollMeeting")}</span><select value={meetingId} onChange={(event) => setMeetingId(event.target.value)}><option value="">{t("engagement.pollNoMeeting")}</option>{meetings.events.map((meeting) => <option key={meeting.id} value={meeting.id}>{meetingLabel(meeting, lang, zones)}</option>)}</select>{meetings.events.length === 0 && <small className="eng-field__hint">{t("engagement.pollNoMeetings")}</small>}</label>}
    {draft.eligibility === "chapter" && <><label className="eng-field"><span>{t("engagement.chapter")}</span>{chapterChoices.length > 0 ? <select required value={resolvedChapter} aria-invalid={chapterGone || undefined} aria-describedby={chapterGone ? chapterGoneId : undefined} onChange={(event) => { setFailure(null); chapterLoss.restore(null); pickedChapter.current = event.target.value; set("chapterId", event.target.value); }}>{chapterGone && <option value="" disabled>{t("engagement.audienceChooseChapter")}</option>}{chapterChoices.map((chapter) => <option key={chapter.id} value={chapter.id}>{chapter.name || chapter.id}</option>)}</select> : <p role="status">{t("engagement.pollChapterRequired")}</p>}</label>{chapterGone && chapterChoices.length > 0 && <p key={asked} className="eng-notice eng-notice--error" role="alert" id={chapterGoneId}>{t("engagement.pollChapterGone")}</p>}{resolvedChapter && <p>{t("engagement.pollChapterReach", { chapter: resolvedChapterLabel })}</p>}</>}
    <div className="eng-options">
      <small className="eng-field__hint">
        <span id={optionHintId}>{t("engagement.pollOptionCount", { min: MIN_POLL_OPTIONS, max: MAX_POLL_OPTIONS })}</span>
        {" "}<SpokenMessage as="span" id={`${optionHintId}-limit`}>{atOptionLimit ? t("engagement.pollOptionLimitReached") : ""}</SpokenMessage>
      </small>
      {draft.options.map((option, index) => <label key={`poll-option-${index}`}><span>{index + 1}</span><input aria-label={t("engagement.optionNumber", { number: index + 1 })} required value={option.label} onChange={(event) => set("options", draft.options.map((item, at) => at === index ? { label: event.target.value } : item))} /></label>)}
      <button type="button" className="eng-link" aria-describedby={atOptionLimit ? `${optionHintId} ${optionHintId}-limit` : optionHintId} aria-disabled={atOptionLimit || undefined} onClick={() => setDraft((current) => (
        current.options.length < MAX_POLL_OPTIONS ? { ...current, options: [...current.options, { label: "" }] } : current
      ))}>{t("engagement.addOption")}</button>
    </div>
    {draft.eligibility === "roster" && <fieldset className="eng-fieldset"><legend>{t("engagement.eligibleRoster")}</legend><div className="eng-member-grid">{members.map((member) => <label key={member.id}><input type="checkbox" checked={selectedMembers.includes(member.id)} onChange={(event) => setSelectedMembers((current) => event.target.checked ? [...current, member.id] : current.filter((id) => id !== member.id))} /> {member.name}</label>)}</div></fieldset>}
    <DecisionGuideAttach guide={draft.decisionGuide ?? null} disabled={busy} hint="decisionGuide.attachHintEngagement" onChange={(next) => set("decisionGuide", next)} />
    <BusyButton type="submit" className="eng-btn" pending={busy}>{t("engagement.savePoll")}</BusyButton>
    {failure && (failure !== "typedTime" || timeProblem) && !(failure === "engagement.pollChapterRequired" && chapterGone && chapterChoices.length > 0) && <div className="eng-notice eng-notice--error" role="alert">{failure === "typedTime" ? timeProblem : t(failure, { min: MIN_POLL_OPTIONS, max: MAX_POLL_OPTIONS })}</div>}
  </form>;
}

// What the minute scheduler
// will do with this poll, or that it will not, so staff are never surprised.
function livePollScheduleLine(t, lang, poll, autoSchedule, zone) {
  const live = poll.state === "scheduled" || poll.state === "open";
  if (!live || !(poll.opensAt || poll.closesAt)) return "";
  if (!autoSchedule) return t("engagement.pollScheduleManual");
  const when = (value) => formatGroupMoment(value, lang, zone);
  const parts = [];
  if (poll.state === "scheduled" && poll.opensAt) parts.push(t("engagement.pollOpensAutomatically", { date: when(poll.opensAt) }));
  if (poll.closesAt) parts.push(t("engagement.pollClosesAutomatically", { date: when(poll.closesAt) }));
  return parts.join(" ");
}

function livePollTransitionFailureKey(error) {
  const message = String(error?.message ?? "").replace(/^Update live poll: /, "");
  if (error?.code === "55000" && [
    "poll is not a draft", "poll cannot be opened", "poll is not open", "poll cannot be cancelled",
  ].includes(message)) return "engagement.pollActionUnavailable";
  if (error?.code === "P0002" && message === "not found") return "engagement.pollUnavailable";
  if (isCoordinatorChapterOnlyRefusal(error)) return "engagement.coordinatorChapterOnlyActionRefused";
  if (error?.code === "42501") {
    if (message === "mfa required") return "coordination.noticeMfaRequired";
    if (message === "not authorized" || message === "active organization membership required") return "engagement.pollUpdateAccess";
  }
  if (error?.name === "TimeoutError" || (!error?.code && isOfflineError(error, null))) return "engagement.pollUpdateUnconfirmed";
  return "engagement.pollUpdateFailed";
}

function LivePollCard({ poll, client, onUpdated, onNotice, onProject, onMoved, autoSchedule = true, meetings = null }) {
  const { t, lang } = useLang();
  const [meetingResult, setMeetingResult] = useState("");
  const meetingRefused = meetingResult === "engagement.pollUpdateFailed";
  const meetingReceipt = meetingResult && !meetingRefused ? t(meetingResult) : "";
  const [transitionResult, setTransitionResult] = useState("");
  const [transitionFailure, setTransitionFailure] = useState("");
  const transitionReceipt = transitionResult ? t(transitionResult) : "";
  const actions = poll.state === "draft" ? ["schedule", "open"] : poll.state === "scheduled" ? ["open", "cancel"] : poll.state === "open" ? ["close"] : [];
  const zones = useGroupTimeZones()?.zones;
  const zone = useRowZone(poll.eligibility === "organization" || poll.eligibility === "roster" ? null : poll.chapterId || undefined);
  const scheduleLine = livePollScheduleLine(t, lang, poll, autoSchedule, zone);
  // cast_organization_live_poll_vote checks the roster only for
  // a roster poll, and any member's RSVP or check-in is counted whether or not they are
  // on it, so "46 votes, roster 0" and "RSVP yes 36, roster 35" each need a sentence.
  const pollOpenToAll = poll.eligibility === "organization" || poll.eligibility === "chapter";
  const attendanceBeyondRoster = (poll.attendance?.rsvpYes || 0) > (poll.attendance?.roster || 0)
    || (poll.attendance?.checkedIn || 0) > (poll.attendance?.roster || 0);
  const link = (meetings?.links || []).find((item) => item.pollId === poll.id) || null;
  const linkable = Array.isArray(meetings?.events) && ["draft", "scheduled", "open"].includes(poll.state);
  // The saved link is always an option, so it shows as selected and can be
  // cleared; one outside the caller's chapter is named without its title.
  const choices = linkable ? [...meetings.events, ...(link && !meetings.events.some((meeting) => meeting.id === link.eventId) ? [{ id: link.eventId, title: link.title || t("engagement.pollMeetingHiddenOption"), startsAt: link.title ? link.startsAt : null }] : [])] : [];
  async function tieMeeting(eventId) {
    setMeetingResult("");
    try {
      await engagementApi.setLivePollMeeting(client, poll.id, eventId);
      setMeetingResult(eventId ? "engagement.pollMeetingSaved" : "engagement.pollMeetingCleared");
      await onUpdated();
    } catch { setMeetingResult("engagement.pollUpdateFailed"); }
  }
  async function movePoll(action) {
    setTransitionResult("");
    setTransitionFailure("");
    try {
      await engagementApi.transitionLivePoll(client, poll.id, action);
      onNotice("");
      setTransitionResult(`engagement.notice.${action}`);
      await onUpdated();
      onMoved?.(poll.id, action);
    } catch (error) {
      onNotice("");
      setTransitionResult("");
      setTransitionFailure(livePollTransitionFailureKey(error));
    }
  }
  const meetingLine = link ? <p className="eng-row">{link.title ? t("engagement.pollMeetingLine", { meeting: meetingLabel(link, lang, zones) }) : t("engagement.pollMeetingHidden")}</p> : null;
  const meetingPicker = linkable ? <label className="eng-field"><span>{t("engagement.pollMeeting")}</span><select value={link?.eventId || ""} aria-label={t("engagement.pollMeetingNamed", { title: poll.title })} onChange={(event) => tieMeeting(event.target.value)}><option value="">{t("engagement.pollNoMeeting")}</option>{choices.map((meeting) => <option key={meeting.id} value={meeting.id}>{meetingLabel(meeting, lang, zones)}</option>)}</select></label> : null;
  return <article className="eng-card" data-poll-id={poll.id}><div className="eng-card__head"><div><span className="eng-kicker">{LIVE_POLL_STATES.has(poll.state) && <><Radio size={14} />{" "}</>}<Chip tone={POLL_TONES.get(poll.state) ?? "neutral"} size="compact" data-status={poll.state}>{statusLabel(t, poll.state)}</Chip></span><h3 tabIndex={-1} data-poll-focus="">{poll.title}</h3></div><span className="eng-count">{t("engagement.voteCount", { count: poll.voteCount })}</span></div>{scheduleLine && <p className="eng-poll-schedule">{scheduleLine}</p>}{meetingLine}{meetingPicker}
    <div className={meetingReceipt ? "eng-notice" : "sr-only"} aria-live="polite" aria-atomic="true">{meetingReceipt}</div>
    {meetingRefused && <div className="eng-notice eng-notice--error" role="alert">{t(meetingResult)}</div>}
    {poll.attendance === null ? <p className="eng-row">{t("engagement.attendanceWithheld")}</p> : <><div className="eng-metrics">{!pollOpenToAll && <div><span>{t("engagement.roster")}</span><strong>{formatCount(poll.attendance?.roster || 0, lang)}</strong></div>}<div><span>{t("engagement.rsvpYes")}</span><strong>{formatCount(poll.attendance?.rsvpYes || 0, lang)}</strong></div><div><span>{t("engagement.checkedIn")}</span><strong>{formatCount(poll.attendance?.checkedIn || 0, lang)}</strong></div></div>{pollOpenToAll ? <p className="eng-row">{t("engagement.pollOpenToAll")}</p> : attendanceBeyondRoster && <p className="eng-row">{t("engagement.attendanceBeyondRoster")}</p>}</>}<div className="eng-actions">{actions.map((action) => <button type="button" className={action === "open" ? "eng-btn" : "eng-btn eng-btn--quiet"} key={action} onClick={() => movePoll(action)}>{t(`engagement.action.${action}`)}</button>)}<button type="button" className="eng-btn eng-btn--quiet" onClick={(event) => onProject(poll, event.currentTarget)}>{t("engagement.projector")}</button></div>
    <div className={transitionReceipt ? "eng-notice" : "sr-only"} aria-live="polite" aria-atomic="true">{transitionReceipt}</div>
    {transitionFailure && <div className="eng-notice eng-notice--error" role="alert">{t(transitionFailure)}</div>}
  </article>;
}

// Live polls
// drew about 100 full cards in one column (about 31,000 px) with no filter and
// no end. The list now has the Surveys tab's status chips with counts, puts
// open, scheduled and draft polls first, shows a closed or cancelled poll as
// one row whose card opens on demand, and pages twenty polls at a time.
const LIVE_POLL_PAGE = 20;
const LIVE_POLL_RANK = { open: 0, scheduled: 1, draft: 2 };
const LIVE_POLL_FILTERS = ["all", "open", "draft", "closed"];

function livePollBucket(state) {
  if (state === "open" || state === "scheduled") return "open";
  if (state === "draft") return "draft";
  return "closed";
}

function ClosedLivePollRow(props) {
  const { poll } = props;
  const { t } = useLang();
  const [open, setOpen] = useState(false);
  const detailsId = useId();
  return <article className="eng-poll-closed" data-poll-id={poll.id}>
    <div className="eng-poll-closed__row">
      <span className="eng-kicker"><Chip tone={POLL_TONES.get(poll.state) ?? "neutral"} size="compact" data-status={poll.state}>{statusLabel(t, poll.state)}</Chip></span>
      <h3>{poll.title}</h3>
      <span className="eng-count">{t("engagement.voteCount", { count: poll.voteCount })}</span>
      <button type="button" className="eng-btn eng-btn--quiet" data-poll-focus="" aria-expanded={open} aria-controls={detailsId} aria-label={t(open ? "engagement.pollHideDetailsNamed" : "engagement.pollShowDetailsNamed", { title: poll.title })} onClick={() => setOpen((value) => !value)}>
        {t(open ? "engagement.pollHideDetails" : "engagement.pollShowDetails")}
      </button>
    </div>
    <div id={detailsId} hidden={!open}>{open && <LivePollCard {...props} />}</div>
  </article>;
}

function LivePollList({ polls, ...cardProps }) {
  const { t } = useLang();
  const [filter, setFilter] = useState("all");
  const counts = { all: polls.length, open: 0, draft: 0, closed: 0 };
  for (const poll of polls) counts[livePollBucket(poll.state)] += 1;
  const ordered = polls
    .map((poll, index) => ({ poll, index }))
    .filter(({ poll }) => filter === "all" || livePollBucket(poll.state) === filter)
    .sort((a, b) => ((LIVE_POLL_RANK[a.poll.state] ?? 3) - (LIVE_POLL_RANK[b.poll.state] ?? 3)) || (a.index - b.index))
    .map(({ poll }) => poll);
  const paged = usePagedList(ordered, LIVE_POLL_PAGE);
  // A poll that is closed, cancelled, opened or
  // scheduled moves in the order, often to another page, and its card is
  // replaced, so focus fell to the page. The list turns to the poll's page,
  // focuses its row, and says where it went (or which filter now holds it).
  const [moved, setMoved] = useState(null);
  const [movedNote, setMovedNote] = useState("");
  const pendingFocus = useRef(null);
  const latest = useRef({ polls, ordered, paged });
  latest.current = { polls, ordered, paged };
  useEffect(() => {
    if (!moved) return;
    setMoved(null);
    const { polls: now, ordered: shown, paged: pages } = latest.current;
    const poll = now.find((item) => item.id === moved.id);
    if (!poll) return;
    const done = t(`engagement.notice.${moved.action}`);
    const index = shown.findIndex((item) => item.id === moved.id);
    if (index < 0) {
      const bucket = livePollBucket(poll.state);
      setMovedNote(`${done} ${t("engagement.pollMovedFilter", { filter: t(`engagement.surveyFilter.${bucket}`) })}`);
      pendingFocus.current = { filter: bucket };
      return;
    }
    const page = Math.floor(index / LIVE_POLL_PAGE) + 1;
    // A live card stays mounted with its own receipt ("Poll opened."); only a
    // card replaced by a closed row needs the receipt said here.
    const replaced = livePollBucket(poll.state) === "closed";
    setMovedNote([replaced ? done : "", shown.length > LIVE_POLL_PAGE ? t("engagement.pollMovedPage", { page }) : ""].filter(Boolean).join(" "));
    pages.setPage(page);
    pendingFocus.current = { id: poll.id };
  }, [moved, t]);
  useEffect(() => {
    const target = pendingFocus.current;
    if (!target || typeof document === "undefined") return;
    const node = target.filter
      ? document.querySelector(`[data-poll-filter="${target.filter}"]`)
      : [...document.querySelectorAll("[data-poll-id]")].find((item) => item.getAttribute("data-poll-id") === target.id)?.querySelector("[data-poll-focus]");
    if (!node) return;
    pendingFocus.current = null;
    node.focus();
  });
  if (polls.length === 0) return null;
  const listProps = { ...cardProps, onMoved: (id, action) => setMoved({ id, action }) };
  return <>
    <div className="eng-choice-row" role="group" aria-label={t("engagement.pollFilter")}>{LIVE_POLL_FILTERS.map((value) => <button type="button" className="eng-chip" key={value} data-poll-filter={value} aria-pressed={filter === value} onClick={() => { setFilter(value); paged.setPage(1); setMovedNote(""); }}>{t(`engagement.surveyFilter.${value}`)} <span className="eng-chip__count">{counts[value]}</span></button>)}</div>
    <SpokenMessage className="eng-poll-moved">{movedNote}</SpokenMessage>
    {ordered.length === 0 && <p className="eng-state">{t("engagement.pollsEmptyFilter")}</p>}
    {paged.rows.map((poll) => livePollBucket(poll.state) === "closed"
      ? <ClosedLivePollRow key={poll.id} poll={poll} {...listProps} />
      : <LivePollCard key={poll.id} poll={poll} {...listProps} />)}
    {ordered.length > 0 && <Pager total={paged.total} page={paged.page} pageSize={paged.pageSize} onPageChange={paged.setPage}
      labels={{ navigation: t("engagement.pollPages"), showing: ({ first, last, total }) => t("engagement.pollsShowing", { first, last, total }) }} />}
  </>;
}

function ProjectorDialog({ projector, onClose, returnFocusRef: explicitReturnFocusRef, restoreTimerRef }) {
  const { t } = useLang();
  const layerRef = useRef(null);
  const closeRef = useRef(null);
  const returnFocusRef = useRef(typeof document === "undefined" ? null : document.activeElement);
  useModalIsolation(layerRef);

  useEffect(() => {
    const opener = explicitReturnFocusRef?.current || returnFocusRef.current;
    closeRef.current?.focus();
    const onKeyDown = (event) => {
      // A command palette opened above the projector claims its Escape first.
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.clearTimeout(restoreTimerRef?.current);
      const timer = window.setTimeout(() => {
        if (restoreTimerRef && restoreTimerRef.current === timer) restoreTimerRef.current = 0;
        if (typeof document === "undefined") return;
        if (opener?.isConnected && opener !== document.body && opener !== document.documentElement) opener.focus();
        else document.getElementById("main-content")?.focus();
      }, 0);
      if (restoreTimerRef) restoreTimerRef.current = timer;
    };
  }, [explicitReturnFocusRef, onClose, restoreTimerRef]);

  const trapFocus = (event) => {
    if (event.key !== "Tab") return;
    const focusables = [...event.currentTarget.querySelectorAll("button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex='-1'])")];
    const index = focusables.indexOf(document.activeElement);
    if (event.shiftKey ? index <= 0 : index === focusables.length - 1) {
      event.preventDefault();
      focusables[event.shiftKey ? focusables.length - 1 : 0]?.focus();
    }
  };

  return <div ref={layerRef} className="eng-projector-layer" role="dialog" aria-modal="true" aria-labelledby="eng-projector-title" onKeyDown={trapFocus}><section className="eng-projector"><button ref={closeRef} type="button" className="eng-projector__close" onClick={onClose}>{t("engagement.close")}</button><span className="eng-kicker">{t("engagement.livePoll")}</span><h2 id="eng-projector-title">{projector.title}</h2><div className="eng-projector__results">{projector.results.map((result) => <div key={result.optionId || result.id}><span>{result.label}</span><strong>{result.votes}</strong></div>)}</div><p>{t("engagement.projectorStatus", { count: projector.voteCount, state: statusLabel(t, projector.state) })}</p></section></div>;
}

// The prompt's own payload for save_organization_pulse_prompt. The update
// branch rewrites event, question and options, so a pause/resume resends them.
export function pulsePromptPayload(prompt, changes = {}) {
  return {
    ...(prompt?.id ? { id: prompt.id } : {}),
    ...(prompt?.chapterId ? { chapterId: prompt.chapterId } : {}),
    eventKey: prompt?.eventKey,
    question: prompt?.question,
    options: Array.isArray(prompt?.options) ? prompt.options.map((value) => (typeof value === "string" ? value : String(value?.label ?? value?.value ?? ""))).filter(Boolean) : [],
    active: prompt?.active !== false,
    cooldownHours: Number(prompt?.cooldownHours) || 168,
    ...changes,
  };
}

// A prompt targets one
// of the screens that really ask (the server refuses any other key), named in
// words. A legacy prompt keeps its old key until staff pick a real screen.
function pulseContextName(t, key) {
  const labelKey = pulseContextLabelKey(key);
  return labelKey ? t(labelKey) : t("engagement.pulseContextUnknown", { key: String(key || "") });
}

function PulseContextField({ value, onChange }) {
  const { t } = useLang();
  const selectId = useId();
  const hintId = useId();
  const known = PULSE_CONTEXTS.some((context) => context.key === value);
  return <div className="eng-field">
    <label htmlFor={selectId}>{t("engagement.eventKey")}</label>
    <select id={selectId} required value={value} aria-describedby={hintId} onChange={(event) => onChange(event.target.value)}>
      {!known && <option value={value}>{pulseContextName(t, value)}</option>}
      {PULSE_CONTEXTS.map((context) => <option key={context.key} value={context.key}>{t(pulseContextLabelKey(context.key))}</option>)}
    </select>
    <small id={hintId} className="eng-field__hint">{t(!known ? "engagement.pulseContextHintUnknown" : isProductPulseContext(value) ? "engagement.pulseContextHintProduct" : "engagement.pulseContextHintVoice")}</small>
  </div>;
}

function staffWriteReason(error) {
  return String(error?.message ?? "").replace(/^[^:\r\n]+: /, "");
}

function staffWriteRefusalKey(error, fallback) {
  if (error?.code === "42501" && staffWriteReason(error) === "mfa required") return "coordination.noticeMfaRequired";
  return rpcRefusalKey(error, isUnconfirmedWrite(error) ? "offline.unconfirmed" : fallback);
}

function pulsePromptRefusalKey(error) {
  const reason = staffWriteReason(error);
  if (error?.code === "P0002" && reason === "not found") return "engagement.promptUnavailable";
  if (error?.code === "42501" && reason === "chapter is not in the selected organization") return "engagement.promptChapterUnavailable";
  return staffWriteRefusalKey(error, "engagement.promptSaveFailed");
}

// The
// cooldown (organization_pulse_prompts.cooldown_hours, 1..8760, default 168)
// and the active flag were written as constants; both are now editable, and an
// existing prompt can be edited, paused and resumed.
const PULSE_LABELS = { eventKey: "engagement.eventKey", question: "engagement.question", options: "engagement.optionsLines", cooldownHours: "engagement.cooldownHours", active: "engagement.promptActive" };

function PulseEditor({ client, prompt = null, onDone, onNotice }) {
  const { t } = useLang();
  const optionHintId = useId();
  const [eventKey, setEventKey] = useState(prompt?.eventKey || DEFAULT_PULSE_CONTEXT);
  const [question, setQuestion] = useState(prompt?.question || "");
  const [options, setOptions] = useState(() => (prompt ? pulsePromptPayload(prompt).options.join("\n") : `${t("engagement.yes")}\n${t("engagement.no")}`));
  const [cooldownHours, setCooldownHours] = useState(() => String(prompt?.cooldownHours ?? 168));
  const [active, setActive] = useState(prompt ? prompt.active !== false : true);
  const written = { eventKey, question, options, cooldownHours, active };
  const left = useLeft();
  // As in the survey: a new question that was stored is updated from then on.
  const created = useRef(/** @type {{id:string|null}} */ ({ id: null }));
  const kept = useKeptEdit(`pulse:${prompt?.id || "new"}`, written, (value) => { setEventKey(value.eventKey); setQuestion(value.question); setOptions(value.options); setCooldownHours(value.cooldownHours); setActive(value.active); },
    (value) => (value.question.trim() ? t("leave.quoted", { text: value.question.trim() }) : t("leave.pulse")), {
      groups: [["question", "options"]],
      carry: { read: () => created.current, restore: (value) => { created.current = value; } },
    });
  useKeptAgain(`pulse:${prompt?.id || "new"}`, ({ done }) => { if (done) void onDone(); });
  const [running, setBusy] = useState(false);
  const busy = running || kept.saving;
  const [optionError, setOptionError] = useState(false);
  const [duplicateContext, setDuplicateContext] = useState(false);
  const [saveFailure, setSaveFailure] = useState("");
  const optionHelp = t("engagement.promptOptionCount", { min: MIN_POLL_OPTIONS, max: MAX_POLL_OPTIONS });
  const saving = useRef(false);
  async function save(event) {
    event.preventDefault();
    if (saving.current || busy) return;
    setDuplicateContext(false);
    setSaveFailure("");
    const choices = options.split("\n").map((value) => value.trim()).filter(Boolean);
    if (choices.length < MIN_POLL_OPTIONS || choices.length > MAX_POLL_OPTIONS) {
      setOptionError(true);
      return;
    }
    setOptionError(false);
    saving.current = true;
    setBusy(true);
    try {
      const stored = created.current;
      const saved = await kept.save(() => engagementApi.savePulsePrompt(client, pulsePromptPayload(prompt, {
        ...(stored.id ? { id: stored.id } : {}),
        eventKey,
        question,
        options: choices,
        active,
        cooldownHours: Number(cooldownHours),
      })));
      if (saved?.id) stored.id = saved.id;
      kept.forget();
      onNotice(t("engagement.promptSaved"));
      if (kept.done()) await onDone(left());
    } catch (error) {
      if (error?.code === "23505") setDuplicateContext(true);
      else setSaveFailure(pulsePromptRefusalKey(error));
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }
  return <form className="eng-card eng-editor" onSubmit={save}>
    <div className="eng-card__head"><h3>{t("engagement.microPoll")}</h3><button type="button" className="eng-link" onClick={() => kept.leave(onDone)}>{t("engagement.cancel")}</button></div>
    <div className="eng-grid">
      <PulseContextField value={eventKey} onChange={(value) => { setEventKey(value); setDuplicateContext(false); }} />
      <label className="eng-field"><span>{t("engagement.question")}</span><input required maxLength="400" value={question} onChange={(event) => setQuestion(event.target.value)} /></label>
      <div className="eng-field eng-field--wide">
        <label htmlFor={`${optionHintId}-input`}>{t("engagement.optionsLines")}</label>
        <textarea id={`${optionHintId}-input`} rows="3" value={options} aria-describedby={optionHintId} aria-invalid={optionError || undefined} onChange={(event) => { setOptions(event.target.value); setOptionError(false); }} />
        {optionError
          ? <p className="eng-notice eng-notice--error" id={optionHintId} role="alert">{optionHelp}</p>
          : <small className="eng-field__hint" id={optionHintId}>{optionHelp}</small>}
      </div>
      <label className="eng-field"><span>{t("engagement.cooldownHours")}</span><input required type="number" inputMode="numeric" min="1" max="8760" step="1" value={cooldownHours} onChange={(event) => setCooldownHours(event.target.value)} /></label><label className="eng-check"><input type="checkbox" checked={active} onChange={(event) => setActive(event.target.checked)} /> {t("engagement.promptActive")}</label></div>
    {duplicateContext && <p className="eng-notice eng-notice--error" role="alert">{t("engagement.promptAlreadyExists")}</p>}
    {saveFailure && <p className="eng-notice eng-notice--error" role="alert">{t(saveFailure)}</p>}
    <KeptClashes className="eng-notice eng-notice--error" kept={kept} label={(name) => t(PULSE_LABELS[name])} show={(name, value) => (name === "eventKey" ? pulseContextName(t, value) : value)} />
    <BusyButton type="submit" className="eng-btn" pending={busy} aria-busy={busy || undefined}>{t("engagement.savePrompt")}</BusyButton>
  </form>;
}

function PulsePromptCard({ prompt, client, onEdit, onUpdated }) {
  const { t } = useLang();
  const [busy, setBusy] = useState(false);
  const [toggleResult, setToggleResult] = useState(null);
  const toggleReceipt = toggleResult && !toggleResult.error ? t(toggleResult.key) : "";
  const busyRef = useRef(false);
  async function toggle() {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setToggleResult(null);
    try {
      await engagementApi.savePulsePrompt(client, pulsePromptPayload(prompt, { active: !prompt.active }));
      setToggleResult({ key: prompt.active ? "engagement.promptPaused" : "engagement.promptResumed" });
      await onUpdated();
    } catch (error) {
      setToggleResult({ key: pulsePromptRefusalKey(error), error: true });
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }
  return <article className="eng-card" data-pulse-prompt-id={prompt.id}>
    <div className="eng-card__head"><div><span className="eng-kicker">{pulseContextName(t, prompt.eventKey)}</span><h3>{prompt.question}</h3></div><Chip tone={prompt.active ? "ok" : "due"} className="eng-status" data-status={prompt.active ? "active" : "paused"}>{statusLabel(t, prompt.active ? "active" : "paused")}</Chip></div>
    <p>{t("engagement.pulseCount", { responded: prompt.responded, shown: prompt.shown, hours: prompt.cooldownHours })}</p>
    <div className="eng-actions">
      <BusyButton type="button" className="eng-link" pending={busy} aria-label={t("engagement.editPromptName", { question: prompt.question })} onClick={onEdit}>{t("engagement.editPrompt")}</BusyButton>
      <BusyButton type="button" className="eng-link" pending={busy} aria-busy={busy || undefined} aria-label={t(prompt.active ? "engagement.pausePromptName" : "engagement.resumePromptName", { question: prompt.question })} onClick={toggle}>{t(prompt.active ? "engagement.pausePrompt" : "engagement.resumePrompt")}</BusyButton>
    </div>
    <div className={toggleReceipt ? "eng-notice" : "sr-only"} aria-live="polite" aria-atomic="true">{toggleReceipt}</div>
    {toggleResult?.error && <div className="eng-notice eng-notice--error" role="alert">{t(toggleResult.key)}</div>}
  </article>;
}

// A choice stands on this card only with the rule that enforces it
// (tests/engagement-channel-choices-have-a-rule.test.jsx). Who may post is
// enforced; a pause between posts and approval are not, so they are not here.
function ChannelCard({ channel, client, maySet, onUpdated }) {
  const { t } = useLang();
  const chapter = channel.chapterName || "";
  return <article className="eng-card" aria-label={chapter ? t("engagement.channelCardNamed", { name: channel.name, chapter }) : undefined}>
    <div className="eng-card__head"><div>{chapter && <span className="eng-kicker">{t("engagement.channelChapter", { chapter })}</span>}<h3>{channel.name}</h3></div></div>
    <ChannelPostingRule channel={channel} client={client} maySet={maySet} onUpdated={onUpdated} />
  </article>;
}

// Every
// chapter has the same four spaces, so 20 chapters drew 80 cards nobody could
// tell apart. The snapshot now names each space's chapter: the cards sit in one
// collapsible group per chapter (the first open) and each card names its
// chapter. A snapshot without chapters keeps the flat list.
export function ChannelOperations({ channels, client, onUpdated }) {
  const { t, lang } = useLang();
  const api = useMemo(() => (client ? channelModerationApi(client) : null), [client]);
  // The server says which channels this person may set, in every chapter of the union.
  const rules = useChannelPostingRules(api, useMemo(() => channels.map((channel) => ({ id: channel.spaceId })), [channels]), "engagement");
  const card = (channel) => <ChannelCard key={channel.spaceId} channel={channel} client={client} maySet={rules[channel.spaceId]?.maySet === true} onUpdated={onUpdated} />;
  const today = <p className="eng-notice">{t("engagement.channelsToday")}</p>;
  // An organization with no discussion spaces used to get a blank tab.
  if (!channels.length) return <p className="eng-state">{t("engagement.channelsEmpty")}</p>;
  if (!channels.some((channel) => channel.chapterId)) return <div className="eng-stack">{today}{channels.map(card)}</div>;
  const groups = new Map();
  for (const channel of channels) {
    const key = channel.chapterId || "";
    if (!groups.has(key)) groups.set(key, { key, name: channel.chapterName || t("engagement.channelNoChapter"), channels: [] });
    groups.get(key).channels.push(channel);
  }
  return <div className="eng-stack">{today}{[...groups.values()].map((group, index) => <details className="eng-details eng-channel-group" key={group.key} open={index === 0 || undefined}>
    <summary aria-label={t("engagement.channelChapterGroup", { chapter: group.name, count: group.channels.length })}>
      <span className="eng-channel-group__name">{group.name}</span>
      <Chip tone="neutral" size="compact" aria-hidden="true">{formatCount(group.channels.length, lang)}</Chip>
      <RailIcon name="chev-right" size={16} />
    </summary>
    <div className="eng-stack">{group.channels.map(card)}</div>
  </details>)}</div>;
}

function weeklyPolicyRefusalKey(error, policy) {
  const reason = staffWriteReason(error);
  if (error?.code === "42501" && reason === "chapter context required") return "engagement.policyNeedsChapter";
  if (error?.code === "22023" && reason === "invalid weekly selection policy"
    && Number(policy.selectionCount) > Number(policy.minimumPoolSize)) return "engagement.policyReserveExceedsPool";
  return staffWriteRefusalKey(error, "engagement.policySaveFailed");
}

function weeklyOwner(client, owner = "", begun = 0) {
  return { client, owner, begun, ended: 0, saving: false, submittingEdits: false, refreshingRetry: false };
}

// Switching tabs unmounts the weekly list. Keep its policy,
// edits and pending write together until the studio's scope changes.
function useWeeklyPolicy(client) {
  // The policy as it is stored, and only the fields changed here over it: a
  // read brings the others up to date and leaves the changed ones alone.
  const [storedPolicy, setStoredPolicy] = useState({ enabled: false, cadenceDays: 7, minimumPoolSize: 3, selectionCount: 1, priorityRule: "weighted_random", nextRunAt: "" });
  const [policyEdits, setPolicyEdits] = useState(/** @type {Record<string,any>} */ ({}));
  // The weekly questions are one chapter's: the workspace names it.
  const [chapterId, setChapterId] = useState(/** @type {string|undefined} */ (undefined));
  // A read sets the policy only when it began after the last write here ended,
  // and after the read that is shown: an older one would put the old policy
  // back, and the next save would store it. Run now writes it, too.
  const policySave = useRef(weeklyOwner(client));
  const [policyFailure, setPolicyFailure] = useState("");
  const [policyBusy, setPolicyBusy] = useState(false);
  // The keyed WeeklyWorkspace awaits this client's read. Retire the
  // previous client's lock and edits even if the tab was away.
  if (policySave.current.client !== client) {
    policySave.current = weeklyOwner(client);
    setChapterId(undefined);
    setPolicyEdits({});
    setPolicyFailure("");
    setPolicyBusy(false);
  }
  const policyLock = useRef(new Set());
  const reloadWeekly = useRef(null);
  // Policy replies can outlive a tab, never its keeper or client.
  const policyActive = useRef(false);
  useLayoutEffect(() => {
    policyActive.current = true;
    return () => { policyActive.current = false; };
  }, []);
  return {
    storedPolicy, setStoredPolicy, policyEdits, setPolicyEdits, chapterId, setChapterId,
    policySave, policyFailure, setPolicyFailure, policyBusy, setPolicyBusy, policyLock, reloadWeekly, policyActive,
  };
}

// onSnapshotChanged: every accepted weekly write here can publish, reserve or
// change a survey members answer, so it drops the shell's cached member
// engagement snapshot as the other staff writes do (#8260).
function WeeklyEditorial(props) {
  // The signed-in client can survive a chapter change. A new keeper or
  // client must start without any usable form until its own workspace loads.
  const scope = useKeptScope();
  const { generation } = useBusyScope(props.client);
  return <WeeklyWorkspace key={`${scope}:${generation}`} {...props} />;
}

function WeeklyWorkspace({ weekly, client, onNotice, onSnapshotChanged = null }) {
  const active = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const { t, lang } = useLang();
  const [items, setItems] = useState(null);
  const [loadFailure, setLoadFailure] = useState(null);
  const {
    storedPolicy, setStoredPolicy, policyEdits, setPolicyEdits, chapterId, setChapterId,
    policySave, policyFailure, setPolicyFailure, policyBusy, setPolicyBusy, policyLock, reloadWeekly, policyActive,
  } = weekly;
  const policy = { ...storedPolicy, ...policyEdits };
  // Typed back to the stored value is no edit, unless a save of another value is on its way.
  const editPolicy = (/** @type {string} */ key, /** @type {any} */ value) => setPolicyEdits(({ [key]: _before, ...others }) => (
    !policySave.current.submittingEdits && String(value) === String(storedPolicy[key]) ? others : { ...others, [key]: value }));
  const zone = useGroupEntryZone({ chapterId });
  const clockNoteId = useId();
  const timeProblem = typedTimeProblem(t, lang, zone, [[policy.nextRunAt, storedPolicy.nextRunAt]]);
  const writePolicy = async (/** @type {()=>Promise<any>} */ write, submittingEdits = false) => {
    const saves = policySave.current;
    // Run now invalidates old reads but does not submit the typed fields.
    saves.submittingEdits = submittingEdits;
    saves.saving = true;
    try { return await write(); }
    finally { saves.submittingEdits = false; saves.saving = false; saves.ended += 1; }
  };
  const [prioritySlot, setPrioritySlot] = useState(true);
  const [archive, setArchive] = useState(false);
  const [pagination, setPagination] = useState(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [runResult, setRunResult] = useState(null);
  const [floors, setFloors] = useState({});
  const [publishFailures, setPublishFailures] = useState({});
  const [busyId, setBusyId] = useState("");
  const floorId = useId();
  const { privacyMin: minFloor, privacyMax: maxFloor } = SURVEY_AUTHORING_LIMITS;
  const floorRangeKey = "engagement.privacyFloorRange";
  const floorRange = t(floorRangeKey, { min: minFloor, max: maxFloor });
  // Synchronous write lock (record 8435): refuses a second activation before
  // React commits the busy state.
  const busyWriteRef = useRef(new Set());
  const toggleArchive = () => {
    policySave.current.begun += 1;
    setItems(null);
    setPagination(null);
    setArchive((current) => !current);
  };
  const load = useCallback(async () => {
    if (!active.current) return;
    setLoadFailure(null);
    let saves = policySave.current;
    const { saving, ended } = saves;
    saves.begun += 1;
    const began = saves.begun;
    const latest = () => active.current && saves === policySave.current && began === saves.begun;
    // Older pages belong to this read, even if the next read names the same
    // chapter. Retire the prior cursor and pending button before awaiting it.
    setPagination(null);
    setLoadingOlder(false);
    try {
      const workspace = await engagementApi.loadWeeklySelection(client);
      if (!latest()) return;
      // The server may report a new selection even before the shell does.
      // Retire the old writes as well as the edited fields on that boundary.
      const owner = JSON.stringify([workspace?.organizationId, workspace?.chapterId]);
      const changed = saves.owner && saves.owner !== owner;
      if (changed) {
        saves = policySave.current = weeklyOwner(client, owner, began);
        setPolicyBusy(false);
        setPolicyEdits({});
        setPolicyFailure("");
        setBusyId("");
      } else saves.owner = owner;
      const current = workspace?.policy || {};
      const nextRunAt = current.next_run_at || current.nextRunAt || "";
      const fresh = changed || (!saving && !saves.saving && saves.ended === ended);
      if (fresh) setChapterId(workspace?.chapterId);
      if (fresh) setStoredPolicy({
        enabled: Boolean(current.enabled),
        cadenceDays: Number(current.cadence_days ?? current.cadenceDays ?? 7),
        minimumPoolSize: Number(current.minimum_pool_size ?? current.minimumPoolSize ?? 3),
        selectionCount: Number(current.selection_count ?? current.selectionCount ?? 1),
        priorityRule: WEEKLY_PRIORITY_RULES.includes(current.priority_rule) ? current.priority_rule : "weighted_random",
        nextRunAt,
      });
      setPrioritySlot(workspace?.prioritySlot !== false);
      setRunResult(current.last_result || current.lastResult || null);
      if (archive && changed) setItems(null);
      const page = archive ? await engagementApi.loadWeeklySelectionPage(client, "archive") : workspace;
      if (!latest()) return;
      if (fresh && saves.refreshingRetry) {
        saves.refreshingRetry = false;
        setPolicyBusy(false);
      }
      setItems(page?.items || []);
      if (page?.nextCursor) setPagination({ cursor: page.nextCursor, latest });
    }
    catch (error) {
      if (!latest()) return;
      // Retry clears the error immediately. Keep the old policy off screen
      // until a successful read confirms which workspace is current.
      setItems(null);
      const key = rpcRefusalKey(error, isOfflineError(error, null) ? "error.readConnectionLost" : "engagement.weeklyLoadFailed");
      if (key === "rpcError.notPermitted") {
        const reason = String(error.message ?? "").replace(/^[^:\r\n]+: /, "");
        if (reason === "mfa required") setLoadFailure("coordination.noticeMfaRequired");
        else setLoadFailure(reason === "chapter context required" ? "error.readNeedsChapter" : "error.readDenied");
      } else setLoadFailure(key);
    }
  }, [archive, client, policySave, setChapterId, setStoredPolicy, setPolicyBusy, setPolicyEdits, setPolicyFailure]);
  // A write can finish after a switch between Active and Archive.
  // Refresh the selected view so its rows and cursor stay together. If the
  // tab is gone it will read the workspace when it opens again.
  useLayoutEffect(() => {
    reloadWeekly.current = load;
    return () => { reloadWeekly.current = null; };
  }, [load, reloadWeekly]);
  useEffect(() => { load(); }, [load]);
  const { notes, write: writeNote, send: sendNote, saving: deciding } = useKeptNotes("weekly:notes", { label: () => t("leave.weeklyNote"), again: load });
  const decide = (item, state, message) => act(item, () => sendNote(item.id, (note) => engagementApi.reviewWeeklyQuestion(client, item.id, state, note || null)), message);
  function act(item, operation, message, onFailure) {
    return runBusyWrite(busyWriteRef, `item:${item.id}`, () => actNow(item, operation, message, onFailure));
  }

  async function actNow(item, operation, message, onFailure) {
    const saves = policySave.current;
    setBusyId(item.id);
    try {
      await operation();
      if (!active.current || saves !== policySave.current) return;
      onNotice(message); onSnapshotChanged?.(); await reloadWeekly.current?.();
    }
    catch (error) {
      if (!active.current || saves !== policySave.current) return;
      if (onFailure) onFailure(error);
      else onNotice(t(sharedDemoPracticeRefusalKey(error) ?? "engagement.weeklyUpdateFailed"), true);
    }
    finally { if (saves === policySave.current) setBusyId(""); }
  }

  function showPublishFailure(itemId, key) {
    setPublishFailures((current) => ({ ...current, [itemId]: key }));
  }

  function publish(item, floor) {
    const value = Number(floor);
    if (!Number.isInteger(value) || value < minFloor || value > maxFloor) {
      showPublishFailure(item.id, floorRangeKey);
      return;
    }
    return act(item, () => {
      showPublishFailure(item.id, null);
      return engagementApi.publishWeeklyQuestion(client, item.id, value);
    }, t("engagement.weeklyPublished"), (error) => {
      if (surveySaveRefusal(error)?.reason === "privacyFloor") showPublishFailure(item.id, floorRangeKey);
      else if (isUnconfirmedWrite(error)) showPublishFailure(item.id, "offline.unconfirmed");
      else showPublishFailure(item.id, rpcRefusalKey(error, "engagement.weeklyUpdateFailed"));
    });
  }
  function loadOlder() {
    if (!pagination?.latest()) return;
    const { cursor, latest } = pagination;
    return runBusyWrite(busyWriteRef, latest, async () => {
      setLoadingOlder(true);
      try {
        const page = await engagementApi.loadWeeklySelectionPage(client, archive ? "archive" : "active", cursor);
        if (!latest()) return;
        setItems((current) => current && [...current, ...(page?.items || [])]);
        setPagination(page?.nextCursor ? { cursor: page.nextCursor, latest } : null);
      } catch {
        if (latest()) onNotice(t("engagement.olderLoadFailed"), true);
      } finally {
        if (latest()) setLoadingOlder(false);
      }
    });
  }
  if (loadFailure) {
    const blocked = ["error.readDenied", "error.readNeedsChapter", "rpcError.authenticationRequired"].includes(loadFailure);
    return <section className="eng-state">
      <p role="alert">{t(loadFailure, { name: t("engagement.weeklyPool") })}</p>
      {!blocked && <button type="button" className="eng-btn" onClick={load}>{t("app.tryAgain")}</button>}
      {!blocked && <button type="button" className="eng-btn eng-btn--quiet" aria-pressed={archive} onClick={toggleArchive}>{archive ? t("engagement.showActive") : t("engagement.showArchive")}</button>}
    </section>;
  }
  if (!items) return <p className="eng-state" role="status">{t("engagement.weeklyLoading")}</p>;
  const visible = items;
  // A question with no answer options cannot be published; the rule shows once
  // above the list and each Publish keeps its own spoken copy.
  const optionless = visible.some((item) => ["submitted", "reserved"].includes(item.editorialState) && !(item.options || []).length);
  return <div className="eng-stack">
    <form className="eng-card eng-weekly-policy" onSubmit={(event) => runBusyWrite(policyLock, policySave.current, async () => {
      event.preventDefault();
      if (policySave.current.refreshingRetry) return;
      if (timeProblem) { setPolicyFailure("typedTime"); return; }
      setPolicyBusy(true); setPolicyFailure("");
      const saves = policySave.current;
      try {
        await writePolicy(() => engagementApi.saveWeeklySelectionPolicy(client, policy), true);
        // What was sent is stored now; an edit made since then stays one.
        if (!policyActive.current || saves !== policySave.current) return;
        setStoredPolicy(policy);
        setPolicyEdits((current) => Object.fromEntries(Object.entries(current).filter(([key, value]) => value !== policy[key])));
        onNotice(t("engagement.policySaved")); onSnapshotChanged?.(); await reloadWeekly.current?.();
      }
      catch (error) {
        if (!policyActive.current || saves !== policySave.current) return;
        setPolicyFailure(weeklyPolicyRefusalKey(error, policy));
        // Refused, so the policy is as it was: what was typed back to it meanwhile is no edit.
        if (!isUnconfirmedWrite(error)) setPolicyEdits((current) => Object.fromEntries(Object.entries(current).filter(([key, value]) => String(value) !== String(storedPolicy[key]))));
        // A read already in flight at submission also skips the policy.
        // Only a fresh read of the current workspace can unlock retry.
        saves.refreshingRetry = true;
        void reloadWeekly.current?.();
      }
      finally { if (saves === policySave.current && !saves.refreshingRetry) setPolicyBusy(false); }
    }, event)}>
      <div className="eng-card__head"><div><span className="eng-kicker">{t("engagement.governedSelection")}</span><h3>{t("engagement.weeklyPolicy")}</h3><p>{t("engagement.policyHelp")}</p></div><span className={`eng-status${policy.enabled ? " eng-status--open" : ""}`}>{statusLabel(t, policy.enabled ? "enabled" : "manual")}</span></div>
      <div className="eng-grid"><label className="eng-check"><input type="checkbox" checked={policy.enabled} onChange={(event) => editPolicy("enabled", event.target.checked)} /> {t("engagement.enableSelection")}</label><label className="eng-field"><span>{t("engagement.cadenceDays")}</span><input type="number" min="1" max="31" value={policy.cadenceDays} onChange={(event) => editPolicy("cadenceDays", event.target.value)} /></label><label className="eng-field"><span>{t("engagement.minimumPool")}</span><input type="number" min="1" max="100" value={policy.minimumPoolSize} onChange={(event) => editPolicy("minimumPoolSize", event.target.value)} /></label><label className="eng-field"><span>{t("engagement.questionsReserve")}</span><input type="number" min="1" max="10" value={policy.selectionCount} onChange={(event) => editPolicy("selectionCount", event.target.value)} /></label><label className="eng-field"><span>{t("engagement.nextRun")}</span><GroupInstantInput value={policy.nextRunAt} onChange={(value) => editPolicy("nextRunAt", typedOver(storedPolicy.nextRunAt, value, zone))} zone={zone} noteId={clockNoteId} /></label><label className="eng-field"><span>{t("engagement.selectionRule")}</span><select value={policy.priorityRule} onChange={(event) => editPolicy("priorityRule", event.target.value)}><option value="weighted_random">{t("engagement.ruleWeightedRandom")}</option><option value="support_then_oldest">{t("engagement.ruleSupportThenOldest")}</option></select></label></div>
      <GroupClockNote id={clockNoteId} zone={zone} />
      <p>{t(policy.priorityRule === "support_then_oldest" ? "engagement.priorityHelp" : "engagement.priorityHelpWeighted")}</p>
      <p>{t(prioritySlot ? "engagement.prioritySlotOn" : "engagement.prioritySlotOff")}</p>
      {runResult && <SpokenMessage>{t("engagement.lastRun", { selected: runResult.selectedCount ?? runResult.selected_count ?? 0, pool: runResult.poolCount ?? runResult.pool_count ?? 0 })}{runResult.rule === "weighted_random" && runResult.seed ? ` ${t("engagement.lastRunSeed", { seed: runResult.seed })}` : ""}</SpokenMessage>}
      {policyFailure && (policyFailure !== "typedTime" || timeProblem) && <p className="eng-notice eng-notice--error" role="alert">{policyFailure === "typedTime" ? timeProblem : t(policyFailure)}</p>}
      <div className="eng-actions"><BusyButton type="submit" className="eng-btn eng-btn--quiet" pending={policyBusy}>{t("engagement.savePolicy")}</BusyButton><span className="eng-reasoned"><BusyButton type="button" className="eng-btn" pending={policyBusy} disabled={!policy.enabled} disabledReason={t("engagement.runNeedsSelection")} onClick={() => runBusyWrite(policyLock, policySave.current, async () => {
        const saves = policySave.current;
        setPolicyBusy(true);
        try {
          const result = await writePolicy(() => engagementApi.runWeeklySelection(client));
          if (!policyActive.current || saves !== policySave.current) return;
          setRunResult(result);
          onNotice(t("engagement.reservedCount", { count: result.selectedCount || 0 }));
          onSnapshotChanged?.();
          await reloadWeekly.current?.();
        } catch {
          if (policyActive.current && saves === policySave.current) onNotice(t("engagement.selectionFailed"), true);
        } finally {
          if (saves === policySave.current) setPolicyBusy(false);
        }
      })}>{t("engagement.runNow")}</BusyButton></span></div>
    </form>
    {/* The pool switch and its sentence are one bar above the
        questions, not a stray line and button between cards. */}
    <div className="eng-toolbar eng-toolbar--pool"><p>{archive ? t("engagement.archiveHelp") : t("engagement.activeHelp")}</p><button type="button" className="eng-btn eng-btn--quiet" aria-pressed={archive} onClick={toggleArchive}>{archive ? t("engagement.showActive") : t("engagement.showArchive")}</button></div>
    {visible.length === 0 && <p className="eng-card">{archive ? t("engagement.archiveEmpty") : t("engagement.activeEmpty")}</p>}
    {optionless && <p className="eng-field__hint" aria-hidden="true">{t("engagement.publishNeedsOptionsList")}</p>}
    {visible.map((item) => {
      const floor = floors[item.id] ?? "5";
      const publishFailure = publishFailures[item.id];
      const floorRefused = publishFailure === floorRangeKey;
      const rangeId = `${floorId}-${item.id}`;
      const failureId = `${rangeId}-failure`;
      return <article className="eng-card eng-weekly-editorial" key={item.id}>
        <div className="eng-card__head"><div><span className="eng-kicker">{t("engagement.weekSupport", { date: formatCalendarDay(item.weekStart, lang) || item.weekStart, count: item.score })}</span><h3>{item.body}</h3></div><span className={`eng-status eng-status--${item.editorialState}`}>{statusLabel(t, item.editorialState)}</span></div>
        {/* The options are read here, not chosen, so
            they are a list of neutral tags, not pills drawn like the actions. */}
        <ul className="eng-option-list" aria-label={t("engagement.answerOptions")}>{(item.options || []).map((option) => <li key={String(option)}>{option}</li>)}</ul>
        {item.editorNote && <p><strong>{t("engagement.editorialNote")}</strong> {item.editorNote}</p>}
        {["submitted", "reserved"].includes(item.editorialState) && <>
          <div className="eng-grid">
            <label className="eng-field">
              <span>{t("engagement.editorialNoteOptional")}</span>
              <input maxLength="1000" value={notes[item.id] || ""} onChange={(event) => writeNote(item.id, event.target.value)} />
            </label>
            <div className="eng-field">
              <label className="eng-field">
                <span>{t("engagement.publicationPrivacy")}</span>
                <input type="number" inputMode="numeric" min={minFloor} max={maxFloor} step="1" value={floor}
                  aria-invalid={floorRefused || undefined} aria-describedby={rangeId}
                  onChange={(event) => {
                    const value = event.target.value;
                    setFloors((current) => ({ ...current, [item.id]: value }));
                    showPublishFailure(item.id, null);
                  }} />
              </label>
              {floorRefused
                ? <small key="alert" className="eng-notice eng-notice--error" role="alert" id={rangeId}>{floorRange}</small>
                : <small key="hint" className="eng-field__hint" id={rangeId}>{floorRange}</small>}
            </div>
          </div>
          <div className="eng-actions">
            <BusyButton type="button" className="eng-btn eng-btn--quiet" pending={deciding || busyId === item.id} onClick={() => decide(item, "reserved", t("engagement.questionReserved"))}>{t("engagement.reserve")}</BusyButton>
            <BusyButton type="button" className="eng-btn eng-btn--quiet" pending={deciding || busyId === item.id} onClick={() => decide(item, "submitted", t("engagement.questionReturned"))}>{t("engagement.return")}</BusyButton>
            <BusyButton type="button" className="eng-btn eng-btn--quiet" pending={deciding || busyId === item.id} onClick={() => decide(item, "archived", t("engagement.questionArchived"))}>{t("engagement.archive")}</BusyButton>
            <span className="eng-reasoned eng-reasoned--listed"><BusyButton type="button" className="eng-btn" pending={busyId === item.id} disabled={!(item.options || []).length}
              disabledReason={t("engagement.publishNeedsOptions")}
              aria-describedby={publishFailure && !floorRefused ? failureId : undefined} onClick={() => publish(item, floor)}>
              {t("engagement.publish")}
            </BusyButton></span>
          </div>
          {publishFailure && !floorRefused && <div className="eng-notice eng-notice--error" role="alert" id={failureId}>{t(publishFailure)}</div>}
        </>}
        {item.editorialState === "published" && item.publishedSurveyId && <p><strong>{t("engagement.publishedSurvey")}</strong> {item.publishedSurveyId}</p>}
      </article>;
    })}{pagination && <BusyButton type="button" className="eng-btn eng-btn--quiet" pending={loadingOlder} onClick={loadOlder}>{t("engagement.loadOlder")}</BusyButton>}</div>;
}

// onSnapshotChanged: told after every accepted staff write here (a survey
// published, closed or reopened, a poll or prompt changed), so the shell drops
// the member engagement snapshot it caches for Home, Voting and VP.
// organizationSnapshot=false: the account holds no organization-wide staff role,
// so the organization-wide snapshot always refuses it (42501); the studio goes straight
// to the chapter-only Weekly pool instead of making a call it knows is refused.
export function StaffEngagement(props) {
  const [tab, setTab] = useRoutedTab("engagement", "surveys");
  // Keep the route, not the previous session's drafts or pending writes.
  const scope = useKeptScope();
  return <EngagementStudio key={scope} {...props} tab={tab} setTab={setTab} />;
}

function EngagementStudio({ tab, setTab, client, session, onNotice: announce = () => {}, onSnapshotChanged = null, organizationSnapshot = true }) {
  const { t, lang } = useLang();
  const [snapshot, setSnapshot] = useState(null); const [meetings, setMeetings] = useState(null); const [error, setError] = useState(""); const [editor, setEditor] = useState(""); const [editingSurvey, setEditingSurvey] = useState(null); const [notice, setNotice] = useState({ text: "", error: false }); const [projector, setProjector] = useState(null); const [deliveryStatus, setDeliveryStatus] = useState(null);
  // True when the caller's only organization-wide grant is grievance coordinator.
  const [chapterOnly, setChapterOnly] = useState(false);
  const projectorReturnFocusRef = useRef(null);
  const projectorRestoreTimerRef = useRef(0);
  const closeProjector = useCallback(() => setProjector(null), []);
  const weekly = useWeeklyPolicy(client);
  const [surveyDrafts, setSurveyDrafts] = useState({});
  function editSettings(id, patch) {
    setSurveyDrafts((current) => {
      const draft = current[id] ?? {};
      return { ...current, [id]: { ...draft, ...(typeof patch === "function" ? patch(draft) : patch) } };
    });
  }
  // What the surveys' settings or editor saved last, by survey (storedOperations).
  const [saved, setSaved] = useState(/** @type {Record<string,{step:number,operations:any}>} */ ({}));
  // Edit and reopening kept words can both start before a save
  // finishes. Read the latest save when the content arrives.
  const lastSaved = useRef(saved);
  const onStored = useCallback((/** @type {string} */ id, /** @type {any} */ operations) => {
    lastSaved.current = { ...lastSaved.current, [id]: { step: nextSurveyStep(), operations } };
    setSaved(lastSaved.current);
  }, []);
  const settingsStored = useCallback((/** @type {string} */ id, /** @type {any} */ operations) => {
    onStored(id, operations);
    // For an editor already open, kept.loaded lays the stored settings
    // under the words being typed. Never turn an id-only read into a draft.
    setEditingSurvey((draft) => draft?.id === id && Object.hasOwn(draft, "title") ? { ...draft, ...operations } : draft);
  }, [onStored]);
  // Every write here reads the whole page again, and the answers can come in any
  // order. One that answers after a later one is ignored, and only the read begun
  // last may say that the page failed.
  const pageReads = useRef({ client, begun: 0, shown: 0 });
  if (pageReads.current.client !== client) pageReads.current = { client, begun: 0, shown: 0 };
  const load = useCallback(async () => {
    const reads = pageReads.current;
    // A write of the session before this one: its page is not shown any more.
    if (!client || reads.client !== client) return;
    reads.begun += 1;
    const began = reads.begun;
    const step = nextSurveyStep();
    const last = () => reads === pageReads.current && began === reads.begun;
    const beside = (/** @type {(value:any)=>void} */ apply) => (/** @type {any} */ value) => { if (reads === pageReads.current && began === reads.shown) apply(value); };
    try {
      if (!organizationSnapshot) throw Object.assign(new Error("organization staff role required"), { code: "42501" });
      const read = await engagementApi.loadStaff(client);
      if (reads !== pageReads.current || began < reads.shown) return;
      reads.shown = began;
      markSurveysRead(read?.surveys, step);
      setSnapshot(read); setError("");
      // The poll meetings ride beside the snapshot; without them polls render
      // as before (no picker, no meeting line).
      engagementApi.loadLivePollMeetings(client).then(beside(setMeetings), beside(() => setMeetings(null)));
      // The pickers follow it; the server refuses an organization-wide send either way.
      engagementApi.loadAudienceScope(client).then(beside((scope) => setChapterOnly(scope?.chapterOnly === true)), beside(() => setChapterOnly(false)));
    }
    catch (loadError) {
      if (!last()) return;
      reads.shown = began;
      // Chapter-only staff hats are refused the organization-wide snapshot but
      // may run their own chapter's weekly selection; show only that tab.
      if (loadError?.code === "42501") {
        try { await engagementApi.loadWeeklySelection(client); if (last()) { setSnapshot({ weeklyOnly: true }); setError(""); } return; }
        catch { /* keep the snapshot refusal */ }
        if (!last()) return;
      }
      setError(t("engagement.unavailable"));
    }
  }, [client, t, organizationSnapshot]);
  const tell = useCallback((text, isError = false) => { setNotice({ text, error: isError }); announce(text); }, [announce]);
  const snapshotChangedRef = useRef(onSnapshotChanged);
  snapshotChangedRef.current = onSnapshotChanged;
  const refreshAfterWrite = useCallback(async () => {
    snapshotChangedRef.current?.();
    await load();
  }, [load]);
  // An editor whose save ended after its tab was left closes nothing: another
  // form, or this one with newer words, may be open by now.
  const editorDone = async (left) => { if (left !== "left") setEditor(""); await refreshAfterWrite(); };
  // Every editor open remounts SurveyEditor, which reads `initial` only once.
  const [editorSeq, setEditorSeq] = useState(0);
  // A tab whose form was left with words in it opens with that form.
  const waiting = useKeptWaiting();
  const scope = useKeptScope();
  const leaveForms = useLeaveForms();
  const reopen = useCallback((tabId) => {
    const [survey] = tabId === "surveys" ? waiting("survey:") : [];
    if (survey) setEditingSurvey(survey === surveyDraftName() ? null : { id: survey.slice("survey:".length) });
    const [pulse] = tabId === "pulse" ? waiting("pulse:") : [];
    const poll = tabId === "polls" && waiting("poll:").length > 0;
    setEditor(survey ? "survey" : poll ? "poll" : pulse ? (pulse === "pulse:new" ? "pulse" : pulse) : "");
  }, [waiting]);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the page opens; a press on a tab asks for itself.
  useLayoutEffect(() => { reopen(tab); }, [reopen]);
  // A blank new survey brings unsaved words back; a template replaces them,
  // so it asks first.
  const openSurvey = useCallback((draft) => {
    const open = () => {
      setEditingSurvey(draft);
      setEditorSeq((seq) => seq + 1);
      setEditor("survey");
    };
    if (draft && !draft.id) leaveForms(surveyDraftName(), open); else open();
  }, [leaveForms]);
  const editSurvey = useCallback(async (survey) => {
    // The draft read carries content only; the operations fields come from the
    // staff snapshot so a draft save does not reset them.
    try { openSurvey({ ...(await engagementApi.loadSurveyDraft(client, survey.id)), ...storedOperations(survey, lastSaved.current[survey.id]) }); }
    catch { tell(t("engagement.draftLoadFailed"), true); }
  }, [client, openSurvey, tell, t]);
  useEffect(() => { load(); }, [load]);
  // A stored survey whose words were kept opens by its id alone: read it.
  const unreadSurvey = snapshot && editor === "survey" && editingSurvey?.id && !Object.hasOwn(editingSurvey, "title") ? editingSurvey.id : null;
  useEffect(() => {
    if (!unreadSurvey) return undefined;
    let active = true;
    Promise.all([engagementApi.loadSurveyDraft(client, unreadSurvey), readSurveyRow(client, snapshot, unreadSurvey)]).then(
      ([draft, row]) => { if (active) setEditingSurvey({ ...draft, ...storedOperations(row, lastSaved.current[unreadSurvey]) }); },
      (cause) => {
        if (!active) return;
        if (cause?.notDraft || cause?.code === "P0002") setEditingSurvey({ id: unreadSurvey, notDraft: true });
        else tell(t("engagement.draftLoadFailed"), true);
      });
    return () => { active = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- once for each survey, not for each read of the list
  }, [client, unreadSurvey]);
  // Issue intelligence "Use this draft" (old /dashboard/polls?draft=): open a new survey prefilled with the plain-text
  // question once the workspace has loaded, then drop the parameter so a reload
  // or Back never reopens it. Nothing is saved until staff save the survey.
  const [issueDraft, setIssueDraft] = useState(() => (typeof window === "undefined" ? null : readIssueDraft(window.location.search)));
  useEffect(() => {
    if (!issueDraft || !snapshot || snapshot.weeklyOnly) return;
    setIssueDraft(null);
    openSurvey({ title: t("issueIntelligence.poll.draftTitle"), questions: [{ type: "paragraph", label: issueDraft, required: true }] });
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete(ISSUE_DRAFT_PARAM);
      window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
    } catch { /* the editor is already open */ }
    tell(t("issueIntelligence.draftLoaded"));
  }, [issueDraft, openSurvey, snapshot, t, tell]);
  // null while the status read is in flight, so "not activated" is only ever
  // shown for a provider the endpoint actually reported as unset.
  const [deliveryAttempt, setDeliveryAttempt] = useState(0);
  // Organization switches the member-safe configuration read exposes; an
  // unknown or unreadable value keeps the registered default (on).
  const [switches, setSwitches] = useState(null);
  useEffect(() => {
    if (!client) return undefined;
    let active = true;
    engagementApi.loadOrganizationSwitches(client)
      .then((configuration) => { if (active) setSwitches(configuration?.switches && typeof configuration.switches === "object" ? configuration.switches : null); })
      .catch(() => { if (active) setSwitches(null); });
    return () => { active = false; };
  }, [client]);
  const autoSchedule = switches?.["features.engagement_voice.live_poll_auto_open_close"] !== false;
  // The template and its results
  // are an organization activation (default off); the results read refuses
  // when it is off too.
  // Derived survey
  // attention, re-read with every staff snapshot; a refusal shows none.
  const [surveyAttention, setSurveyAttention] = useState(null);
  useEffect(() => {
    if (!client || !snapshot || snapshot.weeklyOnly) return undefined;
    let active = true;
    engagementApi.loadSurveyAttention(client)
      .then((value) => {
        if (!active) return;
        const bySurvey = Object.fromEntries((Array.isArray(value?.surveys) ? value.surveys : []).map((item) => [item.surveyId, item]));
        setSurveyAttention({ exports: value?.exports !== false, bySurvey });
      })
      .catch(() => { if (active) setSurveyAttention(null); });
    return () => { active = false; };
  }, [client, snapshot]);
  useEffect(() => {
    if (tab !== "delivery") return undefined;
    let active = true;
    setDeliveryStatus(null);
    loadEngagementDeliveryStatus(session)
      .then((status) => { if (active) setDeliveryStatus(status); })
      .catch(() => { if (active) setDeliveryStatus({ configured: false, unavailable: true }); });
    return () => { active = false; };
  }, [session, tab, deliveryAttempt]);
  useEffect(() => () => {
    window.clearTimeout(projectorRestoreTimerRef.current);
    projectorRestoreTimerRef.current = 0;
  }, []);
  // #9543: the tab strip scrolls sideways at narrow widths. A tab reached by
  // keyboard, and the current tab when the strip is drawn or the tab changes,
  // is brought fully into the strip by moving the strip only, never the page.
  const tabStripRef = useRef(null);
  const tabStripShown = Boolean(client && !error && snapshot);
  // Register before the browser can deliver a first keyboard focus event. A
  // passive effect can lose that race on a loaded runner between commit and
  // the effect flush, leaving the focused tab outside the strip.
  useLayoutEffect(() => revealFocusedInStrip(tabStripRef.current), [tabStripShown]);
  useLayoutEffect(() => { revealCurrentInStrip(tabStripRef.current); }, [tabStripShown, tab, snapshot?.weeklyOnly]);
  const tabs = [{ id: "surveys", label: t("engagement.surveys"), icon: ClipboardList }, { id: "weekly", label: t("engagement.weeklyPool"), packageIcon: "week" }, { id: "polls", label: t("engagement.livePolls"), packageIcon: "poll" }, { id: "pulse", label: t("engagement.contextual"), icon: BarChart3 }, { id: "delivery", label: t("engagement.delivery"), icon: Mail }, { id: "channels", label: t("engagement.channels"), icon: Users }];
  const weeklyOnly = Boolean(snapshot?.weeklyOnly);
  const visibleTabs = weeklyOnly ? tabs.filter((entry) => entry.id === "weekly") : tabs;
  const activeTab = weeklyOnly ? "weekly" : tab;
  // A chapter-only staff role is refused the organization snapshot and keeps
  // only the Weekly pool. Every other studio address says so, naming the page
  // the address asked for and who can open it, rather than silently showing
  // the Weekly pool.
  const withheld = weeklyOnly && tab !== "weekly" ? tabs.find((entry) => entry.id === tab) : null;
  if (!client) return null;
  if (error) return <section className="eng-state" role="alert"><p>{error}</p><button type="button" className="eng-btn" onClick={load}>{t("engagement.tryAgain")}</button></section>;
  if (!snapshot) return <p className="eng-state" role="status">{t("engagement.loading")}</p>;
  return <section className="eng-root eng-staff" data-testid="staff-engagement"><div className="eng-section-head">{/* The studio sits under the Campaigns page header and its Engagement studio tab, so its own eyebrow and heading would be a third title before any content; screen readers keep the heading, the page shows one. */}<div className="sr-only"><span className="eng-kicker">{t("engagement.operations")}</span><h2>{t("engagement.workspaceTitle")}</h2></div>{/* No "0 online" pill; it shows only when someone is online. */}{snapshot.presence?.online > 0 && <span className="eng-presence">{t("engagement.onlineCount", { count: snapshot.presence.online })}</span>}</div>{notice.text && <SpokenMessage className={`eng-notice${notice.error ? " eng-notice--error" : ""}`} urgent={notice.error}>{notice.text}</SpokenMessage>}
    {weeklyOnly && <p className="eng-notice" role="status" data-testid="engagement-role-limited">{withheld ? t("engagement.roleLimitedPage", { page: withheld.label }) : t("engagement.roleLimited")}</p>}
    <nav ref={tabStripRef} className="eng-tabs" aria-label={t("engagement.workspace")}>{visibleTabs.map(({ id, label, icon: Icon, packageIcon }) => <RoutedTabLink group="engagement" value={id} type="button" key={id} aria-pressed={activeTab === id} onClick={() => { setTab(id); if (id !== activeTab) reopen(id); }}>{packageIcon ? <RailIcon name={packageIcon} size={16} /> : <Icon size={16} />}{label}</RoutedTabLink>)}</nav>
    {activeTab === "surveys" && <><div className="eng-toolbar"><p>{t("engagement.surveysHelp")}</p><div className="eng-actions">{!editor && <QuarterlyPulseButton client={client} onStart={openSurvey} onError={tell} />}<button type="button" className="eng-btn" onClick={() => openSurvey(null)}>{t("engagement.newSurvey")}</button></div></div>{editor === "survey" && <SurveyEditor key={`${scope}:${editorSeq}`} initial={editingSurvey} settingsPending={surveyDrafts[editingSurvey?.id]?.saving} client={client} chapters={snapshot.chapters || []} chapterOnly={chapterOnly} onDone={editorDone} onNotice={tell} onStored={onStored} />}<SurveyList snapshot={snapshot} saved={saved} drafts={surveyDrafts} onDraft={editSettings} onStored={settingsStored} client={client} onUpdated={refreshAfterWrite} onNotice={tell} onEdit={editSurvey} attention={surveyAttention} /></>}
    {activeTab === "weekly" && <><div className="eng-toolbar"><p>{t("engagement.weeklyHelp")}</p></div><WeeklyEditorial weekly={weekly} client={client} onNotice={tell} onSnapshotChanged={() => snapshotChangedRef.current?.()} /></>}
    {activeTab === "polls" && <><div className="eng-toolbar"><p>{t("engagement.pollsHelp")}</p><button type="button" className="eng-btn" onClick={() => setEditor("poll")}>{t("engagement.newPoll")}</button></div>{editor === "poll" && <LivePollEditor client={client} session={session} members={snapshot.members || []} chapters={snapshot.chapters || []} chapterOnly={chapterOnly} meetings={meetings} autoSchedule={autoSchedule} onDone={editorDone} onNotice={tell} />}<LivePollList polls={snapshot.livePolls || []} client={client} meetings={meetings} autoSchedule={autoSchedule} onUpdated={refreshAfterWrite} onNotice={tell} onProject={(nextProjector, opener) => { projectorReturnFocusRef.current = opener; setProjector(nextProjector); }} /></>}
    {activeTab === "pulse" && <><div className="eng-toolbar"><p>{t("engagement.pulseHelp")}</p><button type="button" className="eng-btn" onClick={() => setEditor("pulse")}>{t("engagement.newPrompt")}</button></div>{editor === "pulse" && <PulseEditor key={`new:${scope}`} client={client} onDone={editorDone} onNotice={tell} />}{(snapshot.pulsePrompts || []).map((prompt) => (editor === `pulse:${prompt.id}`
      ? <PulseEditor key={prompt.id} client={client} prompt={prompt} onDone={editorDone} onNotice={tell} />
      : <PulsePromptCard key={prompt.id} prompt={prompt} client={client} onEdit={() => setEditor(`pulse:${prompt.id}`)} onUpdated={refreshAfterWrite} />))}</>}
    {activeTab === "delivery" && <article className="eng-card"><div className="eng-card__head"><div><span className="eng-kicker">{t("engagement.recipientHistory")}</span><h3>{t("engagement.emailQueue")}</h3></div><span className={`eng-status${deliveryStatus?.configured ? " eng-status--open" : ""}`}>{statusLabel(t, !deliveryStatus ? "checking" : deliveryStatus.unavailable ? "unavailable" : deliveryStatus.configured ? "configured" : "notActivated")}</span></div><div className="eng-metrics">{["queued", "leased", "sent", "failed", "suppressed"].map((state) => <div key={state} data-tone={state === "failed" && (snapshot.delivery?.failed || 0) > 0 ? "danger" : undefined}><span>{statusLabel(t, state)}</span><strong>{formatCount(snapshot.delivery?.[state] || 0, lang)}</strong></div>)}</div>{!deliveryStatus ? <p role="status">{t("engagement.deliveryChecking")}</p> : deliveryStatus.unavailable ? <div className="eng-state" role="alert"><p>{t("engagement.deliveryStatusFailed")}</p><button type="button" className="eng-btn" onClick={() => setDeliveryAttempt((attempt) => attempt + 1)}>{t("engagement.tryAgain")}</button></div> : <p>{deliveryStatus.configured ? t("engagement.deliveryActive") : t("engagement.deliveryInactive")}</p>}</article>}
    {activeTab === "channels" && <ChannelOperations channels={snapshot.channels || []} client={client} onUpdated={refreshAfterWrite} />}
    {projector && <ProjectorDialog projector={projector} returnFocusRef={projectorReturnFocusRef} restoreTimerRef={projectorRestoreTimerRef} onClose={closeProjector} />}
  </section>;
}
