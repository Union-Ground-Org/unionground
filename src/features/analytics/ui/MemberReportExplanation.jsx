import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { BusyButton } from "../../../components/BusyControls.jsx";
import { usePersonTimeZone } from "../../../lib/groupTimeZones.js";
import { formatZoneInstant } from "../../../lib/zoneTime.js";
import "./memberReportExplanation.css";

import { useLang } from "../../../lib/LanguageContext.jsx";
import { appendCountedEvents, countedEventLabel, countedEventsError, readCountedEvents, reportExplanationCopy as COPY } from "../reportExplanation.js";

// Key the entire disclosure by sign-in, person and selected organization. A
// new scope cannot render any row or expanded state from the preceding scope.
export function MemberReportExplanation({ client, organizationId, memberId, sessionKey, lang = "en" }) {
  return <ScopedExplanation key={JSON.stringify([organizationId, memberId, sessionKey])}
    client={client} organizationId={organizationId} memberId={memberId} lang={lang} />;
}

function ScopedExplanation({ client, organizationId, memberId, lang }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const copy = COPY[lang] || COPY.en;
  return <div className="mi1-report-explanation">
    <button type="button" className="outline-pill mi1-ana__tab" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>{copy.control}</button>
    {open && <ExplanationBody key={organizationId} id={id} copy={copy} client={client} organizationId={organizationId} memberId={memberId} lang={lang} />}
  </div>;
}

function ExplanationBody({ id, copy, client, organizationId, memberId, lang }) {
  const timeZone = usePersonTimeZone();
  const { regionalFormats } = useLang();
  const [page, setPage] = useState(null);
  const [rows, setRows] = useState([]);
  // The read under way, by what asked for it: "open", "older", "retry", "refresh".
  const [reading, setReading] = useState(null);
  const busy = reading !== null;
  const [error, setError] = useState(null);
  const request = useRef(null);
  const retryCursor = useRef(null);
  const loadRequest = useRef(null);
  const moreButton = useRef(null);
  const eventsHeading = useRef(null);
  const retryButton = useRef(null);
  const refreshButton = useRef(null);
  // Where focus goes once the answer is on the page: "retry", "older" or
  // "heading". Set only while one of these buttons still has it.
  const nextFocus = useRef(null);

  // With the answer, not after it: the button that had focus may leave in the same step.
  useLayoutEffect(() => {
    const next = nextFocus.current;
    if (busy || !next) return;
    nextFocus.current = null;
    // Whatever still has focus after this step keeps it; only a lost place is given back.
    if (document.activeElement !== document.body) return;
    if (next === "retry") retryButton.current?.focus();
    else ((next === "older" && moreButton.current) || eventsHeading.current)?.focus();
  }, [busy]);

  // Requests use the captured session client, and the server checks the
  // selected organization. Abort and identity checks also discard late replies.
  useEffect(() => {
    let live = true;
    async function load(cursor = null, asked = "open") {
      if (!live || request.current) return;
      const abort = new AbortController();
      request.current = abort;
      retryCursor.current = cursor;
      nextFocus.current = null;
      setReading(asked);
      const holdsFocus = () => [moreButton, retryButton, refreshButton].some((button) => button.current && document.activeElement === button.current);
      setError(null);
      if (!cursor) { setPage(null); setRows([]); }
      try {
        if (!client || !organizationId || !memberId) throw Object.assign(new Error("scope unavailable"), { kind: "session" });
        const next = await readCountedEvents(client, organizationId, cursor, abort.signal);
        if (!live || abort.signal.aborted) return;
        // Refresh events stays on the page, so it keeps focus by itself. Try again
        // and the last Load older events do not: go on to the next page's button,
        // or to the list's heading when there is none or the list is new.
        if (asked !== "refresh" && holdsFocus()) nextFocus.current = cursor ? "older" : "heading";
        setPage(next);
        setRows((old) => next.locked ? [] : cursor
          ? appendCountedEvents(old, next.events) : next.events);
      } catch (failure) {
        if (!live || abort.signal.aborted) return;
        const kind = countedEventsError(failure);
        if (holdsFocus()) nextFocus.current = "retry";
        if (kind !== "connection" && kind !== "failed") {
          setRows([]);
          setPage(null);
          retryCursor.current = null;
        }
        setError(kind);
      } finally {
        if (request.current === abort) request.current = null;
        if (live && !abort.signal.aborted) setReading(null);
      }
    }
    loadRequest.current = load;
    void load();
    return () => { live = false; request.current?.abort(); request.current = null; };
  }, [client, organizationId, memberId]);

  return <div id={id} className="mi1-report-explanation__body">
    <h3>{copy.rule}</h3>
    {[copy.participation, copy.kinds, copy.followThrough, copy.profile, copy.average].map((line) => <p className="mi1-ana__note" key={line}>{line}</p>)}
    <h3>{copy.audience}</h3>
    <p className="mi1-ana__note">{copy.sharing}</p><p className="mi1-ana__note">{copy.off}</p>
    <h3 ref={eventsHeading} tabIndex={-1}>{copy.events}</h3>
    <p className="mi1-ana__note">{copy.private}</p>
    {page?.locked ? <p className="mi1-ana__note">{copy.locked}</p> : page && <>
      <p className="mi1-ana__note">{copy.totals(page.participationCount, page.followThroughCount)}</p>
      <p className="mi1-ana__note">{copy.at}: {formatZoneInstant(page.readAt, lang, timeZone, regionalFormats)}</p>
      {rows.length ? <ul className="mi1-report-explanation__events">{rows.map((event) => {
        const at = formatZoneInstant(event.occurredAt, lang, timeZone, regionalFormats);
        return <li key={event.id}><strong>{countedEventLabel(copy, event.eventType)}</strong>
          {at ? <time dateTime={event.occurredAt}>{at}</time> : <span>{copy.unknownDate}</span>}
          <span>{event.followThrough ? copy.countedBoth : copy.countedParticipation}</span></li>;
      })}</ul> : <p className="mi1-ana__note">{copy.empty}</p>}
      <p className="mi1-ana__note">{copy.changing}</p>
    </>}
    {busy && <p className="mi1-ana__note" role="status">{copy.loading}</p>}
    {/* The pressed button stays, busy, until its answer is here: one taken off the page drops focus. */}
    {(error || reading === "retry") && <div>{error && <p className="mi1-ana__note" role="alert">{copy[error] || copy.failed}</p>}
      <BusyButton ref={retryButton} type="button" className="outline-pill mi1-ana__tab" pending={busy} onClick={() => void loadRequest.current(retryCursor.current, "retry")}>{copy.retry}</BusyButton></div>}
    <div className="mi1-ana-pagination">
      {!error && reading !== "retry" && page?.nextCursor && <BusyButton ref={moreButton} type="button" className="outline-pill mi1-ana__tab" pending={busy} onClick={() => void loadRequest.current(page.nextCursor, "older")}>{copy.older}</BusyButton>}
      {(page || reading === "refresh") && <BusyButton ref={refreshButton} type="button" className="outline-pill mi1-ana__tab" pending={busy} onClick={() => void loadRequest.current(null, "refresh")}>{copy.refresh}</BusyButton>}
    </div>
  </div>;
}
