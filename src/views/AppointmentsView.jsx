import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { Dialog } from "../components/Dialog.jsx";
import { ProfilePhoto } from "../features/profilePhoto/ProfilePhoto.jsx";
import { EmptyState } from "../components/Primitives.jsx";
import { useLang } from "../lib/LanguageContext.jsx";
import { localeFor } from "../lib/i18n.js";
import { regionalDateTimeFormat } from "../lib/regionalFormats.js";
import { formatCalendarDay, formatGroupMoment } from "../lib/i18n/zonedDates.js";
import { groupTimeZone, zoneDay, zoneLabel } from "../lib/zoneTime.js";
import { useGroupTimeZone } from "../lib/groupTimeZones.js";
import { downloadEventIcs } from "../lib/ics.js";
import { useDeviceParityState } from "../lib/deviceParity.js";
import { useSourceReference } from "../features/automation/useSourceReference.js";
import { formatGroupTimestampRange } from "../lib/easternTimestamp.js";
import { BusyButton } from "../components/BusyControls.jsx";
import { NoStewardNote } from "../components/NoStewardNote.jsx";
import { noStewardNamed } from "../lib/stewardConversations.js";
import { runBusyWrite } from "../lib/busyWrite.js";
import { isOfflineError, isRequestTimeoutError } from "../lib/outbox.js";
import { isServiceBusyError, rpcRefusalKey, sharedDemoPracticeRefusalKey } from "../lib/rpcErrorText.js";
import { ArrivalCount, ChartArrival } from "../components/ChartArrival.jsx";
import { usesFernLayout, WorkspaceThemeContext } from "../lib/workspaceTheme.js";
import { Chip } from "../components/Chip.jsx";
import { appointmentTone } from "../lib/statusTone.js";
import "./fern-appointments.css";
import SpokenMessage from "../components/SpokenMessage.jsx";

// Member side of steward appointments (REQ-UG-STEWARD-APPOINTMENTS-20260801).
// The booking flow borrows Cal.com's shape — pick a type and length, pick an
// open time, confirm — but every instant on screen came from the server's slot
// engine. The picker and review use the group zone in the member's
// language. This view never computes availability.

const TYPES = ["office_hours", "grievance_followup", "onboarding", "contract_questions"];
const DURATIONS = [20, 30, 45];
const REASONS = ["general", "pay", "benefits", "scheduling", "safety", "discipline", "other"];

// YYYY-MM-DD in the DEVICE timezone — the member's "today", which is what the
// server expects p_from/p_to to mean. en-CA is the locale whose short date
// format IS ISO; it is a formatting trick, not a language choice.
function localDateKey(value) {
  return new Date(value).toLocaleDateString("en-CA");
}

