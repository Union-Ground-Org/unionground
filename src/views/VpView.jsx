import { ConfirmActionDialog } from "../components/ConfirmActionDialog.jsx";
import { quorumMark, quorumProgress, quorumProgressText } from "../lib/quorumProgress.js";
import { openOrganizationSurveys } from "../lib/voiceAvailability.js";
import { WorkspaceListPager, WorkspaceSection, WorkspaceOverview, useWorkspace, useWorkspaceTitle, workspaceHref, workspaceListRows } from "../components/WorkspacePages.jsx";
import { CalendarClock, Check, Gavel } from "lucide-react";
import { EmptyState, SectionTitle } from "../components/Primitives.jsx";
import { PlaneHeader, PlaneKpi, PlaneKpiGroup, useFernStaffHome } from "../components/PlaneHeader.jsx";
import { StaffHomeBoard } from "../features/memberHome/StaffHomeBoard.jsx";
import { StaffRoster, StaffSetupLinks } from "../components/StaffRoster.jsx";
import { PresidentInvitations } from "../components/PresidentInvitations.jsx";
import { OfficerMemberDirectory } from "../components/OfficerMemberDirectory.jsx";
import { PresidentHandshakeDocuments } from "../components/PresidentHandshakeDocuments.jsx";
import { PresidentChapterHistory } from "../components/PresidentChapterHistory.jsx";
import { PresidentOtherChapters } from "../components/PresidentOtherChapters.jsx";
import { AgreementRequestsPanel } from "../features/agreementRequests/AgreementRequestsPanel.jsx";
import { createAgreementRequestsApi } from "../features/agreementRequests/api.js";
import { OrganizationSurveysReadError, SnapshotReadError } from "../components/SnapshotReadError.jsx";
import { AutomationWorkspaceLink } from "../components/AutomationWorkspaceLink.jsx";
import { useLang } from "../lib/LanguageContext.jsx";
import { inReaderLanguage } from "../lib/bilingualContent.js";
import { useDesk } from "../lib/useDesk.js";
import { PLANE_CARD_CLASS } from "../lib/staffPlaneStyles.js";
import { ArrivalCount, ChartArrival, arriveAt } from "../components/ChartArrival.jsx";
import { formatDateWithYear } from "../lib/i18n.js";
import { formatGroupMoment } from "../lib/i18n/zonedDates.js";
import { DAY_WITH_YEAR, formatReaderDay, formatReaderMoment } from "../lib/i18n/readerMoment.js";
import { itemTimeZone, useGroupTimeZones, viewerTimeZone } from "../lib/groupTimeZones.js";
import { dateTimeFormatCore } from "../lib/i18n/format.js";
import { groupTimeZone } from "../lib/zoneTime.js";
import { formatCount } from "../lib/formatCount.js";
import { downloadEventIcs } from "../lib/ics.js";
import { captureSanitizedDiagnostic } from "../lib/deferredObservability.js";
import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { BusyButton } from "../components/BusyControls.jsx";
import { runBusyWrite } from "../lib/busyWrite.js";
import { StaffResourcesPanel } from "../components/StaffResourcesPanel.jsx";
import { PresidentDeskTrends } from "../components/staffDesk/PresidentDeskTrends.jsx";
import { usesFernLayout, WorkspaceThemeContext } from "../lib/workspaceTheme.js";
import "./fern-vp-tools.css";
import "./vpPriorities.css";
import "./vpReviewsAndAgenda.css";
import { rosterOfficeEnabled } from "../lib/chapterOfficeRoles.js";
import SpokenMessage from "../components/SpokenMessage.jsx";

// An
// agenda row leads with its date (month over day, in the group's zone), not
// the same calendar icon on every row. The full date and time stay in the row.
function AgendaDateTile({ value, lang, timeZone }) {
  const date = new Date(value);
  if (!value || Number.isNaN(date.getTime())) {
    return <span className="vp-agenda-date" aria-hidden="true"><CalendarClock size={18} /></span>;
  }
  const part = (options) => dateTimeFormatCore(lang, { ...options, timeZone: groupTimeZone(timeZone) }).format(date);
  return (
    <span className="vp-agenda-date" aria-hidden="true">
      <small>{part({ month: "short" }).replace(".", "")}</small>
      <b>{part({ day: "numeric" })}</b>
    </span>
  );
}

