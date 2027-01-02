import { useCallback, useEffect, useId, useRef, useState } from "react";
import { BusyButton } from "../../components/BusyControls.jsx";
import { Field } from "../../components/Field.jsx";
import { countKey } from "../../lib/i18n.js";
import { formatCount } from "../../lib/formatCount.js";
import { useKeptAgain, useKeptNames } from "../../lib/keptDrafts.jsx";
import { useLang } from "../../lib/LanguageContext.jsx";
import { useGroupTimeZone } from "../../lib/groupTimeZones.js";
import { useZoneCalendarDay } from "../../lib/useLocalCalendarDay.js";
import { useStickySideLayout } from "../../lib/stickySideLayout.js";
import { deadlineDayText } from "../../lib/caseNextDeadline.js";
import { zoneDay, zoneLabel } from "../../lib/zoneTime.js";
import { WORKPLACE_ISSUE_STATUSES, workplaceIssueOpenRefusalKey } from "./api.js";
import { WorkplaceIssueDetail, WorkplaceIssueStatusChip, workplaceIssueWorksite } from "./WorkplaceIssueDetail.jsx";
import { WorkplaceIssueForm } from "./WorkplaceIssueForm.jsx";
import "../../lib/i18n/features/workplaceIssueRefusalsStrings.js";
import "../../lib/i18n/features/workplaceIssuesStrings.js";
import "./workplaceIssues.css";

// The chapter's workplace issues on their own page under
// Chapter. Status chips carry the true count of each status and a worksite
// select narrows the list; both live in the address, as does the open issue,
// so a link opens the same view. The list pages with Show more. The side
// column logs a new issue; it stays beside the list even when it is taller
// than the window, so the page opens on the list and never on the form. A
// failed read is never an empty list: it says why and offers Try again, and a
// refused read says what refused it.

const ELSEWHERE = "elsewhere";
// Issues whose worksite was removed later. A worksite's own id is a uuid.
const NO_WORKSITE = "none";

export function readWorkplaceIssueAddress(search = globalThis.location?.search ?? "") {
  const params = new URLSearchParams(search);
  const status = params.get("status");
  return {
    status: WORKPLACE_ISSUE_STATUSES.includes(status) ? status : "",
    worksite: params.get("worksite") ?? "",
    // The task link written by slice 1 names the issue as workplaceIssue.
    issueId: params.get("issue") ?? params.get("workplaceIssue") ?? "",
  };
}

export function workplaceIssueAddress({ status, worksite, issueId }) {
  const params = new URLSearchParams();
  if (status) params.set("status", status);
  if (worksite) params.set("worksite", worksite);
  if (issueId) params.set("issue", issueId);
  const text = params.toString();
  return text ? `?${text}` : "";
}

function writeAddress(view) {
  const location = globalThis.location;
  if (!location || !globalThis.history?.replaceState) return;
  const next = `${location.pathname}${workplaceIssueAddress(view)}${location.hash ?? ""}`;
  if (next !== `${location.pathname}${location.search}${location.hash ?? ""}`) globalThis.history.replaceState(globalThis.history.state, "", next);
}

