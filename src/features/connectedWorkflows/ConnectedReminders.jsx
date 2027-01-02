import { formatGroupMoment } from '../../lib/i18n/zonedDates.js';
import { useViewerTimeZone } from '../../lib/groupTimeZones.js';
import { connectedWorkflowsT as t } from '../../lib/i18n/connectedWorkflows.js';
import { useEffect, useRef, useState } from 'react';
import { useLang } from '../../lib/LanguageContext.jsx';
import { ReminderTimePicker } from '../../components/ReminderTimePicker.jsx';
import { connectedReminderActions, connectedReminderState } from './actions.js';
import { t as webT } from '../../lib/i18n.js';
import { sharedDemoPracticeRefusalKey } from '../../lib/rpcErrorText.js';
import './connectedWorkflows.css';
import { BusyButton } from '../../components/BusyControls.jsx';



// A personal row carries no delivery time, so a delivered one names its time as set.
function reminderStateText(lang, row) {
  const state = connectedReminderState(row, Date.parse(row.remindAt));
  if (!state) return '';
  const words = `${t(lang, `connectedWorkflows.reminders.state.${state}`)}. `;
  return state === 'delivered' ? `${words}${t(lang, 'connectedWorkflows.reminders.setFor')} ` : words;
}

// A list left open keeps its cards true to the clock. At a
// scheduled reminder's time the card re-renders (Scheduled becomes Time
// passed, not delivered yet); one and five minutes later the loaded pages are
// read again in the background, so a delivery the server made shows as
// Delivered. Each wait is capped at an hour and re-armed until its time, and
// the next time always comes from the rows on show, whatever a read did.
const REMINDER_WAIT_CAP_MS = 60 * 60_000;
const REMINDER_REFRESH_AFTER_DUE_MS = [60_000, 5 * 60_000];

function reminderCheckPoints(row) {
  if (!['scheduled', 'pending'].includes(row?.status)) return [];
  const due = Date.parse(row.remindAt);
  if (!Number.isFinite(due)) return [];
  return [{ at: due, refresh: false }, ...REMINDER_REFRESH_AFTER_DUE_MS.map((delay) => ({ at: due + delay, refresh: true }))];
}

function nextReminderCheck(rows, after) {
  let next = null;
  for (const point of rows.flatMap(reminderCheckPoints)) if (point.at > after && (next === null || point.at < next)) next = point.at;
  return next;
}

function reminderRefreshDue(rows, after, now) {
  return rows.flatMap(reminderCheckPoints).some((point) => point.refresh && point.at > after && point.at <= now);
}

function refusalReason(error) {
  if (error?.code === 'not_authorized') return 'verify';
  if (error?.code === 'source_unavailable') return error.reason === 'reminder' ? 'missing' : 'unavailable';
  if (error?.code === 'event_cancelled') return 'eventCancelled';
  if (error?.code === 'capability_unavailable') {
    if (error.reason === 'reminder_closed') return 'closed';
    return error.reason === 'source_removed' ? 'unavailable' : 'refused';
  }
  if (error?.code === 'invalid_input') return error.reason === 'remind_at' ? 'invalidTime' : 'refused';
  return null;
}

function reminderFailure(lang, error, target) {
  if (sharedDemoPracticeRefusalKey(error?.cause)) return { target, message: webT(lang, 'rpcError.sharedDemoPracticeOnly') };
  const reason = refusalReason(error);
  const action = target?.action ?? 'load';
  const words = (key) => webT(lang, `reminderFeedback.${key}`);
  if (reason) {
    const detail = reason === 'unavailable' ? t(lang, 'connectedWorkflows.reminders.unavailable') : words(`failure.${reason}`);
    return { target, message: `${words(`failure.${action}Refused`)} ${detail}` };
  }
  if (!target) return { target, message: t(lang, 'connectedWorkflows.reminders.error') };
  if (action === 'source') return { target, message: words('failure.sourceError') };
  return { target, message: `${words(`failure.${action}Unconfirmed`)} ${words('failure.refreshBeforeRetry')}`, refresh: true };
}

export function ConnectedReminders({ api, scopeKey, onNavigate, onNotice = () => {} }) {
  return api ? <ReminderList key={scopeKey} api={api} onNavigate={onNavigate} onNotice={onNotice} /> : null;
}

