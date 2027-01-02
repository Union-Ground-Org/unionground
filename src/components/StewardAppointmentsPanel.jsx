import { Component, Fragment, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { BusyButton } from "./BusyControls.jsx";
import { runBusyWrite } from "../lib/busyWrite.js";
import { appointmentWindowsError } from "../lib/stewardAvailability.js";
import { withLoadDeadline } from "../lib/loadDeadline.js";
import { CalendarDays } from "lucide-react";
import { Dialog } from "./Dialog.jsx";
import { QueuePager } from "./QueuePager.jsx";
import { Chip } from "./Chip.jsx";
import { appointmentTone } from "../lib/statusTone.js";
import { useLang } from "../lib/LanguageContext.jsx";
import { sharedDemoPracticeRefusalKey } from "../lib/rpcErrorText.js";
import { WorkspaceCardTitle } from "./WorkspacePages.jsx";
import { countKey, dateTimeFormat, localeFor } from "../lib/i18n.js";
import { formatCount } from "../lib/formatCount.js";
import { usePagedQueue } from "../lib/usePagedQueue.js";
import "./StewardAppointmentsPanel.css";
import { useDeviceParityState } from "../lib/deviceParity.js";
import { useDropForms, useKeptAgain, useKeptForm, useKeptScope } from "../lib/keptDrafts.jsx";
import { useKeptFields } from "../lib/keptFields.js";
import { KeptClashes } from "./KeptClashes.jsx";
import { CALENDAR_OAUTH_AUTHORIZE_URLS } from "../features/calendarFreeBusy/config.js";
import { formatGroupTimestamp, formatGroupTimestampRange } from "../lib/easternTimestamp.js";
import { timeZoneChoices, useGroupTimeZones, usePersonTimeZone, zoneChoicesKeeping, zoneForGroup, zonePlaceLabel } from "../lib/groupTimeZones.js";
import { homeViewerTimeZone } from "../lib/homeFeed.js";
import { BOOKING_TIME_ZONES } from "../lib/appointmentDetailsApi.js";
import SpokenMessage from "./SpokenMessage.jsx";

// Steward side of appointments (REQ-UG-STEWARD-APPOINTMENTS-20260801):
// the desk panel (upcoming + outcomes + no-show count) and the availability
// editor (weekly windows, notice, buffers, daily cap, blackouts, accepting
// flag). Lives inside StewardView's cwk-* anatomy; loads its own payload like
// useDesk so the member snapshot never carries another member's data.

const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6];
const FIRST_PAGE_WAIT_MS = 300;
const OAUTH_STATUS_WAIT_MS = 5_000;
const OAUTH_AUTHORIZE_HOSTS = new Set(
  Object.values(CALENDAR_OAUTH_AUTHORIZE_URLS).map((url) => new URL(url).hostname),
);

// The start endpoint builds the authorization URL, but the panel still fails
// closed: it navigates only to https on a calendar provider host it knows.
function isApprovedAuthorizationUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && OAUTH_AUTHORIZE_HOSTS.has(url.hostname);
  } catch {
    return false;
  }
}

function loadOAuthStatusOnce(api, statusPromiseRef) {
  if (statusPromiseRef.current) return statusPromiseRef.current;
  if (typeof api.loadOAuthStatus !== "function") return Promise.resolve(null);
  const pending = Promise.resolve().then(() => api.loadOAuthStatus());
  statusPromiseRef.current = pending;
  pending.then(
    () => { if (statusPromiseRef.current === pending) statusPromiseRef.current = null; },
    () => { if (statusPromiseRef.current === pending) statusPromiseRef.current = null; },
  );
  return pending;
}

async function resolveOAuthStatusWithin(pending, reloadExpired) {
  let timeoutId;
  try {
    return await Promise.race([
      // A mount-time request can expire partway through this click's wait.
      // Refresh it once within the same five-second budget, rather than
      // treating its timeout as evidence that a provider is unconfigured.
      pending.catch((error) => error?.name === "TimeoutError" ? reloadExpired() : null).catch(() => null),
      new Promise((resolve) => {
        timeoutId = window.setTimeout(() => resolve(null), OAUTH_STATUS_WAIT_MS);
      }),
    ]);
  } finally {
    window.clearTimeout(timeoutId);
  }
}

// Localized weekday names without a hand-kept array: Jan 2023 starts on a
// Sunday, so day (1 + weekday) of that month IS that weekday.
function weekdayName(weekday, lang, width = "long") {
  return new Intl.DateTimeFormat(localeFor(lang), { weekday: width, timeZone: "UTC" })
    .format(new Date(Date.UTC(2023, 0, 1 + weekday)));
}

