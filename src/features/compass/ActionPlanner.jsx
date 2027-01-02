import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { ArrowLeft, BookOpen, Check, ChevronRight, ClipboardList, Compass, History, MessagesSquare, Network } from "lucide-react";
import { Button } from "../../components/Button.jsx";
import { CardSurface } from "../../components/CardSurface.jsx";
import { useLang } from "../../lib/LanguageContext.jsx";
import { usePersonTimeZone } from "../../lib/groupTimeZones.js";
import { useGroupCalendarDay } from "../../lib/useGroupCalendarDay.js";
import { groupTimeZone } from "../../lib/zoneTime.js";
import { formerPlanRows } from "./formerPlanRows.js";
import "./actionPlanner.css";

// Whether the plan is saved, Save, and what a save here came to. A question
// page draws it directly under the answer, above the way on, so none of it is
// off a small screen while the steward types; the other pages keep it beside the plan's name.
function SaveLine({ planner: p, card }) {
  const { work: w, copy: c } = p;
  const result = useRef(null);
  const note = useRef(null);
  const saving = useRef(false);
  const failed = card.here && !w.conflict && isSaveNote(w, c);
  useEffect(() => { if (failed) note.current?.scrollIntoView?.({ block: "nearest" }); }, [failed]);
  const shown = w.enabled && !w.temporary && w.dirty && !w.conflict;
  // The first unsaved letter brings Save in: show it if that is off screen.
  const row = useRef(null);
  const wasShown = useRef(shown);
  useEffect(() => {
    if (shown && !wasShown.current) row.current?.scrollIntoView?.({ block: "nearest" });
    wasShown.current = shown;
  }, [shown]);
  // Save leaves once it has saved: focus stays here, on what it says.
  useEffect(() => {
    if (shown || !saving.current) return;
    saving.current = false;
    if (document.activeElement === document.body && !w.conflict) result.current?.focus({ preventScroll: true });
  }, [shown, w.conflict]);
  if (!w.enabled || w.temporary) return null;
  return <div ref={row} className="ap-row ap-save-line">
    {shown && <>{!failed && <small className="ap-caption">{c.unsaved}</small>}
      <Button variant="secondary" size="small" pending={w.busy} onClick={() => {
        if (!w.name.trim()) { card.open("name"); return; }
        saving.current = true;
        card.setHere(true);
        void w.run("save");
      }}>{c.save}</Button></>}
    <span ref={result} role="status" tabIndex={-1} className="ap-caption">{card.here && !w.dirty && w.message === c.saved && w.message}</span>
    {failed && <small ref={note} role="alert" className="ap-caption ap-save-note">{w.message}</small>}
    {failed && w.message === c.refused && <CopyText planner={p} />}
  </div>;
}

// Save itself is the retry for these: after a lost reply it reads the plans first.
const isSaveNote = (w, c) => [c.notSaved, c.saveUnsure, c.refused].includes(w.message);

// A plan that may not be saved here can still be taken along.
function CopyText({ planner: p }) {
  const c = p.copy;
  const text = p.text();
  // What was said belongs to the words it was said about: more typing ends it.
  const [said, setSaid] = useState({ text: "", note: "" });
  async function copy() {
    setSaid({ text, note: "" });
    try { await navigator.clipboard.writeText(text); setSaid({ text, note: c.copied }); }
    catch { setSaid({ text, note: c.copyFailed }); } // swallow-ok: the steward is told, and how to copy by hand.
  }
  return <>
    <Button variant="secondary" size="small" onClick={() => void copy()}>{c.copyText}</Button>
    <span role="status" className="ap-caption">{said.text === text && said.note}</span>
  </>;
}

