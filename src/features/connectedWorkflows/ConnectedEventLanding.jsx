import { connectedWorkflowsT as t } from '../../lib/i18n/connectedWorkflows.js';
import { useEffect, useRef, useState } from 'react';
import { useLang } from '../../lib/LanguageContext.jsx';
import { isPermissionRefusal, isSourceGone } from './landing.js';

export function ConnectedEventLanding({ data, requestedId, scopeKey, loadEvent, selectedOnly = false, children }) {
  return <EventLanding key={`${scopeKey}:${requestedId || ''}`} data={data} requestedId={requestedId} loadEvent={loadEvent} selectedOnly={selectedOnly}>{children}</EventLanding>;
}

function EventLanding({ data, requestedId, loadEvent, selectedOnly, children }) {
  const { lang } = useLang();
  const loader = useRef(loadEvent);
  loader.current = loadEvent;
  const [result, setResult] = useState(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!requestedId) return;
    let current = true;
    Promise.resolve().then(() => loader.current(requestedId)).then((event) => {
      if (current) setResult(event?.id === requestedId ? { event } : { error: 'unavailable' });
    }).catch((error) => {
      if (current) setResult({ error: isSourceGone(error) || isPermissionRefusal(error) ? 'unavailable' : 'loadFailed' });
    });
    return () => { current = false; };
  }, [requestedId, data.events, attempt]);
  if (!requestedId) return children(data);
  if (!result) return <p role="status">{t(lang, 'connectedWorkflows.ConnectedEventLanding.loading')}</p>;
  if (result.error === 'unavailable') return <p role="alert">{t(lang, 'connectedWorkflows.ConnectedEventLanding.unavailable')}</p>;
  if (result.error) return <div className="connected-actions" role="alert">
    <p>{t(lang, 'connectedWorkflows.ConnectedEventLanding.loadFailed')}</p>
    <button type="button" className="connected-actions__button" onClick={() => { setResult(null); setAttempt((value) => value + 1); }}>{t(lang, 'connectedWorkflows.ConnectedEventLanding.retry')}</button>
  </div>;
  if (selectedOnly) return children({ ...data, events: [result.event], eventsUnavailable: false });
  const events = data.events || [];
  return children({ ...data, events: events.some((event) => event.id === requestedId)
    ? events.map((event) => event.id === requestedId ? result.event : event)
    : [...events, result.event] });
}
