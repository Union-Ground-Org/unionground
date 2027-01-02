import { useEffect, useId, useRef, useState } from "react";
import { inReaderLanguage } from "../lib/bilingualContent.js";
import { SHELL_LOAD_DEADLINE_MS, withLoadDeadline } from "../lib/loadDeadline.js";
import "./ballotHistory.css";
import { Button } from "../components/Button.jsx";
import { formatZoneInstant, groupTimeZone } from "../lib/zoneTime.js";

const PAGE_SIZE = 20;

export function PublishedPulseResults({ client, lang, t, pollById }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <div className="ballot-history">
      {/* The shared secondary, so the toggle reads as a button. */}
      <Button variant="secondary" size="small" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
        {t("voting.publishedPollResults")}
      </Button>
      <div id={id} hidden={!open}>
        {open && <PublishedPulseResultPages client={client} lang={lang} t={t} pollById={pollById} />}
      </div>
    </div>
  );
}

function PublishedPulseResultPages({ client, lang, t, pollById }) {
  const statusRef = useRef(null);
  const [request, setRequest] = useState({ trail: [null] });
  const [result, setResult] = useState(null);
  const current = result?.request === request && result.client === client ? result : null;

  useEffect(() => {
    const controller = new AbortController();
    const cursor = request.trail.at(-1);
    async function load() {
      try {
        const query = client.rpc("get_member_campaign_pulse_results", {
          p_before_published_at: cursor?.publishedAt ?? null,
          p_before_survey_id: cursor?.surveyId ?? null,
        });
        const { data, error } = await withLoadDeadline(query.abortSignal(controller.signal), SHELL_LOAD_DEADLINE_MS);
        // A web deploy can reach a database before this RPC is installed.
        if (error?.code === "PGRST202") {
          if (!controller.signal.aborted) setResult({ client, request, rows: [] });
          return;
        }
        if (error || !Array.isArray(data)) throw error ?? new Error("Poll results response unavailable");
        if (!controller.signal.aborted) setResult({
          client, request, rows: data.slice(0, PAGE_SIZE),
          next: data.length > PAGE_SIZE ? data[PAGE_SIZE - 1] : null,
        });
      } catch {
        if (!controller.signal.aborted) setResult({ client, request, failed: true });
      }
    }
    void load();
    return () => controller.abort();
  }, [client, request]);

  const { trail } = request;
  function go(trail) {
    statusRef.current?.focus();
    setRequest({ trail });
  }

  return (
    <div className="ballot-history__body">
      <p ref={statusRef} tabIndex={-1} role="status">
        {current ? t("workspace.pageOrdinal", { page: trail.length }) : t("voting.pollResultsLoading")}
      </p>
      {current?.failed && <p role="alert">{t("voting.pollResultsLoadError")}</p>}
      {current?.rows?.length === 0 && <p>{t(trail.length > 1 ? "voting.pollResultsPageEmpty" : "voting.pollResultsEmpty")}</p>}
      {current?.rows?.length > 0 && (
        <ul>
          {groupPublishedRounds(current.rows, lang).map(({ lead, earlier }) => (
            <li key={lead.surveyId}>
              <details>
                <summary>{inReaderLanguage(lang, lead.title, lead.titleEs)}</summary>
                <ResultOptions row={lead} lang={lang} t={t} />
                {/* Item 3 A: earlier rounds of the same poll on this page fold under the newest. */}
                {earlier.length > 0 && (
                  <details className="ballot-history__rounds">
                    <summary>{t("voting.earlierRounds", { count: earlier.length })}</summary>
                    <ul>
                      {earlier.map((row) => {
                        // Reuse the member's own localized closing
                        // label. Older rounds outside that list retain the
                        // publication label supplied by the results read.
                        const poll = pollById?.get(row.surveyId);
                        return (
                        <li key={row.surveyId}>
                          <span>{poll ? poll.meta : t("voting.roundPublished", { date: formatZoneInstant(row.publishedAt, lang, groupTimeZone()) ?? "" })}</span>
                          <ResultOptions row={row} lang={lang} t={t} />
                        </li>
                        );
                      })}
                    </ul>
                  </details>
                )}
              </details>
            </li>
          ))}
        </ul>
      )}
      {current && (trail.length > 1 || current.failed || current.next) && (
        <div className="ballot-history__pager">
          {trail.length > 1 && <button type="button" className="voting-btn voting-btn--soft" onClick={() => go(trail.slice(0, -1))}>{t("workspace.previous")}</button>}
          {current.failed && <button type="button" className="voting-btn voting-btn--soft" onClick={() => go(trail)}>{t("voting.historyRetry")}</button>}
          {current.next && <button type="button" className="voting-btn voting-btn--soft" onClick={() => go([...trail, current.next])}>{t("workspace.next")}</button>}
        </div>
      )}
    </div>
  );
}

function ResultOptions({ row, lang, t }) {
  return (
    <ul className="ballot-history__results">
      {(row.options ?? []).map((option) => (
        <li key={option.optionId}>
          <span>{inReaderLanguage(lang, option.label, option.labelEs)}</span>
          <span>{t(option.votes === 1 ? "voting.pollResultResponse" : "voting.pollResultResponses", { count: option.votes.toLocaleString(lang) })}</span>
        </li>
      ))}
    </ul>
  );
}

// Item 3 A: one entry per poll title on each page the server
// returns (newest publication first), its earlier published rounds under it.
// The server's paging and access rules are unchanged.
function groupPublishedRounds(rows, lang) {
  const groups = new Map();
  for (const row of rows) {
    const key = String(inReaderLanguage(lang, row.title, row.titleEs) ?? "").normalize("NFC").trim().replace(/\s+/gu, " ").toLocaleLowerCase();
    const slot = key || `\u0000${row.surveyId}`;
    if (groups.has(slot)) groups.get(slot).earlier.push(row);
    else groups.set(slot, { lead: row, earlier: [] });
  }
  return [...groups.values()];
}
