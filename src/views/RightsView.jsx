import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { useLang } from "../lib/LanguageContext.jsx";
import { rightsLessonTopicLabel } from "../data/rightsLabels.js";
import { useDeviceParityState } from "../lib/deviceParity.js";
import { ArrowUpRight, BookOpen, FileText, Megaphone, Scale, Search, ShieldCheck, TriangleAlert } from "lucide-react";
import { LearningLearnArea } from "../features/learningContent/LearningLearnArea.jsx";
import { ContextualPulseSlot } from "../features/engagement/ContextualPulseSlot.jsx";
import { IssueSignalBanner } from "../features/issueIntelligence/IssueSignals.jsx";
import { RightsLawLibrary } from "../features/rightsLibrary/RightsLawLibrary.jsx";
import { WhereToFileSection } from "../features/rightsLibrary/WhereToFileSection.jsx";
import { RightsCommonQuestions } from "../features/rightsQuestions/RightsCommonQuestions.jsx";
import { rightsLibraryEnabled, whereToFileCategoryForContext, whereToFileEnabled } from "../features/rightsLibrary/rightsLawLibrary.js";
import { PayPracticeRights } from "../features/payPracticeRights/PayPracticeRights.jsx";
import { payPracticeCardsEnabled } from "../features/payPracticeRights/payPracticeRights.js";
import { wageClaimDeadlinesEnabled } from "../lib/wageClaimDeadlines.js";
import { PayAndProofLog } from "../features/payProofLog/PayAndProofLog.jsx";
import { payProofLogEnabled } from "../features/payProofLog/payProofLog.js";
import { Icon } from "../alt/icons.jsx";
import { HelpCrumbs } from "../alt/help/HelpParts.jsx";
import { CitedCompassArticle } from "../features/compass/CitedCompassArticle.jsx";
import { compassArticleForFocus } from "../features/compass/compassSourceTarget.js";
import "../lib/i18n/features/altHelpPagesStrings.js";
import "../lib/i18n/features/learningContentStrings.js";
import { BusyButton } from "../components/BusyControls.jsx";
import { BallotRetaliationNote } from "../components/BallotRetaliationNote.jsx";
import { useWorkspace, workspaceHref } from "../components/WorkspacePages.jsx";
import { QA_RETALIATION_GUIDE_ID } from "../features/qa/retaliationGuide.js";
import { PageExplainer, PageWithHelp } from "../features/pageExplainers/PageExplainer.jsx";
import { LEARNING_EDITOR_PATH } from "../features/pageExplainers/lookup.js";
import { runBusyWrite } from "../lib/busyWrite.js";
import { noStewardNamed, STEWARD_PRESENCE } from "../lib/stewardConversations.js";
import { formatGroupMoment } from "../lib/i18n/zonedDates.js";
import { useViewerTimeZone } from "../lib/groupTimeZones.js";
import { usesFernLayout, WorkspaceThemeContext } from "../lib/workspaceTheme.js";
import { FernHeadingText } from "../components/FernChrome.jsx";
import "./fern-rights.css";
import SpokenMessage from "../components/SpokenMessage.jsx";

// The Union Base prototype's Learn surface. Phone mirrors mpgLearn (in-page
// "Learn" title, resume hero, guide rows, learning-pays card) with an in-view
// walkthrough detail; desktop mirrors pg.rights (page header + search, START
// HERE hero, walkthrough + say-this/steward rail, article grid). All lesson
// content, progress and scripts come from data.rights — nothing is seeded in
// this file. The global mobile top bar owns top chrome; this view renders none.
//
// Decorative glyphs per known lesson id (the rows in mpgLearn each carry one);
// unknown lessons fall back to a neutral book.
// Union Ground's organizing lessons carry their own ids; the shared seed
// ids stay mapped so a legacy row still gets its glyph.
const LESSON_ICONS = {
  "section-7": ShieldCheck, "supervisor-questions": Megaphone, "cards-majority": FileText, "captive-meeting": TriangleAlert, retaliation: Scale,
  weingarten: ShieldCheck, loudermill: Scale, harassment: Megaphone, pip: FileText, safety: TriangleAlert,
};
const FALLBACK_ICON = BookOpen;
const STEWARD_FOLLOW_UP_MS = 24 * 60 * 60 * 1000;
const EMERGENCY_CHECKLIST_PATH = "/m/support/rights";

function completedCount(record) {
  return record.steps.reduce((count, _, index) => count + (record.completedSteps.includes(index) ? 1 : 0), 0);
}

// learningContent is App's wiring for governed mini-lessons (session client,
// session, selected organization and chapter, language); learningSection
// "manage" is the addressable editor page (/m/rights?learning=manage) and
// onLearningSection moves between it and the library.
// pulse: { client, configuration } for the reading-screen quick check
// (REQ-UG-CONTEXTUAL-PULSE-PRODUCT-TRIGGERS-20261001); absent in previews.
// onMessageSteward opens the member's steward conversation from the laws and
// agencies library (REQ-UG-RIGHTS-LAW-LIBRARY-20261012), which renders
// below the lessons only while features.rights.law_library is on.
// REQ-UG-ALT-PORT-MEMBER-PAGES-20261030: the alternate shell's guide
// filter chips, each a test on a lesson's saved progress.
const ALT_GUIDE_FILTERS = Object.freeze(["all", "todo", "doing", "done"]);
function guideInFilter(filter, done, total) {
  if (filter === "todo") return done === 0;
  if (filter === "doing") return done > 0 && done < total;
  if (filter === "done") return total > 0 && done >= total;
  return true;
}

export function RightsView(props) {
  if (!props.data.rights.bundledLessonsUnavailable) return <BundledRightsView {...props} />;
  return <LocalRightsView {...props} />;
}

function whereToFileParamsFromLocation() {
  try {
    const params = new URLSearchParams(globalThis.window?.location?.search || "");
    return {
      open: params.get("section") === "where-to-file",
      category: params.get("category") || null,
    };
  } catch {
    return { open: false, category: null };
  }
}

function useFilingReferral() {
  const initialWhere = useMemo(whereToFileParamsFromLocation, []);
  const [request, setRequest] = useState(null);
  useEffect(() => {
    if (!request) return;
    const directory = document.getElementById("pay-and-proof-where-to-file");
    directory?.focus({ preventScroll: true });
    directory?.scrollIntoView?.({ block: "start" });
  }, [request]);
  return {
    initialWhere,
    whereCategory: request ? request.category : initialWhere.category,
    openReferral: (category) => setRequest({ category }),
  };
}

