import { DEMO_MESSAGE_PRACTICE } from "./demoPractice.js";
// A chapter
// lead (or a steward, where the organization enabled it) writes to the people
// with the same access level in the organization's other chapters: one, several
// or all of them. Each person gets their own two-person conversation; nobody
// sees who else was written to. The list comes in pages with a name or chapter
// search, so everyone is reachable; choices survive paging and searching. The
// person's own mute lives here too.
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { BusyButton, BusyInput } from "../../components/BusyControls.jsx";
import { prepareBusyWrite, runBusyWrite } from "../../lib/busyWrite.js";
import { useLang } from "../../lib/LanguageContext.jsx";
import { useFormSends, useKeptAgain, useKeptForm } from "../../lib/keptDrafts.jsx";
import { operationIntent } from "../../lib/operationKey.js";
import { rpcRefusalKey } from "../../lib/rpcErrorText.js";
import { isUnconfirmedWrite } from "../../lib/outbox.js";
import { useRequestGeneration } from "../../lib/useRequestGeneration.js";
import { CROSS_CHAPTER_SEND_LIMIT, crossChapterPeerRole } from "./crossChapterPeers.js";
import { failSend } from "./draftSends.js";
import "./crossChapterPeers.css";

const wasSent = (value, text, to) => value.body.trim() === text && (!value.to || JSON.stringify(value.to) === JSON.stringify(to));
// Who got which words of the draft in the box, by the keys of its sends, so it
// lasts over a menu visit and ends with the account.
const received = new WeakMap();
function noteReceived(words, text, people) {
  words.set(text, new Map([...(words.get(text) ?? []), ...people.map((person) => [person.id, person.name])]));
}
function sentOutcome(result) {
  if (result.practice) return { kind: "practice", body: result.message.body };
  const conversations = Array.isArray(result.conversations) ? result.conversations : [];
  return { kind: "sent", count: conversations.length, conversationId: conversations.length === 1 ? conversations[0].id : null };
}

