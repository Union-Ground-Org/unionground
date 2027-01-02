import { useCallback, useEffect, useRef } from 'react';
import { StyleSheet } from 'react-native';

import { Body, Button, ButtonRow, Card, Heading, Notice, StateMessage, StatusPill } from '../components/ui';
import { BUSINESS_SAVED_STALE, settleBusinessWrite } from '../lib/businessWriteContinuation';
import { parseDatabaseTimestamp } from '../lib/evidenceTimestamp';
import type { NativeUiKey } from '../lib/nativeUiCopy';
import { useBusinessDraftState } from '../lib/useBusinessDraftState';
import { useBusinessOperation, useBusinessRequests, useBusinessState, useBusinessWriter } from '../lib/useBusinessWriter';
import { useNativeUi } from '../lib/useNativeUi';
import { useSessionViewerTimeZone } from '../lib/useSessionViewerTimeZone';
import { haptics } from '../services/haptics';
import {
  EMAIL_INTAKE_STATUSES,
  EmailIntakeError,
  loadStewardEmailIntakes,
  reviewedByPerson,
  reviewStewardEmailIntake,
  type EmailIntakeAction,
  type EmailIntakeRefusal,
  type EmailIntakeStatus,
  type StewardEmailIntake,
} from '../services/stewardEmailIntake';
import { useTheme } from '../theme/ThemeProvider';
import { spacing } from '../theme/tokens';
import { formatZoneInstant } from '../../../../src/lib/zoneTime.js';

// Record #14665, area 2: the website steward desk's Email intake section
// (src/views/StewardView.jsx, steward-email-intake) in both phone apps. The
// same filters, row facts and review steps: claim a pending email, accept or
// reject one under review, reopen a decided one. One action at a time; a
// refused or failed action says why under its email and keeps the list.

const STATUS_LABELS: Record<EmailIntakeStatus, NativeUiKey> = {
  pending: 'Pending',
  reviewing: 'Reviewing',
  accepted: 'Accepted',
  rejected: 'Rejected',
};

const ACTION_LABELS: Record<EmailIntakeAction, NativeUiKey> = {
  claim: 'Claim review',
  accept: 'Accept',
  reject: 'Reject',
  reopen: 'Reopen',
};

// Each server answer in words the steward can act on.
const REFUSALS: Record<EmailIntakeRefusal, NativeUiKey> = {
  staff: 'Only a committee member of this campaign, signed in with two-step verification, can review this email.',
  gone: 'This email is no longer in your campaign\'s intake.',
  moved: 'This email was already changed. Refresh to see where it stands.',
  failed: 'The email intake could not be updated. Try again.',
};

const ROUTE_HOLDS: Record<string, NativeUiKey> = {
  sender_unverified: 'Not routed: the sender\'s email address could not be verified.',
  sender_unknown: 'Not routed: no confirmed account uses this sender address.',
  sender_not_steward: 'Not routed: the sender is not a committee member or Admin of this campaign.',
  case_not_found: 'Not routed: the issue number matches no issue in this campaign.',
  case_ambiguous: 'Not routed: the email matches more than one issue.',
  case_access: 'Not routed: the sender cannot open that issue.',
  route_error: 'Not routed: automatic routing failed. Review it here.',
};

export function actionsFor(status: string): EmailIntakeAction[] {
  if (status === 'pending') return ['claim'];
  if (status === 'reviewing') return ['accept', 'reject'];
  if (status === 'accepted' || status === 'rejected') return ['reopen'];
  return [];
}

function statusLabel(status: string): NativeUiKey {
  return (EMAIL_INTAKE_STATUSES as readonly string[]).includes(status) ? STATUS_LABELS[status as EmailIntakeStatus] : 'Status unavailable';
}

type Read = { key: string; phase: 'loading' | 'ready' | 'error'; rows: StewardEmailIntake[] | null; reason: EmailIntakeRefusal | null };

