import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { useLang } from "../lib/LanguageContext.jsx";
import { savingInput, unsavedFields } from "./CaseworkWriteDisclosure.jsx";
import { useDropTyped } from "./keptForms.jsx";
import "./caseworkWorkspace.css";
import SpokenMessage from "./SpokenMessage.jsx";

// The window's heading takes the focus when the field cannot.
const focusWithin = (body, field) => {
  field?.focus();
  if (document.activeElement !== field) body?.closest("[role='dialog']")?.querySelector("h2")?.focus();
};

// A staff case dialog closes at once while nothing in it is unsaved. Once a
// field or a control in it has been used, Escape, the close button and the
// backdrop first look for unsaved input (a note, an edit, a case tools form)
// and ask before dropping it; nothing typed is lost without the person saying
// so. Spread `dialog` onto the Dialog and render `question` first in its body.
// `unsaved` names the fields to ask about, `used` a window that opens with
// restored text, and `sending` whether a send or a save is on its way: in a
// case window a save of what was typed (savingInput), in a message window what
// features/messaging/useTypedTextGuard.js says. While one is, the window stays
// open and says so: what is being sent can no longer be discarded, and an
// answer that is lost must find the text still there.
export function useCaseDialogCloseGuard(onClose, { unsaved = unsavedFields, used: startsUsed = false, sending = savingInput } = {}) {
  const { t } = useLang();
  const bodyRef = useRef(null);
  const keepRef = useRef(null);
  const dropTyped = useDropTyped();
  const [used, setUsed] = useState(startsUsed);
  const [asking, setAsking] = useState(false);
  const [held, setHeld] = useState(false);
  const questionRef = useRef(null);
  // The field the question is about, for the focus once it is gone.
  const askedAbout = useRef(null);
  // A layout effect: the listeners are on in the commit that shows the body,
  // so input that arrives before the passive effects run still counts as use.
  // They sit on the document, above React's own: heard on the body, the first
  // character typed into a controlled field made this hook draw the window
  // again before the field had stored it, and the character was lost.
  useLayoutEffect(() => {
    if (used) return undefined;
    const use = (event) => { if (bodyRef.current?.contains(event.target)) setUsed(true); };
    const kinds = ["input", "change", "click"];
    kinds.forEach((kind) => document.addEventListener(kind, use));
    return () => kinds.forEach((kind) => document.removeEventListener(kind, use));
  }, [used]);
  // In the commit that shows the question, so a quick Keep editing is not
  // followed by a late move of focus back to its own button.
  useLayoutEffect(() => { if (asking) keepRef.current?.focus(); }, [asking]);
  // The question goes by itself once nothing is left to ask about: the text
  // was saved, sent or deleted. Focus that was in it goes to the field it asked
  // about, or to the window's heading, never to the page behind.
  const settle = useCallback(() => {
    const body = bodyRef.current;
    if (!body) return;
    const out = sending(body);
    if (!out) setHeld(false);
    if (!questionRef.current || (!out && unsaved(body).length)) return;
    if (questionRef.current.contains(document.activeElement)) {
      focusWithin(body, askedAbout.current);
    }
    setAsking(false);
  }, [sending, unsaved]);
  // After every render of the window, and when a part of it changes on its own.
  useLayoutEffect(() => { if (asking || held) settle(); });
  const waiting = asking || held;
  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (!waiting || !body) return undefined;
    const later = () => { queueMicrotask(settle); };
    const observer = new MutationObserver(settle);
    observer.observe(body, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-unsaved", "data-sending", "data-save", "aria-busy"] });
    const kinds = ["input", "change", "reset"];
    kinds.forEach((kind) => document.addEventListener(kind, later));
    return () => {
      observer.disconnect();
      kinds.forEach((kind) => document.removeEventListener(kind, later));
    };
  }, [settle, waiting]);
  // True while a send holds the window; the line below says so.
  const hold = useCallback(() => {
    if (!sending(bodyRef.current)) return false;
    setHeld(true);
    return true;
  }, [sending]);
  const beforeClose = useCallback(() => {
    // "asked": the line or question below says why, so the dialog adds nothing.
    if (hold()) return "asked";
    const fields = unsaved(bodyRef.current);
    if (!fields.length) return true;
    askedAbout.current = fields[0];
    setAsking(true);
    return "asked";
  }, [hold, unsaved]);
  const question = held ? <SpokenMessage className="cwk-workspace__guard cwk-workspace__guard--dialog">{t("casework.workspace.stillSending")}</SpokenMessage>
    : asking ? <div ref={questionRef} className="cwk-workspace__guard cwk-workspace__guard--dialog" role="alert">
    <p>{t("casework.workspace.discardForm")}</p>
    <p className="cwk-workspace__guard-actions">
      <button ref={keepRef} type="button" className="cwk-btn cwk-btn--soft" onClick={() => {
        setAsking(false);
        focusWithin(bodyRef.current, unsaved(bodyRef.current)[0]);
      }}>{t("casework.workspace.keepEditing")}</button>
      <button type="button" className="cwk-btn cwk-btn--ghost cwk-btn--destructive" onClick={() => { dropTyped(bodyRef.current); onClose(); }}>{t("casework.workspace.discardAndClose")}</button>
    </p>
  </div> : null;
  return { dialog: { bodyRef, beforeClose: used ? beforeClose : null, closeBlocked: asking }, question, hold };
}