export function WorkplaceIssuesPage({ api, chapterId, searchMembers = null, onCounts = null, onOpenCase = null, onOpenTask = null, initialView = null }) {
  const { t, lang } = useLang();
  const zone = useGroupTimeZone({ chapterId });
  const now = useZoneCalendarDay(zone);
  const today = zoneDay(now, zone);
  const zoneName = zoneLabel(now, zone) ?? zone;
  // Words left on an issue by a menu press open that issue again.
  const waiting = useKeptNames("issue:").map((name) => name.split(":")[1]).find((id) => id !== "new") ?? "";
  const [view, setView] = useState(() => {
    const asked = initialView ?? readWorkplaceIssueAddress();
    return asked.issueId ? asked : { ...asked, issueId: waiting };
  });
  const [list, setList] = useState({ status: "loading", issues: [], counts: null, worksites: [], nextBefore: null, refusal: null });
  const [more, setMore] = useState({ busy: false, failed: false });
  const generation = useRef(0);
  const sideRef = useStickySideLayout(".workplace-issues__side", { tall: "beside" });
  const ids = { heading: useId() };

  useEffect(() => { writeAddress(view); }, [view]);

  const filters = useCallback(() => ({
    chapterId,
    statuses: view.status ? [view.status] : null,
    worksiteUnitId: view.worksite && view.worksite !== ELSEWHERE && view.worksite !== NO_WORKSITE ? view.worksite : null,
    worksiteOther: view.worksite === ELSEWHERE,
    worksiteNone: view.worksite === NO_WORKSITE,
  }), [chapterId, view.status, view.worksite]);

  const load = useCallback(async () => {
    if (!api?.list || !chapterId) return;
    const ticket = ++generation.current;
    setList((current) => ({ ...current, status: "loading", refusal: null }));
    setMore({ busy: false, failed: false });
    try {
      const page = await api.list(filters());
      if (ticket !== generation.current) return;
      setList({ status: "ready", issues: page.issues, counts: page.counts, worksites: page.worksites, nextBefore: page.nextBefore, refusal: null });
      // The counts follow the worksite filter; the rail pill takes only the chapter's whole count.
      if (!view.worksite) onCounts?.(page.counts);
    } catch (error) {
      if (ticket !== generation.current) return;
      const refusal = workplaceIssueOpenRefusalKey(error);
      // A refused read shows no rows; a failed one keeps none either, and says so.
      setList((current) => ({ ...current, status: refusal ? "refused" : "failed", issues: [], nextBefore: null, refusal }));
    }
  }, [api, chapterId, filters, onCounts, view.worksite]);

  useEffect(() => { void load(); }, [load]);
  useKeptAgain("issue:", () => load());

  async function loadMore() {
    if (!list.nextBefore || more.busy) return;
    const ticket = generation.current;
    setMore({ busy: true, failed: false });
    try {
      const page = await api.list({ ...filters(), before: list.nextBefore });
      if (ticket !== generation.current) return;
      setList((current) => ({
        ...current, counts: page.counts,
        issues: [...current.issues, ...page.issues.filter((row) => !current.issues.some((seen) => seen.id === row.id))],
        nextBefore: page.nextBefore,
      }));
      setMore({ busy: false, failed: false });
    } catch {
      if (ticket === generation.current) setMore({ busy: false, failed: true });
    }
  }

  const setStatus = (status) => setView((current) => ({ ...current, status }));
  const setWorksite = (worksite) => setView((current) => ({ ...current, worksite }));
  const openIssue = (issueId) => setView((current) => ({ ...current, issueId }));
  const changed = () => { void load(); };

  if (!api?.list || !chapterId) return null;
  const counts = list.counts;
  const total = counts ? counts.open + counts.in_progress + counts.closed : null;
  const chip = (value, label, count) => (
    <button key={value || "all"} type="button" className={`cwk-btn ${view.status === value ? "cwk-btn--green" : "cwk-btn--ghost"}`} aria-pressed={view.status === value} onClick={() => setStatus(value)}>
      {Number.isInteger(count) ? t("workplaceIssues.filter.countLabel", { label, count: formatCount(count, lang) }) : label}
    </button>
  );
  const filtered = Boolean(view.status || view.worksite);

  const side = (
    <aside className="workplace-issues__side cwk-panel">
      <WorkplaceIssueForm api={api} chapterId={chapterId} worksites={list.worksites} worksitesKnown={list.status === "ready"} today={today} zoneName={zoneName}
        searchMembers={searchMembers} onSaved={(issue) => { changed(); if (issue?.id) openIssue(issue.id); }} />
    </aside>
  );

  return (
    <section className="workplace-issues" aria-labelledby={ids.heading}>
      <h2 id={ids.heading} className="visually-hidden">{t("workplaceIssues.title")}</h2>
      <p className="cwk-note">{t("workplaceIssues.sub")}</p>
      <div className="workplace-issues__layout" ref={sideRef} data-sticky-side-layout="">
        <div className="workplace-issues__main cwk-panel">
          {view.issueId ? (
            <WorkplaceIssueDetail key={view.issueId} api={api} issueId={view.issueId} zone={zone} worksites={list.worksites} worksitesKnown={list.status === "ready"} today={today} zoneName={zoneName}
              searchMembers={searchMembers} onBack={() => openIssue("")} onChanged={changed} onOpenCase={onOpenCase} onOpenTask={onOpenTask} />
          ) : <>
            <div className="cwk-toolbar workplace-issues__filters" role="group" aria-label={t("workplaceIssues.filter.status")}>
              {chip("", t("workplaceIssues.filter.all"), total)}
              {WORKPLACE_ISSUE_STATUSES.map((status) => chip(status, t(`workplaceIssues.status.${status}`), counts?.[status]))}
            </div>
            {(list.worksites.length > 0 || view.worksite) && (
              <Field className="workplace-issues__worksite" label={t("workplaceIssues.filter.worksite")}>
                <select value={view.worksite} onChange={(event) => setWorksite(event.target.value)}>
                  <option value="">{t("workplaceIssues.filter.anyWorksite")}</option>
                  {list.worksites.map((site) => <option key={site.id} value={site.id}>{site.name}</option>)}
                  {filters().worksiteUnitId && !list.worksites.some((site) => site.id === view.worksite) && <option value={view.worksite}>{t("workplaceIssues.filter.unlisted")}</option>}
                  <option value={ELSEWHERE}>{t("workplaceIssues.filter.elsewhere")}</option>
                  <option value={NO_WORKSITE}>{t("workplaceIssues.worksiteNone")}</option>
                </select>
              </Field>
            )}
            {list.status === "loading" && list.issues.length === 0 && <p role="status">{t("workplaceIssues.loading")}</p>}
            {list.status === "refused" && <p role="alert">{t(list.refusal)}</p>}
            {list.status === "failed" && (
              <div>
                <p role="alert">{t("workplaceIssues.loadFailed")}</p>
                <button type="button" className="cwk-btn cwk-btn--ghost" onClick={() => void load()}>{t("workplaceIssues.retryLoad")}</button>
              </div>
            )}
            {list.status === "ready" && list.issues.length === 0 && <p>{t(filtered ? "workplaceIssues.emptyFiltered" : "workplaceIssues.empty")}</p>}
            {list.issues.length > 0 && (
              <ul className="workplace-issues__list">
                {list.issues.map((issue) => (
                  <li key={issue.id}>
                    <button type="button" className="workplace-issues__row" onClick={() => openIssue(issue.id)}>
                      <span className="workplace-issues__row-title">{issue.title}</span>
                      <WorkplaceIssueStatusChip status={issue.status} />
                      <span className="workplace-issues__row-meta">
                        {workplaceIssueWorksite(issue, t)}
                        {" · "}{t("workplaceIssues.raised", { date: deadlineDayText(issue.raisedOn, lang, { year: true }) })}
                        {" · "}{Number(issue.membersCount ?? 0) > 0
                          ? t(countKey("workplaceIssues.membersCount", Number(issue.membersCount)), { count: formatCount(Number(issue.membersCount), lang) })
                          : t("workplaceIssues.noMembers")}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {list.nextBefore && list.status === "ready" && (
              <BusyButton type="button" className="cwk-btn cwk-btn--ghost" pending={more.busy} onClick={() => void loadMore()}>{t("workplaceIssues.loadMore")}</BusyButton>
            )}
            {more.failed && <p role="alert">{t("workplaceIssues.loadMoreFailed")}</p>}
          </>}
        </div>
        {list.status !== "refused" && side}
      </div>
    </section>
  );
}