function addDays(date, days) {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

function dayLabel(key, lang) {
  const when = new Date(`${key}T12:00:00Z`);
  return new Intl.DateTimeFormat(localeFor(lang), { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" }).format(when);
}

function timeLabel(value, lang, zone, regionalFormats) {
  const label = zoneLabel(value, zone);
  if (!label) return "";
  const clock = regionalDateTimeFormat(lang, { timeZone: zone, hour: "numeric", minute: "2-digit" }, regionalFormats); // zone-labelled
  return `${clock.format(new Date(value))} ${label}`;
}

// One status chip, toned by appointmentTone, so Confirmed,
// Completed and Cancelled no longer share two near-identical colours.
function AppointmentStatusChip({ item, now }) {
  const { t } = useLang();
  return <Chip tone={appointmentTone(item.status, item.endsAt, now)} size="compact" className="mappt-chip" data-status={item.status}>{appointmentLabel(t, "status", item.status)}</Chip>;
}

export function AppointmentsView({ data, api, onBook, onCancel, onReschedule, renderAutomationLink = null, focus = null, stewardPresence = null }) {
  const { t, lang } = useLang();
  const bookingZone = useGroupTimeZone({ chapterId: data.member?.chapterId });
  const fern = usesFernLayout(useContext(WorkspaceThemeContext));
  const appointments = data.appointments || [];
  const sourceReference = useSourceReference("appointment", appointments);
  const now = Date.now();
  const upcoming = appointments
    .filter((item) => item.status === "confirmed" && new Date(item.endsAt).getTime() > now)
    .sort((a, b) => new Date(a.startsAt) - new Date(b.startsAt));
  // #9886: a cancelled booking whose time has not come
  // is not "Past"; it gets its own Cancelled list, soonest first.
  const cancelled = appointments
    .filter((item) => item.status === "cancelled" && new Date(item.endsAt).getTime() > now)
    .sort((a, b) => new Date(a.startsAt) - new Date(b.startsAt));
  const past = appointments
    .filter((item) => !(item.status === "confirmed" && new Date(item.endsAt).getTime() > now) && !cancelled.includes(item))
    .sort((a, b) => new Date(b.startsAt) - new Date(a.startsAt));
  const [wizardOpen, setWizardOpen] = useDeviceParityState("appointments.wizardOpen", false);
  const [reschedule, setReschedule] = useDeviceParityState("appointments.reschedule", null);
  // #9595 (D2-20): with no steward named for the reader (stewardPresence) the
  // booking dialog can only end at "No stewards are taking appointments right
  // now", so it is not offered, by the button or by Messages' arrival; the
  // page says so itself and who can name a steward.
  const noSteward = noStewardNamed(stewardPresence);
  // REQ-UG-NAVIGATION-HELP-AND-SETUP-COPY-20261030 (finding 64):
  // Messages' "Request a steward" arrives with { request: true } and opens
  // the request straight away, once per arrival. An arrival is used up even
  // when no steward is named, so it cannot open the dialog by itself later
  // when the answer changes (#9595).
  const usedArrival = useRef(null);
  useEffect(() => {
    if (focus?.request !== true || usedArrival.current === focus) return;
    usedArrival.current = focus;
    if (!noSteward) setWizardOpen(true);
  }, [focus, noSteward, setWizardOpen]);
  // A dialog open when the answer becomes a no-steward state is closed, not
  // hidden, so it does not come back by itself if a steward is named later.
  useEffect(() => {
    if (noSteward) setWizardOpen(false);
  }, [noSteward, setWizardOpen]);
  const figures = [
    ["appt.upcomingTitle", upcoming.length],
    ["appt.cancelledTitle", cancelled.length],
    ["appt.pastTitle", past.length],
  ].filter(([, count]) => count > 0);
  const history = [["appt.cancelledTitle", cancelled], ["appt.pastTitle", past]].map(([titleKey, rows]) => rows.length > 0 && (
    <section className="mappt-card" aria-label={t(titleKey)} key={titleKey}>
      <h2 className="mappt-eyebrow">{t(titleKey)}</h2>
      {rows.map((item) => (
        <div className="mappt-row mappt-row--past" key={item.id} data-automation-source-id={item.id}>
          <div className="mappt-row__main">
            <span className="mappt-name">{appointmentLabel(t, "type", item.type)}</span>
            <span className="mappt-meta">{formatGroupTimestampRange(item.startsAt, item.endsAt, lang, item.timeZone)} · {item.stewardName}</span>
            <ProfilePhoto userId={item.stewardId} name={item.stewardName} />
            <span className="mappt-meta">{item.place || t("appt.placeMissing")}</span>
            {renderAutomationLink?.(item.id)}
          </div>
          <AppointmentStatusChip item={item} now={now} />
        </div>
      ))}
    </section>
  ));

  return (
    <div className="screen mappt">
      <header className="mappt-ph">
        <div>
          <h1 className="mappt-title">{t("nav.appointments")}</h1>
        </div>
        {noSteward ? null : (
          <button type="button" className="mappt-btn mappt-btn--gold" onClick={() => setWizardOpen(true)}>
            {t("appt.request")}
          </button>
        )}
        {fern && figures.length > 0 && (
          <ChartArrival as="dl" className="fern-appointments-figures" name="fern-appointments-overview">
            {figures.map(([key, count], index) => (
              <div key={key}>
                <dt>{t(key)}</dt>
                <dd><ArrivalCount value={count} index={index} /></dd>
              </div>
            ))}
          </ChartArrival>
        )}
      </header>
      <div className="mappt-body">
        {noSteward && (
          <section className="mappt-card">
            <NoStewardNote presence={stewardPresence} />
            <p className="mappt-sub">{t("appt.noStewardBody")}</p>
          </section>
        )}
        {sourceReference.missing && <SpokenMessage>{t("appt.unavailable")}</SpokenMessage>}
        <section className="mappt-card mappt-upcoming" aria-label={t("appt.upcomingTitle")}>
          <h2 className="mappt-eyebrow">{t("appt.upcomingTitle")}</h2>
          {upcoming.length === 0 && (
            <EmptyState>
              <p>{t(noSteward ? "appt.upcomingEmptyNoSteward" : "appt.upcomingEmpty")}</p>
            </EmptyState>
          )}
          {upcoming.map((item) => (
            <AppointmentRow
              key={item.id}
              item={item}
              automationLink={renderAutomationLink?.(item.id)}
              lang={lang}
              t={t}
              onCancel={onCancel}
              onReschedule={() => setReschedule(item)}
            />
          ))}
        </section>
        {fern && (cancelled.length > 0 || past.length > 0) ? (
          <div className="mappt-history">{history}</div>
        ) : history}
      </div>
      {wizardOpen && !noSteward && (
        <BookingWizard
          api={api}
          zone={bookingZone}
          onClose={() => setWizardOpen(false)}
          onBook={async (fields) => {
            const result = await onBook(fields);
            if (result) setWizardOpen(false);
            return result;
          }}
        />
      )}
      {reschedule && (
        <RescheduleDialog
          item={reschedule}
          api={api}
          onClose={() => setReschedule(null)}
          onReschedule={async (startsAt) => {
            const result = await onReschedule(reschedule.id, startsAt);
            if (result) setReschedule(null);
            return result;
          }}
        />
      )}
    </div>
  );
}

// One upcoming appointment. Cancel is a two-tap inline confirm — the second
// tap is the real one, so a mis-tap costs nothing and no browser modal blocks
// the page.
// A stored appointment type or status with no label reads as
// unavailable in words instead of printing its translation key. The label is
// looked up first, so a newly translated value needs no second list here.
function appointmentLabel(t, field, value) {
  const key = `appt.${field}.${value}`;
  const label = t(key);
  return label === key ? t(`appt.${field}Unavailable`) : label;
}

function AppointmentRow({ item, lang, t, onCancel, onReschedule, automationLink = null }) {
  const timeZone = groupTimeZone(item);
  const [confirming, setConfirming] = useDeviceParityState(`appointments.${item.id}.confirmCancel`, false);
  const [busy, setBusy] = useState(false);
  // A synchronous write lock, refused before React commits busy.
  const busyWriteRef = useRef(new Set());

  function cancel() {
    return runBusyWrite(busyWriteRef, `cancel:${item.id}`, () => cancelNow());
  }

  async function cancelNow() {
    if (busy) return;
    setBusy(true);
    try {
      await onCancel(item.id);
    } catch {
      // Toasted by mutate(); the row keeps its state.
    } finally {
      setBusy(false);
      setConfirming(false);
    }
  }

  return (
    <div className="mappt-row" data-automation-source-id={item.id}>
      <div className="mappt-datebox" aria-hidden="true">
        <span className="mappt-datebox__day">
          {new Intl.DateTimeFormat(localeFor(lang), { timeZone, day: "numeric" }).format(new Date(item.startsAt))}
        </span>
        <span className="mappt-datebox__month">
          {new Intl.DateTimeFormat(localeFor(lang), { timeZone, month: "short" }).format(new Date(item.startsAt))}
        </span>
      </div>
      <div className="mappt-row__main">
        <span className="mappt-name">{appointmentLabel(t, "type", item.type)}</span>
        <span className="mappt-meta">
          {formatGroupTimestampRange(item.startsAt, item.endsAt, lang, item.timeZone)} · {t("appt.withSteward", { name: item.stewardName })}
        </span>
        <ProfilePhoto userId={item.stewardId} name={item.stewardName} />
        <span className="mappt-meta">{item.place || t("appt.placeMissing")}</span>
        <div className="mappt-actions">
          {automationLink}
          {!confirming && (
            <>
              <button type="button" className="mappt-btn mappt-btn--soft" onClick={onReschedule}>{t("appt.reschedule")}</button>
              <button type="button" className="mappt-btn mappt-btn--ghost" onClick={() => setConfirming(true)}>{t("appt.cancel")}</button>
              <button
                type="button"
                className="mappt-btn mappt-btn--ghost"
                onClick={() => downloadEventIcs({
                  id: item.id,
                  startsAt: item.startsAt,
                  title: appointmentLabel(t, "type", item.type),
                  location: item.place || "",
                  summary: t("appt.icsSummary", { name: item.stewardName }),
                  durationHours: item.durationMinutes / 60,
                })}
              >
                {t("appt.addToCalendar")}
              </button>
            </>
          )}
          {confirming && (
            <>
              <BusyButton type="button" className="mappt-btn mappt-btn--warn" pending={busy} onClick={cancel}>
                {busy ? t("appt.cancelling") : t("appt.cancelConfirm")}
              </BusyButton>
              <BusyButton type="button" className="mappt-btn mappt-btn--ghost" pending={busy} onClick={() => setConfirming(false)}>
                {t("appt.keep")}
              </BusyButton>
            </>
          )}
        </div>
      </div>
      <AppointmentStatusChip item={item} />
    </div>
  );
}

// Shared slot picker: fetches two weeks of open instants for a type/duration/
// steward choice and groups them by calendar day in the group zone. Used by the booking
// wizard (any steward or a named one) and the reschedule dialog (same steward,
// fixed type).
function slotReadFailureKey(error) {
  if (error?.code === "22023" && /^(?:Open times: )?member chapter required$/.test(error.message ?? "")) return "appt.slotsNeedChapter";
  if (error?.code === "42501") return rpcRefusalKey(error, "appt.slotsFailed");
  if (isRequestTimeoutError(error)) return "error.requestTimedOut";
  if (isServiceBusyError(error)) return "error.serviceBusy";
  return isOfflineError(error, null) ? "appt.slotsOffline" : "appt.slotsFailed";
}

function SlotPicker({ api, type, duration, stewardId, value, onPick, zone = groupTimeZone() }) {
  const { t, lang, regionalFormats } = useLang();
  const [slots, setSlots] = useState(null);
  const [error, setError] = useState("");
  const [loadAttempt, setLoadAttempt] = useState(0);
  const pickerKey = `appointments.slotPicker.${type}.${duration}.${stewardId || "any"}`;
  const [dayKey, setDayKey] = useDeviceParityState(`${pickerKey}.day`, null);

  useEffect(() => {
    let live = true;
    setSlots(null);
    setError("");
    const from = localDateKey(new Date());
    const to = localDateKey(addDays(new Date(), 13));
    Promise.resolve().then(() => api.slots({ type, duration, from, to, stewardId }))
      .then((result) => {
        if (!live) return;
        setSlots(result?.slots || []);
      })
      .catch((err) => {
        if (!live) return;
        setError(slotReadFailureKey(err));
      });
    return () => { live = false; };
  }, [api, type, duration, stewardId, loadAttempt]);

  const byDay = useMemo(() => {
    const groups = new Map();
    for (const slot of slots || []) {
      const key = zoneDay(slot.startsAt, zone);
      if (!key) continue;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(slot);
    }
    return groups;
  }, [slots, zone]);
  const dayKeys = [...byDay.keys()];
  const activeDay = dayKey && byDay.has(dayKey) ? dayKey : dayKeys[0] || null;

  if (error) return <div className="mappt-alert">
    <p role="alert">{t(error)}</p>
    {error !== "appt.slotsNeedChapter" && <button type="button" className="mappt-btn mappt-btn--ghost" onClick={() => setLoadAttempt((attempt) => attempt + 1)}>{t("app.tryAgain")}</button>}
  </div>;
  if (slots === null) return <p className="mappt-loading">{t("appt.slotsLoading")}</p>;
  if (dayKeys.length === 0) return <p className="mappt-alert">{t("appt.slotsEmpty")}</p>;

  return (
    <div className="mappt-picker">
      <div className="mappt-days" role="group" aria-label={t("appt.pickDay")}>
        {dayKeys.map((key) => (
          <button
            key={key}
            type="button"
            aria-pressed={key === activeDay}
            className={`mappt-day${key === activeDay ? " mappt-day--on" : ""}`}
            onClick={() => setDayKey(key)}
          >
            {dayLabel(key, lang)}
          </button>
        ))}
      </div>
      <div className="mappt-times" aria-label={t("appt.pickTime")}>
        {(byDay.get(activeDay) || []).map((slot) => (
          <button
            key={slot.startsAt}
            type="button"
            aria-pressed={value === slot.startsAt}
            className={`mappt-time${value === slot.startsAt ? " mappt-time--on" : ""}`}
            onClick={() => onPick(slot.startsAt)}
          >
            {timeLabel(slot.startsAt, lang, zone, regionalFormats)}
          </button>
        ))}
      </div>
      <p className="mappt-tznote">{t("appt.slotTimeZone")}</p>
    </div>
  );
}

function stewardLoadFailure(error) {
  // The member API prefixes the RPC's message with "Stewards". Only these
  // exact refusals explain why the list could not be read.
  if (error?.code === "42501" && error.message === "Stewards: authentication required") return "appt.stewardsVerify";
  if (error?.code === "22023" && error.message === "Stewards: member chapter required") return "appt.stewardsNeedChapter";
  return "appt.stewardsFailed";
}

function BookingWizard({ api, onClose, onBook, zone }) {
  const { t, lang, regionalFormats } = useLang();
  const [step, setStep] = useDeviceParityState("appointments.booking.step", 0);
  const [type, setType] = useDeviceParityState("appointments.booking.type", null);
  const [duration, setDuration] = useDeviceParityState("appointments.booking.duration", 30);
  const [stewardId, setStewardId] = useDeviceParityState("appointments.booking.stewardId", null);
  const [stewards, setStewards] = useState(null);
  // Record #9465 (W4-3): a failed steward read is not "no stewards".
  const [stewardsFailure, setStewardsFailure] = useState(null);
  const [stewardsAttempt, setStewardsAttempt] = useState(0);
  const [slot, setSlot] = useDeviceParityState("appointments.booking.slot", null);
  const [reason, setReason] = useDeviceParityState("appointments.booking.reason", "general");
  const [place, setPlace] = useDeviceParityState("appointments.booking.place", "");
  const [busy, setBusy] = useState(false);
  // A synchronous write lock, refused before React commits busy.
  const busyWriteRef = useRef(new Set());
  const [stewardDetails, setStewardDetails] = useState(() => new Map());

  useEffect(() => {
    let live = true;
    setStewardsFailure(null);
    api.stewards()
      .then((rows) => {
        if (!live) return;
        setStewards(rows || []);
        // REQ-UG-CALENDAR-REMINDERS-APPOINTMENTS-WORKLOAD-20261030:
        // each steward's booking-hours title, place, audience and first date.
        const ids = (rows || []).map((row) => row.id).filter(Boolean).slice(0, 100);
        if (api.stewardDetails && ids.length) {
          api.stewardDetails(ids)
            .then((details) => { if (live) setStewardDetails(new Map((details || []).map((row) => [row.stewardId, row]))); })
            .catch(() => {});
        }
      })
      .catch((error) => {
        if (!live) return;
        setStewards([]);
        setStewardsFailure(stewardLoadFailure(error));
      });
    return () => { live = false; };
  }, [api, stewardsAttempt]);

  function confirm() {
    return runBusyWrite(busyWriteRef, "book", () => confirmNow());
  }

  async function confirmNow() {
    if (busy || !slot) return;
    setBusy(true);
    try {
      await onBook({ type, duration, startsAt: slot, place: place.trim(), stewardId, reason });
    } catch (error) {
      // mutate() already toasted. Practice in the shared demo keeps the choices;
      // a stale slot sends the member back a step.
      if (sharedDemoPracticeRefusalKey(error)) return;
      setSlot(null);
      setStep(1);
    } finally {
      setBusy(false);
    }
  }

  const stewardName = stewardId ? (stewards || []).find((row) => row.id === stewardId)?.name : null;
  const chosenDetails = stewardId ? stewardDetails.get(stewardId) : null;
  // The button that was pressed leaves with its step; the next step's first
  // line takes the focus, so the keyboard and a screen reader start there.
  const wizard = useRef(null);
  const shownStep = useRef(step);
  useEffect(() => {
    if (shownStep.current === step) return;
    shownStep.current = step;
    wizard.current?.querySelector("[data-step-start]")?.focus();
  }, [step]);

  return (
    <Dialog eyebrow={t("appt.wizardEyebrow")} title={t("appt.wizardTitle")} onClose={onClose} wide>
      <div ref={wizard}>
      {step === 0 && (
        <div className="mappt-step">
          <h3 className="mappt-steplabel" data-step-start="" tabIndex={-1}>{t("appt.pickType")}</h3>
          <div className="mappt-typegrid">
            {TYPES.map((key) => (
              <button
                key={key}
                type="button"
                aria-pressed={type === key}
                className={`mappt-typecard${type === key ? " mappt-typecard--on" : ""}`}
                onClick={() => setType(key)}
              >
                <strong>{t(`appt.type.${key}`)}</strong>
                <span>{t(`appt.typeSub.${key}`)}</span>
              </button>
            ))}
          </div>
          <h3 className="mappt-steplabel">{t("appt.pickDuration")}</h3>
          <div className="mappt-durations">
            {DURATIONS.map((minutes) => (
              <button
                key={minutes}
                type="button"
                aria-pressed={duration === minutes}
                className={`mappt-time${duration === minutes ? " mappt-time--on" : ""}`}
                onClick={() => setDuration(minutes)}
              >
                {t("appt.minutes", { minutes })}
              </button>
            ))}
          </div>
          <h3 className="mappt-steplabel">{t("appt.pickWho")}</h3>
          {stewards === null && <p className="mappt-loading">{t("appt.stewardsLoading")}</p>}
          {stewardsFailure && (
            <div className="mappt-alert" role="alert">
              <p>{t(stewardsFailure)}</p>
              <button
                type="button"
                className="dialog-secondary"
                onClick={() => { setStewards(null); setStewardsFailure(null); setStewardsAttempt((n) => n + 1); }}
              >
                {t("appt.stewardsRetry")}
              </button>
            </div>
          )}
          {stewards !== null && !stewardsFailure && stewards.length === 0 && <p className="mappt-alert">{t("appt.stewardsEmpty")}</p>}
          {stewards !== null && stewards.length > 0 && (
            <div className="mappt-who">
              <button
                type="button"
                aria-pressed={stewardId === null}
                className={`mappt-time${stewardId === null ? " mappt-time--on" : ""}`}
                onClick={() => setStewardId(null)}
              >
                {t("appt.anySteward")}
              </button>
              {stewards.map((row) => (
                <span key={row.id} className="profile-photo__choice">
                  <ProfilePhoto userId={row.id} name={row.name} />
                  <button
                    type="button"
                    aria-pressed={stewardId === row.id}
                    className={`mappt-time${stewardId === row.id ? " mappt-time--on" : ""}`}
                    onClick={() => setStewardId(row.id)}
                  >
                    {row.name}
                  </button>
                </span>
              ))}
            </div>
          )}
          {chosenDetails && (chosenDetails.title || chosenDetails.location || chosenDetails.audience || chosenDetails.startsOn) && (
            <p className="mappt-meta" data-booking-details>
              {[chosenDetails.title,
                chosenDetails.location && t("appt.detailsAt", { location: chosenDetails.location }),
                chosenDetails.audience && t("appt.detailsFor", { audience: chosenDetails.audience }),
                chosenDetails.startsOn && t("appt.detailsFrom", { date: formatCalendarDay(chosenDetails.startsOn, lang) || chosenDetails.startsOn })].filter(Boolean).join(" · ")}
            </p>
          )}
          <div className="mappt-wizardnav">
            <BusyButton
              type="button"
              className="dialog-primary"
              disabled={!type || !stewards?.length}
              disabledReason={!type ? t("appt.pickTypeFirst") : t(stewards === null ? "appt.stewardsLoading" : stewardsFailure || "appt.stewardsEmpty")}
              onClick={() => { setSlot(null); setStep(1); }}
            >
              {t("appt.next")}
            </BusyButton>
          </div>
        </div>
      )}
      {step === 1 && (
        <div className="mappt-step">
          <p className="mappt-summaryline" data-step-start="" tabIndex={-1}>
            {t(`appt.type.${type}`)} · {t("appt.minutes", { minutes: duration })} · {stewardName || t("appt.anySteward")}
          </p>
          <SlotPicker
            api={api}
            zone={zone}
            type={type}
            duration={duration}
            stewardId={stewardId}
            value={slot}
            onPick={setSlot}
          />
          <div className="mappt-wizardnav">
            <button type="button" className="dialog-secondary" onClick={() => setStep(0)}>{t("appt.back")}</button>
            <BusyButton type="button" className="dialog-primary" disabled={!slot} disabledReason={t("appt.pickTimeFirst")} onClick={() => { if (!place.trim() && chosenDetails?.location) setPlace(chosenDetails.location); setStep(2); }}>{t("appt.next")}</BusyButton>
          </div>
        </div>
      )}
      {step === 2 && (
        <div className="mappt-step">
          <h3 className="mappt-steplabel" data-step-start="" tabIndex={-1}>{t("appt.pickReason")}</h3>
          {/* A bounded category, never a text box: what the meeting is about in
              detail belongs in the meeting, not in calendar data. */}
          <label className="mappt-field">{t("appt.reasonLabel")}
            <select value={reason} onChange={(event) => setReason(event.target.value)}>
              {REASONS.map((key) => (
                <option key={key} value={key}>{t(`appt.reason.${key}`)}</option>
              ))}
            </select>
          </label>
          <label className="mappt-field">{t("appt.placeLabel")}
            <input name="place" value={place} maxLength={300} required
              placeholder={t("appt.placePlaceholder")}
              onChange={(event) => setPlace(event.target.value)} />
          </label>
          <p className="mappt-privacy">{t("appt.privacyNote")}</p>
          <div className="mappt-review">
            <strong>{t(`appt.type.${type}`)}</strong>
            <span>{formatGroupMoment(slot, lang, zone, regionalFormats)} · {t("appt.minutes", { minutes: duration })}</span>
            <span>{stewardName ? t("appt.withSteward", { name: stewardName }) : t("appt.anyStewardNote")}</span>
            <span>{place.trim() || t("appt.placeRequired")}</span>
          </div>
          <div className="mappt-wizardnav">
            <button type="button" className="dialog-secondary" onClick={() => setStep(1)}>{t("appt.back")}</button>
            <BusyButton type="button" className="dialog-primary" pending={busy} disabled={!place.trim()} disabledReason={t("appt.placeRequired")} onClick={confirm}>
              {busy ? t("appt.booking") : t("appt.confirm")}
            </BusyButton>
          </div>
        </div>
      )}
      </div>
    </Dialog>
  );
}

function RescheduleDialog({ item, api, onClose, onReschedule }) {
  const { t, lang } = useLang();
  const [slot, setSlot] = useDeviceParityState(`appointments.reschedule.${item.id}.slot`, null);
  const [busy, setBusy] = useState(false);
  // A synchronous write lock, refused before React commits busy.
  const busyWriteRef = useRef(new Set());

  function confirm() {
    return runBusyWrite(busyWriteRef, `reschedule:${item.id}`, () => confirmNow());
  }

  async function confirmNow() {
    if (busy || !slot) return;
    setBusy(true);
    try {
      await onReschedule(slot);
    } catch {
      setSlot(null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog eyebrow={t("appt.rescheduleEyebrow")} title={appointmentLabel(t, "type", item.type)} onClose={onClose} wide>
      <p className="mappt-summaryline">
        {t("appt.currently", { time: formatGroupMoment(item.startsAt, lang, item.timeZone) })} · {t("appt.withSteward", { name: item.stewardName })}
      </p>
      {/* Same steward by design: the server refuses a steward change on
          reschedule — that is a cancel plus a fresh booking. */}
      <SlotPicker
        api={api}
        type={item.type}
        duration={item.durationMinutes}
        stewardId={item.stewardId}
        zone={groupTimeZone(item)}
        value={slot}
        onPick={setSlot}
      />
      <div className="mappt-wizardnav">
        <button type="button" className="dialog-secondary" onClick={onClose}>{t("appt.keep")}</button>
        <BusyButton type="button" className="dialog-primary" pending={busy} disabled={!slot} disabledReason={t("appt.pickTimeFirst")} onClick={confirm}>
          {busy ? t("appt.rescheduling") : t("appt.rescheduleConfirm")}
        </BusyButton>
      </div>
    </Dialog>
  );
}
