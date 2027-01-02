import { useCallback, useEffect, useRef, useState } from "react";
import { useLang } from "../../lib/LanguageContext.jsx";
import { withLoadDeadline } from "../../lib/loadDeadline.js";
import { PLANE_CARD_CLASS } from "../../lib/staffPlaneStyles.js";
import { useWorkspace, workspaceHref } from "../../components/WorkspacePages.jsx";
import { quorumProgress } from "../../lib/quorumProgress.js";
import { attentionFirst, chapterPagePath, loadLocalOverview } from "./localOverview.js";
import "./advisorLocal.css";

// "Your local" on the Advisor desk's Home: every chapter, each opening its own page.

export function useLocalOverview(client, chapterId = null) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState({ phase: "loading", data: null });
  useEffect(() => {
    let current = true;
    setState({ phase: "loading", data: null });
    withLoadDeadline(() => loadLocalOverview(client, chapterId))
      .then((data) => { if (current) setState({ phase: "ready", data }); })
      .catch(() => { if (current) setState({ phase: "error", data: null }); });
    return () => { current = false; };
  }, [client, chapterId, attempt]);
  // "Try again" leaves the page once pressed, so focus goes to the title.
  const title = useRef(null);
  useEffect(() => {
    if (attempt > 0 && (!document.activeElement || document.activeElement === document.body)) title.current?.focus();
  }, [attempt, state.phase]);
  return { ...state, title, retry: useCallback(() => setAttempt((value) => value + 1), []) };
}

export function DeskLink({ path, children, ...props }) {
  const workspace = useWorkspace();
  return <a {...props} href={workspaceHref(path)} onClick={(event) => {
    if (!workspace || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    workspace.open(path);
  }}>{children}</a>;
}

// "71% of quorum", or the votes cast where the vote had no quorum target.
export function turnoutText(t, vote) {
  const quorum = quorumProgress(vote.votes, vote.quorumTarget);
  return quorum ? t("vp.turnoutPctLabel", { percent: quorum.percent }) : t("vp.turnoutVotes", { votes: vote.votes });
}

function ChapterRow({ chapter }) {
  const { t } = useLang();
  const { hasOverdueCases: overdue } = chapter;
  return <li className="advisor-local__row">
    <DeskLink className="advisor-local__name" path={chapterPagePath(chapter.id)}>{chapter.name}</DeskLink>
    <span className="advisor-local__facts">{chapter.hidden ? t("advisor.localProtected")
      : [t("advisor.localMembers", { count: chapter.memberCount }), chapter.score != null && t("advisor.localScore", { score: chapter.score }),
        chapter.latestVote && t("advisor.localTurnout", { turnout: turnoutText(t, chapter.latestVote) })].filter(Boolean).join(" · ")}</span>
    <span className="advisor-local__marks">
      {overdue && <span className="advisor-local__mark advisor-local__mark--late">{t("advisor.localOverdue")}</span>}
      {chapter.noSteward && <span className="advisor-local__mark advisor-local__mark--late">{t("advisor.localNoSteward")}</span>}
      {overdue === null && !chapter.hidden && <span className="advisor-local__mark">{t("advisor.localUnchecked")}</span>}
      {overdue === false && !chapter.noSteward && <span className="advisor-local__mark advisor-local__mark--clear">{t("ach.riskOverdueClearTitle")}</span>}
    </span>
  </li>;
}

export function AdvisorLocalCard({ client }) {
  const { t } = useLang();
  const { phase, data, retry, title } = useLocalOverview(client);
  return <section id="advisor-local" className={`${PLANE_CARD_CLASS} advisor-local`} aria-busy={phase === "loading"}>
    <h2 ref={title} tabIndex={-1}>{t("advisor.localTitle")}</h2>
    <p>{t("advisor.localHelp")}</p>
    {phase === "loading" && <p role="status">{t("advisor.localLoading")}</p>}
    {phase === "error" && <div role="alert"><p>{t("advisor.localError")}</p>
      <button type="button" className="outline-pill" onClick={retry}>{t("app.tryAgain")}</button></div>}
    {phase === "ready" && <ul className="advisor-local__chapters">
      {attentionFirst(data.chapters).map((chapter) => <ChapterRow key={chapter.id} chapter={chapter} />)}
    </ul>}
    {phase === "ready" && <p className="advisor-local__ways"><DeskLink path="/m/analytics">{t("advisor.localOpen")}</DeskLink></p>}
  </section>;
}
