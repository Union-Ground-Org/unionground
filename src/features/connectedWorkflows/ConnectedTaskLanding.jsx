import { connectedWorkflowsT as t } from '../../lib/i18n/connectedWorkflows.js';
import { useEffect, useRef, useState } from 'react';
import { useLang } from '../../lib/LanguageContext.jsx';
import { isPermissionRefusal, isSourceGone } from './landing.js';

// The board's initial window is not the authority for an exact linked task.
// Read it after arrival, and again when the board's authorized snapshot changes.
export function ConnectedTaskLanding({ data, requestedId, scopeKey, loadTask, children }) {
  // Each request for a task mounts the board fresh. Tasks clears the address
  // when that task closes; mounting again then would drop what a person has
  // since typed there, such as an unsaved action plan.
  const [asked, setAsked] = useState({ id: requestedId, count: 0 });
  if (asked.id !== requestedId) setAsked({ id: requestedId, count: requestedId ? asked.count + 1 : asked.count });
  return <TaskLanding key={`${scopeKey}:${asked.count}`} data={data} requestedId={requestedId} loadTask={loadTask}>{children}</TaskLanding>;
}

function TaskLanding({ data, requestedId, loadTask, children }) {
  const { lang } = useLang();
  const [result, setResult] = useState(null);
  const loader = useRef(loadTask);
  loader.current = loadTask;
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!requestedId) return;
    let current = true;
    Promise.resolve().then(() => loader.current(requestedId)).then((task) => {
      if (current) setResult(task?.id === requestedId ? { task } : { error: 'unavailable' });
    }).catch((error) => {
      if (current) setResult({ error: isSourceGone(error) || isPermissionRefusal(error) ? 'unavailable' : 'loadFailed' });
    });
    return () => { current = false; };
  }, [requestedId, data.tasks, attempt]);
  if (!requestedId) return children(data);
  if (!result) return <p role="status">{t(lang, 'connectedWorkflows.ConnectedTaskLanding.loading')}</p>;
  if (result.error === 'unavailable') return <p role="alert">{t(lang, 'connectedWorkflows.ConnectedTaskLanding.unavailable')}</p>;
  if (result.error) return <div className="connected-actions" role="alert">
    <p>{t(lang, 'connectedWorkflows.ConnectedTaskLanding.loadFailed')}</p>
    <button type="button" className="connected-actions__button" onClick={() => { setResult(null); setAttempt((value) => value + 1); }}>{t(lang, 'connectedWorkflows.ConnectedTaskLanding.retry')}</button>
  </div>;
  return children({ ...data, tasks: [...(data.tasks || []).filter((task) => task.id !== requestedId), result.task] });
}
