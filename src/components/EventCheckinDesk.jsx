import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { isCommandPaletteShortcut, OPEN_COMMAND_PALETTE_EVENT } from "../lib/commandPalette.js";
import { registerEscapeLayer } from "../lib/escapeLayers.js";
import { useModalIsolation } from "../lib/useModalIsolation.js";
import { CameraCheckinScanner } from "./CameraCheckinScanner.jsx";
import { BusyButton } from "./BusyControls.jsx";
import { useLang } from "../lib/LanguageContext.jsx";
import { dateTimeFormat } from "../lib/i18n.js";
import { useGroupTimeZone } from "../lib/groupTimeZones.js";
import { TRANSLATED_RPC_TOKENS, isServiceBusyError, rpcErrorKeyStrict } from "../lib/rpcErrorText.js";
import { isRequestTimeoutError } from "../lib/outbox.js";
import { zoneLabel } from "../lib/zoneTime.js";
import { searchFinds } from "../lib/nameSearch.js";
import "./eventCheckinDesk.css";
import SpokenMessage from "./SpokenMessage.jsx";

// The events desk's check-in view for one event, laid out for a tablet held
// at a door:
// the camera on the left, the expected list on the right, and the count as
// the headline figure (8A). "Start station" turns it into a station a member
// stands in front of: the camera window and a code field only, no names, list
// or count (9A). The writes and reads are the merged contract:
// scan_event_checkin for every check-in and get_event_checkin_expected for
// the list.

// The server's own check-in window: 2 hours before the start to 4 hours after.
const WINDOW_BEFORE_MS = 2 * 60 * 60 * 1000;
const WINDOW_AFTER_MS = 4 * 60 * 60 * 1000;
// 3A: the station's result stays 3 seconds; a tap clears it early.
export const STATION_RESULT_MS = 3000;
const LIVE_REFRESH_MS = 30_000;
const CODE_PATTERN = /[^A-Za-z0-9]/gu;

export function eventCheckinOpen(event, nowMs = Date.now()) {
  if (!event || event.cancelledAt || !(event.checkInCode || event.checkInOffered === true)) return false;
  const start = Date.parse(event.startsAt ?? "");
  if (!Number.isFinite(start)) return false;
  return nowMs >= start - WINDOW_BEFORE_MS && nowMs <= start + WINDOW_AFTER_MS;
}

// 5A: an earlier check-in reads in the event's own time zone with its label. The scan names the zone and the label at that instant.
export function checkinTimeText(value, lang, zone, label = null) {
  const at = typeof value === "string" ? new Date(value) : null;
  if (!at || Number.isNaN(at.getTime()) || !zone) return null;
  let text;
  try {
    text = dateTimeFormat(lang, { timeZone: zone, hour: "numeric", minute: "2-digit" }).format(at); // zone-labelled
  } catch {
    // swallow-ok: omit the time rather than show a clock in the wrong zone.
    return null;
  }
  const shownLabel = label || zoneLabel(at, zone);
  return `${text.replace(/[\u202F\u00A0]/gu, " ")}${shownLabel ? ` ${shownLabel}` : ""}`;
}

export function firstName(name) {
  return typeof name === "string" ? name.trim().split(/\s+/u)[0] ?? "" : "";
}

// A refusal is the server saying no (a used, expired or unknown code, a role
// or window refusal): its reason shows and the code stays. A timeout or a busy
// service (57014, 55P03, PGRST202, 42883, PGRST002) may have saved the
// check-in already, so it offers no retry: the list says whether it landed.
// Anything else did not reach the server, so it is "not saved" with a retry.
export function scanFailure(error) {
  if (isServiceBusyError(error) || isRequestTimeoutError(error)) return { kind: "unconfirmed", key: "eventCheckin.unconfirmed" };
  const token = typeof error?.details === "string" ? error.details.trim() : "";
  const refused = TRANSLATED_RPC_TOKENS.has(token) || ["22023", "42501", "P0001"].includes(error?.code);
  const key = rpcErrorKeyStrict(error, null);
  return refused
    ? { kind: "refused", key: key || "eventCheckin.codeRefused" }
    : { kind: "unsaved", key: "eventCheckin.notSaved" };
}