// Blackout rows carry a Postgres `date` — a calendar day with no instant in
// it. Read back through a local-time formatter, `2036-08-24` lands on UTC
// midnight and renders as the 23rd for every viewer west of Greenwich, so the
// day is both parsed and formatted in UTC and the label names the day the
// steward blocked.
function blackoutDateLabel(value, lang) {
  return dateTimeFormat(lang, { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" })
    .format(new Date(`${value}T00:00:00Z`));
}

function minutesToTimeValue(minutes) {
  if (minutes === null) return "";
  const h = String(Math.floor(minutes / 60)).padStart(2, "0");
  const m = String(minutes % 60).padStart(2, "0");
  return `${h}:${m}`;
}

// A time of day of the weekly hours; the window's Time zone field names its zone.
function clockText(minutes, lang) {
  return dateTimeFormat(lang, { hour: "numeric", minute: "2-digit", timeZone: "UTC" }).format(new Date(minutes * 60_000)); // zone-labelled
}

function timeValueToMinutes(value) {
  if (!value) return null;
  const [h, m] = String(value).split(":").map(Number);
  return h * 60 + m;
}

function whenLabel(value, lang, timeZone) {
  return formatGroupTimestamp(value, lang, timeZone, { weekday: "short" })?.text || "";
}

function localDateKey(value) {
  return new Date(value).toLocaleDateString("en-CA");
}

function addDays(value, days) {
  const next = new Date(value);
  next.setDate(next.getDate() + days);
  return next;
}


// A cancelled booking whose start is still ahead was never held: it is not
// recent history, so the desk lists it under its own heading.
function recentIsCancelledAhead(item, now) {
  return item?.status === "cancelled" && new Date(item.startsAt).getTime() > now;
}

// The two lists page server-side (sol PR #734 F9) with no search or filter —
// the params objects stay empty, but each queue needs its own stable identity
// so usePagedQueue's paramsEqual adoption never cross-fires.
const UPCOMING_DEFAULTS = {};
const RECENT_DEFAULTS = {};

export function appointmentDeskHasHours(desk) {
  return Array.isArray(desk?.windows) && desk.windows.length > 0;
}

export function appointmentDeskEmptyKey(desk) {
  if (!appointmentDeskHasHours(desk)) return "appt.deskEmpty";
  return desk.schedule?.accepting === false ? "appt.deskEmptyPaused" : "appt.deskEmptyWithHours";
}

function UpcomingAppointmentActions({ t, pending, onPropose, onCancel, onNotice }) {
  const cancelRef = useRef(null);
  const [failure, setFailure] = useState("");

  function cancel() {
    setFailure("");
    void onCancel((message) => {
      if (cancelRef.current) setFailure(message);
      else onNotice(message);
    });
  }

  return (
    <>
      <div className="cwk-actions">
        <button className="cwk-btn cwk-btn--soft" type="button" onClick={onPropose}>
          {t("appt.proposeTime")}
        </button>
        <BusyButton ref={cancelRef} className="cwk-btn cwk-btn--ghost cwk-btn--destructive" type="button" pending={pending} onClick={cancel}>
          {t("appt.cancel")}
        </BusyButton>
      </div>
      {failure && <p className="mappt-alert" role="alert">{failure}</p>}
    </>
  );
}

function AppointmentOutcomeActions({ t, completing, markingNoShow, onMark, onNotice }) {
  const actionsRef = useRef(null);
  const [failure, setFailure] = useState("");

  function mark(outcome) {
    setFailure("");
    void onMark(outcome, (message) => {
      if (actionsRef.current) setFailure(message);
      else onNotice(message);
    });
  }

  return (
    <>
      <div className="cwk-actions" ref={actionsRef}>
        <BusyButton className="cwk-btn cwk-btn--soft" type="button" pending={completing} onClick={() => mark("completed")}>
          {t("appt.markCompleted")}
        </BusyButton>
        <BusyButton className="cwk-btn cwk-btn--ghost" type="button" pending={markingNoShow} onClick={() => mark("no_show")}>
          {t("appt.markNoShow")}
        </BusyButton>
      </div>
      {failure && <p className="mappt-alert" role="alert">{failure}</p>}
    </>
  );
}

export function StewardAppointmentsPanel({ api, onNotice, chapterId = null }) {
  const keeper = useKeptScope();
  const [editorOpen, setEditorOpen] = useDeviceParityState("steward.appointments.editorOpen", false);
  const [scope, setScope] = useState({ api, chapterId, generation: 0 });
  if (scope.api !== api || scope.chapterId !== chapterId) {
    // Retire the loaded desk with its editor. A new editor alone would
    // initialize from the previous account's hours while the read is pending.
    setScope({ api, chapterId, generation: scope.generation + 1 });
    return null;
  }
  return <AppointmentsDesk key={`${keeper}:${scope.generation}`} api={api} onNotice={onNotice} chapterId={chapterId}
    editorOpen={editorOpen} setEditorOpen={setEditorOpen} />;
}

function AppointmentsDesk({ api, onNotice, chapterId, editorOpen, setEditorOpen }) {
  const { t, lang } = useLang();
  const zones = useGroupTimeZones()?.zones;
  const viewerZone = homeViewerTimeZone(zones, chapterId);
  const owningZone = zoneForGroup(zones, { chapterId });
  const [desk, setDesk] = useState(null);
  const [firstPage, setFirstPage] = useState(null);
  const [error, setError] = useState("");
  const setupHeading = useId();
  const availabilityReceiptId = useId();
  const availabilityButtonRef = useRef(null);
  const [availabilitySavedFor, setAvailabilitySavedFor] = useState(null);
  const availabilitySaved = availabilitySavedFor === api;
  const [busyKeys, setBusyKeys] = useState(() => new Set());
  // Synchronous write lock (record 8435): refuses a second activation before
  // React commits the busy state.
  const busyWriteRef = useRef(new Set());
  const [reschedule, setReschedule] = useState(null);
  const deskRef = useRef(null);
  const loadGeneration = useRef(0);
  const retired = useRef(false);
  // Once the timer fires or the desk loads, this mount has used its early read.
  const firstPageAttempt = useRef(null);

  const reload = useCallback(async () => {
    const generation = ++loadGeneration.current;
    const isCurrent = () => !retired.current && generation === loadGeneration.current;
    try {
      const nextDesk = await withLoadDeadline(() => api.loadAppointments());
      if (!isCurrent()) return;
      const reply = firstPageAttempt.current?.reply;
      firstPageAttempt.current = {};
      const early = reply?.api === api ? reply.page : null;
      setDesk(nextDesk);
      setFirstPage(null);
      setError("");
      const rows = nextDesk?.upcoming ?? [];
      const earlyRows = early?.rows ?? [];
      if (early && (early.total !== (nextDesk?.upcomingTotal ?? rows.length)
        || earlyRows.length !== rows.length || earlyRows.some((row, i) => row.id !== rows[i].id))) {
        // The page read started later. If the snapshots differ, take one fresh
        // grouped snapshot without disturbing the usable desk on failure.
        void Promise.resolve().then(() => withLoadDeadline(() => api.loadAppointments())).then((freshDesk) => {
          if (isCurrent()) setDesk(freshDesk);
        }).catch(() => {
          // swallow-ok: the grouped snapshot is usable if the quiet refresh fails.
        });
      }
      return true;
    } catch {
      if (!isCurrent()) return;
      if (firstPageAttempt.current) firstPageAttempt.current = {};
      setFirstPage(null);
      setError(t("appt.deskLoadFailed"));
      return false;
    }
  }, [api, t]);
  // Saved after its page was left: a window reopened on the old hours closes.
  useKeptAgain("appointments.hours", ({ done }) => { if (done) setEditorOpen(false); return reload(); });
  // A committed schedule the refresh could not confirm still belongs on the
  // desk, or a later reopen would resubmit the previous one over it.
  // The same for committed weekly hours, so the desk's empty line and the
  // reopened editor follow what was saved.
  const keepCommittedSchedule = useCallback((schedule, windows = null) => {
    setDesk((current) => current ? {
      ...current,
      schedule: { ...(current.schedule || {}), ...schedule },
      ...(Array.isArray(windows) ? { windows } : {}),
    } : current);
  }, []);

  useEffect(() => {
    retired.current = false;
    let waiting = true;
    // The desk RPC also reads availability, history and counts. On a slow
    // first load, the existing upcoming-page RPC can show bookings sooner.
    // Fast desk replies cancel the extra read.
    const timer = api.loadAppointmentsPage && !firstPageAttempt.current ? setTimeout(async () => {
      const attempt = {};
      firstPageAttempt.current = attempt;
      try {
        const page = await withLoadDeadline(() => api.loadAppointmentsPage({ scope: "upcoming", cursor: null }));
        if (waiting && firstPageAttempt.current === attempt) {
          attempt.reply = { api, page };
          setFirstPage(attempt.reply);
        }
      } catch {
        // The grouped read owns the loading, failure and retry UI.
      }
    }, FIRST_PAGE_WAIT_MS) : null;
    const stopFirstPage = () => {
      waiting = false;
      clearTimeout(timer);
    };
    void reload().then(stopFirstPage);
    return () => {
      stopFirstPage();
      retired.current = true;
      loadGeneration.current += 1;
    };
  }, [api, reload]);

  // One lock per row action, matching the per-key busy set (record 8435).
  function run(work, success, busyKey, reportFailure = onNotice) {
    return runBusyWrite(busyWriteRef, busyKey, () => runNow(work, success, busyKey, reportFailure));
  }

  async function runNow(work, success, busyKey, reportFailure) {
    if (busyKeys.has(busyKey)) return;
    setBusyKeys((prev) => new Set(prev).add(busyKey));
    try {
      await work();
      await reload();
      onNotice(success);
    } catch (error) {
      reportFailure(t(practiceOr(error, "steward.actionFailed")));
    } finally {
      setBusyKeys((prev) => {
        const next = new Set(prev);
        next.delete(busyKey);
        return next;
      });
    }
  }

  // Paged lists (sol PR #734 F9): the desk payload carries page one of each
  // plus its keyset cursor and TRUE windowed total; the hooks own everything
  // after that. Post-action reload() re-enters seed adoption, so an outcome
  // landing always re-serves fresh server rows. Old api doubles without the
  // pager method degrade to the seeded page (null fetcher never fetches).
  const upcomingSeed = useMemo(() => (desk ? { rows: desk.upcoming || [], cursor: desk.upcomingCursor ?? null, total: desk.upcomingTotal ?? (desk.upcoming || []).length } : null), [desk]);
  const recentSeed = useMemo(() => (desk ? { rows: desk.recent || [], cursor: desk.recentCursor ?? null, total: desk.recentTotal ?? (desk.recent || []).length } : null), [desk]);
  const upcomingFetch = useCallback((opts) => api.loadAppointmentsPage({ scope: "upcoming", cursor: opts.cursor }), [api]);
  const recentFetch = useCallback((opts) => api.loadAppointmentsPage({ scope: "recent", cursor: opts.cursor }), [api]);
  const upcomingQ = usePagedQueue(upcomingSeed, api.loadAppointmentsPage ? upcomingFetch : null, UPCOMING_DEFAULTS);
  const recentQ = usePagedQueue(recentSeed, api.loadAppointmentsPage ? recentFetch : null, RECENT_DEFAULTS);
  const earlyPage = !desk && !error && firstPage?.api === api ? firstPage.page : null;
  const upcoming = desk ? upcomingQ.rows : earlyPage?.rows ?? [];
  const upcomingTotal = desk ? upcomingQ.total ?? upcoming.length : earlyPage?.total;
  const recent = recentQ.rows;
  // The now() partition decides which action set a row offers (cancel before
  // the end, outcome marking after). A minute tick keeps it honest while the
  // panel stays open — without it a meeting that ended on screen kept
  // offering Cancel, which the server refuses (sol PR #736).
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const hasHours = appointmentDeskHasHours(desk);
  const deskHistory = (desk?.stats?.completed30d ?? 0) + (desk?.stats?.noShows30d ?? 0) > 0;

  return (
    <section ref={deskRef} id="steward-appointments" className="cwk-panel role-section-target" tabIndex="-1" aria-label={t("appt.deskTitle")}>
      <div className="cwk-panel__head">
        <div className="cwk-panel__heading">
          <WorkspaceCardTitle as="span" className="cwk-panel__title">{t("appt.deskTitle")}</WorkspaceCardTitle>
          {/* The TRUE windowed total, not the loaded slice — the count must
              never under-report the desk (sol PR #734 F9). */}
          {/* The chip names what it counts. */}
          {upcomingTotal != null && <span className="cwk-count">{t(countKey("appt.upcomingCount", upcomingTotal), { count: formatCount(upcomingTotal, lang) })}</span>}
        </div>
        {/* A failed first load leaves desk null, so the loading sentence used
            to sit right above the failure card. The note only speaks while
            there is something true to say (UX-UG-STEWARD-APPOINTMENTS-DESK-LOADING-COPY-UNDER-ERROR-20260920). */}
        {/* #9596 (D3-10): "0 completed · 0 no-shows" over a desk with no
            history read as a record; the line waits until there is one. */}
        {(desk ? deskHistory : !error) && (
          <p className="cwk-panel__note" role={desk ? undefined : "status"}>
            {desk
              ? t("appt.deskSub", { noShows: desk.stats?.noShows30d ?? 0, completed: desk.stats?.completed30d ?? 0 })
              : t("appt.deskLoading")}
          </p>
        )}
      </div>
      {error && (
        <div className="cwk-alert" role="alert">
          <p>{error}</p>
          <button className="cwk-btn cwk-btn--green" type="button" onClick={reload}>{t("steward.tryAgain")}</button>
        </div>
      )}
      {(desk || earlyPage) && (
        <>
          {/* REQ-UG-APPOINTMENTS-EMPTY-STATE-20261102: with no weekly
              hours, setting them is the first task, so the status, what hours
              do and the action sit together instead of a small button at one
              edge and the status at the other. */}
          {desk && (
            <div
              className={hasHours ? "cwk-actions mappt-deskbar" : "mappt-setup"}
              role={hasHours ? undefined : "group"}
              aria-labelledby={hasHours ? undefined : setupHeading}
              aria-describedby={hasHours ? undefined : `${setupHeading}-body`}
            >
              {!hasHours && (
                <>
                  <p className="mappt-setup__title" id={setupHeading}>{t("appt.noScheduleYet")}</p>
                  <p className="mappt-setup__body" id={`${setupHeading}-body`}>{t(upcoming.length === 0 && !upcomingQ.error ? "appt.deskEmpty" : "appt.setupBody")}</p>
                </>
              )}
              <button
                ref={availabilityButtonRef}
                className={hasHours ? "cwk-btn cwk-btn--soft" : "cwk-btn cwk-btn--green"}
                type="button"
                aria-describedby={availabilityReceiptId}
                onClick={() => { setAvailabilitySavedFor(null); setEditorOpen(true); }}
              >
                {t(hasHours ? "appt.editAvailability" : "appt.setAvailability")}
              </button>
              <SpokenMessage as="span" id={availabilityReceiptId} className={availabilitySaved ? "cwk-chip cwk-chip--live" : "sr-only"}>
                {availabilitySaved ? t("appt.availabilitySaved") : ""}
              </SpokenMessage>
              {hasHours && (
                <span className={`cwk-chip ${desk.schedule?.accepting ? "cwk-chip--live" : "cwk-chip--rest"}`}>
                  {desk.schedule
                    ? (desk.schedule.accepting ? t("appt.accepting") : t("appt.notAccepting"))
                    : t("appt.noScheduleYet")}
                </span>
              )}
            </div>
          )}
          {/* The empty line follows the saved hours: "set weekly hours" only
              while none are saved (REQ-UG-STALE-OR-CONTRADICTORY-STATE-AFTER-SAVE-20261030). */}
          {hasHours && upcoming.length === 0 && !upcomingQ.error && <p className="cwk-empty">{t(appointmentDeskEmptyKey(desk))}</p>}
          {upcoming.map((item) => {
            const ended = new Date(item.endsAt).getTime() <= now;
            return (
              <div className="cwk-row mappt-desk-row" key={item.id}>
                <span className="cwk-av" aria-hidden="true"><CalendarDays size={17} /></span>
                <div className="cwk-row__main">
                  <div className="cwk-row__top">
                    <span className="cwk-name">{item.memberName}</span>
                    <span className="cwk-chip cwk-chip--rest">{t(`appt.type.${item.type}`)}</span>
                  </div>
                  <div className="cwk-meta">
                    <span className="cwk-time">{formatGroupTimestampRange(item.startsAt, item.endsAt, lang, viewerZone, owningZone)}</span>
                    <span className="cwk-note">{t("appt.minutes", { minutes: item.durationMinutes })} · {t(`appt.reason.${item.reasonCategory}`)}</span>
                    <span className="cwk-note">{item.place || t("appt.placeMissing")}</span>
                  </div>
                  {desk && api.loadNotes && <BookingNote api={api} appointmentId={item.id} memberName={item.memberName} />}
                  {desk && (ended ? (
                    <AppointmentOutcomeActions
                      t={t}
                      completing={busyKeys.has(`done-${item.id}`)}
                      markingNoShow={busyKeys.has(`miss-${item.id}`)}
                      onMark={(outcome, reportFailure) => {
                        const completed = outcome === "completed";
                        return run(
                          () => api.markOutcome(item.id, outcome),
                          t(completed ? "appt.markedCompleted" : "appt.markedNoShow"),
                          `${completed ? "done" : "miss"}-${item.id}`,
                          reportFailure,
                        );
                      }}
                      onNotice={onNotice}
                    />
                  ) : (
                    <UpcomingAppointmentActions
                      t={t}
                      pending={busyKeys.has(`cancel-${item.id}`)}
                      onPropose={(event) => setReschedule({ item, opener: event.currentTarget })}
                      onCancel={(reportFailure) => run(
                        () => api.cancelAppointment(item.id),
                        t("appt.stewardCancelled"),
                        `cancel-${item.id}`,
                        reportFailure,
                      )}
                      onNotice={onNotice}
                    />
                  ))}
                </div>
              </div>
            );
          })}
          {desk && <QueuePager query={upcomingQ} />}
          {desk && (recent.length > 0 || recentQ.error) && (
            <>
              {/* get_steward_appointments puts every settled row in `recent`,
                  a cancellation whose date is still ahead included. The list
                  runs newest start first, so those rows lead it: they get
                  their own heading instead of reading as recent history. */}
              {recent.map((item, index) => {
                const cancelledAhead = recentIsCancelledAhead(item, now);
                const headingKey = index === 0 || recentIsCancelledAhead(recent[index - 1], now) !== cancelledAhead
                  ? (cancelledAhead ? "appt.cancelledAheadTitle" : "appt.recentTitle") : null;
                return <Fragment key={item.id}>
                {headingKey && <p className="cwk-panel__note mappt-recent-head">{t(headingKey)}</p>}
                <div className="cwk-row">
                  <div className="cwk-row__main">
                    <div className="cwk-row__top">
                      <span className="cwk-name">{item.memberName}</span>
                      <Chip tone={appointmentTone(item.status, item.endsAt, now)} size="compact" className="cwk-chip" data-status={item.status}>{t(`appt.status.${item.status}`)}</Chip>
                    </div>
                    <div className="cwk-meta">
                      <span className="cwk-time">{formatGroupTimestampRange(item.startsAt, item.endsAt, lang, viewerZone, owningZone)}</span>
                      <span className="cwk-note">{t(`appt.type.${item.type}`)}</span>
                      <span className="cwk-note">{item.place || t("appt.placeMissing")}</span>
                    </div>
                    {api.loadNotes && <BookingNote api={api} appointmentId={item.id} memberName={item.memberName} />}
                  </div>
                </div>
                </Fragment>;
              })}
              {recent.length === 0 && <p className="cwk-panel__note mappt-recent-head">{t("appt.recentTitle")}</p>}
              <QueuePager query={recentQ} navigationLabel={`${t("pager.navigation")}: ${t("appt.recentTitle")}`} />
            </>
          )}
        </>
      )}
      {editorOpen && desk && (
        <AvailabilityEditor
          desk={desk}
          api={api}
          onAvailabilitySaved={() => setAvailabilitySavedFor(api)}
          onSaved={reload}
          onScheduleCommitted={keepCommittedSchedule}
          onClose={() => setEditorOpen(false)}
          returnFocusRef={availabilityButtonRef}
        />
      )}
      {reschedule && (
        <StewardRescheduleDialog viewerZone={viewerZone} owningZone={owningZone} item={reschedule.item} opener={reschedule.opener} deskRef={deskRef} api={api} lang={lang}
          onClose={() => setReschedule(null)} onSaved={reload} onNotice={onNotice} />
      )}
    </section>
  );
}

function StewardRescheduleDialog({ item, opener, deskRef, api, lang, viewerZone, owningZone, onClose, onSaved, onNotice }) {
  const { t } = useLang();
  const [slots, setSlots] = useState(null);
  const [selected, setSelected] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const receiptId = useId();
  const bodyRef = useRef(null);
  const savedRef = useRef(false);
  const returnFocusRef = useMemo(() => ({
    get current() {
      // A successful proposal replaces the booking. Focus the desk even if
      // its refresh has not yet removed the old opener.
      return !savedRef.current && opener.isConnected ? opener : deskRef.current;
    },
  }), [deskRef, opener]);
  // Synchronous write lock (record 8435): refuses a second activation before
  // React commits the busy state.
  const busyWriteRef = useRef(new Set());

  useEffect(() => {
    let live = true;
    api.slots({ type: item.type, duration: item.durationMinutes,
      from: localDateKey(new Date()), to: localDateKey(addDays(new Date(), 13)) })
      .then((result) => { if (live) setSlots(result?.slots || []); })
      .catch(() => { if (live) { setSlots([]); setError(t("appt.slotsFailed")); } });
    return () => { live = false; };
  }, [api, item, t]);

  function confirm() {
    return runBusyWrite(busyWriteRef, "reschedule", () => confirmNow());
  }

  async function confirmNow() {
    if (!selected || busy) return;
    setBusy(true);
    try {
      await api.rescheduleAppointment(item.id, selected);
    } catch (error) {
      setError(t(practiceOr(error, "appt.rescheduleFailed")));
      setBusy(false);
      return;
    }
    if (bodyRef.current?.closest('.dialog-backdrop:not([data-state="closing"])')) {
      savedRef.current = true;
      setSaved(true);
      setBusy(false);
    } else {
      onNotice(t("appt.proposedTime"));
    }
    await onSaved();
  }

  return (
    <Dialog eyebrow={t("appt.proposeEyebrow")} title={t("appt.proposeTitle", { name: item.memberName })}
      onClose={onClose} bodyRef={bodyRef} returnFocusRef={returnFocusRef} wide>
      <p className="mappt-summaryline">{t(`appt.type.${item.type}`)} · {t("appt.minutes", { minutes: item.durationMinutes })}</p>
      {!saved && <>
        {slots === null && <p className="mappt-loading">{t("appt.slotsLoading")}</p>}
        {error && <p className="mappt-alert" role="alert">{error}</p>}
        {slots?.length === 0 && !error && <p className="mappt-alert">{t("appt.slotsEmpty")}</p>}
        <div className="mappt-times" aria-label={t("appt.pickTime")}>
          {(slots || []).map((slot) => (
            <button key={slot.startsAt} type="button" aria-pressed={selected === slot.startsAt}
              className={`mappt-time${selected === slot.startsAt ? " mappt-time--on" : ""}`}
              onClick={() => setSelected(slot.startsAt)}>{formatGroupTimestampRange(slot.startsAt, slot.endsAt, lang, viewerZone, owningZone)}</button>
          ))}
        </div>
      </>}
      <SpokenMessage id={receiptId} className={saved ? "mappt-alert" : "sr-only"}>
        {saved ? t("appt.proposedTime") : ""}
      </SpokenMessage>
      <div className="mappt-wizardnav">
        {!saved && <button type="button" className="dialog-secondary" onClick={onClose}>{t("appt.keep")}</button>}
        <BusyButton type="button" className="dialog-primary" pending={busy} disabled={!selected} disabledReason={t("appt.pickTimeFirst")}
          aria-describedby={saved ? receiptId : undefined} onClick={saved ? onClose : confirm}>
          {t(saved ? "dialogs.close" : busy ? "appt.rescheduling" : "appt.rescheduleConfirm")}
        </BusyButton>
      </div>
    </Dialog>
  );
}

function blackoutRangeLabel(row, lang, t) {
  return t("appt.blackoutRange", {
    start: blackoutDateLabel(row.startDate, lang),
    end: blackoutDateLabel(row.endDate, lang),
  });
}

// A shared demo persona's refused appointment or availability
// change says the demo's practice sentence, not that it failed or was denied.
function practiceOr(error, fallbackKey) {
  return sharedDemoPracticeRefusalKey(error) ?? fallbackKey;
}

function blackoutArchiveErrorKey(error, restore) {
  const practice = sharedDemoPracticeRefusalKey(error);
  if (practice) return practice;
  if (error?.code === "42501") return "appt.blackoutArchivePermission";
  if (["PGRST202", "42883"].includes(error?.code)) return "appt.blackoutArchiveUnavailable";
  if (error?.code === "22023") return "appt.blackoutArchiveMissing";
  if (restore) {
    if (error?.code === "23P01") return "appt.blackoutRestoreBooking";
    if (error?.code === "22008") return "appt.blackoutRestorePast";
    if (error?.code === "54000") return "appt.blackoutRestoreLimit";
  }
  return restore ? "appt.blackoutRestoreFailed" : "appt.blackoutArchiveFailed";
}

function ArchivedBlackouts({ api, busy, onRestore }) {
  const { t, lang } = useLang();
  const [cursors, setCursors] = useState([null]);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState(null);
  const cursor = cursors.at(-1);
  useEffect(() => {
    let live = true;
    withLoadDeadline(() => api.loadArchivedBlackouts(cursor)).then((page) => {
      if (live) setResult({ api, cursor, attempt, page });
    }).catch(() => {
      if (live) setResult({ api, cursor, attempt, failed: true });
    });
    return () => { live = false; };
  }, [api, cursor, attempt]);
  const current = result?.api === api && result.cursor === cursor && result.attempt === attempt ? result : null;
  if (!current) return <p role="status" className="cwk-panel__note">{t("appt.blackoutArchiveLoading")}</p>;
  if (current.failed) return <>
    <p role="alert" className="cwk-panel__note">{t("appt.blackoutArchiveLoadFailed")}</p>
    <button type="button" className="cwk-btn cwk-btn--ghost" onClick={() => setAttempt((value) => value + 1)}>{t("appt.blackoutArchiveRetry")}</button>
  </>;
  const { items, next } = current.page;
  return <>
    {!items.length && <p className="cwk-panel__note">{t("appt.blackoutArchiveEmpty")}</p>}
    {items.map((row) => {
      const range = blackoutRangeLabel(row, lang, t);
      return <div className="mappt-windowrow" key={row.id}>
        <span className="cwk-time">{range}</span>
        <BusyButton type="button" className="cwk-btn cwk-btn--ghost" pending={busy}
          aria-label={t("appt.restoreBlackoutNamed", { range })} onClick={() => onRestore(row.id)}>
          {t("appt.restoreBlackout")}
        </BusyButton>
      </div>;
    })}
    {cursors.length > 1 && <button type="button" className="cwk-btn cwk-btn--ghost" onClick={() => setCursors((values) => values.slice(0, -1))}>{t("appt.blackoutArchivePrevious")}</button>}
    {next && <button type="button" className="cwk-btn cwk-btn--ghost" onClick={() => setCursors((values) => [...values, next])}>{t("appt.next")}</button>}
  </>;
}

// useKeptFields restores and discards drafts directly on the form. Capture
// the actual selection just before React replaces the options, including an
// edit restored without a change event. Keep the same focused select.
class AvailabilityZone extends Component {
  getSnapshotBeforeUpdate(previous) {
    return previous.released !== this.props.released ? this.props.fieldRef.current.value : null;
  }

  componentDidUpdate(_previous, _state, choice) {
    const field = this.props.fieldRef.current;
    if (choice !== null && (!field.options || Array.from(field.options).some((option) => option.value === choice))) {
      field.value = choice;
    }
  }

  render() {
    const { fieldRef, defaultValue, typeExample, onChange, children } = this.props;
    return typeExample
      ? <input ref={fieldRef} name="timezone" defaultValue={defaultValue} placeholder={typeExample} autoComplete="off" spellCheck={false} />
      : <select ref={fieldRef} name="timezone" defaultValue={defaultValue} onChange={onChange}>{children}</select>;
  }
}

function AvailabilityEditor({ desk, api, onAvailabilitySaved, onSaved, onScheduleCommitted = null, onClose, returnFocusRef = null }) {
  const { t, lang } = useLang();
  const providerAvailabilityId = useId();
  const weekdayGroupId = useId();
  const schedule = desk.schedule || {
    timezone: null, minNoticeMinutes: 240, bufferBeforeMinutes: 10,
    bufferAfterMinutes: 10, maxPerDay: 6, accepting: true,
  };
  // Booking hours start on the steward's own zone (their
  // group's), offer the full world list, and keep a saved zone selectable.
  const personTimeZone = usePersonTimeZone();
  const groupZones = useGroupTimeZones();
  const zonesReleased = groupZones?.zones?.released === true;
  // The clock the server saves for an empty zone: that of the chapter open
  // there, which another tab may have changed.
  const homeZone = groupZones?.zones?.homeTimeZone ?? groupZones?.zones?.personTimeZone;
  // With no saved zone and group clocks released, the field starts on "your
  // group's time zone", sent empty, so the server sets the steward's own
  // group clock at save time (private.person_time_zone): a zone read here
  // could be out of date by then. When the read has answered, the
  // option names that zone. A pending or failed read only has New York's
  // display fallback, so that guess is never sent either. While the switch is
  // held and the read has answered, the field starts on the zone it shows and
  // sends it, as before. A read that was pending when the editor opened
  // and then answers held moves an untouched field onto the shown zone too; otherwise the choice is kept for the editor's life
  // so it never vanishes.
  const [noSavedZone] = useState(() => !schedule.timezone);
  const groupZoneUnresolved = Boolean(groupZones) && (groupZones.ready === false || groupZones.readFailed === true);
  const groupZoneKnown = Boolean(groupZones) && !groupZoneUnresolved && Boolean(homeZone);
  const [emptyZoneChoice, setEmptyZoneChoice] = useState(() => noSavedZone && (zonesReleased || groupZoneUnresolved));
  const [zoneTouched, setZoneTouched] = useState(false);
  const zoneField = useRef(null);
  useEffect(() => {
    // A draft can restore a choice without firing onChange. Only replace a blank field.
    if (emptyZoneChoice && !zoneTouched && groupZones && !groupZoneUnresolved && !zonesReleased && zoneField.current?.value === "") {
      setEmptyZoneChoice(false);
    }
  }, [emptyZoneChoice, zoneTouched, groupZones, groupZoneUnresolved, zonesReleased]);
  const scheduleZone = schedule.timezone || (emptyZoneChoice ? "" : personTimeZone);
  const scheduleZones = useMemo(() => zoneChoicesKeeping(scheduleZone, timeZoneChoices()), [scheduleZone]);
  const [windows, setWindows] = useDeviceParityState("steward.appointments.windows", () => (desk.windows || []).map((w) => ({ ...w })));
  const [blackoutStart, setBlackoutStart] = useDeviceParityState("steward.appointments.blackoutStart", "");
  const [blackoutEnd, setBlackoutEnd] = useDeviceParityState("steward.appointments.blackoutEnd", "");
  const blackoutProblem = !blackoutStart ? "appt.blackoutNeedsStart"
    : !blackoutEnd ? "appt.blackoutNeedsEnd"
      : Date.parse(blackoutEnd) < Date.parse(blackoutStart) ? "appt.blackoutEndBeforeStart" : null;
  const [writing, setBusy] = useState(false);
  const [rereading, setRereading] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [archiveRevision, setArchiveRevision] = useState(0);
  // Synchronous write lock (record 8435): refuses a second activation before
  // React commits the busy state.
  const busyWriteRef = useRef(new Set());
  // UX-UG-AVAILABILITY-EDITOR-OUTCOMES-UNDER-MODAL-BACKDROP-20260920: every
  // outcome that leaves this sheet open belongs inside the Dialog. The app
  // toast is a sibling of the modal tree, so useModalIsolation marks it inert
  // and aria-hidden and the backdrop dims it: sighted stewards saw an
  // unchanged sheet and screen-reader users heard nothing. { tone, text } —
  // "error" renders role="alert", "status" renders role="status".
  const [outcome, setOutcome] = useState(null);
  const outcomeRef = useRef(null);
  // Typed and not saved: the plain fields, and beside them the weekly hours
  // and the dates to block, with the hours they were written against.
  const dropForms = useDropForms();
  const here = useRef(true);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  const savedWeek = desk.windows || [];
  const weekText = JSON.stringify(savedWeek);
  const typedOver = useRef(savedWeek); // the saved hours the typed ones were written over
  if (JSON.stringify(windows) === weekText) typedOver.current = savedWeek;
  const kept = useKeptFields("appointments.hours", {
    label: () => t("steward.leave.hours"),
    also: {
      read: () => {
        const changed = JSON.stringify(windows) !== weekText;
        return changed || blackoutStart || blackoutEnd ? { windows: changed ? windows : null, over: typedOver.current, blackoutStart, blackoutEnd } : null;
      },
      restore: (value) => {
        if (value.windows) {
          // Day by day: a day left alone shows what is saved now, and one that
          // was changed here and elsewhere says what a save would replace.
          const day = (rows, weekday) => rows.filter((row) => row.weekday === weekday);
          const hours = (rows) => rows.map((row) => `${minutesToTimeValue(row.startMinute)}–${minutesToTimeValue(row.endMinute)}`).join(", ");
          const mine = WEEKDAYS.filter((weekday) => hours(day(value.windows, weekday)) !== hours(day(value.over, weekday)));
          setWindows(WEEKDAYS.flatMap((weekday) => day(mine.includes(weekday) ? value.windows : savedWeek, weekday)));
          const both = mine.filter((weekday) => hours(day(savedWeek, weekday)) !== hours(day(value.over, weekday)) && hours(day(savedWeek, weekday)) !== hours(day(value.windows, weekday)));
          // From here on the hours stand over the week shown, but a day that
          // still clashes keeps its own, so the next visit says it again.
          typedOver.current = WEEKDAYS.flatMap((weekday) => day(both.includes(weekday) ? value.over : savedWeek, weekday));
          if (both.length) setOutcome({ tone: "error", text: t("steward.leave.hoursChanged", { hours: both.map((weekday) => `${weekdayName(weekday, lang)} ${day(savedWeek, weekday).map((row) => `${clockText(row.startMinute, lang)}–${clockText(row.endMinute, lang)}`).join(", ") || t("appt.dayOff")}`).join("; ") }) });
        }
        setBlackoutStart(value.blackoutStart);
        setBlackoutEnd(value.blackoutEnd);
      },
      reset: () => { setWindows((desk.windows || []).map((w) => ({ ...w }))); setBlackoutStart(""); setBlackoutEnd(""); },
    },
  });
  const busy = writing || kept.saving;
  const fieldLabel = (name) => {
    const key = { "accepting=on": "acceptingLabel", timezone: "timezoneLabel", minNotice: "minNoticeLabel", bufferBefore: "bufferBeforeLabel", bufferAfter: "bufferAfterLabel",
      maxPerDay: "maxPerDayLabel", bookingTitle: "detailsTitle", bookingLocation: "detailsLocation", bookingAudience: "detailsAudience", bookingStartsOn: "detailsStartsOn" }[name];
    return key ? t(`appt.${key}`) : "";
  };
  const fieldValue = (name, value) => (name === "timezone" ? zonePlaceLabel(value, lang) || t("appt.timezoneYourGroup")
    : name === "minNotice" ? t({ 60: "appt.notice1h", 240: "appt.notice4h", 1440: "appt.notice1d", 2880: "appt.notice2d" }[value])
      : name.startsWith("buffer") ? t("appt.minutes", { minutes: value })
        : name === "bookingStartsOn" ? blackoutDateLabel(value, lang) : value);
  useEffect(() => {
    // Save sits at the bottom of a long sheet. Bring a refused/partial save
    // into view and keep keyboard focus inside the dialog.
    if (outcome?.tone === "error") outcomeRef.current?.focus();
  }, [outcome]);
  // REQ-UG-CALENDAR-REMINDERS-APPOINTMENTS-WORKLOAD-20261030: the
  // booking hours' title, location, audience note and first date.
  // null while loading, { failed: true } when the read failed (no detail
  // write is sent then, so a save cannot clear what could not be read), or
  // the saved row ({} when none was ever set).
  const [details, setDetails] = useState(null);
  const [detailsAttempt, setDetailsAttempt] = useState(0);
  useEffect(() => {
    if (!api.loadScheduleDetails) { setDetails({}); return undefined; }
    let live = true;
    setDetails(null);
    api.loadScheduleDetails().then((row) => { if (live) setDetails(row || {}); }).catch(() => { if (live) setDetails({ failed: true }); });
    return () => { live = false; };
  }, [api, detailsAttempt]);
  const detailsReady = Boolean(details && !details.failed);
  const [oauthStatus, setOauthStatus] = useState(null);
  const [importStatus, setImportStatus] = useState(null);
  const [importAttempt, setImportAttempt] = useState(0);
  const oauthStatusPromiseRef = useRef(null);
  const oauthStatusReadRef = useRef(null);

  useEffect(() => {
    let live = true;
    let latestStatus = null;
    setOauthStatus(null);
    let readGeneration = 0;
    // Observe every read, including a click's replacement after the mount
    // timeout. It may finish after the bounded click wait; its configured
    // status must still make the committed pending connection reconnectable.
    const read = () => {
      // A Request may finish after the mount read published configuration.
      // Reuse that result even when the click captured an earlier render.
      if (latestStatus) return Promise.resolve(latestStatus);
      const generation = ++readGeneration;
      const pending = loadOAuthStatusOnce(api, oauthStatusPromiseRef);
      pending.then((result) => {
        if (live && generation === readGeneration) {
          latestStatus = result?.ok ? result : null;
          setOauthStatus(latestStatus ?? false);
        }
      }, () => {
        if (live && generation === readGeneration) setOauthStatus(false);
      });
      return pending;
    };
    oauthStatusReadRef.current = read;
    read();
    return () => {
      live = false;
      oauthStatusReadRef.current = null;
      oauthStatusPromiseRef.current = null;
    };
  }, [api]);

  useEffect(() => {
    if (typeof api.loadImportStatus !== "function") return undefined;
    let live = true;
    setImportStatus(null);
    withLoadDeadline(() => api.loadImportStatus()).then((result) => {
      if (live) setImportStatus(Array.isArray(result) ? result : false);
    }, () => {
      if (live) setImportStatus(false);
    });
    return () => { live = false; };
  }, [api, importAttempt]);

  function saveSettings(event) {
    return runBusyWrite(busyWriteRef, "availability", () => saveSettingsNow(event), event);
  }

  async function saveSettingsNow(event) {
    event.preventDefault();
    if (busy) return;
    const windowsError = appointmentWindowsError(windows);
    if (windowsError) {
      setOutcome({ tone: "error", text: t(windowsError) });
      return;
    }
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setOutcome(null);
    let settingsSaved = false;
    const submitted = {
      timezone: String(form.get("timezone") || "").trim() || null,
      minNoticeMinutes: parseInt(form.get("minNotice"), 10),
      bufferBeforeMinutes: parseInt(form.get("bufferBefore"), 10),
      bufferAfterMinutes: parseInt(form.get("bufferAfter"), 10),
      maxPerDay: parseInt(form.get("maxPerDay"), 10),
      accepting: form.get("accepting") === "on",
    };
    try {
      const savedWindows = windows.map((w) => ({
        weekday: w.weekday, startMinute: w.startMinute, endMinute: w.endMinute,
      }));
      await kept.send(async () => {
        await api.setSchedule(submitted);
        // The schedule is committed from here on: any later failure keeps it.
        settingsSaved = true;
        if (api.setScheduleDetails && detailsReady) {
          await api.setScheduleDetails({
            title: form.get("bookingTitle"), location: form.get("bookingLocation"),
            audience: form.get("bookingAudience"), startsOn: form.get("bookingStartsOn") || null,
          });
        }
        await api.setWindows(savedWindows);
      });
      if ((await onSaved()) !== true) onScheduleCommitted?.(submitted, savedWindows);
      // Left meanwhile: what is typed or open by now belongs to a new visit.
      if (!here.current) return;
      // The desk was read again meanwhile, so what is saved no longer matches
      // what the fields were compared with.
      dropForms("appointments.hours");
      onAvailabilitySaved();
      onClose();
    } catch (error) {
      // The schedule write committed even though the hours did not: bring the
      // desk up to it before saying so, or a later reopen would resend the old
      // schedule over this commit. reload() reports its own failure; when it
      // could not confirm the desk, keep the committed schedule locally.
      if (settingsSaved && (await onSaved()) !== true) onScheduleCommitted?.(submitted);
      setOutcome({ tone: "error", text: t(settingsSaved ? "appt.availabilityPartiallySaved"
        : practiceOr(error, error?.code === "42501" ? "appt.availabilityDenied" : "appt.availabilitySaveFailed")) });
    } finally {
      setBusy(false);
    }
  }

  function addBlackout() {
    return runBusyWrite(busyWriteRef, "availability", () => addBlackoutNow());
  }

  async function addBlackoutNow() {
    if (busy || blackoutProblem) return;
    setBusy(true);
    setOutcome(null);
    try {
      await api.addBlackout(blackoutStart, blackoutEnd);
      await onSaved();
      setOutcome({ tone: "status", text: t("appt.blackoutAdded"), besideBlockDates: true });
      setBlackoutStart("");
      setBlackoutEnd("");
    } catch (error) {
      setOutcome({ tone: "error", text: t(practiceOr(error, "appt.availabilitySaveFailed")), besideBlockDates: true });
    } finally {
      setBusy(false);
    }
  }

  function changeBlackout(id, restore = false) {
    return runBusyWrite(busyWriteRef, "availability", () => changeBlackoutNow(id, restore));
  }

  async function changeBlackoutNow(id, restore) {
    if (busy) return;
    setBusy(true);
    setOutcome(null);
    try {
      if (restore) await api.restoreBlackout(id);
      else await api.archiveBlackout(id);
      // reload answers true only when the desk was read again. When it was
      // not, the change is saved but neither list can show it yet: say so here,
      // beside the dates, and leave the archive list as it was, so the range is
      // never missing from both.
      if ((await onSaved()) !== true) {
        setOutcome({ tone: "error", text: t("appt.blackoutChangeNotShown"), besideBlockDates: true, rereadFor: restore ? "restore" : "archive" });
        return;
      }
      setArchiveRevision((value) => value + 1);
      setOutcome({ tone: "status", text: t(restore ? "appt.blackoutRestored" : "appt.blackoutArchived"), besideBlockDates: true });
    } catch (error) {
      const reason = blackoutArchiveErrorKey(error, restore);
      setOutcome({ tone: "error", text: t(reason), besideBlockDates: true });
    } finally {
      setBusy(false);
    }
  }

  // Try again after a saved change the desk could not show: read the desk
  // again here (reopening Availability does not), and only once it answers
  // refresh the archive and confirm the change.
  function rereadAfterChange(rereadFor) {
    return runBusyWrite(busyWriteRef, "availability", async () => {
      if (busy) return;
      setBusy(true);
      setRereading(true);
      try {
        if ((await onSaved()) !== true) return;
        setArchiveRevision((value) => value + 1);
        setOutcome({ tone: "status", text: t(rereadFor === "restore" ? "appt.blackoutRestored" : "appt.blackoutArchived"), besideBlockDates: true });
      } finally {
        setRereading(false);
        setBusy(false);
      }
    });
  }

  function toggleConnection(provider, connected) {
    return runBusyWrite(busyWriteRef, "availability", () => toggleConnectionNow(provider, connected));
  }

  async function toggleConnectionNow(provider, connected) {
    if (busy) return;
    setBusy(true);
    setOutcome(null);
    try {
      let startFailure = null;
      if (connected) await api.removeConnection(provider);
      else {
        await api.requestConnection(provider);
        const readStatus = oauthStatusReadRef.current || (() => Promise.resolve(null));
        const status = await resolveOAuthStatusWithin(
          readStatus(),
          readStatus,
        );
        const providerOAuthConfigured = status?.providers?.[provider]?.configured === true;
        if (providerOAuthConfigured && typeof api.startOAuth === "function") {
          let started;
          try { started = await api.startOAuth(provider); }
          catch { started = { ok: false, error: "catalog_unavailable" }; }
          if (!started?.authorizationUrl) {
            // A configured provider whose start resolves activation_unset (for
            // example no redirect URI on this host) still recorded the supported
            // pending request; only other no-URL results are start failures.
            if (started?.error !== "activation_unset") startFailure = practiceOr(started, "appt.oauthStartFailed");
          } else if (!isApprovedAuthorizationUrl(started.authorizationUrl)) {
            startFailure = "appt.oauthStartFailed";
          } else {
            const assign = api.assignOAuthUrl || ((url) => window.location.assign(url));
            assign(started.authorizationUrl);
          }
        }
      }
      await onSaved();
      setOutcome(connected
        ? { tone: "status", text: t("appt.connectionRemoved") }
        : startFailure
          ? { tone: "error", text: t(startFailure) }
          : { tone: "status", text: t("appt.connectionRequested") });
    } catch (error) {
      setOutcome({ tone: "error", text: t(practiceOr(error, "appt.availabilitySaveFailed")) });
    } finally {
      setBusy(false);
    }
  }

  function reconnectConnection(provider) {
    return runBusyWrite(busyWriteRef, "availability", () => reconnectConnectionNow(provider));
  }

  async function reconnectConnectionNow(provider) {
    if (busy) return;
    setBusy(true);
    setOutcome(null);
    try {
      if (typeof api.startOAuth !== "function") {
        throw new Error("reconnect unavailable");
      }
      const started = await api.startOAuth(provider);
      if (sharedDemoPracticeRefusalKey(started)) throw Object.assign(new Error("practice only"), { code: started.code, hint: started.hint });
      if (started?.error === "calendar_unavailable") throw Object.assign(new Error("calendar unavailable"), { code: started.error });
      if (!isApprovedAuthorizationUrl(started?.authorizationUrl)) {
        throw new Error("reconnect unavailable");
      }
      const assign = api.assignOAuthUrl || ((url) => window.location.assign(url));
      assign(started.authorizationUrl);
    } catch (error) {
      setOutcome({ tone: "error", text: t(practiceOr(error, error?.name === "TimeoutError" || error?.code === "calendar_unavailable" ? "appt.oauthStartFailed" : "appt.reconnectUnavailable")) });
    } finally {
      setBusy(false);
    }
  }

  const connectionFor = (provider) => (desk.connections || []).find((row) => row.provider === provider) || null;
  const outcomeMessage = outcome && (
    <p ref={outcomeRef} tabIndex={-1} className="mappt-alert" role={outcome.tone === "error" ? "alert" : "status"}>
      {outcome.text}
      {outcome.rereadFor && <> <BusyButton type="button" className="cwk-btn cwk-btn--ghost" pending={busy}
        onClick={() => rereadAfterChange(outcome.rereadFor)}>{t(rereading ? "appt.blackoutChangeRetrying" : "appt.blackoutChangeRetry")}</BusyButton></>}
    </p>
  );

  return (
    <Dialog eyebrow={t("appt.deskTitle")} title={t("appt.editAvailability")} onClose={onClose} wide returnFocusRef={returnFocusRef} leave={kept.leave}>
      {!outcome?.besideBlockDates && outcomeMessage}
      <KeptClashes className="mappt-alert" kept={kept} label={fieldLabel} show={fieldValue} />
      <form ref={kept.formRef} className="cwk-form" onSubmit={saveSettings}>
        <label className="cwk-form__label mappt-toggle">
          <input type="checkbox" name="accepting" defaultChecked={schedule.accepting} />
          {t("appt.acceptingLabel")}
        </label>
        <label className="cwk-form__label">{t("appt.timezoneLabel")}
          {/* REQ-UG-CALENDAR-REMINDERS-APPOINTMENTS-WORKLOAD-20261030:
              picked from a list, not typed. A zone saved earlier that is not
              on the list stays selectable so a save never changes it. */}
          <AvailabilityZone key={emptyZoneChoice ? "group-zone" : "shown-zone"} fieldRef={zoneField} released={zonesReleased}
            typeExample={zonesReleased && !scheduleZones.length ? t("settings.timezoneTypeExample") : null}
            defaultValue={scheduleZone} onChange={() => setZoneTouched(true)}>
            {emptyZoneChoice && <option value="">{groupZoneKnown
              ? t("appt.timezoneYourGroupNamed", { zone: zonePlaceLabel(homeZone, lang) })
              : t("appt.timezoneYourGroup")}</option>}
            {zonesReleased
              ? scheduleZones.map((zone) => <option key={zone} value={zone}>{zonePlaceLabel(zone, lang)}</option>)
              : <>
                {schedule.timezone && !BOOKING_TIME_ZONES.some(([zone]) => zone === schedule.timezone) &&
                  <option value={schedule.timezone}>{zonePlaceLabel(schedule.timezone, lang)}</option>}
                {BOOKING_TIME_ZONES.map(([zone, label]) => <option key={zone} value={zone}>{t(label)}</option>)}
              </>}
          </AvailabilityZone>
        </label>
        {api.setScheduleDetails && <ScheduleDetailsFields details={details} onRetry={() => setDetailsAttempt((value) => value + 1)} />}
        <label className="cwk-form__label">{t("appt.minNoticeLabel")}
          <select name="minNotice" defaultValue={String(schedule.minNoticeMinutes)}>
            <option value="60">{t("appt.notice1h")}</option>
            <option value="240">{t("appt.notice4h")}</option>
            <option value="1440">{t("appt.notice1d")}</option>
            <option value="2880">{t("appt.notice2d")}</option>
          </select>
        </label>
        <div className="mappt-pairfields">
          <label className="cwk-form__label">{t("appt.bufferBeforeLabel")}
            <select name="bufferBefore" defaultValue={String(schedule.bufferBeforeMinutes)}>
              {[0, 5, 10, 15, 30].map((m) => <option key={m} value={String(m)}>{t("appt.minutes", { minutes: m })}</option>)}
            </select>
          </label>
          <label className="cwk-form__label">{t("appt.bufferAfterLabel")}
            <select name="bufferAfter" defaultValue={String(schedule.bufferAfterMinutes)}>
              {[0, 5, 10, 15, 30].map((m) => <option key={m} value={String(m)}>{t("appt.minutes", { minutes: m })}</option>)}
            </select>
          </label>
        </div>
        <label className="cwk-form__label">{t("appt.maxPerDayLabel")}
          <select name="maxPerDay" defaultValue={String(schedule.maxPerDay)}>
            {[2, 4, 6, 8, 12].map((m) => <option key={m} value={String(m)}>{m}</option>)}
          </select>
        </label>

        <h3 className="mappt-steplabel">{t("appt.weeklyTitle")}</h3>
        <p className="cwk-panel__note">{t("appt.weeklySub")}</p>
        {WEEKDAYS.map((weekday) => {
          const dayWindows = windows.filter((w) => w.weekday === weekday);
          // The seven blocks repeat four control names between them, so the day
          // has to be part of the accessible tree rather than a decorative
          // label: a named group places every control inside it.
          return (
            <div
              className="mappt-weekday"
              key={weekday}
              role="group"
              aria-labelledby={`${weekdayGroupId}-${weekday}`}
            >
              <div className="mappt-weekday__head">
                <span id={`${weekdayGroupId}-${weekday}`}>{weekdayName(weekday, lang)}</span>
                <button
                  type="button"
                  className="cwk-btn cwk-btn--ghost"
                  onClick={() => setWindows((prev) => [...prev, { weekday, startMinute: 540, endMinute: 720 }])}
                >
                  {t("appt.addWindow")}
                </button>
              </div>
              {dayWindows.length === 0 && <p className="mappt-weekday__off">{t("appt.dayOff")}</p>}
              {dayWindows.map((w) => {
                const index = windows.indexOf(w);
                return (
                  <div className="mappt-windowrow" key={index}>
                    <input
                      type="time"
                      step="900"
                      value={minutesToTimeValue(w.startMinute)}
                      aria-label={t("appt.windowStart")}
                      onChange={(event) => setWindows((prev) => prev.map((row, i) =>
                        i === index ? { ...row, startMinute: timeValueToMinutes(event.target.value) } : row))}
                    />
                    <span aria-hidden="true">–</span>
                    <input
                      type="time"
                      step="900"
                      value={minutesToTimeValue(w.endMinute)}
                      aria-label={t("appt.windowEnd")}
                      onChange={(event) => setWindows((prev) => prev.map((row, i) =>
                        i === index ? { ...row, endMinute: timeValueToMinutes(event.target.value) } : row))}
                    />
                    <button
                      type="button"
                      className="cwk-btn cwk-btn--ghost"
                      aria-label={t("appt.removeWindow")}
                      onClick={() => setWindows((prev) => prev.filter((_, i) => i !== index))}
                    >
                      ✕
                    </button>
                  </div>
                );
              })}
            </div>
          );
        })}

        <h3 className="mappt-steplabel">{t("appt.blackoutTitle")}</h3>
        <p className="cwk-panel__note">{t("appt.blackoutSub")}</p>
        {(desk.blackouts || []).map((row) => {
          const range = blackoutRangeLabel(row, lang, t);
          return (
            <div className="mappt-windowrow" key={row.id}>
              <span className="cwk-time">{range}</span>
              <BusyButton
                type="button"
                className="cwk-btn cwk-btn--ghost"
                pending={busy}
                aria-label={t("appt.archiveBlackoutNamed", { range })}
                onClick={() => changeBlackout(row.id)}
              >
                {t("appt.archiveBlackout")}
              </BusyButton>
            </div>
          );
        })}
        <div className="mappt-windowrow">
          <input type="date" value={blackoutStart} aria-label={t("appt.blackoutStart")} onChange={(event) => setBlackoutStart(event.target.value)} />
          <span aria-hidden="true">→</span>
          <input type="date" value={blackoutEnd} aria-label={t("appt.blackoutEnd")} onChange={(event) => setBlackoutEnd(event.target.value)} />
          <BusyButton type="button" className="cwk-btn cwk-btn--soft" pending={busy} disabled={Boolean(blackoutProblem)}
            disabledReason={blackoutProblem && t(blackoutProblem)} onClick={addBlackout}>
            {t("appt.addBlackout")}
          </BusyButton>
        </div>
        {api.loadArchivedBlackouts && <button type="button" className="cwk-btn cwk-btn--ghost" aria-expanded={archiveOpen}
          onClick={() => setArchiveOpen((value) => !value)}>{t("appt.blackoutArchive")}</button>}
        {archiveOpen && <ArchivedBlackouts key={archiveRevision} api={api} busy={busy} onRestore={(id) => changeBlackout(id, true)} />}
        {outcome?.besideBlockDates && outcomeMessage}

        <h3 className="mappt-steplabel">{t("appt.connectionsTitle")}</h3>
        {/* Honest state: 'pending' records the ask; free-busy sync activates
            only after the org provisions the provider OAuth app. */}
        <p className="cwk-panel__note">{t("appt.connectionsSub")}</p>
        {typeof api.loadOAuthStatus === "function" && oauthStatus === false ? (
          <div>
            <p className="cwk-panel__note" role="alert">{t("appt.calendarProviderReadFailed")}</p>
            <button type="button" className="cwk-btn cwk-btn--ghost" onClick={() => {
              setOauthStatus(null);
              void oauthStatusReadRef.current?.();
            }}>{t("app.tryAgain")}</button>
          </div>
        ) : null}
        {importStatus === false ? (
          <div>
            <p className="cwk-panel__note" role="alert">{t("appt.calendarImportReadFailed")}</p>
            <button type="button" className="cwk-btn cwk-btn--ghost" onClick={() => setImportAttempt((attempt) => attempt + 1)}>{t("app.tryAgain")}</button>
          </div>
        ) : null}
        {["google", "microsoft"].map((provider) => {
          const row = connectionFor(provider);
          const imported = Array.isArray(importStatus) && importStatus.find((item) => item.provider === provider);
          const scopeUpgradeRequired = imported?.scopeUpgradeRequired === true;
          const providerOAuthConfigured = oauthStatus?.providers?.[provider]?.configured === true;
          return (
            <div className="mappt-windowrow" key={provider}>
              <span className="cwk-name">{t(`appt.provider.${provider}`)}</span>
              <span className={`cwk-chip ${row?.status === "active" ? "cwk-chip--live" : "cwk-chip--rest"}`}>
                {row ? t(`appt.connection.${row.status}`) : t("appt.connection.none")}
              </span>
              {oauthStatus && <span id={`${providerAvailabilityId}-${provider}`} className="cwk-note">
                {t(providerOAuthConfigured ? "appt.oauthProviderConfigured" : "appt.oauthProviderUnavailable", {
                  provider: t(`appt.provider.${provider}`),
                })}
              </span>}
              {row?.status === "active" && Array.isArray(importStatus) && (
                <span className="cwk-note">
                  {scopeUpgradeRequired
                    ? t("appt.importReconnectRequired", {
                      provider: t(`appt.provider.${provider}`),
                    })
                    : imported?.importStatus === "error"
                    ? t("appt.importFailed", {
                      date: whenLabel(imported.lastImportErrorAt, lang, personTimeZone),
                    })
                    : imported?.importStatus === "capacity_exceeded"
                    ? t("appt.importCapacityExceeded")
                    : imported?.lastImportedAt
                    ? t("appt.importSummary", {
                      count: imported.eventCount || 0,
                      date: whenLabel(imported.lastImportedAt, lang, personTimeZone),
                    })
                    : t("appt.importPending")}
                </span>
              )}
              {((row?.status === "active" && scopeUpgradeRequired)
                || (row?.status === "pending" && providerOAuthConfigured)) && (
                // blocked-control: the availability note beside the connection says the chapter must set up this calendar first
                <BusyButton
                  type="button"
                  className="cwk-btn cwk-btn--soft"
                  pending={busy} disabled={!providerOAuthConfigured || typeof api.startOAuth !== "function"}
                  onClick={() => reconnectConnection(provider)}
                >
                  {t("appt.reconnect")}
                </BusyButton>
              )}
              <BusyButton
                type="button"
                className="cwk-btn cwk-btn--ghost"
                aria-describedby={oauthStatus && !row && !providerOAuthConfigured ? `${providerAvailabilityId}-${provider}` : undefined}
                pending={busy}
                onClick={() => toggleConnection(provider, Boolean(row))}
              >
                {row ? t("appt.disconnect") : t("appt.requestConnection")}
              </BusyButton>
            </div>
          );
        })}

        <BusyButton className="cwk-btn cwk-btn--green cwk-btn--wide" type="submit" pending={busy}>
          {busy ? t("appt.saving") : t("appt.saveAvailability")}
        </BusyButton>
      </form>
    </Dialog>
  );
}

// REQ-UG-CALENDAR-REMINDERS-APPOINTMENTS-WORKLOAD-20261030: what the
// booking hours are, where, who they are for, and when they start. Keyed on
// the loaded row so the defaults appear once it arrives.
function ScheduleDetailsFields({ details, onRetry }) {
  const { t } = useLang();
  if (details === null) return <p className="cwk-note" role="status">{t("appt.detailsLoading")}</p>;
  if (details.failed) {
    return <div className="cwk-note" role="alert">
      {t("appt.detailsLoadFailed")} <button type="button" className="cwk-btn cwk-btn--ghost" onClick={onRetry}>{t("appt.detailsRetry")}</button>
    </div>;
  }
  return <fieldset className="cwk-form__label" key={JSON.stringify(details)}>
    <legend>{t("appt.detailsLegend")}</legend>
    <label className="cwk-form__label">{t("appt.detailsTitle")}<input name="bookingTitle" maxLength="120" defaultValue={details.title || ""} placeholder={t("appt.detailsTitlePlaceholder")} /></label>
    <label className="cwk-form__label">{t("appt.detailsLocation")}<input name="bookingLocation" maxLength="200" defaultValue={details.location || ""} /></label>
    <label className="cwk-form__label">{t("appt.detailsAudience")}<input name="bookingAudience" maxLength="200" defaultValue={details.audience || ""} /></label>
    <label className="cwk-form__label">{t("appt.detailsStartsOn")}<input type="date" name="bookingStartsOn" defaultValue={details.startsOn || ""} /></label>
    <p className="cwk-note">{t("appt.detailsHelp")}</p>
  </fieldset>;
}

// A steward's private note on one booking: read when opened, saved or cleared
// (blank) on Save. Members never see it.
function BookingNote({ api, appointmentId, memberName }) {
  const { t } = useLang();
  const [open, setOpen] = useState(false);
  // The steward's own words, null until they differ from the stored note.
  const [typed, setTyped] = useState(null);
  const [against, setAgainst] = useState(null);
  const [saved, setSaved] = useState(null);
  const [status, setState] = useState("idle");
  const note = typed ?? saved ?? "";
  const kept = useKeptForm(`appointments.note:${appointmentId}`, {
    read: () => (typed === null ? null : { note: typed, against }),
    // The note comes back open, and beside it what is stored now is read.
    restore: (value) => { setTyped(value.note); setAgainst(value.against); setOpen(true); void load(); },
    label: () => t("steward.leave.bookingNote", { name: memberName || "" }).trim(),
    reset: () => { setTyped(null); setOpen(false); },
  });
  // Saved after its page was left: opening the note reads what is stored now.
  useKeptAgain(`appointments.note:${appointmentId}`, ({ done }) => { if (done) { setSaved(null); setOpen(false); } });
  const state = kept.saving && status !== "loadFailed" ? "saving" : status;
  const changedSince = typed !== null && saved !== null && against !== saved;
  // Synchronous write lock (record 8435): refuses a second activation before
  // React commits the busy state.
  const busyWriteRef = useRef(new Set());
  // Only a note that loaded can be edited or saved: a blank save clears the
  // stored note, so saving after a failed read would delete it unseen.
  const [loaded, setLoaded] = useState(false);
  async function load() {
    setState("loading");
    setLoaded(false);
    try {
      const notes = await api.loadNotes([appointmentId]);
      const current = notes.get(appointmentId) || "";
      setSaved(current); setLoaded(true); setState("idle");
    } catch { setState("loadFailed"); }
  }
  async function toggle() {
    if (open) { kept.leave(() => { setTyped(null); setOpen(false); }); return; }
    setOpen(true);
    await load();
  }
  function save() {
    return runBusyWrite(busyWriteRef, "note", () => saveNow());
  }

  async function saveNow() {
    if (!loaded) return;
    setState("saving");
    try {
      await kept.save(() => api.setNote(appointmentId, note));
      kept.forget((value) => value.note === note);
      setSaved(note.trim()); setTyped(null); setState("saved");
    }
    catch (error) { setState(sharedDemoPracticeRefusalKey(error) ? "practice" : "saveFailed"); }
  }
  return <div className="cwk-booking-note">
    <button type="button" className="cwk-btn cwk-btn--ghost" aria-expanded={open} aria-label={t("appt.noteToggleNamed", { action: t(saved ? "appt.noteEdit" : "appt.noteAdd"), name: memberName || "" })} onClick={toggle}>{t(saved ? "appt.noteEdit" : "appt.noteAdd")}</button>
    {open && <>
      <label className="cwk-form__label">{t("appt.noteLabel")}<textarea value={note} maxLength="2000" rows="3" disabled={!loaded || state === "loading"} onChange={(event) => {
        const { value } = event.target;
        if (typed === null) setAgainst(saved);
        setTyped(value === saved ? null : value);
        if (state === "saved") setState("idle");
      }} readOnly={state === "saving"} /></label>
      {changedSince && <p className="cwk-note" role="status">{t("steward.leave.bookingNoteChanged", { text: saved || t("steward.valueDash") })}</p>}
      <p className="cwk-note">{t("appt.notePrivate")}</p>
      <BusyButton type="button" className="cwk-btn cwk-btn--soft" pending={state === "saving"} disabled={!loaded || state === "loading"} disabledReason={state === "loadFailed" ? null : t("appt.noteLoading")} onClick={save}>{t("appt.noteSave")}</BusyButton>
      {state === "saved" && <SpokenMessage className="cwk-note">{t("appt.noteSaved")}</SpokenMessage>}
      {(state === "loadFailed" || state === "saveFailed" || state === "practice") && <p className="cwk-note" role="alert">{t(state === "loadFailed" ? "appt.noteLoadFailed" : state === "practice" ? "rpcError.sharedDemoPracticeOnly" : "appt.noteSaveFailed")}</p>}
      {state === "loadFailed" && <button type="button" className="cwk-btn cwk-btn--ghost" onClick={load}>{t("appt.detailsRetry")}</button>}
    </>}
  </div>;
}
