import { checkBusinessContinuation } from '../lib/businessWriteContinuation';
import { writeWasNotAnswered } from '../lib/unansweredWrite';
import { isReadRefusal } from '../lib/readRefusal';
import { useBusinessDraftState } from '../lib/useBusinessDraftState';
import { nativeUiText, type NativeUiKey, type NativeUiText } from '../lib/nativeUiCopy';
import { useNativeUi } from '../lib/useNativeUi';
import { useNativeGroupClock } from '../lib/useNativeGroupClock';
import { useBusinessOperation } from '../lib/useBusinessWriter';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PostgrestError } from '@supabase/supabase-js';
import { useFocusEffect, useRouter } from 'expo-router';
import { View } from 'react-native';
import { createDemoLearningPeriodApi, createLearningPeriodApi, HISTORY_PAGE, withoutOrganizationControls, type LearningPeriodApi } from '../../../../src/features/learningPeriod/api.js';
import type { LearningEntry, LearningPeriod } from '../../../../src/features/learningPeriod/model.js';
import { bannerState, entryStatus, kindText, periodPhase, practiceBadge, undoChain, undoRefusalReason, undoSummary } from '../../../../src/features/learningPeriod/model.js';
import { announceLearningUndone } from '../../../../src/features/learningPeriod/undoneSignal.js';
import { formatNativeLearningPeriodWhen, learningPeriodText } from '../lib/learningPeriodCopy';
import { formatDateTime } from '../../../../src/lib/i18n/format.js';
import { Body, Card, Heading, Notice } from '../components/ui';
import { HomeAccountButton as Button } from './HomeAccountButton';
import { createCapturedSessionRpcClient } from '../services/supabase';
import { useBusinessRequests, useBusinessWriter, useBusinessState } from '../lib/useBusinessWriter';
import { useApp } from '../state/AppProvider';
import { spacing } from '../theme/tokens';

// REQ-UG-LEARNING-PERIOD-BANNER-HISTORY-UNDO-UI-20261103 (#6947):
// native parity for the organization learning period. The same shared
// client and model as the web screens, with the same English copy kept in
// apps/mobile so the native graph stays inside its catalogue budget: the
// banner on Home, and on Account the administrator's start and end controls
// and "Your practice history" with Undo. The server decides every refusal.

type Period = LearningPeriod;
type Entry = LearningEntry;

const sharedDemoMessageKey: NativeUiKey = 'The shared demo cannot change the learning period.';

// The preview walks the flow on fictional fixtures; one twin per app run so
// an undo on Account is still undone on Home.
let previewApi: LearningPeriodApi | null = null;
const sharedDemoMessage = 'The shared demo cannot change the learning period.';
const sharedDemoRefusal = (error: unknown) => typeof error === 'object' && error !== null && 'code' in error && error.code === 'shared-demo-account';

function organizationControlFailure(error: unknown, fallback: string, language: 'en' | 'es', ui: NativeUiText): string {
  return sharedDemoRefusal(error)
    ? ui(sharedDemoMessageKey) : learningPeriodText(fallback, undefined, language);
}

function startRefusalKey(error: unknown) {
  const record = typeof error === 'object' && error !== null ? error : {};
  const code = 'code' in record ? record.code : null;
  const message = 'message' in record && typeof record.message === 'string' ? record.message : '';
  if (code === 'shared-demo-account' || (code === '42501' && message === 'the shared demo learning period cannot be started or ended from a demo account')) return 'learningPeriod.offer.sharedDemo';
  if (code === '55000' && message === 'learning period already used') return 'learningPeriod.offer.used';
  if ((code === 'PGRST301' || code === 'PGRST303') && /\bjwt expired\b/i.test(message)) return 'learningPeriod.offer.signInExpired';
  if (code === '42501') {
    if (message === 'learning period unavailable for this organization') return 'learningPeriod.offer.unavailable';
    if (message === 'admin role with verified sign-in required') return 'learningPeriod.offer.verifiedAdmin';
    return 'learningPeriod.offer.notPermitted';
  }
  return 'learningPeriod.offer.failed';
}

