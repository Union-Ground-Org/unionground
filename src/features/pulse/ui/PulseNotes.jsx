import { useId, useState } from "react";
import { useKeptDraft } from "../../../lib/keptDrafts.jsx";
import { useLang } from "../../../lib/LanguageContext.jsx";
import { pulseRowLabel } from "../pulseCharts.js";
import { NOTE_LIMIT, NOTE_MONTHS, noteTextAllowed } from "../pulseTimeline.js";
import SpokenMessage from "../../../components/SpokenMessage.jsx";

// Dated notes. In the fictional preview they live in
// memory; on live charts the server keeps them (save_pulse_chart_note). A
// review is for one saved revision, month and audience, never for a textarea
// that someone can continue to edit underneath the confirmation. Someone who
// does not own the chart only reads the notes its owner published.
const PREVIEW = Object.freeze({ about: "pulse.previewNote", saved: "pulse.noteSaved", published: "pulse.notePublished",
  review: "pulse.reviewNote", publish: "pulse.publishNote" });
const LIVE = Object.freeze({ about: "pulse.liveNote", saved: "pulse.noteSavedLive", published: "pulse.notePublishedLive",
  review: "pulse.reviewNoteLive", publish: "pulse.publishNoteLive" });

export function PulseNotes({ timeline, month }) {
  const { notes, chart, hat, copy } = timeline;
  const { t, lang } = useLang();
  const id = useId();
  // A note being written stays with its chart and month (keptDrafts.jsx).
  const [draft, setDraft, noteSaved, kept] = useKeptDraft(`pulse-note:${hat}:${chart.id}:${month}`, null, {
    label: () => t("leave.pulseNote", { date: pulseRowLabel(month, lang) }), isEmpty: (value) => value === null,
  });
  const [step, setStep] = useState(null);
  const [notice, setNotice] = useState(null);
  const [running, setPending] = useState(false);
  const pending = running || kept.saving;
  const date = pulseRowLabel(month, lang);
  const shareable = chart.owned && chart.scope !== "personal" && !chart.figures.person;
  const keys = notes.live === true ? LIVE : PREVIEW;
  let note;
  try {
    note = notes.read(hat, chart, month);
  } catch {
    return <SpokenMessage className="pulse-note">{t("pulse.noteUnavailable")}</SpokenMessage>;
  }
  if (!chart.owned) {
    return note?.text ? <div className="pulse-timeline">
      <p className="pulse-note"><strong>{t("pulse.sharedNote", { audience: copy.scopes[chart.scope], date })}</strong><br />{note.text}</p>
    </div> : null;
  }
  const text = draft?.text ?? note.text;
  const currentStep = step?.month === month && step.revision === note.revision ? step.action : null;
  const reviewing = currentStep === "publish" || currentStep === "remove";
  const editing = currentStep === "edit" || Boolean(draft);
  const audience = copy.scopes[chart.scope];

  function prepare(action) {
    setStep({ action, month, revision: note.revision });
    setNotice(null);
  }
  function close() {
    noteSaved(draft, null);
    setStep(null);
  }
  function settled(action, stored) {
    close();
    // More was typed while it was saved: the next save goes over this one.
    if (action === "save" && Number.isInteger(stored?.revision)) setDraft((now) => (now ? { ...now, revision: stored.revision } : now));
    setNotice({ month, key: action === "remove" ? "pulse.noteRemoved" : action === "publish" ? keys.published
      : action === "withdraw" ? "pulse.noteWithdrawn" : keys.saved });
  }
  // The preview answers at once; a live write waits for the server, keeps the
  // draft on a refusal and takes no second press while it is under way.
  function change(action) {
    if (pending) return;
    if (action === "save" && !text.trim()) {
      setNotice({ month, key: "pulse.noteRequired" });
      return;
    }
    if (action === "save" && !noteTextAllowed(text)) {
      setNotice({ month, key: "pulse.noteInvalid" });
      return;
    }
    let result;
    try {
      result = kept.save(() => notes.change(hat, chart, month, draft?.revision ?? note.revision, action, text));
    } catch {
      setNotice({ month, key: "pulse.noteUnavailable" });
      return;
    }
    if (typeof result?.then !== "function") {
      settled(action, result);
      return;
    }
    setPending(true);
    setNotice({ month, key: "pulse.noteSaving" });
    result.then((stored) => settled(action, stored), (error) => setNotice({ month,
      key: error?.cause?.code === "22023" && error.cause.message === "note limit reached" ? "pulse.noteLimit"
        : error?.cause?.code === "22023" && error.cause.message === "invalid note" ? "pulse.noteInvalid" : "pulse.noteUnavailable" }))
      .finally(() => setPending(false));
  }

  return <div className="pulse-timeline">
    {note.text && !editing && <p className="pulse-note">
      <strong>{note.shared ? t("pulse.sharedNote", { audience, date }) : t("pulse.privateNote", { date })}</strong>
      <br />{note.text}
    </p>}
    {editing ? <>
      <label htmlFor={id}>{t("pulse.notePrompt", { date, limit: NOTE_LIMIT })}</label>
      {notes.live && <p className="pulse-note">{t("pulse.noteCapacity", { count: NOTE_MONTHS })}</p>}
      <textarea id={id} rows={2} value={text} onChange={(event) => {
        // A note is one line: a typed or pasted line break becomes a space.
        const value = event.target.value.replace(/[\r\n\t]+/g, " ");
        setDraft({ text: value, revision: draft?.revision ?? note.revision });
        setNotice(null);
      }} />
      <p className="pulse-note">{t(note.shared ? "pulse.editSharedNote" : keys.about)}</p>
      <div className="pulse-actions">
        <button type="button" className="pulse-button" aria-disabled={pending || undefined} onClick={() => change("save")}>{t("pulse.savePrivate")}</button>
        <button type="button" className="pulse-button" onClick={() => kept.leave(close)}>{copy.cancel}</button>
      </div>
    </> : reviewing ? <>
      <p className="pulse-note">{t(currentStep === "publish" ? keys.review : "pulse.confirmRemoveNote", { audience, date })}</p>
      <div className="pulse-actions">
        <button type="button" className={currentStep === "remove" ? "pulse-button pulse-button--destructive" : "pulse-button"}
          aria-disabled={pending || undefined} onClick={() => change(currentStep)}>{t(currentStep === "publish" ? keys.publish : "pulse.removeNote")}</button>
        <button type="button" className="pulse-button" onClick={close}>{copy.cancel}</button>
      </div>
    </> : <div className="pulse-actions">
      <button type="button" className="pulse-link" onClick={() => prepare("edit")}>
        {note.text ? t("pulse.editNote") : t("pulse.addNote", { date })}
      </button>
      {note.text && shareable && (note.shared
        ? <button type="button" className="pulse-link" aria-disabled={pending || undefined} onClick={() => change("withdraw")}>{t("pulse.withdrawNote")}</button>
        : <button type="button" className="pulse-link" onClick={() => prepare("publish")}>{t("pulse.shareNote")}</button>)}
      {note.text && <button type="button" className="pulse-link" onClick={() => prepare("remove")}>{t("pulse.removeNote")}</button>}
    </div>}
    {notice?.month === month && <SpokenMessage className="pulse-note">{t(notice.key, { count: NOTE_MONTHS })}</SpokenMessage>}
  </div>;
}
