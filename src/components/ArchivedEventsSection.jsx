import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { BusyButton } from "./BusyControls.jsx";
import { useLang } from "../lib/LanguageContext.jsx";
import { eventModelLabels } from "../lib/eventModel.js";
import { formatHistoryTimestamp } from "../lib/caseHistoryValue.js";
import { isUnconfirmedWrite } from "../lib/outbox.js";

// Line
// "Saved published events": deleting an event keeps it, and event staff of
// its chapter find it here and restore it. A restore is quiet: the event
// comes back with its RSVPs, unshared, and nobody is told, reminded or sent
// a new check-in code. It is not the cancellation restore in the event's own
// menu, which tells the people going.
//
// The list loads when it is opened. A list that could not be read says so
// and offers a retry; it is never drawn as empty.

export function archivedEventRefusalKey(error) {
  const detail = error?.details ?? error?.detail ?? null;
  if (detail === "event_id_taken") return "admin.archivedEventIdTaken";
  if (detail === "event_id_held") return "admin.archivedEventIdHeld";
  if (detail === "archived_event_missing") return "admin.archivedEventMissing";
  if (error?.code === "42501") return "admin.archivedEventsNoAccess";
  return isUnconfirmedWrite(error) ? "offline.unconfirmed" : "admin.archivedEventsUnconfirmed";
}

function lastShown(rows) {
  const last = rows.at(-1);
  return last ? { archivedAt: last.archivedAt, archiveId: last.archiveId } : null;
}

function restoredNoticeKeys(result) {
  if (result?.alreadyLive) return ["admin.archivedEventAlreadyBack"];
  return [
    "admin.archivedEventRestored",
    ...(result?.organizerCleared ? ["admin.archivedEventOrganizerCleared"] : []),
    ...(Number(result?.minutesNoticesNotRescheduled) > 0 ? ["admin.archivedEventMinutesNotRescheduled"] : []),
  ];
}

function ArchivedEventRow({ item, t, lang, chapterZone, busy, onRestore, EventTitle }) {
  const [failure, setFailure] = useState(null);
  const when = item.startsAt || item.eventDate
    ? eventModelLabels(item, lang, true, chapterZone).startsLabel
    : "";
  const deleted = formatHistoryTimestamp(item.archivedAt, lang, chapterZone);
  // A practised delete that can still be undone keeps the name too.
  const blockedReason = item.idTaken ? t("admin.archivedEventIdTaken", { id: item.eventId })
    : item.idHeld ? t("admin.archivedEventIdHeld", { id: item.eventId }) : null;

  async function restore() {
    setFailure(null);
    const refusal = await onRestore(item);
    if (refusal) setFailure(refusal);
  }

  return (
    <li className="xus-erow" data-automation-source-id={item.archiveId}>
      <div className="xus-ehead">
        <EventTitle className="xus-etitle">{item.title}</EventTitle>
        {item.wasCancelled && <span className="xus-badge xus-badge--off">{t("admin.eventCancelledBadge")}</span>}
      </div>
      <p className="xus-eline">{[when, item.location].filter(Boolean).join(" · ")}</p>
      <p className="xus-eline">
        {deleted && (item.archivedByName
          ? t("admin.archivedEventDeletedBy", { when: deleted.text, name: item.archivedByName })
          : t("admin.archivedEventDeletedAt", { when: deleted.text }))}
        {" · "}{t("admin.archivedEventGoing", { count: item.goingCount })}
      </p>
      {item.wasPublic && <p className="xus-note">{t("admin.archivedEventWasShared")}</p>}
      <div className="xus-btnrow">
        <BusyButton
          type="button"
          className="xus-btn"
          pending={busy}
          disabled={Boolean(blockedReason)}
          disabledReason={blockedReason}
          onClick={restore}
          aria-label={t("admin.archivedEventRestoreFor", { title: item.title })}
        >
          {t("admin.archivedEventRestore")}
        </BusyButton>
      </div>
      {blockedReason && <p className="xus-note">{blockedReason}</p>}
      {failure && <p className="xus-note xus-note--error" role="alert">{failure}</p>}
    </li>
  );
}