function Question({ planner: p, card }) {
  const { copy: c, question: q, entry, lesson } = p;
  const id = useId();
  return <div className="ap-columns">
    <CardSurface className="ap-stack">
      <div className="ap-row ap-between">
        <strong className="ap-row"><Compass aria-hidden size={21} />Compass</strong>
        <span className="ap-caption">{p.position}</span>
      </div>
      {p.context.length === 1 && <p className="ap-answer">{c.written}: “{p.context[0].value}”</p>}
      <h2 id={id}>{q.prompt}</h2>
      <p>{q.lead}</p>
      {p.context.length > 1 && <CardSurface kind="tile" className="ap-stack ap-context">
        {p.context.map(row => <p key={row.index} className="ap-answer"><strong>{row.label}: </strong>{row.value}</p>)}
      </CardSurface>}
      <div className="ap-row">
        {p.help.map(item => <Button key={item.name} size="small" variant="quiet" aria-expanded={p.hint === item.name}
          onClick={() => p.toggle(item.name)}>{item.title}</Button>)}
      </div>
      {p.note && <CardSurface kind="tile" className="ap-stack">
        <p>{p.note}</p>
        {p.hint === "example" && !entry.value.trim() && <Button variant="secondary" onClick={() => p.change(q.example)}>{c.use}</Button>}
      </CardSurface>}
      <label className="ap-stack"><span className="ap-row ap-between">
        <strong>{c.answer}</strong><small>{entry.value.length}/{c.answerLimit}</small>
      </span>
        <textarea aria-labelledby={id} rows={4} maxLength={c.answerLimit} value={entry.value} placeholder={c.placeholder}
          autoComplete="off" aria-invalid={p.error} onChange={event => p.change(event.target.value)} />
      </label>
      {p.error && <p role="alert">{c.blank}</p>}
      <SaveLine planner={p} card={card} />
      <div className="ap-row">
        {p.canGoBack && <Button variant="text" onClick={p.previous}>{c.back}</Button>}
        <Button variant="text" onClick={() => p.advance(true)}>{c.later}</Button>
        <Button className="ap-next" onClick={() => p.advance()}>{p.next}</Button>
      </div>
    </CardSurface>
    <aside className="ap-stack">
      <CardSurface className="ap-stack">
        <div className="ap-row"><Network size={26} aria-hidden /><span className="ap-badge">{c.optional}</span></div>
        <h3>{lesson.title}</h3>
        <p>{lesson.idea}</p>
        <Button variant="secondary" icon={<BookOpen size={18} />} onClick={() => p.explore(lesson)}>{c.explore}</Button>
      </CardSurface>
      <Button variant="secondary" icon={<MessagesSquare size={18} />} onClick={() => p.show("practice")}>{c.conversation}</Button>
      {p.phase !== 4 && <Button variant="secondary" icon={<History size={18} />} onClick={() => p.go(p.stages[4].rows[0].index)}>{c.debrief}</Button>}
    </aside>
  </div>;
}

function Plan({ planner: p }) {
  const c = p.copy;
  return <>
    <div className="ap-row ap-between">
      <strong>{p.count}</strong>
      {p.pickupLabel && <Button variant="secondary" onClick={p.resume}>{p.pickupLabel}</Button>}
    </div>
    <p>{p.finished ? c.finished : c.review}</p>
    {p.stages.map(stage => <div className="ap-stack" key={stage.number}>
      <h3>{stage.label}</h3>
      {stage.rows.map(row => <button type="button" key={row.index} className="ap-line" onClick={() => p.go(row.index, true)}>
        <span><strong>{row.label}</strong>
          {row.status !== "done" && <small>{row.status ? c[row.status] : c.add}</small>}
          <span className="ap-answer">{row.value}</span>
        </span>
        <ChevronRight aria-hidden size={18} />
      </button>)}
    </div>)}
  </>;
}