function ReminderList({ api, onNavigate, onNotice }) {
  const { lang } = useLang();
  const viewerZone = useViewerTimeZone();

  const [rows, setRows] = useState([]);
  const [next, setNext] = useState(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState(null);
  const [snoozing, setSnoozing] = useState(null);
  const alive = useRef(true);
  const working = useRef(false);
  // The background refresh keeps its own state, apart from the
  // action guard and the busy state. `pages` is how many pages are on show;
  // `edits` counts a person's loads and changes, so a refresh that overlapped
  // one is dropped instead of replacing newer rows. All reminders is a details
  // element, which keeps the list mounted while closed: whether the list is
  // open is read from that element itself at every step (isOpen), and the
  // toggle listener only tears the timer down and resumes on reopen. `job` is
  // the refresh in progress: its page position, the pages read so far and
  // the edits it started at. A close pauses it where it is; reopening resumes
  // it there, so no page is read twice for one check.
  // `wakes` only re-renders and re-arms: it counts up at every timer and every
  // open notice, never repeats a value React would skip, and the time itself
  // is kept in lastCheck.
  const [wakes, setWakes] = useState(0);
  const [shown, setShown] = useState(true);
  const section = useRef(null);
  const pages = useRef(0);
  const edits = useRef(0);
  const job = useRef(null);
  const refreshAgain = useRef(false);
  const resumeLatest = useRef(null);
  const lastCheck = useRef(Date.now());
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => {
    const disclosure = section.current?.closest('details');
    if (!disclosure) return undefined;
    const follow = () => {
      setShown(disclosure.open);
      if (!disclosure.open) return;
      // Every open notice re-arms the wait. A close and reopen can reach this
      // listener as one notice (the list already showed as open), after a
      // check fired while closed and left it unread; re-arming from the kept
      // last check runs that check once.
      setWakes((value) => value + 1);
      void resumeLatest.current?.();
    };
    follow();
    disclosure.addEventListener('toggle', follow);
    return () => disclosure.removeEventListener('toggle', follow);
  }, []);

  function isOpen() {
    if (!alive.current || !section.current) return false;
    const disclosure = section.current.closest('details');
    return !disclosure || disclosure.open;
  }

  async function run(work, target = null, uncertainWrite = null) {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setFailure(uncertainWrite && { ...uncertainWrite, refreshError: null });
    try { await work(); }
    catch (error) {
      if (!alive.current) return;
      const result = reminderFailure(lang, error, target);
      setFailure(uncertainWrite ? { ...uncertainWrite, refreshError: result.message } : result);
    }
    finally { if (alive.current) { working.current = false; setBusy(false); } }
  }

  async function load(cursor = null, uncertainWrite = null) {
    await run(async () => {
      edits.current += 1;
      const page = await api.listReminders(cursor);
      if (!alive.current) return;
      edits.current += 1;
      pages.current = cursor ? pages.current + 1 : 1;
      if (!cursor) lastCheck.current = Date.now();
      setRows((current) => cursor ? [...new Map([...current, ...page.items].map((row) => [row.id, row])).values()] : page.items);
      setNext(page.nextCursor); setLoaded(true); setFailure(null);
    }, null, uncertainWrite);
  }

  // Reads again, in order, as many pages as are on show, and brings each card
  // on show up to date in place by its id. No card is added, removed or
  // moved, and More reminders keeps its cursor: a card the read did not
  // return (one snoozed past the loaded pages, say) stays as shown, since
  // absence from those pages does not mean it is gone. Each page starts, and
  // the result lands, only while the list is mounted and its disclosure is
  // open; otherwise the job waits where it is for the next opening. A failed
  // read, or one a person's load or change overlapped, leaves everything as
  // shown and says nothing. A check that comes while a job runs is read once
  // more after it.
  function refreshLoaded() {
    if (!pages.current) return;
    if (job.current) { refreshAgain.current = true; return; }
    job.current = { started: edits.current, cursor: null, read: 0, budget: pages.current, fresh: new Map(), done: false, running: false };
    void continueRefresh();
  }

  async function continueRefresh() {
    const current = job.current;
    if (!current || current.running) return;
    current.running = true;
    try {
      while (!current.done) {
        if (!isOpen()) return;
        const page = await api.listReminders(current.cursor);
        for (const row of page.items) current.fresh.set(row.id, row);
        current.cursor = page.nextCursor;
        current.read += 1;
        current.done = !current.cursor || current.read >= current.budget;
      }
      if (!isOpen()) return;
      job.current = null;
      if (!working.current && edits.current === current.started) {
        setRows((onShow) => onShow.map((row) => current.fresh.get(row.id) ?? row));
      }
    } catch {
      // Background only: what is shown stays, and no alert is raised.
      if (job.current === current) job.current = null;
    } finally {
      current.running = false;
      if (!job.current && refreshAgain.current && isOpen()) {
        refreshAgain.current = false;
        refreshLoaded();
      }
    }
  }

  // On reopening: a paused job goes on where it stopped; a check that waited
  // for it is read after it.
  resumeLatest.current = () => {
    if (job.current) return continueRefresh();
    if (refreshAgain.current) { refreshAgain.current = false; refreshLoaded(); }
    return undefined;
  };

  useEffect(() => {
    if (!loaded || !shown) return undefined;
    // Counted from the last check, not from now: a time that passed while a
    // wait ran late (a throttled background tab, a sleeping device) is acted
    // on at once instead of skipped.
    const now = Date.now();
    const wake = nextReminderCheck(rows, lastCheck.current);
    if (wake === null) return undefined;
    const timer = setTimeout(() => {
      // A list closed before its toggle event ran consumes no check: the
      // check stays unread for the next opening.
      if (!isOpen()) return;
      const at = Date.now();
      const refreshDue = reminderRefreshDue(rows, lastCheck.current, at);
      lastCheck.current = at;
      setWakes((value) => value + 1);
      if (refreshDue) refreshLoaded();
    }, Math.max(0, Math.min(wake - now, REMINDER_WAIT_CAP_MS)));
    return () => clearTimeout(timer);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- refreshLoaded and isOpen read refs and the api of this keyed list
  }, [loaded, shown, rows, wakes]);

  async function update(row, action, remindAt = null) {
    await run(async () => {
      edits.current += 1;
      await api.updateReminder(row.id, action, remindAt);
      if (!alive.current) return;
      edits.current += 1;
      setRows((current) => action === 'snooze'
        ? current.map((item) => item.id === row.id ? { ...item, remindAt, status: 'scheduled' } : item)
        : current.filter((item) => item.id !== row.id));
      setSnoozing(null);
    }, { id: row.id, action });
  }

  function rowAlert(id, afterPicker) {
    if (failure?.target?.id !== id || (failure.target.action === 'snooze') !== afterPicker) return null;
    return <>
      <p role="alert">{failure.message}{failure.refreshError && ` ${failure.refreshError}`}</p>
      {failure.refresh && refreshButton(failure)}
    </>;
  }

  function refreshButton(uncertainWrite = null) {
    return <BusyButton type="button" className="connected-actions__button" pending={busy} onClick={() => void load(null, uncertainWrite)}>{webT(lang, 'reminderFeedback.refresh')}</BusyButton>;
  }

  return <section ref={section} className="connected-actions connected-reminders" aria-label={t(lang, 'connectedWorkflows.reminders.title')} data-load-state={busy ? 'loading' : failure ? 'error' : loaded ? 'ready' : 'idle'}>
    <h2>{t(lang, 'connectedWorkflows.reminders.title')}</h2>
    {!loaded && <BusyButton type="button" className="connected-actions__button" pending={busy} onClick={() => void load()}>{busy ? t(lang, 'connectedWorkflows.reminders.loading') : t(lang, 'connectedWorkflows.reminders.load')}</BusyButton>}
    {loaded && !rows.length && <p>{t(lang, 'connectedWorkflows.reminders.empty')}</p>}
    {failure && !failure.target && <>
      <p role="alert">{failure.message}</p>
      {loaded && refreshButton()}
    </>}
    {rows.map((row) => <article key={row.id} className="connected-actions__panel" data-source-kind={row.kind} data-source-id={row.sourceId}>
      <h3>{t(lang, `connectedWorkflows.reminders.${['task', 'event', 'channel_here'].includes(row.kind) ? row.kind : 'message'}`)}</h3>
      {/* What already happened leads the time line, so a delivered reminder and one
          whose time passed without delivery do not read as still to come. */}
      <p>{reminderStateText(lang, row)}<time dateTime={row.remindAt}>{formatGroupMoment(row.remindAt, lang, viewerZone)}</time></p>
      {row.kind === 'channel_here' && <p>{row.title ? `#${row.title} · ` : ''}{row.note}</p>}
      {row.kind !== 'channel_here' && <>
        <p>{row.available ? row.title?.trim() || t(lang, 'connectedWorkflows.reminders.reminder') : t(lang, 'connectedWorkflows.reminders.sourceUnavailable')}</p>
        {row.note?.trim() && <p>{row.note}</p>}
      </>}
      <div className="connected-actions__choices" role="group" aria-label={t(lang, 'connectedWorkflows.reminders.title')}>
        {connectedReminderActions(row).map((action) => <BusyButton key={action.id} type="button" className={action.id === 'cancel' ? 'connected-actions__button connected-actions__button--destructive' : 'connected-actions__button'} pending={busy} onClick={() => {
          if (action.id === 'snooze') { setFailure(null); setSnoozing(row.id); return; }
          if (action.id === 'source') {
            const target = { id: row.id, action: action.id };
            void run(async () => {
              const current = await api.updateReminder(row.id, 'open');
              if (!alive.current) return;
              if (!current?.available) {
                const message = t(lang, 'connectedWorkflows.reminders.unavailable');
                setFailure({ target, message });
                onNotice(message);
                return;
              }
              await onNavigate?.(current.href, current);
            }, target);
          } else void update(row, action.id);
        }}>{t(lang, `connectedWorkflows.reminders.${action.id}`)}</BusyButton>)}
      </div>
      {rowAlert(row.id, false)}
      {snoozing === row.id && <>
        <ReminderTimePicker title={t(lang, 'connectedWorkflows.reminders.snoozeTitle')} busy={busy} onCancel={() => {
          setSnoozing(null);
          if (failure?.target?.id === row.id && failure.target.action === 'snooze') setFailure(null);
        }} onConfirm={(remindAt) => update(row, 'snooze', remindAt)} />
        {rowAlert(row.id, true)}
      </>}
    </article>)}
    {loaded && next && <BusyButton type="button" className="connected-actions__button" pending={busy} onClick={() => void load(next)}>{busy ? t(lang, 'connectedWorkflows.reminders.loading') : t(lang, 'connectedWorkflows.reminders.more')}</BusyButton>}
  </section>;
}
