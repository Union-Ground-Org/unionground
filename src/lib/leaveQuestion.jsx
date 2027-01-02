import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ConfirmActionDialog } from "../components/ConfirmActionDialog.jsx";
import { useLang } from "./LanguageContext.jsx";

// The one question before unsaved work is lost: the app's own dialog,
// naming everything the move would end. `labels` are ready phrases, a quoted
// title or "your new event", and a yes answers for those only. Render
// `question`; `ask` opens it, `settle` lets the waiting move go because
// nothing is unsaved any more. `effect` replaces the sentence on typed text
// where something else is lost, a chosen file for one.
/** @param {{effect?: string}} [options] */
export function useLeaveQuestion({ effect } = {}) {
  const { t: words } = useLang();
  const t = (/** @type {string} */ key, /** @type {any} */ values = undefined) => (key === "leave.effect" && effect) || words(key, values);
  const [asking, setAsking] = useState(/** @type {{labels:string[],go:()=>void,stay:()=>void}|null} */ (null));
  const latest = useRef(asking);
  latest.current = asking;
  // The screen went away with its question: whoever waits gets a "no".
  useEffect(() => () => latest.current?.stay(), []);
  const close = () => {
    const was = latest.current;
    latest.current = null;
    setAsking(null);
    return was;
  };
  /** @param {string[]} labels @param {()=>unknown} go @param {()=>void} [stay] */
  const ask = (labels, go, stay = () => {}) => {
    // Back pressed while the question is open asks a new one: the press that
    // was waiting on the first gets a "no", so its control works again.
    latest.current?.stay();
    latest.current = { labels, go, stay };
    setAsking(latest.current);
  };
  return {
    ask, asking, settle: () => close()?.go(),
    question: asking && createPortal(<div className="leave-question"><ConfirmActionDialog destructive eyebrow={t("leave.eyebrow")}
      title={t("leave.title", { list: [...new Set(asking.labels)].join(t("leave.and")) })}
      effects={[t("leave.effect"), t("leave.keeps")]} confirmLabel={t("leave.discard")}
      onConfirm={() => close()?.go()} onClose={() => close()?.stay()} /></div>,
    // Above every other window (.leave-question in components/Dialog.css; the
    // task window's layer is higher than a dialog's), inside the app's theme.
    document.querySelector(".sg-app") ?? document.body),
  };
}
