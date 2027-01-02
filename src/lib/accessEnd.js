import { useLayoutEffect, useRef } from "react";
import { useDropForms, useKeptScope } from "./keptDrafts.jsx";

// One record for each read of one person, chapter and hat: the panels
// on the page that show it, how many of its reads were started, the newest one
// whose answer said something about access, and the last one that had started
// when a refusal counted.
const reads = new Map();
function recordOf(key) {
  if (!reads.has(key)) reads.set(key, { panels: new Set(), started: 0, settled: 0, closed: 0 });
  return reads.get(key);
}

/** The forms that stand in the cases of a staff desk. The person's own case page
 * (CasesView.jsx) can open under the same hat: its forms start with "own-case:". */
export const DESK_FORMS = Object.freeze(["case:", "cases.bulk."]);

/** For a panel whose refused read takes it away. The words of its forms, whose
 * names start with one of `starts`, are gone then, also for the same person who
 * tries again. `const read = access.current.begin()` when a read starts, then
 * one of these, whether the page was left meanwhile or not:
 * - `read.allowed()` once, when the whole read was answered: after its last
 *   request, also when a newer read overtook it. Said earlier, a refusal of the
 *   rest looks older than another visit's read, and both read on without end.
 *   False: a refusal came after this read
 *   started, so its answer shows nothing; only a read started later does.
 * - `read.end()` when it was refused. True: every panel that shows this read was
 *   closed and its words dropped. False: a read that started later was answered
 *   already, so the words typed since stay. The server may still have decided
 *   this one last, so a panel on the page then reads once more (`again`), and
 *   that answer decides. It cannot loop: that read is always the newest.
 * A read that failed, was slow, or whose sign-in could not be renewed calls
 * neither (readSignedIn, reloadAccess.js). `read.ended()` asks later whether a
 * refusal has counted since this read started.
 * `close` takes this panel's own content away. `name` is the read and its
 * record, not a form: a form that stands under two reads is listed for both.
 * @param {string} name @param {readonly string[]} starts @param {()=>void} close
 * @param {()=>unknown} again reads this panel anew, with its words in place */
export function useAccessEnd(name, starts, close, again) {
  const dropForms = useDropForms();
  const key = `${useKeptScope()}:${name}`;
  const latest = useRef({ starts, close, again });
  const access = useRef({ begin: () => ({ allowed: () => true, end: () => false, ended: () => false }) });
  // This component's own entry in the record it reads for now.
  const mine = useRef(/** @type {object|null} */ (null));
  useLayoutEffect(() => { latest.current = { starts, close, again }; });
  useLayoutEffect(() => {
    const record = recordOf(key);
    const names = latest.current.starts;
    const panel = { close: () => latest.current.close(), again: () => latest.current.again() };
    record.panels.add(panel);
    mine.current = panel;
    // Still on the page, but for another scope by now (a chapter switch that was
    // refused makes a new keeper): an answer from before shows nothing here, and
    // only a read of its own can say what this panel may show.
    const moved = () => Boolean(mine.current) && mine.current !== panel;
    // Of the person who asks: the answer may come after somebody else signed in.
    access.current = { begin() {
      const start = record.started += 1;
      const ended = () => start <= record.closed;
      return {
        ended,
        allowed() {
          record.settled = Math.max(record.settled, start);
          if (ended() && moved()) latest.current.again();
          return !ended();
        },
        end() {
          // A read's own refusal is newer than its own `allowed()`.
          if (start < record.settled) {
            if (moved()) latest.current.again();
            else [...record.panels].at(-1)?.again();
            return false;
          }
          record.settled = start;
          record.closed = record.started;
          for (const one of names) dropForms(one);
          for (const one of [...record.panels]) one.close();
          if (moved()) latest.current.again();
          return true;
        },
      };
    } };
    return () => { record.panels.delete(panel); mine.current = null; };
  }, [dropForms, key]);
  return access;
}
