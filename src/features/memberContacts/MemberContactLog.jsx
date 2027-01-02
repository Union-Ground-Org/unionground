import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { BusyButton, BusyInput, BusySelect, BusyTextarea } from "../../components/BusyControls.jsx";
import { runBusyWrite } from "../../lib/busyWrite.js";
import { useAccessEnd } from "../../lib/accessEnd.js";
import { reloadAccessEnded } from "../../lib/reloadAccess.js";
import { useKeptAgain, useKeptForm } from "../../lib/keptDrafts.jsx";
import { useLang } from "../../lib/LanguageContext.jsx";
import { sharedDemoPracticeRefusalKey } from "../../lib/rpcErrorText.js";
import { zonedDateTimeInputToIso, zonedDateTimeInputValue } from "../../lib/localDateTime.js";
import { UNSET_GROUP_TIME_ZONE, formatZoneInstant, isTimeZone } from "../../lib/zoneTime.js";
import { timeZoneChoices, usePersonTimeZone, zoneChoicesKeeping, zonePlaceLabel } from "../../lib/groupTimeZones.js";
import { CONTACT_CHANNELS, CONTACT_NOTE_MAX, CONTACT_PURPOSE_MAX } from "./api.js";
import "../../lib/i18n/features/memberContactsStrings.js";
import SpokenMessage from "../../components/SpokenMessage.jsx";

// One member's entries in the chapter Contact Log, on the steward's screens:
// who logged it, when, how, what about, the note and a linked case. New
// entries are dated on the reader's group clock (Eastern Time until a group's
// own zone arrives) unless the steward picks another zone, and are shown on it. The server decides who may read and log
// (staff who cover the member; never the member). A failed save keeps what was
// typed beside Try again; a refused one says why. A failed save whose
// confirming read also fails offers Check again, never Try again, since the
// contact may have been logged.

const FUTURE_SLACK_MS = 5 * 60_000;

// The civil time of an instant on a zone's clock, as a datetime-local value
// ("2026-12-19T09:30"), and back: the shared zone helpers, minutes only.
export function zoneLocalInput(at, zone) {
  return zonedDateTimeInputValue(at, zone);
}
export function zoneInputInstant(value, zone) {
  const iso = zonedDateTimeInputToIso(value, zone);
  return iso ? new Date(iso) : null;
}

// The server's refusals of save_chapter_contact_log, in the steward's words.
const REFUSALS = new Map([
  ["contact subject is outside this chapter", "memberContacts.refusedChapter"],
  ["case is outside this chapter", "memberContacts.refusedCase"],
  ["contact access required", "memberContacts.refusedScope"],
  ["staff role required", "memberContacts.refusedScope"],
  ["invalid contact log", "memberContacts.refusedFields"],
  // An issue that is not this member's or that the caller may not read.
  ["workplace issue is outside this contact", "memberContacts.refusedIssue"],
]);

export function contactRefusalKey(error) {
  const practice = sharedDemoPracticeRefusalKey(error);
  if (practice) return practice;
  const message = String(error?.message ?? "").replace(/^[^:]+: /u, "");
  if (REFUSALS.has(message)) return REFUSALS.get(message);
  if (error?.code === "42501") return "memberContacts.refusedScope";
  if (error?.code === "22023" || error?.code === "23514") return "memberContacts.refusedFields";
  return null;
}

