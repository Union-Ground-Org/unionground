import { useId, useRef, useState } from "react";
import { BusyButton, BusyInput, BusySelect, BusyTextarea } from "../../components/BusyControls.jsx";
import { useLang } from "../../lib/LanguageContext.jsx";
import { caseHandoffWords, fillHandoffWords as fill, handoffProblem } from "../../lib/caseHandoffWords.js";
import { useGroupTimeZones, zoneForGroup } from "../../lib/groupTimeZones.js";
import { formatGroupMoment } from "../../lib/i18n/zonedDates.js";
import { useAccessEnd } from "../../lib/accessEnd.js";
import { useKeptAgain, useKeptDraft } from "../../lib/keptDrafts.jsx";
import { groupTimeZone } from "../../lib/zoneTime.js";
import { useCaseHandoff } from "./useCaseHandoff.js";
import "./caseHandoff.css";

const NOTE_LIMIT = 2000;
const EMPTY = { to: "", note: "", reminders: false };

// Inside the case window, the Steward who holds the case offers it
// to another Steward. Nothing moves until that Steward accepts. A Grievance
// coordinator reads the open offer and the notes here, and moves the case with
// Case assignment. Where the server has nothing for the reader, nothing shows.
export function CaseHandoff({ client, caseId, refreshKey = null }) {
  const { lang, t } = useLang();
  // The reader's own group clock, as the desk's other moments.
  const zones = useGroupTimeZones()?.zones;
  const zone = zones?.memberClock ? groupTimeZone(zones.memberClock.timeZone) : zoneForGroup(zones, { chapterId: null });
  const words = caseHandoffWords(lang);
  const id = useId();
  const opener = useRef(null);
  const status = useRef(null);
  // A menu press keeps the offer being written and opens it again (keptDrafts.jsx).
  const name = `case:${caseId}:handoff`;
  const [draft, setDraft, offered, kept] = useKeptDraft(name, EMPTY, { label: () => t("steward.leave.handoff") });
  const [open, setOpen] = useState(() => draft !== EMPTY);
  const [said, setSaid] = useState("");
  const hideRef = useRef(() => {});
  const access = useAccessEnd(`handoff:${caseId}`, [name], () => { hideRef.current(); setDraft(EMPTY); setOpen(false); setSaid(""); }, () => load());
  const { state, desk, busy: writing, error, setError, load, offer, takeBack, hide } = useCaseHandoff(() => client, caseId, refreshKey, access);
  hideRef.current = hide;
  const busy = writing || kept.saving;
  useKeptAgain(name, ({ done }) => { if (done) setOpen(false); return load(); });
  if (state === "loading" || state === "hidden") return null;
  if (!desk) return <section className="detail-record" aria-labelledby={`${id}-title`}>
    <h3 id={`${id}-title`}>{words.title}</h3>
    <p role="alert">{words.errors.load}</p>
    <div className="detail-record__actions"><button type="button" className="cwk-btn cwk-btn--ghost" onClick={() => void load()}>{words.retry}</button></div>
  </section>;
  const { mine, blocked, pending, notes, candidates, reminders } = desk;
  const moment = (value) => formatGroupMoment(value, lang, zone);
  const offerable = mine && !blocked && !pending;
  // Somebody who can no longer take the case is no choice any more.
  const chosen = candidates.find((person) => person.id === draft.to) ?? null;
  if (!pending && !notes.length && (!mine || blocked === "closed")) return null;

  const edit = (change) => { setDraft((current) => ({ ...current, ...change })); setError(""); setSaid(""); };
  // After a write the card says what happened and keeps focus on that line.
  const settle = async (message) => {
    setSaid(message);
    setOpen(false);
    await load();
    status.current?.focus();
  };
  const submit = async (event) => {
    event.preventDefault();
    if (!chosen) return;
    const sent = draft;
    if (!await kept.save(() => offer(sent.to, sent.note, sent.reminders))) return;
    offered(sent);
    await settle(fill(words.offered, { name: chosen.name }));
  };

  return <section className="detail-record" aria-labelledby={`${id}-title`}>
    <h3 id={`${id}-title`}>{mine ? words.title : words.notes}</h3>
    {notes.length > 0 && <>
      {mine && <h4 className="case-handoff__heading">{words.notes}</h4>}
      <ul className="detail-record__list">{notes.map((row) => <li key={row.id}>
        <small>{fill(row.from ? words.noteFrom : words.noteFromGone, { from: row.from, to: row.to ?? words.formerSteward, date: moment(row.at) })}</small>
        <p className="case-handoff__note">{row.note}</p>
      </li>)}</ul>
    </>}
    {pending && <p>{fill(mine ? words.pending : words.pendingStaff, { name: pending.to ?? words.someone, date: moment(pending.sentAt) })}</p>}
    {pending && mine && <div className="detail-record__actions">
      <BusyButton type="button" className="cwk-btn cwk-btn--ghost" pending={busy} onClick={async () => {
        setSaid("");
        if (await takeBack(pending.id)) await settle(words.takenBack);
      }}>{busy ? words.working : words.takeBack}</BusyButton>
    </div>}
    {mine && blocked === "restricted" && <p>{words.restricted}</p>}
    {offerable && candidates.length === 0 && <p>{words.nobody}</p>}
    {offerable && candidates.length > 0 && <>
      <p>{words.stays}</p>
      <div className="detail-record__actions">
        <button ref={opener} type="button" className="cwk-btn cwk-btn--soft" aria-expanded={open} aria-controls={`${id}-form`} onClick={() => { setOpen((value) => !value); setSaid(""); }}>{open ? words.close : words.open}</button>
      </div>
      <form id={`${id}-form`} hidden={!open} className="stack-form case-handoff__form" onSubmit={submit} data-kept={name}>
        <label>{words.to}<BusySelect name="handoff-to" value={chosen ? draft.to : ""} pending={busy} data-unsaved={draft.to !== ""} onChange={(event) => edit({ to: event.target.value })}>
          <option value="">{words.choose}</option>
          {candidates.map((person) => <option key={person.id} value={person.id}>{fill(person.open === 1 ? words.loadOne : words.load, { name: person.name, count: person.open })}</option>)}
        </BusySelect></label>
        <label>{words.note}<BusyTextarea name="handoff-note" value={draft.note} pending={busy} maxLength={NOTE_LIMIT} data-unsaved={draft.note !== ""}
          aria-describedby={`${id}-note`} onChange={(event) => edit({ note: event.target.value })} /></label>
        <p id={`${id}-note`} className="case-handoff__help">{words.noteHelp} {fill(words.noteLeft, { count: NOTE_LIMIT - draft.note.length })}</p>
        {reminders > 0 && <>
          <label className="case-handoff__check"><BusyInput type="checkbox" className="sg-check" checked={draft.reminders} pending={busy} data-unsaved={draft.reminders} aria-describedby={`${id}-reminders`}
            onChange={(event) => edit({ reminders: event.target.checked })} /><span>{fill(words.reminders, { count: reminders })}</span></label>
          <p id={`${id}-reminders`} className="case-handoff__help">{words.remindersHelp}</p>
        </>}
        <BusyButton type="submit" className="cwk-btn cwk-btn--green" pending={busy} disabled={!chosen} disabledReason={words.pickFirst}>{busy ? words.working : words.offer}</BusyButton>
      </form>
    </>}
    {error && <p role="alert">{handoffProblem(words, error)}</p>}
    {(error || state === "error") && <div className="detail-record__actions"><button type="button" className="cwk-btn cwk-btn--ghost" onClick={() => { setError(""); void load(); }}>{words.refresh}</button></div>}
    {state === "error" && !error && <p role="alert">{words.errors.load}</p>}
    <p ref={status} role="status" tabIndex={-1} className="case-handoff__said">{said}</p>
  </section>;
}
