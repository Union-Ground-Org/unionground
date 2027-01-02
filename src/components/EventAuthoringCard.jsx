import { AgendaItemsBuilder } from "./AgendaItemsBuilder.jsx";
import { Button } from "./Button.jsx";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { BusyButton } from "./BusyControls.jsx";
import { CalendarDays } from "lucide-react";
import { useLang } from "../lib/LanguageContext.jsx";
import { PLANE_CARD_CLASS } from "../lib/staffPlaneStyles.js";
import { rpcRefusalKey } from "../lib/rpcErrorText.js";
import { isUnconfirmedWrite } from "../lib/outbox.js";
import { useDeviceParityState } from "../lib/deviceParity.js";
import { eventEndedSince, eventHasPassed, eventIsPast, eventTimingStatus, eventModelLabels, compareEventSchedule, eventScheduleInPast, eventTimeZoneLabel } from "../lib/eventModel.js";
import { formatZoneInstant, groupTimeZone, wallClockMillis, zoneWallClockInstant } from "../lib/zoneTime.js";
import { MEETING_WEEK_INTERVAL, meetingRepeatDates, meetingRepeatProblem } from "../lib/meetingRepeat.js";
import { useGroupEntryZone, useGroupTimeZone } from "../lib/groupTimeZones.js";
import { useZoneCalendarDay } from "../lib/useZoneCalendarDay.js";
import { typedTimeText } from "../lib/i18n/typedTime.js";
import { zonedDateTimeInputValue } from "../lib/localDateTime.js";
import { eventCheckinOpen } from "./EventCheckinDesk.jsx";
import { EventTextCount } from "./EventTextCount.jsx";
import { EVENT_DRAFT_ACTIVE_LIMIT, EVENT_FORM_LIMITS, eventIdFromTitle } from "../lib/eventFormLimits.js";
import { keepOneParagraph, oneParagraph } from "../lib/eventSummary.js";
import { QuorumEditor, QuorumLine, useEventQuorum } from "./EventQuorum.jsx";
import { Pager } from "./Pager.jsx";
import { usePagedList } from "../lib/usePagedQueue.js";
import { useKeptAgain, useKeptForm, useKeptGone } from "../lib/keptDrafts.jsx";
import { KeptGoneWords } from "./KeptGoneWords.jsx";
import { useModalIsolation } from "../lib/useModalIsolation.js";
import { returnFocusAfterModal } from "../lib/useTransitionPresence.js";
import { WorkspaceCardTitle, useWorkspaceTitle } from "./WorkspacePages.jsx";
import { ArrivalCount, ChartArrival } from "./ChartArrival.jsx";
import { ArchivedEventsSection } from "./ArchivedEventsSection.jsx";

// UB-EVT-06: event authoring used to live inside the admin plane and gate on
// the admin role alone. gave all five staff hats the
// authoring path, so the card moved out here and is now mounted twice: by
// AdminView, exactly where it has always been, and by the shared Events desk
// staff tool that the other four hats reach. One component, one set of guards
// — the alternative was a second copy that would drift the first time either
// grew a field.
//
// Removal is two verbs, not one. Cancel is the normal case: the row, its RSVPs
// and its check-ins survive, members still see the event marked cancelled, and
// everyone who said they were going is told. Delete is for mistakes only and
// the server refuses it the moment the event has a single check-in. A deleted
// event is kept in Archived events, where staff can restore it quietly.

export const EMPTY_EVENT = {
  id: "", title: "", startsAt: "", endsAt: "", eventKind: "meeting", eventDate: "", occurrences: 1, location: "", summary: "", checkInCode: "",
  isPublic: false, isPublicAcrossAgencies: false, rsvpOpen: true,
};

function eventRefusalKey(error) {
  if (eventIdTaken(error)) return "admin.eventIdTaken";
  const raw = typeof error?.message === "string" ? error.message : "";
  const message = raw.replace(/^[^:\r\n]+:\s*/u, "");
  if (message === "invalid cancellation reason") return "admin.eventCancelReasonInvalid";
  if (message === "too many event drafts") return "admin.eventDraftLimitReached";
  if (message === "unconfirmed event draft change") return "admin.eventDraftChangeUnconfirmed";
  if (error?.code === "42501" && message === "staff chapter required") return "admin.eventNeedsChapter";
  return rpcRefusalKey(error, isUnconfirmedWrite(error) ? "offline.unconfirmed" : "toast.saveFailed");
}

// A door code members can read aloud and type: no 0/O or 1/I. The form fills
// one in for every new meeting, so a code no longer has to be invented
// (finding 40 of the October 29-30 role-play run;
// REQ-UG-EVENTS-RSVP-CHECK-IN-AND-VISIBILITY-20261030).
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export function generateCheckInCode(random = (bytes) => globalThis.crypto.getRandomValues(bytes)) {
  const bytes = random(new Uint8Array(6));
  return `SG-${Array.from(bytes, (byte) => CODE_ALPHABET[byte % CODE_ALPHABET.length]).join("")}`;
}

// The keys a staff-only draft keeps, all of them the event form's own. Times
// are stored as instants and turned back into local input values on reopen.
// Instants from older drafts can be opened on the chapter clock as well.
const DRAFT_KEYS = ["id", "title", "eventKind", "startsAt", "endsAt", "eventDate", "occurrences", "repeatFrequency", "repeatInterval", "repeatThrough",
  "location", "summary", "checkInCode", "isPublic", "isPublicAcrossAgencies", "rsvpOpen"];
const REPEAT_LIMITS = { ...EVENT_FORM_LIMITS, repeatInterval: MEETING_WEEK_INTERVAL };
function chapterInputDate(value, zone) {
  const wall = Date.parse(`${value}Z`);
  const at = zoneWallClockInstant(wall, zone);
  // A typed start in a skipped hour would become a different series anchor.
  return Number.isFinite(wall) && wallClockMillis(at.getTime(), zone) === wall ? at : null;
}
// An event's times are typed on its chapter's clock, new or edited.
function formMeetingDate(value, zone) {
  return value ? chapterInputDate(value, zone) : null;
}
// A minute in a datetime-local input does not identify an instant during a
// fold. Compare against the stored endpoint on the clock it was typed on,
// then project untouched instants onto the current clock. A dirty minute
// stays visible but cannot be applied to a different clock without re-entry.
function meetingEndpoint(form, key, zone) {
  const text = form[key] ?? "";
  const stored = form[`${key}Stored`];
  const entered = form[`${key}Zone`];
  // A receipt can arrive after another entry. On a different clock compare
  // actual minutes, not wall labels: keep stored seconds but distinguish folds.
  let unchanged = Boolean(stored && text && entered !== null && text === form[`${key}Original`]);
  if (stored && text && entered && entered !== form[`${key}OriginalZone`]) {
    const typed = formMeetingDate(text, entered);
    unchanged = Boolean(typed && Math.floor(typed.getTime() / 60_000) === Math.floor(Date.parse(stored) / 60_000));
  }
  const review = Boolean(text && !unchanged && entered !== undefined && entered !== zone);
  return {
    text: unchanged ? zonedDateTimeInputValue(stored, zone) : text,
    instant: unchanged ? stored : review ? null : formMeetingDate(text, zone)?.toISOString() ?? null,
    changed: !unchanged && Boolean(text || stored),
    review,
  };
}

function draftMeetingInstant(value, chapterZone) {
  if (typeof value !== "string") return null;
  if (/T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/u.test(value)) return chapterInputDate(value, chapterZone);
  return /(?:Z|[+-]\d{2}:?\d{2})$/iu.test(value) && Number.isFinite(Date.parse(value)) ? new Date(value) : null;
}
export function draftFieldsFromForm(form, chapterZone = groupTimeZone()) {
  const fields = {};
  const timed = (form.eventKind ?? "meeting") === "meeting";
  for (const key of DRAFT_KEYS) {
    if (key === "repeatInterval" && form.repeatFrequency !== "weekly") continue;
    if (key === "occurrences" && form.repeatThrough != null) continue;
    const value = form[key];
    if (value === undefined || value === null || value === "") continue;
    if (key === "startsAt" || key === "endsAt") {
      // Hidden times belong only to the open editor, never to a civil date.
      if (!timed) continue;
      const { instant } = meetingEndpoint(form, key, chapterZone);
      if (instant) fields[key] = instant;
    } else fields[key] = value;
  }
  return fields;
}
export function formFromDraft(draft, chapterZone = groupTimeZone()) {
  const fields = draft?.fields && typeof draft.fields === "object" ? draft.fields : {};
  const timed = (fields.eventKind ?? "meeting") === "meeting";
  const form = { ...EMPTY_EVENT, draftId: draft.id };
  for (const key of DRAFT_KEYS) {
    const value = fields[key];
    if (value === undefined || value === null) continue;
    if (["isPublic", "isPublicAcrossAgencies", "rsvpOpen"].includes(key)) form[key] = value === true;
    else if (key === "startsAt" || key === "endsAt") {
      if (!timed) continue;
      const stored = /(?:Z|[+-]\d{2}:?\d{2})$/iu.test(value) && Number.isFinite(Date.parse(value));
      // Older drafts can contain a bare wall time with no record of the
      // entry clock. Preserve the text for review, not as a device instant.
      form[key] = stored ? zonedDateTimeInputValue(value, chapterZone) : String(value);
      if (stored) {
        form[`${key}Stored`] = value;
        form[`${key}Original`] = form[key];
        form[`${key}OriginalZone`] = chapterZone;
      }
      form[`${key}Zone`] = stored ? chapterZone : null;
    } else form[key] = String(value);
  }
  if (form.isPublicAcrossAgencies) form.isPublic = true;
  //: a restored draft brings its own web name, so the title no longer
  // replaces it.
  if (form.id) form.idEdited = true;
  return form;
}

function eventScopeLabel(event, t) {
  if (event.isPublicAcrossAgencies) return t("mevents.scopeAllAgencies");
  if (event.isPublic) return t("mevents.scopeAgency");
  return t("mevents.scopeChapter", { chapter: event.chapterName || "" });
}

function closeActionMenu(event) {
  const menu = event.currentTarget.closest("details");
  if (menu) menu.open = false;
}

function eventIdTaken(error) {
  return error?.code === "22023" && /(^|: )event id already exists$/.test(String(error?.message ?? ""));
}

function useEventActionFailure(onLateFailure) {
  const mounted = useRef(false);
  const [failure, setFailure] = useState(null);

  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  function reportFailure(text, visible = true) {
    if (mounted.current && visible) setFailure(text);
    else onLateFailure(text);
  }

  return { failure, clearFailure: () => setFailure(null), reportFailure };
}

function EventCancelForm({ t, busy, seriesOccurrence, reason, setReason, onConfirm, onDismiss, onLateFailure }) {
  const { failure, clearFailure, reportFailure } = useEventActionFailure(onLateFailure);
  const scopeId = useId();

  function confirm(event) {
    clearFailure();
    void onConfirm(reportFailure, event.currentTarget.closest(".xus-erow"));
  }

  return (
    <div className="xus-cardbody">
      {seriesOccurrence && <p id={scopeId} className="xus-note">{t("admin.eventCancelSeriesDate")}</p>}
      <label className="xus-field">
        {t("admin.eventCancelReason")}
        <input className="xus-input" value={reason} maxLength={300} onChange={(event) => setReason(event.target.value)} />
      </label>
      <div className="xus-btnrow">
        <BusyButton type="button" className="xus-btn xus-btn--go xus-btn--destructive" pending={busy} onClick={confirm} aria-describedby={seriesOccurrence ? scopeId : undefined}>
          {t("admin.eventCancelSubmit")}
        </BusyButton>
        <button type="button" className="xus-btn" onClick={onDismiss}>{t("admin.eventCancelDismiss")}</button>
      </div>
      {failure && <p className="xus-note xus-note--error" role="alert">{failure}</p>}
    </div>
  );
}

