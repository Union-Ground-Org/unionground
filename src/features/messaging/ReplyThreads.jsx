import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { BusyButton } from '../../components/BusyControls.jsx';
import { Dialog } from '../../components/Dialog.jsx';
import { useLang } from '../../lib/LanguageContext.jsx';
import { useRequestGeneration } from '../../lib/useRequestGeneration.js';
import { isUnansweredWrite } from '../../lib/outbox.js';
import { duringTypedTextWrite, useStepUpText } from '../../lib/stepUpText.js';
import { createDraftSends, failSend } from './draftSends.js';
import { postBody, spaceName } from '../../lib/bilingualContent.js';
import { SharedChart } from '../pulse/ui/SharedChart.jsx';
import { chartReference, messageWords } from './sharedChart.js';
import { postAuthorName } from '../../lib/postAuthor.js';
import { RemovedChannelPost } from './ChannelPostModeration.jsx';
import { channelPostingErrorKey, isRemovedChannelPost } from './channelModeration.js';
import { BlockedPostLine } from './BlockedPostLine.jsx';
import { countUnreadReplyThreads, loadReplyThreadPage, loadReplyThreads, markReplyThreadRead } from './replyThreadsApi.js';
import './replyThreads.css';

// The server refuses a thread page with 42501 when
// the person can no longer read it (removed from the channel, the root gone,
// or a session that must step up). That is access loss, not a dropped
// connection: what was shown goes and Send stops, while typed text stays.
const accessLost = (error) => String(error?.code) === '42501' || error?.status === 403;

export function useReplyThreadsCount(client, scope) {
  const [value, setValue] = useState(null);
  const requests = useRequestGeneration(scope);
  useEffect(() => {
    setValue(null);
    const load = () => {
      const request = requests.begin();
      if (client) void countUnreadReplyThreads(client).then(
        (n) => { if (request.isCurrent()) setValue({ scope, count: n }); },
        () => { if (request.isCurrent()) setValue(null); },
      );
    };
    load();
    if (!client) return;
    const refresh = () => { if (document.visibilityState === 'visible') load(); };
    const timer = setInterval(refresh, 30_000);
    document.addEventListener('visibilitychange', refresh);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', refresh); };
  }, [client, scope, requests]);
  return [value?.scope === scope ? value.count : null, (n) => setValue({ scope, count: n })];
}

