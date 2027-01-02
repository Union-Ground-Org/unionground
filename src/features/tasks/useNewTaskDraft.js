import { useRef } from "react";
import { useKeptForm } from "../../lib/keptDrafts.jsx";

/** The title typed for a new task in a box on the board, the list or a day of
 * the calendar: a menu press keeps it (keptDrafts.jsx) and it comes back in
 * its box, without taking the focus from the page that was just opened.
 * @param {string} name
 * @param {{title:string,at?:string|null,show:(title:string,at:string|null)=>void,reset:()=>void,t:(key:string,values?:object)=>string}} box */
export function useNewTaskDraft(name, { title, at = null, show, reset, t }) {
  const cameBack = useRef(false);
  const { forget, leave, save, saving } = useKeptForm(name, {
    read: () => (title.trim() ? { title, at } : null),
    restore: (kept) => { cameBack.current = true; show(kept.title, kept.at); },
    label: (kept) => t("leave.newTask", { text: kept.title.trim() }),
    reset,
  });
  return {
    leave, save, saving,
    created: () => forget((kept) => kept.title === title),
    /** True once, right after the text came back. */
    returned: () => { const was = cameBack.current; cameBack.current = false; return was; },
  };
}