function EventDeleteForm({ t, busy, onConfirm, onDismiss, onLateFailure }) {
  const { failure, clearFailure, reportFailure } = useEventActionFailure(onLateFailure);
  return (
    <div className="xus-cardbody">
      <p className="xus-eline">{t("admin.eventDeleteConfirm")}</p>
      <div className="xus-btnrow">
        <BusyButton type="button" className="xus-btn xus-btn--danger" pending={busy} onClick={() => {
          clearFailure();
          void onConfirm(reportFailure);
        }}>
          {t("admin.eventDeleteSubmit")}
        </BusyButton>
        <button type="button" className="xus-btn" onClick={onDismiss}>{t("admin.eventDeleteDismiss")}</button>
      </div>
      {failure && <p className="xus-note xus-note--error" role="alert">{failure}</p>}
    </div>
  );
}

function EventRestoreAction({ t, busy, onRestore, onLateFailure }) {
  const { failure, clearFailure, reportFailure } = useEventActionFailure(onLateFailure);

  async function restore(event) {
    const menu = event.currentTarget.closest("details");
    clearFailure();
    const ok = await onRestore((text) => reportFailure(text, menu.open), () => menu.isConnected);
    if (ok) menu.open = false;
  }

  return (
    <>
      <BusyButton type="button" className="xus-btn" pending={busy} onClick={restore}>
        {t("admin.restoreEvent")}
      </BusyButton>
      {failure && <p className="xus-note xus-note--error" role="alert">{failure}</p>}
    </>
  );
}

function EventDraftActions({ t, busy, title, onReview, onArchive, onLateFailure, chapterZoneReady }) {
  const { failure, clearFailure, reportFailure } = useEventActionFailure(onLateFailure);
  return (
    <>
      <div className="xus-btnrow">
        <BusyButton type="button" className="xus-btn" pending={busy} disabled={!chapterZoneReady} disabledReason={t("events.loadingChapterClock")} onClick={onReview}>
          {t("admin.publishDraft")}
        </BusyButton>
        <BusyButton type="button" className="xus-btn" pending={busy} onClick={(event) => {
          if (!window.confirm(t("admin.eventDraftArchiveConfirm", { title }))) return;
          clearFailure();
          void onArchive(reportFailure, event.currentTarget);
        }}>
          {t("admin.archiveEventDraft")}
        </BusyButton>
      </div>
      {failure && <p className="xus-note xus-note--error" role="alert">{failure}</p>}
    </>
  );
}

function EventActionMenu({ t, children, restoreAction, deleteAction }) {
  const [open, setOpen] = useState(false);
  return (
    <details className="xus-action-menu" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <Button as="summary" variant="secondary" size="small" className="xus-btn">{t("admin.manageEvent")}</Button>
      <div className="xus-btnrow">
        {children}
        {open && restoreAction}
        {deleteAction}
      </div>
    </details>
  );
}

