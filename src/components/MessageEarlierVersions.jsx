import { useEffect, useId, useRef, useState } from "react";
import { BusyButton } from "./BusyControls.jsx";
import { useLang } from "../lib/LanguageContext.jsx";
import { formatGroupMoment } from "../lib/i18n/zonedDates.js";
import { messageRevisionsFailure, offersEarlierVersions } from "../features/messaging/messageRevisions.js";
import { messageWords } from "../features/messaging/sharedChart.js";
import "./messageEarlierVersions.css";

// The "Edited" marker of a direct message and, for a message written as
// staff, the control that opens its earlier versions. The versions are read
// only when the reader opens them (public.list_member_message_revisions), and a
// refused or failed read says why in place, never as an empty list. A new edit
// of the same message starts over, since the last read no longer holds.
export function MessageEarlierVersions(props) {
  const { message } = props;
  const editedAt = message?.edited_at ?? null;
  if (!editedAt || message.redacted_at || message.pending) return null;
  return <EarlierVersionsControl key={`${message.id}:${editedAt}`} {...props} />;
}

const FAILURE_KEYS = {
  stepUp: "inbox.earlierVersions.stepUp",
  signIn: "inbox.earlierVersions.signIn",
  unavailable: "inbox.earlierVersions.unavailable",
  failed: "inbox.earlierVersions.failed",
};

function EarlierVersionsControl({ message, api, timeZone }) {
  const { t, lang } = useLang();
  const panelId = useId();
  const [open, setOpen] = useState(false);
  const [read, setRead] = useState({ status: "idle" });
  const request = useRef(0);
  useEffect(() => () => { request.current += 1; }, []);
  const offered = offersEarlierVersions(message) && typeof api?.listMessageRevisions === "function";

  async function load() {
    const version = ++request.current;
    setRead({ status: "loading" });
    try {
      const revisions = await api.listMessageRevisions(message.id);
      if (version === request.current) setRead({ status: "loaded", revisions });
    } catch (error) {
      if (version === request.current) setRead({ status: "failed", reason: messageRevisionsFailure(error) });
    }
  }

  function toggle() {
    if (open) { request.current += 1; setOpen(false); if (read.status === "loading") setRead({ status: "idle" }); return; }
    setOpen(true);
    if (read.status !== "loaded") void load();
  }

  return <>
    <span className="msg-versions__edited">
      {t("inbox.edited")}
      {offered && <button type="button" className="msg-versions__toggle" aria-expanded={open} aria-controls={open ? panelId : undefined} onClick={toggle}>
        {t(open ? "inbox.earlierVersions.hide" : "inbox.earlierVersions.show")}
      </button>}
    </span>
    {offered && open && <section id={panelId} className="msg-versions" aria-label={t("inbox.earlierVersions.title")} aria-busy={read.status === "loading"}>
      {read.status === "loading" || read.status === "idle"
        ? <p role="status">{t("inbox.earlierVersions.loading")}</p>
        : read.status === "failed"
          ? <div className="msg-versions__failure">
            <p role="alert">{t(FAILURE_KEYS[read.reason] ?? FAILURE_KEYS.failed)}</p>
            {read.reason === "failed" && <BusyButton type="button" onClick={() => { void load(); }}>{t("inbox.earlierVersions.retry")}</BusyButton>}
          </div>
          : read.revisions.length === 0
            ? <p role="status">{t("inbox.earlierVersions.none")}</p>
            : <>
              <p className="msg-versions__intro">{t("inbox.earlierVersions.intro")}</p>
              <ol className="msg-versions__list">
                {read.revisions.map((revision) => <li key={revision.revision}>
                  <span className="msg-versions__when">{t("inbox.earlierVersions.item", {
                    revision: revision.revision,
                    time: formatGroupMoment(revision.replacedAt, lang, timeZone) || t("operations.audit.timeUnavailable"),
                  })}</span>
                  <p className="msg-versions__body">{messageWords(revision.body, t)}</p>
                </li>)}
              </ol>
            </>}
    </section>}
  </>;
}