export function ReplyThreadsList({ client, scope, onOpen, onCount = () => {}, formatWhen = null }) {
  const { t, lang } = useLang();
  const requests = useRequestGeneration(scope);
  const mutations = useRequestGeneration(scope);
  const [state, setState] = useState({ scope: null, phase: 'loading', page: null, cursor: null });
  const [marking, setMarking] = useState(null);
  const [failure, setFailure] = useState(null);
  const pendingMutation = useRef(null);
  const countCallback = useRef(onCount);
  countCallback.current = onCount;
  const cursorNow = useRef(null);
  cursorNow.current = state.cursor;
  const shown = state.scope === scope ? state : { phase: 'loading', page: null, cursor: null };
  const readyNow = useRef(false);
  readyNow.current = shown.phase === 'ready';
  const section = useRef(null);
  const heading = useRef(null);
  const refocus = useRef(false);
  // Ledger 1779 F3: the automatic refresh keeps the ready list on screen, so
  // the control a person is on stays mounted; rows are keyed by root.
  const load = useCallback((cursor = null, { background = false } = {}) => {
    const request = requests.begin();
    if (!background) {
      setState({ scope, phase: 'loading', page: null, cursor });
      setFailure(null);
    }
    const settle = (next) => {
      refocus.current = background && Boolean(section.current?.contains(document.activeElement));
      setState(next);
    };
    return loadReplyThreads(client, cursor).then((page) => {
      if (!request.isCurrent()) return;
      settle({ scope, phase: 'ready', page, cursor });
      countCallback.current(page.unreadCount);
    }, () => {
      if (request.isCurrent()) settle({ scope, phase: 'error', page: null, cursor });
    });
  }, [client, scope, requests]);
  // A focused row the refresh no longer lists, or a refresh that failed,
  // hands focus to the Threads heading instead of dropping it on the page.
  useLayoutEffect(() => {
    if (!refocus.current) return;
    refocus.current = false;
    if (!section.current?.contains(document.activeElement)) heading.current?.focus();
  }, [state]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { pendingMutation.current = null; setMarking(null); }, [mutations]);
  useEffect(() => {
    const refresh = () => { if (document.visibilityState === 'visible') void load(cursorNow.current, { background: readyNow.current }); };
    const timer = setInterval(refresh, 30_000);
    document.addEventListener('visibilitychange', refresh);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', refresh); };
  }, [load]);
  async function mark(row) {
    if (pendingMutation.current?.isCurrent()) return;
    const mutation = mutations.begin();
    pendingMutation.current = mutation;
    const request = requests.capture();
    setMarking(row.rootId); setFailure(null);
    try {
      await markReplyThreadRead(client, row.rootId, row.newestReply);
      const page = await loadReplyThreads(client, shown.cursor);
      if (!request.isCurrent()) return;
      setState({ scope, phase: 'ready', page, cursor: shown.cursor });
      countCallback.current(page.unreadCount);
    } catch {
      if (request.isCurrent()) setFailure(row.rootId);
    } finally {
      if (pendingMutation.current === mutation) {
        pendingMutation.current = null;
        if (mutation.isCurrent()) setMarking(null);
      }
    }
  }
  return <section ref={section} className="reply-threads" aria-label={t('replyThreads.title')}>
    <header className="reply-threads__head"><h2 ref={heading} tabIndex={-1}>{t('replyThreads.title')}</h2>
      <button type="button" className="dialog-secondary" onClick={() => void load()}>{t('replyThreads.refresh')}</button></header>
    <p>{t('replyThreads.explainer')}</p>
    {shown.phase === 'loading' ? <p role="status">{t('replyThreads.loading')}</p>
      : shown.phase === 'error' ? <div><p role="alert">{t('replyThreads.loadFailed')}</p>
        <button type="button" className="dialog-secondary" onClick={() => void load(state.cursor)}>{t('replyThreads.retry')}</button></div>
        : <>
          <p role="status">{t(shown.page.unreadCount === 1 ? 'replyThreads.unreadCount.one' : 'replyThreads.unreadCount', { n: shown.page.unreadCount })}</p>
          {shown.page.items.length === 0 && <p>{t('replyThreads.empty')}</p>}
          <ul className="reply-threads__rows">{shown.page.items.map((row) => <li key={row.rootId}>
            <div className="reply-threads__head"><button type="button" className="reply-threads__open" onClick={() => onOpen(row, false)}>{spaceName({ name: row.channelName, name_es: row.channelNameEs }, lang)}</button>
              {row.unreadReplies > 0 && <strong>{t('replyThreads.unread')}</strong>}</div>
            <p>{row.people.map((name) => postAuthorName(name, t)).join(', ')}</p>
            <p>{row.root.hidden ? t('channelBlocks.blocked') : <><strong>{postAuthorName(row.root.author_name, t)}</strong> {messageWords(postBody(row.root, lang), t)}</>}</p>
            <p>{t(row.replyCount === 1 ? 'replyThreads.replies.one' : 'replyThreads.replies', { n: row.replyCount })}</p>
            <p>{row.newestReply.hidden ? t('channelBlocks.blocked') : <><strong>{postAuthorName(row.newestReply.author_name, t)}</strong> {messageWords(postBody(row.newestReply, lang), t)}</>}</p>
            {formatWhen && <time dateTime={row.lastActivityAt}>{formatWhen(row.lastActivityAt)}</time>}
            <div className="reply-threads__actions">
              <BusyButton type="button" className="dialog-secondary" pending={marking === row.rootId} onClick={() => void mark(row)}>{t('replyThreads.markRead')}</BusyButton>
              <button type="button" className="dialog-primary" onClick={() => onOpen(row, true)}>{t('replyThreads.reply')}</button>
            </div>
            {failure === row.rootId && <p role="alert">{t('replyThreads.markFailed')}</p>}
          </li>)}</ul>
          <nav className="reply-threads__actions" aria-label={t('replyThreads.pages')}>
            {shown.cursor && <button type="button" className="dialog-secondary" onClick={() => void load()}>{t('replyThreads.newest')}</button>}
            {shown.page.hasMore && <button type="button" className="dialog-secondary" onClick={() => void load(shown.page.nextCursor)}>{t('replyThreads.older')}</button>}
          </nav>
        </>}
  </section>;
}