function Learning({ planner: p }) {
  const { copy: c, lesson, feedback } = p;
  if (p.page === "toolkit") return <div className="ap-library">
    {c.lessons.map(topic => <button key={topic.collection} type="button" className="ap-line" onClick={() => p.explore(topic)}>
      <span><strong>{topic.collection}</strong>{topic.title}</span><ChevronRight aria-hidden size={18} />
    </button>)}
    <Button variant="secondary" onClick={() => p.show("practice")}>{c.conversation}</Button>
  </div>;
  if (p.page === "lesson") return <>
    <p>{lesson.idea}</p>
    <CardSurface kind="tile" className="ap-stack"><h3>{c.scenario}</h3><p>{lesson.story}</p></CardSurface>
    <h3>{c.apply}</h3><p>{lesson.apply}</p>
    <Button variant="secondary" onClick={() => p.show("practice")}>{c.conversation}</Button>
  </>;
  return <>
    <CardSurface kind="tile">{p.practice.opener}</CardSurface>
    {feedback ? <>
      <p><strong>{c.you}:</strong> {feedback.say}</p>
      <p><strong>{c.colleague}:</strong> {feedback.reply}</p>
      <CardSurface kind="tile"><strong>{c.compass}:</strong> {feedback.feedback}</CardSurface>
      {p.followUp ? <>
        <p><strong>{c.you}:</strong> {p.followUp.say}</p>
        <p><strong>{c.colleague}:</strong> {p.followUp.reply}</p>
        <CardSurface kind="tile"><strong>{c.compass}:</strong> {p.followUp.feedback}</CardSurface>
      </> : feedback.next && <>
        <h3>{c.follow}</h3>
        {feedback.next.map((item, i) => <Button key={item.say} variant="secondary" onClick={() => p.follow(i)}>{item.say}</Button>)}
      </>}
      <Button variant="secondary" onClick={() => p.respond(-1)}>{c.again}</Button>
    </> : <>
      <h3>{c.respond}</h3>
      {p.practice.options.map((item, i) => <Button variant="secondary" key={item.say} onClick={() => p.respond(i)}>{item.say}</Button>)}
    </>}
  </>;
}

// `openers`, when given, holds the two board controls that open the planner and
// `last`, which one did, so closing it can return focus there.
export function ActionPlanTools({ planner: p, task, onEnter, report = false, openers = null }) {
  const { work: w, copy: c } = p;
  if (!w.enabled) return null;
  const related = task ? w.plans.filter(plan => plan.tasks.some(row => row.id === task.id)) : [];
  const opener = name => node => { if (openers) openers.current[name] = node; };
  async function enter(id, name = "start") {
    if (await onEnter?.(task) === false) return;
    if (openers) openers.current.last = name;
    p.enter();
    if (id) w.choose(id);
  }
  return <div className="ap-row ap-tools ph-no-capture" data-ph-mask-text>
    <Button ref={opener("start")} variant="secondary" size="small" onClick={() => enter()}>{c.enter}</Button>
    {related.map(row => <Button key={row.id} variant="text" onClick={() => enter(row.id)}>{c.resume}: {row.title}</Button>)}
    {!task && !report && w.plans.length > 0 && <label className="ap-row">{c.summary}
      <select value={w.filter?.id ?? ""} onChange={event => w.update({ filter: event.target.value })}>
        <option value="">{c.all}</option>
        {w.plans.map(plan => <option key={plan.id} value={plan.id}>{plan.title}</option>)}
      </select>
    </label>}
    {!task && !report && w.filter && <>
      <span className="ap-caption">{w.filterProgress}</span>
      <Button ref={opener("resume")} variant="text" onClick={() => enter(w.filter.id, "resume")}>{c.resume}</Button>
    </>}
    {!task && w.message && w.message !== c.saved && <span role="alert">{w.message} <Button variant="text" onClick={() => w.run("list")}>{c.retry}</Button></span>}
  </div>;
}

