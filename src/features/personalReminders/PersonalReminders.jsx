// REQ-UG-CALENDAR-REMINDERS-APPOINTMENTS-WORKLOAD-20261030: the
// member's own reminders and private dates, shown where members looked for
// them (Messages > Reminders, Settings > Calendar, Workload > Reminders).
// Only the member sees them; the server delivers each one in the app at its
// time, and a repeating one comes back on its schedule.
import { useCallback, useEffect, useRef, useState } from "react";
import { useKeptAgain, useKeptForm } from "../../lib/keptDrafts.jsx";
import { useLang } from "../../lib/LanguageContext.jsx";
import { formatGroupMoment } from "../../lib/i18n/zonedDates.js";
import { useGroupTimeZones, personZoneFromGroups, readGroupTimeZones, zonePlaceLabel } from "../../lib/groupTimeZones.js";
import { UNSET_GROUP_TIME_ZONE, isTimeZone } from "../../lib/zoneTime.js";
import { zonedDateTimeInputToIso, zonedDateTimeInputValue } from "../../lib/localDateTime.js";
import { personalReminderSaveText } from "../../lib/i18n/personalReminderSave.js";
import { personalReminderCancelText } from "../../lib/i18n/personalReminderCancel.js";
import { isOfflineError } from "../../lib/outbox.js";
import { WriterSessionChanged } from "../../lib/sessionBoundWriter.js";
import { PERSONAL_REPEATS, cancelPersonalReminder, listPersonalReminders, savePersonalReminder } from "./api.js";
import "./personalReminders.css";
import { sharedDemoPracticeRefusalKey } from "../../lib/rpcErrorText.js";
import { BusyButton } from "../../components/BusyControls.jsx";
import { prepareBusyWrite, runBusyWrite, useBusyScope } from "../../lib/busyWrite.js";

function saveFailureText(failure, t, lang) {
  if (failure instanceof WriterSessionChanged) return personalReminderSaveText(lang, "verify");
  const { status, code, message } = failure ?? {};
  const practice = sharedDemoPracticeRefusalKey(failure);
  if (practice) return t(practice);
  if (status === 429) return personalReminderSaveText(lang, "limited");
  // PostgREST reports SQLSTATE 54000 as HTTP 500. Only this exact RPC
  // refusal proves the reminder cap was hit instead of a server fault.
  if (status === 500 && code === "54000" && message === "Save reminder: personal reminder limit reached") return t("personalReminders.limit");
  if (status === 403 && code === "42501" && message === "Save reminder: authentication required") return personalReminderSaveText(lang, "verify");
  if (status === 400 && code === "22023") return t("personalReminders.saveFailed");
  return personalReminderSaveText(lang, "unconfirmed");
}

