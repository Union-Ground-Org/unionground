import { textInLanguage } from "../../lib/bilingualContent.js";
import { useEffect, useId, useRef, useState } from "react";
import { useKeptAgain, useKeptEdit } from "../../lib/keptDrafts.jsx";
import { useLang } from "../../lib/LanguageContext.jsx";
import { announcementCopy } from "./copy.js";
import { ANNOUNCEMENT_PAGE } from "./api.js";
// fixed-zone: platform publishing uses the operator's Eastern clock
import { EASTERN_TIME_ZONE as OPERATOR_TIME_ZONE } from "../../lib/easternTime.js";
import { zonedDateTimeInputToIso } from "../../lib/localDateTime.js";
import { wallClockMillis } from "../../lib/zoneTime.js";
import { formatGroupMoment } from "../../lib/i18n/zonedDates.js";
import { BusyButton, BusyInput, BusyTextarea } from "../../components/BusyControls.jsx";
import { KeptClashes } from "../../components/KeptClashes.jsx";

const blank = { p_id: null, p_expected_revision: 0, p_title_en: "", p_title_es: "", p_body_en: "", p_body_es: "", p_expires_at: "", p_supersedes_id: null };
function expiryInputValue(value) {
  const instant = Date.parse(value);
  return Number.isFinite(instant)
    ? new Date(wallClockMillis(instant, OPERATOR_TIME_ZONE)).toISOString().slice(0, 16)
    : "";
}

function expiryForSave(value, original) {
  // A repeated hour and seconds omitted by the input must survive an unchanged edit.
  return value && value === expiryInputValue(original)
    ? original
    : zonedDateTimeInputToIso(value, OPERATOR_TIME_ZONE, { repeatedTime: "earlier" });
}

const postForm = (post) => ({ p_id: post.id, p_expected_revision: post.revision,
  p_title_en: post.title_en, p_title_es: post.title_es, p_body_en: post.body_en, p_body_es: post.body_es,
  p_expires_at: expiryInputValue(post.expires_at), p_supersedes_id: post.supersedes_id });

