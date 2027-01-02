import { useEffect, useId, useRef, useState } from "react";
import { BusyButton } from "../../components/BusyControls.jsx";
import { useLang, useOrganizationTranslator } from "../../lib/LanguageContext.jsx";
import { usePersonTimeZone } from "../../lib/groupTimeZones.js";
import { formatGroupMoment } from "../../lib/i18n/zonedDates.js";
import { numberFormat } from "../../lib/regionalFormats.js";
import { CaseTextLimit } from "../caseIntake/CaseTextLimit.jsx";
import { normalizeQaRemovalReason, QA_REMOVAL_REASON_LIMIT } from "../qa/removal.js";
import { CASE_REMOVAL_REASONS, REPORT_CATEGORIES, STAFF_REMOVAL, channelModerationRefusalKey } from "./channelModeration.js";
import "../../components/button.css";
import "./channelModeration.css";

const useWords = (lang) => {
  const translate = useOrganizationTranslator(lang);
  return (key, vars) => translate(/^(?:channelModeration|rpcError)\./u.test(key) ? key : `channelModeration.${key}`, vars);
};

function Choices({ legend, name, options, labelOf, value, onChange }) {
  return <fieldset className="channel-moderation__choices">
    <legend className="channel-moderation__legend">{legend}</legend>
    {options.map((option) => <label key={option} className="channel-moderation__choice">
      <input type="radio" name={name} value={option} checked={value === option} onChange={() => onChange(option)} />{labelOf(option)}
    </label>)}
  </fieldset>;
}

/**
 * The form that removes somebody else's post, or with `what="title"` the title
 * of their topic: a written reason, or in a case conversation one of three
 * kinds of private information.
 */
export function RemoveChannelPostForm({ lang, caseThread, what = "post", canRemoveTitle = false, onRemove, onClose }) {
  const t = useWords(lang);
  const { regionalFormats } = useLang();
  const id = useId();
  const [reason, setReason] = useState("");
  const [code, setCode] = useState("");
  const [withTitle, setWithTitle] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const working = useRef(false);
  const heading = useRef(null);
  useEffect(() => { heading.current?.focus(); }, []);
  const title = what === "title";
  const written = normalizeQaRemovalReason(reason);
  const ready = caseThread ? Boolean(code) : written.ok;
  const limit = numberFormat(lang, regionalFormats).format(QA_REMOVAL_REASON_LIMIT);
  async function submit(event) {
    event.preventDefault();
    if (!ready || working.current) return;
    working.current = true;
    setBusy(true); setFailure("");
    try {
      await onRemove({ code: caseThread ? code : STAFF_REMOVAL, reason: caseThread ? null : written.value, withTitle });
    } catch (error) {
      setFailure(channelModerationRefusalKey(error));
    } finally {
      working.current = false;
      setBusy(false);
    }
  }
  return <form className="channel-moderation" aria-labelledby={`${id}-title`} onSubmit={submit}>
    <h4 className="channel-moderation__title" id={`${id}-title`} ref={heading} tabIndex={-1}>{t(title ? "channelModeration.topicTitle.ask" : "removeTitle")}</h4>
    <p id={`${id}-help`} className="channel-moderation__help">{t(caseThread ? "caseHelp" : title ? "channelModeration.topicTitle.help" : "removeHelp")}</p>
    {caseThread
      ? <Choices legend={t(title ? "channelModeration.topicTitle.caseReason" : "caseReason")} name={`${id}-code`} options={CASE_REMOVAL_REASONS} labelOf={(option) => t(`code.${option}`)} value={code} onChange={setCode} />
      : <><label className="channel-moderation__label" htmlFor={`${id}-reason`}>{t("reason")}</label>
        <textarea className="channel-moderation__text" id={`${id}-reason`} rows={3} value={reason} aria-describedby={`${id}-help ${id}-limit`} onChange={(event) => setReason(event.target.value)} />
        <CaseTextLimit id={`${id}-limit`} className="channel-moderation__help" lang={lang} count={[...reason].length} max={QA_REMOVAL_REASON_LIMIT} /></>}
    {canRemoveTitle && <label className="channel-moderation__choice">
      <input type="checkbox" checked={withTitle} onChange={(event) => setWithTitle(event.target.checked)} />{t("withTitle")}
    </label>}
    {failure && <p role="alert" className="channel-moderation__failure">{t(failure)}</p>}
    <div className="channel-moderation__buttons">
      <BusyButton type="submit" className="sg-button sg-button--destructive" pending={busy} disabled={!ready}
        disabledReason={caseThread ? t(title ? "channelModeration.topicTitle.caseReasonRequired" : "caseReasonRequired") : t("reasonRequired", { limit })}>{t(title ? "channelModeration.topicTitle.remove" : "remove")}</BusyButton>
      <BusyButton type="button" className="sg-button sg-button--secondary" pending={busy} onClick={onClose}>{t("cancel")}</BusyButton>
    </div>
  </form>;
}