function reminderZone(zones) {
  if (zones?.released === false) return personZoneFromGroups(zones);
  // The server repeats a reminder on the clock of the chapter open there, which
  // another tab may have changed.
  const name = zones?.homeTimeZone ?? zones?.personTimeZone;
  if (!zones?.released || !isTimeZone(name) || !name.includes("/") || /^(Etc|SystemV)\//u.test(name)) return null;
  return name;
}

export function PersonalReminders({ client, heading = true, clockActive, placed = true }) {
  const { t, lang } = useLang();
  const [items, setItems] = useState(null);
  const [cursor, setCursor] = useState(null);
  const [title, setTitle] = useState("");
  const clock = useGroupTimeZones();
  // An inactive shell also returns ready with the held display fallback, which
  // is nobody's clock. A person in no organization has no group clock to read:
  // theirs is the value every group starts on, as the server answers for them.
  const groupZone = placed && clock?.ready && clock.clockActive !== false && !clock.readFailed ? reminderZone(clock.zones) : null;
  const zone = clockActive ? (placed ? groupZone : UNSET_GROUP_TIME_ZONE) : null;
  const account = useBusyScope(client);
  const clockScope = useBusyScope(zone);
  const edits = useRef(0);
  const [suggested] = useState(() => Date.now() + 3600000);
  const [entered, setWhen] = useState(null);
  const when = entered?.value ?? zonedDateTimeInputValue(suggested, zone);
  const [repeat, setRepeat] = useState("none");
  const [note, setNote] = useState("");
  const fields = [title, note, repeat, entered?.value ?? null];
  // A menu press keeps the reminder being written (src/lib/keptDrafts.jsx);
  // its three places share it. The question never shows the private title.
  const { forget, save: saveText, saving } = useKeptForm("reminder.new", {
    read: () => (title.trim() || note.trim() ? { title, note, repeat, entered, fields } : null),
    restore: (kept) => { setTitle(kept.title); setNote(kept.note); setRepeat(kept.repeat); setWhen(kept.entered); },
    label: () => t("leave.reminder"),
    reset: () => { setTitle(""); setNote(""); setRepeat("none"); setWhen(null); },
  });
  const [running, setBusy] = useState(false);
  const busy = running || saving;
  // Record 8435: a synchronous write lock, refused before React commits busy.
  const busyWriteRef = useRef(new Set());
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  // #9465: a failed read is not "No reminders yet"; it says so, with Try again.
  const [loadFailed, setLoadFailed] = useState(false);
  // Only the newest read paints, so a late failure cannot bring the notice
  // back after a later read worked; Try again stays pending while its read runs.
  const loadRun = useRef(0);
  const retryingRef = useRef(false);
  const [retrying, setRetrying] = useState(false);

  const load = useCallback(async () => {
    if (!client) return false;
    const run = ++loadRun.current;
    try {
      const page = await listPersonalReminders(client);
      if (run !== loadRun.current) return false;
      setItems(page.items);
      setCursor(page.nextCursor);
      setLoadFailed(false);
      return true;
    } catch {
      if (run === loadRun.current) setLoadFailed(true);
      return false;
    }
  }, [client]);
  async function retry() {
    if (retryingRef.current) return;
    retryingRef.current = true; setRetrying(true);
    try { await load(); } finally { retryingRef.current = false; setRetrying(false); }
  }
  useEffect(() => { load(); }, [load]);
  useKeptAgain("reminder.new", () => load());
  // When the soonest reminder comes due the server delivers it and, for a
  // repeat, schedules the next one under a new id, so the list reloads a
  // minute after that time instead of keeping a Cancel for a row that fired.
  const soonest = (items || []).reduce((min, item) => {
    const at = Date.parse(item.remindAt);
    return Number.isFinite(at) && (min === null || at < min) ? at : min;
  }, null);
  useEffect(() => {
    if (soonest === null) return undefined;
    const delay = Math.min(Math.max(soonest - Date.now(), 0) + 60000, 2147483647);
    const timer = setTimeout(load, delay);
    return () => clearTimeout(timer);
  }, [soonest, load]);

  async function more() {
    setBusy(true);
    try {
      const page = await listPersonalReminders(client, cursor);
      setItems((current) => [...(current || []), ...page.items]);
      setCursor(page.nextCursor);
    } catch { setError(t("personalReminders.loadFailed")); }
    finally { setBusy(false); }
  }

  function save(event) {
    event.preventDefault();
    return prepareBusyWrite(busyWriteRef, "reminders", prepareSave, event);
  }

  function prepareSave() {
    if (busy) return;
    if (!title.trim()) return;
    if (!zone) return;
    setError(""); setNotice("");
    if (entered && entered.zone !== zone) {
      setWhen({ value: when, zone });
      setError(personalReminderSaveText(lang, "changedZone"));
      return;
    }
    const at = zonedDateTimeInputToIso(when, zone);
    if (!at) { setError(t("inbox.scheduleTimeInvalid")); return; }
    if (Date.parse(at) <= Date.now()) { setError(t("personalReminders.past")); return; }
    return () => saveNow(at);
  }

  async function saveNow(at) {
    setBusy(true);
    try {
      // During a setup refresh the shell can still show the last good answer.
      // Check the displayed clock with the composing account before dispatch.
      const revision = edits.current;
      const latest = placed ? await readGroupTimeZones(client) : null;
      if (!account.isCurrent(account.generation)) return;
      if (!clockScope.isCurrent(clockScope.generation) || (latest && (latest.readFailed || reminderZone(latest.zones) !== zone))) {
        setError(personalReminderSaveText(lang, "checkZone"));
        return;
      }
      if (revision !== edits.current) {
        setError(personalReminderSaveText(lang, "draftChanged"));
        return;
      }
      await saveText(() => savePersonalReminder(client, { title, note, remindAt: at, repeat, timeZone: zone }));
      // Saved after the person left for another page: nothing to bring back.
      forget((kept) => JSON.stringify(kept.fields) === JSON.stringify(fields));
      if (!account.isCurrent(account.generation)) return;
      if (revision === edits.current) {
        setTitle(""); setNote(""); setRepeat("none");
      }
      setNotice(t("personalReminders.saved"));
      await load();
    } catch (failure) {
      if (account.isCurrent(account.generation)) setError(saveFailureText(failure, t, lang));
    } finally {
      if (account.isCurrent(account.generation)) setBusy(false);
    }
  }

  function cancel(item) {
    return runBusyWrite(busyWriteRef, "reminders", () => cancelNow(item));
  }

  async function cancelNow(item) {
    setBusy(true); setError(""); setNotice("");
    try {
      await cancelPersonalReminder(client, item.id);
      setNotice(t("personalReminders.cancelled"));
      await load();
    } catch (failure) {
      if (failure instanceof WriterSessionChanged) {
        setError(personalReminderCancelText(lang, "verifySignIn"));
        return;
      }
      const { code, message, status } = failure ?? {};
      if (code === "P0002") {
        // The refusal confirms the row is no longer scheduled. Only say the
        // list was refreshed once the follow-up read has applied.
        const refreshed = await load();
        setError(refreshed ? t("personalReminders.cancelGone") : personalReminderCancelText(lang, "gone"));
        return;
      }
      const needsSignIn = status === 401
        || (status === 403 && code === "42501" && message === "Cancel reminder: authentication required");
      const practice = sharedDemoPracticeRefusalKey(failure);
      let feedback = t(practice ?? "personalReminders.cancelFailed");
      if (needsSignIn) feedback = personalReminderCancelText(lang, "verifySignIn");
      else if (status === 0 || isOfflineError(failure, null)) feedback = personalReminderCancelText(lang, "unconfirmed");
      setError(feedback);
      await load();
    } finally { setBusy(false); }
  }

  if (!client) return null;
  return <section className="prm" aria-label={t("personalReminders.title")}>
    {heading && <h3 className="prm__title">{t("personalReminders.title")}</h3>}
    <p className="prm__help">{t("personalReminders.help")}</p>
    <form className="prm__form" onSubmit={save} onChange={() => { edits.current += 1; }}>
      <label className="prm__field"><span>{t("personalReminders.what")}</span><input value={title} maxLength="160" required onChange={(event) => setTitle(event.target.value)} /></label>
      <label className="prm__field"><span>{t("personalReminders.when")}</span>
        <input type="datetime-local" disabled={!zone} value={when} required onChange={(event) => setWhen({ value: event.target.value, zone })} />
        <small aria-live="polite">{zone && zonePlaceLabel(zone, lang)}</small>
      </label>
      <label className="prm__field"><span>{t("personalReminders.repeat")}</span><select value={repeat} onChange={(event) => setRepeat(event.target.value)}>{PERSONAL_REPEATS.map((rule) => <option key={rule} value={rule}>{t(`personalReminders.repeat.${rule}`)}</option>)}</select></label>
      <label className="prm__field prm__field--wide"><span>{t("personalReminders.note")}</span><textarea value={note} maxLength="500" rows="2" onChange={(event) => setNote(event.target.value)} /></label>
      <div>
        <BusyButton type="submit" className="dialog-primary" pending={busy} disabled={!zone || !title.trim()} disabledReason={!zone ? t("workload.clockUnavailable") : personalReminderSaveText(lang, "titleMissing")}>{t("personalReminders.add")}</BusyButton>
      </div>
    </form>
    {error && <p className="prm__error" role="alert">{error}</p>}
    {loadFailed && <>
      <p className="prm__error" role="alert">{t("personalReminders.loadFailed")}</p>
      <BusyButton type="button" className="dialog-secondary" pending={busy || retrying} onClick={() => { void retry(); }}>{t("personalReminders.retry")}</BusyButton>
    </>}
    <p className="prm__status" aria-live="polite">{notice}</p>
    {items !== null && !(loadFailed && items.length === 0) && (items.length === 0
      ? <p className="prm__empty">{t("personalReminders.empty")}</p>
      : <ul className="prm__list">{items.map((item) => <li key={item.id} className="prm__item">
        <div><strong>{item.title}</strong><span className="prm__when">{formatGroupMoment(item.remindAt, lang, zone)}{item.repeat && item.repeat !== "none" ? ` · ${t(`personalReminders.repeat.${item.repeat}`)}` : ""}</span>{item.note && <span className="prm__note">{item.note}</span>}</div>
        <BusyButton type="button" className="dialog-secondary" pending={busy} aria-label={t("personalReminders.cancelNamed", { title: item.title })} onClick={() => cancel(item)}>{t("personalReminders.cancel")}</BusyButton>
      </li>)}</ul>)}
    {cursor && <BusyButton type="button" className="dialog-secondary" pending={busy} onClick={more}>{t("personalReminders.more")}</BusyButton>}
  </section>;
}
