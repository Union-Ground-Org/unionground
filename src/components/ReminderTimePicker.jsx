import { useEffect, useId, useRef, useState } from "react";
import { BusyButton, BusyInput } from "./BusyControls.jsx";
import { MESSAGE_REMINDER_MAX_AHEAD_MS, MESSAGE_REMINDER_MIN_LEAD_MS, messageReminderProblem } from "../features/messaging/actions.js";
import { dateTimeFormat } from "../lib/i18n.js";
import { registerEscapeLayer } from "../lib/escapeLayers.js";
import { useLang } from "../lib/LanguageContext.jsx";
import { typedTimeReason, unresolvedTime } from "./GroupTimeInput.jsx";
import { usePersonEntryZone, zonePlaceLabel } from "../lib/groupTimeZones.js";
import { typedTimeText } from "../lib/i18n/typedTime.js";
import { zonedDateTimeInputToIso, zonedDateTimeInputValue } from "../lib/localDateTime.js";
import { addDays } from "../lib/zoneTime.js";
import "./ReminderTimePicker.css";

const PROBLEM_KEYS = Object.freeze({
  empty: "inbox.remindPicker.errorEmpty",
  invalid: "inbox.remindPicker.errorInvalid",
  past: "inbox.remindPicker.errorPast",
  far: "inbox.remindPicker.errorFar",
});

// A reminder is the person's own, so its time is typed, bounded and spelled out
// on their home group's clock, never the browser's. The summary names
// the zone before Confirm. An hour that clock skips is refused, not moved.
const SUMMARY_FORMAT = Object.freeze({
  weekday: "long", year: "numeric", month: "long", day: "numeric",
  hour: "numeric", minute: "2-digit", timeZoneName: "short",
});

// `value` is an instant, or the typed text while no clock could read it.
function readChoice(value) {
  if (!value) return { problem: "empty", at: null };
  if (unresolvedTime(value)) return { problem: "unread", at: null };
  const at = new Date(value);
  const problem = messageReminderProblem(at.getTime());
  return problem ? { problem, at: null } : { problem: null, at };
}