// VP / President — real, role-gated plane over get_vp_overview +
// get_staff_roster. Every number is a live chapter aggregate; the demo cards
// with no backing (dues, campaign percentages, org chart) were removed rather
// than faked. Attention reviews are durable, chapter-scoped leadership records.

// A focused page already names its section in the page heading above it, so
// the section keeps only its explanatory line there instead of repeating the
// same words as a second heading. Without a page heading (no workspace pages)
// the section heading stays.
function VpSectionTitle({ title, sub, pageTitle }) {
  if (pageTitle !== title) return <SectionTitle sub={sub}>{title}</SectionTitle>;
  // On its own page a section whose line would repeat the About card passes
  // no sub (Needs exec attention) and draws nothing here.
  if (!sub) return null;
  return <header className="section-title section-title--sub-only"><p>{sub}</p></header>;
}

// One row for each review: a case reviewed again after another deadline is
// listed once for each time.
function VpReviewHistory({ reviews, timeZone, unavailable, onRetry }) {
  const { t, lang } = useLang();
  const workspace = useWorkspace();
  const [end, setEnd] = useState(6);
  return (
    <section className={`${PLANE_CARD_CLASS} xus-card vp-review-history`} aria-labelledby="vp-review-history-title" style={{ marginTop: 12 }}>
      <header className="xus-cardhead">
        <div className="xus-cardhead__copy">
          <h3 id="vp-review-history-title" className="xus-cardttl">{t("admin.leadershipReviewsTitle")}</h3>
          <p className="xus-cardsub">{t("admin.leadershipReviewsSub")}</p>
        </div>
      </header>
      {unavailable && <div className="xus-cardbody"><SnapshotReadError message="admin.leadershipReviewsUnavailable" onRetry={onRetry} buttonClass="outline-pill" /></div>}
      {workspaceListRows(reviews, end, Boolean(workspace)).map((item) => (
        <div key={`${item.caseId}:${item.reviewedAt}`} className="xus-arow">
          {/* The case leads in semibold; its
              reviewer follows as muted metadata. The case is named by its reference only, never a title or topic. */}
          <p className="xus-atext vp-review__case">{t("vp.caseReference", { reference: item.caseReference })}</p>
          <p className="vp-review__meta">{[item.reviewerName ? t("admin.leadershipReviewBy", { name: item.reviewerName }) : t("admin.leadershipReviewNameUnavailable")].filter(Boolean).join(" · ")}</p>
          <time className="xus-atime" dateTime={item.reviewedAt}>
            {formatGroupMoment(item.reviewedAt, lang, timeZone) || t("operations.audit.timeUnavailable")}
          </time>
        </div>
      ))}
      <WorkspaceListPager count={reviews.length} end={end} onChange={setEnd}>
        {reviews.length > end && (
          <button type="button" className="xus-btn xus-show-more" onClick={() => setEnd(end + 6)}>
            {t("coordinator.showMore", { count: reviews.length - end })}
          </button>
        )}
      </WorkspaceListPager>
    </section>
  );
}

// get_vp_overview's priorities read member_ballots and member_surveys only, so
// an organization survey (Engagement studio) open to this viewer was missing
// and the section said "No open votes or surveys" while Voice listed one
// (BUG-UG-OPEN-SURVEY-UNREACHABLE-FROM-HOME-AND-PHONE-20261111). Add
// the viewer's own open organization surveys, once each.
export function vpPriorities(priorities, organizationSurveys, now = Date.now()) {
  const listed = Array.isArray(priorities) ? priorities : [];
  const ids = new Set(listed.map((item) => item?.id));
  const surveys = openOrganizationSurveys(organizationSurveys, now)
    .filter((item) => item?.id && !ids.has(item.id))
    .map((item) => ({ id: item.id, title: item.title, kind: "organization_survey", ...(item.closesAt ? { closesAt: item.closesAt } : {}) }));
  return [...listed, ...surveys];
}