function LocalRightsView({ data, focus, onMessageSteward, stewardPresence, learningContent, learningSection, onLearningSection, payProofClient = null, onOpenCases = null }) {
  const { t } = useLang();
  const workspace = useWorkspace();
  const heading = t("nav.knowRights");
  const article = compassArticleForFocus(data.kbArticles, focus?.view === "rights" ? focus : null);
  const managing = learningSection === "manage" && learningContent;
  const canMessageSteward = onMessageSteward && !noStewardNamed(stewardPresence) && stewardPresence !== STEWARD_PRESENCE.paused;
  // Lessons stay unavailable until a reload after an organization's country
  // changes to the United States, while its cases already link here.
  const { whereCategory, openReferral } = useFilingReferral();
  const showWhereToFile = whereToFileEnabled(data.organizationConfiguration);
  const payAndProofLog = !managing && payProofLogEnabled(data.organizationConfiguration)
    ? <PayAndProofLog
        packEnabled={data.organizationConfiguration?.switches?.["features.rights.evidence_pack"] === true}
        client={payProofClient}
        patternsEnabled={data.organizationConfiguration?.switches?.["features.intelligence.pay_practice_signals"] === true && data.organizationConfiguration?.switches?.["features.intelligence.issue_signals"] === true}
        rangesEnabled={data.organizationConfiguration?.switches?.["features.rights.pay_offer_ranges"] === true}
        filingEnabled={wageClaimDeadlinesEnabled(data.organizationConfiguration)}
        onOpenCases={onOpenCases}
        onOpenWhereToFile={showWhereToFile ? openReferral : null}
      />
    : null;
  return (
    <div className="screen learn-screen fern-rights">
      {article && <CitedCompassArticle article={article} />}
      <div className="fern-rights__body">
        <header className="fern-rights__header">
          <h1 aria-label={heading}><FernHeadingText>{heading}</FernHeadingText></h1>
          {!managing && <>
            <p>{t("learn.noLocalRightsLessons")}</p>
            <p>{t("learn.askStewardWhichRulesApply")}</p>
            {canMessageSteward && <button type="button" className="fern-rights__action" onClick={onMessageSteward}>{t("altHelpPages.messageSteward")}</button>}
          </>}
        </header>
        <PageWithHelp help={managing && <PageExplainer pathname={LEARNING_EDITOR_PATH} hat={workspace?.hat || "member"} allowDeferred />}>
          {learningContent && <LearningLearnArea {...learningContent} section={learningSection} onSection={onLearningSection} />}
          {!managing && showWhereToFile && (
            <WhereToFileSection focusCategory={whereCategory} onAskSteward={canMessageSteward ? onMessageSteward : null} />
          )}
          {payAndProofLog}
        </PageWithHelp>
      </div>
    </div>
  );
}