export function MemberContactLog({ api, memberId, caseId = null, caseReference = "", now = () => new Date() }) {
  const { t, lang } = useLang();
  // The reader's group clock, which is Eastern Time until a group's own zone
  // is delivered (docs/contracts/time-zones-per-group.md).
  const personZone = usePersonTimeZone();
  const startZone = isTimeZone(personZone) ? personZone : UNSET_GROUP_TIME_ZONE;
  const [state, setState] = useState({ status: "loading", contacts: [], canLog: false });
  const [zone, setZone] = useState(startZone);
  const [when, setWhen] = useState(() => zoneLocalInput(now(), startZone));
  const [channel, setChannel] = useState("phone");
  const [purpose, setPurpose] = useState("");
  const [note, setNote] = useState("");
  const [linkCase, setLinkCase] = useState(Boolean(caseId));
  // The member's open workplace issues the steward may link to.
  const [issues, setIssues] = useState({ status: "idle", rows: [] });
  const [issueId, setIssueId] = useState("");
  const [writing, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [outcome, setOutcome] = useState(null);
  // The date and zone follow the group clock until the steward edits either:
  // the group's own zone can arrive after the form first draws. A zone the
  // steward picked stays picked after a save; a typed time is reset by one. The reset after a save reads the zone shown then, which a group
  // zone can change while the save is in flight.
  const timeEdited = useRef(false);
  const zonePicked = useRef(false);
  const zoneNow = useRef(zone);
  zoneNow.current = zone;
  // A save whose answer was lost and whose list could not be read: it may
  // have been logged, so Save is held, even after an edit, until Check again
  // finds the entry or finds it absent.
  const [uncertain, setUncertain] = useState(null);
  // The contact on its way: a form that comes back before its answer is known
  // holds Save the same way.
  const sending = useRef(null);
  // The contact whose answer was lost and that was not in the list yet: it can
  // still arrive, so the same one is looked for before it is sent again.
  const missing = useRef(null);
  const keptName = memberId ? (caseId ? `case:${caseId}:contact` : `contact:${memberId}`) : null;
  const clear = () => { missing.current = null; setPurpose(""); setNote(""); setIssueId(""); setUncertain(null); setOutcome(null); };
  const kept = useKeptForm(keptName, {
    read: () => (purpose || note || uncertain
      ? { purpose, note, when, zone, channel, linkCase, issueId, uncertain: uncertain ?? sending.current, missing: missing.current } : null),
    restore: (value) => {
      setPurpose(value.purpose); setNote(value.note); setWhen(value.when); setZone(value.zone);
      setChannel(value.channel); setLinkCase(value.linkCase); setIssueId(value.issueId); setUncertain(value.uncertain);
      missing.current = value.missing;
      // The time beside the words is the time they were written for.
      timeEdited.current = true;
    },
    label: () => t("steward.leave.contact"),
    reset: () => { clear(); timeEdited.current = false; zonePicked.current = false; setZone(startZone); setWhen(zoneLocalInput(now(), startZone)); },
  });
  const sentWords = (entry) => (value) => value.purpose.trim() === entry.purpose.trim() && value.note.trim() === entry.note.trim();
  const busyWriteRef = useRef(new Set());
  const live = useRef(true);
  const ids = { title: useId(), when: useId(), zone: useId(), channel: useId(), purpose: useId(), note: useId(), count: useId(), issue: useId() };
  const zones = useMemo(() => zoneChoicesKeeping(zone, timeZoneChoices()), [zone]);
  const readable = Boolean(api?.loadMemberContacts && memberId);

  // Counts the times a refusal took the log away: a save or a check that was on
  // its way then puts none of its words back.
  const closes = useRef(0);
  const access = useAccessEnd(`contacts:${memberId}:${caseId ?? ""}`, keptName ? [keptName] : [], () => {
    closes.current += 1;
    clear();
    timeEdited.current = false;
    setChecking(false);
    setState({ status: "failed", contacts: [], canLog: false });
  }, () => load());
  const read = useCallback(async () => {
    const turn = access.current.begin();
    try {
      const result = await api.loadMemberContacts(memberId);
      if (turn.allowed() && live.current) setState({ status: "ready", contacts: result.contacts, canLog: result.canLog });
      return result;
    } catch (error) {
      if (reloadAccessEnded(error)) turn.end();
      throw error;
    }
  }, [access, api, memberId]);

  const load = useCallback(async () => {
    if (!readable) return;
    setState((current) => ({ ...current, status: "loading" }));
    try { await read(); } catch { if (live.current) setState((current) => ({ ...current, status: "failed" })); }
  }, [read, readable]);

  useEffect(() => {
    live.current = true;
    void load();
    return () => { live.current = false; };
  }, [load]);

  // A save from an earlier visit still runs: Save waits for its answer.
  const busy = writing || kept.saving;
  useKeptAgain(keptName ?? "\n", load);
  const canLink = Boolean(state.canLog && api?.loadMemberWorkplaceIssues && memberId);
  useEffect(() => {
    if (!canLink) return undefined;
    let current = true;
    setIssues({ status: "loading", rows: [] });
    api.loadMemberWorkplaceIssues(memberId).then(
      (rows) => { if (current && live.current) setIssues({ status: "ready", rows }); },
      () => { if (current && live.current) setIssues({ status: "failed", rows: [] }); },
    );
    return () => { current = false; };
  }, [api, canLink, memberId]);

  // A reloaded list that no longer has the chosen issue drops
  // the choice, so the picker never shows or sends an issue it cannot list.
  useEffect(() => {
    if (issues.status === "ready" && issueId && !issues.rows.some((row) => row.id === issueId)) setIssueId("");
  }, [issues, issueId]);

  useEffect(() => {
    if (timeEdited.current || zonePicked.current) return;
    setZone(startZone);
    setWhen(zoneLocalInput(now(), startZone));
    // now is a clock, read when the zone arrives; it is not a dependency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startZone]);

  if (!readable) return null;

  // Only an issue the picker lists right now is sent. While the
  // list reloads or after it failed, the picker is hidden and the contact is
  // saved without an issue, instead of being refused for a choice the steward
  // can no longer see. A choice still listed after the reload is kept.
  const chosenIssueId = canLink && issues.status === "ready" && issues.rows.some((row) => row.id === issueId) ? issueId : "";
  // An issue the steward chose that the hidden picker cannot send
  // right now (the list is reloading or failed) is named before Save, and the
  // saved message says the contact went without it.
  const issueLeftOff = canLink && Boolean(issueId) && !chosenIssueId && issues.status !== "ready";

  const edit = (setter) => (event) => { setter(event.target.value); setOutcome(null); };
  const editWhen = (event) => { timeEdited.current = true; edit(setWhen)(event); };
  // A new zone keeps the moment already entered and shows it on that zone's clock.
  const changeZone = (event) => {
    const next = event.target.value;
    timeEdited.current = true;
    zonePicked.current = true;
    const at = zoneInputInstant(when, zone);
    setZone(next);
    if (at && isTimeZone(next)) setWhen(zoneLocalInput(at, next));
    setOutcome(null);
  };
  const save = (event) => {
    event?.preventDefault?.();
    return runBusyWrite(busyWriteRef, "contact", () => saveNow());
  };

  async function saveNow() {
    if (busy) return;
    if (uncertain) { setOutcome({ tone: "error", key: "memberContacts.uncheckable" }); return; }
    const at = zoneInputInstant(when, zone);
    if (!at) { setOutcome({ tone: "error", key: "memberContacts.whenRequired" }); return; }
    if (at.getTime() > now().getTime() + FUTURE_SLACK_MS) { setOutcome({ tone: "error", key: "memberContacts.whenFuture" }); return; }
    if (!purpose.trim()) { setOutcome({ tone: "error", key: "memberContacts.purposeRequired" }); return; }
    if (!note.trim()) { setOutcome({ tone: "error", key: "memberContacts.noteRequired" }); return; }
    const entry = { memberId, occurredAt: at.toISOString(), channel, purpose, note, caseId: linkCase ? caseId : null, workplaceIssueId: chosenIssueId || null };
    // The chosen issue the picker cannot send: named in the saved message and
    // cleared once the contact is found, on every path.
    const leftOff = issueLeftOff ? issueId : "";
    setBusy(true);
    setOutcome(null);
    const closed = closes.current;
    sending.current = { ...entry, leftOff };
    // The same contact also when one of the two tries went without the issue, because the
    // list did not name it just then or does not have it any more.
    const first = missing.current;
    const again = first && Object.keys(entry).every((key) => entry[key] === first[key]
      || (key === "workplaceIssueId" && (!entry[key] || (!first[key] && first.leftOff === entry[key]))));
    let found = false, sent = false;
    try {
      await kept.save(async () => {
        found = Boolean(again) && await inList(entry);
        if (found) return found;
        sent = true;
        return api.logMemberContact(entry);
      });
      const without = found ? first.leftOff : leftOff;
      kept.forget(sentWords(entry));
      missing.current = null;
      if (!live.current) return;
      setPurpose("");
      setNote("");
      setIssueId("");
      setWhen(zoneLocalInput(now(), zoneNow.current));
      timeEdited.current = false;
      setOutcome({ tone: "status", key: without ? "memberContacts.savedWithoutIssue" : "memberContacts.saved" });
      const stored = closes.current;
      await read().catch(() => { if (live.current) setState((current) => ({ ...current, status: "failed" })); });
      // Refused just after: the contact is stored all the same.
      if (live.current && stored !== closes.current) setOutcome({ tone: "status", key: without ? "memberContacts.savedWithoutIssue" : "memberContacts.saved" });
    } catch (error) {
      if (!live.current) return;
      const refused = contactRefusalKey(error);
      if (closed !== closes.current) { sayClosed(refused && !again); return; }
      if (refused) { setOutcome({ tone: "error", key: refused, doubt: Boolean(again) }); return; }
      // The write may have landed before its answer was lost: read again
      // before offering Try again, so a retry cannot log the contact twice.
      // Only the look failed: what may be there is the first try, as it went out.
      await (again && !sent ? confirm(first, first.leftOff) : confirm(entry, leftOff));
      if (closed !== closes.current) sayClosed(null);
    } finally {
      sending.current = null;
      if (live.current) setBusy(false);
    }
  }

  const inList = (entry) => read().then((result) => result.contacts.some((row) => row.byYou && row.channel === entry.channel
    && Date.parse(row.occurredAt) === Date.parse(entry.occurredAt) && row.purpose === entry.purpose.trim()
    && row.summary === entry.note.trim()));

  // A refused list took the page and the words away while a save was out. How it
  // ended is said all the same, without the line that the note is kept. A
  // refusal says nothing about an earlier try whose answer was lost.
  const sayClosed = (refused) => {
    if (live.current) setOutcome({ tone: "error", key: refused ? "toast.saveFailed" : "offline.unconfirmed" });
  };

  // Whether the entry is in the list: saved; not there: Try again; the list
  // could not be read: Check again, which reads it once more.
  // Nothing is sent meanwhile, so this read does not hold a case window.
  async function confirm(entry, leftOff = "") {
    setChecking(true);
    const closed = closes.current;
    const landed = await inList(entry).catch(() => null); // swallow-ok: said below, with Check again
    if (!live.current || closed !== closes.current) return;
    setChecking(false);
    if (landed !== null) missing.current = landed ? null : { ...entry, leftOff };
    if (landed === true) {
      kept.forget(sentWords(entry));
      setUncertain(null);
      setIssueId((current) => (current === (entry.workplaceIssueId ?? "") || current === leftOff ? "" : current));
      // Fields edited while Save was held hold a new contact: keep them.
      setPurpose((current) => (current.trim() === entry.purpose.trim() ? "" : current));
      setNote((current) => (current.trim() === entry.note.trim() ? "" : current));
      setWhen(zoneLocalInput(now(), zoneNow.current));
      timeEdited.current = false;
      setOutcome({ tone: "status", key: leftOff ? "memberContacts.savedWithoutIssue" : "memberContacts.saved" });
    } else if (landed === false) {
      setUncertain(null);
      setOutcome({ tone: "error", key: "memberContacts.unconfirmed", retry: true });
    } else {
      // Kept for Check again only; it is never sent.
      setUncertain({ ...entry, leftOff });
      setOutcome({ tone: "error", key: "memberContacts.uncheckable" });
    }
  }
  const checkAgain = (entry) => runBusyWrite(busyWriteRef, "contact", async () => {
    setBusy(true);
    const closed = closes.current;
    try {
      await confirm(entry, entry.leftOff);
      if (closed !== closes.current) sayClosed(null);
    } finally { if (live.current) setBusy(false); }
  });

  const author = (row) => (row.byYou ? t("memberContacts.byYou")
    : row.authorName ? t("memberContacts.byStaff", { name: row.authorName }) : t("memberContacts.byFormer"));
  const channelLabel = (value) => t(`memberContacts.method.${CONTACT_CHANNELS.includes(value) ? value : "other"}`);

  return (
    <section className="member-contact-log" aria-labelledby={ids.title}>
      <h3 id={ids.title}>{t("memberContacts.title")}</h3>
      <p className="cwk-note">{t("memberContacts.audience")}</p>
      {state.status === "loading" && state.contacts.length === 0 && <p role="status">{t("memberContacts.loading")}</p>}
      {state.status === "failed" && (
        <div>
          <p role="alert">{t("memberContacts.loadFailed")}</p>
          <button type="button" className="cwk-btn cwk-btn--ghost" onClick={() => void load()}>{t("memberContacts.retryLoad")}</button>
        </div>
      )}
      {outcome && !state.canLog && <SpokenMessage urgent={outcome.tone === "error"}>{t(outcome.key)}</SpokenMessage>}
      {outcome?.doubt && !state.canLog && <p role="alert">{t("offline.unconfirmed")}</p>}
      {state.status === "ready" && state.contacts.length === 0 && <p>{t("memberContacts.empty")}</p>}
      {state.contacts.length > 0 && (
        <ol className="member-contact-log__list">
          {state.contacts.map((row) => (
            <li key={row.id}>
              <p>
                <strong>{row.textWithheld === true ? t("memberContacts.withheldTitle") : row.purpose}</strong>{" · "}{channelLabel(row.channel)}
                {" · "}{formatZoneInstant(row.occurredAt, lang, startZone)}
                {" · "}{author(row)}
                {row.caseReference ? <>{" · "}{t("memberContacts.linkedCase", { reference: row.caseReference })}</> : null}
                {row.workplaceIssueTitle ? <>{" · "}{t("memberContacts.linkedIssue", { title: row.workplaceIssueTitle })}</> : null}
              </p>
              <p className="member-contact-log__note">{row.textWithheld === true ? t("memberContacts.withheld") : row.summary}</p>
            </li>
          ))}
        </ol>
      )}
      {state.status === "ready" && !state.canLog && api.logMemberContact && <p className="cwk-note">{t("memberContacts.cannotLog")}</p>}
      {state.canLog && api.logMemberContact && (
        // Every field here is controlled, so it names its own unsaved state for
        // the case window's question before closing: the zone and the
        // method are kept from one contact to the next and are no typed text.
        <form className="stack-form member-contact-log__form" onSubmit={save} noValidate data-kept={keptName} data-waits={checking}>
          <h4>{t("memberContacts.formTitle")}</h4>
          <label htmlFor={ids.when}>{t("memberContacts.when")}</label>
          <BusyInput id={ids.when} type="datetime-local" value={when} data-unsaved={timeEdited.current} onChange={editWhen} pending={busy} />
          <label htmlFor={ids.zone}>{t("memberContacts.zone")}</label>
          <BusySelect id={ids.zone} value={zone} data-unsaved={false} onChange={changeZone} pending={busy}>
            {(zones.length ? zones : [zone]).map((name) => <option key={name} value={name}>{zonePlaceLabel(name, lang) || name}</option>)}
          </BusySelect>
          <label htmlFor={ids.channel}>{t("memberContacts.method")}</label>
          <BusySelect id={ids.channel} value={channel} data-unsaved={false} onChange={edit(setChannel)} pending={busy}>
            {CONTACT_CHANNELS.map((name) => <option key={name} value={name}>{channelLabel(name)}</option>)}
          </BusySelect>
          <label htmlFor={ids.purpose}>{t("memberContacts.purpose")}</label>
          <BusyInput id={ids.purpose} value={purpose} data-unsaved={purpose !== ""} onChange={edit(setPurpose)} maxLength={CONTACT_PURPOSE_MAX} aria-describedby={`${ids.purpose}-limit`} pending={busy} />
          <p id={`${ids.purpose}-limit`} className="cwk-note">{t("memberContacts.purposeLimit", { max: CONTACT_PURPOSE_MAX })}</p>
          <label htmlFor={ids.note}>{t("memberContacts.note")}</label>
          <BusyTextarea id={ids.note} value={note} data-unsaved={note !== ""} onChange={edit(setNote)} maxLength={CONTACT_NOTE_MAX} rows={3} aria-describedby={ids.count} pending={busy} />
          <p id={ids.count} className="cwk-note">{t("memberContacts.noteLimit", { max: CONTACT_NOTE_MAX })} {t("memberContacts.noteCount", { count: note.length, max: CONTACT_NOTE_MAX })}</p>
          {caseId && (
            <label className="institutional-check">
              <input type="checkbox" checked={linkCase} disabled={busy} onChange={(event) => { setLinkCase(event.target.checked); setOutcome(null); }} />
              {t("memberContacts.linkCase", { reference: caseReference || "" })}
            </label>
          )}
          {canLink && issues.status === "ready" && issues.rows.length > 0 && (<>
            <label htmlFor={ids.issue}>{t("memberContacts.linkIssue")}</label>
            <BusySelect id={ids.issue} value={issueId} data-unsaved={issueId !== ""} onChange={edit(setIssueId)} pending={busy}>
              <option value="">{t("memberContacts.linkIssueNone")}</option>
              {issues.rows.map((row) => <option key={row.id} value={row.id}>{row.title}</option>)}
            </BusySelect>
          </>)}
          {canLink && issues.status === "failed" && <p className="cwk-note">{t("memberContacts.issuesUnavailable")}</p>}
          {issueLeftOff && <SpokenMessage className="cwk-note">{t(issues.status === "loading" ? "memberContacts.issueReloading" : "memberContacts.issueNotLinked")}</SpokenMessage>}
          <BusyButton type="submit" className="cwk-btn cwk-btn--soft" pending={busy}>{busy ? t("memberContacts.saving") : t("memberContacts.save")}</BusyButton>
          {(outcome || uncertain) && (
            <div>
              <SpokenMessage urgent={(outcome?.tone ?? "error") === "error"}>{t(outcome?.key ?? "memberContacts.uncheckable")}</SpokenMessage>
              {/* A refusal says nothing about an earlier try whose answer was lost. */}
              {outcome?.doubt && <p role="alert">{t("offline.unconfirmed")}</p>}
              {outcome?.retry && !uncertain && <button type="button" className="cwk-btn cwk-btn--ghost" onClick={() => void save()}>{t("memberContacts.retrySave")}</button>}
              {uncertain && <BusyButton type="button" className="cwk-btn cwk-btn--ghost" pending={busy} onClick={() => void checkAgain(uncertain)}>{t("memberContacts.checkAgain")}</BusyButton>}
            </div>
          )}
        </form>
      )}
    </section>
  );
}
