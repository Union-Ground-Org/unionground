// Build or edit
// a decision guide before it is attached to a notice, poll or survey. The
// author fills in plain lines; decisions have two named answers, each with its
// own steps. Nothing is attached until every problem is fixed, and the list
// says what to fix and which paths hold it (visible-control honesty). Preview
// shows exactly what members will read. Closing without attaching hands the
// work back to the attach panel, which keeps it.
import { useEffect, useRef, useState } from "react";
import { BusyButton } from "../../components/BusyControls.jsx";
import { Dialog } from "../../components/Dialog.jsx";
import {
  DECISION_GUIDE_LIMITS, countGuideSteps, guideStepsAt, guideWithStepsAt, newDecisionGuide, newGuideDecision,
} from "../../lib/decisionGuide.js";
import { branchNeedsFix, canNestDecision, decisionGuideProblems, normalizeDecisionGuide } from "../../lib/decisionGuideProblems.js";
import { useLang } from "../../lib/LanguageContext.jsx";
import { DecisionGuideReader } from "./DecisionGuideView.jsx";
import "./decisionGuide.css";
import SpokenMessage from "../../components/SpokenMessage.jsx";

const limits = { nodes: DECISION_GUIDE_LIMITS.nodes, depth: DECISION_GUIDE_LIMITS.depth, label: DECISION_GUIDE_LIMITS.label };
const blank = (value) => !value.trim();

