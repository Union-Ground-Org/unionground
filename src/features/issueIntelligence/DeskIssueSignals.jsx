import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { captureViewError } from "../../lib/deferredObservability.js";
import { useLang } from "../../lib/LanguageContext.jsx";
import { withLoadDeadline } from "../../lib/loadDeadline.js";

const fetchPanel = () => withLoadDeadline(() => import("./IssueSignals.jsx")).then((module) => module.IssueSignalsStaffPanel);

// The Steward's desk fetches its issue panel after itself. The panel is a column
// of the desk's signals: their grid and sticky side want it as a direct child. So this
// draws the card while the panel is fetched or could not be, and then the panel with
// nothing around it (components/lazyPanel.jsx keeps a wrapper after a retry).
export function DeskIssueSignals({ issueSignals, ...props }) {
  const { t } = useLang();
  const [Panel, setPanel] = useState(null);
  const [failures, setFailures] = useState(0);
  const [asking, setAsking] = useState(true);
  const card = useRef(null);
  // Where the card stood when somebody pressed Try again: focus goes on to what follows it.
  const pressed = useRef(null);
  // The panel shows nothing without a session; neither does its card.
  const reads = Boolean(issueSignals?.client || issueSignals?.session?.access_token);
  useEffect(() => {
    if (!reads || !asking) return undefined;
    let current = true;
    fetchPanel().then((panel) => { if (current) setPanel(() => panel); }, (error) => {
      if (!current) return;
      captureViewError(error);
      setFailures((count) => count + 1);
      setAsking(false);
    });
    return () => { current = false; };
  }, [reads, asking]);
  // Until the panel is there, a press or a key anywhere else means that the person has gone on.
  useEffect(() => {
    if (!asking || Panel || !pressed.current) return undefined;
    const leave = (event) => { if (!card.current?.contains(event.target)) pressed.current = null; };
    document.addEventListener("pointerdown", leave, true);
    document.addEventListener("keydown", leave, true);
    return () => {
      document.removeEventListener("pointerdown", leave, true);
      document.removeEventListener("keydown", leave, true);
    };
  }, [asking, Panel]);
  useLayoutEffect(() => {
    const place = pressed.current;
    if (!Panel || !place) return;
    pressed.current = null;
    const shown = place.host.children[place.at];
    if (!shown || (document.activeElement && document.activeElement !== document.body)) return;
    shown.setAttribute("tabindex", "-1");
    shown.focus({ preventScroll: true });
  }, [Panel]);
  if (!reads) return null;
  if (Panel) return <Panel issueSignals={issueSignals} {...props} />;
  function again() {
    const node = card.current;
    pressed.current = { host: node.parentElement, at: [...node.parentElement.children].indexOf(node) };
    setAsking(true);
    node.focus({ preventScroll: true });
  }
  return <section ref={card} tabIndex={-1} className="issue-panel" aria-busy={asking || undefined}>
    {asking ? <p role="status">{t("pager.loading")}</p> : <p className="panel-load-failed" role="alert">{t("app.shellPartLoadFailed")}{" "}
      <button type="button" className="dialog-secondary" onClick={again}>{t("app.tryAgain")}</button>
      {/* A request that hangs is never sent twice on one page; a new tab asks afresh. */}
      {failures > 1 && <>{" "}{t("app.panelKeepDraft")}{" "}
        <a href={window.location.href} target="_blank" rel="noopener noreferrer" onClick={(event) => event.stopPropagation()}>{t("app.panelNewTab")}</a></>}
    </p>}
  </section>;
}
