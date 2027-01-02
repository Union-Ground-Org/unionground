import { dateTimeFormatCore } from '../../../src/lib/i18n/format.js';
import { zoneLabel } from '../../../src/lib/zoneTime.js';
import { useSessionViewerTimeZone } from '../src/lib/useSessionViewerTimeZone';
import { Redirect, useRouter } from 'expo-router';
import { AppState } from 'react-native';
import { useEffect, useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { PinnedHeaderScreen } from '../src/components/PinnedHeader';
import { Body, Button, ButtonRow, Card, Heading, Screen, StateMessage } from '../src/components/ui';
import { ReminderPicker } from '../src/components/ReminderPicker';
import { connectedWorkflowApi, type ConnectedReminder, type ConnectedReminderAction } from '../src/lib/connectedWorkflows';
import { nativeWorkflowRoute } from '../src/lib/connectedWorkflowRoutes';
import { withReadDeadline } from '../src/lib/readDeadline';
import { isAuthoritativeReadRefusal } from '../src/lib/readRefusal';
import { canOpenFeature, canOpenPreviewFeature, isFeatureKey } from '../src/lib/featureCatalog';
import { useApp } from '../src/state/AppProvider';
import { useTheme } from '../src/theme/ThemeProvider';
import { getSupabaseClient } from '../src/services/supabase';
import { listChannelHereReminders } from '../../../src/features/messaging/remindHere.js';
import { useNativeUi } from '../src/lib/useNativeUi';
import type { NativeUiKey } from '../src/lib/nativeUiCopy';
import { useLoginID } from '../src/lib/useBusinessWriter';
import { resumeDraftOwnerFacts, type ResumeDraftOwner } from '../src/lib/resumeDraftOwnership';
import { deviceTimeZoneLabel, parseDatabaseTimestamp } from '../src/lib/evidenceTimestamp';
import { bareSpaceName } from '../src/lib/catchUp';
import { useAccessibilityAnnouncementQueue } from '../src/lib/announce';
import { announceWorkChanged } from '../src/lib/workChanged';
import { connectedReminderState } from '../../../src/features/connectedWorkflows/actions.js';

const DELIVERY_CHECK_OFFSETS_MS = [0, 60_000, 300_000];
const MAX_TIMER_DELAY_MS = 2_147_483_647;
const NO_PRACTICE_CHOICES: Readonly<Record<string, string>> = {};

type DeliveryCheck = { at: number; nextAt: number };

function nextDeliveryCheck(at: number, earliest: number): number {
  const delay = DELIVERY_CHECK_OFFSETS_MS.find((offset) => at + offset >= earliest);
  return delay === undefined ? Infinity : at + delay;
}

function snoozeFailure(error: unknown): NativeUiKey {
  const { code, reason } = (error ?? {}) as { code?: string; reason?: string };
  if (code === 'invalid_input' && reason === 'remind_at') return 'Choose a future time within the next 12 months.';
  if (code === 'not_authorized' || code === 'scope_changed') return 'The server refused this change. Check your role and two-step sign-in.';
  if (code === 'event_cancelled') return 'The meeting was cancelled. You can no longer snooze this reminder.';
  if (code === 'capability_unavailable' && reason === 'reminder_closed') return 'This reminder is already closed.';
  if (code === 'source_unavailable' && reason === 'reminder') return 'This reminder is no longer available.';
  if (code === 'source_unavailable' || reason === 'source_removed') return 'The original item is no longer available.';
  if (code === 'capability_unavailable' || code === 'invalid_input') return 'The server refused this change. Nothing changed.';
  if (code === 'rate_limited') return 'Too many requests. Wait a moment and try again.';
  return 'The change could not be confirmed. Check your connection and try again.';
}

type Snooze = {
  id: string; time?: number; failure?: NativeUiKey; pending?: boolean;
  login: string | null; owner: ResumeDraftOwner; scope: string;
};

function canSnooze(item: ConnectedReminder) {
  return item.kind !== 'channel_here' && item.available && item.status !== 'completed' && item.status !== 'cancelled';
}

export default function RemindersRoute() {
  const { language, t } = useNativeUi();
  const app = useApp();
  const { mode, confirmedMembershipScope } = app;
  const [draft, setDraft] = useState<Snooze | null>(null);
  const login = useLoginID();
  const owner = resumeDraftOwnerFacts(app, draft?.owner ?? null);
  const scope = JSON.stringify([owner.person, login, owner.organization, owner.scope, app.dashboard?.member.chapterID,
    app.sampleHat, app.sharedDemoVisit?.key, confirmedMembershipScope]);
  // Booting removes all protected rows. Keep only the choice, never a row or its note.
  const checking = owner.checking || app.sessionRestrictionPending;
  const enabled = mode === 'authenticated' && !checking && !app.sessionRestricted && !app.assuranceUnavailable;
  const paused = checking && login && draft?.owner.scope && owner.person === draft.owner.person && !owner.knownScopeChange
    && (!app.sessionRestricted || app.sessionRestrictionPending);
  if (draft && (draft.login !== login || (!paused && (!enabled || draft.scope !== scope)))) setDraft(null);
  if (mode === 'signedOut') return <Redirect href="/sign-in" />;
  if (mode === 'mfaRequired') return <Redirect href="/mfa-challenge" />;
  return <PinnedHeaderScreen screenName={t('Reminders')} language={language}>
    <ReminderList key={enabled ? scope : 'checking'} enabled={enabled}
      snooze={enabled && draft?.scope === scope ? draft : null} setSnooze={setDraft}
      openSnooze={(id) => setDraft({ id, login, owner, scope })} />
  </PinnedHeaderScreen>;
}

function ReminderList({ enabled, snooze, setSnooze, openSnooze }: {
  enabled: boolean; snooze: Snooze | null; setSnooze: Dispatch<SetStateAction<Snooze | null>>; openSnooze: (id: string) => void;
}) {
  const theme = useTheme();
  const { language, t } = useNativeUi();
  const router = useRouter();
  const { session, mode, previewHat, chapterRoles, organizationRoles, sampleHat, sharedDemoVisit, refreshing, refresh,
    sessionRestricted, sessionRestrictionPending, assuranceUnavailable } = useApp();
  const { viewerZone } = useSessionViewerTimeZone();
  const spanish = language === 'es';
  // BUG-UNIONGROUND-PHONE-DEMO-REMINDER-ACTIONS-SAVED-ON-SHARED-ACCOUNT-20261125:
  // every demo visitor is the same shared persona, so a demo visit keeps
  // Complete, Delete and Snooze in visit state and sends nothing, as the
  // rights and event marks do (#10141, #10156). Open original is unchanged.
  const practice = Boolean(sampleHat);
  const announcePractice = useAccessibilityAnnouncementQueue('reminders-practice');
  const reminderTime = (value: string) => {
    const date = parseDatabaseTimestamp(value);
    if (!date) return t('Time unavailable');
    // A reminder is the person's own, so it reads on their home group's clock
    // (#9446), the one Snooze sets it on. #12334: when Intl cannot name the
    // zone, the row names its UTC offset instead of falling back to a bare clock.
    const time: string = dateTimeFormatCore(language, { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: viewerZone }).format(date); // zone-labelled: the zone follows
    const zone: string | null = deviceTimeZoneLabel(date, viewerZone) ?? zoneLabel(date, viewerZone);
    // #12871: the zone follows its time with a non-breaking space, not a separator dot.
    return zone ? `${time}\u00a0${zone}` : time;
  };
  // UX-UNIONGROUND-REMINDER-LISTS-HIDE-DELIVERY-AND-DUE-STATE-20261125: a
  // delivered reminder, and one whose time passed without delivery, must not
  // read as one still to come. The state leads the same line as the time. A
  // personal row carries no delivery time, so a delivered one names its time as set.
  const reminderStateLine = (item: ConnectedReminder) => {
    const state = connectedReminderState(item, parseDatabaseTimestamp(item.remindAt)?.getTime() ?? Number.NaN);
    const time = reminderTime(item.remindAt);
    if (state === 'delivered') return `${t('Delivered')}. ${t('Set for {time}', { time })}`;
    if (state === 'due') return `${t('Time passed, not delivered yet')}. ${time}`;
    return state === 'scheduled' ? t('Scheduled for {time}', { time }) : time;
  };
  // #12808 (ios-member-213, android-steward-235): a fired reminder and a
  // future one looked the same. The card's stripe follows the state the line
  // already names: a passed time not yet delivered is danger, a scheduled one
  // info, and a delivered one has no stripe and recedes.
  const reminderAccent = (item: ConnectedReminder) => {
    const state = connectedReminderState(item, parseDatabaseTimestamp(item.remindAt)?.getTime() ?? Number.NaN);
    return state === 'due' ? theme.statusDanger : state === 'scheduled' ? theme.statusInfo : undefined;
  };
  const [items, setItems] = useState<ConnectedReminder[]>([]);
  const reminderPages = useRef(new Map<string, string | null>());
  const deliveryChecks = useRef(new Map<string, DeliveryCheck>());
  const [, redrawDeadline] = useState(0);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  // The reminder whose Delete reminder press is waiting for its confirmation.
  const [deleting, setDeleting] = useState<string | null>(null);
  const [error, setError] = useState(false);
  // The list read failed or did not answer in time; an action failure keeps `error`.
  const [loadFailed, setLoadFailed] = useState(false);
  const [moreFailed, setMoreFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  // REQ-UG-REMIND-HERE-20261001: /remind here reminders that reached this
  // person as channel staff. The server re-checks access on every read.
  const [channelReminders, setChannelReminders] = useState<Awaited<ReturnType<typeof listChannelHereReminders>>>([]);
  // #9941 (carved from #9465): a failed or late channel read is said, not shown
  // as "no channel reminders" by dropping the section.
  const [channelRead, setChannelRead] = useState<'loading' | 'ready' | 'failed'>('loading');
  const channelFailed = channelRead === 'failed';
  // Its own retry counter: Try again re-reads only the channel reminders.
  const [channelAttempt, setChannelAttempt] = useState(0);
  useEffect(() => {
    const client = getSupabaseClient();
    if (!enabled) return undefined;
    if (!client) { setChannelRead('failed'); return undefined; }
    let current = true;
    setChannelRead('loading');
    void withReadDeadline(listChannelHereReminders(client)).then((rows) => {
      if (current) { setChannelReminders(rows); setChannelRead('ready'); }
    }).catch(() => {
      if (current) { setChannelReminders([]); setChannelRead('failed'); }
    });
    return () => { current = false; };
  }, [enabled, revision, channelAttempt]);
  const alive = useRef(true);
  const working = useRef(false);
  useLayoutEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  async function run(work: () => Promise<void>, onFailure = () => setError(true)) {
    if (!alive.current || working.current || !enabled) return;
    working.current = true; setBusy(true); setError(false);
    try { await work(); } catch { if (alive.current) onFailure(); }
    finally { if (alive.current) { working.current = false; setBusy(false); } }
  }
  // On a protected return during a save, the fresh list must follow its answer.
  const awaitingSave = !loaded && Boolean(snooze?.pending);
  useEffect(() => {
    if (!enabled || awaitingSave) return;
    let current = true; setBusy(true); setLoadFailed(false); setMoreFailed(false);
    const api = connectedWorkflowApi();
    if (!api) { setLoadFailed(true); setBusy(false); return; }
    void withReadDeadline(api.listReminders()).then((page) => {
      if (!current) return;
      reminderPages.current = new Map(page.items.map((item) => [item.id, null]));
      setItems(page.items); setCursor(page.nextCursor); setLoaded(true);
    }).catch((error: unknown) => {
      if (!current) return;
      if (isAuthoritativeReadRefusal(error)) setSnooze(null);
      setLoadFailed(true);
    }).finally(() => { if (current) setBusy(false); });
    return () => { current = false; };
  }, [enabled, revision, setSnooze, awaitingSave]);
  function loadMore(next: string) {
    void run(async () => {
      const api = connectedWorkflowApi();
      if (!api) throw new Error('Unavailable');
      const page = await withReadDeadline(api.listReminders(next));
      if (!alive.current) return;
      for (const item of page.items) reminderPages.current.set(item.id, next);
      setItems((rows) => [...new Map([...rows, ...page.items].map((row) => [row.id, row])).values()]);
      setCursor(page.nextCursor);
      setMoreFailed(false);
    }, () => setMoreFailed(true));
  }
  async function act(item: ConnectedReminder, action: ConnectedReminderAction, at?: string) {
    await run(async () => {
      const pending = action === 'snooze' && snooze ? { ...snooze, failure: undefined, pending: true } : null;
      if (pending) setSnooze(pending);
      const update = async () => {
        const api = connectedWorkflowApi(session);
        if (!api) throw new Error('Unavailable');
        return api.updateReminder(item.id, action, at);
      };
      const result = await update().catch((error: unknown) => {
        if (!pending) throw error;
        setSnooze(current => current === pending ? { ...pending, pending: false, failure: snoozeFailure(error) } : current);
        return null;
      });
      if (!result) return;
      if (pending) setSnooze(current => current === pending ? null : current);
      if (action !== 'open') announceWorkChanged();
      if (!alive.current) return;
      if (action === 'open') {
        const route = result.available ? nativeWorkflowRoute(result.href) : null;
        if (!route) throw new Error('Unavailable');
        const feature = /^\/feature\/([^?]+)/.exec(route)?.[1];
        if (feature && (!isFeatureKey(feature) || !(mode === 'preview' ? canOpenPreviewFeature(feature, previewHat) : canOpenFeature(mode, feature, chapterRoles, organizationRoles)))) throw new Error('Unavailable');
        router.push(route as never);
      } else {
        setRevision((value) => value + 1);
      }
    });
  }
  function practiseReminder(item: ConnectedReminder, action: 'complete' | 'cancel' | 'snooze', at?: string) {
    if (action === 'snooze') { if (at) sharedDemoVisit?.choose(`reminder-snooze:${item.id}`, at); }
    else sharedDemoVisit?.choose(`reminder:${item.id}`, action);
    setSnooze(null);
    announcePractice(t('Practice only: kept for this demo visit, and nothing was saved.'));
  }
  function pressAction(item: ConnectedReminder, action: 'complete' | 'cancel') {
    if (practice) practiseReminder(item, action); else void act(item, action);
  }
  // UX-UNIONGROUND-AUDIT-APPS-CONTROL-UNCLEAR-OR-DEAD-20261207 (#12816,
  // ios-coordinator-245, ios-admin-447, ios-steward-565): the action that
  // removes a reminder was a plain "Cancel" pill, which reads as "close this".
  // It names its consequence, takes the one destructive style and asks first,
  // as Sign out everywhere does (NativeSessionsCard). The server action is
  // still `cancel`.
  const deleteControls = (item: ConnectedReminder) => deleting === item.id ? <>
    <Body>{spanish ? '¿Eliminar este recordatorio? No volverá a avisarte.' : 'Delete this reminder? It will not remind you again.'}</Body>
    <Button label={spanish ? 'Sí, eliminarlo' : 'Yes, delete it'} variant="danger" disabled={busy} onPress={() => { setDeleting(null); pressAction(item, 'cancel'); }} />
    <Button label={spanish ? 'Conservarlo' : 'Keep it'} variant="secondary" disabled={busy} onPress={() => setDeleting(null)} />
  </> : <Button label={spanish ? 'Eliminar recordatorio' : 'Delete reminder'} variant="destructive" disabled={busy} onPress={() => setDeleting(item.id)} />;
  // The stored list with this visit's practice laid over it: a completed or
  // cancelled reminder leaves the active list, a snoozed one shows its new time.
  const choices = (practice ? sharedDemoVisit?.choices : undefined) ?? NO_PRACTICE_CHOICES;
  useEffect(() => {
    if (!enabled) return;
    const now = Date.now();
    const deadlines = items.flatMap((item) => {
      if ((item.status !== 'pending' && item.status !== 'scheduled') || choices[`reminder:${item.id}`]) return [];
      const practisedTime = choices[`reminder-snooze:${item.id}`];
      const date = parseDatabaseTimestamp(practisedTime || item.remindAt);
      if (!date) return [];
      const at = date.getTime();
      const previous = deliveryChecks.current.get(item.id);
      const check = practisedTime ? undefined
        : previous?.at === at ? previous : { at, nextAt: nextDeliveryCheck(at, now) };
      // Keep the check budget over rerenders, retries and foreground changes.
      if (check) deliveryChecks.current.set(item.id, check);
      return [{ id: item.id, at, check }];
    });
    if (!deadlines.length) return;

    let current = true;
    let checking = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const foreground = () => AppState.currentState == null || AppState.currentState === 'active';

    const api = connectedWorkflowApi();

    async function checkDelivery() {
      if (!api || busy || working.current || checking) return;
      const pages = new Map<string | null, DeliveryCheck[]>();
      const now = Date.now();
      for (const { id, check } of deadlines) {
        const page = reminderPages.current.get(id);
        if (page === undefined || !check || check.nextAt > now) continue;
        const checks = pages.get(page);
        if (checks) checks.push(check);
        else pages.set(page, [check]);
      }
      if (!pages.size) return;

      checking = true;
      const fresh = new Map<string, ConnectedReminder>();
      try {
        for (const [page, checks] of pages) {
          if (!current || working.current || !foreground()) return;
          const afterStart = Date.now() + 1;
          for (const check of checks) check.nextAt = nextDeliveryCheck(check.at, afterStart);
          try {
            const reply = await withReadDeadline(api.listReminders(page));
            for (const row of reply.items) fresh.set(row.id, row);
          } catch { // swallow-ok: keep the loaded page and check again later.
          }
        }
        if (current && !working.current && foreground() && fresh.size > 0) {
          // Only refresh loaded rows whose schedule still matches. Keep their
          // order and leave pagination and foreground actions alone.
          setItems((rows) => {
            let changed = false;
            const updated = rows.map((row) => {
              const next = fresh.get(row.id);
              if (!next || next.remindAt !== row.remindAt || next.status === row.status) return row;
              changed = true;
              return { ...row, status: next.status };
            });
            return changed ? updated : rows;
          });
        }
      } finally {
        checking = false;
        schedule();
      }
    }

    function schedule() {
      clearTimeout(timer);
      if (!current || !foreground()) return;
      const now = Date.now();
      let next = Infinity;
      const canCheck = api && !busy && !working.current && !checking;
      for (const { id, at, check } of deadlines) {
        if (at > now) next = Math.min(next, at);
        if (canCheck && check && reminderPages.current.has(id)) next = Math.min(next, check.nextAt);
      }
      if (Number.isFinite(next)) {
        timer = setTimeout(wake, Math.min(Math.max(0, next - now), MAX_TIMER_DELAY_MS));
      }
    }

    function wake() {
      clearTimeout(timer);
      if (!current || !foreground()) return;
      redrawDeadline((value) => value + 1);
      void checkDelivery();
      schedule();
    }

    schedule();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') wake();
      else clearTimeout(timer);
    });
    return () => {
      current = false;
      clearTimeout(timer);
      subscription.remove();
    };
  }, [enabled, busy, items, choices, revision]);

  const practisedHere = items.some((item) => choices[`reminder:${item.id}`] || choices[`reminder-snooze:${item.id}`]);
  const practisedItems = practice ? items.filter((item) => !choices[`reminder:${item.id}`]).map((item): ConnectedReminder => {
    const at = choices[`reminder-snooze:${item.id}`];
    return at ? { ...item, remindAt: at, status: 'scheduled', snoozeCount: item.snoozeCount + 1 } : item;
  }) : items;
  // A practised snooze moves its card where the server's list would put it
  // (list_connected_reminders orders by remind_at, then id).
  const snoozedHere = practice && items.some((item) => choices[`reminder-snooze:${item.id}`]);
  const shownItems = snoozedHere ? [...practisedItems].sort((a, b) => (
    (parseDatabaseTimestamp(a.remindAt)?.getTime() ?? 0) - (parseDatabaseTimestamp(b.remindAt)?.getTime() ?? 0)
    || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  )) : practisedItems;
  const ownedChannelIds = new Set(items.filter((item) => item.kind === 'channel_here').map((item) => item.id));
  const target = snooze && shownItems.find(item => item.id === snooze.id);
  const available = target && canSnooze(target);
  useLayoutEffect(() => {
    if (snooze && loaded && !available && (target || !cursor)) {
      setSnooze(current => current === snooze ? null : current);
    }
  }, [snooze, loaded, available, target, cursor, setSnooze]);
  const receivedChannelReminders = channelReminders.filter((item) => !ownedChannelIds.has(item.id));
  if (!enabled) {
    if (mode === 'booting' || sessionRestrictionPending || refreshing) {
      return <Screen><StateMessage loading title={spanish ? 'Cargando recordatorios' : 'Loading reminders'} body="" /></Screen>;
    }
    if (mode === 'authenticated' && !sessionRestricted && !assuranceUnavailable) {
      return <Screen>
        <StateMessage title={t('Reminders unavailable')} body={spanish
          ? 'No pudimos confirmar tu acceso a los recordatorios. Vuelve a intentarlo.'
          : 'We could not confirm your access to reminders. Try again.'} />
        <Button label={t('Try again')} onPress={() => { void refresh('user-refresh'); }} />
      </Screen>;
    }
    return <Screen><StateMessage title={t('Reminders unavailable')} body={t('Sign in to open your reminders.')} /></Screen>;
  }
  return <Screen><Heading>{spanish ? 'Recordatorios' : 'Reminders'}</Heading>
    {practice ? <Body muted fitWords>{t('Demo practice: Complete, Delete and Snooze stay in this visit, and nothing is saved.')}</Body> : null}
    {practisedHere ? <Body muted>{t('Practice only: kept for this demo visit, and nothing was saved.')}</Body> : null}
    {loadFailed ? <><StateMessage title={spanish ? 'No se pudieron cargar los recordatorios' : 'Reminders could not be loaded'} body={spanish ? 'Revisa tu conexión y vuelve a intentarlo.' : 'Check your connection, then try again.'} /><Button label={spanish ? 'Reintentar' : 'Try again'} disabled={busy} onPress={() => { setLoadFailed(false); setRevision((value) => value + 1); }} /></> : null}
    {error ? <><StateMessage title={spanish ? 'No se pudo confirmar la acción' : 'Action could not be confirmed'} body={spanish ? 'El origen puede haberse eliminado o tu acceso cambiado.' : 'The original may have been removed or your access changed.'} /><Button label={spanish ? 'Reintentar' : 'Try again'} disabled={busy} onPress={() => { setError(false); setRevision((value) => value + 1); }} /></> : null}
    {/* #12797: placeholder rows only while nothing real is on the page. Once
        channel staff reminders (or their failure and Try again) are showing,
        the same loading form stays mounted, so its queued announcement is not
        cancelled, and draws its spinner and words without rows. */}
    {!loaded && !error && !loadFailed ? <StateMessage loading title={spanish ? 'Cargando recordatorios' : 'Loading reminders'} body=""
      skeletonRows={receivedChannelReminders.length || channelFailed ? 0 : undefined} /> : null}
    {loaded && !busy && !loadFailed && !moreFailed && !shownItems.length && !receivedChannelReminders.length && (!practice || !cursor)
      ? channelRead === 'loading' ? <Body muted>{t('Checking for channel staff reminders…')}</Body>
        : channelRead === 'ready' ? <Body>{spanish ? 'No hay recordatorios activos.' : 'No active reminders.'}</Body> : null
      : null}
    {receivedChannelReminders.length || channelFailed ? <Heading level={2}>{spanish ? 'Para el equipo del canal' : 'For channel staff'}</Heading> : null}
    {channelFailed ? <><Body>{spanish ? 'No se pudieron cargar los recordatorios del equipo del canal.' : 'Channel staff reminders could not be loaded.'}</Body><Button label={spanish ? 'Reintentar' : 'Try again'} disabled={busy} onPress={() => { setChannelRead('loading'); setChannelAttempt((value) => value + 1); }} /></> : null}
    {receivedChannelReminders.map((item) => <Card key={`channel-${item.id}`}>
      <Heading level={2}>{item.mine ? t('Your reminder · #{space}', { space: bareSpaceName(item.spaceName) }) : t('Reminder from {author} · #{space}', { author: item.authorName, space: bareSpaceName(item.spaceName) })}</Heading>
      <Body>{item.note}</Body>
      {item.deliveredAt ? <Body muted>{`${t('Delivered')}. ${reminderTime(item.deliveredAt)}`}</Body> : null}
    </Card>)}
    {shownItems.map((item) => item.kind === 'channel_here' ? <Card key={item.id} accent={reminderAccent(item)}>
      <Heading level={2}>{spanish ? 'Recordatorio al equipo del canal' : 'Channel staff reminder'}</Heading>
      <Body>{reminderStateLine(item)}</Body>
      <Body>{item.title ? `#${bareSpaceName(item.title)} · ` : ''}{item.note}</Body>
      {/* A channel reminder has no single message to open and is not snoozed. */}
      {item.status === 'scheduled' || item.status === 'delivered' ? <>
        <Button label={spanish ? 'Completar' : 'Complete'} variant="secondary" disabled={busy} onPress={() => pressAction(item, 'complete')} />
        {deleteControls(item)}
      </> : null}
    </Card> : <Card key={item.id} accent={reminderAccent(item)}>
      <Heading level={2}>{item.available
        ? item.title?.trim() || (spanish ? 'Recordatorio' : 'Reminder')
        : spanish ? 'Origen no disponible' : 'Original unavailable'}</Heading>
      {/* #12808 (ios-advisor-154): the note comes before its state and time. */}
      {item.note?.trim() ? <Body>{item.note}</Body> : null}
      <Body>{reminderStateLine(item)}</Body>
      <ButtonRow>
        <Button label={spanish ? 'Abrir origen' : 'Open original'} disabled={busy} onPress={() => { void act(item, 'open'); }} />
        <Button label={spanish ? 'Posponer…' : 'Snooze…'} variant="secondary" disabled={busy || !canSnooze(item)}
          disabledReason={!canSnooze(item) ? t(item.available ? 'This reminder is already closed.' : 'The original item is no longer available.') : undefined}
          onPress={() => { if (alive.current && canSnooze(item)) openSnooze(item.id); }} />
      </ButtonRow>
      <Button label={spanish ? 'Completar' : 'Complete'} variant="secondary" disabled={busy} onPress={() => pressAction(item, 'complete')} />
      {deleteControls(item)}
    </Card>)}
    {cursor ? <>
      {moreFailed ? <StateMessage
        compact
        title={spanish ? 'No se pudieron cargar más recordatorios' : 'More reminders could not be loaded'}
        body={spanish ? 'Revisa tu conexión y vuelve a intentarlo.' : 'Check your connection, then try again.'}
      /> : null}
      <Button label={moreFailed
        ? (spanish ? 'Volver a cargar más recordatorios' : 'Retry loading more reminders')
        : (spanish ? 'Más recordatorios' : 'More reminders')}
      disabled={busy} busy={busy} onPress={() => loadMore(cursor)} />
    </> : null}
    {snooze && available ? <ReminderPicker key={snooze.id} visible
      initialDate={snooze.time === undefined ? undefined : new Date(snooze.time)}
      pending={Boolean(snooze.pending)}
      onTimeChosen={(time) => {
        if (alive.current) setSnooze(current => current?.id === snooze.id && !current.pending ? { ...current, time } : current);
      }}
      onClose={() => setSnooze(current => current === snooze ? null : current)}
      failed={snooze.failure ? t(snooze.failure) : ''}
      onSnooze={(iso) => {
        if (!alive.current || snooze.pending) return;
        if (practice) return practiseReminder(target, 'snooze', iso);
        return act(target, 'snooze', iso);
      }} /> : null}
  </Screen>;
}