// Titles and last-saved times of the
// author's own plans the planner can no longer reach; delete only, confirmed
// beside the row it removes. Never answers, tasks or links.
function FormerPlans({ planner: p }) {
  const { work: w, copy: c } = p;
  const { lang, regionalFormats } = useLang();
  const zone = groupTimeZone(usePersonTimeZone());
  if (w.temporary) return null;
  if (w.formerFailed) return <p role="status" className="ap-row">{c.formerUnavailable}
    <Button variant="text" onClick={() => w.run("list")}>{c.retry}</Button></p>;
  if (!w.former?.length) return null;
  const { zone: label, rows } = formerPlanRows(w.former, lang, zone, regionalFormats);
  return <details className="ap-former"><summary>{c.former} ({rows.length})</summary>
    <p className="ap-caption">{c.formerNote}</p>
    <p className="ap-caption" id="ap-former-saved">{c.formerSaved}{label ? ` (${label})` : ""}</p>
    <ul className="ap-stack" aria-describedby="ap-former-saved">
      {rows.map(row => <li key={row.id} className="ap-stack">
        <div className="ap-row ap-between">
          <span><strong>{row.title}</strong>{row.saved && <> · <time dateTime={w.former.find(plan => plan.id === row.id)?.updatedAt}>{row.saved}</time></>}</span>
          <Button variant="destructive" size="small" disabled={w.busy} disabledReason={c.waiting} aria-label={c.formerDelete + ": " + row.title}
            onClick={() => w.update({ prompt: "former:" + row.id })}>{c.formerDelete}</Button>
        </div>
        {w.prompt === "former:" + row.id && <div className="ap-row" role="group" aria-label={c.formerDelete + ": " + row.title}>
          <span role="alert">{w.promptText}</span>
          <Button variant="destructive" onClick={w.confirm}>{c.accept}</Button>
          <Button variant="text" onClick={() => w.update({ prompt: "" })}>{c.cancel}</Button>
        </div>}
      </li>)}
    </ul>
  </details>;
}