export function useNativeLearningPeriodApi(): LearningPeriodApi | null {
  const { mode, session, organizationID, sampleHat, sessionRestricted, locked, privacyCovered, assuranceUnavailable } = useApp();
  return useMemo(() => {
    if (mode === 'preview') return previewApi ??= createDemoLearningPeriodApi();
    if (mode !== 'authenticated' || !session || !organizationID || sessionRestricted || locked || privacyCovered || assuranceUnavailable) return null;
    try {
      const client = createCapturedSessionRpcClient(session);
      const api = createLearningPeriodApi({ rpc: async (name, args) => {
        const { data, error, status }: { data: unknown; error: PostgrestError | null; status?: number } = await client.rpc(name, args);
        // The shared client retains codes, but drops PostgREST hints. Keep the
        // server's specific refusal distinct from ordinary permission errors.
        // The status stays with it: a gateway's answer is no refusal (#17272).
        if (error) Object.assign(error, { status }, error.code === '42501' && error.hint === 'shared-demo-account' ? { code: 'shared-demo-account' } : null);
        return { data, error };
      } });
      return sampleHat ? withoutOrganizationControls(api) : api;
    } catch { return null; }
  }, [mode, session, organizationID, sampleHat, sessionRestricted, locked, privacyCovered, assuranceUnavailable]);
}

// How long after an early end-of-period read the period is read once more.
const LATE_PERIOD_REREAD_MS = 60 * 1000;

const periodEnd = (period: Period | null) => (period?.endAt ? new Date(period.endAt).getTime() : NaN);

// What the last read that got an answer said: the period, or 'none' when the server has none to show.
// `at` counts the reads, so that a line about a lost answer knows a later one (#17272).
type PeriodRead = { at: number; said: Period | 'none' };

const periodRunning = (said: PeriodRead['said']) => said !== 'none' && periodPhase(said, Date.now()) === 'running';
const serverHasNone = (error: unknown) => typeof error === 'object' && error !== null && Reflect.get(error, 'nothingToShow') === true;
const notRunning = (error: unknown) => typeof error === 'object' && error !== null && Reflect.get(error, 'message') === 'learning period not running';

export function useNativeLearningPeriod(api: LearningPeriodApi | null) {
  const { organizationID } = useApp();
  const [known, setPeriod] = useState<Period | null>(null);
  // A period stays without a connection, but never under another organization: its End would end that one's.
  const period = known?.organizationId && organizationID && known.organizationId !== organizationID ? null : known;
  const [lastRead, setLastRead] = useState<PeriodRead>({ at: 0, said: 'none' });
  const run = useRef(0);
  // #8790 with a review note (b), as on the web (#8792): a device clock ahead of
  // the server reads the period at its end too early, while the server still
  // says it runs. Such a read schedules one more read a short time later,
  // once per end.
  const lateRead = useRef<{ endAt: string | null; timer: ReturnType<typeof setTimeout> | undefined }>({ endAt: null, timer: undefined });
  const refresh = useCallback(async () => {
    const current = ++run.current;
    if (!api) { setPeriod(null); return; }
    try {
      const next = await api.period();
      if (run.current !== current) return;
      setPeriod(next);
      setLastRead({ at: current, said: next ?? 'none' });
      if (next?.running === true && periodEnd(next) <= Date.now() && lateRead.current.endAt !== next.endAt) {
        lateRead.current.endAt = next.endAt;
        clearTimeout(lateRead.current.timer);
        lateRead.current.timer = setTimeout(() => { void refresh(); }, LATE_PERIOD_REREAD_MS);
      }
      return next !== null;
    } catch (error) {
      const none = serverHasNone(error);
      // Unless the server refuses it, the last known period stays, and with it what the page says and the history below it.
      // It is drawn again, so that one whose end has passed meanwhile reads as ended.
      const gone = none || isReadRefusal(error);
      if (run.current === current) setPeriod((last) => (gone || !last ? null : { ...last }));
      if (run.current === current && none) setLastRead({ at: current, said: 'none' });
      // "None" is an answer, too: it settles a saved change.
      return none && run.current === current;
    }
  }, [api]);
  useFocusEffect(useCallback(() => {
    const late = lateRead.current;
    void refresh();
    return () => { run.current += 1; clearTimeout(late.timer); };
  }, [refresh]));
  // Focus cleanup runs only on blur, or while focused, so
  // a late read scheduled on a blurred screen (by the end-timer read below)
  // is cleared, and any read in flight dropped, when the client changes or
  // the screen unmounts, whatever its focus.
  useEffect(() => {
    const late = lateRead.current;
    return () => { run.current += 1; clearTimeout(late.timer); late.endAt = null; };
  }, [refresh]);
  // #8790: a screen left open past the period's end reads the period again
  // then. While the offer is held the server stops returning a period once it
  // ends; with the offer released it keeps the ended one for its 14 days.
  useEffect(() => {
    const end = periodEnd(period);
    const now = Date.now();
    if (!Number.isFinite(end) || end <= now) return undefined;
    const timer = setTimeout(() => { void refresh(); }, Math.min(end - now + 1000, 2 ** 31 - 1));
    return () => clearTimeout(timer);
  }, [period, refresh]);
  return { period, phase: periodPhase(period, Date.now()), refresh, lastRead, reads: run, accept: setPeriod };
}

