import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { quorumMark, quorumProgress, quorumProgressText } from "../lib/quorumProgress.js";
import { WorkspaceCardTitle, WorkspaceSection, WorkspaceOverview, useWorkspace, useWorkspaceTitle } from "../components/WorkspacePages.jsx";
import { EmptyState } from "../components/Primitives.jsx";
import { PlaneHeader, useFernStaffHome } from "../components/PlaneHeader.jsx";
import { StaffHomeBoard } from "../features/memberHome/StaffHomeBoard.jsx";
import { DeskTrendsFigures } from "../components/staffDesk/DeskTrendsFigures.jsx";
import { StaffRoster, StaffSetupLinks } from "../components/StaffRoster.jsx";
import { ChapterAppointmentsPanel } from "../components/ChapterAppointmentsPanel.jsx";
import { useLang } from "../lib/LanguageContext.jsx";
import { inReaderLanguage } from "../lib/bilingualContent.js";
import { countKey } from "../lib/i18n.js";
import { useDesk } from "../lib/useDesk.js";
import { advisorOverviewOnly } from "../lib/deskPrefetch.js";
import { PLANE_CARD_CLASS } from "../lib/staffPlaneStyles.js";
import { usesFernLayout, WorkspaceThemeContext } from "../lib/workspaceTheme.js";
import { ChartArrival } from "../components/ChartArrival.jsx";
import { AdvisorLocalCard, AdvisorRoles } from "../features/advisorLocal/AdvisorLocal.jsx";
import { AdvisorChapterPage } from "../features/advisorLocal/AdvisorChapterPage.jsx";
import { AdvisorRisksCard, AdvisorWorkloadCard } from "../features/advisorLocal/AdvisorChapterCards.jsx";
import { advisorInvitations } from "../features/advisorLocal/advisorChapters.js";
import { pickedChapter } from "../features/advisorLocal/localOverview.js";
import { PresidentInvitations } from "../components/PresidentInvitations.jsx";
import "./fern-advisor-tools.css";

// Chapter advisor — real, role-gated plane over get_advisor_overview +
// get_workload_stats + get_staff_roster. Read-only analytics by design. The
// demo fictions (multi-chapter portfolio, dues, mobilization phases, org
// chart, coverage units, "Act"/"Recruit" toasts) had no backing in the
// single-chapter schema and were removed rather than faked.
//
// Wave 2e restyles the plane to the prototype's Chapter 360 screen. Its
// remaining fictions went the same way as the first set: the health score and
// its chip, the scored "health drivers" (the real anonymized workload
// categories take that slot), the 12-week engagement trend, the coaching log,
// the seats-vacant chip, the full-roster link and the two header buttons all
// describe data this schema does not have.

export function AdvisorView(props) {
  const { id, organizationId, chapterId } = props.data.member;
  const { t, lang } = useLang();
  const section = useWorkspace()?.section;
  const fern = usesFernLayout(useContext(WorkspaceThemeContext));
  // Both Advisor pages stay inside the worn hat's reach. An
  // organization-wide Advisor reaches every chapter, a chapter Advisor the
  // selected chapter.
  const organizationWide = (props.data.member.organizationRoles || []).includes("advisor");
  const scope = useMemo(() => ({ organizationWide, chapterId }), [organizationWide, chapterId]);
  // An organization-wide Advisor works in several chapters on these pages.
  const oneChapter = organizationWide ? null : props.data.member.chapterName;
  const baseInvitationApi = props.invitationApi;
  const invitationApi = useMemo(() => (baseInvitationApi?.load
    ? { ...baseInvitationApi, load: async (options) => advisorInvitations(await baseInvitationApi.load(options), scope) }
    : baseInvitationApi), [baseInvitationApi, scope]);
  // The chapter an address of Your local names (?chapter=). It opens
  // that chapter's page, or picks it on the two pages below; the person's
  // selected chapter does not change.
  const named = organizationWide ? pickedChapter() : null;
  // Give and remove Steward, Grievance
  // coordinator and Advisor in the chapters this Advisor reaches.
  if (section === "advisor-roles") {
    return <div className="screen" data-fern-advisor-tool={fern ? section : undefined}><AdvisorRoles key={JSON.stringify([id, organizationId, chapterId, lang])} client={props.accessClient} selfId={id} lang={lang} scope={scope} initialChapter={named} chapterName={oneChapter} /></div>;
  }
  // Invite people into the chapters this
  // Advisor manages, as a Member or starting in one of the Advisor's roles.
  if (section === "advisor-invite") {
    return <div className="screen" data-fern-advisor-tool={fern ? section : undefined}><PlaneHeader chapterName={oneChapter} title={t("advisor.inviteTitle")} />
      <PresidentInvitations key={JSON.stringify([id, organizationId, chapterId])} api={invitationApi} mode="advisor" initialChapterId={named || ""} /></div>;
  }
  if (named && props.localClient && (!section || section === "overview")) {
    return <AdvisorChapterPage key={JSON.stringify([id, organizationId, named, lang])} client={props.localClient} chapterId={named}
      ownChapterName={props.data.member.chapterName} loadSettlements={props.api?.loadSettlementSummary} workloadConfiguration={props.data?.workload?.configuration} />;
  }
  return <AdvisorVisit key={JSON.stringify([id, organizationId, chapterId, lang])} {...props} />;
}

