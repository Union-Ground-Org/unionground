import { useCallback, useEffect, useRef, useState } from "react";
import { inReaderLanguage } from "../../lib/bilingualContent.js";
import { publishedRoundResults } from "../../lib/pollRoundResults.js";

// The earlier rounds of a poll, folded under its newest round. The published results are read each time the member
// opens the fold (src/lib/pollRoundResults.js). A round named in the page's
// ?survey= link opens the fold, so the link still lands on it.
export function EarlierPollRounds({ rounds, lang, t, resultsClient = null, openId = null, className = "voting-pulse__rounds" }) {
  const linked = openId != null && (rounds ?? []).some((round) => round.id === openId);
  const [open, setOpen] = useState(linked);
  const [state, setState] = useState({ status: "idle", results: null });
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const ids = (rounds ?? []).map((round) => round.id).join("\u0000");
  const attempt = useRef(0);
  const load = useCallback(() => {
    if (!resultsClient) return;
    const mine = ++attempt.current;
    setState({ status: "loading", results: null });
    publishedRoundResults(resultsClient, ids.split("\u0000")).then(
      (results) => { if (live.current && mine === attempt.current) setState({ status: "ready", results }); },
      () => { if (live.current && mine === attempt.current) setState({ status: "failed", results: null }); },
    );
  }, [resultsClient, ids]);
  // Each opening reads afresh and a closed fold forgets what it showed: the
  // server applies the current privacy minimum on every read.
  useEffect(() => {
    if (open) load();
    else { attempt.current += 1; setState({ status: "idle", results: null }); }
  }, [open, load]);
  if (!rounds?.length) return null;
  return (
    <details className={className} open={open || undefined} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>{t("voting.earlierRounds", { count: rounds.length })}</summary>
      {state.status === "loading" && <p role="status">{t("voting.pollResultsLoading")}</p>}
      {state.status === "failed" && <p role="alert">
        {t("voting.pollResultsLoadError")}{" "}
        <button type="button" className="voting-btn voting-btn--soft" onClick={load}>{t("voting.historyRetry")}</button>
      </p>}
      <ul>
        {rounds.map((round) => {
          const published = state.status === "ready" ? state.results.get(round.id) : undefined;
          return (
            <li key={round.id} id={`survey-${round.id}`}>
              <span className="voting-pulse__round-meta">{round.meta}</span>
              {published === null && <p className="voting-pulse__round-note">{t("voting.earlierRoundNotPublished")}</p>}
              {published && (
                <ul className="voting-pulse__round-results" aria-label={t("voting.earlierRoundResults")}>
                  {(published.options ?? []).map((option) => (
                    <li key={option.optionId}>
                      <span>{inReaderLanguage(lang, option.label, option.labelEs)}</span>{" "}
                      <span>{t(option.votes === 1 ? "voting.pollResultResponse" : "voting.pollResultResponses", { count: Number(option.votes ?? 0).toLocaleString(lang) })}</span>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
    </details>
  );
}