function PlanWorkspace({ planner: p, card }) {
  const { work: w, copy: c } = p;
  const source = w.source;
  const today = useGroupCalendarDay({ chapterId: w.chapter });
  // One line names why row controls wait, instead of a reason under every row.
  const busyId = useId();
  const waitNote = w.busy ? busyId : undefined;
  const { expanded, nameRef } = card;
  // Until a plan is saved, its toggle names the way to save it.
  const naming = !w.selected && !w.temporary;
  const toggleRef = useRef(null);
  const resumeRef = useRef(null);
  const messageRef = useRef(null);
  // Opening the card replaces the row that was pressed: focus goes to what it
  // opened for, and back to the row's own control when it closes.
  useLayoutEffect(() => {
    const field = { name: nameRef, resume: resumeRef }[card.pressed.current];
    if (!card.pressed.current) return;
    card.pressed.current = "";
    ((expanded && field?.current) || toggleRef.current)?.focus();
  }, [card, expanded, nameRef]);
  const toggle = p.page !== "plan" && !w.prompt && <>
    {naming && w.plans.length > 0 && <Button variant="text" aria-expanded={expanded} onClick={() => card.flip("resume")}>{c.resume}</Button>}
    <Button ref={toggleRef} variant="text" aria-expanded={expanded} onClick={() => card.flip(naming ? "name" : "plan")}>
      {w.selected ? [w.selected.title, w.progress].filter(Boolean).join(" · ")
        : naming ? c.nameAndSave : w.plans.length ? c.resume : c.summary}
    </Button>
  </>;
  // The save line says what a save made there came to, except in a conflict:
  // then the choices stand here, with what the last try came to.
  const line = p.page === "question" || (!expanded && toggle);
  const message = card.here && line && !w.conflict && (w.message === c.saved || isSaveNote(w, c)) ? "" : w.message;
  // A conflict needs the choices in the card: it opens, and is brought into view.
  useEffect(() => {
    if (!w.conflict || document.activeElement !== document.body) return;
    toggleRef.current?.focus();
    messageRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [w.conflict]);
  if (!expanded && toggle && !w.conflict && (!message || message === c.saved)) {
    return <div className="ap-row">{toggle}{p.page !== "question" && <SaveLine planner={p} card={card} />}</div>;
  }
  return <CardSurface className="ap-stack">
    {toggle && <div className="ap-row">{toggle}</div>}
    {!line && w.dirty && !w.temporary && <small className="ap-caption">{c.unsaved}</small>}
    <div className="ap-row">
      {w.plans.length > 0 && <label className="ap-stack">{c.resume}
        <select ref={resumeRef} value={w.selected?.id ?? ""} disabled={w.busy} onChange={event => w.choose(event.target.value)}>
          <option value="">{c.fresh}</option>
          {w.plans.map(plan => <option key={plan.id} value={plan.id}>{plan.title}</option>)}
        </select>
      </label>}
      <label className="ap-stack">{c.name}
        <small aria-hidden>{w.name.length}/{c.titleLimit}</small>
        <input ref={nameRef} value={w.name} maxLength={c.titleLimit} autoComplete="off" onChange={event => w.update({ name: event.target.value })} />
      </label>
      <Button pending={w.busy} disabled={!w.name.trim()} disabledReason={c.needName} onClick={() => { card.setHere(false); void w.run("save"); }}>{w.temporary ? c.keep : c.save}</Button>
      {w.selected && <Button variant="destructive" disabled={w.busy} disabledReason={c.waiting} onClick={() => w.update({ prompt: "delete" })}>{c.remove}</Button>}
    </div>
    {w.prompt && !w.prompt.startsWith("former:") && <div className="ap-row" role="alert">
      {w.promptText}
      <Button variant="destructive" onClick={w.confirm}>{c.accept}</Button>
      <Button variant="text" onClick={() => w.update({ prompt: "" })}>{c.cancel}</Button>
    </div>}
    {w.busy && <span role="status" id={busyId}>{c.waiting}</span>}
    {message && <div ref={messageRef} role={message === c.saved || message === c.formerRemoved ? "status" : "alert"} className="ap-row">
      {message === c.saved ? !w.dirty && message : message}
      {message !== c.saved && message !== c.formerRemoved && !isSaveNote(w, c) && !w.conflict && <Button variant="text" onClick={() => w.run("list")}>{c.retry}</Button>}
      {message === c.refused && <CopyText planner={p} />}
      {w.conflict && <><Button onClick={() => w.choose(w.selected.id)}>{c.resume}</Button>
        <Button pending={w.busy} disabled={!w.name.trim()} disabledReason={c.needName} onClick={() => w.run("copy")}>{c.copyPlan}</Button></>}
    </div>}
    <FormerPlans planner={p} />
    {!w.selected && source && <p>{source.title} · {c.pending}</p>}
    {w.selected && <>
      <div className="ap-row ap-between"><h2 className="ap-linked">{c.linked}</h2>{w.progress && <strong>{w.progress}</strong>}</div>
      {!w.linked.length && <p className="ap-caption">{c.noLinked}</p>}
      {w.linked.map(task => <div key={task.id} className="ap-row ap-between">
        {/* blocked-control: the card's one status line says it is waiting for the current change */}
        <Button variant="text" disabled={w.busy} aria-describedby={waitNote} onClick={() => w.run("task", task.id)}>{w.taskLabel(task, today)}</Button>
        {/* blocked-control: the card's one status line says it is waiting for the current change */}
        <Button variant="quiet" disabled={w.busy} aria-describedby={waitNote} aria-label={c.unlink + ": " + task.title}
          onClick={() => w.run("unlink", task.id)}>{c.unlink}</Button>
      </div>)}
      {w.done > 0 && w.done === w.linked.length && <div className="ap-row">{c.complete}
        {p.page === "plan" && <Button onClick={() => p.go(p.stages[4].rows[0].index)}>{c.debrief}</Button>}
      </div>}
      {source && !w.linked.some(t => t.id === source.id) && <Button variant="secondary" disabled={w.busy} disabledReason={c.waiting}
        onClick={() => w.run("link", source.id)}>{c.link}: {source.title}</Button>}
      <details><summary>{c.existing}</summary>
        <div className="ap-row">
          <input aria-label={c.existing} value={w.query} autoComplete="off" maxLength={c.titleLimit}
            onChange={event => w.update({ query: event.target.value, found: null })}
            onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); void w.run("search"); } }} />
          <Button pending={w.busy} onClick={() => w.run("search")}>{c.find}</Button>
        </div>
        {w.found?.length === 0 && <p>{c.none}</p>}
        {w.found?.map(task => (
          // blocked-control: the card's one status line says it is waiting for the current change
          <Button key={task.id} variant="text" disabled={w.busy} aria-describedby={waitNote}
            onClick={() => w.run("link", task.id)}>{c.link}: {w.taskLabel(task, today)}</Button>
        ))}
      </details>
      {!w.temporary && <details><summary>{c.create}</summary>
        <p>{c.confirmTask}</p>
        <div className="ap-row">
          <label className="ap-stack">{c.taskTitle}
            <small aria-hidden>{w.taskTitle.length}/{c.titleLimit}</small>
            <input autoComplete="off" maxLength={c.titleLimit} value={w.taskTitle} disabled={w.busy} onChange={event => w.update({ taskTitle: event.target.value })} />
          </label>
          <Button pending={w.busy} disabled={!w.taskTitle.trim()} disabledReason={c.needTask} onClick={() => w.run("create_task")}>{c.create}</Button>
        </div>
      </details>}
    </>}
  </CardSurface>;
}

