import { PlaneHeader } from "../../components/PlaneHeader.jsx";
import { useLang } from "../../lib/LanguageContext.jsx";
import { formatCalendarDay } from "../../lib/i18n/zonedDates.js";
import { PLANE_CARD_CLASS } from "../../lib/staffPlaneStyles.js";
import { AdvisorRisksCard, AdvisorWorkloadCard } from "./AdvisorChapterCards.jsx";
import { quorumProgress, quorumProgressText } from "../../lib/quorumProgress.js";
import { DeskLink, turnoutText, useLocalOverview } from "./AdvisorLocalCard.jsx";

// The latest closed vote, never its title, a choice or an open vote.
function TurnoutTile({ vote }) {
  const { t, lang } = useLang();
  const quorum = vote && quorumProgress(vote.votes, vote.quorumTarget);
  return <div className="ach-tile">
    <div className="ach-tile__label">{t("advisor.turnoutTitle")}</div>
    <div className="ach-tile__value">{vote ? turnoutText(t, vote) : "—"}</div>
    {!vote && <p className="advisor-local__when">{t("vp.noVote")}</p>}
    {quorum && <p className="advisor-local__when">{quorumProgressText(t, quorum)}</p>}
    {vote?.closedOn && <p className="advisor-local__when">{t("advisor.chapterVoteClosed", { date: formatCalendarDay(vote.closedOn, lang) })}</p>}
    {vote?.wholeUnion && <p className="advisor-local__when">{t("advisor.chapterVoteWhole")}</p>}
  </div>;
}

// One chapter of the local, opened from "Your local". No case,
// member or number of overdue cases, and nothing is selected: the person's own chapter, votes and notices stay as they
// were.
export function AdvisorChapterPage({ client, chapterId, ownChapterName, workloadConfiguration }) {
  const { t, lang } = useLang();
  const { phase, data, retry, title } = useLocalOverview(client, chapterId);
  const chapter = data?.chapters.find((row) => row.id === chapterId) ?? null;
  const failed = phase === "error" || (phase === "ready" && !chapter);
  const query = `?chapter=${encodeURIComponent(chapterId)}`;
  return <div className="screen" data-fern-advisor-tool="advisor-chapter">
    <PlaneHeader eyebrow={t("advisor.localTitle")} title={chapter?.name ?? t("advisor.chapterTitle")}
      sub={chapter ? t("advisor.chapterSub", { chapter: ownChapterName || "—" }) : null} />
    <section className="ach-body" ref={title} tabIndex={-1} aria-label={chapter?.name ?? t("advisor.chapterTitle")}>
      <p className="advisor-local__back"><DeskLink path="/m/advisor">{t("advisor.chapterBack")}</DeskLink></p>
      {phase === "loading" && <p className="empty-state" role="status">{t("advisor.loading")}</p>}
      {failed && <div role="alert"><p>{t("advisor.chapterError")}</p>
        <button type="button" className="outline-pill" onClick={retry}>{t("app.tryAgain")}</button></div>}
      {chapter && <>
        <section className={`${PLANE_CARD_CLASS} ach-card`} aria-label={t("advisor.chapterFigures")}>
          {chapter.hidden ? <p className="ach-note">{t("advisor.chapterHidden")}</p> : <div className="ach-tiles advisor-local__tiles">
            <div className="ach-tile">
              <div className="ach-tile__label">{t("advisor.chapterMembers")}</div>
              <div className="ach-tile__value">{chapter.memberCount}</div>
            </div>
            <div className="ach-tile">
              <div className="ach-tile__label">{t("advisor.chapterScore")}</div>
              <div className="ach-tile__value">{chapter.score ?? "—"}</div>
              <p className="advisor-local__when">{chapter.measuredOn
                ? t("advisor.chapterMeasured", { date: formatCalendarDay(chapter.measuredOn, lang) }) : t("advisor.chapterNotMeasured")}</p>
            </div>
            <TurnoutTile vote={chapter.latestVote} />
          </div>}
          <p className="advisor-local__ways">
            <DeskLink path={`/m/advisor/roles${query}`}>{t("advisor.chapterRoles")}</DeskLink>
            <DeskLink path={`/m/advisor/invite${query}`}>{t("advisor.chapterInvite")}</DeskLink>
          </p>
        </section>
        <div className="ach-split">
          <div className="ach-col"><AdvisorRisksCard overdueCases={chapter.hasOverdueCases} overdueHidden={chapter.hidden} stewardsMissing={chapter.noSteward} /></div>
          <div className="ach-col"><AdvisorWorkloadCard workload={data.workload} configuration={workloadConfiguration} tool /></div>
        </div>
      </>}
    </section>
  </div>;
}
