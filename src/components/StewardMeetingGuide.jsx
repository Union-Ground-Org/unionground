import { useEffect, useId, useState } from "react";
import { MemberShareSection, useMemberShareRecipient } from "../features/stewardMessages/StewardMemberShare.jsx";
import { deadlineDayText } from "../lib/caseNextDeadline.js";
import { caseMilestoneLabel, procedureStepLabel } from "../lib/caseStepName.js";
import { dateTimeFormat, t as translate } from "../lib/i18n.js";
import { useLang } from "../lib/LanguageContext.jsx";
import { latestAgreedNote, stewardMeetingGuide } from "../lib/stewardMeetingGuide.js";
import { isTimeZone, zoneDay } from "../lib/zoneTime.js";
import { RetaliationGuideWords } from "./RetaliationGuideWords.jsx";
import "./stewardMeetingGuide.css";

function noteDay(value, lang, timeZone) {
  const at = new Date(value ?? "");
  if (!Number.isFinite(at.getTime())) return "";
  return dateTimeFormat(lang, { month: "short", day: "numeric", year: "numeric", ...(timeZone ? { timeZone } : {}) }).format(at);
}

// The deadline a case runs to next, as a date for a message the member may read
// days later. Its day is read on the clock it was set in.
function deadlineIn(item, t, lang, now = new Date()) {
  const next = item.nextDeadline ?? (item.deadline ? { kind: "case", dueOn: item.deadline, timeZone: item.timeZone } : null);
  const day = deadlineDayText(next?.dueOn, lang, { year: true });
  if (!day) return null;
  const today = isTimeZone(next.timeZone) ? zoneDay(now, next.timeZone) : null;
  return { day, step: next.kind === "step" ? procedureStepLabel(next.label, t) || null : null, passed: next.missed === true || Boolean(today && today > next.dueOn) };
}

// The label the case's procedure gives its step, once it is needed; "" while it
// is not known. A step stored as a key is then left out of the message.
function useStepLabel(api, item, needed) {
  const read = needed ? api?.getCaseProcedure : null;
  const [found, setFound] = useState({ key: "", label: "" });
  const key = `${item.id}:${item.step}`;
  useEffect(() => {
    if (!read) return undefined;
    let live = true;
    Promise.resolve().then(() => read(item.id)).then(
      (procedure) => { if (live) setFound({ key, label: (procedure?.steps ?? []).find((step) => step.key === item.step)?.label ?? "" }); },
      () => {}, // swallow-ok: without a label the message leaves the step out, as the preview shows.
    );
    return () => { live = false; };
  }, [item.id, item.step, key, read]);
  return found.key === key ? found.label : "";
}

// What a Steward reads before a meeting with
// management, inside the member's case. "What to ask" shows first, then what
// the case already holds and what is missing; the rest opens under Show
// everything. Nothing is typed or saved here. `retaliationGuide` is the rights
// guide's own words, null where the guides do not hold it.
//
// `item` is the case. `files` is its documents: null while they are read,
// "failed", or the list; undefined where this window has none. `deadlineText`
// is the case's next deadline, "" when none is recorded; an item marked
// stepDeadlinesUnread came from a read without them. `onStartAgreed`
// puts the outline for what was agreed in the case's note box. `api` sends
// chosen parts to the member (AS5).
export function StewardMeetingGuide({ item = {}, files, updatesUnavailable = false, deadlineText = "", onStartAgreed = null, api = null, retaliationGuide = null }) {
  const { lang } = useLang();
  const words = stewardMeetingGuide(lang);
  const [open, setOpen] = useState(false);
  const share = useMemberShareRecipient(api, item.id);
  const id = useId();
  const updates = item.updates ?? [];
  const count = Math.max(item.updatesTotal ?? 0, updates.length);
  const zone = item.deadlineTimeZone ?? item.timeZone;
  const day = (row, language = lang) => noteDay(row?.createdAt, language, zone);
  const newest = updates.reduce((last, row) => (!last || Date.parse(row.createdAt) > Date.parse(last.createdAt) ? row : last), null);
  const agreed = updatesUnavailable ? null : latestAgreedNote(updates);
  const notes = updatesUnavailable ? words.notesUnread
    : count === 0 ? words.notesNone
      : (count === 1 ? words.notesOne : words.notesMany).replace("{count}", () => String(count)).replace("{date}", () => day(newest));
  const documents = files === null ? words.documentsLoading
    : files === "failed" ? words.documentsUnread
      : files?.length ? files.map((file) => file.filename).join(", ") : words.documentsNone;
  const deadlineUnread = item.stepDeadlinesUnread === true;
  const stepLabel = useStepLabel(api, item, share.state === "ready");
  const closed = Boolean(item.status) && item.status !== "active";
  const facts = [
    [words.notes, notes],
    ...(files === undefined ? [] : [[words.documents, documents]]),
    // A closed case has no deadline next.
    ...(closed ? [] : [[words.deadline, deadlineUnread ? words.deadlineUnread : deadlineText || words.noDeadline]]),
  ];
  const factsIn = (language) => {
    const t = (key, vars) => translate(language, key, vars);
    return {
      reference: item.reference, articles: "", step: caseMilestoneLabel(item.step, t, stepLabel && procedureStepLabel(stepLabel, t)),
      deadline: deadlineIn(item, t, language), deadlineUnread, closed, guide: Boolean(retaliationGuide), agreed: agreed?.body ?? null,
      questions: stewardMeetingGuide(language).askItems,
    };
  };
  return <section className="detail-record meeting-guide" aria-labelledby={`${id}-title`}>
    <h3 id={`${id}-title`}>{words.title}</h3>
    <p className="meeting-guide__text">{share.state === "ready" ? words.introShare : words.intro}</p>
    <h4 className="meeting-guide__heading">{words.ask}</h4>
    <ul className="meeting-guide__list">{words.askItems.map((row) => <li key={row}>{row}</li>)}</ul>
    <h4 className="meeting-guide__heading">{words.onCase}</h4>
    <dl className="detail-facts">{facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    <div id={`${id}-more`} hidden={!open}>
      <h4 className="meeting-guide__heading">{words.hear}</h4>
      <p className="meeting-guide__text">{words.hearNote}</p>
      <ul className="meeting-guide__list">{words.hearItems.map((row) => <li key={row.said}><strong>{row.said}</strong> {row.answer}</li>)}</ul>
      <h4 className="meeting-guide__heading">{words.member}</h4>
      <ul className="meeting-guide__list">{words.memberItems.map((row) => <li key={row}>{row}</li>)}</ul>
      <RetaliationGuideWords guide={retaliationGuide} className="meeting-guide__more" />
    </div>
    <div className="detail-record__actions">
      <button type="button" className="cwk-btn cwk-btn--ghost" aria-expanded={open} aria-controls={`${id}-more`} onClick={() => setOpen((value) => !value)}>{open ? words.less : words.more}</button>
    </div>
    {onStartAgreed && <>
      <h4 className="meeting-guide__heading">{words.after}</h4>
      <p className="meeting-guide__text">{words.afterNote}</p>
      <div className="detail-record__actions"><button type="button" className="cwk-btn cwk-btn--ghost" onClick={onStartAgreed}>{words.afterStart}</button></div>
    </>}
    <MemberShareSection share={share} api={api} caseId={item.id} factsIn={factsIn} agreedOn={agreed ? day(agreed) : ""} notesRead={updatesUnavailable ? null : { shown: updates.length, all: count }} />
  </section>;
}
