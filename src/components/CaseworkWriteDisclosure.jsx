import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { useLang } from "../lib/LanguageContext.jsx";
import { useKeptNames } from "../lib/keptDrafts.jsx";
import { BusyRegion } from "./BusyControls.jsx";
import { saveTyped, useKeptRegion } from "./keptForms.jsx";
import "./caseworkWorkspace.css";
import SpokenMessage from "./SpokenMessage.jsx";

const NOT_TYPED = new Set(["hidden", "checkbox", "radio", "button", "submit", "reset", "image"]);

// The fields under `root` that hold input no save has taken yet. The case
// tools' forms are uncontrolled, so a field's default is what a save or a
// reset leaves behind: text and dates compare with it, a file field counts
// once a file is chosen, and a select inside a form counts once it leaves its
// default option. Switches that save on change and pickers outside a form are
// already saved, so they never count. A field React controls always matches
// its own default, so its form says whether it holds a change (data-unsaved).
// A form whose save was answered holds nothing unsaved any more, also while the
// page reads again before it clears the form (markSave).
export function unsavedFields(root) {
  if (!root) return [];
  return [...root.querySelectorAll("textarea, input, select")].filter((field) => {
    if (field.form?.dataset.save === "saved") return false;
    if (field.dataset.unsaved) return field.dataset.unsaved === "true";
    if (field.tagName === "SELECT") {
      if (!field.form) return false;
      const options = [...field.options];
      const defaults = options.filter((option) => option.defaultSelected);
      return defaults.length ? !defaults.some((option) => option.selected) : field.selectedIndex > 0;
    }
    if (field.type === "file") return Boolean(field.files?.length);
    if (field.tagName === "INPUT" && NOT_TYPED.has(field.type)) return false;
    return field.value !== field.defaultValue;
  });
}

// Where a form's own save is: "sending" until the write is answered, then
// "saved" while the page reads again before the form clears, or "refused" while
// it reads again after a refusal, and null once it is over. Only the words that
// were sent are saved: once others were typed the form is "typed" instead, so
// it counts as unsaved again and nothing clears it (savedAsSent).
const typing = new WeakMap();
export function markSave(form, state) {
  if (!form) return;
  if (!state || state === "sending") {
    typing.get(form)?.stop();
    typing.delete(form);
  }
  if (!state) { delete form.dataset.save; return; }
  if (state === "sending") {
    const typed = () => {
      typing.get(form).more = true;
      if (form.dataset.save === "saved") form.dataset.save = "typed";
    };
    form.addEventListener("input", typed);
    typing.set(form, { more: false, stop: () => form.removeEventListener("input", typed) });
  }
  form.dataset.save = state === "saved" && typing.get(form)?.more ? "typed" : state;
}
export const savedAsSent = (form) => form?.dataset.save === "saved";

// Saves a kept form that is empty again once it was saved. Words typed while it
// was sent stay in it.
export async function saveAndClear(form, work) {
  markSave(form, "sending");
  try {
    await saveTyped(form, work);
    markSave(form, "saved");
    if (savedAsSent(form)) form.reset();
  } finally { markSave(form, null); }
}

// Whether unsaved input under `root` is on its way to the server. Such a save
// can no longer be stopped, so nothing may offer to discard what it holds. A
// form that marks its save (markSave) says so itself; otherwise fields that are
// locked during a save (BusyControls.jsx) do, unless their form only waits for
// something else, a read or the save of another form (data-waits).
export function savingInput(root) {
  return unsavedFields(root).some((field) => {
    const { save, waits } = field.form?.dataset ?? {};
    return save ? save === "sending" : waits !== "true" && Boolean(field.closest("[data-busy-control][aria-busy='true']"));
  });
}

// For a control that drops the input under `ref`: `hold()` says whether a save
// of it is on its way, and `held` stays true until that save was answered, for
// the line that says so.
export function useSavingHold(ref) {
  const [held, setHeld] = useState(false);
  useLayoutEffect(() => {
    if (!held) return undefined;
    const look = () => { if (!savingInput(ref.current)) setHeld(false); };
    look();
    if (!ref.current) return undefined;
    const observer = new MutationObserver(look);
    observer.observe(ref.current, { subtree: true, childList: true, attributes: true, attributeFilter: ["aria-busy", "data-save", "data-unsaved"] });
    return () => observer.disconnect();
  });
  const hold = () => {
    const saving = savingInput(ref.current);
    setHeld(saving);
    return saving;
  };
  return { held, hold };
}

// One write form of the case tools, closed until its button is pressed.
// Closing a form that holds unsaved input asks
// first; nothing typed is dropped without the person saying so, and a form that
// is being saved stays open until the answer. onClose tells
// the caller the form is gone, so what it said about the dropped input (a
// too-short line) goes with it. `kept` ({ name, label }) keeps the words
// over a menu press (keptForms.jsx) and opens the form again with them;
// `startOpen` does the latter for a form that keeps its own state.
export function CaseworkWriteDisclosure({ label, subject = "", onClose = null, kept = null, startOpen = false, children }) {
  const { t } = useLang();
  const bodyId = useId();
  const trigger = useRef(null);
  const body = useRef(null);
  const keep = useRef(null);
  const waiting = useKeptNames(kept?.name ?? "\n").includes(kept?.name ?? "");
  const [open, setOpen] = useState(startOpen || waiting);
  const { gone, saving } = useKeptRegion(kept?.name ?? null, body, kept?.label ?? label);
  const [confirming, setConfirming] = useState(false);
  const { held, hold } = useSavingHold(body);
  // Closing is throwing away: also words changed after a save was refused.
  const close = () => { gone(); setOpen(false); onClose?.(); };
  useEffect(() => { if (confirming) keep.current?.focus(); }, [confirming]);
  const name = subject ? t("casework.workspace.formFor", { form: label, subject }) : undefined;
  return <div className="cwk-disclosure">
    <button ref={trigger} type="button" className="cwk-btn cwk-btn--ghost cwk-disclosure__trigger" aria-expanded={open} aria-controls={open ? bodyId : undefined} aria-label={name} onClick={() => {
      if (!open) setOpen(true);
      else if (hold()) setConfirming(false);
      else if (unsavedFields(body.current).length) setConfirming(true);
      else close();
    }}>{label}<span className="cwk-disclosure__mark" aria-hidden="true">{open ? "−" : "+"}</span></button>
    {open && <BusyRegion id={bodyId} ref={body} className="cwk-disclosure__body" role="group" aria-label={name || label} data-kept={kept?.name} pending={saving}>
      {held && <SpokenMessage className="cwk-workspace__guard">{t("casework.workspace.stillSaving")}</SpokenMessage>}
      {confirming && <div className="cwk-workspace__guard" role="alert">
        <p>{t("casework.workspace.discardForm")}</p>
        <p className="cwk-workspace__guard-actions">
          <button ref={keep} type="button" className="cwk-btn cwk-btn--soft" onClick={() => {
            setConfirming(false);
            const field = unsavedFields(body.current)[0];
            field?.focus();
            if (document.activeElement !== field) trigger.current?.focus();
          }}>{t("casework.workspace.keepEditing")}</button>
          <button type="button" className="cwk-btn cwk-btn--ghost cwk-btn--destructive" onClick={() => {
            setConfirming(false);
            if (!hold()) close();
            trigger.current?.focus();
          }}>{t("casework.workspace.discardAndClose")}</button>
        </p>
      </div>}
      {children}
    </BusyRegion>}
  </div>;
}