function VpPriorityRows({ deskPriorities, organizationSurveys, organizationSurveysUnavailable, loadTitles, timeZone }) {
  const { t, lang } = useLang();
  const [titleRead, setTitleRead] = useState(null);
  const shouldRead = Boolean(loadTitles && Array.isArray(deskPriorities) && deskPriorities.some(({ kind }) => kind === "ballot" || kind === "survey"));
  useEffect(() => {
    if (!shouldRead) return undefined;
    let live = true;
    const publish = (titles) => { if (live) setTitleRead({ loadTitles, deskPriorities, titles }); };
    void Promise.resolve().then(() => loadTitles(deskPriorities)).then(publish, () => publish(null));
    return () => { live = false; };
  }, [deskPriorities, loadTitles, shouldRead]);
  const current = titleRead?.loadTitles === loadTitles && titleRead?.deskPriorities === deskPriorities ? titleRead : null;
  const priorities = vpPriorities(deskPriorities, organizationSurveys);
  if (lang === "es" && shouldRead && !current) return <p role="status">{t("app.loading")}</p>;
  if (priorities.length === 0) return organizationSurveysUnavailable ? null
    : <p style={{ margin: 0, color: "var(--muted-foreground)", fontSize: 12 }}>{t("vp.prioritiesEmpty")}</p>;
  // Each row also
  // says when it closes, so a row is never only a chip and a title.
  return priorities.map((item) => {
    const detail = current?.titles?.get(`${item.kind}:${item.id}`);
    // In the member's own zone, as the review history is.
    const closing = formatGroupMoment(item.closesAt ?? detail?.closesAt, lang, timeZone);
    return (
      <div key={item.id} className="vp-priority-row">
        <span className={`reward-chip ${item.kind === "ballot" ? "reward-chip--points" : "reward-chip--tier"}`}>
          {item.kind === "ballot" ? t("vp.kindBallot")
            : item.kind === "organization_survey" ? t("vp.kindOrganizationSurvey") : t("vp.kindSurvey")}
        </span>
        <strong className="vp-priority-row__title">
          {inReaderLanguage(lang, item.title, detail?.titleEs)}
        </strong>
        {closing && <small className="vp-priority-row__closes">{t("date.closes", { date: closing })}</small>}
      </div>
    );
  });
}

export function VpView(props) {
  const { id, organizationId, chapterId } = props.data.member;
  return <VpDesk key={JSON.stringify([id, organizationId, chapterId])} {...props} />;
}