export function NativePracticeBadge({ flag, running, mine = false }: { flag: string | null; running: boolean; mine?: boolean }) {
  const { language } = useNativeUi();
  const t = (key: string, vars?: Record<string, string | number>) => learningPeriodText(key, vars, language);
  const badge = practiceBadge(flag, { running, mine });
  if (!badge) return null;
  return <View accessible accessibilityLabel={t(badge.titleKey)}><Body muted>{t(badge.labelKey)}</Body></View>;
}

// Home: when the period ends and the way into practice history.
export function NativeLearningPeriodBanner() {
  const api = useNativeLearningPeriodApi();
  const { period } = useNativeLearningPeriod(api);
  const { language } = useNativeUi();
  const t = (key: string, vars?: Record<string, string | number>) => learningPeriodText(key, vars, language);
  const router = useRouter();
  const state = period ? bannerState(period, Date.now()) : null;
  // The reader's own group clock (#9446), read only when there is a period to date.
  const { viewerZone } = useNativeGroupClock(Boolean(state));
  if (!state) return null;
  const when = formatNativeLearningPeriodWhen(state.when, viewerZone, language);
  return <Card>
    <Heading level={3}>{state.phase === 'running' ? t('learningPeriod.banner.ends', { when }) : t('learningPeriod.ended', { when })}</Heading>
    {state.phase === 'running' ? <Body>{t('learningPeriod.banner.body')}</Body> : null}
    <Button label={t('learningPeriod.openHistory')} variant="secondary" onPress={() => router.push('/account')} />
  </Card>;
}

function PromiseNotes({ admin = false, language = 'en' }: { admin?: boolean; language?: 'en' | 'es' }) {
  const t = (key: string, vars?: Record<string, string | number>) => learningPeriodText(key, vars, language);
  return <View style={{ gap: spacing.xs }}>
    <Body muted>{t('learningPeriod.promise')}</Body>
    <Body muted>{t('learningPeriod.hiddenNotErased')}</Body>
    <Body muted>{t('learningPeriod.messageRemoval')}</Body>
    <Body muted>{t('learningPeriod.automationPreview')}</Body>
    {admin ? <Body muted>{t('learningPeriod.organizationLevel')}</Body> : null}
  </View>;
}

const LINE_LABEL: Record<string, string | null> = {
  available: null, refused: 'learningPeriod.line.notUndoable', undone: 'learningPeriod.line.undone',
  kept: 'learningPeriod.line.kept', sent: 'learningPeriod.line.sent', final: 'learningPeriod.line.final',
};
const LINE_NOTE: Record<string, string | null> = {
  available: 'learningPeriod.line.available', refused: null, undone: 'learningPeriod.line.undoneNote',
  kept: 'learningPeriod.line.keptNote', sent: 'learningPeriod.line.sentNote', final: 'learningPeriod.line.finalNote',
};

