import { useBusinessDraftState } from '../lib/useBusinessDraftState';
import { BUSINESS_SAVED_STALE, checkBusinessContinuation } from '../lib/businessWriteContinuation';
import { useNativeUi } from '../lib/useNativeUi';
import { writeWasNotAnswered } from '../lib/unansweredWrite';
import { useBusinessRequests } from '../lib/useBusinessWriter';
import { useBusinessOperation, useBusinessSubjectState } from '../lib/useBusinessWriter';
import { useBusinessWriter, useBusinessState } from '../lib/useBusinessWriter';
import { useCallback, useEffect, useRef } from 'react';
import { Linking, StyleSheet, View } from 'react-native';
import { useIsFocused } from 'expo-router';

import { Body, Button, Card, Heading, Notice } from './ui';
import {
  LEADERSHIP_OUTCOME_COPY,
  leadershipCardState,
  leadershipFailureCopy,
  leadershipFailureReason,
  type LeadershipRecovery,
} from '../lib/governanceShared';
import { staffTwoStepSettings } from '../lib/staffTwoStepNotice';
import { claimMobileChapterLeadership, loadMobileLeadershipRecovery, withdrawMobileLeadershipClaim } from '../services/governance';
import { useApp } from '../state/AppProvider';
import { spacing } from '../theme/tokens';
import { groupMoment } from '../lib/evidenceTimestamp';
import { useSessionViewerTimeZone } from '../lib/useSessionViewerTimeZone';

const twoStep = staffTwoStepSettings();

