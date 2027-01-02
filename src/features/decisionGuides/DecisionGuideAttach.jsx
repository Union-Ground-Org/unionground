// The optional
// guide inside a notice composer or a poll or survey editor. The author adds,
// previews, edits or removes it; the host sends it with its own save or post,
// under its own audience and author rules. A published guide is shown read
// only (the database freezes it, migration 20261218170200).
import { useMemo, useRef, useState } from "react";
import { countGuideSteps, newDecisionGuide, readDecisionGuide } from "../../lib/decisionGuide.js";
import { useLang } from "../../lib/LanguageContext.jsx";
import { DecisionGuideDialog } from "./DecisionGuideView.jsx";
import { DecisionGuideEditor } from "./DecisionGuideEditor.jsx";
import "./decisionGuide.css";

const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);

// lockedNote: the host holds the guide as it is for now (a notice whose last
// try may already be posted); it reads like a published guide with that note.
export function DecisionGuideAttach({ guide, onChange, frozen: published = false, lockedNote = null, disabled = false, hint = "decisionGuide.attachHint" }) {
  const frozen = published || Boolean(lockedNote);
  const { t } = useLang();
  const [editing, setEditing] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  // Work the author closed the editor on without attaching:
  // kept beside the guide it started from, and offered again until it is
  // attached or discarded. Once the host's guide changes (it was sent, or
  // removed), the kept work no longer applies and is not offered.
  const [kept, setKept] = useState(null);
  const previewRef = useRef(null);
  const addRef = useRef(null);
  const continueRef = useRef(null);
  // After the editor closes, focus lands on whichever of these now exists:
  // Continue when work was kept, else Preview once a guide is attached, Add while none is.
  const returnFocusRef = useMemo(() => ({ get current() { return continueRef.current ?? previewRef.current ?? addRef.current; } }), []);
  const attached = guide ? readDecisionGuide(guide) : null;
  const unfinished = !frozen && kept && kept.base === guide ? kept.guide : null;
  const count = attached ? countGuideSteps(attached.steps) : 0;
  const keptNote = unfinished && <div className="decision-guide-attach__kept" role="status">
    <p>{t("decisionGuide.unfinished")}</p>
    <div className="decision-guide-attach__actions">
      <button ref={continueRef} type="button" className="cwk-btn cwk-btn--ghost" onClick={() => setEditing(true)}>{t("decisionGuide.continue")}</button>
      <button type="button" className="cwk-btn cwk-btn--ghost cwk-btn--destructive" onClick={() => {
        setKept(null);
        queueMicrotask(() => (previewRef.current ?? addRef.current)?.focus());
      }}>{t("decisionGuide.discard")}</button>
    </div>
  </div>;
  return <fieldset className="decision-guide-attach" disabled={disabled}>
    <legend>{t("decisionGuide.attachHeading")}</legend>
    <p className="cwk-card__note">{t(hint)}</p>
    {attached ? <div className="decision-guide-attach__summary">
      <p><b>{t("decisionGuide.attached", { title: attached.title })}</b> · {t(count === 1 ? "decisionGuide.attachedCountOne" : "decisionGuide.attachedCount", { count })}</p>
      {frozen && <p className="cwk-card__note">{t(lockedNote ?? "decisionGuide.frozen")}</p>}
      <div className="decision-guide-attach__actions">
        <button ref={previewRef} type="button" className="cwk-btn cwk-btn--ghost" onClick={() => setPreviewing(true)}>{t("decisionGuide.preview")}</button>
        {!frozen && !unfinished && <button type="button" className="cwk-btn cwk-btn--ghost" onClick={() => setEditing(true)}>{t("decisionGuide.edit")}</button>}
        {!frozen && <button type="button" className="cwk-btn cwk-btn--ghost cwk-btn--destructive" aria-label={t("decisionGuide.removeNamed", { title: attached.title })}
          onClick={() => onChange(null)}>{t("decisionGuide.remove")}</button>}
      </div>
      {keptNote}
    </div> : guide ? <div role="alert">
      <p>{t("decisionGuide.invalid")}</p>
      {!frozen && <button type="button" className="cwk-btn cwk-btn--ghost cwk-btn--destructive" onClick={() => onChange(null)}>{t("decisionGuide.remove")}</button>}
    </div> : lockedNote ? <p className="cwk-card__note">{t(lockedNote)}</p> : !frozen && (keptNote
      || <button ref={addRef} type="button" className="cwk-btn cwk-btn--ghost" onClick={() => setEditing(true)}>{t("decisionGuide.attach")}</button>)}
    {editing && <DecisionGuideEditor initial={unfinished ?? attached} returnFocusRef={returnFocusRef}
      onClose={(work) => {
        setEditing(false);
        setKept(same(work, attached ?? newDecisionGuide()) ? null : { base: guide, guide: work });
      }}
      onSave={(next) => {
        setEditing(false);
        setKept(null);
        onChange(next);
      }} />}
    {previewing && attached && <DecisionGuideDialog guide={attached} returnLabel="decisionGuide.closePreview" returnFocusRef={previewRef} onClose={() => setPreviewing(false)} />}
  </fieldset>;
}
