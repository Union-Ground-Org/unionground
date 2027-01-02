import { formatGroupMoment } from '../../lib/i18n/zonedDates.js';
import { connectedWorkflowsT as t } from '../../lib/i18n/connectedWorkflows.js';
import { BusyButton } from '../../components/BusyControls.jsx';
import { useEffect, useRef, useState } from 'react';
import { useLang } from '../../lib/LanguageContext.jsx';

function earlierMessagesFailure(error) {
  if (error?.code === 'network') return 'connectedWorkflows.discussion.moreConnection';
  if (['PGRST301', 'PGRST302', 'PGRST303'].includes(error?.sqlState)) return 'connectedWorkflows.discussion.moreSignIn';
  if (error?.sqlState === '42501') {
    // The discussion RPC and its restricted PIN guard use the same SQLSTATE.
    if (error.cause?.message === 'step-up required') return 'connectedWorkflows.discussion.moreStepUp';
    if (error.code === 'not_authorized' && error.cause?.details === 'cw:not_authorized' && error.cause.message === 'authentication required') {
      return 'connectedWorkflows.discussion.moreVerify';
    }
    return 'connectedWorkflows.discussion.moreRefused';
  }
  if (error?.sqlState === '22023' && error.reason === 'cursor') return 'connectedWorkflows.discussion.moreRefused';
  return 'connectedWorkflows.discussion.moreFailed';
}

function morePeopleFailure(error) {
  if (error?.code === 'network') return 'connectedWorkflows.discussion.morePeopleConnection';
  if (['PGRST301', 'PGRST302', 'PGRST303'].includes(error?.sqlState)) return 'connectedWorkflows.discussion.morePeopleSignIn';
  if (error?.sqlState === '42501' && error.cause?.details === 'cw:not_authorized' && error.cause.message === 'authentication required') {
    return 'connectedWorkflows.discussion.morePeopleVerify';
  }
  if (error?.sqlState === '22023' && error.reason === 'cursor') return 'connectedWorkflows.discussion.morePeopleCursor';
  return 'connectedWorkflows.discussion.morePeopleFailed';
}

function isPageConnectionFailure(error) {
  // Only a confirmed lack of an HTTP response preserves the open discussion.
  // A response, including one with no SQLSTATE, may signal a change in access.
  return error?.code === 'network' && error.status === 0;
}

