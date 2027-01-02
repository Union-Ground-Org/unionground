// A decision
// guide read two ways, the owner's A+B pick and option 1C.
// Timeline shows the whole flow; Guided walks one path. Both are read
// only: nothing here answers a poll or survey or sends a reply, and the host
// keeps its own unsubmitted answer mounted underneath.
import { useId, useRef, useState } from "react";
import { Dialog } from "../../components/Dialog.jsx";
import {
  advanceGuideWalkthrough, backGuideWalkthrough, readDecisionGuide, startGuideWalkthrough,
} from "../../lib/decisionGuide.js";
import { useLang } from "../../lib/LanguageContext.jsx";
import "./decisionGuide.css";

// Ordered lists carry each step's place for assistive technology; a
// visible running number would mislead across branches a member never takes.
function TimelineSteps({ steps, t }) {
  return <ol className="decision-guide__list">
    {steps.map((step, index) => {
      if (step.type !== "decision") {
        return <li key={index} className="decision-guide__node">
          <span className="decision-guide__marker" aria-hidden="true" />
          <span className="decision-guide__label">{step.label}</span>
        </li>;
      }
      return <li key={index} className="decision-guide__node decision-guide__node--decision">
        <span className="decision-guide__marker decision-guide__marker--decision" aria-hidden="true" />
        <span className="decision-guide__number">{t("decisionGuide.decision")}</span>
        <span className="decision-guide__label">{step.label}</span>
        <ul className="decision-guide__branches">
          {step.branches.map((branch, branchIndex) => <li key={branchIndex} className="decision-guide__branch">
            <span className="decision-guide__branch-label">{t("decisionGuide.branch", { label: branch.label })}</span>
            <TimelineSteps steps={branch.steps} t={t} />
          </li>)}
        </ul>
        {/* Both paths come back together: what follows is for everyone. */}
        <p className="decision-guide__rejoin">{t("decisionGuide.rejoin")}</p>
      </li>;
    })}
  </ol>;
}

function DecisionGuideTimeline({ guide }) {
  const { t } = useLang();
  return <div className="decision-guide__timeline">
    <p className="decision-guide__end"><span className="decision-guide__end-tag">{t("decisionGuide.start")}</span> {guide.start}</p>
    <TimelineSteps steps={guide.steps} t={t} />
    <p className="decision-guide__end"><span className="decision-guide__end-tag">{t("decisionGuide.finish")}</span> {guide.finish}</p>
  </div>;
}

function DecisionGuideWalk({ guide }) {
  const { t } = useLang();
  const [walk, setWalk] = useState(() => startGuideWalkthrough(guide));
  const headingRef = useRef(null);
  const node = walk.current;
  const move = (next) => {
    setWalk(next);
    // Keep the reader's place: focus follows the new step for keyboard and
    // screen reader users.
    queueMicrotask(() => headingRef.current?.focus());
  };
  const kind = node?.type === "start" ? t("decisionGuide.start") : node?.type === "finish" ? t("decisionGuide.finish")
    : node?.type === "decision" ? t("decisionGuide.decision") : t("decisionGuide.stepOf", { count: walk.previous.length });
  return <div className="decision-guide__walk">
    <div className="decision-guide__card" aria-live="polite">
      <p className="decision-guide__kind">{kind}</p>
      <h3 className="decision-guide__current" tabIndex={-1} ref={headingRef}>{node?.label}</h3>
      {node?.type === "decision" && <p className="decision-guide__prompt">{t("decisionGuide.choose")}</p>}
      {node?.type === "finish" && <p className="decision-guide__prompt">{t("decisionGuide.done")}</p>}
    </div>
    <div className="decision-guide__actions">
      {node?.type === "decision"
        ? node.branches.map((branch, index) => <button key={index} type="button" className="cwk-btn cwk-btn--green" onClick={() => move(advanceGuideWalkthrough(walk, index))}>{branch.label}</button>)
        : node && node.type !== "finish" && <button type="button" className="cwk-btn cwk-btn--green" onClick={() => move(advanceGuideWalkthrough(walk))}>{t("decisionGuide.next")}</button>}
      {walk.previous.length > 0 && <button type="button" className="cwk-btn cwk-btn--ghost" onClick={() => move(backGuideWalkthrough(walk))}>{t("decisionGuide.back")}</button>}
      {walk.previous.length > 0 && <button type="button" className="cwk-btn cwk-btn--ghost" onClick={() => move(startGuideWalkthrough(guide))}>{t("decisionGuide.restart")}</button>}
    </div>
  </div>;
}