function BundledRightsView({ alt = false, onOpenHome = null, data, onAssistant, onSaveProgress, onRequestSteward, onMessageSteward = null, onOpenCases = null, payProofClient = null, onStartCase = null, stewardRequests = [], stewardPresence = null, focus = null, desktop = false, learningContent = null, learningSection = null, onLearningSection = null, pulse = null, issueSignals = null }) {
  const { t, lang } = useLang();
  const viewerZone = useViewerTimeZone();
  const workspace = useWorkspace();
  const fern = usesFernLayout(useContext(WorkspaceThemeContext));
  const guideTitle = t("nav.knowRights");
  const guideIntro = t("altHelpPages.rightsLede");
  const openWorkspaceLink = (path, view) => (event) => {
    if (!workspace || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    workspace.open(path, view);
  };
  const checklistLink = <a className={fern ? "fern-rights__action" : alt ? "ug-btn ug-btn-soft" : "learn-back"}
    href={workspaceHref(EMERGENCY_CHECKLIST_PATH)} onClick={openWorkspaceLink(EMERGENCY_CHECKLIST_PATH, "memberSupport")}>{t("altHelpPages.emergencyChecklist")}</a>;
  const rights = data.rights;
  const citedArticle = compassArticleForFocus(data?.kbArticles, focus?.view === "rights" ? focus : null);
  const cited = citedArticle ? <CitedCompassArticle article={citedArticle} /> : null;
  const records = useMemo(() => (
    rights.lessonRecords?.length
      ? rights.lessonRecords
      // The synthesized Section 7 record the worker loader falls back to.
      // No pre-marked progress: an untouched checklist starts untouched.
      : [{ id: "section-7", label: rights.selected, title: rights.title, description: rights.description, steps: rights.steps, script: rights.script, completedSteps: [] }]
  ), [rights]);

  const [lesson, setLesson] = useDeviceParityState("rights.lesson", rights.selected);
  const [detailOpen, setDetailOpen] = useDeviceParityState("rights.detailOpen", false);
  const [query, setQuery] = useDeviceParityState("rights.query", "");
  const [copyResult, setCopyResult] = useState(null);
  const copyAttempt = useRef(0);
  // In-flight guard: a second tap before the request lands (and the status
  // line replaces the button) would file a duplicate and re-ping every
  // steward. Plain state, not parity-synced — it tracks one network call.
  const [requesting, setRequesting] = useState(false);
  // Record 8435: a synchronous write lock, refused before React commits busy.
  const busyWriteRef = useRef(new Set());
  const [altFilter, setAltFilter] = useState("all");
  const [payPracticeMatchCount, setPayPracticeMatchCount] = useState(0);
  const { initialWhere, whereCategory, openReferral } = useFilingReferral();
  const showWhereToFile = whereToFileEnabled(data.organizationConfiguration);
  const fernPageTitle = useRef(null);
  const fernWalkTitle = useRef(null);
  const fernHeadingPending = useRef(false);
  useEffect(() => {
    if (!fern || !fernHeadingPending.current) return;
    fernHeadingPending.current = false;
    fernPageTitle.current?.focus();
  }, [fern, detailOpen, lesson]);

  // Search deep-link: SearchView keys lessons by their display label. On the
  // phone the walkthrough lives behind the guide list, so the deep link also
  // opens it.
  useEffect(() => {
    if (focus?.lessonLabel) {
      setLesson(focus.lessonLabel);
      setDetailOpen(true);
    }
  }, [focus, setDetailOpen, setLesson]);

  const lessonRecord = records.find((item) => item.label === lesson) || records[0];
  const [done, setDone] = useDeviceParityState("rights.done", () => lessonRecord.steps.map((_, index) => lessonRecord.completedSteps.includes(index)));
  const [savingProgress, setSavingProgress] = useState({});
  const savingCurrentLesson = savingProgress[lessonRecord.id] ?? 0;
  const progressLessonRef = useRef(lessonRecord.id);
  progressLessonRef.current = lessonRecord.id;
  // A route may first render its last-good snapshot, then receive fresh
  // progress. Compare semantic progress rather than fresh array identities,
  // and defer reconciliation while an optimistic save is still in flight.
  const savedProgress = JSON.stringify(lessonRecord.steps.map((_, index) => lessonRecord.completedSteps.includes(index)));
  useEffect(() => {
    if (!savingCurrentLesson) setDone(JSON.parse(savedProgress));
  }, [lessonRecord.id, savedProgress, savingCurrentLesson, setDone]);

  // The member's own steward request for the OPEN lesson (role-map UB-RGT-03).
  // data.stewardRequests has carried {id, lesson_id, status, created_at} on
  // every member session since the loader shipped — the member's own-row
  // SELECT grant deliberately exposes status — but nothing has ever rendered
  // it, so a member who tapped Request saw one toast and then no trace of it.
  // Newest row for this lesson wins; 'closed' (or nothing) returns the card to
  // the Request button, because a resolved request must never block asking
  // again.
  // A request whose notice reached nobody (stewards_notified 0) is
  // not open: the card says so, gives the words to say, and offers the
  // request again.
  const newestStewardRequest = useMemo(() => (stewardRequests || [])
    .filter((item) => item && item.lesson_id === lessonRecord.id)
    .sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")))[0] ?? null,
  [stewardRequests, lessonRecord.id]);
  const unreachedStewardRequest = newestStewardRequest?.status === "requested" && newestStewardRequest.stewards_notified === 0
    ? newestStewardRequest : null;
  const openStewardRequest = newestStewardRequest && !unreachedStewardRequest
    && (newestStewardRequest.status === "requested" || newestStewardRequest.status === "acknowledged")
    ? newestStewardRequest : null;

  const completed = useMemo(() => done.filter(Boolean).length, [done]);
  const total = done.length;
  const pct = total ? Math.round((completed / total) * 100) : 0;

  const filteredRecords = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return records;
    return records.filter((item) => [item.label, rightsLessonTopicLabel(item, t), item.title, item.description]
      .some((text) => (text || "").toLowerCase().includes(needle)));
  }, [records, query, t]);

  // Hero: the first partially-worked lesson wins ("pick up where you left
  // off"); with none in flight, the canonical selected/first guide ("start
  // here"). The open lesson reads live checkbox state, others their saved rows.
  const heroRecord = useMemo(() => {
    const started = records.find((item) => {
      const n = completedCount(item);
      return n > 0 && n < item.steps.length;
    });
    return started || records.find((item) => item.label === rights.selected) || records[0];
  }, [records, rights.selected]);
  const heroDone = heroRecord.id === lessonRecord.id ? completed : completedCount(heroRecord);
  const heroStarted = heroDone > 0 && heroDone < heroRecord.steps.length;

  async function toggleStep(index) {
    const previous = done[index];
    const next = done.map((value, itemIndex) => (itemIndex === index ? !value : value));
    setDone(next);
    setSavingProgress((counts) => ({ ...counts, [lessonRecord.id]: (counts[lessonRecord.id] ?? 0) + 1 }));
    try {
      await onSaveProgress(lessonRecord.id, next.flatMap((value, itemIndex) => (value ? [itemIndex] : [])));
    } catch {
      if (progressLessonRef.current === lessonRecord.id) {
        setDone((current) => current.map((value, itemIndex) => (itemIndex === index ? previous : value)));
      }
    } finally {
      setSavingProgress((counts) => ({ ...counts, [lessonRecord.id]: (counts[lessonRecord.id] ?? 1) - 1 }));
    }
  }

  async function copyScript() {
    const attempt = ++copyAttempt.current;
    setCopyResult(null);
    let failed = false;
    try {
      await navigator.clipboard.writeText(lessonRecord.script);
    } catch {
      failed = true;
    }
    if (copyAttempt.current !== attempt) return;
    setCopyResult({ lessonId: lessonRecord.id, script: lessonRecord.script, failed });
  }

  const currentCopy = copyResult && copyResult.lessonId === lessonRecord.id && copyResult.script === lessonRecord.script ? copyResult : null;
  const copyReceipt = currentCopy && !currentCopy.failed ? t("learn.scriptCopied") : "";
  const copyFeedback = <>
    <p className={copyReceipt ? "learn-say__script" : "sr-only"} aria-live="polite" aria-atomic="true">{copyReceipt}</p>
    {currentCopy?.failed && <p className="learn-say__script" role="alert">{t("learn.scriptCopyManual")}</p>}
  </>;

  function openLesson(label) {
    setLesson(label);
    setDetailOpen(true);
  }

  const searchField = (extraClass) => (
    <label className={`learn-search${extraClass ? ` ${extraClass}` : ""}`}>
      <span aria-hidden="true"><Search size={17} /></span>
      <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t("learn.searchPlaceholder")} aria-label={t("learn.searchLabel")} />
    </label>
  );

  const progressBar = (
    <div className="learn-track" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={completed} aria-label={t("learn.progressLabel", { lesson: rightsLessonTopicLabel(lessonRecord, t) })}>
      <span className="learn-track__fill" style={{ width: `${pct}%` }} key={lessonRecord.id} />
    </div>
  );

  const stepsList = (
    <div className="learn-steps">
      {lessonRecord.steps.map((step, index) => (
        <button type="button" className={`learn-step${done[index] ? " learn-step--done" : ""}`} role={fern && alt ? "checkbox" : undefined} aria-checked={fern && alt ? Boolean(done[index]) : undefined}
          aria-pressed={fern && alt ? undefined : done[index]} onClick={() => toggleStep(index)} key={`${lessonRecord.id}-${index}`}>
          <span className="learn-step__dot" aria-hidden="true">{done[index] ? "✓" : fern ? index + 1 : ""}</span>
          <span className="learn-step__label">{step}</span>
        </button>
      ))}
    </div>
  );

  const sayCard = (
    <section className="learn-say">
      <div className="learn-say__kicker">{t("learn.sayThis")}</div>
      <p className="learn-say__script">“{lessonRecord.script}”</p>
      <button type="button" className="learn-say__copy" onClick={copyScript}>{t("learn.copyScript")}</button>
      {copyFeedback}
    </section>
  );

  // With no steward named for this reader (stewardPresence), the card
  // does not promise a ping nobody would receive or offer a request nobody
  // could read; it gives the fallback and who can name a steward.
  // "paused" means the chapter has stewards but the server says none of
  // them can read this member's steward messages, and a request is read under
  // the same rule (two-step sign-in, unit), so the card promises nobody either.
  const paused = stewardPresence === STEWARD_PRESENCE.paused;
  const noSteward = noStewardNamed(stewardPresence) || paused;
  const noChapter = stewardPresence === STEWARD_PRESENCE.noChapter;
  const onlySelf = stewardPresence === STEWARD_PRESENCE.onlySelf;
  const noStewardTitle = t(paused ? "learn.stewardsCannotRead" : noChapter ? "learn.noStewardNoChapter" : onlySelf ? "learn.noOtherSteward" : "learn.noSteward");
  const noStewardFallback = t(paused ? "learn.stewardsCannotReadFallback" : noChapter ? "learn.noStewardFallbackNoChapter" : onlySelf ? "learn.noOtherStewardFallback" : "learn.noStewardFallback");
  const requestedAt = Date.parse(openStewardRequest?.created_at);
  const requestInstant = Number.isFinite(requestedAt) ? new Date(requestedAt).toISOString() : null;
  const sentAt = formatGroupMoment(requestInstant, lang, viewerZone);
  const waitingForSteward = openStewardRequest?.status === "requested"
    && Date.now() - requestedAt >= STEWARD_FOLLOW_UP_MS;
  const requestStatus = openStewardRequest && (
    <div>
      <SpokenMessage as="strong">{t(openStewardRequest.status === "acknowledged" ? "learn.stewardOnIt" : "learn.stewardRequested")}</SpokenMessage>
      {sentAt && <div><time dateTime={requestInstant}>{t("learn.stewardSentAt", { when: sentAt })}</time></div>}
      {waitingForSteward && <div>{t("learn.stewardWaiting")}</div>}
    </div>
  );
  const followUp = waitingForSteward && onMessageSteward && (
    <button type="button" className={alt ? "ug-btn ug-btn-soft ug-btn-sm" : "learn-request-btn"} onClick={onMessageSteward}>{t("learn.stewardOpenMessages")}</button>
  );
  // Before a member asks, the guide's own words on retaliation are
  // one step away. Never a link from that guide to itself, and nothing where
  // the member's guides do not hold it. The guide list's introduction already
  // says it is not legal advice; an open guide's page does not.
  const retaliationGuide = records.find((item) => item.id === QA_RETALIATION_GUIDE_ID && item.id !== lessonRecord.id) || null;
  const introShown = !detailOpen || (desktop && !alt);
  const retaliationNote = (className, openGuide = (item) => openLesson(item.label)) => (
    <BallotRetaliationNote t={t} className={className} advice={!introShown} onOpen={retaliationGuide && (() => openGuide(retaliationGuide))} />
  );
  const stewardCard = (cardClass, openGuide) => noSteward ? (
    <section className={cardClass}>
      <span className="learn-steward__icon" aria-hidden="true"><Megaphone size={18} /></span>
      <span className="learn-steward__body">{t("learn.stewardLead")} <strong>{noStewardTitle}</strong> {noStewardFallback}</span>
    </section>
  ) : (
    <section className={cardClass}>
      <span className="learn-steward__icon" aria-hidden="true"><Megaphone size={18} /></span>
      {openStewardRequest ? (
        <div className="learn-steward__body learn-steward__status">
          {requestStatus}
          {followUp}
        </div>
      ) : (
        <>
          {/* Before a member asks, the card says who will see the request. */}
          <div className="learn-steward__body">
            {unreachedStewardRequest
              ? <SpokenMessage as="div"><strong>{t("learn.requestUnreached")}</strong> {noStewardFallback} {t("learn.requestWhoSees")}</SpokenMessage>
              : <span>{t("learn.stewardLead")} <strong>{t("learn.stewardStrong")}</strong> {t("learn.stewardTail")} {t("learn.requestWhoSees")}</span>}
            {retaliationNote("learn-steward__guide", openGuide)}
          </div>
          <BusyButton type="button" className="learn-request-btn" pending={requesting} onClick={() => runBusyWrite(busyWriteRef, "steward-request", async () => {
            setRequesting(true);
            await onRequestSteward(lessonRecord.id).catch(() => {}).finally(() => setRequesting(false));
          })}>{t("learn.request")}</BusyButton>
        </>
      )}
    </section>
  );

  const contractCard = onAssistant && (
    <button type="button" className="learn-row learn-contract-card" onClick={onAssistant}>
      <span className="learn-row__icon" aria-hidden="true"><BookOpen size={18} /></span>
      <span className="learn-row__copy">
        <span className="learn-row__label">{t("learn.contractTitle")}</span>
        <span className="learn-row__sub">{t("learn.contractSub")}</span>
      </span>
      <span className="learn-row__chev" aria-hidden="true">›</span>
    </button>
  );

  const miniLessons = learningContent
    ? <LearningLearnArea {...learningContent} section={null} onSection={onLearningSection} />
    : null;

  const payPracticeEnabled = payPracticeCardsEnabled(data.organizationConfiguration);
  const hideGuideEmpty = Boolean(payPracticeEnabled && query.trim() && payPracticeMatchCount > 0);
  const payPracticeCards = payPracticeEnabled
    ? <PayPracticeRights onMessageSteward={onMessageSteward} onStartCase={onStartCase} noSteward={noSteward} query={query} onMatchCount={setPayPracticeMatchCount} />
    : null;

  // Plain answers on cards, part-timers and visa questions
  // (REQ-UG-RIGHTS-CONTRACT-AND-LIBRARY-CONTENT-20261030). Its
  // referral line stands alone here: the page already offers one "Talk to
  // your steward" button, and a second with the same name would be noise.
  const commonQuestions = <RightsCommonQuestions />;

  useEffect(() => {
    if (!showWhereToFile || !initialWhere.open) return;
    setDetailOpen(false);
    const target = globalThis.document?.getElementById("pay-and-proof-where-to-file");
    target?.scrollIntoView?.({ behavior: "smooth", block: "start" });
  }, [initialWhere.open, setDetailOpen, showWhereToFile]);

  const jumpToWhereToFile = (topic) => {
    setDetailOpen(false);
    openReferral(whereToFileCategoryForContext(topic));
  };

  const whereToFileCardButton = showWhereToFile ? (
    <button
      type="button"
      className={fern ? "fern-rights__action" : alt ? "ug-btn ug-btn-soft ug-btn-sm" : "where-to-file__jump"}
      onClick={() => jumpToWhereToFile(lessonRecord.id || lessonRecord.label)}
    >
      {t("whereToFile.openFromCard")}
    </button>
  ) : null;

  const whereToFile = showWhereToFile ? (
    <WhereToFileSection
      focusCategory={whereCategory}
      onAskSteward={onMessageSteward}
    />
  ) : null;

  const lawLibrary = rightsLibraryEnabled(data.organizationConfiguration)
    ? <RightsLawLibrary onAskSteward={onMessageSteward} />
    : null;


  // Pay and proof log lives in Rights, invisible
  // while features.rights.pay_and_proof_log is held or switched off.
  const payAndProofLog = payProofLogEnabled(data.organizationConfiguration)
    ? <PayAndProofLog
        packEnabled={data.organizationConfiguration?.switches?.["features.rights.evidence_pack"] === true}
        client={payProofClient}
        patternsEnabled={data.organizationConfiguration?.switches?.["features.intelligence.pay_practice_signals"] === true && data.organizationConfiguration?.switches?.["features.intelligence.issue_signals"] === true}
        rangesEnabled={data.organizationConfiguration?.switches?.["features.rights.pay_offer_ranges"] === true}
        filingEnabled={wageClaimDeadlinesEnabled(data.organizationConfiguration)}
        onOpenCases={onOpenCases}
        onOpenWhereToFile={showWhereToFile ? openReferral : null}
      />
    : null;

  const learningPaysCard = (
    <section className="learn-pays">
      <span className="learn-pays__title">{t("learn.paysTitle")}</span>
      <p className="learn-pays__body">{t("learn.paysBody")}</p>
    </section>
  );

  const phone = detailOpen ? (
    <div className="learn-stack">
      <button type="button" className="learn-back" onClick={() => setDetailOpen(false)}><span aria-hidden="true">‹</span>{guideTitle}</button>
      <section className="learn-card learn-walk">
        <div className="learn-walk__head">
          <span className="learn-chip learn-chip--terra">{t("learn.walkChip")}</span>
          <span className="learn-walk__count">{t("learn.stepsDone", { completed, total })}</span>
        </div>
        <h2 className="learn-walk__title">{lessonRecord.title}</h2>
        <p className="learn-walk__desc">{lessonRecord.description}</p>
        {progressBar}
        {stepsList}
        <p className="learn-walk__note">{t("learn.progressNote")}</p>
      </section>
      {sayCard}
      {whereToFileCardButton}
      {stewardCard("learn-card learn-steward")}
    </div>
  ) : (
    <div className="learn-stack">
      <header>
        <h1 className="learn-title">{guideTitle}</h1>
        <p className="learn-ph__sub">{guideIntro}</p>
        {checklistLink}
      </header>
      {searchField("")}
      <section className="learn-hero">
        <span className="learn-chip learn-chip--gold">{heroStarted ? t("learn.resumeChip") : t("learn.startChip")}</span>
        <h2 className="learn-hero__title">{heroRecord.title}</h2>
        <p className="learn-hero__meta">{t("learn.heroMeta", { completed: heroDone, total: heroRecord.steps.length })} · {heroRecord.description}</p>
        <button type="button" className="learn-hero__cta" onClick={() => openLesson(heroRecord.label)}>{heroStarted ? t("learn.continue") : t("learn.startGuide")}</button>
      </section>
      <div className="learn-kicker">{t("learn.guidesKicker")}</div>
      <div className="learn-rows">
        {filteredRecords.map((item) => {
          const LessonIcon = LESSON_ICONS[item.id] || FALLBACK_ICON;
          return (
          <button type="button" className="learn-row" onClick={() => openLesson(item.label)} key={item.id}>
            <span className="learn-row__icon" aria-hidden="true"><LessonIcon size={18} /></span>
            <span className="learn-row__copy">
              <span className="learn-row__label">{item.title}</span>
              <span className="learn-row__sub">{item.description}</span>
            </span>
            <span className="learn-row__chev" aria-hidden="true">›</span>
          </button>
          );
        })}
        {contractCard}
        {!filteredRecords.length && !hideGuideEmpty && <p className="learn-empty">{t("learn.noMatches")}</p>}
      </div>
      {miniLessons}
      {payPracticeCards}
      {payAndProofLog}
      {commonQuestions}
      {whereToFile}
      {lawLibrary}
      {learningPaysCard}
    </div>
  );

  const desktopBody = (
    <div className="learn-desktop">
      <header className="learn-ph">
        <div className="learn-ph__copy">
          <h1 className="learn-ph__title">{guideTitle}</h1>
          <p className="learn-ph__sub">{guideIntro}</p>
          {checklistLink}
        </div>
        {searchField("learn-search--desktop")}
      </header>
      <div className="learn-pbody">
        <section className="learn-dhero">
          <span className="learn-dhero__mark" aria-hidden="true"><Scale size={104} /></span>
          <span className="learn-chip learn-chip--gold">{heroStarted ? t("learn.resumeChip") : t("learn.startChip")}</span>
          <h2 className="learn-dhero__title">{heroRecord.title}</h2>
          <p className="learn-dhero__sub">{heroRecord.description}</p>
          <button type="button" className="learn-hero__cta learn-hero__cta--inline" onClick={() => setLesson(heroRecord.label)}>{t("learn.readGuide")}</button>
        </section>
        <div className="learn-grid">
          <section className="learn-stat learn-walkstat">
            <div className="learn-walk__head">
              <span className="learn-chip learn-chip--terra">{t("learn.walkChip")}</span>
              <span className="learn-walkstat__title">{lessonRecord.title}</span>
              <span className="learn-walk__count">{t("learn.stepsDone", { completed, total })}</span>
            </div>
            {progressBar}
            {stepsList}
            <p className="learn-walk__note">{t("learn.progressNote")}</p>
          </section>
          <div className="learn-rail">
            {sayCard}
            {whereToFileCardButton}
            {stewardCard("learn-stat learn-steward")}
          </div>
        </div>
        <div className="learn-articles">
          {filteredRecords.map((item) => (
            <button type="button" className="learn-stat learn-article" aria-pressed={lesson === item.label} onClick={() => setLesson(item.label)} key={item.id}>
              <span className="learn-chip learn-chip--lesson">{rightsLessonTopicLabel(item, t)}</span>
              <span className="learn-article__title">{item.title}</span>
              <span className="learn-article__blurb">{item.description}</span>
              <span className="learn-article__read">{t("learn.read")} ›</span>
            </button>
          ))}
          {!filteredRecords.length && !hideGuideEmpty && <p className="learn-empty">{t("learn.noMatches")}</p>}
        </div>
        {miniLessons}
        {payPracticeCards}
        {payAndProofLog}
        {commonQuestions}
        {whereToFile}
        {lawLibrary}
        <div className="learn-support">
          {contractCard}
          {learningPaysCard}
        </div>
      </div>
    </div>
  );

  // The manage section is its own focused page; only it mounts.
  const managing = learningSection === "manage" && learningContent;
  // ?learning=manage shows the quotes and lessons editor in place of Rights;
  // the editor is this page's About this page entry, and the shared mount
  // draws nothing there.
  const editorExplainer = <PageExplainer pathname={LEARNING_EDITOR_PATH} hat={workspace?.hat || "member"} allowDeferred />;

  if (fern && !managing) {
    const detailed = detailOpen && (alt || !desktop);
    const heading = detailed ? lessonRecord.title : guideTitle;
    const chooseGuide = (item) => {
      if (alt || !desktop) {
        if (!detailed || item.id !== lessonRecord.id) fernHeadingPending.current = true;
        openLesson(item.label);
      } else {
        setLesson(item.label);
        fernWalkTitle.current?.focus();
      }
    };
    const returnToGuides = () => {
      fernHeadingPending.current = true;
      setDetailOpen(false);
    };
    const doneOf = (item) => item.id === lessonRecord.id ? completed : completedCount(item);
    const filtered = detailed
      ? records.filter((item) => item.id !== lessonRecord.id)
      : alt ? filteredRecords.filter((item) => guideInFilter(altFilter, doneOf(item), item.steps.length)) : filteredRecords;
    const otherHeading = detailed ? t("altHelpPages.rightsMoreGuides") : t("learn.guidesKicker");
    const Extras = alt ? "section" : "div";
    const messageButton = alt && !noSteward && onMessageSteward && !waitingForSteward && (
      <button type="button" className="fern-rights__action" onClick={onMessageSteward}>{t("altHelpPages.messageSteward")}</button>
    );
    return (
      <div className={alt ? "ug-alt-help fern-rights" : "screen learn-screen fern-rights"}>
        {cited}
        <div className={alt ? "ug-wrap fern-rights__body" : "fern-rights__body"}>
          <header className="fern-rights__header">
            {alt ? <HelpCrumbs onOpenHome={onOpenHome} trail={detailed
              ? [{ label: guideTitle, href: "/m/rights", onOpen: returnToGuides }, { label: rightsLessonTopicLabel(lessonRecord, t) }]
              : [{ label: guideTitle }]} /> : detailed && (
              <button type="button" className="fern-rights__action" onClick={returnToGuides}><span aria-hidden="true">‹</span>{guideTitle}</button>
            )}
            <h1 ref={fernPageTitle} tabIndex={-1} aria-label={heading}><FernHeadingText>{heading}</FernHeadingText></h1>
            {!detailed && <>
              <p>{guideIntro}</p>
              <div className="fern-rights__actions">
                <button type="button" className="fern-rights__action fern-rights__action--primary" onClick={() => chooseGuide(heroRecord)}>
                  {desktop && !alt ? t("learn.readGuide") : heroStarted ? t("learn.continue") : t("learn.startGuide")}
                  {alt && <span className="sr-only">{": "}{heroRecord.title}</span>}
                </button>
                {checklistLink}
                {alt && onAssistant && <button type="button" className="fern-rights__action" onClick={onAssistant}>{t("learn.contractTitle")}</button>}
              </div>
            </>}
          </header>
          <div className="fern-rights__extras">
            <ContextualPulseSlot pulse={pulse} contextKey="rights.page" active className="eng-pulse-slot--inset" />
            {issueSignals && <IssueSignalBanner issueSignals={issueSignals} surface="rights" variant="boost" />}
          </div>
          <div className="fern-rights__overview">
            <section className="fern-rights__hero" aria-label={t("learn.walkChip")}>
              <span className="fern-rights__tag"><ShieldCheck size={16} aria-hidden="true" />
                {lessonRecord.id === heroRecord.id ? heroStarted ? t("learn.resumeChip") : t("learn.startChip") : t("learn.walkChip")}
              </span>
              {detailed
                ? <h2 className="fern-rights__walk-title">{t("altHelpPages.rightsSteps")}</h2>
                : <h2 ref={fernWalkTitle} tabIndex={-1} className="fern-rights__walk-title">{lessonRecord.title}</h2>}
              <p>{lessonRecord.description}</p>
              {stepsList}
              {total > 0 && <div className="fern-rights__progress">
                {progressBar}
                <p>{t("learn.stepsDone", { completed, total })}</p>
              </div>}
              <p>{t("learn.progressNote")}</p>
              {sayCard}
              {!detailed && alt && (
                <button type="button" className="fern-rights__action" onClick={() => chooseGuide(lessonRecord)}>{t("altHelpPages.rightsOpenGuide")}</button>
              )}
              <div className="fern-rights__contact">
                {alt && !noSteward && <p><strong>{t(detailed ? "altHelpPages.rightsNeedSteward" : "altHelpPages.rightsMeetingNow")}</strong>
                  {!openStewardRequest && <> {t(detailed ? "altHelpPages.rightsNeedStewardBody" : "altHelpPages.rightsMeetingNowBody")}</>}
                </p>}
                {stewardCard("fern-rights__steward learn-steward", chooseGuide)}
                {whereToFileCardButton}
                {messageButton}
              </div>
              {detailed && alt && <p><strong>{t("altHelpPages.rightsUseful")}</strong> {t("altHelpPages.rightsUsefulBody")}</p>}
            </section>
            <section className="fern-rights__guides" aria-label={otherHeading}>
              <h2>{otherHeading}</h2>
              {!detailed && <>
                {searchField("")}
                {alt && <div className="fern-rights__filters" role="group" aria-label={t("altHelpPages.rightsProgress")}>
                  {ALT_GUIDE_FILTERS.map((key) => (
                    <button className="fern-rights__action" type="button" aria-pressed={altFilter === key} key={key} onClick={() => setAltFilter(key)}>
                      {t(`altHelpPages.rightsFilter_${key}`)} {filteredRecords.filter((item) => guideInFilter(key, doneOf(item), item.steps.length)).length}
                    </button>
                  ))}
                </div>}
              </>}
              {filtered.length ? filtered.map((item) => {
                const LessonIcon = LESSON_ICONS[item.id] || FALLBACK_ICON;
                const card = (
                  <button type="button" className="fern-rights__guide" key={item.id}
                    aria-pressed={desktop && !alt ? lessonRecord.id === item.id : undefined} onClick={() => chooseGuide(item)}>
                    <span className="fern-rights__guide-icon"><LessonIcon size={20} aria-hidden="true" /></span>
                    <span className="fern-rights__guide-copy">
                      <strong>{item.title}</strong>
                      <span>{item.description}</span>
                      {alt && <small>{rightsLessonTopicLabel(item, t)} · {t("altHelpPages.rightsStepCount", { count: item.steps.length })}</small>}
                      {!alt && desktop && <small className="fern-rights__guide-label">{rightsLessonTopicLabel(item, t)}</small>}
                    </span>
                    <ArrowUpRight className="fern-rights__guide-arrow" size={17} aria-hidden="true" />
                  </button>
                );
                return alt ? <h3 className="fern-rights__guide-heading" aria-label={item.title} key={item.id}>{card}</h3> : card;
              }) : hideGuideEmpty && !detailed ? null : <p className="fern-rights__empty">{detailed ? t("altHelpPages.rightsNoOthers") : alt
                ? <><strong>{t("altHelpPages.rightsNone")}</strong> {t("altHelpPages.rightsNoneBody")}</>
                : t("learn.noMatches")}</p>}
            </section>
          </div>
          {!detailed && <Extras className="fern-rights__extras" aria-label={alt ? t("altHelpPages.rightsMore") : undefined}>
            {miniLessons}
            {payPracticeCards}
            {payAndProofLog}
            {commonQuestions}
            {whereToFile}
            {lawLibrary}
            <div className="learn-support">{contractCard}{learningPaysCard}</div>
          </Extras>}
        </div>
      </div>
    );
  }

  // REQ-UG-ALT-PORT-MEMBER-PAGES-20261030: the alternate shell's Know
  // your rights (prototype pages/help.js /rights and /rights/:id) on the same
  // lessons, progress, script, steward requests and learning extras as the
  // classic page above. The index is the hero, the open lesson's checklist
  // beside the "Say this" card and the steward note, then every guide; a
  // guide opens as the prototype's guide page.
  if (alt) {
    const crumbsHome = { label: guideTitle, href: "/m/rights", onOpen: () => setDetailOpen(false) };
    const progressFill = (
      <div className="ug-progress" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={completed} aria-label={t("learn.progressLabel", { lesson: rightsLessonTopicLabel(lessonRecord, t) })}>
        <i style={{ width: `${pct}%` }} />
      </div>
    );
    const altSteps = (
      <div className="ug-alt-help-opts">
        {lessonRecord.steps.map((step, index) => (
          <button type="button" className={`ug-opt${done[index] ? " ug-done" : ""}`} role="checkbox" aria-checked={Boolean(done[index])} onClick={() => toggleStep(index)} key={`${lessonRecord.id}-${index}`}>
            <span className="ug-box"><Icon name="check" /></span>
            <span className="ug-alt-help-grow"><b>{step}</b></span>
          </button>
        ))}
      </div>
    );
    const walkPanel = (heading) => (
      <div className="ug-panel ug-alt-help-walk">
        <div className="ug-alt-help-head"><h2>{heading}</h2><span>{t("altHelpPages.rightsStepsDone", { completed, total })}</span></div>
        <p className="ug-alt-help-sub">{lessonRecord.description}</p>
        {progressFill}
        {altSteps}
        <p className="ug-alt-help-sub">{t("learn.progressNote")}</p>
      </div>
    );
    const altScript = (withOpen) => (
      <div className="ug-script">
        <small>{t("learn.sayThis")}</small>
        <q>{lessonRecord.script}</q>
        <div className="ug-btn-row ug-alt-help-row">
          <button className="ug-btn ug-btn-gold ug-btn-sm" type="button" onClick={copyScript}><Icon name="file" />{t("learn.copyScript")}</button>
          {withOpen ? <button className="ug-btn ug-btn-ghost ug-btn-sm" type="button" onClick={() => openLesson(lessonRecord.label)}>{t("altHelpPages.rightsOpenGuide")}</button> : null}
        </div>
        {copyFeedback}
      </div>
    );
    const altRequest = noSteward ? null : openStewardRequest ? (
      <div className="ug-alt-help-status">{requestStatus}</div>
    ) : (<>
      {/* All of it is said: what to do in the meeting now matters most. A live div loses nothing in Orca. */}
      {unreachedStewardRequest && <SpokenMessage as="div" className="ug-alt-help-status"><strong>{t("learn.requestUnreached")}</strong> {noStewardFallback}</SpokenMessage>}
      <BusyButton type="button" className="ug-btn ug-btn-dark ug-btn-sm" pending={requesting} onClick={() => runBusyWrite(busyWriteRef, "steward-request", async () => {
        setRequesting(true);
        await onRequestSteward(lessonRecord.id).catch(() => {}).finally(() => setRequesting(false));
      })}><Icon name="megaphone" />{t("learn.request")}</BusyButton>
    </>);
    // Who will see the request, and the guide on retaliation, before the request.
    const altBeforeRequest = altRequest && !openStewardRequest ? <>
      <p className="ug-alt-help-status">{t("learn.requestWhoSees")}</p>
      {retaliationNote("ug-alt-help-status")}
    </> : null;
    const messageSteward = onMessageSteward && !noSteward && (followUp ||
      <button className="ug-btn ug-btn-soft ug-btn-sm" type="button" onClick={onMessageSteward}><Icon name="msg" />{t("altHelpPages.messageSteward")}</button>);
    const extras = (
      <div className="ug-legacy ug-alt-help-extras">
        {miniLessons}
        {payPracticeCards}
        {payAndProofLog}
        {commonQuestions}
        {whereToFile}
        {lawLibrary}
        <div className="learn-support">
          {contractCard}
          {learningPaysCard}
        </div>
      </div>
    );
    const signals = (
      <div className="ug-wrap ug-legacy ug-alt-help-signals">
        <ContextualPulseSlot pulse={pulse} contextKey="rights.page" active={!managing} className="eng-pulse-slot--inset" />
        {!managing && issueSignals && <IssueSignalBanner issueSignals={issueSignals} surface="rights" variant="boost" />}
      </div>
    );

    if (managing) {
      return (
        <div className="ug-alt-help">
          {cited}
          <section className="ug-page-hero ug-alt-help-hero"><div className="ug-wrap"><HelpCrumbs onOpenHome={onOpenHome} trail={[{ ...crumbsHome, onOpen: () => onLearningSection?.("library") }, { label: t("learningContent.library.manage") }]} /></div></section>
          {signals}
          <div className="ug-wrap ug-legacy"><PageWithHelp help={editorExplainer}><LearningLearnArea {...learningContent} section="manage" onSection={onLearningSection} /></PageWithHelp></div>
        </div>
      );
    }

    if (detailOpen) {
      const others = records.filter((item) => item.id !== lessonRecord.id);
      return (
        <div className="ug-alt-help">
          {cited}
          <section className="ug-page-hero ug-alt-help-hero">
            <div className="ug-wrap">
              <HelpCrumbs onOpenHome={onOpenHome} trail={[crumbsHome, { label: rightsLessonTopicLabel(lessonRecord, t) }]} />
              <span className="ug-tag ug-t-rights">{rightsLessonTopicLabel(lessonRecord, t)} · {t("altHelpPages.rightsStepCount", { count: lessonRecord.steps.length })}</span>
              <h1 className="ug-alt-help-guide-h1">{lessonRecord.title}</h1>
              <p className="ug-lede">{lessonRecord.description}</p>
            </div>
          </section>
          {signals}
          <section className="ug-wrap ug-split ug-alt-help-split">
            <article className="ug-alt-help-stack">
              {walkPanel(t("altHelpPages.rightsSteps"))}
              {altScript(false)}
              <div className="ug-panel ug-alt-help-feedback"><b>{t("altHelpPages.rightsUseful")}</b><p>{t("altHelpPages.rightsUsefulBody")}</p></div>
            </article>
            <aside className="ug-alt-help-stack">
              <div className="ug-panel-w">
                <h3>{t("altHelpPages.rightsNeedSteward")}</h3>
                <p className="ug-alt-help-sub">{noSteward ? `${noStewardTitle} ${noStewardFallback}` : t("altHelpPages.rightsNeedStewardBody")}</p>
                {altBeforeRequest}<div className="ug-btn-row ug-alt-help-row">{altRequest}{messageSteward}{whereToFileCardButton}</div>
              </div>
              <div className="ug-panel">
                <h3>{t("altHelpPages.rightsMoreGuides")}</h3>
                {others.length ? (
                  <ul className="ug-list">
                    {others.map((item) => (
                      <li key={item.id}><button type="button" className="ug-li ug-alt-help-li" onClick={() => openLesson(item.label)}><span><b>{item.title}</b><span>{rightsLessonTopicLabel(item, t)} · {t("altHelpPages.rightsStepCount", { count: item.steps.length })}</span></span></button></li>
                    ))}
                  </ul>
                ) : <p className="ug-alt-help-sub">{t("altHelpPages.rightsNoOthers")}</p>}
              </div>
            </aside>
          </section>
        </div>
      );
    }

    const doneOf = (item) => (item.id === lessonRecord.id ? completed : completedCount(item));
    const filterCounts = Object.fromEntries(ALT_GUIDE_FILTERS.map((key) => [
      key, filteredRecords.filter((item) => guideInFilter(key, doneOf(item), item.steps.length)).length,
    ]));
    const guides = filteredRecords.filter((item) => guideInFilter(altFilter, doneOf(item), item.steps.length));
    return (
      <div className="ug-alt-help">
        {cited}
        <section className="ug-page-hero ug-alt-help-hero">
          <div className="ug-wrap">
            <HelpCrumbs onOpenHome={onOpenHome} trail={[{ label: guideTitle }]} />
            <h1>{guideTitle}</h1>
            <p className="ug-lede">{guideIntro}</p>
            <div className="ug-btn-row ug-alt-help-cta">
              <button className="ug-btn ug-btn-dark" type="button" onClick={() => openLesson(heroRecord.label)}>{heroStarted ? t("learn.continue") : t("learn.startGuide")}<span className="ug-sr">{": "}{heroRecord.title}</span></button>
              {onAssistant ? <button className="ug-btn ug-btn-soft" type="button" onClick={onAssistant}>{t("learn.contractTitle")}</button> : null}
              {checklistLink}
            </div>
          </div>
        </section>
        {signals}
        <section className="ug-wrap ug-split ug-alt-help-split">
          {walkPanel(lessonRecord.title)}
          <aside className="ug-alt-help-stack">
            {altScript(true)}
            <div className="ug-note ug-warn">
              <Icon name="megaphone" />
              <div><b>{t("altHelpPages.rightsMeetingNow")}</b> {noSteward ? `${noStewardTitle} ${noStewardFallback}` : !openStewardRequest && t("altHelpPages.rightsMeetingNowBody")}
                {altBeforeRequest}<div className="ug-btn-row ug-alt-help-row">{altRequest}{messageSteward}{whereToFileCardButton}</div>
              </div>
            </div>
          </aside>
        </section>
        <section className="ug-wrap ug-section ug-alt-help-guides">
          <div className="ug-section-head"><h2>{t("altHelpPages.rightsAllLead")}<span className="ug-accent">{t("altHelpPages.rightsAllAccent")}</span></h2></div>
          <div className="ug-toolbar">
            <label className="ug-search-in"><span className="ug-sr">{t("learn.searchLabel")}</span><Icon name="search" /><input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t("learn.searchPlaceholder")} /></label>
            <div className="ug-chips" role="group" aria-label={t("altHelpPages.rightsProgress")}>
              {ALT_GUIDE_FILTERS.map((key) => <button className="ug-chip" type="button" aria-pressed={altFilter === key} key={key} onClick={() => setAltFilter(key)}>{t(`altHelpPages.rightsFilter_${key}`)} <span className="ug-n">{filterCounts[key]}</span></button>)}
            </div>
          </div>
          <div className="ug-grid-3 ug-alt-help-grid">
            {guides.length ? guides.map((item) => (
              <article className="ug-pg ug-alt-help-guide" aria-labelledby={`ug-guide-${item.id}`} key={item.id}>
                <div className="ug-alt-help-head"><span className="ug-tag ug-t-rights">{rightsLessonTopicLabel(item, t)}</span><span>{t("altHelpPages.rightsStepCount", { count: item.steps.length })}</span></div>
                <h3 id={`ug-guide-${item.id}`}>{item.title}</h3>
                <p className="ug-alt-help-sub">{item.description}</p>
                <button type="button" className="ug-link ug-alt-help-read" onClick={() => openLesson(item.label)}>{t("learn.read")}{" "}<span className="ug-sr">{item.title}</span></button>
              </article>
            )) : hideGuideEmpty && altFilter === "all" ? null : <div className="ug-empty ug-alt-help-empty"><b>{t("altHelpPages.rightsNone")}</b>{t("altHelpPages.rightsNoneBody")}</div>}
          </div>
        </section>
        <section className="ug-wrap ug-alt-help-more" aria-label={t("altHelpPages.rightsMore")}>{extras}</section>
      </div>
    );
  }

  return (
    <div className={`screen learn-screen${desktop ? " learn-screen--desktop" : ""}`}>
      {cited}
      <ContextualPulseSlot pulse={pulse} contextKey="rights.page" active={!managing} className="eng-pulse-slot--inset" />
      {!managing && issueSignals && <IssueSignalBanner issueSignals={issueSignals} surface="rights" variant="boost" />}
      {managing
        ? <PageWithHelp help={editorExplainer}><LearningLearnArea {...learningContent} section="manage" onSection={onLearningSection} /></PageWithHelp>
        : desktop ? desktopBody : phone}
    </div>
  );
}