export function EventForm({ mode, form, setForm, onSubmit, onCancel, busy, chapterName, t, rsvpSwitch = false, onSaveDraft = null, submitLabelKey = "admin.save", chapterZone = groupTimeZone(), chapterZoneReady = true }) {
  const { lang } = useLang();
  const formRef = useRef(null);
  useLayoutEffect(() => {
    const node = formRef.current;
    const shell = node.closest(".sg-app");
    if (!shell) return;
    // At 320px the wrapped shell header can cover an entire focused field
    // when upward scrolling reveals it again. Keep that chrome in the flow
    // for the lifetime of either editor, including validation/keyboard scrolls.
    shell.classList.add("sg-app--event-authoring");
    return () => {
      if (![...shell.querySelectorAll(".event-authoring-form")].some(other => other !== node)) {
        shell.classList.remove("sg-app--event-authoring");
      }
    };
  }, []);
  const errorId = useId();
  const [submitErrors, setSubmitErrors] = useState({});
  const alertRef = useRef(null);
  const [writeError, setWriteError] = useState(null);
  const writeAlertRef = useRef(null);
  const visibleWriteError = writeError?.key === "admin.eventDraftNeedsTitle" && form.title?.trim()
    ? null
    : writeError;
  function reportWriteError(key, contextKey) {
    setWriteError({ key, contextKey });
  }
  useEffect(() => {
    if (visibleWriteError) writeAlertRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [visibleWriteError]);
  // The alert is the only copy that names the missing fields, and on a phone
  // it can sit far above the field that blocked the save. After a rejected
  // submit commits, bring the alert into view, then focus the first invalid
  // control. Keyboard opening can scroll again despite preventScroll, so
  // restore the alert on visual viewport resize while that control has focus.
  const [rejected, setRejected] = useState(null);
  useEffect(() => {
    if (!rejected) return;
    const viewport = window.visualViewport;
    const restoreAlert = () => {
      if (document.activeElement === rejected.control) {
        alertRef.current?.scrollIntoView?.({ block: "nearest" });
      }
    };
    viewport?.addEventListener("resize", restoreAlert);
    alertRef.current?.scrollIntoView?.({ block: "nearest" });
    rejected.control.focus({ preventScroll: true });
    return () => viewport?.removeEventListener("resize", restoreAlert);
  }, [rejected]);
  const timed = (form.eventKind ?? "meeting") === "meeting";
  const creatingMeeting = timed && mode === "create";
  const frequency = form.repeatFrequency ?? "monthly";
  const weekly = creatingMeeting && frequency === "weekly";
  const nthWeekday = frequency === "monthly_nth_weekday";
  const until = form.repeatThrough != null;
  const inputZone = chapterZone;
  const from = meetingEndpoint(form, "startsAt", inputZone);
  const to = meetingEndpoint(form, "endsAt", inputZone);
  const start = timed && from.instant ? new Date(from.instant) : null;
  const end = timed && to.instant ? new Date(to.instant) : null;
  const reviewTime = timed && (from.review || to.review);
  const clockBlocked = timed && (!chapterZoneReady || reviewTime);
  const clockReason = !chapterZoneReady ? t("events.loadingChapterClock") : typedTimeText(lang, "review");
  const repeatProblem = creatingMeeting ? meetingRepeatProblem(form, start, inputZone) : null;
  const throughError = repeatProblem?.startsWith("repeatThrough") ? `events.${repeatProblem}` : null;
  const endBeforeStart = end && start && end <= start;
  const fieldLabels = {
    id: "admin.fieldId", title: "admin.fieldTitle", startsAt: "admin.fieldStarts",
    endsAt: "events.ends", eventDate: "events.date", occurrences: frequency === "monthly" ? "events.repeat" : "events.repeatCount",
    repeatFrequency: "events.repeatFrequency", repeatInterval: "events.repeatWeeks", repeatThrough: "events.repeatThroughDate",
    location: "admin.fieldLocation", summary: "admin.fieldSummary", checkInCode: "admin.fieldCode",
  };
  // An error raised by a rejected save stays while the draft still holds that
  // value, or while a newer value still fails the field's checks ("ab" edited
  // to "a"); it clears once the value passes. The draft is device-parity
  // state, so the paired device can fill a field without this form's onChange
  // running; checking the value clears that field's error either way.
  const errors = {};
  for (const [name, error] of Object.entries(submitErrors)) {
    if ((name === "repeatInterval" && !weekly) || (name === "repeatFrequency" && !timed)) continue;
    if (error.message === "events.repeatClockInvalid" && (!timed || (name === "startsAt" ? start : end))) continue;
    if (name === "repeatThrough") {
      if (creatingMeeting && until && throughError) errors[name] = { message: throughError, value: form[name] };
      continue;
    }
    if (name === "occurrences" && until) continue;
    if (error.message === "events.endInvalid" && (!timed || !endBeforeStart)) continue;
    if ((name === "startsAt" && !timed) || (name === "eventDate" && timed) || (name === "checkInCode" && !timed)) continue;
    if (form[name] === error.value) errors[name] = error;
    else {
      const message = name === "endsAt"
        ? (endBeforeStart ? "events.endInvalid" : null)
        : draftFieldError(name, form[name], mode);
      if (message) errors[name] = { message, value: form[name] };
    }
  }
  const set = (key) => (event) => {
    const value = event.target.value;
    const time = key === "startsAt" || key === "endsAt";
    if (time && (writeError?.key === "events.endInvalid" || writeError?.key === "events.repeatClockInvalid")) setWriteError(null);
    setForm((prev) => ({
      ...prev, [key]: value,
      ...(time && { [`${key}Zone`]: !value ? undefined : chapterZoneReady ? inputZone : null }),
    }));
  };
  //: a new event's web name follows its title until the person touches
  // the Web name field. Any change there (clearing it, or typing a name that
  // happens to equal the title's) sets idEdited, which only a new form
  // (EMPTY_EVENT) clears. idAuto is the last name the title produced, so a
  // form that arrives with some other id (a paired device, a restored draft)
  // also keeps its own.
  const setTitle = (event) => {
    const title = event.target.value;
    setForm((prev) => {
      const follows = mode === "create" && !prev.idEdited && (!prev.id || prev.id === prev.idAuto);
      if (!follows) return { ...prev, title };
      const id = eventIdFromTitle(title);
      return { ...prev, title, id, idAuto: id };
    });
  };
  const setWebName = (event) => {
    const id = event.target.value;
    setForm((prev) => ({ ...prev, id, idEdited: true }));
  };
  const ruleId = (name) => `${errorId}-${name}-rule`;
  const fieldProps = (name) => ({
    name,
    "aria-invalid": errors[name] ? true : undefined,
    "aria-describedby": [errors[name] && errorId, REPEAT_LIMITS[name] && ruleId(name)].filter(Boolean).join(" ") || undefined,
  });
  function submit(event) {
    event.preventDefault();
    if (clockBlocked) return;
    if (busy) return;
    setWriteError(null);
    const invalid = {};
    let firstInvalid;
    for (const control of event.currentTarget.elements) {
      if (!Object.hasOwn(fieldLabels, control.name)) continue;
      const value = control.value.trim();
      // The API trims the id and code (and uppercases the code) before its
      // own check, so the pattern is tested on that value, not on the raw
      // input the browser's patternMismatch reads
      // (BUG-UG-EVENT-ID-CODE-UNTRIMMED-PATTERN-20261008).
      const { patternMismatch, valid } = control.validity;
      const pattern = EVENT_FIELD_PATTERNS[control.name];
      const badPattern = pattern ? Boolean(value) && !pattern.test(patternValue(control.name, value)) : patternMismatch;
      if (control.name === "repeatThrough" && throughError) invalid[control.name] = { message: throughError, value: form[control.name] };
      else if (control.required && !value) invalid[control.name] = { message: "admin.eventFormRequired", value: form[control.name] };
      else if (control.name === repeatProblem || badPattern || (!valid && !patternMismatch) || (value && control.minLength > 0 && value.length < control.minLength)) {
        invalid[control.name] = { message: "admin.eventFormInvalid", value: form[control.name] };
      } else if (timed && value && ((control.name === "startsAt" && !start) || (control.name === "endsAt" && !end))) {
        invalid[control.name] = { message: "events.repeatClockInvalid", value: form[control.name] };
      }
      if (invalid[control.name]) firstInvalid ??= control;
    }
    if (timed && endBeforeStart) {
      invalid.endsAt = { message: 'events.endInvalid', value: form.endsAt };
      firstInvalid ??= event.currentTarget.elements.namedItem('endsAt');
    }
    setSubmitErrors(invalid);
    if (firstInvalid) { setRejected({ control: firstInvalid }); return; }
    onSubmit(event, reportWriteError);
  }
  // Sharing across every agency widens the audience to the whole
  // organization, so turning it on takes an explicit confirmation; until the
  // operator confirms, the box stays off and a save keeps the narrower scope
  // (REQ-UG-EVENT-SHARE-ACROSS-ALL-AGENCIES-WORDING-20261006).
  const [confirmingShareAll, setConfirmingShareAll] = useState(false);
  const shareAllRef = useRef(null);
  const agencyBeforeShareAllRef = useRef(false);
  // Focus opens on Keep it off, so a repeated Space on the box can never
  // confirm by accident.
  const keepShareAllOffRef = useRef(null);
  useEffect(() => {
    if (confirmingShareAll) keepShareAllOffRef.current?.focus();
  }, [confirmingShareAll]);
  // Both answers write the shared draft, so Keep it off also undoes a confirm
  // made meanwhile on the paired device (the draft is device-parity state),
  // restoring the agency choice from before this confirmation opened.
  function closeShareAll(confirmed) {
    setForm((prev) => (confirmed
      ? { ...prev, isPublicAcrossAgencies: true, isPublic: true }
      : { ...prev, isPublicAcrossAgencies: false, isPublic: agencyBeforeShareAllRef.current }));
    setConfirmingShareAll(false);
    shareAllRef.current?.focus();
  }
  const setVisibility = (key) => (event) => {
    const checked = event.target.checked;
    // Re-checking it on an event already saved as shared only restores that
    // audience, so it needs no confirmation.
    if (key === "isPublicAcrossAgencies" && checked && !form.isPublicAcrossAgenciesOriginal) {
      agencyBeforeShareAllRef.current = Boolean(form.isPublic);
      setConfirmingShareAll(true);
      return;
    }
    if (key === "isPublicAcrossAgencies") setConfirmingShareAll(false);
    setForm((prev) => ({
      ...prev,
      [key]: checked,
      ...(key === "isPublicAcrossAgencies" && checked ? { isPublic: true } : {}),
    }));
  };
  // Required fields carry a visible * before any save is tried (finding 56);
  // the input's own required attribute still tells assistive technology.
  const fieldClass = (required) => (required ? "xus-field xus-field--required" : "xus-field");
  const name = (key) => <span className="xus-field__name">{t(key)}</span>;
  const scheduleEdited = mode === "create" || from.changed || form.eventDate !== form.eventDateOriginal
    || (form.eventKind ?? "meeting") !== (form.eventKindOriginal ?? "meeting");
  const pastWarning = scheduleEdited && eventScheduleInPast(timed ? { ...form, startsAt: start?.toISOString() } : form, Date.now(), inputZone);
  const zoneShort = [...new Set([start || end || Date.now(), ...(end ? [end] : [])]
    .map(at => eventTimeZoneLabel(at, "en", inputZone)))].join(" → ");
  const repeatDates = creatingMeeting && chapterZoneReady ? meetingRepeatDates(start, form, inputZone, lang, true) : null;
  const repeatDatesId = `${errorId}-repeat-dates`;
  return (
    <form ref={formRef} onSubmit={submit} noValidate className="xus-form event-authoring-form">
      <p className="xus-note">{t("admin.eventRequiredNote")}</p>
      {Object.keys(errors).length > 0 && (
        <div id={errorId} ref={alertRef} className="xus-note xus-note--error" role="alert">
          <p>{t("admin.eventFormReview")}</p>
          <ul>{Object.entries(errors).map(([name, error]) => (
            <li key={name}>{error.message === "admin.eventFormInvalid" && REPEAT_LIMITS[name]
              ? `${t(fieldLabels[name])} — ${t(REPEAT_LIMITS[name].rule, REPEAT_LIMITS[name])}`
              : t(error.message, { field: t(fieldLabels[name]), max: EVENT_FORM_LIMITS.occurrences.max })}</li>
          ))}</ul>
        </div>
      )}
      <label className={fieldClass(mode === "create")}>{name("admin.fieldTitle")}<input {...fieldProps("title")} className="xus-input" value={form.title} onChange={setTitle} required={mode === "create"} minLength={EVENT_FORM_LIMITS.title.min} maxLength={EVENT_FORM_LIMITS.title.max} /></label>
      <small id={ruleId("title")} className="xus-note">
        {t(EVENT_FORM_LIMITS.title.rule, EVENT_FORM_LIMITS.title)}
        <EventTextCount t={t} count={form.title?.length ?? 0} max={EVENT_FORM_LIMITS.title.max} />
      </small>
      {mode === "create" && <>
        <label className={fieldClass(true)}>{name("admin.fieldId")}<input {...fieldProps("id")} className="xus-input" value={form.id} onChange={setWebName} required pattern={EVENT_FORM_LIMITS.id.pattern} /></label>
        <small id={ruleId("id")} className="xus-note">{t("admin.eventIdFromTitle")} {t(EVENT_FORM_LIMITS.id.rule, EVENT_FORM_LIMITS.id)}</small>
      </>}
      <label className="xus-field">{t("events.kind")}<select className="xus-input" value={form.eventKind ?? "meeting"} onChange={(event) => setForm((prev) => ({ ...prev, eventKind: event.target.value, occurrences: 1, repeatFrequency: "monthly", repeatInterval: 1, repeatThrough: null }))}>
        {["meeting", "deadline", "date_only"].map((kind) => <option key={kind} value={kind}>{t(`events.${kind}`)}</option>)}
      </select></label>
      {timed ? <>
        <label className={fieldClass(true)}>{name("admin.fieldStarts")}<input {...fieldProps("startsAt")} className="xus-input" type="datetime-local" value={from.text} onChange={set("startsAt")} required /></label>
        <label className="xus-field">{t("events.ends")}<input {...fieldProps("endsAt")} className="xus-input" type="datetime-local" value={to.text} onChange={set("endsAt")} /></label>
        {mode === "create" && <>
          <label className="xus-field">{t("events.repeatFrequency")}<select {...fieldProps("repeatFrequency")} className="xus-input" value={frequency} onChange={(event) => setForm((prev) => ({ ...prev, repeatFrequency: event.target.value, repeatInterval: 1 }))}>
            <option value="monthly">{t("events.repeatMonthly")}</option>
            <option value="weekly">{t("events.repeatWeekly")}</option>
            <option value="monthly_nth_weekday">{t("events.repeatNthWeekday")}</option>
          </select></label>
          {weekly && <>
            <label className={fieldClass(true)}>{name("events.repeatWeeks")}<input {...fieldProps("repeatInterval")} className="xus-input" type="number" min={MEETING_WEEK_INTERVAL.min} max={MEETING_WEEK_INTERVAL.max} step="1" required value={form.repeatInterval ?? 1} onChange={set("repeatInterval")} /></label>
            <small id={ruleId("repeatInterval")} className="xus-note">{t(MEETING_WEEK_INTERVAL.rule, MEETING_WEEK_INTERVAL)}</small>
          </>}
          {nthWeekday && <p className="xus-note">{t("events.repeatNthHelp")}</p>}
          <label className="xus-field">{t("events.repeatLimit")}<select className="xus-input" value={until ? "through" : "count"} onChange={(event) => setForm((prev) => ({ ...prev, repeatThrough: event.target.value === "through" ? "" : null }))}>
            <option value="count">{t("events.repeatLimitCount")}</option>
            <option value="through">{t("events.repeatLimitThrough")}</option>
          </select></label>
          {until ? <>
            <label className={fieldClass(true)}>{name("events.repeatThroughDate")}<input {...fieldProps("repeatThrough")} className="xus-input" type="date" required value={form.repeatThrough} onChange={set("repeatThrough")} aria-describedby={[ruleId("repeatThrough"), repeatDates && repeatDatesId, errors.repeatThrough && errorId].filter(Boolean).join(" ")} /></label>
            <small id={ruleId("repeatThrough")} className="xus-note">{t("events.repeatThroughHelp", EVENT_FORM_LIMITS.occurrences)}</small>
          </> : <>
            <label className={fieldClass(true)}>{name(fieldLabels.occurrences)}<input {...fieldProps("occurrences")} className="xus-input" type="number" min={EVENT_FORM_LIMITS.occurrences.min} max={EVENT_FORM_LIMITS.occurrences.max} step="1" required value={form.occurrences ?? 1} onChange={set("occurrences")} aria-describedby={[ruleId("occurrences"), repeatDates && repeatDatesId, errors.occurrences && errorId].filter(Boolean).join(" ")} /></label>
            <small id={ruleId("occurrences")} className="xus-note">
              {t(EVENT_FORM_LIMITS.occurrences.rule, EVENT_FORM_LIMITS.occurrences)} {t(frequency === "monthly" ? "events.repeatHelp" : "events.repeatWeeklyHelp")}
            </small>
          </>}
          {repeatDates && <p id={repeatDatesId} className="xus-note">{t("events.repeatDates", { zone: inputZone, dates: repeatDates })}</p>}
        </>}
        {chapterZoneReady && reviewTime && <p role="alert" className="xus-note xus-note--error">
          {[from.review && t("admin.fieldStarts"), to.review && t("events.ends")].filter(Boolean).join(", ")} — {typedTimeText(lang, "review")}
        </p>}
        <p className="xus-note">{chapterZoneReady ? t("admin.eventTimeZone", { zone: zoneShort ? `${inputZone} (${zoneShort})` : inputZone }) : typedTimeText(lang, "unavailable")}</p>
      </> : <label className={fieldClass(true)}>{name("events.date")}<input {...fieldProps("eventDate")} className="xus-input" type="date" value={form.eventDate ?? ""} onChange={set("eventDate")} required /></label>}
      {pastWarning && <p className="xus-note xus-note--warn" role="status">{t("admin.eventPastWarning")}</p>}
      {mode === "edit" && <p className="xus-note">{t("events.oneDate")}</p>}
      <label className={fieldClass(mode === "create")}>{name("admin.fieldLocation")}<input {...fieldProps("location")} className="xus-input" value={form.location} onChange={set("location")} required={mode === "create"} maxLength={120} /></label>
      <label className={fieldClass(mode === "create")}>{name("admin.fieldSummary")}<textarea {...fieldProps("summary")} className="xus-input xus-input--area" value={form.summary} onChange={(event) => setForm((prev) => ({ ...prev, summary: oneParagraph(event.target.value) }))} onKeyDown={keepOneParagraph} required={mode === "create"} maxLength={500} aria-describedby={errors.summary ? `${errorId} ${errorId}-summary-help` : `${errorId}-summary-help`} /></label>
      <small id={`${errorId}-summary-help`} className="xus-note">{t("admin.fieldSummaryHelp")}</small>
      {/* Optional: a deadline or reminder has no door code, and nobody can
          check in to an event without one. Clearing a saved code removes it
          (BUG-UG-EVENT-SAVE-SILENT-WITHOUT-CHECKIN-CODE-20261006). */}
      {timed && <>
      <label className="xus-field">{t("admin.fieldCode")}<input {...fieldProps("checkInCode")} className="xus-input xus-input--code" value={form.checkInCode} onChange={set("checkInCode")} pattern={EVENT_FORM_LIMITS.checkInCode.pattern} /></label>
      <small id={ruleId("checkInCode")} className="xus-note">
        {t(EVENT_FORM_LIMITS.checkInCode.rule, EVENT_FORM_LIMITS.checkInCode)}{" "}
        <span>{t(mode === "edit" && form.checkInCodeOriginal ? "admin.fieldCodeRemoveHelp" : mode === "create" && form.checkInCode ? "admin.fieldCodeGeneratedHelp" : "admin.fieldCodeOptionalHelp")}</span>
      </small>
      <div className="xus-btnrow">
        <button type="button" className="xus-btn" onClick={() => setForm((prev) => ({ ...prev, checkInCode: generateCheckInCode() }))}>{t("admin.generateCode")}</button>
      </div>
      {rsvpSwitch && (
        <label className="xus-event-check">
          <input type="checkbox" aria-label={t("admin.eventRsvpOpen")} checked={form.rsvpOpen !== false} onChange={(event) => { const checked = event.target.checked; setForm((prev) => ({ ...prev, rsvpOpen: checked })); }} />
          <span><strong>{t("admin.eventRsvpOpen")}</strong><small>{t("admin.eventRsvpOpenHelp")}</small></span>
        </label>
      )}
      </>}
      <fieldset className="xus-event-scope">
        <legend>{t("admin.eventScopeTitle")}</legend>
        <p className="xus-note">{t("admin.eventPublishesTo", { chapter: chapterName || t("admin.eventChapterUnavailable") })}</p>
        <label className="xus-event-check">
          <input type="checkbox" aria-label={t("admin.eventShareAgency")} checked={Boolean(form.isPublic)} disabled={Boolean(form.isPublicAcrossAgencies)} onChange={setVisibility("isPublic")} />
          <span><strong>{t("admin.eventShareAgency")}</strong><small>{t("admin.eventShareAgencyHelp")}</small></span>
        </label>
        <label className="xus-event-check">
          <input ref={shareAllRef} type="checkbox" aria-label={t("admin.eventShareAllAgencies")} aria-expanded={confirmingShareAll} checked={Boolean(form.isPublicAcrossAgencies)} onChange={setVisibility("isPublicAcrossAgencies")} />
          <span><strong>{t("admin.eventShareAllAgencies")}</strong><small>{t("admin.eventShareAllAgenciesHelp")}</small></span>
        </label>
        {confirmingShareAll && (
          <div className="xus-event-confirm" role="group" aria-labelledby={`${errorId}-share-all`}>
            <p id={`${errorId}-share-all`}><strong>{t("admin.eventShareAllConfirmTitle")}</strong></p>
            <p className="xus-note">{t("admin.eventShareAllConfirmBody")}</p>
            <div className="xus-btnrow">
              <button type="button" className="xus-btn xus-btn--go" onClick={() => closeShareAll(true)}>{t("admin.eventShareAllConfirm")}</button>
              <button ref={keepShareAllOffRef} type="button" className="xus-btn" onClick={() => closeShareAll(false)}>{t("admin.eventShareAllKeepOff")}</button>
            </div>
          </div>
        )}
      </fieldset>
      <div className="xus-btnrow">
        <BusyButton type="submit" className="xus-btn xus-btn--go" pending={busy} disabled={clockBlocked} disabledReason={clockReason}>{t(submitLabelKey)}</BusyButton>
        {onSaveDraft && <BusyButton type="button" className="xus-btn" pending={busy} disabled={clockBlocked} disabledReason={clockReason} onClick={() => {
          setWriteError(null);
          if (timed && ((from.text && !start) || (to.text && !end) || endBeforeStart)) {
            reportWriteError(endBeforeStart ? "events.endInvalid" : "events.repeatClockInvalid");
            return;
          }
          void onSaveDraft(reportWriteError);
        }}>{t("admin.saveDraft")}</BusyButton>}
        <button type="button" className="xus-btn" onClick={onCancel}>{t("admin.cancel")}</button>
      </div>
      {visibleWriteError && (
        <p ref={writeAlertRef} className="xus-note xus-note--error" role="alert">
          {visibleWriteError.contextKey && `${t(visibleWriteError.contextKey)} `}
          {t(visibleWriteError.key)}
        </p>
      )}
    </form>
  );
}

// The same checks the form's own attributes make, read from a draft value
// rather than the input, so an error can be re-judged after the paired device
// changes the draft. Keep in step with the required, pattern and length
// attributes in EventForm. Patterns are tested on the value the API sends:
// trimmed, and the code uppercased.
const EVENT_FIELD_PATTERNS = {
  id: new RegExp(`^(?:${EVENT_FORM_LIMITS.id.pattern})$`),
  checkInCode: new RegExp(`^(?:${EVENT_FORM_LIMITS.checkInCode.pattern})$`),
};
function patternValue(name, text) {
  return name === "checkInCode" ? text.toUpperCase() : text;
}
export function draftFieldError(name, value, mode) {
  const text = String(value ?? "").trim();
  if (!text) return (["startsAt", "eventDate"].includes(name) || (mode === "create" && !["checkInCode", "endsAt"].includes(name))) ? "admin.eventFormRequired" : null;
  if ((name === "occurrences" || name === "repeatInterval" || name === "repeatFrequency")
    && meetingRepeatProblem(name === "repeatInterval" ? { repeatFrequency: "weekly", repeatInterval: text } : { [name]: text })) return "admin.eventFormInvalid";
  if (EVENT_FIELD_PATTERNS[name] && !EVENT_FIELD_PATTERNS[name].test(patternValue(name, text))) return "admin.eventFormInvalid";
  if (name === "title" && text.length < EVENT_FORM_LIMITS.title.min) return "admin.eventFormInvalid";
  return null;
}

function AgendaForm({ t, busy, agendaDraft, setAgendaDraft, receiptKey, onSubmit, onSaved, onDismiss, onLateNotice }) {
  const agendaFieldRef = useRef(null);
  const mounted = useRef(false);
  const [failure, setFailure] = useState(null);

  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  return (
    <form className="xus-cardbody" onSubmit={(event) => {
      event.preventDefault();
      if (receiptKey) return;
      setFailure(null);
      void onSubmit(
        (text) => {
          if (mounted.current) setFailure(text);
          else onLateNotice(text);
        },
        (key) => {
          if (mounted.current) onSaved(key);
          else onLateNotice(t(key));
        },
      );
    }}>
      {!receiptKey && (
        <>
          <label className="xus-field">
            {t("admin.eventAgenda")}
            <textarea
              className="xus-input"
              rows={6}
              maxLength={4000}
              ref={agendaFieldRef}
              value={agendaDraft}
              onChange={(e) => setAgendaDraft(e.target.value)}
            />
          </label>
          <AgendaItemsBuilder t={t} pending={busy} agenda={agendaDraft} onAppend={setAgendaDraft} agendaFieldRef={agendaFieldRef} />
          <p className="xus-eline">{t("admin.eventAgendaHelp")}</p>
        </>
      )}
      <div className="xus-btnrow">
        <BusyButton type={receiptKey ? "button" : "submit"} className="xus-btn xus-btn--go" pending={busy} onClick={receiptKey ? onDismiss : undefined}>
          {t(receiptKey ? "admin.eventAgendaDismiss" : "admin.eventAgendaSubmit")}
        </BusyButton>
        {!receiptKey && <button type="button" className="xus-btn" onClick={onDismiss}>{t("admin.eventAgendaDismiss")}</button>}
      </div>
      {failure && <p className="xus-note xus-note--error" role="alert">{failure}</p>}
      <p className="xus-note xus-note--success" role="status">{receiptKey && t(receiptKey)}</p>
    </form>
  );
}

const GONE_EVENT = "events.gone:";
const goneEventWords = (left) => left(GONE_EVENT).map(({ name, value, label }) => ({ name, label, text: value }));
// The texts and times an edit of an event changed, one to a line.
const changedEventText = (form, before) => ["title", "startsAt", "endsAt", "eventDate", "location", "summary"]
  .filter((name) => form[name] && form[name] !== before[name]).map((name) => String(form[name]).replace(/^(\d{4}-\d\d-\d\d)T/u, "$1 ")).join("\n");
const EVENT_PAGE_SIZE = 10;
const RECENT_PAST_MS = 7 * 24 * 3600 * 1000;

export function EventAuthoringCard({
  events,
  api,
  onNotice,
  reload,
  titleKey = "admin.eventsTitle",
  subKey = "admin.eventsSub",
  emptyKey = null,
  chapterName = "",
  chapterId = null,
  showHeading = true,
  // A page that names its events in its own header (the
  // Events desk) passes that header's action slot, and "New event" goes there
  // instead of sitting alone in a band at the top of the card.
  headerActionSlot = null,
  loading = false,
  // The list could not be read: the page around this card says so.
  unread = false,
  renderConnectedActions = null,
  fernDesk = false,
  // The events desk passes this for the Steward, Advisor and Admin
  // roles; an event inside its check-in window then shows "Check in".
  onOpenCheckin = null,
}) {
  const { t, lang } = useLang();
  const chapterZone = useGroupTimeZone({ chapterId });
  const chapterZoneReady = Boolean(useGroupEntryZone({ chapterId }));
  const [running, setBusy] = useState(false);
  const active = useRef(false);
  const inFlight = useRef(false);
  // REQ-UG-MEETING-QUORUM-COUNTS-20261030: each meeting's quorum and
  // checked-in count, and (where the desk can write it) the quorum control.
  const quorum = useEventQuorum(api?.loadEventQuorum, events);
  const saveQuorum = async (eventId, value, reportSaved) => {
    const result = await api.setEventQuorum(eventId, value);
    if (!active.current) return;
    // The quorum bumps the event's version, and the list re-reads it. An open
    // edit or agenda form for this event adopts the new version only when
    // this save accounts for the whole change: one step past the version the
    // form holds, or none when nothing changed. Anything else (an undo in
    // another tab, say) means the form's fields are stale, so it keeps its
    // version and its save is refused instead of putting back what changed.
    if (Number.isInteger(result?.version)) {
      const next = (held) => (Number.isInteger(held) && result.version === held + (result.changed === false ? 0 : 1) ? result.version : held);
      setForm((current) => (current?.id === eventId ? { ...current, version: next(current.version) } : current));
      if (agendaId === eventId) setAgendaVersion((held) => next(held));
    }
    const notice = value === null ? "eventQuorum.cleared" : "eventQuorum.saved";
    if (!reportSaved(notice)) onNotice(t(notice));
    reload();
    await quorum.refresh();
  };
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  // Parity keys carried over verbatim from AdminView so an operator who starts
  // an edit on the desktop still finds it open on the companion phone.
  const [creating, setCreating] = useDeviceParityState("admin.creatingEvent", false);
  const [editingId, setEditingId] = useDeviceParityState("admin.editingEventId", null);
  const [form, setForm] = useDeviceParityState("admin.eventForm", EMPTY_EVENT);
  const [cancellingId, setCancellingId] = useDeviceParityState("admin.cancellingEventId", null);
  const [cancelReason, setCancelReason] = useDeviceParityState("admin.eventCancelReason", "");
  const [deletingId, setDeletingId] = useDeviceParityState("admin.deletingEventId", null);
  const [agendaId, setAgendaId] = useDeviceParityState("admin.agendaEventId", null);
  const [agendaDraft, setAgendaDraft] = useDeviceParityState("admin.eventAgendaDraft", "");
  // The version the agenda editor opened, sent back so a stale save is refused.
  // It travels with the agenda id and draft, so the paired phone saves the
  // form with the same version the desktop opened.
  const [agendaVersion, setAgendaVersion] = useDeviceParityState("admin.eventAgendaVersion", null);
  // A menu press keeps what is typed here and brings it back; closing the form,
  // or opening another over it, asks first (src/lib/keptDrafts.jsx).
  const formBase = useRef("");
  const agendaBase = useRef("");
  // The title of the event the open form is about, kept for when it is gone.
  const about = useRef("");
  // Receipts change the version and comparison fields, never the typed draft.
  // Equal wall text entered on two different clocks is not the same save.
  const formText = (value) => JSON.stringify(value, [...DRAFT_KEYS, "startsAtZone", "endsAtZone"]);
  // An edit whose title was emptied is still that event, not a new one.
  const keptTitle = (kept) => kept.form.title?.trim() || (kept.editingId ? kept.about?.trim() : "");
  function openForm(next) {
    formBase.current = formText(next);
    setForm(next);
  }
  const { forget: forgetText, leave: closeAfterAsking, save: saveText, saving } = useKeptForm("events.form", {
    read: () => (((creating || editingId) && formText(form) !== formBase.current)
      || (agendaId && agendaDraft !== agendaBase.current) || (cancellingId && cancelReason.trim())
      ? { creating, editingId, form, formBase: formBase.current, about: about.current, agendaId, agendaDraft, agendaBase: agendaBase.current, agendaVersion, cancellingId, cancelReason }
      : null),
    restore: (kept) => {
      formBase.current = kept.formBase;
      about.current = kept.about;
      agendaBase.current = kept.agendaBase;
      setCreating(kept.creating);
      setEditingId(kept.editingId);
      setForm(kept.form);
      setAgendaId(kept.agendaId);
      setAgendaDraft(kept.agendaDraft);
      setAgendaVersion(kept.agendaVersion);
      setCancellingId(kept.cancellingId);
      setCancelReason(kept.cancelReason);
    },
    label: (kept) => (kept.agendaId ? t("leave.eventAgenda") : kept.cancellingId ? t("leave.eventCancelReason")
      : keptTitle(kept) ? t("leave.quoted", { text: keptTitle(kept) }) : t("leave.newEvent")),
    reset: () => closeAll(),
  });
  useKeptAgain("events.form", () => reload());
  // An event that was deleted while a form about it held text: the text moves
  // out of the form and is shown, to copy or discard.
  const { left, aside, discard } = useKeptGone();
  const [goneWords, setGoneWords] = useState(/** @type {ReturnType<typeof goneEventWords>} */ ([]));
  useLayoutEffect(() => setGoneWords(goneEventWords(left)), [left]); // also another person's, chapter's or hat's: none
  const createdEditingIdRef = useRef(null);
  const createdVersionSyncRef = useRef(null);
  const openId = creating ? null : editingId ?? agendaId ?? cancellingId;
  const openEvent = openId ? events?.find((item) => item.id === openId) : null;
  useLayoutEffect(() => {
    if (openEvent) {
      about.current = openEvent.title;
      if (createdEditingIdRef.current === openEvent.id) createdEditingIdRef.current = null;
    } else if (createdEditingIdRef.current && editingId !== createdEditingIdRef.current) {
      createdEditingIdRef.current = null;
    }
  });
  useEffect(() => {
    if (!openId || openEvent || openId === createdEditingIdRef.current || loading || !Array.isArray(events) || running || saving) return;
    const words = agendaId ? agendaDraft !== agendaBase.current && agendaDraft
      : cancellingId ? cancelReason
        : formText(form) !== formBase.current && changedEventText(form, JSON.parse(formBase.current || "{}"));
    if (words && words.trim()) {
      aside(`${GONE_EVENT}${openId}:${left(GONE_EVENT).length}`, words.trim(), t(agendaId ? "leave.agendaFor" : cancellingId ? "leave.cancelReasonFor" : "leave.changesTo", { text: about.current }));
      setGoneWords(goneEventWords(left));
    }
    closeAll();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- once an event has left the list; what is typed is read then.
  }, [openId, openEvent, loading, events, running, saving]);
  // Also while a save from before a menu press is still running.
  const busy = running || saving;
  const typedText = (value) => JSON.stringify([formText(value.form), value.agendaDraft, value.cancelReason]);
  const latestTextRef = useRef("");
  latestTextRef.current = typedText({ form, agendaDraft, cancelReason });
  const latestForm = useRef(form);
  latestForm.current = form;
  useEffect(() => {
    const targetId = createdVersionSyncRef.current;
    if (!targetId) return;
    if (editingId !== targetId) {
      createdVersionSyncRef.current = null;
      return;
    }
    const row = (events || []).find((item) => item.id === targetId);
    if (!row || !Number.isInteger(row.version)) return;
    createdVersionSyncRef.current = null;
    setForm((current) => (current?.id === targetId ? { ...current, version: row.version } : current));
  }, [editingId, events, setForm]);
  // Closes what is open, then opens the next: asks first if text would go.
  const switchTo = (open = () => {}) => closeAfterAsking(() => { closeAll(); open(); });
  const [agendaReceipt, setAgendaReceipt] = useState(null);
  const [eventReceipt, setEventReceipt] = useState(null);
  const cancellationTarget = useRef(null);
  useLayoutEffect(() => {
    if (!eventReceipt || !cancellationTarget.current) return;
    const row = cancellationTarget.current;
    cancellationTarget.current = null;
    // Closing the form can release a row held outside the current page or fold.
    if (!row.isConnected) {
      setEventReceipt(null);
      onNotice(t(eventReceipt.key));
    }
  }, [eventReceipt, onNotice, t]);
  // Staff drafts are chapter records; the door display stays on this device.
  const draftsOffered = Boolean(api.listEventDrafts && api.saveEventDraft && api.archiveEventDraft);
  const draftArchiveOffered = draftsOffered && Boolean(api.listArchivedEventDrafts && api.restoreEventDraft);
  const rsvpSwitch = Boolean(api.setEventRsvpOpen);
  const [drafts, setDrafts] = useState([]);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [draftArchive, setDraftArchive] = useState({ rows: [], nextCursor: null });
  const [archiveError, setArchiveError] = useState(null);
  const [archiveLoading, setArchiveLoading] = useState(false);
  const archiveRequest = useRef(0);
  const archiveToggle = useRef(null);
  const archiveId = useId();
  // A deleted event is kept; an open Archived events list re-reads
  // after each delete.
  const archiveOffered = Boolean(api.listArchivedEvents && api.restoreArchivedEvent);
  const [archiveRefresh, setArchiveRefresh] = useState(0);
  const [doorEventId, setDoorEventId] = useState(null);
  const doorTriggerRef = useRef(null);
  const loadDrafts = useCallback(async () => {
    if (!draftsOffered) return;
    try {
      const rows = await api.listEventDrafts();
      if (active.current) setDrafts(Array.isArray(rows) ? rows : []);
    } catch {
      // A desk without the drafts function yet still lists its events.
    }
  }, [api, draftsOffered]);
  useEffect(() => { loadDrafts(); }, [loadDrafts]);
  const loadDraftArchive = useCallback(async (cursor = null) => {
    const request = ++archiveRequest.current;
    setArchiveLoading(true);
    setArchiveError(null);
    try {
      const page = await api.listArchivedEventDrafts(cursor);
      if (!Array.isArray(page?.rows) || page.rows.some((row) => !row?.id || typeof row.title !== "string")) {
        throw new Error("invalid archived event drafts");
      }
      if (active.current && request === archiveRequest.current) {
        setDraftArchive((previous) => ({
          rows: cursor ? [...previous.rows, ...page.rows] : page.rows,
          nextCursor: page.nextCursor ?? null,
        }));
      }
    } catch (error) {
      if (active.current && request === archiveRequest.current) setArchiveError({ key: rpcRefusalKey(error, "admin.eventDraftArchiveLoadFailed"), cursor });
    } finally {
      if (active.current && request === archiveRequest.current) setArchiveLoading(false);
    }
  }, [api]);
  useEffect(() => {
    if (archiveOpen && draftArchiveOffered) void loadDraftArchive();
    return () => { archiveRequest.current += 1; };
  }, [draftArchiveOffered, archiveOpen, loadDraftArchive]);
  const closeDoorDisplay = useCallback(() => {
    setDoorEventId(null);
  }, []);

  // Every write funnels through here so one in-flight guard covers all six
  // verbs, and so a refused write reaches the operator translated rather than
  // as the raw English the database raised (UB-EVT-05's mapping, reused).
  async function run(work, notice, { savesText = false, switchWaits = false, reportFailureKey, reportFailureText = onNotice, reportSuccessKey = (key) => onNotice(t(key)) } = {}) {
    if (!active.current || inFlight.current || saving) return false;
    inFlight.current = true;
    setBusy(true);
    const sent = typedText({ form, agendaDraft, cancelReason });
    try {
      const result = await (savesText ? saveText(work, { switchWaits }) : work());
      // Saved after the person left for another page: nothing is left to bring back.
      if (savesText) forgetText((kept) => typedText(kept) === sent);
      if (!active.current) return false;
      reportSuccessKey(typeof notice === "function" ? notice(result) : notice);
      reload();
      return result ?? true;
    } catch (err) {
      //: create_member_event and create_member_event_model refuse a
      // taken web name with 22023 "event id already exists" (MemberApiError
      // prefixes its label); say it in the reader's language instead.
      if (active.current) {
        const refusal = eventRefusalKey(err);
        if (reportFailureKey) reportFailureKey(refusal);
        else reportFailureText(t(refusal));
      }
      return false;
    } finally {
      inFlight.current = false;
      if (active.current) setBusy(false);
    }
  }

  function closeAll() {
    if (!active.current) return;
    createdEditingIdRef.current = null;
    createdVersionSyncRef.current = null;
    setCreating(false);
    setEditingId(null);
    setCancellingId(null);
    setDeletingId(null);
    setAgendaId(null);
    setAgendaDraft("");
    setAgendaVersion(null);
    setAgendaReceipt(null);
    setEventReceipt(null);
    setCancelReason("");
    setForm(EMPTY_EVENT);
  }

  async function submitCreate(event, reportFailure) {
    event.preventDefault();
    const timed = (form.eventKind ?? 'meeting') === 'meeting';
    // RSVP collection off travels with the create (one server transaction).
    // The draft archive follows it; a failed archive is reported without
    // losing the event.
    let draftRemovalUnconfirmed = false;
    const sentForm = { ...form };
    const sentStartsAt = timed ? meetingEndpoint(form, "startsAt", chapterZone).instant : null;
    const sentEndsAt = timed ? meetingEndpoint(form, "endsAt", chapterZone).instant : null;
    const sentRsvpOpen = !(timed && rsvpSwitch && form.rsvpOpen === false);
    const sent = typedText({ form, agendaDraft, cancelReason });
    const ok = await run(
      async () => {
        const result = await api.createEvent({ ...form,
          summary: oneParagraph(form.summary),
          startsAt: sentStartsAt,
          endsAt: sentEndsAt,
          timezone: chapterZone,
          eventDate: timed ? null : form.eventDate,
          checkInCode: timed ? form.checkInCode : '',
          rsvpOpen: sentRsvpOpen,
        });
        try {
          if (form.draftId && draftsOffered) {
            const receipt = await api.archiveEventDraft(form.draftId);
            if (receipt?.id !== form.draftId || receipt.archived !== true) draftRemovalUnconfirmed = true;
          }
        } catch {
          draftRemovalUnconfirmed = true;
        }
        return result;
      },
      "admin.eventCreated",
      { savesText: true, switchWaits: true, reportFailureKey: reportFailure },
    );
    if (draftRemovalUnconfirmed && active.current) onNotice(t("admin.eventDraftRemovalUnconfirmed"));
    if (ok) {
      if (latestTextRef.current === sent) {
        closeAll();
      } else {
        // Newer words were typed while Create event ran: switch the open form
        // into an edit of the created event so saving again updates it instead
        // of publishing a second event. Both forms use the chapter clock.
        const createdId = (typeof ok?.id === "string" && ok.id.trim()) || sentForm.id.trim();
        if (createdId) {
          const current = latestForm.current;
          const startsAtOriginal = sentForm.startsAt;
          const endsAtOriginal = sentForm.endsAt ?? "";
          const base = {
            ...sentForm,
            editAtTop: true,
            id: createdId,
            draftId: undefined,
            startsAt: startsAtOriginal,
            startsAtOriginal,
            startsAtStored: sentStartsAt,
            endsAt: endsAtOriginal,
            endsAtOriginal,
            endsAtStored: sentEndsAt,
            eventKindOriginal: sentForm.eventKind ?? "meeting",
            eventDateOriginal: sentForm.eventDate ?? "",
            checkInCodeOriginal: sentForm.checkInCode || "",
            isPublicOriginal: Boolean(sentForm.isPublic),
            isPublicAcrossAgenciesOriginal: Boolean(sentForm.isPublicAcrossAgencies),
            rsvpOpenOriginal: sentRsvpOpen,
            version: Number.isInteger(ok?.version) ? ok.version : 1,
          };
          formBase.current = formText(base);
          about.current = sentForm.title.trim();
          createdEditingIdRef.current = createdId;
          if (!Number.isInteger(ok?.version)) createdVersionSyncRef.current = createdId;
          setCreating(false);
          setEditingId(createdId);
          setForm({
            ...current,
            editAtTop: true,
            id: createdId,
            draftId: undefined,
            startsAtOriginal: base.startsAtOriginal,
            startsAtOriginalZone: base.startsAtZone,
            startsAtStored: base.startsAtStored,
            endsAtOriginal: base.endsAtOriginal,
            endsAtOriginalZone: base.endsAtZone,
            endsAtStored: base.endsAtStored,
            eventKindOriginal: base.eventKindOriginal,
            eventDateOriginal: base.eventDateOriginal,
            checkInCodeOriginal: base.checkInCodeOriginal,
            isPublicOriginal: base.isPublicOriginal,
            isPublicAcrossAgenciesOriginal: base.isPublicAcrossAgenciesOriginal,
            rsvpOpenOriginal: base.rsvpOpenOriginal,
            version: base.version,
          });
        }
      }
      if (form.draftId) {
        loadDrafts();
        if (archiveOpen) void loadDraftArchive();
      }
    }
  }

  async function submitDraft(reportFailure) {
    if (!form.title?.trim()) {
      reportFailure("admin.eventDraftNeedsTitle");
      return;
    }
    const sent = typedText({ form, agendaDraft, cancelReason });
    const ok = await run(
      () => api.saveEventDraft(form.draftId || null, draftFieldsFromForm(form, chapterZone)),
      "admin.eventDraftSaved",
      { savesText: true, switchWaits: true, reportFailureKey: reportFailure },
    );
    if (ok) {
      if (latestTextRef.current === sent) closeAll();
      else if (ok?.id && !form.draftId) setForm((current) => ({ ...current, draftId: ok.id }));
      loadDrafts();
    }
  }

  async function archiveDraft(draftId, reportFailureText, trigger) {
    const ok = await run(async () => {
      const receipt = await api.archiveEventDraft(draftId);
      if (receipt?.id !== draftId || receipt.archived !== true) throw new Error("unconfirmed event draft change");
      return receipt;
    }, "admin.eventDraftArchived", { reportFailureText });
    if (ok) {
      if (document.activeElement === trigger) archiveToggle.current?.focus();
      if (form.draftId === draftId) closeAll();
      loadDrafts();
      if (archiveOpen) void loadDraftArchive();
    }
  }

  async function restoreDraft(draftId, trigger) {
    const ok = await run(async () => {
      const receipt = await api.restoreEventDraft(draftId);
      if (receipt?.id !== draftId || receipt.restored !== true) throw new Error("unconfirmed event draft change");
      return receipt;
    }, "admin.eventDraftRestored");
    if (ok) {
      if (document.activeElement === trigger) archiveToggle.current?.focus();
      setDraftArchive((previous) => ({ ...previous, rows: previous.rows.filter((row) => row.id !== draftId) }));
      loadDrafts();
      if (archiveOpen) void loadDraftArchive();
    }
  }

  async function submitEdit(event, reportFailure) {
    event.preventDefault();
    // startsAt is prefilled so the operator can SEE the current time, but it is
    // only sent when they actually changed it. Sending it back unchanged would
    // not be harmless: <input type="datetime-local"> has minute precision, so a
    // stored time carrying seconds would round-trip to a different value, the
    // server would score that as a real reschedule, and every member who said
    // they were going would be notified of a change nobody made.
    const timed = (form.eventKind ?? 'meeting') === 'meeting';
    const from = meetingEndpoint(form, "startsAt", chapterZone);
    const to = meetingEndpoint(form, "endsAt", chapterZone);
    const startsAt = timed && from.changed ? from.instant : null;
    const scheduleEdited = form.eventKind !== form.eventKindOriginal
      || (timed ? from.changed || to.changed : form.eventDate !== form.eventDateOriginal);
    const fields = {
      eventModelRequired: form.eventKindOriginal !== 'meeting' || Boolean(form.endsAtOriginal),
      schedule: scheduleEdited ? {
        kind: form.eventKind,
        startsAt: timed ? from.instant : null,
        eventDate: timed ? null : form.eventDate,
        endsAt: timed ? to.instant : null,
      } : null,
      title: form.title.trim() || null,
      startsAt,
      location: form.location.trim() || null,
      summary: oneParagraph(form.summary).trim() || null,
      checkInCode: timed ? form.checkInCode.trim() || null : "",
      // The edit form opens with the saved code filled in, so an emptied field
      // is a deliberate removal, not an omission.
      removeCheckInCode: !timed || (!form.checkInCode.trim() && Boolean(form.checkInCodeOriginal)),
      isPublic: form.isPublic !== form.isPublicOriginal ? Boolean(form.isPublic) : null,
      isPublicAcrossAgencies: form.isPublicAcrossAgencies !== form.isPublicAcrossAgenciesOriginal
        ? Boolean(form.isPublicAcrossAgencies)
        : null,
      // A save from a stale form is refused rather than overwriting a newer
      // change (an undo included).
      expectedVersion: form.version,
    };
    // RSVP collection has its own switch; the update goes first, so a retry
    // after a failed switch finds the fields already saved.
    const rsvpChanged = timed && rsvpSwitch && (form.rsvpOpen !== false) !== (form.rsvpOpenOriginal !== false);
    const sent = typedText({ form, agendaDraft, cancelReason });
    let savingRsvp = false;
    const ok = await run(
      async () => {
        const result = await api.updateEvent(editingId, fields);
        // The first write is committed even if the RSVP switch fails. A retry
        // compares against that write, not the row we opened. In particular,
        // undoing a wider audience must send false alongside the newer words.
        if (active.current) {
          formBase.current = formText({ ...form, rsvpOpen: form.rsvpOpenOriginal });
          setForm((current) => ({
            ...current,
            version: Number.isInteger(result?.version) ? result.version : current.version,
            isPublicOriginal: form.isPublic,
            isPublicAcrossAgenciesOriginal: form.isPublicAcrossAgencies,
            checkInCodeOriginal: fields.checkInCode ?? "",
            ...(fields.schedule && {
              eventKindOriginal: fields.schedule.kind,
              eventDateOriginal: fields.schedule.eventDate ?? "",
              startsAtOriginal: timed ? form.startsAt : "",
              startsAtOriginalZone: form.startsAtZone,
              startsAtStored: fields.schedule.startsAt,
              endsAtOriginal: timed ? form.endsAt : "",
              endsAtOriginalZone: form.endsAtZone,
              endsAtStored: fields.schedule.endsAt,
            }),
          }));
        }
        if (!rsvpChanged) return result;
        // The switch is its own request, so it sends the version this update
        // left: an undo landing between the two refuses the switch instead of
        // letting it put back what the undo took away.
        savingRsvp = true;
        const switched = await api.setEventRsvpOpen(editingId, form.rsvpOpen !== false, result?.version);
        if (active.current) setForm((current) => ({
          ...current,
          version: Number.isInteger(switched?.version) ? switched.version : current.version,
          rsvpOpenOriginal: form.rsvpOpen !== false,
        }));
        return { ...result, updated: true };
      },
      (r) => (r?.updated === false ? "admin.eventNoChange" : "admin.eventUpdated"),
      {
        savesText: true,
        reportFailureKey: (key) => {
          if (!savingRsvp) {
            reportFailure(key);
            return;
          }
          reportFailure(
            key === "toast.saveFailed" ? "admin.eventRsvpRetry" : key,
            "admin.eventRsvpUnconfirmed",
          );
        },
      },
    );
    if (ok && latestTextRef.current === sent) closeAll();
    else if (ok) formBase.current = formText(form);
  }

  function submitCancel(eventId, reportFailureText, row) {
    return run(
      () => api.cancelEvent(eventId, cancelReason),
      // The RPC is idempotent, so a second cancel reports honestly rather than
      // claiming it just told everyone again.
      (r) => (r?.changed === false ? "admin.eventNoop" : "admin.eventCancelled"),
      {
        savesText: true,
        reportFailureText,
        reportSuccessKey: (key) => {
          closeAll();
          cancellationTarget.current = row;
          setEventReceipt({ eventId, key });
        },
      },
    );
  }

  function submitRestore(eventId, reportFailureText, canShowReceipt) {
    return run(
      () => {
        setEventReceipt(null);
        return api.restoreEvent(eventId);
      },
      (r) => (r?.changed === false ? "admin.eventNoop" : "admin.eventRestored"),
      {
        reportFailureText,
        reportSuccessKey: (key) => {
          closeAll();
          if (canShowReceipt()) setEventReceipt({ eventId, key });
          else onNotice(t(key));
        },
      },
    );
  }

  async function submitDelete(eventId, reportFailureText) {
    const ok = await run(() => api.deleteEvent(eventId), "admin.eventDeleted", { reportFailureText });
    if (ok) {
      closeAll();
      setArchiveRefresh((count) => count + 1);
    }
  }

  async function submitAgenda(reportFailureText, reportSuccessKey) {
    // Without the version the form opened, the database could not tell a
    // stale save from a fresh one, so the save is not sent at all.
    if (!Number.isInteger(agendaVersion)) {
      reportFailureText(t("admin.eventAgendaReopen"));
      return;
    }
    await run(
      () => api.setEventAgenda(agendaId, agendaDraft, agendaVersion),
      (r) => (r?.agenda ? "admin.eventAgendaSaved" : "admin.eventAgendaCleared"),
      { savesText: true, reportFailureText, reportSuccessKey },
    );
  }

  const nowMs = useZoneCalendarDay([chapterZone]).getTime();
  const rows = (events || []).map((event) => {
    if (!event.startsAt && !event.eventDate) return event;
    const row = { ...event, timeZone: chapterZone };
    return { ...row, ...eventModelLabels(row, lang, eventHasPassed(row, nowMs), chapterZone) };
  });
  // Upcoming events first, then
  // the past ones under their own heading and badge; history stays listed.
  const upcomingRows = rows.filter((item) => !eventIsPast(item, nowMs)).sort(compareEventSchedule);
  const pastRows = rows.filter((item) => eventIsPast(item, nowMs)).sort((a, b) => compareEventSchedule(a, b, -1));
  const pastIds = new Set(pastRows.map((item) => item.id));
  // UX-UG-LONG-PAGES-RENDER-EVERY-ROW-EXPANDED-WITH-NO-PAGING-20261122
  // (A-3, B-42): every event used to be drawn with its whole toolset, 124 of
  // them on one 41,453 px page. Upcoming events come ten to a page; past ones
  // page the same way, folded unless one ended in the last week, so last
  // night's attendance is still in view. A person's choice of fold wins over
  // that default. The pager clamps to an existing page after any change to the
  // list, and a row whose form is open stays drawn when its page or fold is
  // left. Each title is a heading one level under its group's, so a screen
  // reader can move between events.
  const upcomingPage = usePagedList(upcomingRows, EVENT_PAGE_SIZE);
  const pastPage = usePagedList(pastRows, EVENT_PAGE_SIZE);
  const summary = fernDesk && !loading ? [
    ["admin.eventsUpcomingTitle", upcomingPage.total],
    ["admin.eventsPastTitle", pastPage.total],
    ["admin.eventDraftsTitle", drafts.length],
  ].filter(([, count]) => count > 0) : [];
  const [pastChoice, setPastChoice] = useState(null);
  const pastOpen = pastChoice ?? pastRows.some((item) => eventEndedSince(item, nowMs - RECENT_PAST_MS));
  const pastListId = useId();
  // Groups and events sit one and two levels under the heading above them: the
  // card's h3, or the hidden h2 WorkspaceCardTitle keeps when the page already
  // prints that title, or on the Events desk (no card title) the page's h1.
  const pageTitle = useWorkspaceTitle(null);
  const cardLevel = !showHeading ? 1 : pageTitle && pageTitle === t(titleKey) ? 2 : 3;
  const GroupTitle = `h${cardLevel + 1}`;
  const EventTitle = `h${cardLevel + (pastRows.length > 0 ? 2 : 1)}`;
  const editorRowId = editingId ?? agendaId ?? cancellingId ?? deletingId;
  const shownAgendaReceipt = !creating && editorRowId == null ? agendaReceipt : null;
  const formRowId = editorRowId ?? shownAgendaReceipt?.eventId;
  // A past row kept on screen for its open form counts as shown, so the toggle
  // never says the past events are hidden while one is in view.
  const pastShown = pastOpen || (formRowId != null && pastRows.some((item) => item.id === formRowId));
  const shownRows = (group, paged) => {
    const listed = group === "upcoming" || pastOpen ? paged.rows : [];
    const held = formRowId != null && !listed.some((item) => item.id === formRowId)
      && (group === "past" ? pastRows : upcomingRows).find((item) => item.id === formRowId);
    return held ? [...listed, held] : listed;
  };

  const newEventButton = !creating && (
    <button type="button" className="xus-btn xus-btn--go" onClick={() => switchTo(() => { setCreating(true); openForm({ ...EMPTY_EVENT, checkInCode: generateCheckInCode() }); })}>
      {t("admin.newEvent")}
    </button>
  );
  const newEventInHeader = !showHeading && Boolean(headerActionSlot);
  const card = (
    <article id="admin-events" className={`${PLANE_CARD_CLASS} xus-card role-section-target`} tabIndex="-1">
      {newEventInHeader ? (newEventButton && createPortal(newEventButton, headerActionSlot)) : (
        <header className={`xus-cardhead${showHeading ? "" : " xus-cardhead--actions"}`}>
          {showHeading && <span className="xus-glyph" aria-hidden="true"><CalendarDays size={18} /></span>}
          {showHeading && <div className="xus-cardhead__copy">
            <WorkspaceCardTitle outline as="h3" className="xus-cardttl">{t(titleKey)}</WorkspaceCardTitle>
            <p className="xus-cardsub">{t(subKey)}</p>
          </div>}
          {newEventButton}
        </header>
      )}
      <KeptGoneWords className="xus-cardbody" items={goneWords} message="leave.goneEvent" onDiscard={(name) => { discard(name); setGoneWords(goneEventWords(left)); }} />
      {/* Keep the same fields mounted while Create becomes Edit, including
          when the list read brings the new row back. */}
      {(creating || (editingId && (form.editAtTop || !rows.some((item) => item.id === editingId)))) && (
        <div className="xus-cardbody">
          {creating && draftsOffered && <p className="xus-note">{t("admin.eventDraftLimit", { count: EVENT_DRAFT_ACTIVE_LIMIT })}</p>}
          <EventForm mode={creating ? "create" : "edit"} form={form} setForm={setForm} onSubmit={creating ? submitCreate : submitEdit} onCancel={() => switchTo()} busy={busy} chapterName={chapterName} t={t} chapterZone={chapterZone} chapterZoneReady={chapterZoneReady}
            rsvpSwitch={rsvpSwitch} onSaveDraft={creating && draftsOffered ? submitDraft : null} submitLabelKey={creating && form.draftId ? "admin.publishEvent" : "admin.save"} />
        </div>
      )}
      {draftsOffered && drafts.length > 0 && (
        <div className="xus-cardbody xus-event-drafts">
          <p className="xus-eline"><strong>{t("admin.eventDraftsTitle")}</strong></p>
          <p className="xus-note">{t("admin.eventDraftsHelp")}</p>
          <ul className="xus-event-drafts__list">
            {drafts.map((draft) => {
              const fields = draft.fields || {};
              const kind = fields.eventKind || "meeting";
              // A draft's dates are whatever was saved; only a readable one is
              // formatted, so a bad value never stops the list rendering.
              const startsAt = kind === "meeting" ? draftMeetingInstant(fields.startsAt, chapterZone) : null;
              const endsAt = startsAt ? draftMeetingInstant(fields.endsAt, chapterZone) : null;
              const eventDate = kind !== "meeting" && typeof fields.eventDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(fields.eventDate)
                && Number.isFinite(Date.parse(`${fields.eventDate}T12:00:00`)) ? fields.eventDate : null;
              const when = startsAt || eventDate
                ? eventModelLabels({ eventKind: kind, startsAt, endsAt, eventDate }, lang, false, chapterZone).startsLabel
                : t("admin.eventDraftUnscheduled");
              return (
                <li key={draft.id} className="xus-erow" data-automation-source-id={draft.id}>
                  <strong className="xus-etitle">{fields.title}</strong>
                  <span className="xus-badge">{t("admin.eventDraftBadge")}</span>
                  <p className="xus-eline">{when}</p>
                  <EventDraftActions
                    t={t}
                    busy={busy}
                    title={fields.title}
                    chapterZoneReady={chapterZoneReady}
                    onReview={() => switchTo(() => { setCreating(true); openForm(formFromDraft(draft, chapterZone)); })}
                    onArchive={(reportFailure, trigger) => archiveDraft(draft.id, reportFailure, trigger)}
                    onLateFailure={onNotice}
                  />
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {draftArchiveOffered && (
        <div className="xus-cardbody">
          <Button ref={archiveToggle} type="button" variant="secondary" size="small" aria-expanded={archiveOpen} aria-controls={archiveOpen ? archiveId : undefined} onClick={() => {
            if (!archiveOpen) setDraftArchive({ rows: [], nextCursor: null });
            setArchiveOpen(!archiveOpen);
          }}>
            {t(archiveOpen ? "admin.eventDraftArchiveClose" : "admin.eventDraftArchive")}
          </Button>
          {archiveOpen && <div id={archiveId}>
            <p className="xus-note">{t("admin.eventDraftArchiveHelp")} {t("admin.eventDraftLimit", { count: EVENT_DRAFT_ACTIVE_LIMIT })}</p>
            {archiveLoading && <p className="xus-note" role="status">{t("admin.eventDraftArchiveLoading")}</p>}
            {archiveError && <>
              <p className="xus-note xus-note--error" role="alert">{t(archiveError.key)}</p>
              <BusyButton type="button" className="xus-btn" pending={archiveLoading} onClick={() => void loadDraftArchive(archiveError.cursor)}>
                {t("admin.eventDraftArchiveRetry")}
              </BusyButton>
            </>}
            {!archiveLoading && !archiveError && !draftArchive.rows.length && !draftArchive.nextCursor
              && <p className="xus-note">{t("admin.eventDraftArchiveEmpty")}</p>}
            {!!draftArchive.rows.length && <ul className="xus-event-drafts__list">
              {draftArchive.rows.map((draft) => <li key={draft.id} className="xus-erow">
                <strong className="xus-etitle">{draft.title}</strong>
                {chapterZoneReady && draft.archivedAt && <p className="xus-eline">
                  <time dateTime={draft.archivedAt}>{formatZoneInstant(draft.archivedAt, lang, chapterZone)}</time>
                </p>}
                <BusyButton type="button" className="xus-btn" pending={busy} disabled={drafts.length >= EVENT_DRAFT_ACTIVE_LIMIT}
                  disabledReason={t("admin.eventDraftLimitReached")} onClick={(event) => void restoreDraft(draft.id, event.currentTarget)}>
                  {t("admin.restoreEventDraft")}
                </BusyButton>
              </li>)}
            </ul>}
            {!archiveError && draftArchive.nextCursor && <BusyButton type="button" className="xus-btn" pending={archiveLoading}
              onClick={() => void loadDraftArchive(draftArchive.nextCursor)}>
              {t("admin.eventDraftArchiveMore")}
            </BusyButton>}
          </div>}
        </div>
      )}
      {loading && !unread && (
        <div className="xus-cardbody"><p className="xus-eline" role="status">{t("eventsDesk.loading")}</p></div>
      )}
      {emptyKey && !loading && rows.length === 0 && !creating && (
        <div className="xus-cardbody"><p className="xus-eline">{t(emptyKey)}</p></div>
      )}
      {renderConnectedActions && rows.length > 0 && <p className="xus-eline xus-event-howto">{t("admin.eventFollowUpHint")}</p>}
      {[["upcoming", upcomingPage], ["past", pastPage]].map(([group, paged]) => paged.total > 0 && <div key={group} className="xus-event-group">
      {pastRows.length > 0 && <GroupTitle className="xus-event-group__title">{t(group === "past" ? "admin.eventsPastTitle" : "admin.eventsUpcomingTitle")}</GroupTitle>}
      {group === "past" && (
        <button type="button" className="xus-btn xus-event-group__toggle" aria-expanded={pastShown} aria-controls={pastListId} onClick={() => setPastChoice(!pastShown)}>
          {pastShown ? t("admin.eventsPastHide") : paged.total === 1 ? t("admin.eventsPastShowOne") : t("admin.eventsPastShow", { count: paged.total })}
        </button>
      )}
      <div id={group === "past" ? pastListId : undefined}>
      {shownRows(group, paged).map((item) => {
        const cancelled = Boolean(item.cancelledAt);
        const past = pastIds.has(item.id);
        const timing = !cancelled && !past ? eventTimingStatus(item, nowMs) : null;
        const receiptKey = shownAgendaReceipt?.eventId === item.id ? shownAgendaReceipt.key : null;
        const eventReceiptKey = eventReceipt?.eventId === item.id ? eventReceipt.key : null;
        return (
          <div key={item.id} data-automation-source-id={item.id} className={`xus-erow${cancelled ? " xus-erow--cancelled" : ""}`}>
            <div className="xus-etop xus-etop--event">
              <div className="xus-emain">
                <div className="xus-ehead">
                  <EventTitle className="xus-etitle">{item.title}</EventTitle>
                  {past && <span className="xus-badge">{t("admin.eventPastBadge")}</span>}
                  {cancelled && <span className="xus-badge xus-badge--off">{t("admin.eventCancelledBadge")}</span>}
                </div>
                <p className="xus-eline">
                  {item.startsLabel}{timing ? ` · ${t(`admin.eventTiming.${timing}`)}` : null} · {item.location}
                </p>
                <p className="xus-event-scope-label">{eventScopeLabel(item, t)}</p>
                <p className="xus-eline">
                  {item.rsvpOpen === false ? t("admin.eventRsvpClosed") : t(past ? "admin.rsvpsPast" : "admin.rsvps", { count: item.rsvpCount ?? 0 })} · {t("admin.checkins", { count: item.checkinCount ?? 0 })}
                </p>
                <QuorumLine className="xus-eline" status={quorum.byId.get(item.id)} />
                {onOpenCheckin && eventCheckinOpen(item, nowMs) && (
                  <button type="button" className="xus-btn xus-btn--go xus-event-checkin-open" onClick={() => onOpenCheckin(item.id)} aria-label={t("eventCheckin.openLabel", { title: item.title })}>
                    {t("eventCheckin.open")}
                  </button>
                )}
                {item.checkinLockouts24h > 0 && (
                  <p className="xus-eline" role="status">{t("admin.checkinLockouts", { count: item.checkinLockouts24h })}</p>
                )}
                {cancelled && item.cancelledReason && (
                  <p className="xus-eline">{t("mevents.cancelledReason", { reason: item.cancelledReason })}</p>
                )}
                {item.agenda && (
                  <div className="xus-event-agenda">
                    <p className="xus-eline"><strong>{t("admin.eventAgenda")}</strong></p>
                    <p className="xus-eline xus-event-agenda__text">{item.agenda}</p>
                  </div>
                )}
                {item.minutes?.length > 0 && (
                  <p className="xus-eline">
                    {t("admin.eventMinutesAttached", { titles: item.minutes.map((record) => record.title).join(", ") })}
                  </p>
                )}
              </div>
              <EventActionMenu
                t={t}
                restoreAction={cancelled && (
                  <EventRestoreAction
                    t={t}
                    busy={busy}
                    onRestore={(reportFailureText, canShowReceipt) => submitRestore(item.id, reportFailureText, canShowReceipt)}
                    onLateFailure={onNotice}
                  />
                )}
                deleteAction={(
                  <button type="button" className="xus-btn xus-btn--danger" onClick={(event) => { closeActionMenu(event); const next = deletingId === item.id ? null : item.id; switchTo(() => setDeletingId(next)); }}>
                    {t("admin.deleteEvent")}
                  </button>
                )}
              >
                {!cancelled && (
                  <button
                    type="button"
                    className="xus-btn"
                    onClick={(event) => {
                      closeActionMenu(event);
                      const next = editingId === item.id ? null : item.id;
                      if (next && !chapterZoneReady && (item.eventKind ?? "meeting") === "meeting") {
                        onNotice(typedTimeText(lang, "unavailable"));
                        return;
                      }
                      switchTo(() => {
                        setEditingId(next);
                        if (next) {
                          // Prefilled from the row rather than blanked: the edit
                          // form used to open with an empty start time, showing
                          // the operator nothing where the event's actual time
                          // belongs. startsAtOriginal is kept alongside it so
                          // submitEdit can tell a real reschedule from an
                          // untouched field.
                          const shown = (value) => value ? zonedDateTimeInputValue(value, chapterZone) : "";
                          const startsAt = shown(item.startsAt);
                          openForm({
                            id: item.id,
                            title: item.title,
                            startsAt,
                            startsAtOriginal: startsAt,
                            startsAtStored: item.startsAt,
                            startsAtOriginalZone: startsAt ? chapterZone : undefined,
                            endsAtOriginalZone: item.endsAt ? chapterZone : undefined,
                            startsAtZone: startsAt ? chapterZone : undefined,
                            endsAtZone: item.endsAt ? chapterZone : undefined,
                            endsAt: shown(item.endsAt), endsAtOriginal: shown(item.endsAt), endsAtStored: item.endsAt,
                            eventKind: item.eventKind ?? "meeting", eventKindOriginal: item.eventKind ?? "meeting",
                            eventDate: item.eventDate ?? "", eventDateOriginal: item.eventDate ?? "",
                            location: item.location,
                            summary: item.summary,
                            checkInCode: item.checkInCode || "",
                            checkInCodeOriginal: item.checkInCode || "",
                            isPublic: Boolean(item.isPublic),
                            isPublicOriginal: Boolean(item.isPublic),
                            isPublicAcrossAgencies: Boolean(item.isPublicAcrossAgencies),
                            isPublicAcrossAgenciesOriginal: Boolean(item.isPublicAcrossAgencies),
                            rsvpOpen: item.rsvpOpen !== false,
                            rsvpOpenOriginal: item.rsvpOpen !== false,
                            version: Number.isInteger(item.version) ? item.version : null,
                          });
                        }
                      });
                    }}
                  >
                    {t("admin.editEvent")}
                  </button>
                )}
                {api.setEventAgenda && (
                  <button
                    type="button"
                    className="xus-btn"
                    onClick={(event) => {
                      closeActionMenu(event);
                      const next = agendaId === item.id ? null : item.id;
                      switchTo(() => {
                        setAgendaId(next);
                        agendaBase.current = item.agenda || "";
                        if (next) setAgendaDraft(item.agenda || "");
                        setAgendaVersion(next && Number.isInteger(item.version) ? item.version : null);
                      });
                    }}
                  >
                    {t(item.agenda ? "admin.editEventAgenda" : "admin.addEventAgenda")}
                  </button>
                )}
                {!cancelled && (
                  <button type="button" className="xus-btn" onClick={(event) => { closeActionMenu(event); const next = cancellingId === item.id ? null : item.id; switchTo(() => setCancellingId(next)); }}>
                    {t("admin.cancelEvent")}
                  </button>
                )}
              </EventActionMenu>
            </div>
            <p className={eventReceiptKey ? "xus-note xus-note--success" : "sr-only"} aria-live="polite" aria-atomic="true">
              {eventReceiptKey && t(eventReceiptKey)}
            </p>
            <details className="xus-event-tools">
              <Button as="summary" variant="secondary" size="small" className="xus-btn" aria-label={t("admin.eventToolsFor", { title: item.title })}>
                {t("admin.eventTools")}
              </Button>
              <div className="xus-event-sections">
                {typeof api?.setEventQuorum === "function" && !cancelled && (item.eventKind ?? "meeting") === "meeting" && (
                  <section className="xus-event-section" aria-label={`${t("admin.eventAttendanceTitle")}: ${item.title}`}>
                    <p className="xus-event-section__title" aria-hidden="true">{t("admin.eventAttendanceTitle")}</p>
                    <QuorumEditor event={item} quorum={quorum.byId.get(item.id)?.quorum ?? null} onSave={saveQuorum} pending={busy} />
                  </section>
                )}
                <section className="xus-event-section" aria-label={`${t("admin.eventDoorTitle")}: ${item.title}`}>
                  <p className="xus-event-section__title" aria-hidden="true">{t("admin.eventDoorTitle")}</p>
                  {item.checkInCode
                    ? (
                      <p className="xus-eline xus-event-door">
                        <span>{t("admin.eventDoorCode")}</span>{" "}
                        <code className="xus-code">{item.checkInCode}</code>
                        {!cancelled && (
                          <button type="button" className="xus-btn" onClick={(event) => { doorTriggerRef.current = event.currentTarget; setDoorEventId(item.id); }}>
                            {t("admin.showDoorDisplay")}
                          </button>
                        )}
                      </p>
                    )
                    : <p className="xus-eline">{t("admin.eventNoCheckIn")}</p>}
                </section>
                {renderConnectedActions && <section className="xus-event-section" aria-label={`${t("admin.eventFollowUpTitle")}: ${item.title}`}>
                  <p className="xus-event-section__title" aria-hidden="true">{t("admin.eventFollowUpTitle")}</p>
                  {renderConnectedActions(item)}
                </section>}
              </div>
            </details>
            {editingId === item.id && !form.editAtTop && (
              <EventForm mode="edit" chapterZone={chapterZone} chapterZoneReady={chapterZoneReady} form={form} setForm={setForm} onSubmit={submitEdit} onCancel={() => switchTo()} busy={busy} chapterName={item.chapterName || chapterName} t={t} rsvpSwitch={rsvpSwitch} />
            )}
            {(agendaId === item.id || receiptKey) && (
              <AgendaForm
                t={t}
                busy={busy}
                agendaDraft={agendaDraft}
                setAgendaDraft={setAgendaDraft}
                receiptKey={receiptKey}
                onSubmit={submitAgenda}
                onSaved={(key) => {
                  // Clear the paired draft while keeping this row's receipt in view.
                  closeAll();
                  setAgendaReceipt({ eventId: item.id, key });
                }}
                onDismiss={receiptKey ? () => setAgendaReceipt(null) : () => switchTo()}
                onLateNotice={onNotice}
              />
            )}
            {cancellingId === item.id && (
              <EventCancelForm
                t={t}
                busy={busy}
                seriesOccurrence={Boolean(item.seriesId)}
                reason={cancelReason}
                setReason={setCancelReason}
                onConfirm={(reportFailureText, row) => submitCancel(item.id, reportFailureText, row)}
                onDismiss={() => switchTo()}
                onLateFailure={onNotice}
              />
            )}
            {deletingId === item.id && (
              <EventDeleteForm
                t={t}
                busy={busy}
                onConfirm={(reportFailureText) => submitDelete(item.id, reportFailureText)}
                onDismiss={closeAll}
                onLateFailure={onNotice}
              />
            )}
          </div>
        );
      })}
      {(group === "upcoming" || pastOpen) && paged.total > EVENT_PAGE_SIZE && (
        <Pager total={paged.total} page={paged.page} pageSize={EVENT_PAGE_SIZE} onPageChange={paged.setPage}
          labels={{ navigation: t(group === "past" ? "admin.eventsPastTitle" : "admin.eventsUpcomingTitle") }} />
      )}
      </div>
      </div>)}
      {archiveOffered && (
        <ArchivedEventsSection api={api} reload={reload} onNotice={onNotice} refreshKey={archiveRefresh} chapterZone={chapterZone} headingLevel={cardLevel + 1} />
      )}
      {(() => {
        const doorEvent = doorEventId ? rows.find((item) => item.id === doorEventId && item.checkInCode) : null;
        return doorEvent ? <DoorDisplay event={doorEvent} opener={doorTriggerRef.current} onClose={closeDoorDisplay} t={t} /> : null;
      })()}
    </article>
  );

  return (
    <>
      {summary.length > 0 && (
        <ChartArrival as="dl" name="fern-events-desk:summary" className="fern-events-desk__stats">
          {summary.map(([label, count], index) => (
            <div className="fern-events-desk__stat" key={label}>
              <dt>{t(label)}</dt>
              <dd><ArrivalCount value={count} index={index} /></dd>
            </div>
          ))}
        </ChartArrival>
      )}
      {card}
    </>
  );
}

// The screen at the door: the event's name, when, and its check-in code in
// large type, with nothing about any member (finding 40). One control, so
// focus stays on it; Escape closes it like the button.
function DoorDisplay({ event, opener, onClose, t }) {
  const displayRef = useRef(null);
  const closeRef = useRef(null);
  useModalIsolation(displayRef);

  useLayoutEffect(() => {
    closeRef.current?.focus();
    const onKey = (keyEvent) => {
      if (keyEvent.defaultPrevented || displayRef.current?.closest("[inert]")) return;
      if (keyEvent.key === "Escape") {
        keyEvent.preventDefault();
        onClose();
      }
      if (keyEvent.key === "Tab") { keyEvent.preventDefault(); closeRef.current?.focus(); }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      // Restore only after the commit releases the opener from isolation.
      queueMicrotask(() => { returnFocusAfterModal(opener, { preventScroll: true }); });
    };
  }, [onClose, opener]);
  return (
    <div ref={displayRef} className="xus-door-display" role="dialog" aria-modal="true" aria-label={t("admin.doorDisplayLabel", { title: event.title })}>
      <p className="xus-door-display__title">{event.title}</p>
      {event.startsLabel && <p className="xus-door-display__when">{event.startsLabel}</p>}
      <p className="xus-door-display__code">{event.checkInCode}</p>
      <p className="xus-door-display__help">{t("admin.doorDisplayHelp")}</p>
      <button ref={closeRef} type="button" className="xus-btn" onClick={onClose}>{t("admin.doorDisplayClose")}</button>
    </div>
  );
}
