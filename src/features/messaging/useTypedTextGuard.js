import { createElement, Fragment, useEffect, useRef } from "react";
import { useCaseDialogCloseGuard } from "../../components/CaseDialogCloseGuard.jsx";
import { unsavedFields } from "../../components/CaseworkWriteDisclosure.jsx";
import { useDropTyped } from "../../components/keptForms.jsx";
import { useLang } from "../../lib/LanguageContext.jsx";
import { useHasKeptDrafts } from "../../lib/keptDrafts.jsx";
import { useLeaveQuestion } from "../../lib/leaveQuestion.jsx";

// Explicit close still asks about all unsaved fields. A private conversation's
// main reply survives even that close and has no data-unsaved marker.
export function typedText(root) {
  if (!root) return [];
  const fields = unsavedFields(root).filter((field) => field.tagName === "TEXTAREA" || field.closest(".cwk-event-from-message"));
  // "Message people" has no data-unsaved marker.
  const shared = [...root.querySelectorAll(".connected-actions__composer textarea")].filter((field) => field.value.trim() && !fields.includes(field));
  return [...fields, ...shared];
}

// A box whose text is on its way says so with data-sending.
const sendingText = (root) => Boolean(root?.querySelector('[data-sending="true"]'));

// What the question calls the text, so that it says what would be lost.
const nameOf = (field) => field.closest(".cwk-event-from-message") ? "leave.newEvent"
  : field.name === "note" ? "leave.privateNote" : "leave.message";

// The shell's keeper already handles scope changes and unloading for its
// fields. On ordinary moves only fields outside that keeper would be lost.
export function useTypedTextGuard(onClose, { restored = false, leaves = null, hasHiddenDraft = null } = {}) {
  const { t } = useLang();
  const shared = useHasKeptDrafts();
  const unsaved = (root) => {
    const fields = typedText(root);
    // A hidden draft has no field to return to. Focus the dialog instead.
    return !fields.length && root && hasHiddenDraft?.() ? [root] : fields;
  };
  const guard = useCaseDialogCloseGuard(onClose, { unsaved, used: shared || restored, sending: sendingText });
  const leave = useLeaveQuestion();
  const dropTyped = useDropTyped();
  const { bodyRef } = guard.dialog;
  const latest = useRef(null);
  latest.current = { t, leaves, onClose, hold: guard.hold, ask: leave.ask, dropTyped };
  useEffect(() => {
    const unkept = () => typedText(bodyRef.current).filter((field) => !shared || !field.closest("[data-kept]"));
    const beforeMove = (event) => {
      if (event.defaultPrevented) return;
      const { path = "", scopeChange = false, hold: holdMove } = event.detail;
      const { leaves: drops, hold } = latest.current;
      if (event.type === "sg:before-navigate" && !scopeChange && drops && !drops(path)) return;
      // On its way: nobody can take it back, so nothing is asked.
      if (hold()) { event.preventDefault(); return; }
      const names = [...new Set(unkept().map(nameOf))];
      names.forEach((name, index) => holdMove({ name: latest.current.t(name), by: latest, ask: latest.current.ask,
        gone: index ? undefined : () => { latest.current.dropTyped(bodyRef.current); latest.current.onClose(); } }));
    };
    const beforeUnload = (event) => {
      if (!unkept().length) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("sg:before-navigate", beforeMove);
    window.addEventListener("sg:before-sign-out", beforeMove);
    window.addEventListener("beforeunload", beforeUnload);
    return () => {
      window.removeEventListener("sg:before-navigate", beforeMove);
      window.removeEventListener("sg:before-sign-out", beforeMove);
      window.removeEventListener("beforeunload", beforeUnload);
    };
  }, [bodyRef, shared]);
  return { ...guard, question: createElement(Fragment, null, guard.question, leave.question) };
}