/** The form that reports a post. It says who will read it before it is sent. */
function ReportChannelPostForm({ lang, caseThread, onReport, onClose }) {
  const t = useWords(lang);
  const id = useId();
  const [category, setCategory] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const working = useRef(false);
  const heading = useRef(null);
  useEffect(() => { heading.current?.focus(); }, []);
  const written = note.trim() ? normalizeQaRemovalReason(note) : { ok: true, value: null };
  async function submit(event) {
    event.preventDefault();
    if (!category || !written.ok || working.current) return;
    working.current = true;
    setBusy(true); setFailure("");
    try {
      await onReport({ category, note: written.value });
    } catch (error) {
      setFailure(channelModerationRefusalKey(error));
    } finally {
      working.current = false;
      setBusy(false);
    }
  }
  return <form className="channel-moderation" aria-labelledby={`${id}-title`} onSubmit={submit}>
    <h4 className="channel-moderation__title" id={`${id}-title`} ref={heading} tabIndex={-1}>{t("reportTitle")}</h4>
    <Choices legend={t("reportWhat")} name={`${id}-category`} options={REPORT_CATEGORIES} labelOf={(option) => t(`category.${option}`)} value={category} onChange={setCategory} />
    <label className="channel-moderation__label" htmlFor={`${id}-note`}>{t("reportNote")}</label>
    <textarea className="channel-moderation__text" id={`${id}-note`} rows={2} value={note} aria-describedby={`${id}-limit ${id}-readers`} onChange={(event) => setNote(event.target.value)} />
    <CaseTextLimit id={`${id}-limit`} className="channel-moderation__help" lang={lang} count={[...note].length} max={QA_REMOVAL_REASON_LIMIT} />
    <p id={`${id}-readers`} className="channel-moderation__help">{t(caseThread ? "reportReadersCase" : "reportReaders")}</p>
    {failure && <p role="alert" className="channel-moderation__failure">{t(failure)}</p>}
    <div className="channel-moderation__buttons">
      <BusyButton type="submit" className="sg-button" pending={busy} disabled={!category || !written.ok}
        disabledReason={t("reportWhatRequired")}>{t("reportSend")}</BusyButton>
      <BusyButton type="button" className="sg-button sg-button--secondary" pending={busy} onClick={onClose}>{t("cancel")}</BusyButton>
    </div>
  </form>;
}

/**
 * Remove title, for the staff of the channel's chapter in an open topic. The
 * person who started the topic removes theirs together with their first post.
 */
export function RemoveTopicTitle({ lang, thread, api, onNotice = () => {}, onRemoved = () => {} }) {
  const t = useWords(lang);
  const [open, setOpen] = useState(false);
  const opener = useRef(null);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current && !open) opener.current?.focus();
    wasOpen.current = open;
  }, [open]);
  if (open) return <RemoveChannelPostForm lang={lang} what="title" caseThread={Boolean(thread.case_id) || thread.kind === "case"} onClose={() => setOpen(false)} onRemove={async ({ code, reason }) => {
    const result = await api.removeChannelTitle({ threadId: thread.id, code, reason });
    onNotice(t("channelModeration.topicTitle.removed"));
    onRemoved(result);
  }} />;
  return <button ref={opener} type="button" className="hub2-btn hub2-btn--ghost" aria-expanded={false} onClick={() => setOpen(true)}>{t("channelModeration.topicTitle.remove")}</button>;
}

/**
 * Remove and Report under one channel post. `rights` is the server's answer for
 * this post; without one nothing is offered. `ownTitle`: the reader started
 * this topic and its title still stands, so it can go with their first post.
 */
