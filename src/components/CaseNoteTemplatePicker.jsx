import { useId, useLayoutEffect, useRef, useState } from "react";
import { Button } from "./Button.jsx";
import {
  buildCaseHandoffDraft, caseNoteTemplateCopy, caseNoteTemplates, insertTemplateIntoDraft,
} from "../features/casework/noteTemplates.js";

export function CaseNoteTemplatePicker({ draft, onDraftChange, inputRef, maxLength, lang, pending, handoffContext, limitDescriptionId }) {
  const [open, setOpen] = useState(false);
  const [rejectedDraft, setRejectedDraft] = useState(null);
  const pickerRef = useRef(null);
  const triggerRef = useRef(null);
  const optionsId = useId();
  const limitId = useId();
  const copy = caseNoteTemplateCopy(lang);

  const insert = (text) => {
    const result = insertTemplateIntoDraft(draft, text, maxLength);
    if (!result.ok) {
      setRejectedDraft(draft);
      return;
    }
    setOpen(false);
    setRejectedDraft(null);
    onDraftChange(result.body);
    inputRef.current?.focus();
  };

  useLayoutEffect(() => {
    if (!open) return undefined;
    const picker = pickerRef.current;
    const dialog = picker.closest('[role="dialog"][aria-modal="true"]');
    const scope = dialog ?? picker;
    const dismiss = (event) => {
      if (event.key !== "Escape" || event.target.closest?.('[role="dialog"][aria-modal="true"]') !== dialog) return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      triggerRef.current?.focus();
    };
    scope.addEventListener("keydown", dismiss);
    return () => scope.removeEventListener("keydown", dismiss);
  }, [open]);

  return (
    <div className="case-note-templates" ref={pickerRef}>
      <div className="case-note-templates__bar">
        <Button variant="secondary" size="small" ref={triggerRef} type="button" pending={pending} aria-expanded={open}
          aria-controls={optionsId} aria-describedby={limitDescriptionId ?? limitId} onClick={() => setOpen(!open)}>{copy.insert}</Button>
        {!limitDescriptionId && <span id={limitId}>{copy.limit(maxLength)}</span>}
      </div>
      <ul className="case-note-templates__options" id={optionsId} hidden={!open}>
        {open && caseNoteTemplates(lang).map(({ id, label, text }) => (
          <li key={id}><Button variant="secondary" size="small" type="button" pending={pending} onClick={() => insert(text)}>{label}</Button></li>
        ))}
        {open && handoffContext && (
          <li><Button variant="secondary" size="small" type="button" pending={pending}
            onClick={() => insert(buildCaseHandoffDraft({ ...handoffContext, lang, isMemberVisible: handoffContext.isMemberVisible !== false }))}>{copy.handoff}</Button></li>
        )}
      </ul>
      {rejectedDraft === draft && <p className="case-note-templates__feedback" role="alert">{copy.tooLong(maxLength)}</p>}
    </div>
  );
}