export function NativePracticeHistory({ api, running, onChanged }: { api: LearningPeriodApi; running: boolean; onChanged: () => void }) {
  const writer = useBusinessWriter();
  const requests = useBusinessRequests(api);
  const nativeUi = useNativeUi();
  const ui: NativeUiText = nativeUi.t;
  const t = (key: string, vars?: Record<string, string | number>) => learningPeriodText(key, vars, nativeUi.language);
  const [acceptedEntries, setAcceptedEntries] = useBusinessDraftState(() => new Set<string>());
  useEffect(() => { setMessage(''); setConfirmId(null); setRefusals(new Map()); }, [requests]);
  const [entries, setEntries] = useState<Entry[]>([]);
  // #12334: a practice entry is a moment in the viewer's chapter, so it shows
  // on that chapter's clock with its zone named and in the app's language, as
  // the website's practice history does. Tooling ledger 1081: the clock is read
  // only once there is an entry to show. A stamp the group clock cannot read
  // falls back to the general reader in the app's language (an entry whose
  // stamp nothing can read never reaches this list: normalizeHistory drops it).
  const { formatMoment } = useNativeGroupClock(entries.length > 0);
  const [serverRunning, setServerRunning] = useState(false);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [more, setMore] = useState(false);
  const [refusals, setRefusals] = useState(() => new Map<string, string>());
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [operation, setOperation] = useBusinessState<{ undoId: string } | 'refresh' | null>(null);
  const [operate] = useBusinessOperation<typeof operation>(setOperation, null);
  const busy = operation !== null;
  const waitReason = operation === 'refresh' ? ui('Refreshing practice history…') : ui('Undoing a practice action…');
  const [message, setMessage] = useBusinessDraftState('');
  // #17272: an undo whose answer was lost, and the count of reads at that moment. Every later history says
  // what became of it, until one shows it as undone: it can arrive after the first of them.
  const lostUndo = useRef<{ id: string; kinds: string[]; at: number } | null>(null);
  const run = useRef(0);
  const settleUndo = useCallback((read: Entry[], at: number) => {
    const lost = lostUndo.current;
    const line = lost ? read.find((entry) => entry.id === lost.id) : undefined;
    if (!lost || !line || at <= lost.at) return;
    if (line.state === 'undone') {
      lostUndo.current = null;
      setMessage(learningPeriodText('learningPeriod.done', undefined, nativeUi.language));
      announceLearningUndone(lost.kinds);
    } else setMessage(nativeUiText(nativeUi.language)('No answer came. Your practice history was read again and does not show this action as undone.'));
  }, [nativeUi.language, setMessage]);
  const load = useCallback(async () => {
    const ticket = requests.capture();
    const current = ++run.current;
    setLoading(true); setFailed(false);
    try {
      const history = await api.history(null);
      if (!ticket.isCurrent() || current !== run.current || !history) return;
      setEntries(history.entries); setServerRunning(history.running); setMore(history.entries.length === HISTORY_PAGE);
      settleUndo(history.entries, current);
    } catch { if (ticket.isCurrent() && current === run.current) setFailed(true); }
    finally { if (ticket.isCurrent() && current === run.current) setLoading(false); }
  }, [api, requests, settleUndo]);
  useFocusEffect(useCallback(() => { void load(); return () => { run.current += 1; }; }, [load]));
  async function older() {
    const last = entries.at(-1);
    if (!last) return;
    const ticket = requests.capture();
    const current = ++run.current;
    try {
      const page = await api.history(last.createdAt);
      if (!ticket.isCurrent() || current !== run.current || !page) return;
      setEntries((previous) => [...previous, ...page.entries]); setMore(page.entries.length === HISTORY_PAGE);
      settleUndo(page.entries, current);
    } catch { if (ticket.isCurrent() && current === run.current) setFailed(true); }
  }
  async function undo(entry: Entry) {
    await operate({ undoId: entry.id }, async () => {
    const ticket = requests.capture();
     setMessage('');
    lostUndo.current = null;
    const takenKinds = [entry.actionKind, ...undoChain(entry.id, entries).map((item) => item.actionKind)];
    try {
      if (acceptedEntries.has(entry.id)) return;
      const result = await api.undo(entry.id, entry.version);
      setAcceptedEntries(previous => new Set(previous).add(entry.id));
      setConfirmId(null);
      setMessage(result.status === 'already_undone' ? t('learningPeriod.reason.alreadyUndone')
        : result.undoneCount > 1 ? t('learningPeriod.doneChain', { count: result.undoneCount - 1 }) : t('learningPeriod.done'));
      setRefusals(new Map());
      // The screens showing what was taken back re-read it (undoneSignal.js).
      if (ticket.isCurrent()) announceLearningUndone(takenKinds);
    } catch (error) {
      if (!ticket.isCurrent()) return;
      if (writeWasNotAnswered(error)) {
        lostUndo.current = { id: entry.id, kinds: takenKinds, at: run.current };
        setMessage(ui('We could not confirm whether this was undone. Check its line in the list before you try again.'));
        return;
      }
      const reason = undoRefusalReason(error);
      if (reason !== 'learningPeriod.reason.stale') setRefusals((previous) => new Map(previous).set(entry.id, reason));
      setMessage(t(reason));
    } finally {
      if (await checkBusinessContinuation(writer, ticket.isCurrent) === 'current') {
        setConfirmId(null);
        await load();
        if (ticket.isCurrent()) onChanged();
      }
    }

    });
  }
  const live = running && serverRunning;
  return <View style={{ gap: spacing.sm }}>
    <Heading level={3}>{t('learningPeriod.history.title')}</Heading>
    <Button label={ui('Refresh')} busy={operation === 'refresh'} disabled={busy} disabledReason={waitReason} variant="secondary" onPress={() => void operate('refresh', async () => { const current = requests.capture().isCurrent; if (await checkBusinessContinuation(writer, current) === 'current') await load(); })} />
    <Body>{t(live ? 'learningPeriod.history.intro' : 'learningPeriod.history.afterEnd')}</Body>
    {loading ? <Body muted>{t('learningPeriod.history.loading')}</Body> : null}
    {message ? <Body accessibilityRole="text">{message}</Body> : null}
    {failed ? <><Notice>{t('learningPeriod.history.failed')}</Notice><Button label={t('learningPeriod.history.retry')} variant="secondary" onPress={() => { void load(); }} /></> : null}
    {!loading && !failed && entries.length === 0 ? <Body>{t('learningPeriod.history.empty')}</Body> : null}
    {entries.map((entry) => {
      const { status, reasonKey } = entryStatus(entry, { running: live, refusals });
      const action = kindText(entry, t);
      const label = LINE_LABEL[status];
      const note = reasonKey ?? LINE_NOTE[status];
      const summary = confirmId === entry.id ? undoSummary(entry.id, entries) : null;
      return <View key={entry.id} testID={`practice-line-${entry.id}`} style={{ gap: spacing.xs }}>
        <Body>{label ? `${action} · ${t(label)}` : action}</Body>
        <Body muted>{formatMoment(entry.createdAt) ?? formatDateTime(entry.createdAt, nativeUi.language)}</Body>
        {note ? <Body muted>{t(note)}</Body> : null}
        {status === 'available' && !acceptedEntries.has(entry.id) && !summary ? <Button label={t('learningPeriod.line.undoLabel', { action })} variant="secondary" onPress={() => setConfirmId(entry.id)} /> : null}
        {summary ? <View style={{ gap: spacing.xs }}>
          <Heading level={3}>{t('learningPeriod.confirm.title')}</Heading>
          {summary.laterSteps > 0 ? <Body>{t(summary.laterSteps === 1 ? 'learningPeriod.confirm.chainOne' : 'learningPeriod.confirm.chainOther', { count: summary.laterSteps })}</Body> : null}
          {summary.staysSent.length > 0 ? <Body>{t('learningPeriod.confirm.staysSentIntro')}</Body> : null}
          {summary.staysSent.map((sent: Entry) => <Body key={sent.id}>{t('learningPeriod.confirm.staysSent', { action: kindText(sent, t) })}</Body>)}
          <Body muted>{t('learningPeriod.confirm.record')}</Body>
          <Button label={t('learningPeriod.confirm.go')} busy={operation !== 'refresh' && operation?.undoId === entry.id} disabledReason={waitReason} onPress={() => { void undo(entry); }} disabled={busy} />
          <Button label={t('learningPeriod.confirm.cancel')} variant="quiet" disabled={busy} disabledReason={waitReason} onPress={() => setConfirmId(null)} />
        </View> : null}
      </View>;
    })}
    {more ? <Button label={t('learningPeriod.history.older')} variant="secondary" onPress={() => { void older(); }} /> : null}
  </View>;
}