function AdvisorVisit(props) {
  const section = useWorkspace()?.section;
  const { api } = props;
  const [visit, setVisit] = useState({ api, reader: 0, fullReady: false });
  if (visit.api !== api) {
    // A new session-bound API must not inherit the old reader or its result.
    setVisit({ api, reader: visit.reader + 1, fullReady: false });
  }
  const markFullReady = useCallback(() => {
    setVisit((current) => ({ ...current, fullReady: true }));
  }, []);
  // Direct narrow entry (including leaving a pending or failed full read)
  // still has its own lightweight reader. Once the full desk has loaded,
  // keep that reader and its result on the narrow pages too.
  const overviewOnly = advisorOverviewOnly(section) && !visit.fullReady;
  return <AdvisorDesk key={`${visit.reader}:${overviewOnly}`} {...props} overviewOnly={overviewOnly} onFullReady={markFullReady} />;
}

function AdvisorDesk({ data, api, onNotice, onProfile, onAssistant, overviewOnly, onFullReady, homeLayoutApi = null, localClient = null }) {
  const pageTitle = useWorkspaceTitle(null);
  const fernHome = useFernStaffHome();
  const { t, lang } = useLang();
  const workspace = useWorkspace();
  const theme = useContext(WorkspaceThemeContext);
  const fernTool = usesFernLayout(theme) && workspace?.section.startsWith("advisor-")
    ? workspace.section : undefined;
  const deskApi = useMemo(() => overviewOnly ? { loadDesk: () => api.loadDesk({ overviewOnly: true }) } : api, [api, overviewOnly]);
  const { desk, error, pending, load } = useDesk(deskApi, "app.loadFailed", workspace?.section);
  const fullReady = !overviewOnly && !pending && !error && Boolean(desk?.overview);
  useLayoutEffect(() => {
    if (fullReady) onFullReady();
  }, [fullReady, onFullReady]);

  const overview = desk?.overview || {};
  const workload = desk?.workload;
  const quorum = quorumProgress(overview.turnout?.totalVotes, overview.turnout?.quorumTarget);
  const atRisk = overview.atRisk || {};
  const overdueCases = atRisk.overdueCases ?? 0;
  // Without this mark the read counts by the case's own date only, so
  // the card must not say that every deadline is met.
  const stepsNotCounted = atRisk.countsStepDeadlines === true ? null : t("desk.stepsNotCounted");
  const stewardsMissing = overview.stewardCount === 0 || Boolean(atRisk.unstaffed);
  // An organization-wide Advisor manages every chapter, but these pages
  // read the selected one, so "No overdue cases" must not pass for the local.
  // Figures show under the chapter the period read counted, and the
  // sentence about other chapters shows only when the local has more than one.
  const organizationWide = (data.member?.organizationRoles || []).includes("advisor");
  // The pages below name the chapter their own read counted, once it says so.
  const counted = overview.chapterId && overview.chapterName ? overview : null;
  const chapterName = organizationWide ? counted?.chapterName ?? data.member?.chapterName : null;
  // An overview read that does not say whether there are others still names the
  // chapter, and claims nothing about the rest of the local.
  const oneChapterPage = chapterName && overview.hasOtherChapters !== false && workspace && workspace.section !== "overview"
    ? t(overview.hasOtherChapters === true ? "advisor.oneChapterPage" : "advisor.oneChapterPageNamed", { chapter: chapterName }) : null;
  const refreshedRef = useRef(null);
  const selectedChapterId = data.member?.chapterId || null;
  const resyncChapter = useCallback((payload) => {
    const counted = typeof payload?.chapterId === "string" && payload.chapterId.trim() ? payload.chapterId : null;
    if (!payload || !counted || !selectedChapterId || counted === selectedChapterId) return;
    if (refreshedRef.current === payload) return;
    refreshedRef.current = payload;
    api?.refreshMemberships?.(payload.unit);
  }, [api, selectedChapterId]);
  // Home reads them again for its figures; the other pages do it for their own read.
  const besideHome = Boolean(workspace && workspace.section !== "overview");
  useEffect(() => { if (besideHome) resyncChapter(counted); }, [besideHome, counted, resyncChapter]);
  // The desk opens again after a re-read, on the period the person had chosen.
  const [firstUnit] = useState(() => api?.rereadUnit?.current ?? null);
  useEffect(() => { if (api?.rereadUnit) api.rereadUnit.current = null; }, [api]);
  const trendsScope = useCallback((shaped) => {
    const chapter = shaped?.chapterName;
    if (!chapter) return t("advisor.kpiScope");
    return t(organizationWide && shaped.hasOtherChapters === true ? "advisor.kpiScopeOneChapter" : "advisor.kpiScopeNamedChapter", { chapter });
  }, [organizationWide, t]);

  return (
    <div className="screen" data-fern-staff-home={fernHome ? "advisor" : undefined} data-fern-advisor-tool={fernTool}>
      <PlaneHeader chapterName={data.member?.chapterName} title={pageTitle || t("advisor.title")} sub={oneChapterPage}>
        {onAssistant && (
          <button className="icon-button phead__btn--assistant" type="button" aria-label={t("header.assistant")} title={t("header.assistant")} onClick={onAssistant}>
            <span aria-hidden="true">✦</span>
          </button>
        )}
        <button className="avatar" type="button" aria-label={`${data.member.initials} ${t("header.profile")}`} onClick={onProfile}>{data.member.initials}</button>
      </PlaneHeader>

      <div className="ach-body">
        {error && (
          <EmptyState>
            <p>{error}</p>
            <button type="button" className="outline-pill" onClick={load}>{t("app.tryAgain")}</button>
          </EmptyState>
        )}

        {!error && !desk && <p className="empty-state" role="status">{t("advisor.loading")}</p>}

        {!error && desk && (
          <>
            {/* slice B4: the advisor's Home is this overview, and its
                cards are the advisor's to rearrange, as member Home's are; the
                default is the order it has always had. Its
                summary card is the desk's figures, their change since the last
                week, month or year, and their trends, from its period read,
                floored on the server. */}
            <WorkspaceSection name="overview"><StaffHomeBoard home="advisor" api={homeLayoutApi} cards={[
              // Every chapter of the local,
              // from the organization analytics read, for an organization-wide Advisor.
              ...(localClient && (data.member?.organizationRoles || []).includes("advisor")
                ? [{ key: "advisor-home-local", size: "wide", node: <AdvisorLocalCard client={localClient} /> }]
                : []),
              { key: "advisor-home-summary", size: "wide", node: <>
                <DeskTrendsFigures name="advisor-desk" scope={trendsScope} firstUnit={firstUnit} onPayload={resyncChapter} loadTrends={api?.loadTrends} labels={{
                  membersCovered: t("advisor.kpiCoveragePeople"), openGrievances: t("advisor.kpiOpenCases"),
                  resolvedGrievances: t("advisor.kpiResolved"), resolutionRate: t("advisor.kpiResolution"), stewardCount: t("advisor.kpiStewards"),
                }} restrictedNote={(count) => t(countKey("advisor.restrictedCounted", count), { count })} />
                {stewardsMissing ? <StaffSetupLinks viewerRole="advisor" roles={data.roles} /> : null}
              </> },
              { key: "advisor-home-pages", size: "wide", node: <WorkspaceOverview /> },
            ]} /></WorkspaceSection>

            <div className="ach-split">
              <div className="ach-col">
                <WorkspaceSection name="advisor-workload"><AdvisorWorkloadCard workload={workload} configuration={data?.workload?.configuration} tool={Boolean(fernTool)} /></WorkspaceSection>

                <WorkspaceSection name="advisor-turnout"><article id="advisor-turnout" className={`${PLANE_CARD_CLASS} ach-card ach-turnout role-section-target`} tabIndex="-1">
                  <WorkspaceCardTitle className="ach-card__title">{t("advisor.turnoutTitle")}</WorkspaceCardTitle>
                  <p className="ach-card__sub">{t("advisor.turnoutSub")}</p>
                  <div className="ach-turnout__ballot">{(overview.turnout && inReaderLanguage(lang, overview.turnout.title, overview.turnout.titleEs)) || t("vp.noVote")}</div>
                  {overview.turnout && (
                    <div className="ach-turnout__row">
                      <span className="ach-turnout__label">{quorum
                        ? quorumProgressText(t, quorum)
                        : t("vp.turnoutVotes", { votes: overview.turnout.totalVotes ?? 0 })}</span>
                      {/* No quorum target on the ballot → no percentage exists; a
                          full bar would visually assert 100% turnout (VpView makes
                          the same call with a numberless StatCard). */}
                      {/* The bar is capped at full; the figure beside it is
                          not, so 828 of 602 reads as 138% of quorum. */}
                      {quorum && (
                        <>
                          <ChartArrival name="advisor:turnout" className="ach-track" aria-hidden="true"><span className="arrive-meter" style={{ width: `${quorum.bar}%` }} />{quorumMark(quorum) != null && <i className="quorum-mark" style={{ left: `${quorumMark(quorum)}%` }} />}</ChartArrival>
                          <strong className="ach-turnout__pct">{t("vp.turnoutPctLabel", { percent: quorum.percent })}</strong>
                        </>
                      )}
                    </div>
                  )}
                </article></WorkspaceSection>
              </div>

              <div className="ach-col">
                <WorkspaceSection name="advisor-risks"><AdvisorRisksCard overdueCases={overdueCases} stepsNotCounted={stepsNotCounted} stewardsMissing={stewardsMissing} stewardSetup={<StaffSetupLinks viewerRole="advisor" roles={data.roles} />} /></WorkspaceSection>
              </div>
            </div>

            <WorkspaceSection name="advisor-leadership"><section id="advisor-leadership" className="ach-roster-wrap role-section-target" tabIndex="-1" aria-label={t("vp.rosterTitle")}>
              <div className="ach-roster-head">
                <WorkspaceCardTitle className="ach-roster-head__title">{t("vp.rosterTitle")}</WorkspaceCardTitle>
                <p className="ach-roster-head__sub">{t(desk.rosterFallback ? "vp.rosterSubFallback" : "vp.rosterSub")}</p>
              </div>
              <StaffRoster roster={desk.roster} />
              {stewardsMissing && <p className="ach-note"><StaffSetupLinks viewerRole="advisor" roles={data.roles} /></p>}
            </section></WorkspaceSection>
            <WorkspaceSection name="advisor-appointments"><ChapterAppointmentsPanel api={api} onNotice={onNotice} chapterId={data.member?.chapterId} /></WorkspaceSection>
          </>
        )}
      </div>
    </div>
  );
}