// REQ-UG-CHAPTER-LEADERSHIP-RECOVERY-20261001: the native half of the web
// My chapter card. get_chapter_leadership_recovery() decides everything; a
// preview or a read in flight shows nothing. Claiming takes an
// explicit second press (the confirmation states the cooling-off window) and
// an AAL2 session, which the server re-checks.
export function ChapterLeadershipCard() {
  const writer = useBusinessWriter();
  const requests = useBusinessRequests(writer);
  const { catalogLabel, locale, regionalFormats, t } = useNativeUi();
  const { mode, organizationID, dashboard, chapterMemberships } = useApp();
  const chapterID = chapterMemberships?.find(row => row.selected)?.chapterID ?? dashboard?.member.chapterID ?? null;
  const [saved, setAccepted] = useBusinessSubjectState(JSON.stringify([organizationID, chapterID]), false);
  const focused = useIsFocused();
  // The reader's own group clock, with its zone named (#9446).
  const { viewerZone } = useSessionViewerTimeZone();
  const [recovery, setRecovery] = useBusinessDraftState<LeadershipRecovery | null>(null);
  const [confirming, setConfirming] = useBusinessDraftState(false);
  const [busy, setBusy] = useBusinessState(false);
  const [operate] = useBusinessOperation<typeof busy>(setBusy, false);
  const [error, setError] = useBusinessDraftState<string | null>(null);
  // #17272: a claim or withdrawal without an answer, and the count of reads at that moment.
  // Only a later read says what became of it. `claimID`: the claim the page knew then, so a new one is this press's.
  const [lost, setLost] = useBusinessSubjectState<{ kind: 'claim' | 'withdraw'; at: number; claimID: string | null } | null>(JSON.stringify([organizationID, chapterID]), null);
  const [readAt, setReadAt] = useBusinessDraftState(0);
  const unread = lost !== null && readAt <= lost.at;
  // Nothing is sent before the page has read what became of the last change, saved or without an answer.
  const accepted = saved || unread;
  const [readRefused, setReadFailed] = useBusinessDraftState(false, chapterID);
  // While a change is not confirmed its own line says so, and the button reads Refresh as that line does.
  // Without anything read there is no such line, and the failed read speaks for itself.
  const readFailed = readRefused && !(unread && recovery);
  const readFailure = t('Campaign leadership could not be loaded.');

  useEffect(() => {
    setRecovery(null);
    setConfirming(false);
  }, [mode, organizationID, setRecovery, setConfirming]);

  const reads = useRef(0);
  const refresh = useCallback(async (confirmAccepted = false) => {
    const ticket = requests.capture();
    if (!ticket.isCurrent()) return false;
    const at = ++reads.current;
    try {
      const next = await loadMobileLeadershipRecovery();
      if (at !== reads.current || !ticket.isCurrent()) return false;
      setRecovery(next);
      setReadAt(at);
      if (confirmAccepted) setAccepted(false);
      setReadFailed(false);
      setError(null);
      return true;
    }
    catch (failure) {
      if (at !== reads.current || !ticket.isCurrent()) return false;
      const code = (failure as { code?: string } | null)?.code;
      const unavailable = code === '42501' || code === 'PGRST202';
      if (unavailable) setRecovery(null);
      setReadFailed(!unavailable);
      return false;
    }
  }, [requests, setRecovery, setReadAt, setAccepted, setReadFailed, setError]);
  useEffect(() => {
    if (mode !== 'authenticated' || !focused) return;
    void refresh(); return () => { reads.current += 1; };
  }, [focused, mode, organizationID, refresh]);

  const stillPending = recovery?.claim?.status === 'pending';
  const arrived = lost?.kind === 'claim' ? Boolean(recovery?.claim && recovery.claim.id !== lost.claimID) : !stillPending;
  const lostWords = lost === null || (!unread && arrived) ? null
    : lost.kind === 'withdraw' ? (unread ? t('We could not confirm whether your claim was withdrawn. Refresh to check before you try again.')
      : t('No answer came. This was read again and your claim is still pending. You can try again.'))
      : unread ? t('We could not confirm whether your claim was made. Refresh to check before you try again.')
        : recovery?.eligible ? t('No answer came. This was read again and shows no claim from you. You can try again.')
          : recovery ? catalogLabel(leadershipFailureCopy(recovery.reason)) : null;
  const lostNotice = lostWords ? <Notice accessibilityRole="alert">{lostWords}</Notice> : null;
  const state = mode === 'authenticated' ? leadershipCardState(recovery) : 'hidden';
  // Nothing is left to offer, but the press still gets its answer.
  if (recovery && state === 'hidden' && mode === 'authenticated' && focused && !readFailed && lostNotice) return <Card>{lostNotice}</Card>;
  if (state === 'hidden' || !recovery) {
    return focused && readFailed ? <Card>
      <Notice>{readFailure}</Notice>
      <Button label={t('Try again')} variant="secondary" onPress={() => { setReadFailed(false); void refresh(); }} />
    </Card> : null;
  }

  async function run(action: () => Promise<void>) {
    const kind = stillPending ? 'withdraw' : 'claim';
    await operate(true, async () => {

    if (accepted) return;
    const current = requests.capture().isCurrent;
    const lostBefore = lost?.kind === kind;
    setError(null); setLost(null);
    try {
      await action();
      setAccepted(true);
      setConfirming(false);
      if (await checkBusinessContinuation(writer, current) !== 'current' || !await refresh(true)) setError(BUSINESS_SAVED_STALE);
    } catch (failure) {
      const reason = leadershipFailureReason(failure);
      const gone = kind === 'withdraw' && (failure as { code?: string } | null)?.code === 'P0002';
      // A refusal because of the very claim or withdrawal that got no answer before.
      if (writeWasNotAnswered(failure) || (lostBefore && (gone || reason === 'claim_pending'))) {
        setLost({ kind, at: reads.current, claimID: lostBefore ? lost?.claimID ?? null : recovery?.claim?.id ?? null }); setConfirming(false);
        if (await checkBusinessContinuation(writer, current) === 'current') await refresh();
        return;
      }
      if (gone && await checkBusinessContinuation(writer, current) === 'current') await refresh();
      if (!current()) return;
      setError(gone ? 'This claim is no longer open, so there was nothing to withdraw.'
        : kind === 'withdraw' ? 'The claim could not be withdrawn. Try again.' : leadershipFailureCopy(reason));
    }

    });
  }

  const claimWait = busy ? t('Wait for the current action to finish.') : unread ? t('An earlier change is not confirmed yet. Press Refresh first.') : accepted ? t(BUSINESS_SAVED_STALE) : undefined;
  const claim = recovery.claim;
  const outcome = claim && claim.status !== 'pending' ? LEADERSHIP_OUTCOME_COPY[claim.status] : null;
  const chapter = recovery.chapterName ?? t('your campaign');
  return (
    <Card>
      {readFailed ? <Notice>{readFailure}</Notice> : null}
      {(accepted || error || readFailed) ? <Button label={t(readFailed ? 'Try again' : 'Refresh')} variant="secondary" disabled={busy} disabledReason={t('Wait for the current action to finish.')} onPress={() => { void operate(true, async () => {
        if (readFailed && !accepted) { await refresh(); return; }
        const current = requests.capture().isCurrent;
        if (await checkBusinessContinuation(writer, current) === 'current') await refresh(true);
      }); }} /> : null}
      {state === 'pending' && claim ? (
        <View style={styles.stack}>
          <Heading level={3}>{t('Your campaign leadership claim is pending')}</Heading>
          <Body muted>{t('It takes effect {when} unless an organization Admin rejects it.', { when: groupMoment(claim.effectiveAt, viewerZone, locale, regionalFormats) ?? t('after the cooling-off window') })}</Body>
          <Button label={t('Withdraw claim')} variant="secondary" busy={busy} disabled={busy || accepted} disabledReason={claimWait} onPress={() => { void run(() => withdrawMobileLeadershipClaim(writer, claim.id)); }} />
        </View>
      ) : state === 'outcome' && claim && outcome ? (
        <View style={styles.stack}>
          <Heading level={3}>{catalogLabel(outcome.title)}</Heading>
          {outcome.body ? <Body muted>{catalogLabel(outcome.body)}</Body> : null}
          {claim.status === 'rejected' && claim.decisionNote ? <Body muted>{t('Their note: {note}', { note: claim.decisionNote })}</Body> : null}
        </View>
      ) : (
        <View style={styles.stack}>
          <Heading level={3}>{t('Campaign leadership is available')}</Heading>
          <Body muted>{t('Your campaign\'s admins and committee members have had no activity for {months} months. You can claim campaign admin to restore local leadership.', { months: recovery.inactivityMonths })}</Body>
          <Body muted>{t('Organization Admins are told right away and have {hours} hours to reject the claim before it takes effect.', { hours: recovery.coolingOffHours })}</Body>
          {!recovery.mfaAssured ? (
            <>
              <Body muted>{t('To protect campaign leadership, confirm your sign-in with a code from an authenticator app before claiming the role.')}</Body>
              <Button label={t(twoStep.action)} variant="secondary" onPress={() => { void Linking.openURL(twoStep.url).catch(() => setError(twoStep.openFailed)); }} />
            </>
          ) : confirming ? (
            <>
              <Body>{t('You will become an Admin of {chapter} in {hours} hours unless an organization Admin rejects the claim. Organization Admins are notified now.', { chapter, hours: recovery.coolingOffHours })}</Body>
              <Button label={t('Confirm claim')} busy={busy} disabled={busy || accepted || !recovery.chapterId} disabledReason={claimWait ?? t('Refresh to check which campaign you can claim.')} onPress={() => { if (recovery.chapterId) void run(() => claimMobileChapterLeadership(writer, recovery.chapterId as string)); }} />
              <Button label={t('Cancel')} variant="secondary" disabled={busy || accepted} disabledReason={claimWait} onPress={() => setConfirming(false)} />
            </>
          ) : (
            <Button label={t('Claim campaign admin')} disabled={busy || accepted} disabledReason={claimWait} onPress={() => { setError(null); setConfirming(true); }} />
          )}
        </View>
      )}
      {lostNotice}
      {error ? <Body accessibilityRole="alert">{catalogLabel(error)}</Body> : null}
      {saved && error !== BUSINESS_SAVED_STALE ? <Body>{t(BUSINESS_SAVED_STALE)}</Body> : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  stack: { gap: spacing.sm },
});