// Account: the administrator's offer and controls, and the practice history.
export function NativeLearningPeriodCard() {
  const api = useNativeLearningPeriodApi();
  const { period, phase, refresh, lastRead, reads, accept } = useNativeLearningPeriod(api);
  const writer = useBusinessWriter();
  const requests = useBusinessRequests(api ?? {});
  const nativeUi = useNativeUi();
  const ui = nativeUi.t;
  const t = (key: string, vars?: Record<string, string | number>) => learningPeriodText(key, vars, nativeUi.language);
  const [accepted, setAccepted] = useBusinessDraftState(false);
  useEffect(() => { setFailed(''); setMessage(''); setConfirmEnd(false); setLostEnd(null); }, [requests]);
  const [length, setLength] = useState<7 | 14>(14);
  const [operation, setOperation] = useBusinessState<'start' | 'end' | 'refresh' | null>(null);
  const [operate] = useBusinessOperation<typeof operation>(setOperation, null);
  const busy = operation !== null;
  const waitReason = operation === 'start' ? ui('Starting the learning period…')
    : operation === 'end' ? ui('Ending the learning period…') : ui('Refreshing the learning period…');
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [message, setMessage] = useBusinessDraftState('');
  const [failed, setFailed] = useBusinessDraftState<ReturnType<typeof startRefusalKey> | ''>('');
  const { viewerZone } = useNativeGroupClock(Boolean(api && period));
  // #17272: the count of reads when an end got no answer or was refused. Ending is final and for everybody,
  // so only a later read says what became of it. `sure`: the refusal itself proves that this press changed nothing.
  const [lostEnd, setLostEnd] = useState<{ at: number; refused: boolean; sure: boolean } | null>(null);
  const endRead = lostEnd !== null && lastRead.at > lostEnd.at;
  const endUnread = lostEnd !== null && !endRead && !lostEnd.sure;
  const endWords = lostEnd === null ? null
    : endUnread ? ui('We could not confirm whether the learning period ended. It may have ended for everyone. Refresh to check before you try again.')
      : !endRead || periodRunning(lastRead.said) ? lostEnd.refused ? t('learningPeriod.endEarly.failed') : ui('No answer came when you tried to end the learning period. It was read again and is still running.')
        : t('learningPeriod.endEarly.done');
  const endNotice = endWords ? <Notice accessibilityRole="alert">{endWords}</Notice> : null;
  const refreshButton = accepted || endUnread ? <Button label={ui('Refresh')} busy={operation === 'refresh'} disabled={busy} disabledReason={waitReason} variant="secondary" onPress={() => void operate('refresh', async () => { const current = requests.capture().isCurrent; if (await checkBusinessContinuation(writer, current) === 'current' && await refresh()) setAccepted(false); })} /> : null;
  if (!api) return null;
  // A period that cannot be read, or is no longer shown, must not take the line about its end with it.
  if (!period && (endNotice || message)) return <Card>{refreshButton}<Heading level={2}>{t('learningPeriod.title')}</Heading>{message ? <Body>{message}</Body> : null}{endNotice}</Card>;
  if (!period || (phase === 'unused' && !period.isAdmin)) return null;
  const when = formatNativeLearningPeriodWhen(period.endAt, viewerZone, nativeUi.language);
  const sharedDemoRefused = failed === 'learningPeriod.offer.sharedDemo' || message === ui(sharedDemoMessageKey);
  const startNotice = failed ? <Notice accessibilityRole="alert">{learningPeriodText(failed, undefined, nativeUi.language)}</Notice> : null;
  async function start() {
    await operate('start', async () => {
    if (!api || accepted) return;
    const ticket = requests.capture();
     setFailed(''); setMessage('');
    try { const next = await api.start(length); setAccepted(true); setMessage(t('learningPeriod.offer.started', { when: formatNativeLearningPeriodWhen(next?.endAt, viewerZone, nativeUi.language) })); }
    catch (error) { if (ticket.isCurrent()) setFailed(startRefusalKey(error)); }
    finally { if (await checkBusinessContinuation(writer, ticket.isCurrent) === 'current' && await refresh()) setAccepted(false); }

    });
  }
  async function endEarly() {
    await operate('end', async () => {
    if (!api || accepted) return;
    const ticket = requests.capture();
    const lostBefore = lostEnd !== null && !lostEnd.sure;
     setMessage(''); setLostEnd(null);
    try {
      const ended = await api.endEarly();
      // The answer is the ended period: it stands also when the read after it fails.
      if (ticket.isCurrent()) { setFailed(''); if (ended) accept(ended); }
      setAccepted(true); setMessage(t('learningPeriod.endEarly.done')); setConfirmEnd(false);
    }
    catch (error) {
      if (!ticket.isCurrent()) return;
      // "Not running": an earlier end had arrived, or a colleague ended it. After an end without an answer no
      // refusal says that nothing changed: that end can have arrived meanwhile.
      if (sharedDemoRefusal(error)) { setMessage(organizationControlFailure(error, 'learningPeriod.endEarly.failed', nativeUi.language, ui)); return; }
      const refused = !writeWasNotAnswered(error);
      const sure = refused && !lostBefore && !notRunning(error);
      setLostEnd({ at: reads.current, refused, sure });
      if (!sure) setConfirmEnd(false);
    }
    finally { if (await checkBusinessContinuation(writer, ticket.isCurrent) === 'current' && await refresh()) setAccepted(false); }

    });
  }
  return <Card>
    {refreshButton}
    <Heading level={2}>{phase === 'unused' ? t('learningPeriod.offer.title') : t('learningPeriod.title')}</Heading>
    {message ? <Body>{message}</Body> : null}
    {endNotice}
    {phase === 'unused' ? (sharedDemoRefused ? startNotice : <>
      <Body>{t('learningPeriod.offer.body')}</Body>
      <Body>{t('learningPeriod.offer.length')}</Body>
      <Button fitWords keepPill label={t('learningPeriod.offer.days14')} variant="secondary" selected={length === 14} onPress={() => setLength(14)} />
      <Button fitWords keepPill label={t('learningPeriod.offer.days7')} variant="secondary" selected={length === 7} onPress={() => setLength(7)} />
      <PromiseNotes admin language={nativeUi.language} />
      <Body muted>{`${t('learningPeriod.offer.once')} ${t('learningPeriod.offer.verified')}`}</Body>
      {startNotice}
      <Button label={t('learningPeriod.offer.start')} disabled={accepted || busy} disabledReason={busy ? waitReason : ui('Refresh to check whether the learning period started.')} busy={operation === 'start'} onPress={() => { void start(); }} />
    </>) : <>
      {startNotice}
      {endUnread ? null : <Body>{phase === 'running' ? (period.isAdmin ? t('learningPeriod.running.admin', { when }) : t('learningPeriod.banner.ends', { when })) : t('learningPeriod.ended', { when })}</Body>}
      {phase === 'running' ? <PromiseNotes admin={period.isAdmin} language={nativeUi.language} /> : null}
      {phase === 'running' && period.isAdmin && !sharedDemoRefused ? (confirmEnd ? <>
        <Body>{t('learningPeriod.endEarly.confirm')}</Body>
        <Button label={t('learningPeriod.endEarly.go')} variant="danger" busy={operation === 'end'} onPress={() => { void endEarly(); }}
          disabled={busy || accepted} disabledReason={busy ? waitReason : ui('Refresh to check whether the learning period ended.')} />
        <Button label={t('learningPeriod.endEarly.cancel')} variant="quiet" disabled={busy} disabledReason={waitReason} onPress={() => setConfirmEnd(false)} />
      </> : <Button label={t('learningPeriod.endEarly')} variant="destructive" disabled={endUnread} disabledReason={ui('Refresh to check whether the learning period ended.')} onPress={() => setConfirmEnd(true)} />) : null}
      <NativePracticeHistory api={api} running={phase === 'running'} onChanged={() => { void refresh(); }} />
    </>}
  </Card>;
}