export function ArchivedEventsSection({ api, reload, onNotice, refreshKey = 0, chapterZone = null, headingLevel = 4 }) {
  const { t, lang } = useLang();
  const [open, setOpen] = useState(false);
  // { status: "idle" | "loading" | "ready" | "failed", rows, hasMore, error }
  const [state, setState] = useState({ status: "idle", rows: [], hasMore: false, error: null });
  const [busy, setBusy] = useState(false);
  const active = useRef(false);
  const inFlight = useRef(false);
  const request = useRef(0);

  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  // A later page starts after the last row shown (its archive
  // time and id), not at a count, so rows deleted or restored meanwhile
  // neither repeat nor go missing; a row already shown is never added twice.
  const load = useCallback(async (after = null) => {
    const ticket = ++request.current;
    setState((current) => ({ ...current, status: "loading", error: null, ...(after === null ? { rows: [], hasMore: false } : {}) }));
    try {
      const page = await api.listArchivedEvents(after);
      if (!active.current || ticket !== request.current) return;
      setState((current) => {
        const shown = after === null ? [] : current.rows;
        const known = new Set(shown.map((row) => row.archiveId));
        return {
          status: "ready",
          rows: [...shown, ...page.rows.filter((row) => !known.has(row.archiveId))],
          hasMore: page.hasMore,
          error: null,
        };
      });
    } catch (error) {
      if (!active.current || ticket !== request.current) return;
      // Rows already shown stay; the failure is named under them.
      setState((current) => ({ ...current, status: "failed", error: archivedEventRefusalKey(error) }));
    }
  }, [api]);

  // Opening the list reads it; a delete elsewhere on the card re-reads an open list.
  useEffect(() => {
    if (open) void load(null);
  }, [open, refreshKey, load]);

  async function restore(item) {
    if (!active.current || inFlight.current) return null;
    inFlight.current = true;
    setBusy(true);
    try {
      const result = await api.restoreArchivedEvent(item.archiveId);
      if (!active.current) return null;
      setState((current) => ({ ...current, rows: current.rows.filter((row) => row.archiveId !== item.archiveId) }));
      onNotice(restoredNoticeKeys(result).map((key) => t(key, { title: item.title })).join(" "));
      reload();
      // Another archive with the same web name may now be blocked; re-read.
      void load(null);
      return null;
    } catch (error) {
      return active.current ? t(archivedEventRefusalKey(error), { id: item.eventId }) : null;
    } finally {
      inFlight.current = false;
      if (active.current) setBusy(false);
    }
  }

  const EventTitle = `h${Math.min(6, headingLevel)}`;
  const { status, rows, hasMore, error } = state;

  return (
    <details className="xus-cardbody xus-event-archive" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="xus-btn">{t("admin.archivedEventsTitle")}</summary>
      <p className="xus-note">{t("admin.archivedEventsHelp")}</p>
      {status === "ready" && rows.length === 0 && <p className="xus-eline">{t("admin.archivedEventsEmpty")}</p>}
      {rows.length > 0 && (
        <ul className="xus-event-drafts__list" aria-label={t("admin.archivedEventsTitle")}>
          {rows.map((item) => (
            <ArchivedEventRow key={item.archiveId} item={item} t={t} lang={lang} chapterZone={chapterZone} busy={busy} onRestore={restore} EventTitle={EventTitle} />
          ))}
        </ul>
      )}
      {status === "loading" && <p className="xus-eline" role="status">{t("admin.archivedEventsLoading")}</p>}
      {status === "failed" && (
        <div role="alert">
          <p className="xus-note xus-note--error">
            {t("admin.archivedEventsUnavailable", { reason: t(error) })}
          </p>
          <button type="button" className="xus-btn" onClick={() => void load(lastShown(rows))}>
            {t("admin.archivedEventsRetry")}
          </button>
        </div>
      )}
      {status === "ready" && hasMore && (
        <button type="button" className="xus-btn" onClick={() => void load(lastShown(rows))}>
          {t("admin.archivedEventsMore")}
        </button>
      )}
    </details>
  );
}
