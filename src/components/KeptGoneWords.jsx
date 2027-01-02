import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button } from "./Button.jsx";
import { isPermissionRefusal, isSourceGone } from "../features/connectedWorkflows/landing.js";
import { useKeptGone, useKeptScope } from "../lib/keptDrafts.jsx";
import { useLang } from "../lib/LanguageContext.jsx";
import "./keptGoneWords.css";
import SpokenMessage from "./SpokenMessage.jsx";

// Text that waits for a form nobody can open any more, because its task or
// event was deleted. The page shows it where the form was, to
// copy or discard. From then on no change of role or chapter and no Sign out
// asks about it; it still stays over a menu press.

/** @typedef {{name:string,label:string,text:string}} GoneWords */

function Words({ item, message, alone, onDiscard }) {
  const { t } = useLang();
  const [said, setSaid] = useState("");
  async function copy() {
    setSaid("");
    try { await navigator.clipboard.writeText(item.text); setSaid("leave.copied"); }
    catch { setSaid("leave.copyFailed"); } // swallow-ok: the person is told, and can still select the text.
  }
  return <div className="kept-gone__item" role="group" aria-label={item.label}>
    <p className="kept-gone__note" aria-live={alone ? "polite" : undefined} aria-atomic={alone ? "true" : undefined}>{t(message, { name: item.label })} {t("leave.goneStays")}</p>
    <p className="kept-gone__text">{item.text}</p>
    <div className="kept-gone__actions">
      <Button variant="secondary" size="small" onClick={() => void copy()}>{t("leave.copyText")}</Button>
      <Button variant="text" size="small" onClick={onDiscard}>{t("leave.discardText")}</Button>
      <SpokenMessage as="span">{said && t(said)}</SpokenMessage>
    </div>
  </div>;
}

// Several texts come back at once, and Orca may say one of several lines that
// arrive together: one line names them all.
function AllGone({ items, message }) {
  const { t } = useLang();
  const [text] = useState(() => [...items.map((item) => t(message, { name: item.label })), t("leave.goneStays")].join(" "));
  return <SpokenMessage className="visually-hidden">{text}</SpokenMessage>;
}

/** `items` are shown until each is discarded. `message` names the item's label.
 * @param {{items:GoneWords[],message:string,onDiscard:(name:string)=>void,className?:string}} props */
export function KeptGoneWords({ items, message, onDiscard, className = "" }) {
  const { t } = useLang();
  const { told } = useKeptGone();
  const [discarded, setDiscarded] = useState(false);
  const note = useRef(/** @type {HTMLParagraphElement|null} */ (null));
  // With the words on the page, not after: no question may come in between.
  useLayoutEffect(() => { for (const { name } of items) told(name); }, [items, told]);
  if (!items.length && !discarded) return null;
  return <div className={`kept-gone ${className}`.trim()}>
    {/* The pressed button goes with its text, so the answer takes the focus. */}
    <p ref={note} tabIndex={-1} role="status" className={discarded ? "kept-gone__note" : "visually-hidden"}>{discarded && t("leave.textDiscarded")}</p>
    {items.length > 1 && <AllGone items={items} message={message} />}
    {items.map((item) => <Words key={item.name} item={item} message={message} alone={items.length === 1}
      onDiscard={() => { setDiscarded(true); onDiscard(item.name); note.current?.focus(); }} />)}
  </div>;
}

const NOTE = "task-note:";
const text = (/** @type {any[]} */ parts) => parts.flat().filter((part) => part !== null && part !== undefined && part !== "" && typeof part !== "boolean").join("\n");
const templateText = (/** @type {{values:Record<string,any>,over:Record<string,any>}} */ { values, over }) =>
  text(Object.entries(values).filter(([key, typed]) => JSON.stringify(typed ?? "") !== JSON.stringify(over[key] ?? "")).map(([, typed]) => typed));
const taskOf = (/** @type {string} */ name) => name.split(":")[1];
// Written out, not picked from a table: the read-RPC drift guard refuses a
// call of a function it cannot name.
const typedIn = (/** @type {string} */ form, /** @type {any} */ value) => {
  switch (form) {
    case "comment": return value.body;
    case "message": case "note": return value.text;
    case "record": return text([value.recordLabel, value.recordUrl]);
    case "subtask": case "checkoff": return value;
    case "template": return templateText(value);
    default: return "";
  }
};
const textOf = (/** @type {{name:string,value:any}} */ { name, value }) =>
  (typedIn(name.startsWith(NOTE) ? "note" : name.split(":")[2], value) ?? "").trim();

/** The Tasks page's: `tasks` is the list it has, which holds the newest ones
 * only, so `findTask` reads each other task before it is called gone.
 * @param {{tasks:{id:string}[]|undefined,findTask:((id:string)=>Promise<any>)|null}} props */
export function GoneTaskWords({ tasks, findTask }) {
  return <TaskWords key={useKeptScope()} tasks={tasks} findTask={findTask} />;
}

/** @param {Parameters<typeof GoneTaskWords>[0]} props */
function TaskWords({ tasks, findTask }) {
  const { left, told, discard } = useKeptGone();
  const [items, setItems] = useState(/** @type {GoneWords[]} */ ([]));
  const shown = useRef(items);
  shown.current = items;
  const find = useRef(findTask);
  find.current = findTask;
  useEffect(() => {
    if (!Array.isArray(tasks) || !find.current) return undefined;
    let live = true;
    const listed = new Set(tasks.map((task) => task.id));
    const waiting = [...left("task:"), ...left(NOTE)].filter(({ name }) => !listed.has(taskOf(name)));
    // A task that was restored has its form again, with these words in it.
    const back = shown.current.filter((item) => !waiting.some(({ name }) => name === item.name));
    if (back.length) setItems(shown.current.filter((item) => !back.includes(item)));
    for (const { name } of back) told(name, false);
    const gone = async (/** @type {string} */ id) => {
      try { return (await find.current?.(id))?.id !== id; }
      catch (error) { return isSourceGone(error) || isPermissionRefusal(error); } // swallow-ok: a read that failed for another reason says nothing about the task; its words wait and are asked about.
    };
    const ids = [...new Set(waiting.map(({ name }) => taskOf(name)))];
    void Promise.all(ids.map(gone)).then((answers) => {
      if (!live) return;
      const found = waiting.filter(({ name }) => answers[ids.indexOf(taskOf(name))]).map((item) => ({ name: item.name, label: item.label, text: textOf(item) }));
      // Only choices from a list: there is nothing to copy.
      for (const { name } of found.filter((item) => !item.text)) discard(name);
      const words = found.filter((item) => item.text);
      if (words.length) setItems(words);
    });
    return () => { live = false; };
  }, [discard, left, tasks, told]);
  return <KeptGoneWords items={items} message="leave.goneTask" onDiscard={(name) => { discard(name); setItems((current) => current.filter((item) => item.name !== name)); }} />;
}