/** @param scopeKey the steward desk's scope (useDeskScope().key): a new person, chapter or hat starts over. */
export function StewardEmailIntakeSection({ scopeKey }: { scopeKey: string }) {
  const { language, t } = useNativeUi();
  const theme = useTheme();
  const writer = useBusinessWriter();
  const requests = useBusinessRequests(writer, null);
  const { viewerZone } = useSessionViewerTimeZone();
  const [status, setStatus] = useBusinessDraftState<EmailIntakeStatus>('pending', scopeKey);
  const [read, setRead] = useBusinessState<Read | null>(null);
  const [busy, setBusy] = useBusinessState<string | null>(null);
  const [operate] = useBusinessOperation<typeof busy>(setBusy, null);
  const [failures, setFailures] = useBusinessDraftState<Record<string, NativeUiKey>>({}, scopeKey);
  const [updated, setUpdated] = useBusinessDraftState(false, scopeKey);
  const generation = useRef(0);
  const readKey = JSON.stringify([scopeKey, status]);

  const load = useCallback(async (): Promise<boolean> => {
    const ticket = ++generation.current;
    const owner = requests.capture();
    setRead((current) => ({ key: readKey, phase: 'loading', rows: current?.key === readKey ? current.rows : null, reason: null }));
    try {
      const rows = await loadStewardEmailIntakes(status);
      if (ticket !== generation.current || !owner.isCurrent()) return false;
      setRead({ key: readKey, phase: 'ready', rows, reason: null });
      return true;
    } catch (error) {
      if (ticket !== generation.current || !owner.isCurrent()) return false;
      const reason = error instanceof EmailIntakeError ? error.reason : null;
      // A refused read takes the rows away; any other failure keeps them.
      setRead((current) => ({ key: readKey, phase: 'error', rows: reason !== 'staff' && current?.key === readKey ? current.rows : null, reason }));
      return false;
    }
  }, [readKey, requests, setRead, status]);

  useEffect(() => {
    void load();
    return () => { generation.current += 1; };
  }, [load]);

  async function showUpdated(current: () => boolean): Promise<boolean> {
    const fresh = await load();
    if (fresh && current()) {
      setUpdated(true);
      void haptics.success();
    }
    return fresh;
  }

  async function review(item: StewardEmailIntake, action: EmailIntakeAction) {
    await operate(`${action}:${item.id}`, async () => {
      const current = requests.capture().isCurrent;
      setUpdated(false);
      setFailures((previous) => {
        const next = { ...previous };
        delete next[item.id];
        return next;
      });
      try {
        await reviewStewardEmailIntake(writer, item.id, action);
      } catch (error) {
        if (!current()) return;
        const reason = error instanceof EmailIntakeError ? error.reason : 'failed';
        if (reason === 'moved' && await reviewedByPerson(item.id, action, writer.userId)) {
          if (current()) await showUpdated(current);
          return;
        }
        if (!current()) return;
        setFailures((previous) => ({ ...previous, [item.id]: REFUSALS[reason] }));
        return;
      }
      await settleBusinessWrite(writer, {
        current,
        accepted: () => {},
        stale: () => setFailures((previous) => ({ ...previous, [item.id]: BUSINESS_SAVED_STALE as NativeUiKey })),
        refresh: () => showUpdated(current),
      });
    });
  }

  const shown = read?.key === readKey ? read : null;
  const rows = shown?.rows ?? null;
  const filter = (
    <ButtonRow accessibilityRole="radiogroup" accessibilityLabel={t('Filter external email intake')}>
      {EMAIL_INTAKE_STATUSES.map((value) => (
        <Button key={value} fitWords keepPill accessibilityRole="radio" label={t(STATUS_LABELS[value])} variant="secondary"
          selected={status === value} disabled={busy !== null} disabledReason={t('Wait for the current action to finish.')}
          onPress={() => { setUpdated(false); setStatus(value); }} />
      ))}
    </ButtonRow>
  );
  const loadFailure = shown?.phase === 'error' ? (
    <Card>
      <Body accessibilityRole="alert" style={{ color: theme.destructive }}>
        {t(shown.reason === 'staff' ? REFUSALS.staff : 'Email intake did not load. Try again.')}
      </Body>
      <Button label={t('Try again')} variant="secondary" onPress={() => { void load(); }} />
    </Card>
  ) : null;

  return (
    <>
      <Body muted>{t('Signed external messages for this campaign. Review is manual unless your organization turns on automatic routing; knowledge drafts are never published automatically.')}</Body>
      {filter}
      {updated ? <Notice tone="good">{t('Email intake review updated')}</Notice> : null}
      {loadFailure}
      {rows === null && shown?.phase !== 'error' ? <StateMessage loading title={t('Loading email intake')} body={t('Getting signed emails sent to the campaign.')} /> : null}
      {rows !== null && rows.length === 0 && shown?.phase === 'ready' ? <StateMessage title={t('No messages in this review state.')} body={t('Emails sent to the campaign will appear here.')} /> : null}
      {(rows ?? []).map((item) => {
        const subject = item.textWithheld ? t('Email attached to an issue') : item.subject || t('No subject');
        const received = formatZoneInstant(parseDatabaseTimestamp(item.receivedAt), language, viewerZone);
        const route = item.autoRoutedAt ? [
          t('Routed automatically'),
          item.routedCaseReference ? t('Attached to issue {reference}', { reference: item.routedCaseReference }) : null,
          !item.routedCaseReference && item.caseAttached ? t('Attached to an issue you cannot open') : null,
          item.knowledgeDraft ? t('Knowledge draft created (unpublished)') : null,
        ].filter(Boolean).join(' · ') : item.routeHold ? t(ROUTE_HOLDS[item.routeHold] ?? 'Not routed automatically. Review it here.') : '';
        const failure = failures[item.id];
        return (
          <Card key={item.id}>
            <Heading level={3}>{subject}</Heading>
            {item.status !== status ? <StatusPill label={t(statusLabel(item.status))} tone={item.status === 'accepted' ? 'ok' : item.status === 'rejected' ? 'danger' : 'neutral'} /> : null}
            {item.from ? <Body muted>{item.from}</Body> : null}
            {route ? <Body muted>{route}</Body> : null}
            {item.textWithheld ? <Body style={styles.body}>{t('The text of this email is not shown, because you cannot open the issue it is attached to.')}</Body> : item.text ? <Body style={styles.body}>{item.text}</Body> : null}
            {received ? <Body muted>{t('Received {date}', { date: received })}</Body> : null}
            <ButtonRow>
              {actionsFor(item.status).map((action) => (
                <Button key={action} label={t(ACTION_LABELS[action])}
                  accessibilityLabel={t('{action}, email: {subject}', { action: t(ACTION_LABELS[action]), subject })}
                  variant={action === 'reject' || action === 'reopen' ? 'secondary' : 'primary'}
                  busy={busy === `${action}:${item.id}`} disabled={busy !== null}
                  disabledReason={t('Wait for the current action to finish.')}
                  onPress={() => { void review(item, action); }} />
              ))}
            </ButtonRow>
            {failure ? <Body accessibilityRole="alert" style={{ color: theme.destructive }}>{t(failure)}</Body> : null}
          </Card>
        );
      })}
    </>
  );
}

const styles = StyleSheet.create({
  body: { marginTop: spacing.xs },
});
