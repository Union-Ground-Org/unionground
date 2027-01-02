import { prepareBusyWrite, useBusyScope } from "../lib/busyWrite.js";
import { BusyButton, BusyInput } from "./BusyControls.jsx";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useLang } from "../lib/LanguageContext.jsx";
import { localeFor } from "../lib/i18n.js";
import { isOfflineError } from "../lib/outbox.js";
import { rpcRefusalKey, sharedDemoPracticeRefusalKey } from "../lib/rpcErrorText.js";
import { formatZoneInstant, groupTimeZone } from "../lib/zoneTime.js";
import SpokenMessage from "./SpokenMessage.jsx";

// REQ-UG-STEWARD-CASE-STEP-DEADLINE-AND-TITLE-CONTROLS-20261006:
// a steward's own dated reminder, title and date only,
// written before a case exists (a pre-filing date) and attachable to a case
// once one is opened. The steward_*_private_reminder routines only ever return
// the caller's own rows, so nothing here is shown to anyone else. Removing a
// reminder archives it: the archived list opens on request, and
// Restore brings one back after the server checks access and the cap again.
const MIN_REMINDER_DATE = "0001-01-01";
const MAX_REMINDER_DATE = "9999-12-31";
const SAVE_UNCONFIRMED = "caseworkDeadlines.private.saveUnconfirmed";

// Match only the refusals the RPC raises before inserting a standalone reminder.
// The adapter labels the message and preserves the code, but not HTTP status.
const SAVE_REFUSALS = new Map([
  ["42501 Save private reminder: chapter staff role required", "caseworkDeadlines.private.saveAccessRefused"],
  ["42501 Save private reminder: platform organization is private", "caseworkDeadlines.private.saveAccessRefused"],
  ["22023 Save private reminder: reminder title must be 1 to 200 characters", "caseworkDeadlines.private.saveTitleInvalid"],
  ["22023 Save private reminder: reminder date must be between 0001-01-01 and 9999-12-31", "caseworkDeadlines.private.saveDateInvalid"],
  ["54000 Save private reminder: a steward keeps at most 200 private reminders", "caseworkDeadlines.private.saveLimit"],
]);

