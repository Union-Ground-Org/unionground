import { Chip } from "../../components/Chip.jsx";
import { messageDraftSession, onMessageDraftSessionEnd } from "../../lib/messageDrafts.js";
import { useGroupTimeZones, zoneForGroup } from "../../lib/groupTimeZones.js";
import { groupTimeZone, zoneDay } from "../../lib/zoneTime.js";
import { formatCalendarDay } from "../../lib/i18n/zonedDates.js";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Plus } from "lucide-react";
import { Dialog } from "../../components/Dialog.jsx";
import { BusyButton, BusyTextarea } from "../../components/BusyControls.jsx";
import { useLang } from "../../lib/LanguageContext.jsx";
import { createOperationKeys } from "../../lib/operationKey.js";
import { duringTypedTextWrite, useStepUpText } from "../../lib/stepUpText.js";
import { conversationItemCopy } from "./copy.js";
import { CONVERSATION_ITEM_BODY_MAX, conversationItemHref } from "./api.js";
import "./conversationItems.css";

export function ConversationItemCard({ item, onOpen = null, onRemove = null }) {
  const { lang } = useLang();
  const text = conversationItemCopy(lang);
  const [openFailed, setOpenFailed] = useState(false);
  const closed = Boolean(item.closedAt);
  const done = item.status === "done" || item.kind === "form" && item.status === "approved";
  const zones = useGroupTimeZones()?.zones;
  const today = zoneDay(Date.now(), zones?.memberClock?.timeZone ? groupTimeZone(zones.memberClock.timeZone) : zones ? zoneForGroup(zones, { chapterId: item.chapterId }) : groupTimeZone(item.timeZone));
  const late = Boolean(item.dueOn && item.dueOn < today);
  const state = closed ? text.closed : done ? text.done : late ? text.late : formatCalendarDay(item.dueOn, lang) || text.noDate;
  return <section className="conversation-item-card" aria-label={`${text[item.kind]}, ${item.title}, ${state}`}>
    <small>{text[item.kind]}</small><strong>{item.title}</strong>
    <div className="conversation-item-card__row"><Chip tone={closed ? "neutral" : done ? "ok" : late ? "danger" : "neutral"}>{state}</Chip>
      {!closed && onOpen && <button type="button" className="outline-pill" onClick={async () => { setOpenFailed(false); try { await onOpen(item); } catch { setOpenFailed(true); } }}>{item.kind === "task" ? text.openTask : text.openForm}</button>}
      {onRemove && <button type="button" className="outline-pill" onClick={onRemove}>{text.remove}</button>}
    </div>
    {openFailed && <p role="alert">{text.openFailed}</p>}
  </section>;
}

export function ShareConversationItemAction({ api, item }) {
  const { lang } = useLang();
  const [open, setOpen] = useState(false);
  if (!api || !item?.id) return null;
  return <><button type="button" className="outline-pill conversation-item-share" onClick={() => setOpen(true)}>{conversationItemCopy(lang).share}</button>
    {open && <ShareItemSheet key={`${api.scopeKey}:${item.kind}:${item.id}`} api={api} item={item} onClose={() => setOpen(false)} />}</>;
}

