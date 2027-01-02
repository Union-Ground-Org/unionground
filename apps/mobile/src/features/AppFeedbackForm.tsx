import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { StyleSheet, View } from 'react-native';

import { LANGUAGE_SELF_NAMES } from '../../../../src/lib/languages.js';
import { BottomSheet } from '../components/BottomSheet';
import { DisabledStateBoundary } from '../components/DisabledStateBoundary';
import { SwitchControl } from '../components/SwitchControl';
import { Text, TextInput } from '../components/Text';
import { Body, Button } from '../components/ui';
import { appFeedbackCopy } from '../lib/appFeedbackCopy';
import { APP_FEEDBACK_SCREENS, appFeedbackDetails } from '../lib/appFeedbackDetails';
import type { NativeUiKey } from '../lib/nativeUiCopy';
import type { PlusTab } from '../lib/plusChooser';
import { readRetainedDraft, retireRetainedDraft, settleRetainedDraft, subscribeResumeDrafts, writeRetainedDraft } from '../lib/resumeDraftHolder';
import type { MobileSessionWriter } from '../services/supabase';
import type { FeedbackKey } from './appFeedbackResume';
import type { FeedbackVisit } from '../../../../src/features/appFeedback/useFeedbackOwner.js';
import { useNativeUi } from '../lib/useNativeUi';
import { messageMoment } from '../lib/messageTimes';
import { useSessionViewerTimeZone } from '../lib/useSessionViewerTimeZone';
import { useRequestGeneration } from '../lib/useRequestGeneration';
import {
  APP_FEEDBACK_MAX_LENGTH,
  readAppFeedbackContext,
  readMyAppFeedback,
  sendAppFeedback,
  type AppFeedbackContext,
  type AppFeedbackDetails,
  type AppFeedbackRole,
  type AppFeedbackScope,
  type AppFeedbackSendOutcome,
  type MyAppFeedback,
} from '../services/appFeedback';
import { nativeRandomUUID } from '../services/nativeRandomUUID';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';

/**
 * A send whose answer never came, with everything it sent. The server keeps
 * one feedback per key and compares every detail, so sending again resends
 * these exact details under the same key (#14905).
 */
export type AppFeedbackAttempt = {
  key: string; body: string;
  /** The reply switch as the person set it, which a retry matches (#14957). */
  reply: boolean;
  /** What was sent for it: the switch, and only with a contact to reply to. */
  replyAllowed: boolean;
  tab: PlusTab; details: AppFeedbackDetails;
};

type SendOutcome = Exclude<AppFeedbackSendOutcome, { kind: 'keyTaken' }> | { kind: 'kept' } | { kind: 'sessionFailed' };
/** A successful send leaves only a notice for this login and workspace. */
export type AppFeedbackDraft = {
  words: string; reply: boolean; attempt: AppFeedbackAttempt | null;
  notice?: { outcome: SendOutcome; retry: boolean };
};

/** Every detail that was sent, so a new one cannot be left out (#14957). */
function sameDetails(a: AppFeedbackDetails, b: AppFeedbackDetails): boolean {
  const keys = Object.keys(a) as (keyof AppFeedbackDetails)[];
  return keys.length === Object.keys(b).length && keys.every((key) => a[key] === b[key]);
}

/** The role's name, as the hat switcher and the staff desks say it. */
const ROLE_WORDS = {
  member: 'Worker', steward: 'Committee', coordinator: 'Campaign lead', organizer: 'Organizer',
  advisor: 'Advisor', admin: 'Admin', vp: 'Campaign chair',
} as const satisfies Record<AppFeedbackRole, NativeUiKey>;

/** `kept`: an earlier unconfirmed send turned out to be kept. `retryNotSent`: sending again was refused, and the earlier send is still unconfirmed (why is in `retryReason`). */
type Status = 'edit' | 'sending' | 'retryNotSent' | SendOutcome['kind'];
type ContextState = { kind: 'loading' } | { kind: 'failed' } | { kind: 'notReleased' } | {
  kind: 'ready'; context: AppFeedbackContext;
  /** The send's answer already waiting when this read began, so older than it (#15468). */
  settled: AppFeedbackDraft['notice'] | null;
};
type MineState = { kind: 'loading' } | { kind: 'failed' } | { kind: 'ready'; rows: MyAppFeedback[]; hasOlder: boolean };