function dateOnly(value, lang, fallback) {
  // Old rows may predate the SQL bounds. Keep the row (and Delete) usable.
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)
      || value < MIN_REMINDER_DATE || value > MAX_REMINDER_DATE) return fallback;
  const date = new Date(`${value}T00:00:00Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) return fallback;
  return new Intl.DateTimeFormat(localeFor(lang), { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })
    .format(date);
}

export function StewardPrivateReminders({ api, caseOptions = [] }) {
  const busyWriteRef = useRef(new Set());
  const { t, lang } = useLang();
  const headingId = useId();
  const [state, setState] = useState({ loading: true, error: false, rows: [] });
  const [busy, setBusy] = useState("");
  const [saveFeedback, setSaveFeedback] = useState(null);
  const [rowFailure, setRowFailure] = useState(null);
  const [rowReceipt, setRowReceipt] = useState(null);
  // null until the steward opens the archive; then its own read state.
  const [archive, setArchive] = useState(null);
  const archiveGeneration = useRef(0);
  const readGeneration = useRef(0);
  const rowFailureVersion = useRef(0);
  const scope = useBusyScope(api);

  const load = useCallback(async () => {
    const generation = ++readGeneration.current;
    const checkedFailure = rowFailureVersion.current;
    setState((current) => ({ ...current, loading: true, error: false }));
    try {
      const rows = await api.listPrivateReminders();
      if (generation !== readGeneration.current) return;
      setState({ loading: false, error: false, rows: Array.isArray(rows) ? rows : [] });
      // A read that started before a newer write failed cannot clear its alert.
      if (checkedFailure === rowFailureVersion.current) setRowFailure(null);
    } catch {
      if (generation !== readGeneration.current) return;
      setState((current) => ({ ...current, loading: false, error: true }));
    }
  }, [api]);
  useEffect(() => {
    if (api?.listPrivateReminders) void load();
    return () => { readGeneration.current += 1; };
  }, [api, load]);

  // The archive pages 50 at a time ({ items, more }); `before` reads the page
  // after the last reminder shown and appends it. With no `before`, `through`
  // re-reads from the first page until at least that many reminders are back.
  const loadArchive = useCallback(async (before = null, through = 0) => {
    const generation = ++archiveGeneration.current;
    setArchive((current) => ({ rows: before || through ? current?.rows ?? [] : [], more: current?.more ?? false, loading: true, error: false }));
    try {
      let rows = [];
      let cursor = before;
      let more = false;
      do {
        const page = await api.listArchivedPrivateReminders(cursor);
        if (generation !== archiveGeneration.current) return;
        const items = Array.isArray(page?.items) ? page.items : [];
        rows = [...rows, ...items];
        more = page?.more === true;
        cursor = items.at(-1)?.id ?? null;
      } while (!before && more && cursor && rows.length < through);
      setArchive((current) => ({ rows: before ? [...(current?.rows ?? []), ...rows] : rows, more, loading: false, error: false }));
    } catch (error) {
      if (generation !== archiveGeneration.current) return;
      // An archive that could not be read is never shown as empty. A page whose starting reminder is no longer archived (P0002,
      // restored elsewhere) would be refused again on every retry, so Try
      // again starts over from the first page instead.
      const retryFrom = before && error?.code !== "P0002" ? before : null;
      setArchive((current) => ({ rows: current?.rows ?? [], more: current?.more ?? false, loading: false, error: true, before: retryFrom, through: retryFrom ? 0 : through }));
    }
  }, [api]);
  // Another reminder workspace starts with its archive closed.
  useEffect(() => () => { archiveGeneration.current += 1; setArchive(null); }, [api]);

  if (!api?.listPrivateReminders) return null;

  const receipt = rowReceipt?.generation === scope.generation ? rowReceipt : null;
  // Keep the removed row's live region at its original position. Its controls
  // and reminder data are gone; only the confirmation remains.
  const removed = receipt?.rowIndex != null && !state.rows.some((row) => row.id === receipt.rowId) ? receipt : null;
  const visibleRows = removed
    ? [...state.rows.slice(0, removed.rowIndex), { id: removed.rowId }, ...state.rows.slice(removed.rowIndex)]
    : state.rows;

  // Every write returns the caller's full list, so a saved change replaces
  // the rows without a second read. Archive and restore return both lists.
  async function run(action, work, { form, rowId, rowIndex = null } = {}) {
    return prepareBusyWrite(busyWriteRef, "busy", () => {
      if (busy) return;
      return async (releaseBusyWrite) => {
        const savingNewReminder = action === "save";
        const generation = scope.generation;
        setBusy(action);
        if (savingNewReminder) setSaveFeedback(null);
        else {
          setRowFailure(null);
          setRowReceipt(null);
        }
        try {
          const answer = await work();
          if (!scope.isCurrent(generation)) return;
          // Also invalidate retries begun while this write was in flight.
          readGeneration.current += 1;
          const rows = Array.isArray(answer) ? answer : answer?.reminders;
          if (Array.isArray(rows)) setState({ loading: false, error: false, rows });
          if (Array.isArray(answer?.archived?.items)) {
            archiveGeneration.current += 1;
            setArchive((current) => current && { rows: answer.archived.items, more: answer.archived.more === true, loading: false, error: false });
          }
          form?.reset();
          if (savingNewReminder) setSaveFeedback({ key: "caseworkDeadlines.private.saved", failed: false });
          else setRowReceipt({ rowId, rowIndex, generation });
        } catch (error) {
          if (!scope.isCurrent(generation)) return;
          if (savingNewReminder) {
            const key = sharedDemoPracticeRefusalKey(error) ?? SAVE_REFUSALS.get(`${error?.code} ${error?.message}`) ?? SAVE_UNCONFIRMED;
            setSaveFeedback({ key, failed: true });
          } else {
            const unconfirmed = isOfflineError(error, null);
            const reason = unconfirmed ? null : error?.code === "P0002"
              ? `caseworkDeadlines.private.${action}TargetUnavailable`
              : action === "restore" && error?.code === "54000" ? "caseworkDeadlines.private.restoreLimit"
                : rpcRefusalKey(error, null);
            rowFailureVersion.current += 1;
            setRowFailure({ rowId, action, generation, unconfirmed, reason });
          }
        } finally {
          setBusy("");
          releaseBusyWrite();
        }
      };
    });
  }

  return (
    <section className="cwk-panel" aria-labelledby={headingId}>
      <div className="cwk-panel__head">
        <div className="cwk-panel__heading">
          <span className="cwk-panel__title" id={headingId}>{t("caseworkDeadlines.private.title")}</span>
        </div>
        {/* The attach control exists only while a case is on this caseload,
            so the help says where it will appear rather than promising it
            (REQ-UG-STALE-OR-CONTRADICTORY-STATE-AFTER-SAVE-20261030). */}
        <p className="cwk-panel__note">{t(caseOptions.length > 0 ? "caseworkDeadlines.private.note" : "caseworkDeadlines.private.noteNoCases")}</p>
      </div>
      <form className="stack-form" onChange={() => setSaveFeedback(null)} onSubmit={(event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const title = String(new FormData(form).get("title") || "").trim();
        const remindOn = String(new FormData(form).get("remindOn") || "");
        void run("save", () => api.savePrivateReminder({ title, remindOn }), { form });
      }}>
        <label>{t("caseworkDeadlines.private.titleLabel")}<BusyInput name="title" minLength={1} maxLength={200} required pending={busy === "save"} /></label>
        <label>{t("caseworkDeadlines.private.dateLabel")}<BusyInput name="remindOn" type="date" min={MIN_REMINDER_DATE} max={MAX_REMINDER_DATE} required pending={busy === "save"} /></label>
        <div>
          <BusyButton className="cwk-btn cwk-btn--soft" type="submit" pending={Boolean(busy)}>{t("caseworkDeadlines.private.add")}</BusyButton>
          <SpokenMessage as="div">
            {saveFeedback && (
              <p className={saveFeedback.failed ? "case-files__error" : "cwk-empty cwk-empty--inset"}>
                {t(saveFeedback.key)}
              </p>
            )}
          </SpokenMessage>
          {saveFeedback?.key === SAVE_UNCONFIRMED && (
            <BusyButton type="button" className="cwk-btn cwk-btn--ghost" pending={state.loading || Boolean(busy)} onClick={() => void load()}>{t("caseworkDeadlines.private.check")}</BusyButton>
          )}
        </div>
      </form>
      {state.error && (
        <SpokenMessage className="cwk-empty">
          {t("caseworkDeadlines.private.unavailable")}{" "}
          <button className="cwk-btn cwk-btn--ghost" type="button" onClick={() => void load()}>{t("caseworkDeadlines.private.retry")}</button>
        </SpokenMessage>
      )}
      {!state.error && !state.loading && state.rows.length === 0 && <p className="cwk-empty">{t("caseworkDeadlines.private.empty")}</p>}
      {visibleRows.length > 0 && (
        <ul className="detail-record__list">
          {visibleRows.map((row) => {
            const removedRow = removed?.rowId === row.id;
            const failure = rowFailure?.generation === scope.generation && rowFailure.rowId === row.id ? rowFailure : null;
            const feedback = failure && <>
              <p className="case-files__error" role="alert">{t(`caseworkDeadlines.private.${failure.action}${failure.unconfirmed ? "Unconfirmed" : "Failed"}`)}{failure.reason ? ` ${t(failure.reason)}` : ""}</p>
              <BusyButton type="button" className="cwk-btn cwk-btn--ghost" pending={state.loading || Boolean(busy)} onClick={() => void load()}>{t("caseworkDeadlines.private.check")}</BusyButton>
            </>;
            return <li key={row.id}>
              {!removedRow && <p><strong>{row.title}</strong><br /><small>{dateOnly(row.remindOn, lang, t("caseworkDeadlines.private.dateUnavailable"))}</small></p>}
              {!removedRow && (row.caseReference
                ? <p><small>{t("caseworkDeadlines.private.attached", { reference: row.caseReference })}</small></p>
                : caseOptions.length > 0 && (
                  <form className="stack-form" onSubmit={(event) => {
                    event.preventDefault();
                    const caseId = String(new FormData(event.currentTarget).get("caseId") || "");
                    if (caseId) void run("attach", () => api.attachPrivateReminder(row.id, caseId), { rowId: row.id });
                  }}>
                    <label>{t("caseworkDeadlines.private.caseLabel")}
                      <select name="caseId" required defaultValue="">
                        <option value="" disabled>—</option>
                        {caseOptions.map((item) => <option value={item.id} key={item.id}>{item.reference} · {item.title}</option>)}
                      </select>
                    </label>
                    <BusyButton className="cwk-btn cwk-btn--ghost" type="submit" pending={Boolean(busy)}>{t("caseworkDeadlines.private.attach")}</BusyButton>
                    {failure?.action === "attach" ? feedback : null}
                  </form>
                ))}
              <SpokenMessage as="div">
                {receipt?.rowId === row.id && (
                  <p className="cwk-empty cwk-empty--inset">{t("caseworkDeadlines.private.saved")}</p>
                )}
              </SpokenMessage>
              {!removedRow && <BusyButton className="cwk-btn cwk-btn--ghost" type="button" pending={Boolean(busy)} onClick={() => {
                const rowIndex = state.rows.findIndex((candidate) => candidate.id === row.id);
                void run("archive", () => api.archivePrivateReminder(row.id), { rowId: row.id, rowIndex });
              }}>{t("caseworkDeadlines.private.archive")}</BusyButton>}
              {failure?.action === "archive" ? feedback : null}
            </li>;
          })}
        </ul>
      )}
      {api.listArchivedPrivateReminders && <div>
        <button className="cwk-btn cwk-btn--ghost" type="button" aria-expanded={Boolean(archive)}
          onClick={() => { if (archive) { archiveGeneration.current += 1; setArchive(null); } else void loadArchive(); }}>
          {t(archive ? "caseworkDeadlines.private.archivedHide" : "caseworkDeadlines.private.archivedShow")}
        </button>
        {archive && <section aria-label={t("caseworkDeadlines.private.archivedTitle")}>
          <h4 className="cwk-panel__title">{t("caseworkDeadlines.private.archivedTitle")}</h4>
          {archive.error && <SpokenMessage className="cwk-empty">
            {t("caseworkDeadlines.private.archivedUnavailable")}{" "}
            <button className="cwk-btn cwk-btn--ghost" type="button" onClick={() => void loadArchive(archive.before ?? null, archive.through ?? 0)}>{t("caseworkDeadlines.private.retry")}</button>
          </SpokenMessage>}
          {!archive.error && !archive.loading && archive.rows.length === 0 && <p className="cwk-empty">{t("caseworkDeadlines.private.archivedEmpty")}</p>}
          {archive.rows.length > 0 && <ul className="detail-record__list">
            {archive.rows.map((row) => {
              const failure = rowFailure?.generation === scope.generation && rowFailure.rowId === row.id && rowFailure.action === "restore" ? rowFailure : null;
              return <li key={row.id}>
                <p><strong>{row.title}</strong><br /><small>{dateOnly(row.remindOn, lang, t("caseworkDeadlines.private.dateUnavailable"))}</small></p>
                {row.caseReference && <p><small>{t("caseworkDeadlines.private.attached", { reference: row.caseReference })}</small></p>}
                <p><small>{t("caseworkDeadlines.private.archivedOn", { date: formatZoneInstant(row.archivedAt, lang, groupTimeZone()) ?? t("caseworkDeadlines.private.dateUnavailable") })}</small></p>
                <BusyButton className="cwk-btn cwk-btn--ghost" type="button" pending={Boolean(busy)}
                  onClick={() => void run("restore", () => api.restorePrivateReminder(row.id), { rowId: row.id })}>{t("caseworkDeadlines.private.restore")}</BusyButton>
                {failure && <>
                  <p className="case-files__error" role="alert">{t(`caseworkDeadlines.private.restore${failure.unconfirmed ? "Unconfirmed" : "Failed"}`)}{failure.reason ? ` ${t(failure.reason)}` : ""}</p>
                  <BusyButton type="button" className="cwk-btn cwk-btn--ghost" pending={archive.loading || Boolean(busy)} onClick={() => { void load(); void loadArchive(null, archive.rows.length); }}>{t("caseworkDeadlines.private.check")}</BusyButton>
                </>}
              </li>;
            })}
          </ul>}
          {archive.more && !archive.error && <BusyButton className="cwk-btn cwk-btn--ghost" type="button" pending={archive.loading}
            onClick={() => void loadArchive(archive.rows.at(-1)?.id ?? null)}>{t("caseworkDeadlines.private.archivedMore")}</BusyButton>}
        </section>}
      </div>}
    </section>
  );
}
