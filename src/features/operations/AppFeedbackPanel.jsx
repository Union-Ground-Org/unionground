import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { MessageSquare } from "lucide-react";
import { BusyButton } from "../../components/BusyControls.jsx";
import { useLang } from "../../lib/LanguageContext.jsx";
import { formatEasternInstant } from "../../lib/easternTime.js"; // fixed-zone: the platform owner's Operations panel
import { createOperatorFeedbackApi } from "./appFeedback.js";
import { useFeedbackOwner } from "../appFeedback/useFeedbackOwner.js";
import "./app-feedback.css";
import SpokenMessage from "../../components/SpokenMessage.jsx";

// One bounded page at a time. A failed or refused read clears the previous
// page; a failed mark keeps the row new. No text is saved in browser storage.
export function AppFeedbackPanel({ client, login, userId }) {
  const { t, lang } = useLang();
  const owner = useFeedbackOwner(client, userId, login, "operator");
  const api = useMemo(() => createOperatorFeedbackApi(owner), [owner]);
  const [answer, setAnswer] = useState({ state: "loading" });
  const [releasedApi, setReleasedApi] = useState(null);
  const [busy, setBusy] = useState(false);
  const [marking, setMarking] = useState(null);
  const [markError, setMarkError] = useState(false);
  const sequence = useRef(0);
  const markSequence = useRef(0);
  const mounted = useRef(false);
  const cursor = useRef(null);
  const shell = useRef(null);
  const loadFocus = useRef(null);

  const load = useCallback(async (before = null) => {
    const focused = document.activeElement;
    loadFocus.current = shell.current?.contains(focused)
      ? focused.dataset.feedbackAction ?? "newest" : null;
    const request = ++sequence.current;
    markSequence.current += 1;
    cursor.current = before;
    setBusy(true);
    setMarking(null);
    setMarkError(false);
    setAnswer({ state: "loading" });
    const next = await api.read(before);
    if (!mounted.current || request !== sequence.current) return;
    if (["ready", "empty"].includes(next.state)) setReleasedApi(api);
    else if (next.state === "off") setReleasedApi(null);
    setAnswer(next);
    setBusy(false);
  }, [api]);

  useEffect(() => {
    mounted.current = true;
    void load();
    return () => { mounted.current = false; sequence.current += 1; markSequence.current += 1; loadFocus.current = null; };
  }, [load]);

  useLayoutEffect(() => {
    const panel = shell.current;
    if (!panel || !loadFocus.current) return;
    const active = document.activeElement;
    // Respect a person who moved focus away while the request was pending.
    if (active !== document.body && active !== panel) {
      if (!busy) loadFocus.current = null;
      return;
    }
    const target = busy ? panel
      : panel.querySelector(`[data-feedback-action="${loadFocus.current}"]`)
        ?? panel.querySelector('[data-feedback-action="retry"]')
        ?? panel.querySelector('[data-feedback-action="newest"]');
    target?.focus({ preventScroll: true });
    if (!busy) loadFocus.current = null;
  }, [answer, busy]);

  const markRead = async (id) => {
    const request = ++markSequence.current;
    setMarking(id);
    setMarkError(false);
    const result = await api.markRead(id);
    if (!mounted.current || request !== markSequence.current) return;
    setMarking(null);
    if (result.ok) setAnswer((current) => ({ ...current, rows: current.rows.map((row) => row.id === id ? { ...row, readAt: result.readAt } : row) }));
    else if (result.reason === "refused" || result.reason === "unavailable") setAnswer({ state: result.reason });
    else setMarkError(true);
  };

  // Hidden until the switch is on, including during its initial read.
  if (releasedApi !== api || answer.state === "off") return null;
  const ready = ["ready", "empty"].includes(answer.state);
  const when = (value) => formatEasternInstant(value, lang); // fixed-zone: the platform owner's Operations panel is exempt from group clocks
  return (
    <article ref={shell} id="admin-app-feedback" className="plane-card xus-card role-section-target" tabIndex="-1" aria-labelledby="admin-app-feedback-title" aria-busy={busy}>
      <header className="xus-cardhead">
        <span className="xus-glyph" aria-hidden="true"><MessageSquare size={18} /></span>
        <div className="xus-cardhead__copy">
          <h3 id="admin-app-feedback-title" className="xus-cardttl">{t("operations.appFeedback.title")}</h3>
          <p className="xus-cardsub">{t("operations.appFeedback.sub")}</p>
        </div>
      </header>
      <div className="xus-cardbody">
        <BusyButton className="xus-btn" data-feedback-action="newest" pending={busy} onClick={() => void load()}>{t("operations.appFeedback.newest")}</BusyButton>
        {busy && <p className="xus-note" role="status">{t("operations.appFeedback.loading")}</p>}
      </div>
      {!ready && !busy && <div className="xus-cardbody">
        <SpokenMessage className="xus-note" urgent={answer.state === "error"}>{t(`operations.appFeedback.${answer.state}`)}</SpokenMessage>
        <BusyButton className="xus-btn" data-feedback-action="retry" pending={busy} onClick={() => void load(cursor.current)}>{t("operations.appFeedback.retry")}</BusyButton>
      </div>}
      {ready && <>
        {(answer.state === "empty" || answer.skipped > 0 || markError) && <div className="xus-cardbody">
          {/* One line for both: Orca may say only one of two that arrive together. */}
          {(answer.state === "empty" || answer.skipped > 0) && <SpokenMessage className="xus-note">
            {answer.state === "empty" && t("operations.appFeedback.empty")}
            {answer.state === "empty" && answer.skipped > 0 && <br />}
            {answer.skipped > 0 && (answer.skipped === 1 ? t("operations.appFeedback.skippedOne") : t("operations.appFeedback.skippedMany", { count: answer.skipped }))}
          </SpokenMessage>}
          {markError && <p className="xus-note xus-note--error" role="alert">{t("operations.appFeedback.markError")}</p>}
        </div>}
        {answer.rows.map((row) => <div className="xus-arow app-feedback-row" key={row.id}>
          <p className="xus-atext app-feedback-words">{row.body}</p>
          <p className="xus-note">{row.screen} · {t(row.roleLabelKey)} · {row.union}</p>
          <p className="xus-note">{row.platform} · {row.appVersion} · {row.device} · {row.system} · {row.browser} · {row.language}</p>
          <p className="xus-note">{when(row.createdAt)} · <strong>{t(`operations.appFeedback.${row.readAt ? "read" : "new"}`)}</strong>{row.demo && <> · <strong>{t("operations.appFeedback.demo")}</strong></>}</p>
          {row.replyEmail && <p className="xus-note">{t("operations.appFeedback.reply")}: {row.replyName} · {row.replyEmail}</p>}
          {!row.readAt && <BusyButton className="xus-btn" pending={Boolean(marking)} onClick={() => void markRead(row.id)}>{t("operations.appFeedback.mark")}</BusyButton>}
        </div>)}
        {answer.hasOlder && <div className="xus-cardbody">
          <BusyButton className="xus-btn" data-feedback-action="older" pending={busy} onClick={() => void load(answer.older)}>{t("operations.appFeedback.older")}</BusyButton>
        </div>}
      </>}
    </article>
  );
}