// onClose(guide) receives the guide as it stands, so the panel can keep it.
export function DecisionGuideEditor({ initial, onSave, onClose, returnFocusRef }) {
  const { t } = useLang();
  const [guide, setGuide] = useState(() => initial ?? newDecisionGuide());
  const [path, setPath] = useState([]);
  const [checked, setChecked] = useState(false);
  const [preview, setPreview] = useState(false);
  const [removed, setRemoved] = useState(null);
  const problemsRef = useRef(null);
  const listHeadingRef = useRef(null);
  const listRef = useRef(null);
  const undoRef = useRef(null);
  // Where keyboard focus goes after the list changes under the pressed
  // control: the new or restored line, a moved item's same control, or Undo.
  const focusNext = useRef(null);
  const guideRef = useRef(guide);
  guideRef.current = guide;
  const steps = guideStepsAt(guide, path);
  const problems = decisionGuideProblems(guide);
  const total = countGuideSteps(guide.steps);
  const full = total >= DECISION_GUIDE_LIMITS.nodes;
  const nestedProblems = checked && guide.steps.some((step) => step.type === "decision" && step.branches.some(branchNeedsFix));

  useEffect(() => {
    const target = focusNext.current;
    if (!target) return;
    focusNext.current = null;
    if (target === "undo") { undoRef.current?.focus(); return; }
    const item = listRef.current?.querySelector(`[data-guide-index="${target.index}"]`);
    (item?.querySelector(`[data-guide-control="${target.control}"]`) ?? item?.querySelector("input"))?.focus();
  });

  const setSteps = (next) => setGuide((current) => guideWithStepsAt(current, path, next));
  const setField = (field) => (event) => setGuide((current) => ({ ...current, [field]: event.target.value }));
  const updateStep = (index, change) => setSteps(steps.map((step, at) => (at === index ? change(step) : step)));
  const add = (step) => {
    setRemoved(null);
    focusNext.current = { index: steps.length, control: "label" };
    setSteps([...steps, step]);
  };
  const move = (index, by) => {
    const next = [...steps];
    const [taken] = next.splice(index, 1);
    next.splice(index + by, 0, taken);
    setRemoved(null);
    focusNext.current = { index: index + by, control: by < 0 ? "moveUp" : "moveDown" };
    setSteps(next);
  };
  const remove = (index) => {
    setRemoved({ path, index, step: steps[index] });
    focusNext.current = "undo";
    setSteps(steps.filter((_, at) => at !== index));
  };
  const undo = () => {
    if (!removed) return;
    setGuide((current) => {
      const list = guideStepsAt(current, removed.path);
      return guideWithStepsAt(current, removed.path, [...list.slice(0, removed.index), removed.step, ...list.slice(removed.index)]);
    });
    setPath(removed.path);
    focusNext.current = { index: removed.index, control: "label" };
    setRemoved(null);
  };
  const goTo = (nextPath) => {
    setRemoved(null);
    setPath(nextPath);
    queueMicrotask(() => listHeadingRef.current?.focus());
  };
  const branchLabel = path.length
    ? (() => {
      const parentPath = path.slice(0, -1);
      const [index, branch] = path.at(-1);
      return guideStepsAt(guide, parentPath)[index].branches[branch].label;
    })()
    : null;
  // After a first Attach press, an empty line says so on its own field.
  const invalid = (value) => (checked && blank(value) ? { "aria-invalid": true } : {});

  // The editor opens inside the host's own form (a notice composer, a poll
  // or survey editor) and the Dialog is not portaled, so it must not be a
  // form itself, and Enter in one of its fields must not post the host.
  function save() {
    setChecked(true);
    if (problems.length) {
      queueMicrotask(() => problemsRef.current?.focus());
      return;
    }
    onSave(normalizeDecisionGuide(guide));
  }

  return <Dialog eyebrow={t("decisionGuide.eyebrow")} title={t("decisionGuide.editorTitle")} onClose={() => onClose(guideRef.current)} size="detail" returnFocusRef={returnFocusRef}>
    <div className="decision-guide-editor cwk-form" onKeyDown={(event) => {
      if (event.key === "Enter" && event.target instanceof HTMLInputElement) event.preventDefault();
    }}>
      <p className="cwk-card__note">{t("decisionGuide.limits", limits)}</p>
      <label className="cwk-form__label">{t("decisionGuide.titleLabel")}
        <input value={guide.title} onChange={setField("title")} maxLength={DECISION_GUIDE_LIMITS.label} autoFocus {...invalid(guide.title)} />
      </label>
      <label className="cwk-form__label">{t("decisionGuide.startLabel")}
        <input value={guide.start} onChange={setField("start")} maxLength={DECISION_GUIDE_LIMITS.label} {...invalid(guide.start)} />
      </label>

      <fieldset className="decision-guide-editor__steps">
        <legend><h3 tabIndex={-1} ref={listHeadingRef}>{branchLabel === null ? t("decisionGuide.stepsHeading") : t("decisionGuide.branchStepsHeading", { label: branchLabel })}</h3></legend>
        {path.length > 0 && <button type="button" className="cwk-btn cwk-btn--ghost" onClick={() => goTo(path.slice(0, -1))}>{t("decisionGuide.upLevel")}</button>}
        {steps.length === 0 && <p className="cwk-empty">{t("decisionGuide.empty")}</p>}
        <ol className="decision-guide-editor__list" ref={listRef}>
          {steps.map((step, index) => {
            const decision = step.type === "decision";
            const count = index + 1;
            const label = decision ? t("decisionGuide.decisionLabel", { count }) : t("decisionGuide.stepLabel", { count });
            return <li key={`${path.map((part) => part.join(".")).join("/")}:${index}`} data-guide-index={index}
              className={`decision-guide-editor__item${decision ? " decision-guide-editor__item--decision" : ""}`}>
              <label className="cwk-form__label">{label}
                <input data-guide-control="label" value={step.label} maxLength={DECISION_GUIDE_LIMITS.label} {...invalid(step.label)}
                  onChange={(event) => updateStep(index, (current) => ({ ...current, label: event.target.value }))} />
              </label>
              {decision && <div className="decision-guide-editor__answers">
                {step.branches.map((branch, branchIndex) => {
                  const fix = checked && branchNeedsFix(branch);
                  const branchCount = countGuideSteps(branch.steps);
                  return <div key={branchIndex} className="decision-guide-editor__answer">
                    <label className="cwk-form__label">{t(branchIndex === 0 ? "decisionGuide.firstChoice" : "decisionGuide.secondChoice")}
                      <input value={branch.label} maxLength={DECISION_GUIDE_LIMITS.label} {...invalid(branch.label)} onChange={(event) => updateStep(index, (current) => ({
                        ...current, branches: current.branches.map((item, at) => (at === branchIndex ? { ...item, label: event.target.value } : item)),
                      }))} />
                    </label>
                    <button type="button" className={`cwk-btn cwk-btn--ghost decision-guide-editor__branch${fix ? " decision-guide-editor__branch--fix" : ""}`} onClick={() => goTo([...path, [index, branchIndex]])}>
                      {t("decisionGuide.openBranch", { label: branch.label.trim() || t(branchIndex === 0 ? "decisionGuide.firstChoice" : "decisionGuide.secondChoice") })}
                      {` · ${t(branchCount === 1 ? "decisionGuide.attachedCountOne" : "decisionGuide.attachedCount", { count: branchCount })}`}
                      {fix && ` · ${t("decisionGuide.needsFix")}`}
                    </button>
                  </div>;
                })}
              </div>}
              <div className="decision-guide-editor__row-actions">
                {index > 0 && <button type="button" data-guide-control="moveUp" className="cwk-btn cwk-btn--ghost" aria-label={t(decision ? "decisionGuide.moveUpDecisionNamed" : "decisionGuide.moveUpNamed", { count })}
                  onClick={() => move(index, -1)}>{t("decisionGuide.moveUp")}</button>}
                {index < steps.length - 1 && <button type="button" data-guide-control="moveDown" className="cwk-btn cwk-btn--ghost" aria-label={t(decision ? "decisionGuide.moveDownDecisionNamed" : "decisionGuide.moveDownNamed", { count })}
                  onClick={() => move(index, 1)}>{t("decisionGuide.moveDown")}</button>}
                <button type="button" className="cwk-btn cwk-btn--ghost cwk-btn--destructive" aria-label={t(decision ? "decisionGuide.removeDecisionNamed" : "decisionGuide.removeStepNamed", { count })}
                  onClick={() => remove(index)}>{t("decisionGuide.removeStep")}</button>
              </div>
            </li>;
          })}
        </ol>
        {removed && <SpokenMessage as="div" className="decision-guide-editor__undo">
          <span>{t(removed.step.type === "decision" ? "decisionGuide.removedDecision" : "decisionGuide.removedStep")}</span>
          <button ref={undoRef} type="button" className="cwk-btn cwk-btn--ghost" onClick={undo}>{t("decisionGuide.undo")}</button>
        </SpokenMessage>}
        <div className="decision-guide-editor__add">
          <BusyButton type="button" className="cwk-btn cwk-btn--ghost" disabled={full} disabledReason={t("decisionGuide.fix.tooMany", limits)}
            onClick={() => add({ type: "action", label: "" })}>{t("decisionGuide.addStep")}</BusyButton>
          <BusyButton type="button" className="cwk-btn cwk-btn--ghost" disabled={full || !canNestDecision(path.length)}
            disabledReason={t(full ? "decisionGuide.fix.tooMany" : "decisionGuide.fix.tooDeep", limits)}
            onClick={() => add(newGuideDecision(t("decisionGuide.defaultYes"), t("decisionGuide.defaultNo")))}>{t("decisionGuide.addDecision")}</BusyButton>
        </div>
      </fieldset>

      <label className="cwk-form__label">{t("decisionGuide.finishLabel")}
        <input value={guide.finish} onChange={setField("finish")} maxLength={DECISION_GUIDE_LIMITS.label} {...invalid(guide.finish)} />
      </label>

      {checked && problems.length > 0 && <div className="decision-guide-editor__problems" role="alert" tabIndex={-1} ref={problemsRef}>
        <p>{t("decisionGuide.fixHeading")}</p>
        <ul>{problems.map((code) => <li key={code}>{t(`decisionGuide.fix.${code}`, limits)}</li>)}</ul>
        {nestedProblems && <p className="decision-guide-editor__where">{t("decisionGuide.fix.where")}</p>}
      </div>}

      <div className="decision-guide-editor__footer">
        <BusyButton type="button" className="cwk-btn cwk-btn--ghost" aria-expanded={preview} disabled={problems.length > 0}
          disabledReason={`${t("decisionGuide.fixHeading")} ${problems.map((code) => t(`decisionGuide.fix.${code}`, limits)).join(" ")}`}
          onClick={() => setPreview((open) => !open)}>{t("decisionGuide.preview")}</BusyButton>
        <button type="button" className="cwk-btn cwk-btn--green" onClick={save}>{t("decisionGuide.save")}</button>
        <button type="button" className="cwk-btn cwk-btn--ghost" onClick={() => onClose(guideRef.current)}>{t("decisionGuide.closeEditor")}</button>
      </div>
      <p className="cwk-card__note">{t("decisionGuide.closeKeeps")}</p>
      {preview && problems.length === 0 && <section className="decision-guide-editor__preview" aria-label={t("decisionGuide.preview")}>
        <h3>{normalizeDecisionGuide(guide).title}</h3>
        <DecisionGuideReader guide={normalizeDecisionGuide(guide)} />
      </section>}
    </div>
  </Dialog>;
}
