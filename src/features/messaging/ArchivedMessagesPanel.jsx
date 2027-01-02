import { forwardRef, useEffect, useId, useImperativeHandle, useRef, useState } from "react";
import { BusyButton } from "../../components/BusyControls.jsx";
import { countKey } from "../../lib/i18n.js";
import { messageActionFailureKey } from "./messageActionFailure.js";
import { projectMessageBody } from "./bodyLifecycle.js";
import { messageWords } from "./sharedChart.js";

// The reader's Archived list at the top of a direct conversation. It
// lists the messages the recent window or the reader archived, oldest first,
// each with Bring back. Archive is the reader's own view: bringing a message
// back changes nothing for anyone else. A removed message shows its tombstone
// here too, never text: the steward desk's rows carry a removed body as ""
// with no redaction metadata, as its own thread treats them.
function archivedBody(message, t) {
  if (message.body === "" && !message.redacted_at) return t("inbox.redacted.short");
  const projected = projectMessageBody(message);
  return projected.redacted ? t(projected.noticeKey) : messageWords(projected.body, t);
}

export const ArchivedMessagesPanel = forwardRef(function ArchivedMessagesPanel({ archive, t, formatTime, senderName }, forwardedRef) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [busyId, setBusyId] = useState(null);
  const [failure, setFailure] = useState("");
  // Focus after Bring back. The panel keeps its own toggle ref
  // (a caller may pass none), and once the last row is back, the toggle is
  // gone, so a short line saying so takes focus instead of the page.
  const toggleRef = useRef(null);
  const allBackRef = useRef(null);
  const [refocus, setRefocus] = useState(0);
  const [allBack, setAllBack] = useState(false);
  // Read again after every draw: the toggle appears with the first archived row.
  useImperativeHandle(forwardedRef, () => toggleRef.current);
  const working = useRef(false);
  const { archived, ready, failed } = archive;
  useEffect(() => {
    if (!refocus) return;
    (toggleRef.current || allBackRef.current)?.focus();
  }, [refocus]);
  // The line only answers the last Bring back; a list that fills again drops it.
  useEffect(() => { if (archived.length) setAllBack(false); }, [archived.length]);

  async function bringBack(message) {
    if (working.current) return;
    working.current = true;
    setBusyId(message.id);
    setFailure("");
    try {
      await archive.restore(message.id);
      // The row leaves this list for the conversation; focus stays on the
      // list's own control (or the all-back line) after the update rather
      // than falling to the page.
      setAllBack(archived.length <= 1);
      setRefocus((value) => value + 1);
    } catch (error) {
      setFailure(messageActionFailureKey(error, "inbox.archive.restoreFailed"));
    } finally {
      working.current = false;
      setBusyId(null);
    }
  }

  if (failed && !ready) {
    return <p className="inbox-visibility" role="alert">
      {t("inbox.archive.loadFailed")}{" "}
      <button type="button" className="hub2-btn hub2-btn--ghost" onClick={archive.retry}>{t("app.tryAgain")}</button>
    </p>;
  }
  if (!archived.length) {
    return allBack
      ? <p ref={allBackRef} tabIndex={-1} className="inbox-visibility" role="status">{t("inbox.archive.allBack")}</p>
      : null;
  }
  return <section className="inbox-archive" aria-label={t("inbox.archive.title")}>
    <button ref={toggleRef} type="button" className="hub2-btn hub2-btn--ghost" aria-expanded={open} aria-controls={listId} onClick={() => setOpen((value) => !value)}>
      {t(countKey("inbox.archive.toggle", archived.length), { count: archived.length })}
    </button>
    <div id={listId} hidden={!open}>
      <p className="inbox-visibility">{t("inbox.archive.explain")}</p>
      {failure && <p className="case-files__error" role="alert">{t(failure)}</p>}
      <ul className="inbox-archive__list">
        {archived.map((message) => {
          const name = senderName(message);
          return <li key={message.id} className="inbox-archive__row">
            <div>
              {name && <strong>{name}</strong>}
              <p id={`${listId}-${message.id}`}>{archivedBody(message, t)}</p>
              <time>{formatTime(message.created_at)}</time>
            </div>
            <BusyButton type="button" className="hub2-btn hub2-btn--ghost" pending={busyId === message.id}
              disabled={busyId !== null && busyId !== message.id} disabledReason={t("inbox.archive.busy")} aria-describedby={`${listId}-${message.id}`}
              onClick={() => bringBack(message)}>{t("inbox.archive.bringBack")}</BusyButton>
          </li>;
        })}
      </ul>
    </div>
  </section>;
});