function ShareItemSheet({ api, item, onClose }) {
  const { lang } = useLang();
  const text = conversationItemCopy(lang);
  const [attached, setAttached] = useState(null);
  const [rows, setRows] = useState([]);
  const [cursor, setCursor] = useState(null);
  const [choice, setChoice] = useState("");
  const [body, setBody] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);
  const [revision, setRevision] = useState(0);
  const mounted = useRef(false);
  const working = useRef(false);
  // When their words come back, a card the member took off stays off, and the
  // conversation they chose is listed even if it was on a later page.
  const cardOff = useRef(false);
  const chosen = useRef(null);
  const destination = rows.find((row) => `${row.kind}:${row.id}` === choice);
  const shareKey = `share-item:${item.kind}:${item.id}`;
  useStepUpText(shareKey, () => (body.trim() && !sent ? { body, choice, chosen: destination ?? chosen.current, cardOff: cardOff.current } : null), (kept) => {
    setBody(kept.body);
    setChoice(kept.choice);
    cardOff.current = kept.cardOff;
    chosen.current = kept.chosen;
  });
  const keys = useRef(null);
  if (!keys.current) keys.current = createOperationKeys(undefined, { maxAgeMs: Infinity });
  useEffect(() => {
    mounted.current = true;
    let active = true;
    setLoading(true); setError("");
    Promise.all([api.item(item.kind, item.id, lang), api.conversations()]).then(([fresh, page]) => {
      if (!active) return;
      if (!fresh?.id) throw new Error("unavailable");
      setAttached(cardOff.current ? null : fresh); setCursor(page.nextCursor);
      const kept = chosen.current;
      setRows(kept && !page.items.some((row) => row.kind === kept.kind && row.id === kept.id) ? [kept, ...page.items] : page.items);
    }).catch(() => { if (active) setError(text.loadFailed); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; mounted.current = false; };
  }, [api, item.kind, item.id, lang, revision, text.loadFailed]);

  async function more() {
    if (working.current) return;
    working.current = true; setLoading(true); setError("");
    try {
      const page = await api.conversations(cursor);
      if (mounted.current) { setRows((old) => [...old, ...page.items.filter((row) => !old.some((seen) => seen.kind === row.kind && seen.id === row.id))]); setCursor(page.nextCursor); }
    } catch { if (mounted.current) setError(text.loadFailed); }
    finally { working.current = false; if (mounted.current) setLoading(false); }
  }
  async function send(event) {
    event.preventDefault();
    if (working.current) return;
    if (!destination || !body.trim()) { setError(text.required); return; }
    const intent = JSON.stringify([choice, body.trim(), attached?.kind, attached?.id]);
    working.current = true; setBusy(true); setError("");
    try {
      await duringTypedTextWrite(shareKey, async () => {
        const result = await api.send({ kind: destination.kind, conversationId: destination.id,
          body: body.trim(), item: attached, operationId: keys.current.keyFor(intent) });
        if (!result?.message?.id) throw new Error("unconfirmed");
        // The same words for another conversation have not been sent there.
      }, { sent: (typed) => typed.body.trim() === body.trim() && (!typed.choice || typed.choice === choice) });
      keys.current.settle(intent);
      if (mounted.current) setSent(true);
    } catch (failure) { if (mounted.current) setError(failure?.code === "42501" ? text.itemGone : text.sendFailed); }
    finally { working.current = false; if (mounted.current) setBusy(false); }
  }
  return <Dialog title={text.share} onClose={onClose} beforeClose={() => !working.current}>
    <div className="conversation-item-sheet">
      {sent ? <><p role="status">{text.sent}</p><a className="outline-pill" href={conversationItemHref(destination.kind, destination.id, destination.surface)}>{text.openConversation}</a></> : <>
        {loading && <p role="status">{text.loading}</p>}
        <form onSubmit={send}>
          <label>{text.conversation}<select aria-label={text.conversation} value={choice} disabled={busy} onChange={(event) => setChoice(event.target.value)}>
            <option value="">{text.choose}</option>{rows.map((row) => <option key={`${row.kind}:${row.id}`} value={`${row.kind}:${row.id}`}>{row.title}</option>)}
          </select></label>
          {!loading && !error && !rows.length && <p role="status">{text.noConversations}</p>}
          {cursor && <BusyButton type="button" pending={loading} onClick={more}>{text.more}</BusyButton>}
          <label>{text.message}<BusyTextarea aria-label={text.message} value={body} maxLength={CONVERSATION_ITEM_BODY_MAX} pending={busy} onChange={(event) => setBody(event.target.value)} /></label>
          <small>{text.limit}</small>
          {attached && <ConversationItemCard item={attached} onRemove={busy ? null : () => { cardOff.current = true; setAttached(null); }} />}
          <p>{text.grants}</p>
          <BusyButton type="submit" pending={busy} disabled={loading || !choice || !body.trim()} disabledReason={text.required}>{text.send}</BusyButton>
        </form>
      </>}
      {error && <p role="alert">{error} {error === text.loadFailed && <button type="button" className="outline-pill" onClick={() => setRevision((old) => old + 1)}>{text.retry}</button>}</p>}
    </div>
  </Dialog>;
}