export function EventDiscussion({ reference, context, api }) {
  const { lang } = useLang();

  const [people, setPeople] = useState([]);
  const [peopleCursor, setPeopleCursor] = useState(null);
  const [participant, setParticipant] = useState('');
  const [messages, setMessages] = useState([]);
  const [cursor, setCursor] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const generation = useRef(0);
  const organizer = context.contactRole === 'organizer';
  const peopleError = typeof error === 'string' && error.startsWith('connectedWorkflows.discussion.morePeople');

  useEffect(() => {
    const ticket = ++generation.current;
    setError(false); setMessages([]); setCursor(null); setBusy(true);
    const request = organizer && !participant ? api.recipients(reference) : api.eventMessages(reference.id, organizer ? participant : null);
    Promise.resolve(request).then((page) => {
      if (generation.current !== ticket) return;
      if (page.available === false || page.status === 'unavailable') { setMessages([]); setError(true); return; }
      if (organizer && !participant) { setPeople(page.items); setPeopleCursor(page.nextCursor); }
      else { setMessages(page.items); setCursor(page.nextCursor); }
    }).catch(() => { if (generation.current === ticket) setError(true); })
      .finally(() => { if (generation.current === ticket) setBusy(false); });
    return () => { generation.current += 1; };
    // The parent owns the API's session lifetime and keys the entire menu on it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reference.id, organizer, participant]);

  async function more(kind) {
    if (busy) return;
    const ticket = generation.current;
    setBusy(true); setError(false);
    try {
      const page = kind === 'people' ? await api.recipients(reference, peopleCursor) : await api.eventMessages(reference.id, organizer ? participant : null, cursor);
      if (generation.current !== ticket) return;
      if (page.available === false || page.status === 'unavailable') {
        setMessages([]); setPeople([]); setCursor(null); setPeopleCursor(null);
        setError(kind === 'people' ? 'connectedWorkflows.discussion.morePeopleUnavailable' : 'connectedWorkflows.discussion.moreUnavailable');
        return;
      }
      if (kind === 'people') { setPeople((rows) => [...new Map([...rows, ...page.items].map((row) => [row.id, row])).values()]); setPeopleCursor(page.nextCursor); }
      else { setMessages((rows) => [...new Map([...rows, ...page.items].map((row) => [row.id, row])).values()]); setCursor(page.nextCursor); }
    } catch (cause) {
      if (generation.current === ticket) {
        if (!isPageConnectionFailure(cause)) setMessages([]);
        setError(kind === 'people' ? morePeopleFailure(cause) : earlierMessagesFailure(cause));
      }
    }
    finally { if (generation.current === ticket) setBusy(false); }
  }

  async function moreMessages() {
    if (busy) return;
    const ticket = generation.current;
    setBusy(true);
    setError(false);
    try {
      const page = await api.eventMessages(reference.id, null, cursor);
      if (generation.current !== ticket) return;
      if (page.available === false || page.status === 'unavailable') {
        setMessages([]);
        setPeople([]);
        setCursor(null);
        setPeopleCursor(null);
        setError('connectedWorkflows.discussion.moreUnavailable');
        return;
      }
      setMessages((rows) => [...new Map([...rows, ...page.items].map((row) => [row.id, row])).values()]);
      setCursor(page.nextCursor);
    } catch (cause) {
      if (generation.current === ticket) {
        if (!isPageConnectionFailure(cause)) setMessages([]);
        setError(earlierMessagesFailure(cause));
      }
    } finally {
      if (generation.current === ticket) setBusy(false);
    }
  }

  return <div className="connected-actions__composer">
    {organizer && <label>{t(lang, 'connectedWorkflows.discussion.participant')}<select disabled={busy} value={participant} onChange={(event) => setParticipant(event.target.value)}>
      <option value="">{t(lang, 'connectedWorkflows.discussion.choose')}</option>{people.map((person) => <option key={person.id} value={person.id}>{person.label}</option>)}
    </select></label>}
    {peopleCursor && <BusyButton type="button" className="connected-actions__button" pending={busy} onClick={() => void more('people')}>{t(lang, 'connectedWorkflows.discussion.morePeople')}</BusyButton>}
    {peopleError && <p role="alert">{t(lang, error)}</p>}
    {busy && <p role="status">{t(lang, 'connectedWorkflows.discussion.loading')}</p>}
    {error === true && <p role="alert">{t(lang, 'connectedWorkflows.discussion.failed')}</p>}
    {!busy && !error && !messages.length && (!organizer || participant) && <p>{t(lang, 'connectedWorkflows.discussion.empty')}</p>}
    {[...messages].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)).map((message) => <article key={message.id} className="connected-actions__panel">
      <strong>{message.mine ? t(lang, 'connectedWorkflows.discussion.you') : message.senderRole === 'organizer' ? t(lang, 'connectedWorkflows.discussion.organizer') : t(lang, 'connectedWorkflows.discussion.attendee')}</strong>
      <p className="connected-discussion-body">{message.redacted ? t(lang, 'connectedWorkflows.discussion.removed') : message.body}</p>
      <time dateTime={message.createdAt}>{formatGroupMoment(message.createdAt, lang, context.timezone?.eventZone)}</time>
    </article>)}
    {cursor && <BusyButton type="button" className="connected-actions__button" pending={busy} onClick={organizer ? () => void more('messages') : () => void moreMessages()}>{t(lang, 'connectedWorkflows.discussion.more')}</BusyButton>}
    {typeof error === 'string' && !peopleError && <p role="alert">{t(lang, error)}</p>}
  </div>;
}