// Picks the instant a reminder fires. It owns only the choice: nothing here
// writes, and onConfirm is the single path out with a value. The parent runs the
// request, reports `busy`, and closes the picker when the server confirms — a
// refusal leaves it open with the member's choice intact.
export function ReminderTimePicker({ busy = false, onConfirm, onCancel, title }) {
  const { t, lang } = useLang();
  const uid = useId();
  const inputRef = useRef(null);
  const [value, setValue] = useState("");
  const [attempted, setAttempted] = useState(false);
  // Set when Confirm found a date the browser holds but could not turn into a
  // value (a half-typed field reads as "" through `value`); cleared by any edit.
  const [unfinished, setUnfinished] = useState(false);
  // Fixed for the life of the picker so the native control's own min/max do not
  // creep while it is open; Confirm still re-reads the clock.
  const [openedAt] = useState(() => Date.now());
  const zone = usePersonEntryZone();
  const bounds = {
    min: zonedDateTimeInputValue(openedAt + MESSAGE_REMINDER_MIN_LEAD_MS, zone),
    max: zonedDateTimeInputValue(openedAt + MESSAGE_REMINDER_MAX_AHEAD_MS, zone),
  };

  // The Escape stack lets this picker outrank a Dialog it sits inside: one press
  // dismisses the picker, the next one closes the dialog. It declines while a
  // request is in flight, because cancelling then would not cancel the request.
  const busyRef = useRef(busy);
  busyRef.current = busy;
  const cancelRef = useRef(onCancel);
  cancelRef.current = onCancel;
  useEffect(() => registerEscapeLayer(() => {
    if (!busyRef.current) cancelRef.current?.();
    return undefined;
  }, { modal: true }), []);
  useEffect(() => { inputRef.current?.focus(); }, []);

  const choice = readChoice(value);
  // An empty field is a fault only once the member tried to confirm; a chosen
  // value that is already wrong is reported as soon as it is entered.
  const problem = unfinished ? "invalid" : (choice.problem && (attempted || value) ? choice.problem : null);
  const text = !value || unresolvedTime(value) ? value : zonedDateTimeInputValue(value, zone);
  const noClock = !zone && (attempted || Boolean(value));
  // Why the typed text is not a time yet: no clock, an hour the clock skips, or
  // a clock that arrived after it was typed and has to be looked at first.
  const problemText = noClock ? typedTimeText(lang, "unavailable")
    : problem === "unread" ? typedTimeReason(t, lang, zone, value)
      : problem ? t(PROBLEM_KEYS[problem]) : null;

  function confirm() {
    if (busy) return;
    if (inputRef.current?.validity?.badInput) {
      setUnfinished(true);
      inputRef.current.focus();
      return;
    }
    // The clock is read again here, not taken from the last render: a picker
    // left open past its minimum lead must not confirm a time that has gone by.
    const latest = readChoice(value);
    if (!zone || latest.problem) {
      setAttempted(true);
      inputRef.current?.focus();
      return;
    }
    onConfirm?.(latest.at.toISOString());
  }

  function chooseTomorrow() {
    if (!zone) { setAttempted(true); return; }
    // The same clock time on the next day: adding 24 hours would drift by an
    // hour across a daylight-saving change.
    const [day, time] = zonedDateTimeInputValue(Date.now(), zone).split("T");
    const next = `${addDays(day, 1)}T${time}`;
    setValue(zonedDateTimeInputToIso(next, zone) ?? next);
    setUnfinished(false);
    setAttempted(false);
  }

  const describedBy = [`${uid}-zone`, choice.at && zone ? `${uid}-summary` : null, problemText ? `${uid}-error` : null].filter(Boolean).join(" ");

  return (
    <div className="reminder-picker" role="group" aria-labelledby={`${uid}-title`}>
      <strong id={`${uid}-title`} className="reminder-picker__title">{title || t("inbox.remindPicker.title")}</strong>
      <label className="reminder-picker__field" htmlFor={`${uid}-when`}>
        <span>{t("inbox.remindPicker.when")}</span>
        <BusyInput
          ref={inputRef}
          id={`${uid}-when`}
          className="reminder-picker__input"
          type="datetime-local"
          value={text}
          min={bounds.min}
          max={bounds.max}
          pending={busy}
          aria-invalid={problemText ? "true" : undefined}
          aria-describedby={describedBy}
          onChange={(event) => { setValue(zonedDateTimeInputToIso(event.target.value, zone) ?? event.target.value); setUnfinished(false); }}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            confirm();
          }}
        />
      </label>
      <p id={`${uid}-zone`} className="reminder-picker__zone">{t("inbox.remindPicker.timeZone", { zone: zone ? zonePlaceLabel(zone, lang) : "—" })}</p>
      {choice.at && zone && <p id={`${uid}-summary`} className="reminder-picker__summary">{t("inbox.remindPicker.summary", { when: dateTimeFormat(lang, { ...SUMMARY_FORMAT, timeZone: zone }).format(choice.at) })}</p>}
      {problemText && <p id={`${uid}-error`} className="reminder-picker__error" role="alert">{problemText}</p>}
      <div className="reminder-picker__actions">
        <BusyButton type="button" className="reminder-picker__chip" pending={busy} onClick={chooseTomorrow}>{t("inbox.remindPicker.tomorrow")}</BusyButton>
        <BusyButton type="button" className="reminder-picker__confirm" pending={busy} onClick={confirm}>{busy ? t("inbox.remindPicker.confirming") : t("inbox.remindPicker.confirm")}</BusyButton>
        <BusyButton type="button" className="reminder-picker__cancel" pending={busy} onClick={() => onCancel?.()}>{t("inbox.cancel")}</BusyButton>
      </div>
    </div>
  );
}
