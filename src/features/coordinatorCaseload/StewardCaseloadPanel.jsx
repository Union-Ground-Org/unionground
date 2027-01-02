import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { countKey } from "../../lib/i18n.js";
import { caseloadAverageText, summarizeStewardCaseloads } from "../../lib/stewardCaseload.js";
import SpokenMessage from "../../components/SpokenMessage.jsx";

// The Coordinator desk's caseload panel. Open and overdue cases per
// steward in the coordinator's chapter, the chapter's average, and a mark on
// stewards well above it. A steward opens their open cases; a case opens the
// desk's own Case assignment form (renderAssignment), so a reassignment uses
// assign_member_case and records the updated-case access exactly as it does
// from the case itself. The counts come only from the coordinator's own queue
// read (src/lib/stewardCaseload.js), so a case they cannot see is not counted.
// deskCases: the desk's own active case rows when they are every active case of
// the queue (no further page to read); the panel then counts those and reads
// nothing more. Without them it walks the queue through api.loadCaseload.
// The queue holds every chapter the coordinator covers. The panel counts
// one chapter at a time, the open one first; another one that has cases in the
// queue can be chosen. A chapter only a shared case comes from is not offered:
// its other cases are not the coordinator's, so an average would mislead.
export function StewardCaseloadPanel({ api, chapterId: openChapterId, chapterName = "", t, lang = "en", renderAssignment, deskCases = null }) {
  const headingId = useId();
  const [covered, setCovered] = useState([]);
  const [chosenChapter, setChosenChapter] = useState(null);
  const fromDesk = Array.isArray(deskCases);
  const [fetched, setFetched] = useState({ status: "loading" });
  const [roster, setRoster] = useState({ status: "loading" });
  const [reloadKey, setReloadKey] = useState(0);
  const [openSteward, setOpenSteward] = useState(null);
  const [reassigning, setReassigning] = useState(null);
  const caseRead = useRef(0);
  const rosterRead = useRef(0);

  useEffect(() => {
    let live = true;
    setCovered([]);
    if (!api.loadCoordinatorChapters) return undefined;
    Promise.resolve().then(() => api.loadCoordinatorChapters())
      .then((places) => { if (live) setCovered(Array.isArray(places) ? places : []); })
      .catch(() => {}); // swallow-ok: the open chapter's counts stay, and nothing says that they are all.
    return () => { live = false; };
  }, [api, openChapterId]);

  useEffect(() => {
    const current = ++caseRead.current;
    if (fromDesk) return undefined;
    setFetched((previous) => (previous.status === "ready" ? { ...previous, refreshing: true } : { status: "loading" }));
    Promise.resolve().then(api.loadCaseload)
      .then((caseload) => { if (current === caseRead.current) setFetched({ status: "ready", ...caseload }); })
      .catch(() => { if (current === caseRead.current) setFetched({ status: "error" }); });
    return () => { caseRead.current += 1; };
  }, [api, openChapterId, reloadKey, fromDesk]);

  const source = fromDesk ? { status: "ready", cases: deskCases, capped: false, overdueUnavailable: false } : fetched;
  const chapters = useMemo(() => {
    const listed = new Set((source.cases ?? []).map((item) => item.chapterId));
    const others = covered.filter((place) => place.id !== openChapterId && listed.has(place.id));
    return others.length ? [{ id: openChapterId, name: covered.find((place) => place.id === openChapterId)?.name || chapterName || openChapterId }, ...others] : [];
  }, [covered, source.cases, openChapterId, chapterName]);
  const chapterId = chapters.some((place) => place.id === chosenChapter) ? chosenChapter : openChapterId;

  useEffect(() => {
    const current = ++rosterRead.current;
    // The chapter's own roster, never the organization list (capped at 200).
    const read = chapterId === openChapterId ? api.loadStaffCandidates && (() => api.loadStaffCandidates({ chapterOnly: true }))
      : () => api.loadChapterStewards(chapterId);
    if (!read) { setRoster({ status: "ready", chapterId, staff: [], failed: false }); return undefined; }
    setRoster((previous) => (previous.status === "ready" && previous.chapterId === chapterId ? previous : { status: "loading" }));
    Promise.resolve().then(read)
      .then((staff) => { if (current === rosterRead.current) setRoster({ status: "ready", chapterId, staff: Array.isArray(staff) ? staff : [], failed: false }); })
      // A failed roster read is stated (rosterFailed); the counts still show.
      .catch(() => { if (current === rosterRead.current) setRoster({ status: "ready", chapterId, staff: [], failed: true }); });
    return () => { rosterRead.current += 1; };
  }, [api, chapterId, openChapterId, reloadKey]);

  const state = source.status !== "ready" ? source
    : roster.status !== "ready" || roster.chapterId !== chapterId ? { status: "loading" }
      : { ...source, staff: roster.staff, rosterFailed: roster.failed };
  const summary = useMemo(() => (state.status === "ready"
    ? summarizeStewardCaseloads({ cases: state.cases, stewards: state.staff, chapterId })
    : null), [state.status, state.cases, state.staff, chapterId]);
  const casesById = useMemo(() => new Map((state.status === "ready" ? state.cases : []).map((item) => [item.id, item])), [state.status, state.cases]);
  const reload = useCallback(() => setReloadKey((key) => key + 1), []);
  // The assignment form's caseload line reads these full-chapter counts.
  const assignmentCounts = useMemo(() => ({
    counts: new Map((summary?.rows ?? []).map((row) => [row.userId, { open: row.open, overdue: state.overdueUnavailable ? 0 : row.overdue }])),
    partial: Boolean(state.capped),
  }), [summary, state.overdueUnavailable, state.capped]);

  // Drawn in every state of the panel, so a choice keeps its focus while the next chapter loads.
  const picker = chapters.length > 0 && (
    <label className="gq-caseload__chapter">{t("caseList.filterChapter")}
      <select value={chapterId} onChange={(event) => { setChosenChapter(event.target.value); setOpenSteward(null); setReassigning(null); }}>
        {chapters.map((place) => <option key={place.id} value={place.id}>{place.name || place.id}</option>)}
      </select>
    </label>
  );
  if (state.status === "loading") return <Shell headingId={headingId} t={t} picker={picker}><p className="gq-card__sub" role="status">{t("coordinator.caseloadLoading")}</p></Shell>;
  if (state.status === "error") {
    return <Shell headingId={headingId} t={t} picker={picker}>
      <p className="gq-card__sub" role="alert">{t("coordinator.caseloadLoadError")}</p>
      <button type="button" className="gq-caseload__action" onClick={reload}>{t("app.tryAgain")}</button>
    </Shell>;
  }
  const locale = lang === "es" ? "es-US" : "en-US";
  const overdueShown = !state.overdueUnavailable;
  const reassignItem = reassigning ? casesById.get(reassigning) ?? null : null;
  const nameOf = (row) => row.name || t("coordinator.caseloadUnnamedSteward");
  return (
    <Shell headingId={headingId} t={t} picker={picker}>
      <p className="gq-card__sub">
        {summary.rows.length
          ? t("coordinator.caseloadAverage", { average: caseloadAverageText(summary.average, locale) })
          : t("coordinator.caseloadNoStewards")}
        {summary.unassigned > 0 && ` ${t(countKey("coordinator.caseloadUnassigned", summary.unassigned), { count: summary.unassigned })}`}
      </p>
      {summary.rows.length > 0 && (
        <ul className="gq-caseload" aria-labelledby={headingId}>
          {summary.rows.map((row) => {
            const expanded = openSteward === row.userId;
            const listId = `${headingId}-${row.userId}`;
            const open = t(countKey("coordinator.caseloadOpen", row.open), { count: row.open });
            const overdue = overdueShown && row.overdue > 0 ? t("coordinator.caseloadOverdue", { count: row.overdue }) : "";
            const high = row.aboveAverage ? t("coordinator.caseloadAboveAverage") : "";
            return (
              <li key={row.userId} className={row.aboveAverage ? "gq-caseload__row gq-caseload__row--high" : "gq-caseload__row"}>
                {row.open === 0 ? (
                  // Nothing to open: a plain row, never a disabled button.
                  <div className="gq-caseload__steward gq-caseload__steward--empty">
                    <span className="gq-caseload__name">{nameOf(row)}</span>{" "}
                    <span className="gq-caseload__figures"><span>{open}</span></span>
                  </div>
                ) : (
                  // Let the button's visible text serve as its accessible name
                  // so voice control and axe WCAG 2.5.3 match verbatim; the
                  // flex containers ignore whitespace text nodes visually.
                  <button type="button" className="gq-caseload__steward" aria-expanded={expanded} aria-controls={listId}
                    onClick={() => setOpenSteward(expanded ? null : row.userId)}>
                    <span className="gq-caseload__name">{nameOf(row)}</span>{" "}
                    <span className="gq-caseload__figures">
                      <span>{open}</span>
                      {overdue && <>{" "}<span className="gq-caseload__overdue">{overdue}</span></>}
                      {high && <>{" "}<span className="gq-card__chip">{high}</span></>}
                    </span>
                  </button>
                )}
                {expanded && (
                  <ul id={listId} className="gq-caseload__cases">
                    {row.caseIds.map((caseId) => {
                      const item = casesById.get(caseId);
                      if (!item) return null;
                      const label = [item.reference, item.title].filter(Boolean).join(" — ") || t("coordinator.caseloadCase");
                      return (
                        <li key={caseId}>
                          <span>{label}{overdueShown && item.overdue && <small className="gq-caseload__overdue"> {t("coordinator.caseloadCaseOverdue")}</small>}</span>
                          {renderAssignment && <button type="button" className="gq-caseload__action" aria-pressed={reassigning === caseId}
                            aria-label={t("coordinator.caseloadReassignCase", { case: label })}
                            onClick={() => setReassigning(reassigning === caseId ? null : caseId)}>
                            {t("coordinator.caseloadReassign")}
                          </button>}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {renderAssignment && reassignItem && (
        <div className="gq-caseload__assign" data-case-id={reassignItem.id}>
          {renderAssignment(reassignItem, reload, assignmentCounts)}
          <button type="button" className="gq-caseload__action" onClick={() => setReassigning(null)}>{t("coordinator.caseloadCloseReassign")}</button>
        </div>
      )}
      {reassigning && !reassignItem && <SpokenMessage className="gq-card__sub">{t("coordinator.caseloadCaseGone")}</SpokenMessage>}
      <p className="gq-card__sub">{t("coordinator.caseloadScope")}</p>
      {/* They come with the same read, and of several lines at once Orca says one. */}
      {(state.capped || state.overdueUnavailable || state.rosterFailed) && <SpokenMessage as="div">
        {state.capped && <p className="gq-card__sub">{t("coordinator.caseloadCapped", { count: state.cases.length.toLocaleString(locale) })}</p>}
        {state.overdueUnavailable && <p className="gq-card__sub">{t("coordinator.caseloadOverdueUnavailable")}</p>}
        {state.rosterFailed && <p className="gq-card__sub">{t("coordinator.caseloadRosterUnavailable")}</p>}
      </SpokenMessage>}
      {state.refreshing && <p className="gq-card__sub" role="status">{t("coordinator.caseloadRefreshing")}</p>}
    </Shell>
  );
}

function Shell({ headingId, t, picker, children }) {
  return (
    <section id="coordinator-caseload" className="gq-card role-section-target" tabIndex="-1" aria-labelledby={headingId} data-reactive-depth="panel">
      <header className="gq-card__head"><h2 id={headingId} className="gq-card__title">{t("coordinator.caseloadTitle")}</h2></header>
      {picker}
      {children}
    </section>
  );
}
