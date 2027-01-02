// A typed date and time
// is on the clock of the group it is for, never the browser's. The zone is
// named once per form, and a time that zone skips, or one typed
// while the group's clock is unknown, is refused by the field itself.
import { useEffect, useRef } from "react";
import { useLang } from "../lib/LanguageContext.jsx";
import { zonePlaceLabel } from "../lib/groupTimeZones.js";
import { typedTimeText } from "../lib/i18n/typedTime.js";
import { zonedDateTimeInputToIso, zonedDateTimeInputValue } from "../lib/localDateTime.js";

// `kept`: the form holds a stored time nobody changed, which is sent back as it
// is. Without a clock it cannot be shown or changed, and it stops no save.
export function GroupClockNote({ id, zone, className, kept = false }) {
  const { lang } = useLang();
  return <p id={id} className={className}><small>{zone ? typedTimeText(lang, "clock", { zone: zonePlaceLabel(zone, lang) }) : typedTimeText(lang, kept ? "kept" : "unavailable")}</small></p>;
}

// The field as typed text, for a form that reads its own fields on submit with
// zonedDateTimeInputToIso(value, zone).
export function GroupTimeInput({ zone, noteId, unresolved = false, onChange, ...props }) {
  const { t, lang } = useLang();
  const input = useRef(null);
  const check = () => {
    const field = input.current;
    if (!field) return;
    const text = field.value;
    let problem = "";
    if (text && !zone) problem = typedTimeText(lang, "unavailable");
    else if (text && !zonedDateTimeInputToIso(text, zone)) problem = t("inbox.scheduleTimeInvalid");
    else if (unresolved) problem = typedTimeText(lang, "review");
    field.setCustomValidity(problem);
  };
  // After every draw: a parent may set the value, and the zone may arrive late.
  useEffect(check);
  return <input {...props} ref={input} type="datetime-local" aria-describedby={noteId} onInput={check} onChange={onChange} />;
}

// Valid edits keep the instant, including through chapter changes. Keep a
// rejected wall time in the parent's draft too: it must survive navigation,
// but must never become a valid instant just because a clock arrived later.
export function unresolvedTime(value) {
  return Boolean(value && !/(?:Z|[+-]\d\d:?\d\d)$/iu.test(value));
}

// Why a typed time is not a moment yet, in words, or "" when it is one or the
// field is empty: no clock, an hour the clock skips, or text typed before the
// clock was known. For forms that say it beside the field themselves.
export function typedTimeReason(t, lang, zone, value) {
  if (!value) return "";
  if (!zone) return typedTimeText(lang, "unavailable");
  if (!unresolvedTime(value)) return "";
  return zonedDateTimeInputToIso(value, zone) ? typedTimeText(lang, "review") : t("inbox.scheduleTimeInvalid");
}

export function GroupInstantInput({ value, onChange, zone, ...props }) {
  const unresolved = unresolvedTime(value);
  const text = !value || unresolved ? value || "" : zonedDateTimeInputValue(value, zone);
  return <GroupTimeInput {...props} zone={zone} value={text} unresolved={unresolved} onChange={(event) => {
    const next = event.target.value;
    onChange(zonedDateTimeInputToIso(next, zone) ?? next);
  }} />;
}