export function CrossChapterPeersSection({ api, onSent, onOpen }) {
  const { t } = useLang();
  const ids = { body: useId(), limit: useId(), search: useId() };
  const [state, setState] = useState({ phase: "loading", data: null, query: "" });
  const [draftQuery, setDraftQuery] = useState("");
  const [more, setMore] = useState({ loading: false, failed: false });
  const [selected, setSelected] = useState(() => new Map());
  const [body, setBody] = useState("");
  const [sending, setSending] = useState(false);
  const [muteBusy, setMuteBusy] = useState(false);
  const [muteFailure, setMuteFailure] = useState(null);
  // Synchronous write lock (#8435): refuses a second activation before
  // React commits the busy state.
  const busyWriteRef = useRef(new Set());
  // Words come back without their recipients, who are chosen again. The same
  // words to the same people go under one key until that send is answered.
  const draftKey = `cross-chapter-message:${api.sendScope || ""}`;
  const sends = useFormSends()(draftKey);
  // Whom words that came back were meant for, until somebody is chosen again.
  const before = useRef(/** @type {string[]|null|undefined} */ (null));
  const typed = () => ({ body, to: before.current === undefined ? [...selected.keys()].sort() : before.current });
  const latest = useRef({ draftKey, typed });
  useLayoutEffect(() => { latest.current = { draftKey, typed }; });
  const empty = () => { setBody(""); setSelected(new Map()); before.current = null; };
  const kept = useKeptForm(draftKey, {
    read: () => body.trim() ? typed() : null,
    restore: (value) => { setBody(value.body); setSelected(new Map()); before.current = value.to; },
    reset: empty,
    canDiscard: () => !sending,
    label: () => t("leave.message"),
  });
  const [outcome, setOutcome] = useState(null);
  // After a confirmed answer: exactly what was sent goes, also when it was
  // changed and put back meanwhile. The same words for more people stay for
  // those who do not have them yet. Answers whether such people are left.
  const settle = ({ text, to }) => {
    if (latest.current.draftKey !== draftKey) return false;
    const now = latest.current.typed();
    if (now.body.trim() !== text) return false;
    if (wasSent(now, text, to)) { empty(); return false; }
    if (before.current !== undefined) return false;
    setSelected((current) => new Map([...current].filter(([id]) => !to.includes(id))));
    return now.to.some((id) => !to.includes(id));
  };
  // A send of an earlier visit to this form was answered.
  useKeptAgain(draftKey, ({ name, stored, answer }) => {
    if (name === draftKey && stored && answer?.result && settle(answer)) setOutcome({ ...sentOutcome(answer.result), added: true });
  });
  // Said whenever these very words went to somebody: after coming back nobody is
  // chosen, and the same person could be chosen again.
  const have = [...(received.get(sends)?.get(body.trim())?.values() ?? [])];
  // Every list read (first load, search, retry) starts a new generation; a
  // page or list that answers for an older one is dropped,
  // so a slow Show more never lands under a newer search.
  const requests = useRequestGeneration(api);

  function load(query = state.query) {
    const request = requests.begin();
    setState({ phase: "loading", data: null, query });
    setMore({ loading: false, failed: false });
    return Promise.resolve().then(() => api.load({ query }))
      .then((data) => { if (request.isCurrent()) setState({ phase: "ready", data, query }); })
      .catch(() => { if (request.isCurrent()) setState({ phase: "error", data: null, query }); });
  }
  useEffect(() => {
    const request = requests.begin();
    // A new api starts over, as a new search does: the old rows, search and
    // next page go, and a Show more still in flight for the old one is
    // dropped, so its button must not stay busy (#8095).
    setState({ phase: "loading", data: null, query: "" });
    setDraftQuery("");
    setMore({ loading: false, failed: false });
    setMuteFailure(null);
    Promise.resolve().then(() => api.load({ query: "" }))
      .then((data) => { if (request.isCurrent()) setState({ phase: "ready", data, query: "" }); })
      .catch(() => { if (request.isCurrent()) setState({ phase: "error", data: null, query: "" }); });
  }, [api, requests]);

  if (state.phase === "loading") return <p role="status">{t("crossChapter.loading")}</p>;
  if (state.phase === "error") {
    return <div className="officer-contact">
      <p role="alert">{t("crossChapter.error")}</p>
      <button type="button" className="dialog-secondary" onClick={() => void load()}>{t("crossChapter.retry")}</button>
    </div>;
  }

  const { peers, muted, nextOffset } = state.data;
  const chosen = [...selected.values()];
  const room = CROSS_CHAPTER_SEND_LIMIT - selected.size;
  const unchosen = peers.filter((peer) => !selected.has(peer.id));
  const allShown = peers.length > 0 && unchosen.length === 0;
  const full = room <= 0;

  function toggle(peer, on) {
    setOutcome(null);
    before.current = undefined;
    setSelected((current) => {
      const next = new Map(current);
      if (on && next.size < CROSS_CHAPTER_SEND_LIMIT) next.set(peer.id, peer);
      if (!on) next.delete(peer.id);
      return next;
    });
  }
  function toggleAll(on) {
    setOutcome(null);
    before.current = undefined;
    setSelected((current) => {
      const next = new Map(current);
      if (on) for (const peer of peers) { if (next.size >= CROSS_CHAPTER_SEND_LIMIT) break; next.set(peer.id, peer); }
      else for (const peer of peers) next.delete(peer.id);
      return next;
    });
  }
  async function loadMore() {
    if (more.loading || nextOffset == null) return;
    const request = requests.capture();
    setMore({ loading: true, failed: false });
    try {
      const page = await api.load({ query: state.query, offset: nextOffset });
      if (!request.isCurrent()) return;
      setState((current) => {
        if (!request.isCurrent() || !current.data) return current;
        const seen = new Set(current.data.peers.map((peer) => peer.id));
        return { ...current, data: { ...current.data, peers: [...current.data.peers, ...page.peers.filter((peer) => !seen.has(peer.id))], nextOffset: page.nextOffset } };
      });
      setMore({ loading: false, failed: false });
    } catch {
      if (request.isCurrent()) setMore({ loading: false, failed: true });
    }
  }
  function send(event) {
    return prepareBusyWrite(busyWriteRef, "send", () => {
      event.preventDefault();
      const text = body.trim();
      if (!text || chosen.length === 0 || sending || kept.saving) return undefined;
      return () => sendNow(text);
    }, event);
  }
  async function sendNow(text) {
    setSending(true);
    setOutcome(null);
    const recipientIds = chosen.map((peer) => peer.id);
    const to = [...recipientIds].sort();
    const intent = operationIntent("cross-chapter-message", { scope: api.sendScope, recipientIds: to, body: text });
    try {
      // Keep this send tied to its draft, even if the box is emptied
      // and a different message starts before the answer comes back.
      const words = received.get(sends) ?? new Map();
      received.set(sends, words);
      const key = sends.begin(intent);
      const { result } = await kept.save(async () => ({ result: await api.send(recipientIds, text, key), text, to }));
      // A send superseded by an account change resolves to nothing.
      if (!result) { sends.refuse(intent); return; }
      sends.confirmOnly(intent);
      if (!result.practice) noteReceived(words, text, chosen);
      kept.forget((value) => wasSent(value, text, to));
      // Delivery still belongs in the inbox when the composer has moved on.
      if (!result.practice) onSent?.(result);
      const added = settle({ text, to });
      setOutcome({ ...sentOutcome(result), added });
    } catch (error) {
      failSend(sends, intent, error);
      // Postgres data or constraint errors refused the write. An unknown or
      // lost reply cannot establish whether the message went through.
      const rejected = /^(?:22|23)[0-9A-Z]{3}$/.test(String(error?.code ?? ""));
      const fallback = isUnconfirmedWrite(error) ? "offline.unconfirmed" : rejected ? "crossChapter.sendRejected" : "crossChapter.sendFailed";
      setOutcome({ kind: "error", key: rpcRefusalKey(error, fallback) });
    } finally {
      setSending(false);
    }
  }
  function setMute(next) {
    return runBusyWrite(busyWriteRef, "mute", () => setMuteNow(next));
  }

  async function setMuteNow(next) {
    if (muteBusy) return;
    setMuteBusy(true);
    setMuteFailure(null);
    try {
      const result = await api.setMute(next);
      setState((current) => ({ ...current, data: { ...current.data, muted: result?.muted === true } }));
    } catch (error) {
      setMuteFailure(rpcRefusalKey(error, isUnconfirmedWrite(error) ? "offline.unconfirmed" : "crossChapter.muteFailed"));
    } finally {
      setMuteBusy(false);
    }
  }

  return (
    <section className="officer-contact cross-chapter" aria-label={t("crossChapter.title")}>
      <p className="peer-contact__privacy">{t("crossChapter.body")}</p>
      <form className="cross-chapter__search" role="search" onSubmit={(event) => { event.preventDefault(); void load(draftQuery.trim()); }}>
        <label htmlFor={ids.search}>{t("crossChapter.search")}</label>
        <input id={ids.search} className="xus-input" type="search" maxLength={80} value={draftQuery} onChange={(event) => setDraftQuery(event.target.value)} />
        <button type="submit" className="dialog-secondary">{t("crossChapter.searchButton")}</button>
      </form>
      {peers.length === 0 && <p className="peer-contact__quiet">{state.query ? t("crossChapter.noMatch", { query: state.query }) : t("crossChapter.empty")}</p>}
      {(peers.length > 0 || chosen.length > 0) && <form data-kept={draftKey} onSubmit={send}>
        {peers.length > 0 && <fieldset className="cross-chapter__people" aria-describedby={ids.limit}>
          <legend>{t("crossChapter.pick")}</legend>
          <p id={ids.limit} className="peer-contact__quiet">{t("crossChapter.limit", { count: CROSS_CHAPTER_SEND_LIMIT })}</p>
          <label className="cross-chapter__person cross-chapter__person--all">
            <input type="checkbox" checked={allShown} disabled={!allShown && full} onChange={(event) => toggleAll(event.target.checked)} />
            <span><strong>{unchosen.length > room && !allShown ? t("crossChapter.selectFirst", { count: Math.max(room, 0) }) : t("crossChapter.selectAll", { count: peers.length })}</strong></span>
          </label>
          <ul className="officer-contact__list">
            {peers.map((peer) => {
              const checked = selected.has(peer.id);
              return <li key={peer.id}>
                <label className="cross-chapter__person">
                  <input type="checkbox" checked={checked} disabled={!checked && full} onChange={(event) => toggle(peer, event.target.checked)} />
                  <span>
                    <strong>{peer.name}</strong>
                    <small>{[crossChapterPeerRole(peer, t), peer.chapters.join(", ")].filter(Boolean).join(" · ")}</small>
                  </span>
                </label>
              </li>;
            })}
          </ul>
          {nextOffset != null && <BusyButton type="button" className="dialog-secondary" pending={more.loading} onClick={() => void loadMore()}>{more.loading ? t("crossChapter.loadingMore") : t("crossChapter.more")}</BusyButton>}
          {more.failed && <p role="alert">{t("crossChapter.moreFailed")}</p>}
        </fieldset>}
        {have.length > 0 && <p role="status" className="peer-contact__quiet">{t("crossChapter.alreadySent", { names: have.join(", ") })}</p>}
        {chosen.length > 0 && <p className="peer-contact__quiet">{t("crossChapter.chosen", { names: chosen.map((peer) => peer.name).join(", ") })}</p>}
        <label className="xus-field xus-field--wide" htmlFor={ids.body}>
          <span>{t("crossChapter.message")}</span>
          <textarea id={ids.body} className="xus-input" rows={4} maxLength={4000} data-sending={sending} data-unsaved={Boolean(body.trim())} value={body} onChange={(event) => {
            // Words in an empty box are a new message, which nobody has yet.
            if (!body.trim()) received.delete(sends);
            setOutcome(null);
            setBody(event.target.value);
          }} />
        </label>
        <BusyButton type="submit" className="dialog-primary" pending={sending || kept.saving} disabled={chosen.length === 0 || !body.trim()} disabledReason={t(chosen.length === 0 ? "crossChapter.pickFirst" : "inbox.messageRequired")}>
          {sending ? t("crossChapter.sending") : chosen.length === 1 ? t("crossChapter.sendOne", { name: chosen[0].name }) : t("crossChapter.sendMany", { count: chosen.length })}
        </BusyButton>
        {outcome?.kind === "error" && <p role="alert">{t(outcome.key)}</p>}
      </form>}
      {outcome?.kind === "sent" && <div role="status">
        <p>{outcome.count === 1 ? t("crossChapter.sentOne") : t("crossChapter.sentMany", { count: outcome.count })}</p>
        {outcome.conversationId && onOpen && <button type="button" className="dialog-secondary" onClick={() => onOpen(outcome.conversationId)}>{t("crossChapter.open")}</button>}
      </div>}
      {outcome?.kind === "practice" && <p role="status">{t(DEMO_MESSAGE_PRACTICE)} {outcome.body}</p>}
      {outcome?.added && <p role="status">{t("crossChapter.addedStay")}</p>}
      <label className="xus-field xus-field--check cross-chapter__mute">
        <BusyInput type="checkbox" checked={muted} pending={muteBusy} onChange={(event) => void setMute(event.target.checked)} />
        <span>{t("crossChapter.mute")}</span>
      </label>
      {muteFailure && <p role="alert">{t(muteFailure)}</p>}
      <p className="peer-contact__quiet">{t("crossChapter.muteHelp")}</p>
    </section>
  );
}