export function EventCheckinDesk({ event, api, onBack, onRefresh = null, nowMs = Date.now() }) {
  const { t, lang } = useLang();
  const chapterZone = useGroupTimeZone({ chapterId: event.chapterId ?? null });
  const [expected, setExpected] = useState({ status: "loading", rows: [] });
  const [query, setQuery] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [receipt, setReceipt] = useState(null);
  const [station, setStation] = useState(false);
  const [stationCard, setStationCard] = useState(null);
  const [leaving, setLeaving] = useState(false);
  const [walkInHelp, setWalkInHelp] = useState(false);
  const busyRef = useRef(false);
  const mountedRef = useRef(true);
  const readRef = useRef(0);
  const codeRef = useRef(null);
  const deskHeadingRef = useRef(null);
  const stationRef = useRef(null);
  const leaveRef = useRef(null);
  const modeRef = useRef(0);
  const stationHeadingRef = useRef(null);
  const stayRef = useRef(null);
  const startStationRef = useRef(null);
  const cardTimerRef = useRef(null);
  const headingId = useId();
  const receiptId = useId();
  const walkInId = useId();
  useModalIsolation(stationRef, { active: station });

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (cardTimerRef.current) window.clearTimeout(cardTimerRef.current);
    };
  }, []);

  const readExpected = useCallback(async () => {
    const read = readRef.current + 1;
    readRef.current = read;
    // A new door total may arrive before the refreshed rows do.
    setExpected((current) => current.status === "ready" ? { ...current, status: "refreshing" } : current);
    try {
      const rows = await api.loadCheckinExpected(event.id);
      if (mountedRef.current && read === readRef.current) setExpected({ status: "ready", rows });
    } catch (error) {
      if (mountedRef.current && read === readRef.current) {
        setExpected((current) => ({ status: "error", rows: current.rows, key: rpcErrorKeyStrict(error, "eventCheckin.listFailed") }));
      }
    }
  }, [api, event.id]);

  const refresh = useCallback(() => {
    void readExpected();
    onRefresh?.();
  }, [onRefresh, readExpected]);

  useEffect(() => {
    if (!station) void readExpected();
    return () => { readRef.current += 1; };
  }, [readExpected, station]);

  // A live count: other doors and self check-ins land too, so the view reads
  // again every 30 seconds while the page is in view.
  useEffect(() => {
    if (station) return undefined;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") refresh();
    }, LIVE_REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [refresh, station]);

  const clearStationCard = useCallback(() => {
    if (cardTimerRef.current) window.clearTimeout(cardTimerRef.current);
    cardTimerRef.current = null;
    if (document.activeElement?.closest(".event-station__card")) stationHeadingRef.current?.focus();
    setStationCard(null);
  }, []);

  const showStationCard = useCallback((card) => {
    if (cardTimerRef.current) window.clearTimeout(cardTimerRef.current);
    setStationCard(card);
    cardTimerRef.current = window.setTimeout(clearStationCard, STATION_RESULT_MS);
  }, [clearStationCard]);

  const redeem = useCallback(async (token) => {
    const clean = String(token || "").replace(CODE_PATTERN, "").toUpperCase();
    if (!clean) {
      setReceipt({ kind: "refused", text: t("rpcError.scan_code_missing"), token: "" });
      return;
    }
    if (busyRef.current) return;
    const mode = modeRef.current;
    busyRef.current = true;
    setBusy(true);
    setReceipt(null);
    try {
      const result = await api.scan(event.id, clean);
      if (!mountedRef.current) return;
      if (mode !== modeRef.current) {
        if (!stationRef.current) refresh();
        return;
      }
      const name = typeof result?.memberName === "string" ? result.memberName.trim() : "";
      const time = checkinTimeText(result?.checkedInAt, lang, result?.timeZone || chapterZone, result?.timeZoneLabel);
      const already = result?.alreadyCheckedIn === true;
      setCode("");
      if (station) {
        showStationCard({ kind: already ? "already" : "ok", name: firstName(name), time });
        return;
      }
      const text = already
        ? (name ? t(time ? "eventCheckin.already" : "eventCheckin.alreadyNoTime", { name, time })
          : t(time ? "eventCheckin.alreadyUnnamed" : "eventCheckin.alreadyUnnamedNoTime", { time }))
        : (name ? t("eventCheckin.done", { name }) : t("eventCheckin.doneUnnamed"));
      setReceipt({ kind: already ? "already" : "ok", text });
      refresh();
    } catch (error) {
      if (!mountedRef.current || mode !== modeRef.current) return;
      const failure = scanFailure(error);
      setReceipt({ kind: failure.kind, text: t(station && failure.kind === "unconfirmed" ? "eventCheckin.stationUnconfirmed" : failure.key), token: clean });
      setCode(clean);
      // Read the list and count again, so they show whether it landed.
      if (!station && failure.kind === "unconfirmed") refresh();
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setBusy(false);
    }
  }, [api, chapterZone, event.id, lang, refresh, showStationCard, station, t]);

  const submit = (formEvent) => {
    formEvent.preventDefault();
    void redeem(code);
  };

  const startStation = () => {
    modeRef.current += 1;
    setExpected({ status: "loading", rows: [] });
    setQuery("");
    setReceipt(null);
    setCode("");
    setLeaving(false);
    setStation(true);
  };

  useLayoutEffect(() => {
    if (!station) {
      (modeRef.current ? startStationRef : deskHeadingRef).current?.focus();
      return undefined;
    }
    // The top layer covers even rail popovers outside the desk's stacking context.
    const dialog = stationRef.current;
    if (dialog.showModal) dialog.showModal();
    else dialog.open = true;
    stationHeadingRef.current?.focus();
    const unregister = registerEscapeLayer(() => setLeaving((open) => !open), { modal: true });
    // The shell listens on window even when its controls are inert.
    const blockPalette = (e) => {
      if (e.type !== OPEN_COMMAND_PALETTE_EVENT && !isCommandPaletteShortcut(e)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    window.addEventListener("keydown", blockPalette, true);
    window.addEventListener(OPEN_COMMAND_PALETTE_EVENT, blockPalette, true);
    return () => {
      unregister();
      window.removeEventListener("keydown", blockPalette, true);
      window.removeEventListener(OPEN_COMMAND_PALETTE_EVENT, blockPalette, true);
      dialog.close?.();
    };
  }, [station]);

  useLayoutEffect(() => {
    (leaving ? stayRef : leaveRef).current?.focus();
  }, [leaving]);

  const leaveStation = () => {
    modeRef.current += 1;
    clearStationCard();
    setLeaving(false);
    setStation(false);
    setReceipt(null);
    setCode("");
    onRefresh?.();
  };

  const rows = expected.rows;
  const checkedOnList = rows.filter((row) => row.checkedInAt).length;
  const checkedIn = Math.max(Number(event.checkinCount) || 0, checkedOnList);
  const expectedCount = expected.status === "ready" || expected.status === "refreshing" ? rows.length : Number(event.rsvpCount) || 0;
  const walkIns = expected.status === "ready" ? Math.max(0, checkedIn - checkedOnList) : 0;
  const shownRows = useMemo(
    () => rows.filter((row) => searchFinds(query, row.memberName)),
    [query, rows],
  );

  const feedback = receipt && (
    <SpokenMessage as="div" id={receiptId} className={`event-checkin__feedback event-checkin__feedback--${receipt.kind}`} urgent={!(receipt.kind === "ok" || receipt.kind === "already")}>
      <p>{receipt.text}</p>
      {receipt.kind === "unsaved" && (
        <BusyButton type="button" className="cwk-btn cwk-btn--soft" pending={busy} onClick={() => void redeem(receipt.token)}>
          {t("eventCheckin.retry")}
        </BusyButton>
      )}
    </SpokenMessage>
  );

  const codeForm = (
    <form className="event-checkin__code" onSubmit={submit} noValidate>
      <label className="cwk-form__label">{t(station ? "eventCheckin.stationCode" : "steward.scanCodeLabel")}
        <input
          ref={codeRef}
          name="token"
          value={code}
          onChange={(change) => setCode(change.target.value.replace(CODE_PATTERN, "").toUpperCase().slice(0, 7))}
          maxLength="7"
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck="false"
          inputMode="text"
          placeholder={t("steward.scanCodePlaceholder")}
          aria-describedby={receipt ? receiptId : undefined}
        />
      </label>
      <BusyButton type="submit" className="cwk-btn cwk-btn--green" pending={busy}>
        {busy ? t("steward.scanning") : t("eventCheckin.submit")}
      </BusyButton>
    </form>
  );

  if (station) {
    const message = stationCard?.kind === "already"
      ? t(stationCard.time ? "eventCheckin.stationAlready" : "eventCheckin.alreadyUnnamedNoTime", { time: stationCard.time })
      : t("eventCheckin.stationChecked");
    const announcement = stationCard && [stationCard.name, message].filter(Boolean).join(" ");
    const card = stationCard && (
      <button type="button" className={`event-station__card event-station__card--${stationCard.kind}`} onClick={clearStationCard}
        aria-label={`${announcement} — ${t("eventCheckin.stationClear")}`}>
        {stationCard.name && <span className="event-station__name">{stationCard.name}</span>}
        <span className="event-station__said">{message}</span>
      </button>
    );
    return (
      <dialog ref={stationRef} className="event-station" aria-modal="true" aria-labelledby={headingId} data-testid="event-checkin-station"
        onCancel={(e) => { e.preventDefault(); setLeaving((open) => !open); }}
        onKeyDown={(e) => {
          if (e.key !== "Tab") return;
          const scope = leaving ? e.currentTarget.querySelector('[role="alertdialog"]') : e.currentTarget;
          const controls = [...scope.querySelectorAll("button:not(:disabled), input:not(:disabled)")];
          const at = controls.indexOf(document.activeElement);
          e.preventDefault();
          const next = e.shiftKey ? (at <= 0 ? controls.length - 1 : at - 1) : (at + 1) % controls.length;
          controls[next]?.focus();
        }}>
        <div className="event-station__card-shell" inert={leaving}>
          <h2 id={headingId} ref={stationHeadingRef} tabIndex={-1} className="event-station__title">{event.title}</h2>
          <p className="event-station__prompt">{t("eventCheckin.stationPrompt")}</p>
          <SpokenMessage as="span" className="sr-only">{announcement}</SpokenMessage>
          <CameraCheckinScanner pending={busy || Boolean(stationCard)} disabled={leaving} onCode={redeem} autoStart framed overlay={card} />
          {/* The member's own result is the green card; only a refusal or a
              lost save shows here, since the card already says "Checked in". */}
          {receipt && receipt.kind !== "ok" && receipt.kind !== "already" && feedback}
          {codeForm}
          <button ref={leaveRef} type="button" className="event-station__leave" onClick={() => setLeaving(true)}>{t("eventCheckin.leave")}</button>
        </div>
        {leaving && (
          <div className="event-station__confirm-backdrop">
            <div className="event-station__confirm" role="alertdialog" aria-modal="true" aria-labelledby={`${headingId}-leave`} aria-describedby={`${headingId}-leave-body`}>
              <h3 id={`${headingId}-leave`}>{t("eventCheckin.leaveTitle")}</h3>
              <p id={`${headingId}-leave-body`}>{t("eventCheckin.leaveBody")}</p>
              <div className="event-station__confirm-actions">
                <button ref={stayRef} type="button" className="cwk-btn cwk-btn--green" onClick={() => setLeaving(false)}>{t("eventCheckin.stay")}</button>
                <button type="button" className="cwk-btn cwk-btn--ghost" onClick={leaveStation}>{t("eventCheckin.leaveConfirm")}</button>
              </div>
            </div>
          </div>
        )}
      </dialog>
    );
  }

  return (
    <section className="event-checkin" aria-labelledby={headingId} data-testid="event-checkin-view">
      <div className="event-checkin__top">
        <button type="button" className="cwk-btn cwk-btn--ghost event-checkin__back" onClick={onBack}>{t("eventCheckin.back")}</button>
        <div className="event-checkin__heading">
          <h2 id={headingId} ref={deskHeadingRef} tabIndex={-1}>{t("eventCheckin.title", { title: event.title })}</h2>
          {event.startsLabel && <p className="event-checkin__when">{event.startsLabel}{event.location ? ` · ${event.location}` : ""}</p>}
        </div>
        <SpokenMessage as="div" className="event-checkin__count">
          <span className="event-checkin__figure">{checkedIn}</span>
          <span className="event-checkin__figure-label">{t("eventCheckin.countLabel", { expected: expectedCount })}</span>
          {walkIns > 0 && <span className="event-checkin__walkins">{t("eventCheckin.walkIns", { count: walkIns })}</span>}
        </SpokenMessage>
        <button ref={startStationRef} type="button" className="cwk-btn cwk-btn--gold event-checkin__station" onClick={startStation} aria-describedby={`${headingId}-station`}>
          {t("eventCheckin.startStation")}
        </button>
        <p id={`${headingId}-station`} className="event-checkin__station-note">{t("eventCheckin.startStationNote")}</p>
      </div>
      <div className="event-checkin__panes">
        <div className="event-checkin__pane event-checkin__pane--scan">
          <h3>{t("eventCheckin.scanTitle")}</h3>
          <CameraCheckinScanner pending={busy} onCode={redeem} framed />
          {feedback}
          {codeForm}
          <button type="button" className="cwk-btn cwk-btn--soft" aria-expanded={walkInHelp} aria-controls={walkInId} onClick={() => {
            setWalkInHelp((open) => !open);
            codeRef.current?.focus();
          }}>{t("eventCheckin.walkIn")}</button>
          {walkInHelp && <p id={walkInId} className="event-checkin__walkin-help">{t("eventCheckin.walkInHelp")}</p>}
        </div>
        <div className="event-checkin__pane event-checkin__pane--list">
          <h3>{t("eventCheckin.listTitle")}</h3>
          <label className="cwk-form__label">{t("eventCheckin.search")}
            <input type="search" value={query} onChange={(change) => setQuery(change.target.value)} autoComplete="off" />
          </label>
          {expected.status === "loading" && <p className="cwk-empty" role="status">{t("eventCheckin.listLoading")}</p>}
          {expected.status === "error" && (
            <div className="cwk-empty">
              <p role="alert">{t(expected.key)}</p>
              <button type="button" className="cwk-btn cwk-btn--ghost" onClick={() => void readExpected()}>{t("eventCheckin.tryAgain")}</button>
            </div>
          )}
          {expected.status === "ready" && rows.length === 0 && <p className="cwk-empty">{t("eventCheckin.listEmpty")}</p>}
          {rows.length > 0 && shownRows.length === 0 && <SpokenMessage className="cwk-empty">{t("eventCheckin.listNoMatch")}</SpokenMessage>}
          {shownRows.length > 0 && (
            <ul className="event-checkin__list" aria-label={t("eventCheckin.listTitle")}>
              {shownRows.map((row, index) => {
                const time = row.checkedInAt ? checkinTimeText(row.checkedInAt, lang, chapterZone) : null;
                return (
                  <li key={`${row.memberName}-${index}`} className={row.checkedInAt ? "event-checkin__row event-checkin__row--in" : "event-checkin__row"}>
                    <span className="event-checkin__name">{row.memberName || t("eventCheckin.nameHidden")}</span>
                    <span className="event-checkin__state">{row.checkedInAt ? t(time ? "eventCheckin.rowIn" : "eventCheckin.stationChecked", { time }) : t("eventCheckin.rowWaiting")}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
      {!eventCheckinOpen(event, nowMs) && <p className="cwk-empty" role="status">{t("eventCheckin.windowClosed")}</p>}
    </section>
  );
}