/** Timeline and Guided over one guide, with a tab for each. */
export function DecisionGuideReader({ guide, initialView = "timeline" }) {
  const { t } = useLang();
  const id = useId();
  const [view, setView] = useState(initialView);
  const tabs = [["timeline", "decisionGuide.timeline"], ["guided", "decisionGuide.guided"]];
  // A complete tab pattern (tests/aria-tab-sweep.test.js): roving tabindex,
  // Arrow keys move and choose, Home and End jump to the first and last tab.
  const select = (event, index) => {
    const moves = { ArrowRight: index + 1, ArrowLeft: index + tabs.length - 1, Home: 0, End: tabs.length - 1 };
    if (!(event.key in moves)) return;
    event.preventDefault();
    const next = tabs[moves[event.key] % tabs.length][0];
    setView(next);
    document.getElementById(`${id}-${next}`)?.focus();
  };
  return <div className="decision-guide">
    <p className="decision-guide__note">{t("decisionGuide.readOnly")}</p>
    <div className="decision-guide__tabs" role="tablist" aria-label={t("decisionGuide.views")}>
      {tabs.map(([value, label], index) => <button key={value} id={`${id}-${value}`} type="button" role="tab"
        aria-selected={view === value} aria-controls={`${id}-${value}-panel`} tabIndex={view === value ? 0 : -1}
        className="decision-guide__tab" onClick={() => setView(value)} onKeyDown={(event) => select(event, index)}>{t(label)}</button>)}
    </div>
    <div id={`${id}-timeline-panel`} role="tabpanel" aria-labelledby={`${id}-timeline`} hidden={view !== "timeline"}>
      {view === "timeline" && <DecisionGuideTimeline guide={guide} />}
    </div>
    <div id={`${id}-guided-panel`} role="tabpanel" aria-labelledby={`${id}-guided`} hidden={view !== "guided"}>
      {view === "guided" && <DecisionGuideWalk guide={guide} />}
    </div>
  </div>;
}

/**
 * The reader in a dialog. returnLabel names what closing returns to (the
 * notice, poll or survey); the Dialog hands focus back to the opener.
 */
export function DecisionGuideDialog({ guide, onClose, returnLabel = "decisionGuide.returnTo", returnFocusRef }) {
  const { t } = useLang();
  const valid = readDecisionGuide(guide);
  return <Dialog eyebrow={t("decisionGuide.eyebrow")} title={valid ? valid.title : t("decisionGuide.eyebrow")} onClose={onClose} size="detail" returnFocusRef={returnFocusRef}>
    {valid ? <DecisionGuideReader guide={valid} /> : <p role="alert">{t("decisionGuide.invalid")}</p>}
    <div className="decision-guide__close">
      <button type="button" className="cwk-btn cwk-btn--ghost" onClick={onClose}>{t(returnLabel)}</button>
    </div>
  </Dialog>;
}

/** The member's entry point: a button that opens the guide, never an answer. */
export function DecisionGuideOpener({ guide, returnLabel, className = "cwk-btn cwk-btn--ghost" }) {
  const { t } = useLang();
  const [open, setOpen] = useState(false);
  const buttonRef = useRef(null);
  const valid = readDecisionGuide(guide);
  if (!valid) return null;
  return <>
    <button ref={buttonRef} type="button" className={`decision-guide__opener ${className}`} aria-haspopup="dialog"
      aria-label={t("decisionGuide.openNamed", { title: valid.title })} onClick={() => setOpen(true)}>
      {t("decisionGuide.open")}
    </button>
    {open && <DecisionGuideDialog guide={valid} returnLabel={returnLabel} returnFocusRef={buttonRef} onClose={() => setOpen(false)} />}
  </>;
}