export function ChannelReplyReader(props) {
  return <ScopedChannelReplyReader key={JSON.stringify([props.scope, props.rootId])} {...props} />;
}

function ScopedChannelReplyReader({ client, scope, rootId, channelId, threadId, title, readyToReply = false, messagingApi, practicePosts = null, onClose }) {
  const { t, lang } = useLang();
  const requests = useRequestGeneration(scope);
  const writes = useRequestGeneration(scope);
  const [state, setState] = useState({ phase: 'loading', parent: null, replies: [], hasMore: false, cursor: null });
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [sendError, setSendError] = useState(null);
  const [readError, setReadError] = useState(false);
  const [moreError, setMoreError] = useState(false);
  const [moreBusy, setMoreBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [practiceReplies, setPracticeReplies] = useState(() => (practicePosts || []).filter((post) => post.parent_post_id === rootId));
  const [opened, setOpened] = useState(() => new Set());
  const replyKey = `channel-reply:${rootId}`;
  useStepUpText(replyKey, () => (draft.trim() ? draft : null), (kept) => setDraft((current) => current || kept));
  // One key per reply until it is accepted or the box is emptied, so
  // sending again after a lost answer is the same reply.
  const [sends] = useState(createDraftSends);
  const working = useRef(false);
  const paging = useRef(false);
  const field = useRef(null);
  const draftNow = useRef(draft);
  draftNow.current = draft;
  const phaseNow = useRef(state.phase);
  phaseNow.current = state.phase;
  const watermark = useRef(null);
  const pageStart = useRef(null);
  const failedPage = useRef(null);
  const delivery = useRef({ epoch: 0, locked: false, checkEpoch: null });
  const mark = useCallback(async (reply, request) => {
    if (!reply) return;
    watermark.current = reply;
    try { await markReplyThreadRead(client, rootId, reply); }
    catch { if (request.isCurrent()) setReadError(true); }
  }, [client, rootId]);
  const read = useCallback(async (cursor = null, { background = false, checkDelivery = false } = {}) => {
    const request = requests.begin();
    const checkEpoch = checkDelivery ? delivery.current.epoch
      : !background && cursor ? delivery.current.checkEpoch : null;
    if (checkDelivery || (!background && !cursor)) delivery.current.checkEpoch = checkEpoch;
    if (!cursor && !background) {
      setState({ phase: 'loading', parent: null, replies: [], hasMore: false, cursor: null });
      paging.current = false; setMoreBusy(false);
    }
    else if (!background) setMoreBusy(true);
    setMoreError(false); setReadError(false);
    try {
      const page = await loadReplyThreadPage(client, rootId, channelId, cursor);
      if (!request.isCurrent()) return;
      const last = page.replies.at(-1) ?? null;
      pageStart.current = cursor;
      setState({ phase: 'ready', parent: page.parent, replies: page.replies,
        hasMore: page.hasMore, after: cursor, cursor: last ? { created_at: last.created_at, id: last.id } : cursor });
      // Only a complete check begun after an unknown send is delivery proof.
      // Earlier in-flight reads and ordinary page refreshes cannot unlock it.
      if (!page.hasMore && checkEpoch !== null && checkEpoch === delivery.current.epoch) {
        delivery.current.locked = false;
        delivery.current.checkEpoch = null;
        setUncertain(false);
      }
      void mark(last, request);
    } catch (error) {
      if (!request.isCurrent()) return;
      failedPage.current = cursor;
      if (accessLost(error)) setState({ phase: 'unavailable', parent: null, replies: [], hasMore: false, cursor: null });
      else if (cursor || background) setMoreError(true);
      else setState({ phase: 'error', parent: null, replies: [], hasMore: false, cursor: null });
    } finally {
      if (request.isCurrent()) { setMoreBusy(false); paging.current = false; }
    }
  }, [channelId, client, mark, requests, rootId]);
  useEffect(() => { void read(); }, [read]);
  useEffect(() => {
    if (readyToReply && state.phase === 'ready') field.current?.focus();
  }, [readyToReply, state.phase]);
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === 'visible' && !paging.current && !working.current && !delivery.current.locked) {
        void read(pageStart.current, { background: true });
      }
    };
    const timer = setInterval(refresh, 30_000);
    document.addEventListener('visibilitychange', refresh);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', refresh); };
  }, [read]);
  async function send(event) {
    event?.preventDefault();
    if (working.current || delivery.current.locked || uncertain || !draft.trim() || state.phase !== 'ready') return;
    working.current = true; setBusy(true); setSendError(null);
    const body = draft.trim();
    const submitted = draft;
    const request = writes.capture();
    try {
      const result = await duringTypedTextWrite(replyKey, async () => {
        const sent = messagingApi.practiceMessageAction
          ? await messagingApi.practiceMessageAction('channel', { ...state.parent, thread_id: threadId }, 'reply', body)
          : await messagingApi.messageAction('channel', rootId, 'reply', body, sends.begin(body));
        if (!sent?.id) throw Object.assign(new Error('Reply not confirmed'), { unconfirmed: true });
        // Words written before this answer still wait in the box. The same ones
        // keep this key; with others only this send is over, not the draft, so a
        // reply whose answer was lost keeps its own.
        const held = draftNow.current === submitted ? '' : draftNow.current.trim();
        if (!held) sends.confirm(body);
        else if (held === body) sends.arrived(body);
        else sends.confirmOnly(body);
        return sent;
      }, { sent: (typed) => typed.trim() === body });
      if (!request.isCurrent()) return;
      if (draftNow.current === submitted) setDraft('');
      // A list read from before this reply was confirmed no longer counts.
      // One that was loading the page starts again.
      requests.invalidate(); setMoreBusy(false); paging.current = false;
      if (phaseNow.current === 'loading') void read();
      // A confirmed own reply does not advance the read watermark past any
      // incoming replies on pages the reader has not opened yet.
      if (messagingApi.practiceMessageAction) {
        // Nothing was sent. The shell's notice and the label on the reply say so.
        setPracticeReplies((rows) => [...rows.filter((row) => row.id !== result.id), result]);
      } else {
        setState((old) => old.hasMore ? old : { ...old, replies: [...old.replies.filter((row) => row.id !== result.id), result].slice(-50) });
        setSendError('replyThreads.sent');
      }
    } catch (error) {
      const again = failSend(sends, body, error);
      if (request.isCurrent() && again) {
        // Under its key it can go again as the same reply: nothing to check first.
        // The replies are read again, so one that did arrive shows.
        setSendError('offline.unconfirmed');
        void read(pageStart.current, { background: true });
      } else if (request.isCurrent()) {
        const unknown = error.unconfirmed || isUnansweredWrite(error);
        if (unknown) {
          delivery.current.epoch += 1;
          delivery.current.locked = true;
          delivery.current.checkEpoch = null;
        }
        setUncertain(Boolean(unknown));
        setSendError(unknown ? 'replyThreads.unconfirmed' : channelPostingErrorKey(error) || 'replyThreads.sendFailed');
      }
    } finally {
      working.current = false;
      if (request.isCurrent()) setBusy(false);
    }
  }
  // A message by a person the reader blocked is one quiet line until
  // the reader opens it, for this visit only.
  const seen = (row) => !row.hidden || opened.has(row.id);
  const blockedLine = (row) => row.hidden && <BlockedPostLine t={t} open={opened.has(row.id)} onToggle={() => setOpened((current) => {
    const next = new Set(current);
    if (!next.delete(row.id)) next.add(row.id);
    return next;
  })} />;
  // Local demo replies belong at the end of this scoped thread, never in its
  // server cursor or read watermark. A later server echo wins by identity.
  const shownReplies = state.hasMore ? state.replies : [...state.replies,
    ...practiceReplies.filter((reply) => !state.replies.some((row) => row.id === reply.id))];
  return <Dialog title={title} eyebrow={t('replyThreads.title')} size="detail" onClose={onClose}>
    <div className="reply-threads">
      {state.phase === 'loading' ? <p role="status">{t('replyThreads.loading')}</p> : state.phase === 'error' || state.phase === 'unavailable'
        ? <div><p role="alert">{t(state.phase === 'unavailable' ? 'inbox.sourceUnavailable' : 'replyThreads.loadFailed')}</p><button type="button" className="dialog-secondary" onClick={() => void read()}>{t('replyThreads.retry')}</button></div>
        : <>
          {isRemovedChannelPost(state.parent) ? <div className="reply-threads__body"><RemovedChannelPost lang={lang} post={state.parent} /></div>
            : <div className="reply-threads__body">{blockedLine(state.parent)}{seen(state.parent) && <p><strong>{postAuthorName(state.parent.author_name, t)}</strong> {messageWords(postBody(state.parent, lang), t)}</p>}</div>}
          {!isRemovedChannelPost(state.parent) && seen(state.parent) && chartReference(postBody(state.parent, lang)) && <SharedChart id={chartReference(postBody(state.parent, lang))} />}
          <ol className="reply-threads__rows">{shownReplies.map((reply) => <li key={reply.id}>{isRemovedChannelPost(reply) ? <RemovedChannelPost lang={lang} post={reply} /> : <>{blockedLine(reply)}{seen(reply) && <><strong>{postAuthorName(reply.author_name, t)}</strong>{chartReference(postBody(reply, lang)) ? <SharedChart id={chartReference(postBody(reply, lang))} /> : <p>{postBody(reply, lang)}</p>}{reply.practice && <small>{t('inbox.demoMessageLabel')}</small>}</>}</>}</li>)}</ol>
          {state.after && <button type="button" className="dialog-secondary" onClick={() => void read()}>{t('replyThreads.firstReplies')}</button>}
          {moreError && <p role="alert">{t('replyThreads.loadFailed')}{!state.hasMore && <BusyButton type="button" className="dialog-secondary" pending={moreBusy} onClick={() => void read(failedPage.current)}>{t('replyThreads.retry')}</BusyButton>}</p>}
          {state.hasMore && <BusyButton type="button" pending={moreBusy} className="dialog-secondary" onClick={() => {
            if (paging.current) return;
            paging.current = true; void read(moreError ? failedPage.current : state.cursor);
          }}>{t(moreError ? 'replyThreads.retry' : 'replyThreads.moreReplies')}</BusyButton>}
          {readError && <p role="alert">{t('replyThreads.markFailed')} <button type="button" className="dialog-secondary" onClick={() => { setReadError(false); void mark(watermark.current, requests.capture()); }}>{t('replyThreads.retry')}</button></p>}
        </>}
      {sendError && <p role={sendError === 'replyThreads.sent' ? 'status' : 'alert'}>{t(sendError === 'offline.unconfirmed' && sends.canRepeat(draft.trim()) ? 'offline.unconfirmedMessage' : sendError)}</p>}
      {uncertain && <button type="button" className="dialog-secondary" onClick={() => void read(null, { checkDelivery: true })}>{t('replyThreads.checkDelivery')}</button>}
      <form className="reply-threads__composer" onSubmit={send}>
        <label>{t('replyThreads.write')}<textarea ref={field} value={draft} maxLength={4000} onChange={(event) => { if (!event.target.value.trim()) sends.clear(); setDraft(event.target.value); }} /></label>
        {/* blocked-control: the read/delivery check names why sending waits. */}
        <BusyButton className="dialog-primary" pending={busy} disabled={!draft.trim() || uncertain || state.phase !== 'ready' || !messagingApi?.messageAction}>{t(sendError === 'replyThreads.sendFailed' || sendError === 'offline.unconfirmed' ? 'replyThreads.retrySend' : 'replyThreads.send')}</BusyButton>
      </form>
    </div>
  </Dialog>;
}
