import { useEffect, useId, useRef, useState } from "react";
import { loadBallotHistoryPage, loadBallotHistoryTally } from "../lib/ballotHistory.js";
import { ballotMaxSelections } from "../lib/campaignOptions.js";
import { inReaderLanguage } from "../lib/bilingualContent.js";
import { useGroupTimeZone, useGroupTimeZonesReady } from "../lib/groupTimeZones.js";
import { formatZoneInstant } from "../lib/zoneTime.js";
import "./ballotHistory.css";
import { Button } from "../components/Button.jsx";

function failureKey(error) {
  if (error?.code === "PGRST301" || error?.code === "PGRST303") return "voting.historySignIn";
  if (error?.code === "42501") return "voting.historyNotPermitted";
  return "voting.historyError";
}

// The older closed ballots Past votes no longer lists (its window is a
// receipt or a close within 14 days), paged back one year like phone demo
// Voting. Rows already in Past votes are not repeated here.
export function BallotHistory({ client, chapterId, organizationId, excludeIds, lang, t }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const zonesReady = useGroupTimeZonesReady();
  const zone = useGroupTimeZone({ chapterId, organizationId });
  const organizationZone = useGroupTimeZone({ organizationId });
  return (
    <div className="ballot-history">
      {/* The shared secondary, so the toggle reads as a button. */}
      <Button variant="secondary" size="small" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
        {t("voting.historyTitle")}
      </Button>
      <div id={id} hidden={!open}>
        {open && (zonesReady
          ? <BallotHistoryPages key={zone} client={client} zone={zone} organizationZone={organizationZone} excludeIds={excludeIds} lang={lang} t={t} />
          : <p role="status">{t("voting.historyLoading")}</p>)}
      </div>
    </div>
  );
}

function BallotHistoryPages({ client, zone, organizationZone, excludeIds, lang, t }) {
  const [nowMs] = useState(() => Date.now());
  const statusRef = useRef(null);
  const [request, setRequest] = useState({ trail: [null] });
  const [result, setResult] = useState(null);
  const current = result?.request === request && result.client === client ? result : null;

  useEffect(() => {
    const controller = new AbortController();
    loadBallotHistoryPage(client, request.trail.at(-1), nowMs, zone, controller.signal)
      .then((page) => {
        if (!controller.signal.aborted) setResult({ request, client, page });
      }, (error) => {
        if (!controller.signal.aborted) setResult({ request, client, error: failureKey(error) });
      });
    return () => controller.abort();
  }, [client, nowMs, request, zone]);

  function go(trail) {
    statusRef.current?.focus();
    setRequest({ trail });
  }
  const { trail } = request;
  const excluded = new Set(excludeIds ?? []);
  const rows = (current?.page?.rows ?? []).filter((row) => !excluded.has(row.id));
  const next = current?.page?.nextCursor;
  return (
    <div className="ballot-history__body">
      <p>{t("voting.historyHelp")}</p>
      <p ref={statusRef} tabIndex={-1} role="status">
        {current ? t("workspace.pageOrdinal", { page: trail.length }) : t("voting.historyLoading")}
      </p>
      {current?.error && <p role="alert">{t(current.error)}</p>}
      {current?.page && rows.length === 0 && (
        <p>{t(next ? "voting.historyPageEmpty" : trail.length > 1 ? "voting.historyEnd" : "voting.historyEmpty")}</p>
      )}
      {rows.length > 0 && (
        <ul>
          {rows.map((row) => (
            <BallotHistoryRow key={row.id} client={client} row={row} lang={lang} t={t} zone={row.chapter_id ? zone : organizationZone} />
          ))}
        </ul>
      )}
      {current && (trail.length > 1 || next || current.error) && (
        <div className="ballot-history__pager">
          {trail.length > 1 && <button type="button" className="voting-btn voting-btn--soft" onClick={() => go(trail.slice(0, -1))}>{t("workspace.previous")}</button>}
          {current.error && <button type="button" className="voting-btn voting-btn--soft" onClick={() => go(trail)}>{t("voting.historyRetry")}</button>}
          {next && <button type="button" className="voting-btn voting-btn--soft" onClick={() => go([...trail, next])}>{t("workspace.next")}</button>}
        </div>
      )}
    </div>
  );
}

function BallotHistoryRow({ client, row, lang, t, zone }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [tally, setTally] = useState(null);
  const title = inReaderLanguage(lang, row.title, row.title_es);

  useEffect(() => {
    if (!open || tally !== null) return undefined;
    const controller = new AbortController();
    loadBallotHistoryTally(client, row.id, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setTally({ data });
      }, () => {
        if (!controller.signal.aborted) setTally({ error: true });
      });
    return () => controller.abort();
  }, [client, open, row.id, tally]);

  const options = Array.isArray(tally?.data?.options) ? tally.data.options : null;
  const picks = options?.reduce((sum, option) => sum + (option.votes || 0), 0) ?? 0;
  // One denominator with Past votes: voters when each voter could pick
  // several options, ballots cast otherwise.
  const cast = ballotMaxSelections(row) > 1 && Number.isInteger(tally?.data?.totalVotes) && tally.data.totalVotes > 0
    ? tally.data.totalVotes
    : picks;
  return (
    <li>
      <button type="button" className="voting-btn voting-btn--soft ballot-history__row" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
        <span>{title}</span>
        <time dateTime={row.closedAt}>{formatZoneInstant(row.closedAt, lang, zone)}</time>
      </button>
      <div id={id} hidden={!open}>
        {open && tally === null && <p role="status">{t("voting.historyResultLoading")}</p>}
        {open && tally?.error && (
          <>
            <p role="alert">{t("voting.historyResultError")}</p>
            <button type="button" className="voting-btn voting-btn--soft" onClick={() => setTally(null)}>{t("voting.historyRetry")}</button>
          </>
        )}
        {open && tally?.data && !options?.length && <p>{t("voting.historyNoResult")}</p>}
        {open && options?.length > 0 && (
          <ul className="ballot-history__results">
            {options.map((option) => (
              <li key={option.optionId ?? option.id ?? option.label}>
                <span>{inReaderLanguage(lang, option.label, option.labelEs)}</span>
                <span>{t("voting.resultVotes", { votes: option.votes || 0, pct: cast > 0 ? Math.round(((option.votes || 0) / cast) * 100) : 0 })}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </li>
  );
}