// #13905 area 2: the form for feedback to Union Ground's developers, in the
// shared bottom sheet, opened from App feedback in the + column. It says who
// reads it, shows what goes with the words before sending, keeps the words
// through a failed send, and lists what the person sent and whether it was
// read. The server decides every refusal.
export default function AppFeedbackForm({ scope, tab, close, draftKey, writer, destination, settled, recheck, onAvailability }: {
  scope: AppFeedbackScope;
  tab: PlusTab;
  close: () => void;
  draftKey: FeedbackKey;
  writer: MobileSessionWriter;
  /** Where the topic goes now (#13905 area 4); only `developers` may send. */
  destination: string;
  /** New with every answer about the route, also when it did not change. */
  settled: object | null;
  /** Read the route and admission again for this visit. */
  recheck: () => void;
  /** Each context answer: admitted, or not (any more). */
  onAvailability: (ready: boolean) => void;
}) {
  const { t, language, regionalFormats } = useNativeUi();
  const { viewerZone } = useSessionViewerTimeZone();
  const copy = appFeedbackCopy(language);
  const theme = useTheme();

  // One lane each: a newer read of one never discards an answer to another.
  const contextRequests = useRequestGeneration(writer);
  const mineRequests = useRequestGeneration(writer);
  const sendRequests = useRequestGeneration(writer);
  const entry = useSyncExternalStore(subscribeResumeDrafts, () => readRetainedDraft(draftKey), () => null);
  const { words = '', reply = false, attempt = null } = entry?.value ?? {};
  const [status, setStatus] = useState<Status>('edit');
  const [contextState, setContextState] = useState<ContextState>({ kind: 'loading' });
  // Each completed read schedules the next check, even if its retry time
  // or failure is identical. No timer runs while a read is pending.
  const [refresh, setRefresh] = useState({ pending: false, failed: false });
  const [retryReason, setRetryReason] = useState<'refused' | 'noContact' | 'invalid' | 'limited' | 'sessionFailed' | null>(null);
  /** When the demo's limit frees a slot, from a refused send (area 5). */
  const [limitRetryAt, setLimitRetryAt] = useState<string | null>(null);
  const [mine, setMine] = useState<MineState>({ kind: 'loading' });
  const sending = useRef(false);
  const availability = useRef(onAvailability);
  availability.current = onAvailability;
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  // Same id for this form's whole life, but a new object on each render.
  const keyRef = useRef(draftKey);
  keyRef.current = draftKey;

  // Store edits in the holder immediately, never copy defaults back from
  // a hidden or remounted form. Close is reversible; clearing is not.
  function edit(nextWords: string, nextReply: boolean) {
    if (!sendRequests.capture().isCurrent() || readRetainedDraft(draftKey)?.pending) return;
    if (!nextWords && !nextReply && !attempt) retireRetainedDraft(draftKey);
    else writeRetainedDraft(draftKey, { words: nextWords, reply: nextReply, attempt });
    setStatus('edit');
  }

  // After a refused send the context is read again behind the form, which
  // keeps the words, the reason and Send in view, also if that read fails.
  const loadContext = useCallback((again = false) => {
    const ticket = contextRequests.begin();
    const settled = readRetainedDraft(keyRef.current)?.value.notice ?? null;
    setRefresh((prior) => ({ pending: true, failed: again && prior.failed }));
    if (!again) setContextState({ kind: 'loading' });
    void readAppFeedbackContext(writer, scopeRef.current).then((read) => {
      if (!ticket.isCurrent()) return;
      setRefresh({ pending: false, failed: false });
      availability.current(read.released);
      if (!read.released) { setContextState({ kind: 'notReleased' }); return; }
      setContextState({ kind: 'ready', context: read.context, settled });
      // A fresh answer from the server replaces a refused send's retry time (#15264).
      setLimitRetryAt(null);
      if (!read.context.limit?.retryAt) {
        setStatus((now) => (now === 'limited' ? 'edit' : now));
        setRetryReason((reason) => (reason === 'limited' ? null : reason));
      }
    }, () => {
      if (!ticket.isCurrent()) return;
      setRefresh({ pending: false, failed: again });
      availability.current(false);
      if (!again) setContextState({ kind: 'failed' });
    });
  }, [contextRequests, writer]);

  const loadMine = useCallback(() => {
    const ticket = mineRequests.begin();
    setMine({ kind: 'loading' });
    void readMyAppFeedback(writer).then((read) => {
      if (!ticket.isCurrent()) return;
      setMine(read.released ? { kind: 'ready', rows: read.rows, hasOlder: read.hasOlder } : { kind: 'failed' });
    }, () => { if (ticket.isCurrent()) setMine({ kind: 'failed' }); });
  }, [mineRequests, writer]);

  // A route away from developers stops any read and any send that has not
  // dispatched yet; the retained draft stays copy-only (#13905 area 4).
  // While the route stays, each answer only refreshes the context behind the
  // form, which keeps the words and a send in flight.
  const readyRef = useRef(false);
  readyRef.current = contextState.kind === 'ready';
  useEffect(() => {
    if (destination === 'developers') { loadContext(readyRef.current); return; }
    contextRequests.invalidate();
    sendRequests.invalidate();
    setContextState({ kind: 'notReleased' });
  }, [destination, settled, contextRequests, sendRequests, loadContext]);

  const context = destination === 'developers' && contextState.kind === 'ready' ? contextState.context : null;
  const settledFirst = contextState.kind === 'ready' ? contextState.settled : null;
  const readable = Boolean(context && !refresh.failed);
  const hasDraft = Boolean(words || attempt);
  useEffect(() => {
    if (readable) loadMine();
    else { mineRequests.invalidate(); setMine({ kind: 'loading' }); }
  }, [readable, loadMine, mineRequests]);
  const body = words.trim();
  // The demo (area 5) never sends a name or an email, so it offers no switch.
  const demo = context?.demo === true;
  const canReply = !demo && Boolean(context?.replyName && context.replyEmail);
  // The demo's limit is full while the server's last word (the context, or a
  // refused send not yet followed by a fresh context) names a retry time.
  const retryTimes: string[] = [];
  if (demo && context?.limit?.retryAt) retryTimes.push(context.limit.retryAt);
  if (demo && limitRetryAt) retryTimes.push(limitRetryAt);
  const retryAt = retryTimes.sort((a, b) => Date.parse(b) - Date.parse(a))[0] ?? null;
  const limitFull = retryAt !== null;
  // Only the server says when the slot is free (#15264): the phone's clock
  // just times the next read, at least once a minute and every 30 seconds
  // once the stated time looks past, so a clock that runs fast or slow can
  // neither open Send early nor keep it closed long. A timer due while the
  // app was away fires on return.
  useEffect(() => {
    if (!retryAt || refresh.pending) return undefined;
    const wait = Date.parse(retryAt) - Date.now();
    const timer = setTimeout(() => loadContext(true), wait > 0 ? Math.min(wait + 250, 60_000) : 30_000);
    return () => clearTimeout(timer);
  }, [retryAt, refresh, loadContext]);
  const retryTime = retryAt ? messageMoment(retryAt, language, viewerZone, regionalFormats) : null;
  const replyAllowed = reply && canReply;
  const current = appFeedbackDetails(tab, language);
  // The same words and reply choice as an unconfirmed send go again with its
  // key and every detail it sent, even from another tab or in another
  // language, so the server finds the same request and cannot keep it twice.
  // Changed words or reply switch are a new request with a new key.
  const pinned = attempt && attempt.body === body && attempt.reply === reply ? attempt : null;
  const details = pinned?.details ?? current;

  async function send() {
    if (!context || !body || sending.current || refresh.failed || limitFull || !entry || readRetainedDraft(draftKey) !== entry) return;
    const next = pinned ?? { key: nativeRandomUUID(), body, reply, replyAllowed, tab, details: current };
    const pending = writeRetainedDraft(draftKey, { words, reply, attempt: next }, true);
    if (!pending) return;
    sending.current = true;
    const ticket = sendRequests.begin();
    setStatus('sending');
    // The gateway checks this before and after its own session check and
    // reports the moment it dispatches; after that only the login decides.
    // Once dispatched, the reply settles the reserved entry even if this
    // screen is gone; the transport still requires the same login.
    let dispatched = false;
    const live = () => dispatched || (ticket.isCurrent() && readRetainedDraft(draftKey) === pending);
    const visit = (writer as { feedbackVisit?: FeedbackVisit }).feedbackVisit;
    const sender = visit ? { ...writer, feedbackVisit: { ...visit, current: () => dispatched || visit.current() } } : writer;
    const result = await sendAppFeedback(sender, {
      body, details: next.details, scope, replyAllowed: next.replyAllowed, clientKey: next.key,
    }, live, () => { dispatched = true; });
    sending.current = false;
    if (!dispatched && !ticket.isCurrent()) {
      // Closed before dispatch: restore the exact draft, not a lost send.
      settleRetainedDraft(pending, entry.value);
      return;
    }
    // A taken key proves an earlier unconfirmed send was kept only when
    // this was a retry of that exact request.
    // Before dispatch nothing was sent: a refusal (no publication proof,
    // or the gateway's own session check) stays a refusal.
    const outcome: SendOutcome = !dispatched ? (result.kind === 'refused' ? result : { kind: 'sessionFailed' })
      : result.kind === 'keyTaken' ? { kind: pinned ? 'kept' : 'invalid' } : result;
    // A reply can arrive under the cover or after unmount. Settle only
    // the entry we reserved, independently of the old screen's lifetime.
    const kept = outcome.kind === 'sent' || outcome.kind === 'kept';
    const notice = { outcome, retry: pinned !== null };
    const retry = outcome.kind === 'unconfirmed' ? next : outcome.kind === 'noContact' ? null
      : outcome.kind === 'sessionFailed' ? attempt : pinned;
    settleRetainedDraft(pending, kept ? { words: '', reply: false, attempt: null, notice }
      : { words, reply, attempt: retry, notice });
  }

  // Only a form with fresh release proof consumes the answer. Matching the
  // entry protects a newer draft, even if the form reopened before settlement.
  useLayoutEffect(() => {
    if (!context || !entry?.value.notice) return;
    const { notice } = entry.value;
    const { outcome, retry } = notice;
    const kept = outcome.kind === 'sent' || outcome.kind === 'kept';
    if (!settleRetainedDraft(entry, kept ? null : { words, reply, attempt })) return;
    if (kept) {
      setStatus(outcome.kind);
      // Each demo send uses a slot, so the limits are read again before Send more.
      if (demo) loadContext(true);
      loadMine();
      return;
    }
    if (outcome.kind === 'unconfirmed') setStatus('unconfirmed');
    else if (retry) {
      // This send kept nothing, but the earlier one may have been kept, so
      // the form says so and why, and its key and details stay for the next
      // try. Without a reply contact the same request can never go again:
      // the next send is a new one, after the form has said the earlier one
      // may already have been sent.
      // When a newer read says a demo slot is free, the limit is no longer the
      // reason to give (#15490).
      setRetryReason(outcome.kind === 'limited' && notice === settledFirst && !context.limit?.retryAt ? null : outcome.kind);
      setStatus('retryNotSent');
    } else {
      // A definite refusal kept nothing, so its key is spent with it.
      setStatus(outcome.kind);
    }
    // A context read after this refusal already says whether a slot is free,
    // so the refusal's older time must not close Send again (#15468).
    if (outcome.kind === 'limited' && notice !== settledFirst) { setLimitRetryAt(outcome.retryAt); loadContext(true); }
    if (outcome.kind === 'refused' || outcome.kind === 'noContact') recheck();
  }, [context, settledFirst, entry, words, reply, attempt, demo, loadContext, loadMine, recheck]);

  const roleLabel = t(ROLE_WORDS[scope.role]);
  const screenLabel = t(APP_FEEDBACK_SCREENS[pinned?.tab ?? tab]);
  // A retry sends the earlier try's reply choice, so the form describes that one.
  const sentReply = pinned ? pinned.replyAllowed : replyAllowed;
  const earlierDetails = pinned !== null
    && (pinned.tab !== tab || !sameDetails(pinned.details, current) || pinned.replyAllowed !== replyAllowed);
  const busy = entry?.pending === true;
  const inputStyle = [styles.input, { backgroundColor: theme.input, color: theme.foreground, borderColor: theme.border }];
  const limitedText = retryTime ? copy.limitedUntil.replace('{time}', retryTime) : copy.limited;
  const failure = status === 'sessionFailed' ? copy.sessionFailed
    : status === 'refused' ? copy.refused : status === 'invalid' ? copy.invalid
    : status === 'unconfirmed' || (status === 'edit' && pinned && !busy) ? copy.unconfirmed : status === 'noContact' ? copy.noContact
      : status === 'limited' ? limitedText
      : status === 'retryNotSent' ? [copy.retryNotSent, retryReason === 'noContact' ? copy.noContact
        : retryReason === 'sessionFailed' ? copy.sessionRetryFailed
        : retryReason === 'refused' ? copy.notReleased : retryReason === 'limited' ? limitedText : null].filter(Boolean).join(' ') : null;

  return (
    <BottomSheet open title={copy.title} onClose={() => { sendRequests.invalidate(); close(); }} testID="app-feedback-sheet">
      {contextState.kind === 'loading' ? (
        <View accessible accessibilityLabel={copy.loading} accessibilityState={{ busy: true }} accessibilityLiveRegion="polite">
          <Body>{copy.loading}</Body>
        </View>
      ) : readable ? <Body>{copy.whoReads}</Body> : hasDraft ? <Body>{copy.held}</Body> : null}
      {contextState.kind === 'failed' || contextState.kind === 'notReleased' ? <>
        <Body accessibilityRole="alert">{contextState.kind === 'failed' ? copy.contextFailed : copy.notReleased}</Body>
        {hasDraft ? <Body>{destination === 'chapter' ? copy.chapter : copy.recover}</Body> : null}
        <Button label={copy.retry} variant="secondary" onPress={recheck} />
      </> : null}
      {context && (status === 'sent' || status === 'kept') ? <>
        <Body accessibilityRole="alert">{status === 'kept' ? copy.kept : copy.sent}</Body>
        <Button label={copy.sendMore} variant="secondary" onPress={() => setStatus('edit')} />
      </> : null}
      {(context || hasDraft) && status !== 'sent' && status !== 'kept' ? <>
        <Body>{copy.words}</Body>
        {!readable ? <Text selectable style={inputStyle}>{words}</Text> : <TextInput
          accessibilityLabel={copy.words}
          accessibilityHint={copy.wordsHint}
          placeholder={copy.wordsHint}
          placeholderTextColor={theme.mutedForeground}
          keyboardAppearance={theme.appearance}
          multiline
          maxLength={APP_FEEDBACK_MAX_LENGTH}
          value={words}
          editable={!busy}
          onChangeText={(next) => edit(next, reply)}
          style={[...inputStyle, styles.words]}
        />}
      </> : null}
      {!context && failure ? <Body accessibilityRole="alert">{failure}</Body> : null}
      {context && status !== 'sent' && status !== 'kept' ? <>
        <Body>{copy.sentWith}</Body>
        {earlierDetails ? <Body muted>{copy.earlierDetails}</Body> : null}
        <View accessible accessibilityLabel={[
          `${copy.screen}: ${screenLabel}`, `${copy.appVersion}: ${details.appVersion}`,
          `${copy.phone}: ${details.device}, ${details.system}`, `${copy.language}: ${LANGUAGE_SELF_NAMES[details.language]}`,
          `${copy.role}: ${roleLabel}`, `${copy.union}: ${context.union}`,
        ].join('. ')}>
          <Body muted>{copy.screen}: {screenLabel}</Body>
          <Body muted>{copy.appVersion}: {details.appVersion}</Body>
          <Body muted>{copy.phone}: {details.device}, {details.system}</Body>
          <Body muted>{copy.language}: {LANGUAGE_SELF_NAMES[details.language]}</Body>
          <Body muted>{copy.role}: {roleLabel}</Body>
          <Body muted>{copy.union}: {context.union}</Body>
        </View>
        <Body muted>{copy.nothingElse}</Body>
        {demo && context.limit ? <Body muted>{copy.demoLimit.replace('{perSession}', String(context.limit.perSession))
          .replace('{hours}', String(context.limit.hours)).replace('{allSessions}', String(context.limit.allSessions))}</Body> : null}
        {demo ? <Body>{copy.demo}</Body> : <>
        <View style={styles.switchRow}>
          <View style={styles.switchWords}><Body>{copy.reply}</Body></View>
          <DisabledStateBoundary disabled={!canReply || busy} accessibilityRole="switch" accessibilityLabel={`${copy.reply}. ${canReply ? '' : copy.noContact}`.trim()} checked={replyAllowed}>
            <SwitchControl accessibilityLabel={copy.reply} disabled={!canReply || busy} value={replyAllowed} onValueChange={(next) => edit(words, next)} />
          </DisabledStateBoundary>
        </View>
        <Body muted>{!canReply ? copy.noContact
          : sentReply ? copy.replyOn.replace('{name}', context.replyName ?? '').replace('{email}', context.replyEmail ?? '')
            : copy.replyOff}</Body>
        </>}
        {failure ? <Body accessibilityRole="alert">{failure}</Body> : null}
        {refresh.failed ? <>
          <Body accessibilityRole="alert">{copy.contextFailed}</Body>
          <Button label={copy.retry} variant="secondary" onPress={recheck} />
        </> : null}
        <Button label={copy.send} busy={busy} disabled={!body || limitFull || refresh.failed}
          disabledReason={refresh.failed ? (hasDraft ? copy.recover : copy.contextFailed) : !body ? copy.emptyReason : limitFull ? copy.limitBlocked.replace('{time}', retryTime ?? '') : undefined} onPress={() => void send()} />
      </> : null}
      {readable ? <>
      <Body>{copy.mine}</Body>
      {mine.kind === 'loading' ? <Body muted>{copy.loading}</Body> : null}
      {mine.kind === 'failed' ? <>
        <Body accessibilityRole="alert">{copy.mineFailed}</Body>
        <Button label={copy.retry} variant="secondary" onPress={() => { recheck(); loadMine(); }} />
      </> : null}
      {mine.kind === 'ready' && mine.rows.length === 0 ? <Body muted>{copy.mineEmpty}</Body> : null}
      {mine.kind === 'ready' ? mine.rows.map((row) => (
        <View key={row.id} accessible accessibilityLabel={`${row.body}. ${row.read ? copy.read : copy.unread}`} style={[styles.row, { borderColor: theme.border }]}>
          <Body numberOfLines={3}>{row.body}</Body>
          <Body muted>{row.read ? copy.read : copy.unread}</Body>
        </View>
      )) : null}
      {mine.kind === 'ready' && mine.hasOlder ? <Body muted>{copy.mineOlder}</Body> : null}
      </> : null}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  input: { minHeight: minimumTouchTarget, borderWidth: 1, borderRadius: radii.md, paddingHorizontal: spacing.md, fontSize: 16 },
  words: { minHeight: minimumTouchTarget * 3, paddingVertical: spacing.sm, textAlignVertical: 'top' },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: minimumTouchTarget },
  switchWords: { flex: 1 },
  row: { borderTopWidth: StyleSheet.hairlineWidth, paddingVertical: spacing.sm, gap: spacing.xs },
});
