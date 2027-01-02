import { useEffect, useRef, useState } from "react";
import { Dialog } from "../../components/Dialog.jsx";
import { BusyButton } from "../../components/BusyControls.jsx";
import { FormAnswerReview } from "../../components/FormAnswerReview.jsx";
import { useLang } from "../../lib/LanguageContext.jsx";
import { isStepUpRequired } from "../../lib/sessionRestriction.js";
import { conversationItemCopy } from "./copy.js";
import "./conversationItems.css";

// Reuse the existing form renderer. No edit, approval or identity change is
// inferred by a message link, including when a steward opens a shared draft.
export function ConversationFormReader({ api, formId, onClose }) {
  const { lang, t } = useLang();
  const text = conversationItemCopy(lang);
  const [snapshot, setSnapshot] = useState(null);
  const [failure, setFailure] = useState(null);
  const [revision, setRevision] = useState(0);
  const [pending, setPending] = useState(false);
  // The opening is recorded once for each window, not at each of its rereads.
  const recorded = useRef(null);
  // What this window read last, so a reread asks for changed answers only.
  const held = useRef(null);
  const current = snapshot?.api === api && snapshot.formId === formId && snapshot.lang === lang ? snapshot.value : null;
  const failed = failure?.api === api && failure.formId === formId && failure.lang === lang;
  useEffect(() => {
    let active = true, epoch = 0;
    async function load() {
      const request = ++epoch;
      setPending(true);
      try {
        if (recorded.current?.api !== api || recorded.current.formId !== formId) {
          // Without an answer in time nothing is known to be written, so it reads as unrecorded.
          await api.recordFormOpening?.(formId)?.catch((error) => { throw Object.assign(error, { reason: isStepUpRequired(error) ? "stepUp" : error?.reason ?? "unrecorded" }); });
          recorded.current = { api, formId };
          held.current = null;
        }
        const value = await (held.current ? api.form(formId, lang, held.current) : api.form(formId, lang));
        if (value?.item?.id !== formId || !Array.isArray(value?.template?.steps)) throw new Error("Form unavailable");
        if (!active || request !== epoch) return;
        held.current = value.answersVersion ? value : null;
        setSnapshot({ api, formId, lang, value }); setFailure(null);
      } catch (error) {
        if (!active || request !== epoch) return;
        held.current = null;
        setSnapshot(null); setFailure({ api, formId, lang, reason: error?.reason ?? null });
      } finally { if (active && request === epoch) setPending(false); }
    }
    void load();
    const focused = () => { if (document.visibilityState !== "hidden") void load(); };
    const timer = window.setInterval(focused, 30_000);
    window.addEventListener("focus", focused);
    document.addEventListener("visibilitychange", focused);
    return () => { active = false; epoch += 1; window.clearInterval(timer); window.removeEventListener("focus", focused); document.removeEventListener("visibilitychange", focused); };
  }, [api, formId, lang, revision]);
  return <Dialog title={current?.item.title || text.form} onClose={onClose} wide>
    <div className="conversation-item-sheet">
      <p>{text.readOnlyForm}</p>
      {failed ? <p role="alert">{failure.reason === "stepUp" ? t("stepUp.notice") : failure.reason === "unrecorded" ? text.formUnrecorded : failure.reason === "refused" ? text.formRefused : failure.reason === "unionless" ? text.formUnionless : text.formUnavailable} {!["refused", "stepUp", "unionless"].includes(failure.reason) && <BusyButton type="button" className="outline-pill" pending={pending} onClick={() => setRevision((old) => old + 1)}>{text.retry}</BusyButton>}</p>
        : !current ? <p role="status">{text.loading}</p>
          : current.answersUnavailable ? <p role="status">{t("forms.sealedAnswersUnavailable")}</p>
            : <FormAnswerReview template={current.template} answers={current.answers} t={t} lead={false} />}
    </div>
  </Dialog>;
}