function VpDesk({ data, api, onProfile, onAssistant, automationControl = null, invitationApi = null, directoryClient = null, handshakeClient = null, handshakeShare = null, chapterTransition = null, onRetryChapter = null, retrySnapshot = null, homeLayoutApi = null }) {
  const pageTitle = useWorkspaceTitle(null);
  const fernHome = useFernStaffHome();
  const { t, lang } = useLang();
  const zones = useGroupTimeZones()?.zones;
  const viewerZone = viewerTimeZone(zones, data.member?.chapterId);
  const workspace = useWorkspace();
  const theme = useContext(WorkspaceThemeContext);
  const section = workspace?.section;
  const fernTool = usesFernLayout(theme) && section?.startsWith("vp-")
    && section !== "vp-automation-control" ? section : undefined;
  const { desk, error, pending, load } = useDesk(api, "app.loadFailed", section, undefined, { reloadOnLanguageChange: false });
  const agreementApi = useMemo(() => createAgreementRequestsApi(handshakeClient), [handshakeClient]);
  const [reviewingId, setReviewingId] = useState("");
  // Record 8435: a synchronous write lock, refused before React commits busy.
  const busyWriteRef = useRef(new Set());
  const [reviewFailure, setReviewFailure] = useState(null);
  // "Mark reviewed" records a leadership review; it opens a confirmation that
  // says what is recorded and what does not change (APP-VP-01).
  const [confirmReview, setConfirmReview] = useState(null);
  const [attentionEnd, setAttentionEnd] = useState(6);
  // The case just marked reviewed. Its button is gone once the desk reloads
  // (the row shows a chip, or moved to the end of the list), so the saved
  // review is said in words and focus goes to the card's title.
  const [savedReview, setSavedReview] = useState(null);
  const attentionTitleRef = useRef(null);
  useEffect(() => {
    if (savedReview && (!document.activeElement || document.activeElement === document.body)) attentionTitleRef.current?.focus();
  }, [savedReview]);

  // Dates carry their year and event times their zone (APP-VP-04).
  const dateFmt = (value) => formatDateWithYear(value, lang);
  const reviewDay = (value) => formatReaderDay(value, lang, zones, viewerZone, DAY_WITH_YEAR);
  // Every event of the agenda is the open chapter's (get_vp_overview), which the answer does not repeat.
  const eventFmt = (item) => formatReaderMoment(item.startsAt, lang, viewerZone, itemTimeZone(zones, { chapterId: data.member?.chapterId, ...item })) || t("operations.audit.timeUnavailable");

  function markReviewed(item) {
    return runBusyWrite(busyWriteRef, "review", () => markReviewedNow(item));
  }

  async function markReviewedNow({ id, reference }) {
    setReviewFailure(null);
    setSavedReview(null);
    setReviewingId(id);
    try {
      await api.markReviewed(id);
      await load();
      setSavedReview({ reference });
    } catch (err) {
      // Keep driver text off the page and out of the member console. The
      // member sees translated copy; label, details and hint go through the
      // operator-only sanitized channel.
      captureSanitizedDiagnostic({
        kind: "vp_mark_reviewed_failure",
        code: err?.code ?? null,
        name: err?.name ?? null,
        label: err?.label ?? null,
        details: err?.details ?? null,
        hint: err?.hint ?? null,
      });
      let key = "vp.reviewFailed";
      if (err?.code === "42501") key = "vp.reviewNotAllowed";
      // The RPC's explicit refusal is distinct from SELECT INTO STRICT also
      // raising P0002. MemberApiError prefixes the RPC message with the action.
      else if (err?.code === "P0002" && err.message === "Leadership review: attention case not found") {
        key = "vp.reviewCaseUnavailable";
      } else if (err?.code === "55P03" ||
          (err?.code === "57014" && err.message === "Leadership review: canceling statement due to statement timeout")) {
        // These replies prove the database aborted the write.
        key = "vp.reviewSaveTimedOut";
      }
      setReviewFailure({ caseId: id, key });
    } finally {
      setReviewingId((current) => (current === id ? "" : current));
    }
  }

  const overview = desk?.overview || {};
  const stewardsMissing = overview.stewardCount === 0 || overview.unstaffed === true;
  const reviews = desk?.reviews || [];
  // attentionQueue is every overdue case, the ones not reviewed yet first. A
  // database without it sends only `attention`, the six earliest deadlines.
  const wholeQueue = Array.isArray(overview.attentionQueue);
  const attention = wholeQueue ? overview.attentionQueue : overview.attention || [];
  // That same answer counts step deadlines too. Without it
  // the desk goes by the case's own date only.
  const stepsNotCounted = !wholeQueue;
  const attentionTotal = Number.isSafeInteger(overview.attentionTotal) && overview.attentionTotal >= attention.length
    ? overview.attentionTotal
    : attention.length;
  // The newest review of each case: the rows come newest first.
  const reviewsByCase = new Map();
  for (const item of reviews) if (!reviewsByCase.has(item.caseId)) reviewsByCase.set(item.caseId, item);
  // The whole list says itself whether a review still counts: another deadline
  // of the case may have passed since it.
  const isCaseReviewed = (item) => (wholeQueue ? item.reviewed === true : reviewsByCase.has(item.id));
  const toReview = attention.filter((item) => !isCaseReviewed(item)).length;
  const attentionRows = wholeQueue ? workspaceListRows(attention, attentionEnd, Boolean(workspace)) : attention;
  const trend = overview.membershipTrend || [];
  const maxTrend = Math.max(1, ...trend.map((item) => item.count));
  const votes = overview.turnout?.totalVotes;
  const quorum = votes == null ? null : quorumProgress(votes, overview.turnout.quorumTarget);
  const lastVoteTitle = overview.turnout ? inReaderLanguage(lang, overview.turnout.title, overview.turnout.titleEs) : "";

  return (
    <div className="screen" data-fern-staff-home={fernHome ? "vp" : undefined} data-fern-vp-tool={fernTool}>
      {/* The shared 28 px serif page title every other staff desk uses, with
          the desk's line as its purpose, as Admin and Advisor do
          (UB-UG-STAFF-DESK-TITLE-TREATMENT-PER-HAT-20261106). */}
      <PlaneHeader chapterName={data.member?.chapterName} title={pageTitle || t("vp.title")} sub={t("vp.eyebrow")} initials={data.member.initials} onProfile={onProfile} onAssistant={onAssistant} />

      {/* The same inset content column every other staff desk uses (Advisor's
          .ach-body, Admin's .xus-body), so the header, stat row and section
          list line up on one width and rhythm. */}
      <div className="vp-body">
        <WorkspaceSection name="vp-automation-control">{automationControl ?? <AutomationWorkspaceLink id="vp-automation-control" />}</WorkspaceSection>

        {error && (
          <EmptyState>
            <p role="alert">{error}</p>
            <button type="button" className="outline-pill" onClick={load}>{t("app.tryAgain")}</button>
          </EmptyState>
        )}

        {/* A VP page's wait names that page
            ("Loading Campaigns & priorities…"), as the steward and admin desks'
            do; the overview keeps its own line. */}
        {!error && !desk && <p className="empty-state" role="status">{pageTitle && pageTitle !== t("vp.title") ? t("vp.loadingPage", { page: pageTitle }) : t("vp.loading")}</p>}

        {!error && desk && (
          <>
            {/* slice B4: the President's Home is this overview, and its
                cards are the President's to rearrange, as member Home's are;
                the default is the order it has always had: the numbers (with
                the no-vote line and the no-stewards note), the desk's pages,
                then the newest invitations. */}
            <WorkspaceSection name="overview"><StaffHomeBoard home="vp" api={homeLayoutApi} cards={[
              { key: "vp-home-summary", size: "wide", node: <><PlaneKpiGroup arrivalName={fernHome ? "fern-staff-home:vp" : null} label={t("vp.title")} scope={t("vp.kpiScope")}>
              {overview.memberCount != null && <PlaneKpi arrivalIndex={fernHome ? 0 : null} label={t("vp.kpiMembers")} value={overview.memberCount} tone="green" />}
              {overview.newThisYear != null && <PlaneKpi arrivalIndex={fernHome ? 1 : null} label={t("vp.kpiNewYear")} value={overview.newThisYear} tone="green" />}
              {overview.activeGrievances != null && <PlaneKpi arrivalIndex={fernHome ? 2 : null} label={t("vp.kpiChapterOpenCases")} value={overview.activeGrievances} tone="gold" />}
              {quorum
                ? <PlaneKpi arrivalIndex={fernHome ? 3 : null} label={t("vp.kpiTurnout")} value={quorum.percent} suffix={t("vp.turnoutPctOfQuorum")} sub={<>
                    {quorumProgressText(t, quorum)}
                    {fernHome && <span className="fern-staff-home__meter" aria-hidden="true">
                      <span className="fern-staff-home__meter-fill arrive-meter" style={{ width: `${quorum.bar}%` }} />
                      {quorumMark(quorum) != null && <i className="quorum-mark" style={{ left: `${quorumMark(quorum)}%` }} />}
                    </span>}
                  </>} tone="green" />
                : votes != null && <PlaneKpi arrivalIndex={fernHome ? 3 : null} label={t("vp.kpiTurnout")} value={votes} sub={lastVoteTitle} tone="green" />}
            </PlaneKpiGroup>
            {overview.turnout === null && <p>{t("vp.noVote")}</p>}
            {votes == null && lastVoteTitle && <p>{lastVoteTitle}</p>}
            {stewardsMissing && <div className="ach-note" role="status"><strong>{t("ach.riskNoStewardsTitle")}</strong><p>{t("advisor.riskNoStewards")}</p><p><StaffSetupLinks viewerRole="vp" roles={data.roles} /></p></div>}</> },
              /* W2B: the Desk pages card ends with the Union Ground resources
                 the President can open (StaffResourcesPanel). */
              { key: "vp-home-pages", size: "wide", node: <>
                <WorkspaceOverview />
                <StaffResourcesPanel configuration={data?.organizationConfiguration} onOpenPage={workspace ? (path, viewKey) => workspace.open(path, viewKey) : null} />
              </> },
              { key: "vp-home-invitations", size: "wide", node: <PresidentInvitations api={invitationApi} /> },
            ]} /></WorkspaceSection>

            <WorkspaceSection name="vp-trend"><section id="vp-trend" className="message-section role-section-target" tabIndex="-1">
              <VpSectionTitle title={t("vp.trendTitle")} sub={t("vp.trendSub")} pageTitle={pageTitle} />
              <article className={`${PLANE_CARD_CLASS} vp-trend-card`}>
                {/* The section title names this chart; no lone icon heads it. */}
                {/* A chapter with no members this President may count has no
                    series; say so instead of drawing an empty chart. */}
                {trend.some((item) => item.count > 0) ? (
                  <ChartArrival
                    name="vp:trend"
                    className="vp-trend-chart"
                    role="img"
                    aria-label={t("vp.trendChartLabel", { series: trend.map((item) => `${item.year}: ${item.count}`).join(", ") })}
                  >
                    {trend.map((item, index) => (
                      <div className="vp-trend-chart__column" key={item.year}>
                        <strong><ArrivalCount value={item.count} index={index} /></strong>
                        <span
                          className={index === trend.length - 1 ? "is-current arrive-y" : "arrive-y"}
                          style={arriveAt(index, { height: `${fernTool && item.count === 0 ? 0 : Math.max(8, Math.round((item.count / maxTrend) * 112))}px` })}
                        />
                        <small>{item.year}</small>
                      </div>
                    ))}
                  </ChartArrival>
                ) : <p className="empty-state" role="status">{t("vp.trendNoMembers")}</p>}
                {/* The chart's plain sentence. The series counts
                    today's members only, so the step to the latest year is who
                    joined in it, never growth since the year before. */}
                {trend.length > 1 && trend.some((item) => item.count > 0) && (() => {
                  const latest = trend[trend.length - 1];
                  const previous = trend[trend.length - 2];
                  return <p className="vp-trend-takeaway">{t("vp.trendTakeaway", { count: formatCount(latest.count, lang), year: latest.year, joined: formatCount(latest.count - previous.count, lang) })}</p>;
                })()}
              </article>
              {/* part b: cases, votes and members by week, month or year. */}
              {api?.loadTrends ? <PresidentDeskTrends loadTrends={api.loadTrends} /> : null}
            </section></WorkspaceSection>

            <WorkspaceSection name="vp-attention"><section id="vp-attention" className="message-section role-section-target" tabIndex="-1">
              <VpSectionTitle title={t("vp.attentionTitle")} sub={pageTitle === t("vp.attentionTitle") ? null : t("vp.attentionSub")} pageTitle={pageTitle} />
              <article className={`${PLANE_CARD_CLASS} vp-attention-card`} style={{ padding: 16, marginTop: 12 }}>
                {/* The card says what it lists, with the
                    gavel beside the words instead of alone where a title belongs. */}
                {/* The count and case references only.
                    attentionTotal counts every overdue case. */}
                {attention.length > 0 && <h2 className="vp-attention-card__title" ref={attentionTitleRef} tabIndex="-1">
                  <Gavel className="vp-attention-card__icon" size={16} color="var(--terra)" aria-hidden="true" />
                  {t("vp.attentionCount", { count: attentionTotal })}
                </h2>}
                {attentionTotal > attention.length && attention.length > 0 && <p className="vp-attention-card__more">{t("vp.attentionShown", { shown: formatCount(attention.length, lang), rest: formatCount(attentionTotal - attention.length, lang) })}</p>}
                {wholeQueue && attention.length > 0 && <p className="vp-attention-card__more">{toReview > 0 ? t("vp.attentionToReview", { count: formatCount(toReview, lang) }) : t("vp.attentionAllReviewed")}</p>}
                <SpokenMessage className="vp-attention-card__saved">{savedReview ? t("vp.attentionReviewSaved", { reference: savedReview.reference }) : null}</SpokenMessage>
                {attention.length === 0 && <p style={{ margin: "10px 0 0", color: "var(--muted-foreground)", fontSize: 12 }}>{overview.activeGrievances === 0 ? t("vp.attentionNoCases") : stepsNotCounted ? `${t("desk.ownDateClear")} ${t("desk.stepsNotCounted")}` : t("vp.attentionEmpty")}</p>}
                {stepsNotCounted && attention.length > 0 && <p style={{ margin: "4px 0 0", color: "var(--muted-foreground)", fontSize: 13 }}>{t("desk.stepsNotCounted")}</p>}
                <div style={{ marginTop: 6, display: "flex", flexDirection: "column" }}>
                  {/* #7682: the RPC step stays locale-neutral. Canonical Step N
                      and Intake use the shared workflow labels; an
                      organization-authored step name is shown as stored. */}
                  {attentionRows.map((item) => {
                    const review = reviewsByCase.get(item.id);
                    const isReviewed = isCaseReviewed(item);
                    return (
                      <div key={item.id} className="vp-attention-row" data-attention-case={item.id} style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 10, flexWrap: "wrap", padding: fernTool ? 12 : "10px 0", borderTop: "1px solid var(--track)" }}>
                        <div style={{ minWidth: 0, flex: "1 1 200px" }}>
                          {/* The case at 14 px, its details and reviewer at 13 px (were 12.5, 11.5 and 11). */}
                          <strong style={{ fontFamily: "var(--display)", fontSize: 14, color: isReviewed ? "var(--muted-foreground)" : "var(--foreground)" }}>{t("vp.caseReference", { reference: item.reference })}</strong>
                          <p style={{ margin: "4px 0 0", color: "var(--muted-foreground)", fontSize: 13, lineHeight: 1.4 }}>
                            {t("mcases.due", { date: dateFmt(`${item.deadline}T12:00:00`) })}
                          </p>
                          <p className="vp-attention-row__ask" style={{ margin: "4px 0 0", color: "var(--muted-foreground)", fontSize: 13, lineHeight: 1.4 }}>{t("vp.attentionAsk")}</p>
                          {review && isReviewed && <p style={{ margin: "4px 0 0", color: "var(--green)", fontSize: 13 }}>{review.reviewerName ? t("vp.reviewedBy", { name: review.reviewerName, date: reviewDay(review.reviewedAt) }) : [t("admin.leadershipReviewNameUnavailable"), reviewDay(review.reviewedAt)].join(" · ")}</p>}
                          {review && !isReviewed && <p style={{ margin: "4px 0 0", color: "var(--muted-foreground)", fontSize: 13 }}>{t("vp.reviewedBeforeDeadline", { date: reviewDay(review.reviewedAt) })}</p>}
                          {reviewFailure?.caseId === item.id && (
                            <p role="alert" style={{ margin: "6px 0 0", color: "var(--danger)", fontSize: 12 }}>{t(reviewFailure.key)}</p>
                          )}
                        </div>
                        {/* A reviewed case shows a done chip, not a
                            greyed button that reads as unavailable. */}
                        {isReviewed ? <span className="xus-chip xus-chip--on vp-reviewed-chip"><Check size={14} aria-hidden="true" />{t("vp.reviewed")}</span> : (
                          <BusyButton type="button" className="outline-pill" style={{ minHeight: 44, padding: "6px 12px", fontSize: 12, flex: "0 0 auto" }} pending={Boolean(reviewingId)} onClick={() => setConfirmReview(item)}>
                            {reviewingId === item.id ? t("vp.reviewing") : t("vp.markReviewed")}
                          </BusyButton>
                        )}
                      </div>
                    );
                  })}
                </div>
                {wholeQueue && <WorkspaceListPager count={attention.length} end={attentionEnd} onChange={setAttentionEnd} label={t("vp.attentionPages")}>
                  {attention.length > attentionEnd && (
                    <button type="button" className="xus-btn xus-show-more" onClick={() => setAttentionEnd(attentionEnd + 6)}>
                      {t("coordinator.showMore", { count: attention.length - attentionEnd })}
                    </button>
                  )}
                </WorkspaceListPager>}
              </article>
              {!pending && (reviews.length > 0 || desk.reviewsUnavailable) && <VpReviewHistory reviews={reviews} timeZone={data.member.timeZone} unavailable={desk.reviewsUnavailable === true} onRetry={load} />}
            </section></WorkspaceSection>

            <WorkspaceSection name="vp-leadership"><section id="vp-leadership" className="message-section role-section-target" tabIndex="-1">
              <VpSectionTitle title={t("vp.rosterTitle")} sub={t(desk.rosterFallback ? "vp.rosterSubFallback" : "vp.rosterSub")} pageTitle={pageTitle} />
              {desk.rosterUnavailable ? <EmptyState>
                <SnapshotReadError message="vp.rosterLoadFailed" onRetry={load} buttonClass="outline-pill" />
              </EmptyState> : <StaffRoster roster={desk.roster} />}
              {stewardsMissing && <p className="ach-note"><StaffSetupLinks viewerRole="vp" roles={data.roles} /></p>}
            </section></WorkspaceSection>

            <WorkspaceSection name="vp-priorities"><section id="vp-priorities" className="message-section role-section-target" tabIndex="-1">
              <VpSectionTitle title={t("vp.prioritiesTitle")} sub={t("vp.prioritiesSub")} pageTitle={pageTitle} />
              <div className={PLANE_CARD_CLASS} style={{ marginTop: 12, padding: 16, display: "flex", flexDirection: "column", gap: 12 }}>
                <a className="xus-btn xus-btn--go" href={workspaceHref("/m/campaigns")} style={{ alignSelf: "flex-start", minHeight: 48 }}>{t("voting.runBallotAction")}</a>
                {data.organizationSurveysUnavailable && <OrganizationSurveysReadError retrySnapshot={retrySnapshot} />}
                <VpPriorityRows deskPriorities={overview.priorities} organizationSurveys={data.organizationSurveys}
                  organizationSurveysUnavailable={data.organizationSurveysUnavailable} loadTitles={api.loadPriorityTitles} timeZone={data.member.timeZone} />
              </div>
            </section></WorkspaceSection>

            {confirmReview && <ConfirmActionDialog
              eyebrow={t("vp.attentionTitle")}
              title={t("vp.reviewConfirmTitle", { reference: confirmReview.reference })}
              effects={[t("vp.reviewEffectRecord"), t("vp.reviewEffectCase")]}
              affected={t("vp.reviewAffected")}
              undo={t("vp.reviewUndo")}
              confirmLabel={t("vp.markReviewed")}
              onClose={() => setConfirmReview(null)}
              onConfirm={() => { const item = confirmReview; setConfirmReview(null); void markReviewed(item); }}
            />}
            <WorkspaceSection name="vp-events"><section id="vp-events" className="message-section role-section-target" tabIndex="-1">
              <VpSectionTitle title={t("vp.agendaTitle")} sub={t("vp.agendaSub")} pageTitle={pageTitle} />
              <div style={{ display: "flex", flexDirection: "column", gap: 12, marginTop: 12 }}>
                {(overview.upcomingEvents || []).length === 0 && <EmptyState><p>{t("vp.agendaEmpty")}</p></EmptyState>}
                {(overview.upcomingEvents || []).map((item) => (
                  <article key={item.id} className={`${PLANE_CARD_CLASS} vp-agenda-card`} style={{ padding: 16, display: "flex", gap: 12, alignItems: "flex-start", flexWrap: "wrap" }}>
                    <AgendaDateTile value={item.startsAt} lang={lang} timeZone={viewerZone} />
                    <div style={{ flex: "1 1 180px", minWidth: 0 }}>
                      <strong style={{ display: "block", fontFamily: "var(--display)", fontSize: 14 }}>{item.title}</strong>
                      <small style={{ display: "block", marginTop: 2, color: "var(--muted-foreground)", fontSize: 11.5 }}>{eventFmt(item)} · {item.location}</small>
                      <p className="vp-agenda-card__summary" style={{ margin: "6px 0 0", color: "var(--muted-foreground)", fontSize: 11.5, lineHeight: 1.4 }}>{item.summary}</p>
                    </div>
                    <button type="button" className="outline-pill" style={{ minHeight: 44, padding: "8px 14px", fontSize: 12, flex: "0 0 auto" }} onClick={() => downloadEventIcs(item)}>
                      {t("events.addToCalendar")}
                    </button>
                  </article>
                ))}
              </div>
            </section></WorkspaceSection>

            {section === "vp-other-chapters" && <PresidentOtherChapters onOpenPage={workspace ? (path, viewKey) => workspace.open(path, viewKey) : null} />}

            {section === "vp-history" && <PresidentChapterHistory client={directoryClient} member={data.member}
              transition={chapterTransition} onRetryChapter={onRetryChapter} />}

            {/* The chapter's member directory and its CSV export through the
                President's office (REQ-UG-OFFICER-MEMBER-ROSTER-AND-EXPORT-20261030). */}
            <WorkspaceSection name="vp-member-directory"><OfficerMemberDirectory client={directoryClient} sectionName="vp-member-directory" rosterOffice={rosterOfficeEnabled(data?.organizationConfiguration)} /></WorkspaceSection>

            {/* Invitations for a chapter or organization-wide President; renders
                nothing unless the database lists a chapter this President may
                invite into. Also its own page, /m/vp/invitations. */}
            <WorkspaceSection name="vp-invitations"><PresidentInvitations api={invitationApi} /></WorkspaceSection>

            {/* Sharing a chapter document into an active handshake with another
                chapter or office, through the Admin card the President may use
                too. Mounted only on its own page, /m/vp/handshake-documents. */}
            {section === "vp-handshake-documents" && <PresidentHandshakeDocuments client={handshakeClient} share={handshakeShare} chapterTransition={chapterTransition} onRetryChapter={onRetryChapter} />}
            {/* The President asks to start an agreement with another local; the Admin approves. */}
            {section === "vp-handshake-documents" && <AgreementRequestsPanel api={agreementApi} mode="president" />}
          </>
        )}
      </div>
    </div>
  );
}