export function ChannelPostModeration({ lang, post, rights, titleRemoved = false, ownTitle = false, api, onNotice = () => {}, onRemoved = () => {}, onReported = () => {} }) {
  const t = useWords(lang);
  const [open, setOpen] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const [withTitle, setWithTitle] = useState(false);
  const working = useRef(false);
  const opener = useRef(null);
  const wasOpen = useRef("");
  // Closing a form hands the focus back to the button that opened it; asking
  // before the reader's own post goes puts it on the button that confirms.
  useEffect(() => {
    if (open === "own") opener.current?.querySelector("[data-confirm]")?.focus();
    else if (wasOpen.current && !open) opener.current?.querySelector("button")?.focus();
    wasOpen.current = open;
  }, [open]);
  if (!rights || post.practice || post.pending) return null;
  const { removeOwn, removeAsStaff, report, reportedByMe, caseThread, firstPost } = rights;
  if (!removeOwn && !removeAsStaff && !report && !reportedByMe) return null;
  async function remove(choice) {
    const result = await api.removeChannelPost({ postId: post.id, ...choice });
    setOpen("");
    onNotice(t("removedNotice"));
    onRemoved({ ...post, body: result.body, body_es: result.bodyEs, removed_at: result.removedAt, mentioned_user_ids: [] }, result);
  }
  async function removeMine() {
    if (working.current) return;
    if (open !== "own") { setFailure(""); setWithTitle(false); setOpen("own"); return; }
    working.current = true;
    setBusy(true); setFailure("");
    try {
      await remove(withTitle && firstPost && ownTitle ? { withTitle: true } : {});
    } catch (error) {
      setFailure(channelModerationRefusalKey(error));
    } finally {
      working.current = false;
      setBusy(false);
    }
  }
  if (open === "remove") return <RemoveChannelPostForm lang={lang} caseThread={caseThread} canRemoveTitle={firstPost && !titleRemoved} onRemove={remove} onClose={() => setOpen("")} />;
  if (open === "report") return <ReportChannelPostForm lang={lang} caseThread={caseThread} onClose={() => setOpen("")} onReport={async (choice) => {
    const result = await api.reportChannelPost({ postId: post.id, ...choice });
    setOpen("");
    onNotice(t(result?.already ? "reportAlready" : result?.staffReads === false ? "reportWaits" : "reportSent"));
    onReported(post.id);
  }} />;
  return <div ref={opener} className="inbox-msg-actions channel-moderation__actions">
    {removeOwn && open !== "own" && <BusyButton type="button" className="inbox-msg-remove" pending={busy} onClick={removeMine}>{t("removeOwn")}</BusyButton>}
    {removeOwn && open === "own" && <>
      <span role="status">{t("removeOwnAsk")}</span>
      {firstPost && ownTitle && <label className="channel-moderation__choice channel-moderation__choice--row">
        <input type="checkbox" checked={withTitle} disabled={busy} onChange={(event) => setWithTitle(event.target.checked)} />{t("withTitle")}
      </label>}
      <BusyButton type="button" data-confirm="" className="inbox-msg-remove" pending={busy} onClick={removeMine}>{t("removeOwn")}</BusyButton>
      <BusyButton type="button" pending={busy} onClick={() => setOpen("")}>{t("cancel")}</BusyButton>
    </>}
    {removeAsStaff && <BusyButton type="button" className="inbox-msg-remove" aria-expanded={false} pending={busy} onClick={() => setOpen("remove")}>{t("remove")}</BusyButton>}
    {report && <BusyButton type="button" aria-expanded={false} pending={busy} onClick={() => setOpen("report")}>{t("report")}</BusyButton>}
    {reportedByMe && <span className="channel-moderation__help">{t("reported")}</span>}
    {failure && <p role="alert" className="channel-moderation__failure">{t(failure)}</p>}
  </div>;
}

// The reason of a removal in words; "" when the server gave none to this reader.
const reasonOf = (t, removal) => removal?.reason || (removal && CASE_REMOVAL_REASONS.includes(removal.code) ? t(`code.${removal.code}`) : "");

/** Under a removed title: that it went now, and why, for whoever the server gives the reason to. */
export function RemovedTopicTitle({ id, lang, removedNow = false, removal = null }) {
  const t = useWords(lang);
  const reason = reasonOf(t, removal);
  if (!removedNow && !reason) return null;
  return <div id={id} tabIndex={-1} className="channel-moderation__removed">
    {removedNow && <p className="channel-moderation__line">{t("channelModeration.topicTitle.removed")}</p>}
    {reason && <p className="channel-moderation__line">{t("removedReason", { reason })}</p>}
  </div>;
}

/** The place of a removed post: its date for everybody, the reason for whoever the server gives it to. */
export function RemovedChannelPost({ lang, post, removal = null }) {
  const t = useWords(lang);
  const timeZone = usePersonTimeZone();
  const { regionalFormats } = useLang();
  const when = formatGroupMoment(post.removed_at, lang, timeZone, regionalFormats);
  const reason = reasonOf(t, removal);
  return <div className="channel-moderation__removed">
    <p className="channel-moderation__line">{t("removed")}{when && <> · <time className="channel-moderation__when" dateTime={post.removed_at}>{when}</time></>}</p>
    {reason && <p className="channel-moderation__line">{t("removedReason", { reason })}</p>}
  </div>;
}
