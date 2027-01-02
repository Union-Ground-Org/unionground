import { TASK_MESSAGE_MAX, taskMessageBlock, taskMessageLength } from "../../lib/shared-core/taskMessageLimit.js";
import { DEMO_MESSAGE_PRACTICE } from "../messaging/demoPractice.js";
import { eventHasPassed } from '../../lib/eventModel.js';
import { formatGroupMoment } from '../../lib/i18n/zonedDates.js';
import { useContext, useEffect, useId, useImperativeHandle, useRef, useState } from 'react';
import { AlarmClock, ChevronDown, MessageSquare, Zap } from 'lucide-react';
import { usesFernLayout, WorkspaceThemeContext } from '../../lib/workspaceTheme.js';
import { useLang, useOrganizationTranslator } from '../../lib/LanguageContext.jsx';
import { useDropForms, useKeptForm } from '../../lib/keptDrafts.jsx';
import { ReminderTimePicker } from '../../components/ReminderTimePicker.jsx';
import { MessageLengthHint } from '../messaging/MessageLengthHint.jsx';
import { connectedRecordActions } from './actions.js';
import { CONNECTED_MESSAGE_LIMITS, newConnectedRequestId } from './api.js';
import { EventContactSettings } from './EventContactSettings.jsx';
import { EventDiscussion } from './EventDiscussion.jsx';
import { BusyButton, BusyFieldset, BusyTextarea } from '../../components/BusyControls.jsx';
import { isConfirmedRefusal } from '../../lib/outbox.js';
import { sharedDemoPracticeRefusalKey } from '../../lib/rpcErrorText.js';
import { isStepUpRequired } from '../../lib/sessionRestriction.js';
import { duringTypedTextWrite, forgetTypedText, takeTypedText, TypedTextOwnerContext, useStepUpText } from '../../lib/stepUpText.js';
import './connectedWorkflows.css';
import SpokenMessage from "../../components/SpokenMessage.jsx";
const COMPOSER_BODY_MAX = 2000;
const ACTION_REFUSALS = new Map([
  ['42501', { key: 'connectedWorkflows.actions.accessRequired', refresh: true }],
  ['not_authorized', { key: 'connectedWorkflows.actions.accessRequired', refresh: true }],
  ['scope_changed', { key: 'connectedWorkflows.actions.scopeChanged', refresh: true }],
  ['source_unavailable', { key: 'connectedWorkflows.actions.unavailable', refresh: true }],
  ['source_removed', { key: 'connectedWorkflows.actions.unavailable', refresh: true }],
  ['organizer_changed', { key: 'connectedWorkflows.actions.organizerChanged', refresh: true }],
  ['recipient_unavailable', { key: 'connectedWorkflows.actions.recipientUnavailable', refresh: true }],
  ['event_cancelled', { key: 'connectedWorkflows.actions.cancelled', refresh: true }],
  ['opt_in_required', { key: 'connectedWorkflows.actions.contactPermissionRequired', refresh: true }],
  ['organizer_cannot_opt_in', { key: 'connectedWorkflows.actions.organizerCannotOptIn' }],
  ['organizer_unavailable', { key: 'connectedWorkflows.actions.organizerUnavailable' }],
  ['rate_limited', { key: 'connectedWorkflows.actions.reminderLimit' }],
  ['organizer_required', { key: 'connectedWorkflows.actions.organizerRequired' }],
]);

function actionRefusal(result) {
  return ACTION_REFUSALS.get(result?.reason) ?? ACTION_REFUSALS.get(result?.code);
}

// The facade answers in its own codes; only the database's own words, or a
// message it never sent, prove that nobody received this one.
function messageNotSent({ code, cause, status }) {
  if (!cause) return code === 'invalid_input';
  return isStepUpRequired(cause) || isConfirmedRefusal({ code: cause.code, message: cause.message, status });
}

export function ConnectedRecordActions(props) {
  const { reference, scopeKey = '' } = props;
  return <RecordActions key={JSON.stringify([scopeKey, reference?.kind, reference?.id, reference?.organizationId, reference?.chapterId])} {...props} />;
}