export function ActionPlanner({ planner: p, fromTasks = false }) {
  const c = p.copy;
  const scroll = useRef(null);
  const heading = useRef(null);
  // The plan's own card, opened from its row above or from Save under an answer.
  const [expanded, setExpanded] = useState(Boolean(p.work.source));
  const [here, setHere] = useState(true);
  const nameRef = useRef(null);
  const pressed = useRef("");
  const flip = name => { pressed.current = name; setExpanded(!expanded); };
  const open = name => { if (expanded) nameRef.current?.focus(); else flip(name); };
  const card = { expanded, here, setHere, nameRef, pressed, flip, open };
  useLayoutEffect(() => {
    scroll.current.scrollTop = 0;
    heading.current.focus({ preventScroll: true });
  }, [p.focusKey]);
  return <div className="ap-scroll ph-no-capture" ref={scroll} data-ph-mask-text>
    <div className="action-planner ap-stack">
      <div className="ap-row ap-between">
        <Button variant="text" icon={<ArrowLeft size={18} />} onClick={p.exit}>{fromTasks ? c.close : c.exit}</Button>
        <div className="ap-row">
          <Button variant="text" icon={<BookOpen size={18} />} onClick={() => p.show("toolkit")}>{c.toolkit}</Button>
          <Button variant="secondary" icon={<ClipboardList size={18} />} onClick={() => p.show("plan")}>{c.plan}</Button>
        </div>
      </div>
      <h1 ref={heading} tabIndex={-1} aria-label={c.title + ": " + p.title}>{c.title}</h1>
      <p className="ap-notice">{p.work.enabled ? p.work.temporary ? c.sampleNotice : c.privateNotice : c.notice}</p>
      {p.work.enabled && <PlanWorkspace planner={p} card={card} />}
      <nav className="ap-stages" aria-label={c.title}>
        {p.stages.map(({ number, label, rows }) => {
          const complete = rows.every(row => row.status === "done");
          return <button key={number} type="button"
            aria-current={p.page === "question" && p.phase === number ? "step" : undefined}
            aria-label={complete ? label + ", " + c.stageDone : undefined}
            onClick={() => p.go(rows[0].index)}>
            <span>{complete ? <Check size={17} aria-hidden /> : number + 1}</span>{label}
          </button>;
        })}
      </nav>
      {p.page === "question" ? <Question planner={p} card={card} /> : <CardSurface className="ap-stack">
        <h2>{p.title}</h2>
        {p.page === "plan" ? <Plan planner={p} /> : <Learning planner={p} />}
        <Button onClick={() => p.show("question")}>{c.returnTo}</Button>
      </CardSurface>}
    </div>
  </div>;
}