export function ConversationItemPicker({ api, onPick, onClose, staffAccess = true, returnFocusRef = null }) {
  const { lang } = useLang();
  const text = conversationItemCopy(lang);
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState(staffAccess ? null : "form");
  const [page, setPage] = useState({ items: [], nextCursor: null });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [revision, setRevision] = useState(0);
  const epoch = useRef(0);
  async function load(cursor, append = false) {
    const request = ++epoch.current;
    setLoading(true); setError(false);
    try {
      const next = await api.items({ query, kind, cursor, locale: lang });
      if (request === epoch.current) setPage((old) => ({ ...next, items: append ? [...old.items, ...next.items] : next.items }));
    } catch { if (request === epoch.current) { setPage({ items: [], nextCursor: null }); setError(true); } }
    finally { if (request === epoch.current) setLoading(false); }
  }
  useEffect(() => {
    setPage({ items: [], nextCursor: null });
    void load(null);
    return () => { epoch.current += 1; };
    // The query, kind and locale own this request; an API scope change also discards it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, query, kind, lang, revision]);
  return <Dialog title={text.picker} onClose={onClose} returnFocusRef={returnFocusRef}>
    <div className="conversation-item-sheet">
      <label>{text.search}<input aria-label={text.search} type="search" value={query} maxLength={100} onChange={(event) => setQuery(event.target.value)} /></label>
      <div className="conversation-item-kinds" role="group" aria-label={text.picker}>
        {(staffAccess ? [null, "task", "form"] : ["form"]).map((value) => <button key={value || "all"} type="button" className="outline-pill" aria-pressed={kind === value} onClick={() => setKind(value)}>{text[value === "task" ? "tasks" : value === "form" ? "forms" : "all"]}</button>)}
      </div>
      {loading && <p role="status">{text.loading}</p>}
      {error ? <p role="alert">{text.loadFailed} <button type="button" className="outline-pill" onClick={() => setRevision((old) => old + 1)}>{text.retry}</button></p> : <>
        {!loading && !page.items.length && <p role="status">{text.empty}</p>}
        <ul className="conversation-item-results">{page.items.map((item) => <li key={`${item.kind}:${item.id}`}><button type="button" onClick={() => { onPick(item); onClose(); }}><small>{text[item.kind]}</small><strong>{item.title}</strong></button></li>)}</ul>
        {page.nextCursor && <BusyButton type="button" pending={loading} onClick={() => load(page.nextCursor, true)}>{text.more}</BusyButton>}
      </>}
    </div>
  </Dialog>;
}

export function ConversationItemAttach({ api, item, onChange, staffAccess = true, pending = false }) {
  const { lang } = useLang();
  const [open, setOpen] = useState(false);
  const returnFocusRef = useRef(null);
  if (!api) return null;
  const text = conversationItemCopy(lang);
  return <div ref={returnFocusRef} tabIndex={-1} className="conversation-item-attach">
    {item ? <><ConversationItemCard item={item} onRemove={pending ? null : () => onChange(null)} /><p>{text.grants}</p></> : <BusyButton type="button" pending={pending} className="outline-pill" aria-label={text.attach} onClick={() => setOpen(true)}><Plus size={18} aria-hidden="true" />{text.attach}</BusyButton>}
    {open && <ConversationItemPicker key={api.scopeKey} api={api} staffAccess={staffAccess} returnFocusRef={returnFocusRef} onPick={onChange} onClose={() => setOpen(false)} />}
  </div>;
}

export function useConversationItems(api, kind, ids) {
  const { lang } = useLang();
  const [snapshot, setSnapshot] = useState(null);
  const cards = snapshot?.api === api && snapshot?.kind === kind && snapshot?.lang === lang ? snapshot.cards : new Map();
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  const key = JSON.stringify(ids.filter((id) => /^[0-9a-f-]{36}$/i.test(id)));
  useEffect(() => {
    let active = true;
    let epoch = 0;
    setSnapshot(null); setFailed(false);
    if (!api) return undefined;
    async function load() {
      const request = ++epoch;
      try {
        const ids = JSON.parse(key);
        const results = [];
        for (let i = 0; i < ids.length; i += 100) {
          const result = await api.cards(kind, ids.slice(i, i + 100), lang);
          results.push(...result.cards);
        }
        if (!active || request !== epoch) return;
        const next = new Map();
        for (const row of results) next.set(row.messageId, [...(next.get(row.messageId) || []), row.item]);
        setSnapshot({ api, kind, lang, cards: next }); setFailed(false);
      } catch {
        if (active && request === epoch) { setSnapshot(null); setFailed(true); }
      }
    }
    void load();
    const timer = window.setInterval(load, 30_000);
    const focused = () => { if (document.visibilityState !== "hidden") void load(); };
    window.addEventListener("focus", focused);
    document.addEventListener("visibilitychange", focused);
    return () => { active = false; epoch += 1; window.clearInterval(timer); window.removeEventListener("focus", focused); document.removeEventListener("visibilitychange", focused); };
  }, [api, kind, key, lang, revision]);
  return { cards, failed, reload: () => setRevision((old) => old + 1) };
}

export function ConversationItemReadFailure({ read }) {
  const { lang } = useLang();
  const text = conversationItemCopy(lang);
  return read.failed ? <p role="alert">{text.cardFailed} <button type="button" className="outline-pill" onClick={read.reload}>{text.retry}</button></p> : null;
}

// An unconfirmed attachment survives closing/reopening this conversation, with
// the existing draft's operation keys. Never persist item metadata to disk.
const attachments = new Map();
const attachmentListeners = new Set();
const publishAttachments = () => { for (const listener of attachmentListeners) listener(); };
onMessageDraftSessionEnd(() => { attachments.clear(); publishAttachments(); });
export function useConversationAttachment(draftKey, api) {
  const generation = messageDraftSession();
  const key = JSON.stringify([generation, api?.scopeKey, draftKey]);
  const item = useSyncExternalStore((listener) => { attachmentListeners.add(listener); return () => attachmentListeners.delete(listener); }, () => api ? attachments.get(key) || null : null);
  return [item, (next) => { if (messageDraftSession() !== generation) return; if (next) attachments.set(key, next); else attachments.delete(key); publishAttachments(); }];
}