export function PlatformAnnouncementPublisher({ api, locale, initial }) {
  const c = announcementCopy(locale);
  const uid = useId();
  const [workspace, setWorkspace] = useState(initial);
  const [form, setForm] = useState(blank);
  const [reviewed, setReviewed] = useState(false);
  // An announcement being written stays over a menu press (lib/keptDrafts.jsx).
  const { t } = useLang();
  const listed = form.p_id ? workspace.posts?.find?.((post) => post.id === form.p_id) : null;
  const savedExpiry = useRef(null);
  const kept = useKeptEdit("platform-announcement", form, setForm, (value) => {
    const title = textInLanguage(locale, value.p_title_en, { es: value.p_title_es })?.trim();
    return title ? t("leave.quoted", { text: title }) : t("leave.announcement");
  }, { saved: listed ? postForm(listed) : null, groups: [["p_title_en", "p_title_es"], ["p_body_en", "p_body_es"]], carry: { read: () => savedExpiry.current, restore: (value) => { savedExpiry.current = value; } } });
  const [running, setBusy] = useState(false);
  const busy = running || kept.saving;
  const [error, setError] = useState(null);
  const [writeNotice, setWriteNotice] = useState(null);
  const [followers, setFollowers] = useState(null);
  const active = useRef(true);
  const working = useRef(false);
  const cursors = useRef({ post: null, audit: null });
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  async function operate(action) {
    if (working.current || kept.saving) return;
    working.current = true; setBusy(true); setError(null); setWriteNotice(null);
    try { await action(); }
    catch { if (active.current) setError("unavailable"); }
    finally { working.current = false; if (active.current) setBusy(false); }
  }
  async function reload(after = cursors.current.post, auditBefore = cursors.current.audit) {
    const next = await api.workspace(after, auditBefore);
    if (active.current) { cursors.current = { post: after, audit: auditBefore }; setWorkspace(next); setReviewed(false); }
  }
  useKeptAgain("platform-announcement", ({ done }) => { if (done) { savedExpiry.current = null; kept.start(blank); } reload().catch(() => { if (active.current) setError("unavailable"); }); });
  async function write(action, postId, request, apply) {
    let result;
    try {
      result = await request();
    } catch (cause) {
      const reason = cause?.publisherReason;
      if (active.current) setWriteNotice({ action, postId, reason: Object.hasOwn(c.publisherReasons, reason) ? reason : "unconfirmed" });
      return;
    }
    if (!active.current) return;
    apply?.(result);
    try {
      await reload();
      if (active.current && action === "save") setWriteNotice({ action, reason: "saved" });
    } catch {
      if (active.current) setWriteNotice({ action, postId, reason: "refreshFailed" });
    }
  }
  function noticeFor(notice, id) {
    if (!notice) return null;
    const { action, reason } = notice;
    if (reason === "saved") return <p role="status">{c.draftSaved}</p>;
    if (reason === "refreshFailed") return <p role="status">{action === "save" ? c.draftSavedRefreshFailed : c.writeRefreshFailed}</p>;
    const outcome = reason === "unconfirmed" ? c.publisherUnconfirmed[action] : c.publisherRefused[action];
    return <p id={id} role="alert">{outcome} {c.publisherReasons[reason]}</p>;
  }
  function transition(action, post) {
    return operate(() => write(action, post.id, () => api.transition(action, post.id, post.revision)));
  }
  function changeField(name, value) {
    setForm(previous => ({ ...previous, [name]: value }));
    if (name === "p_expires_at" && error === "expiry") setError(null);
    setWriteNotice(previous => previous?.action === "save"
      && (["saved", "refreshFailed"].includes(previous.reason) || (name === "p_expires_at" && previous.reason === "expiry"))
      ? null : previous);
  }
  const fill = (post, correction = false) => kept.leave(() => putPost(post, correction));
  function putPost(post, correction) {
    savedExpiry.current = post.expires_at;
    setError(null);
    setWriteNotice(null);
    kept.start(correction ? { ...postForm(post), p_id: null, p_expected_revision: 0, p_supersedes_id: post.id } : postForm(post));
    setReviewed(false);
  }
  const posts = Array.isArray(workspace.posts) ? workspace.posts.slice(0, ANNOUNCEMENT_PAGE) : [];
  const audit = Array.isArray(workspace.audit) ? workspace.audit.slice(0, ANNOUNCEMENT_PAGE) : [];
  const saveNotice = writeNotice?.action === "save" ? writeNotice : null;
  const expiryError = error === "expiry" || saveNotice?.reason === "expiry";
  return <div className="pa-panel ph-no-capture" data-sentry-mask="true" aria-label={c.publisher}>
    <h3>{c.publisher}</h3>
    {error === "unavailable" ? <p role="alert">{c.unavailable}</p> : null}
    <BusyButton className="pa-button" pending={busy} onClick={() => kept.leave(() => { savedExpiry.current = null; kept.start(blank); setReviewed(false); setError(null); setWriteNotice(null); })}>{c.draft}</BusyButton>
    <form className="pa-form" onSubmit={event => {
      event.preventDefault();
      void operate(async () => {
        const expiresAt = expiryForSave(form.p_expires_at, savedExpiry.current);
        if (!expiresAt) { setError("expiry"); return; }
        await write("save", null, async () => {
          const result = await kept.save(() => api.save({ ...form, p_expires_at: expiresAt }));
          kept.forget();
          return result;
        }, result => {
          savedExpiry.current = expiresAt;
          kept.start({ ...form, p_id: result.id, p_expected_revision: result.revision });
        });
      });
    }}>
      {[["p_title_en", c.titleEn], ["p_title_es", c.titleEs], ["p_body_en", c.bodyEn], ["p_body_es", c.bodyEs]].map(([name, label]) => <label key={name} htmlFor={`${uid}-${name}`}>{label}
        {name.includes("body") ? <BusyTextarea id={`${uid}-${name}`} value={form[name]} required maxLength={4000} pending={busy} onChange={event => changeField(name, event.target.value)} />
          : <BusyInput id={`${uid}-${name}`} value={form[name]} required maxLength={120} pending={busy} onChange={event => changeField(name, event.target.value)} />}
      </label>)}
      <label htmlFor={`${uid}-expires`}>{c.expires}
        <BusyInput id={`${uid}-expires`} type="datetime-local" required value={form.p_expires_at} pending={busy}
          aria-invalid={expiryError || undefined} aria-describedby={expiryError ? `${uid}-expiry-error` : undefined}
          onChange={event => changeField("p_expires_at", event.target.value)} />
      </label>
      {error === "expiry" ? <p id={`${uid}-expiry-error`} role="alert">{c.expiryInvalid}</p> : null}
      <KeptClashes kept={kept} label={(name) => ({ p_title_en: c.titleEn, p_title_es: c.titleEs, p_body_en: c.bodyEn, p_body_es: c.bodyEs, p_expires_at: c.expires })[name] ?? ""} show={(name, value) => (name === "p_expires_at" ? value.replace("T", " ") : value)} />
      {noticeFor(saveNotice, expiryError ? `${uid}-expiry-error` : undefined)}
      <BusyButton className="pa-button" type="submit" pending={busy}>{c.save}</BusyButton>
    </form>
    <label className="pa-review"><BusyInput type="checkbox" checked={reviewed} pending={busy} onChange={event => setReviewed(event.target.checked)} /> {c.reviewNotice}</label>
    <h4>{c.posts}</h4>
    {!posts.length ? <p>{c.noPosts}</p> : null}
    {posts.map(post => <article key={`${post.id}:${post.revision}`} className="pa-post">
      <h4>{textInLanguage(locale, post.title_en, { [locale]: post[`title_${locale}`] })}</h4>
      <p>{textInLanguage(locale, post.body_en, { [locale]: post[`body_${locale}`] })}</p>
      <p>{c[`${post.state}State`]}</p>
      <div className="pa-actions">
        {["draft", "reviewed"].includes(post.state) ? <BusyButton className="pa-button" pending={busy} onClick={() => fill(post)}>{c.edit}</BusyButton> : null}
        {post.state === "draft" ? <BusyButton className="pa-button" pending={busy} disabled={!reviewed} disabledReason={c.reviewBlocked} onClick={() => { void transition("review", post); }}>{c.review}</BusyButton> : null}
        {post.state === "reviewed" ? <BusyButton className="pa-button" pending={busy} onClick={() => { void transition("publish", post); }}>{c.publish}</BusyButton> : null}
        {post.state === "published" ? <BusyButton className="pa-button" pending={busy} onClick={() => fill(post, true)}>{c.correct}</BusyButton> : null}
        {post.state !== "withdrawn" ? <BusyButton className="pa-button" pending={busy} onClick={() => { void transition("withdraw", post); }}>{c.withdraw}</BusyButton> : null}
      </div>
      {writeNotice?.postId === post.id ? noticeFor(writeNotice) : null}
    </article>)}
    <div className="pa-actions">
      <BusyButton className="pa-button" pending={busy} onClick={() => { void operate(() => reload(null, null)); }}>{c.newest}</BusyButton>
      {workspace.hasMorePosts ? <BusyButton className="pa-button" pending={busy} onClick={() => { void operate(() => reload(workspace.nextPostId)); }}>{c.morePosts}</BusyButton> : null}
    </div>
    <h4>{c.audit}</h4>
    <ul>{audit.map(event => {
      const stamp = formatGroupMoment(event.occurred_at, locale, OPERATOR_TIME_ZONE);
      return <li key={event.id}>{c[event.action] ?? c.saved}{stamp && ` · ${stamp}`}</li>;
    })}</ul>
    {workspace.hasMoreAudit ? <BusyButton className="pa-button" pending={busy} onClick={() => { void operate(() => reload(cursors.current.post, workspace.nextAuditBefore)); }}>{c.moreAudit}</BusyButton> : null}
    <h4>{c.followers}</h4>
    <BusyButton className="pa-button" pending={busy} onClick={() => { void operate(async () => { const next = await api.followers(); if (active.current) setFollowers(next.items); }); }}>{c.refresh}</BusyButton>
    {followers ? <ul>{followers.map(row => <li key={row.organizationId}>{row.name} · {row.status === "active" ? c.active : c.revoked}</li>)}</ul> : null}
    {followers?.length === ANNOUNCEMENT_PAGE ? <BusyButton className="pa-button" pending={busy} onClick={() => { void operate(async () => { const next = await api.followers(followers.at(-1).organizationId); if (active.current) setFollowers(next.items); }); }}>{c.moreFollowers}</BusyButton> : null}
  </div>;
}