// A closed copy of the same row must not take the open composer's draft.
// Reopening checks access and reloads the recipient list before mounting this.
function RecordMessageDraft({ name, body, requestId, restore, reset, sending, label, forgetRef }) {
  const { forget } = useKeptForm(name, {
    read: () => body.trim() ? { body, request: requestId.current } : null,
    restore: (value) => { restore(value.body); requestId.current = value.request; },
    reset,
    canDiscard: () => !sending,
    label: () => label,
  });
  useImperativeHandle(forgetRef, () => forget, [forget]);
  return null;
}

function RecordActions({ reference, api, eventSchedule, staffAccess = false, onNavigate, onOpenTask, onNotice = () => {} }) {
  const { lang, t: appText } = useLang();
  const workspaceTheme = useContext(WorkspaceThemeContext);
  const fernTask = usesFernLayout(workspaceTheme) && reference?.kind === 'task';
  const organizationTranslate = useOrganizationTranslator(lang);
  const t = (key, vars) => organizationTranslate(key, vars);

  const id = useId();
  const [expanded, setExpanded] = useState(false);
  const [context, setContext] = useState(null);
  const [busy, setBusy] = useState(false);
  // Only while a message is on its way: a window that holds this box then stays
  // open (features/messaging/useTypedTextGuard.js).
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [retryMessage, setRetryMessage] = useState(false);
  const [organizerNotice, setOrganizerNotice] = useState('');
  const [receiptKey, setReceiptKey] = useState(null);
  const [compose, setCompose] = useState(null);
  const [body, setBody] = useState('');
  const [practiceMessage, setPracticeMessage] = useState(null);
  const [recipients, setRecipients] = useState([]);
  const [selected, setSelected] = useState([]);
  const [nextCursor, setNextCursor] = useState(null);
  const working = useRef(false);
  const alive = useRef(true);
  const requestId = useRef(null);
  const forgetRef = useRef(null);
  const panelRef = useRef(null);
  const reminderActionRef = useRef(null);
  const reminderPickerRef = useRef(null);
  const revealRef = useRef(false);
  // Whom the message was for, while a refusal hides the box.
  const hidden = useRef(null);
  const owner = useContext(TypedTextOwnerContext);
  const messageKey = `record-message:${reference?.kind}:${reference?.id}`;
  // Joined only while this panel holds a message: the same record can be on the
  // page twice, and a closed panel has nothing to say.
  const written = compose === 'message' || Boolean(body);
  const draftName = written && ['private_message', 'task_message'].includes(reference?.kind)
    ? JSON.stringify([messageKey, reference.organizationId, reference.chapterId]) : null;
  const dropDraft = useDropForms();
  useStepUpText(written ? messageKey : null, () => (body.trim()
    ? { body, ...(compose === 'message' ? { selected, listed: recipients.length } : hidden.current ?? { selected: [], listed: 0 }) } : null));
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  // REQ-UG-FIRST-CLICK-AND-DEAD-CONTROLS-20261030: the panel opens in
  // flow under its row. On a row near the bottom of the window it opened out
  // of sight, so Actions looked like it did nothing. Bring the panel into view
  // when it opens and once more when its first choices arrive; later work in
  // the panel never moves the page.
  useEffect(() => {
    if (!expanded || !revealRef.current) return;
    panelRef.current?.scrollIntoView?.({ block: 'nearest' });
    if (!busy) revealRef.current = false;
  }, [expanded, busy]);

  if (!api || !reference?.id) return null;

  async function run(work, action, sends = false) {
    if (working.current) return;
    working.current = true; setBusy(true); setSending(sends); setError('');
    if (action !== 'message') setRetryMessage(false);
    try { await work(); }
    catch (failure) {
      if (alive.current) {
        // Practice in the shared demo is no lost access: the panel and the choice stay.
        const practice = sharedDemoPracticeRefusalKey(failure?.cause);
        if (practice) { setError(appText(practice)); return; }
        const refusal = actionRefusal(failure);
        if (refusal?.refresh) {
          hideComposerAfterRefusal(action);
          setContext(null);
        }
        setError(t(refusal?.key ?? 'connectedWorkflows.actions.failed'));
      }
    }
    finally { if (alive.current) { working.current = false; setBusy(false); setSending(false); } }
  }

  async function checked(action) {
    const current = await api.context(reference);
    if (!alive.current) return null;
    setContext(current);
    if (!current?.available) {
      hideComposerAfterRefusal(action);
      setError(t(actionRefusal(current)?.key ?? 'connectedWorkflows.actions.unavailable'));
      return null;
    }
    if (action === 'message' && !current.canMessage) {
      hideComposerAfterRefusal(action);
      setError(t(ACTION_REFUSALS.get(current.reasons?.message)?.key ?? 'connectedWorkflows.actions.unavailable'));
      return null;
    }
    return eventHasPassed(eventSchedule) ? { ...current, canRemind: false } : current;
  }

  function hideComposer() {
    setCompose(null); setSelected([]); setRecipients([]); setNextCursor(null);
  }

  function hideComposerAfterRefusal(action) {
    if (action === 'message' && compose === 'message') {
      setRetryMessage(true);
      hidden.current = { selected, listed: recipients.length };
    }
    hideComposer();
  }

  function closeComposer() {
    if (written) forgetTypedText(messageKey);
    hidden.current = null;
    hideComposer();
    setRetryMessage(false);
    setBody('');
    requestId.current = null;
    // The keeper compares the snapshot again on unmount, after the key reset.
    if (draftName) dropDraft(draftName);
  }

  async function choose(action) {
    await run(async () => {
      setReceiptKey(null);
      const current = await checked(action);
      if (!current || !connectedRecordActions(current, { staffAccess }).some((item) => item.id === action)) return;
      if (action === 'message') {
        const page = await api.recipients(reference);
        if (!alive.current) return;
        if (page.status === 'unavailable' || page.available === false) {
          hideComposerAfterRefusal(action);
          setContext(null);
          setError(t(actionRefusal(page)?.key ?? 'connectedWorkflows.actions.unavailable'));
          return;
        }
        hideComposer();
        setRetryMessage(false);
        setRecipients(page.items); setNextCursor(page.nextCursor); setCompose('message');
        const kept = body.trim() ? undefined : takeTypedText(messageKey, owner);
        if (kept) { setBody(kept.body); await chooseAgain(kept, page); }
      } else if (action === 'remind' || action === 'source') {
        closeComposer(); setCompose(action);
      } else if (action === 'createTask') {
        const result = await api.createTask(reference);
        if (!alive.current) return;
        setContext({ ...current, linkedTask: result.task });
        const key = 'connectedWorkflows.actions.taskReady';
        const panel = panelRef.current;
        if (!panel || panel.closest('[hidden], details:not([open]), .dialog-backdrop[data-state="closing"]')) onNotice(t(key));
        else setReceiptKey(key);
      } else if (action === 'openTask') {
        await onOpenTask?.(current.linkedTask, reference);
      } else if (action === 'discussion') {
        if (reference.kind === 'event') { closeComposer(); setCompose('discussion'); }
        else await onNavigate?.(current.discussionHref, current);
      }
    }, action);
  }

  // After a sign-in only people the list still names are chosen again, looking
  // no further than the member had. The count beside the list shows the rest.
  async function chooseAgain({ selected: wanted, listed }, first) {
    let people = first.items;
    let cursor = first.nextCursor;
    const listedNow = () => wanted.filter((personId) => people.some((person) => person.id === personId));
    setSelected(listedNow());
    try {
      while (cursor && people.length < listed && listedNow().length < wanted.length) {
        const page = await api.recipients(reference, cursor);
        if (!alive.current || page.status === 'unavailable' || page.available === false) return;
        people = [...new Map([...people, ...page.items].map((person) => [person.id, person])).values()];
        cursor = page.nextCursor;
        setRecipients(people); setNextCursor(cursor); setSelected(listedNow());
      }
    } catch { /* swallow-ok: the words and the people found so far are on screen; More people reads on */ }
  }

  const reminderAvailable = !eventHasPassed(eventSchedule);
  const choices = connectedRecordActions(context, { staffAccess }).filter((action) => reminderAvailable || action.id !== 'remind');
  const { maxRecipients } = CONNECTED_MESSAGE_LIMITS;
  const atRecipientLimit = selected.length >= maxRecipients;
  // The held Send names what is missing (a recipient, then the message).
  const task = reference.kind === 'task';
  const taskLength = task ? taskMessageLength(body) : undefined;
  const over = task && taskMessageBlock(body) === 'tooLong';
  const sendHold = !selected.length ? t('connectedWorkflows.actions.sendNeedsRecipient')
    : !body.trim() ? t('connectedWorkflows.actions.sendNeedsBody')
      : over ? t('tasks.messageTooLong', { max: TASK_MESSAGE_MAX, over: taskLength - TASK_MESSAGE_MAX }) : null;
  return <div className={fernTask ? "connected-actions fern-work-actions" : "connected-actions"}>
    {draftName && <RecordMessageDraft name={draftName} body={body} requestId={requestId} restore={setBody} forgetRef={forgetRef}
      reset={() => { setBody(''); setSelected([]); requestId.current = null; hidden.current = null; }}
      sending={sending} label={appText('leave.message')} />}
    <BusyButton type="button" className="connected-actions__trigger" aria-expanded={expanded} aria-controls={id} pending={busy} onClick={() => {
      if (expanded) { setExpanded(false); setOrganizerNotice(''); setReceiptKey(null); closeComposer(); return; }
      revealRef.current = true; setExpanded(true); void run(checked);
    }}>
      {fernTask && <Zap size={16} aria-hidden="true" />}
      {busy ? t('connectedWorkflows.actions.loading') : t('connectedWorkflows.actions.actions')}
      {fernTask && <ChevronDown size={16} aria-hidden="true" />}
    </BusyButton>
    {expanded && <div ref={panelRef} id={id} className="connected-actions__panel">
      {context?.cancelled && <p role="status">{t('connectedWorkflows.actions.cancelled')}</p>}
      {context?.timezone?.startsAt && <p className="connected-actions__meta">{formatGroupMoment(context.timezone.startsAt, lang, context.timezone.eventZone)}</p>}
      <div role="group" aria-label={t('connectedWorkflows.actions.actions')} className="connected-actions__choices">
        {/* Create and Open are mutually exclusive. Reuse the key to keep focus after creation. */}
        {choices.map((action) => <BusyButton key={action.id === 'openTask' ? 'createTask' : action.id} ref={action.id === 'remind' ? reminderActionRef : undefined} type="button" className="connected-actions__button" pending={busy} onClick={() => void choose(action.id)}>
          {fernTask && action.id === 'message' && <MessageSquare size={16} aria-hidden="true" />}
          {fernTask && action.id === 'remind' && <AlarmClock size={16} aria-hidden="true" />}
          {t(`connectedWorkflows.actions.${action.id}`)}
        </BusyButton>)}
      </div>
      <SpokenMessage as="div" className="connected-actions__meta">{receiptKey ? t(receiptKey) : ''}</SpokenMessage>
      {context?.available && !choices.length && <p>{t('connectedWorkflows.actions.empty')}</p>}
      <EventContactSettings key={context?.organizer?.id || 'unassigned'} reference={reference} context={context} api={api} staffAccess={staffAccess} busy={busy} run={run} refresh={checked} onNotice={setOrganizerNotice} />
      {reference.kind === 'event' && <SpokenMessage as="div">{organizerNotice}</SpokenMessage>}
      {compose === 'discussion' && <EventDiscussion reference={reference} context={context} api={api} />}
      {compose === 'remind' && reminderAvailable && <div ref={reminderPickerRef}><ReminderTimePicker title={t('connectedWorkflows.ConnectedRecordActions.reminderTitle')} busy={busy} onCancel={() => { setError(''); closeComposer(); }} onConfirm={(remindAt) => run(async () => {
        const current = await checked();
        if (!current?.canRemind) { closeComposer(); setError(t('connectedWorkflows.actions.unavailable')); return; }
        await api.remind(reference, remindAt);
        if (alive.current) {
          if (reminderPickerRef.current?.contains(document.activeElement)) reminderActionRef.current?.focus();
          closeComposer();
          setReceiptKey('connectedWorkflows.actions.reminderSet');
        }
      })} /></div>}
      {error && <div role="alert"><p>{error}</p>{compose !== 'remind' && <BusyButton type="button" className="connected-actions__button" pending={busy} onClick={() => {
        if (retryMessage) void choose('message');
        else void run(checked);
      }}>{t('connectedWorkflows.actions.retry')}</BusyButton>}</div>}
      {compose === 'source' && <div className="connected-actions__choices">
        {(context?.sourceLinks || []).map((source) => <BusyButton type="button" className="connected-actions__button" key={JSON.stringify(source.reference)} pending={busy} onClick={() => void run(async () => {
          const current = await api.context(source.reference);
          if (!alive.current) return;
          if (!current?.available) { setError(t('connectedWorkflows.actions.unavailable')); return; }
          await onNavigate?.(current.href, current);
        })}>{source.label || t('connectedWorkflows.actions.source')}</BusyButton>)}
      </div>}
      {practiceMessage && <p role="status">{appText(DEMO_MESSAGE_PRACTICE)} {practiceMessage.body}</p>}
      {compose === 'message' && <form data-kept={draftName || undefined} className="connected-actions__composer" onSubmit={(event) => {
        event.preventDefault();
        if (sendHold) return;
        void run(async () => {
          const current = await checked('message');
          if (!current) return;
          // Selection is explicit and the send endpoint revalidates every ID.
          const payload = JSON.stringify([[...selected].sort(), body.trim()]);
          if (requestId.current?.payload !== payload) requestId.current = { payload, id: newConnectedRequestId() };
          // Capture the keeper before unmount. A replacement composer may
          // already hold a different request by the time this one succeeds.
          const forget = forgetRef.current;
          const request = requestId.current;
          const sentTo = new Set(selected);
          const result = await duringTypedTextWrite(messageKey, () => api.send(reference, selected, body.trim(), request.id), {
            sent: (typed) => typed.body.trim() === body.trim() && (!typed.selected.length || typed.selected.some((personId) => sentTo.has(personId))),
            refused: messageNotSent,
            form: requestId,
          });
          forget?.((value) => value.request === request && value.body === body);
          if (alive.current && requestId.current === request) {
            closeComposer();
            if (result?.practice) setPracticeMessage(result.message);
            else onNotice(t('connectedWorkflows.actions.sent'));
          }
        }, 'message', true);
      }}>
        <BusyFieldset pending={busy}>
          <legend>{t('connectedWorkflows.actions.recipientLimit', { max: maxRecipients })}</legend>
          <SpokenMessage as="small">{t(atRecipientLimit ? 'connectedWorkflows.actions.recipientLimitReached' : 'connectedWorkflows.actions.recipientCount', { count: selected.length, max: maxRecipients })}</SpokenMessage>
          {recipients.map((person) => <label key={person.id} className="connected-actions__recipient">
            <input type="checkbox" value={person.id} checked={selected.includes(person.id)} disabled={atRecipientLimit && !selected.includes(person.id)} onChange={(event) => setSelected((current) => event.target.checked ? [...current, person.id] : current.filter((value) => value !== person.id))} />
            <span>{person.label || person.name}</span>
          </label>)}
          {!recipients.length && <p>{t('connectedWorkflows.actions.noRecipients')}</p>}
          {nextCursor && <button type="button" className="connected-actions__button" onClick={() => void run(async () => {
            const page = await api.recipients(reference, nextCursor);
            if (!alive.current) return;
            if (page.status === 'unavailable' || page.available === false) {
              hideComposerAfterRefusal('message');
              setContext(null);
              setError(t(actionRefusal(page)?.key ?? 'connectedWorkflows.actions.unavailable'));
              return;
            }
            setRecipients((current) => [...new Map([...current, ...page.items].map((person) => [person.id, person])).values()]);
            setNextCursor(page.nextCursor);
          }, 'message')}>{t('connectedWorkflows.actions.more')}</button>}
        </BusyFieldset>
        <label htmlFor={`${id}-body`}>{t('connectedWorkflows.actions.messageBody')}</label>
        <BusyTextarea id={`${id}-body`} data-sending={sending} aria-describedby={`${id}-body-limit`} value={body} onChange={(event) => { if (draftName) requestId.current = null; setBody(event.target.value); }} aria-invalid={over || undefined} maxLength={task ? undefined : COMPOSER_BODY_MAX} pending={busy} required />
        <MessageLengthHint id={`${id}-body-limit`} value={body} count={taskLength} max={task ? TASK_MESSAGE_MAX : COMPOSER_BODY_MAX} />
        <div className="connected-actions__choices">
          <BusyButton type="submit" className="connected-actions__button connected-actions__button--primary" pending={busy} disabled={Boolean(sendHold)} disabledReason={sendHold}>{t('connectedWorkflows.actions.send')}</BusyButton>
          <BusyButton type="button" className="connected-actions__button" pending={busy} onClick={closeComposer}>{t('connectedWorkflows.actions.cancel')}</BusyButton>
        </div>
      </form>}
    </div>}
  </div>;
}
