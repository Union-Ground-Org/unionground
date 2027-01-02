import { useLayoutEffect, useRef } from "react";
import { t as translate } from "../../../lib/i18n.js";
import { formatGroupMoment } from "../../../lib/i18n/zonedDates.js";
import { useViewerTimeZone } from "../../../lib/groupTimeZones.js";
import "./accessHistory.css";

const RANGES = [
  { value: 30, labelKey: "accessHistory.range30" },
  { value: 90, labelKey: "accessHistory.range90" },
  { value: 365, labelKey: "accessHistory.range365" },
];

// What staff can see without an entry. An item goes when its place starts to
// record (contactLog, requests, forms:; exports:).
const NOT_RECORDED = ["summary", "contactLog", "requests", "forms", "exports"];

export function AccessHistory({
  lang = "en",
  presentation,
  rangeDays = 90,
  onRangeChange,
  onRetry,
}) {
  const viewerZone = useViewerTimeZone();
  const events = presentation?.events || [];
  const state = presentation?.state || "loading";
  const pageHeading = useRef(null);
  const retryFocus = useRef({ wasRetry: false, restoreHeading: false });

  // Record focus BEFORE React unmounts the retry-only button. The effect below
  // runs after that unmount, when document.activeElement has already fallen
  // back to <body>, so it can no longer tell where focus came from. Restoring
  // unconditionally would steal focus from whatever the reader was on when the
  // retry state cleared for some other reason.
  if (retryFocus.current.wasRetry && state !== "retry" && !retryFocus.current.restoreHeading) {
    const active = typeof document === "undefined" ? null : document.activeElement;
    retryFocus.current.restoreHeading = Boolean(active?.closest?.("[data-access-history-retry]"));
  }
  if (state === "retry") retryFocus.current.restoreHeading = false;
  retryFocus.current.wasRetry = state === "retry";

  useLayoutEffect(() => {
    if (!retryFocus.current.restoreHeading) return;
    retryFocus.current.restoreHeading = false;
    pageHeading.current?.focus();
  }, [state]);

  return (
    <section className="access-history" aria-labelledby="access-history-title" aria-busy={state === "loading" || undefined}>
      <header className="access-history__heading">
        <h1 id="access-history-title" ref={pageHeading} tabIndex="-1">{translate(lang, "accessHistory.title")}</h1>
        {/* The loading line sits in the header's
            message slot, so the header keeps its height and the range buttons
            do not move down when the message arrives. */}
        {state === "loading"
          ? <p className="access-history__message" data-state={state} role="status" aria-live="polite">{translate(lang, "accessHistory.loadingBody")}</p>
          : <p className="access-history__message" data-state={state}>{state === "mfa_required" ? translate(lang, "accessHistory.mfaRequired") : presentation?.message}</p>}
      </header>
      <div className="access-history__ranges" role="group" aria-label={translate(lang, "accessHistory.rangeLegend")}>
        {RANGES.map((range) => (
          <button
            key={range.value}
            type="button"
            aria-pressed={rangeDays === range.value}
            onClick={() => onRangeChange?.(range.value)}
          >
            {translate(lang, range.labelKey)}
          </button>
        ))}
      </div>
      {state === "retry" ? (
        <button type="button" data-access-history-retry="" onClick={onRetry}>{translate(lang, "accessHistory.retryAction")}</button>
      ) : null}
      <ul className="access-history__events" role="list">
        {events.map((event) => (
          <li key={event.id} className="access-history__event">
            <article className="access-history__event-card">
              <h2>{event.label}</h2>
              <p><time dateTime={event.occurredAt}>{formatGroupMoment(event.occurredAt, lang, viewerZone) || event.occurredAt}</time></p>
            </article>
          </li>
        ))}
      </ul>
      <div className="access-history__scope">
        <p>{presentation?.disclaimer}</p>
        <p id="access-history-not-recorded">{translate(lang, "accessHistory.notRecorded")}</p>
        <ul aria-labelledby="access-history-not-recorded">
          {NOT_RECORDED.map((item) => <li key={item}>{translate(lang, `accessHistory.notRecorded.${item}`)}</li>)}
        </ul>
        <p>{translate(lang, "accessHistory.repeatedViews")}</p>
      </div>
    </section>
  );
}
