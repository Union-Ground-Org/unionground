import { checkBusinessContinuation } from '../../lib/businessWriteContinuation';
import { wrapMeta } from '../../lib/lineBreaks';
import { useBusinessDraftState } from '../../lib/useBusinessDraftState';
import { useBusinessOperation, useBusinessSubjectState } from '../../lib/useBusinessWriter';
import { operationsHealthCopy, operationsJobName } from '../../lib/operationsHealthCopy';
import { useNativeUi } from '../../lib/useNativeUi';
import type { NativeUiKey } from '../../lib/nativeUiCopy';
import { useAccessibilityAnnouncementQueue } from '../../lib/announce';
import { useBusinessRequests, useBusinessWriter, useBusinessState } from '../../lib/useBusinessWriter';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { View } from 'react-native';

import { Body, Button, Card, Heading, Notice, Screen, StateMessage, StatusPill } from '../../components/ui';
import {
  authorizeAuditQuery,
  authorizeJobQuery,
  buildJobHealthDesk,
  normalizePersistedJobHealthRows,
  toOperationsSession,
  UNREAD_HELD_JOB_SCOPE,
  withoutHeldJobs,
  type HeldJobScope,
  type NativeOrganizationActor,
} from '../../lib/mi1Shared';
import {
  acknowledgeMobileOperationsJob,
  isMfaRequiredRpcError,
  loadMobileOperationsAudit,
  loadMobileOperationsJobHealth,
  requestMobileOperationsJobRetry,
  type MobileOperationsAuditCursor,
  type MobileOperationsAuditEvent,
  type MobileOperationsJobHealth,
} from '../../services/supabase';
import { loadMobileAdminListedSettingKeys, loadMobileCompassPlatformOperator } from '../../services/heldJobScope';
import { auditDomainLabel, auditEventLabel, auditLedgerEmpty, auditLedgerReason, jobsPanelMessage, operationsPanelState, showJobCards } from '../../lib/operationsHealthStates';
import { formatZoneInstant, groupTimeZone } from '../../../../../src/lib/zoneTime.js';
import { parseDatabaseTimestamp } from '../../lib/evidenceTimestamp';
import { withReadDeadline } from '../../lib/readDeadline';
import { JOB_HEALTH_TONES, jobsNeedingAttentionFirst, toneFrom } from '../../lib/featureStatusTones';

type OperationsJobRun = {
  runId?: string | null;
  failureCode?: string | null;
  deferralCode?: string | null;
  startedAt?: string | null;
  completedAt?: string | null;
};

const jobHealthLabels = new Map<string, NativeUiKey>([
  ['healthy', 'Up to date'],
  ['running', 'Running'],
  ['skipped', 'Skipped'],
  ['stale', 'No recent run'],
  ['failing', 'Run failed'],
  ['acknowledged', 'Issue acknowledged'],
]);

const AUDIT_LEDGER_COPY = {
  en: {
    overview: 'Review recent organization activity and scheduled work.',
    summary: 'Recent organization activity appears here.',
    empty: 'No recent activity is available.',
    loadOlder: 'Load older activity',
    olderFailed: 'Older activity could not load. Try again.',
    unavailable: 'Unavailable',
  },
  es: {
    overview: 'Revisa la actividad reciente de la organización y el trabajo programado.',
    summary: 'Aquí aparece la actividad reciente de la organización.',
    empty: 'No hay actividad reciente.',
    loadOlder: 'Cargar actividad anterior',
    olderFailed: 'No se pudo cargar la actividad anterior. Inténtalo de nuevo.',
    unavailable: 'No disponible',
  },
};

export function OperationsHealthScreen({ actor, live = false }: { actor: NativeOrganizationActor; live?: boolean }) {
  const { catalogLabel, language, t } = useNativeUi();
  const auditCopy = AUDIT_LEDGER_COPY[language];
  const writer = useBusinessWriter();
  const session = toOperationsSession(actor);
  const auditGate = authorizeAuditQuery(session);
  const jobGate = authorizeJobQuery(session);
  const authorized = auditGate.ok && jobGate.ok;
  const auditScope = JSON.stringify([actor.userId, actor.organizationId, actor.chapterId, actor.selectedHat, live, authorized]);
  const requests = useBusinessRequests(writer, auditScope);
  const [auditEvents, setAuditEvents] = useBusinessDraftState<MobileOperationsAuditEvent[]>([], auditScope);
  const [nextCursor, setNextCursor] = useBusinessDraftState<MobileOperationsAuditCursor | null>(null, auditScope);
  const [auditPageError, setAuditPageError] = useBusinessDraftState<'olderFailed' | 'loadTwoStep' | null>(null, auditScope);
  const [auditPaging, setAuditPaging] = useBusinessState(false);
  const [pageAudit] = useBusinessOperation<boolean>(setAuditPaging, false);
  const [jobRows, setJobRows] = useBusinessDraftState<MobileOperationsJobHealth[]>([]);
  // A job that serves a held switch is not listed; until the admin settings
  // list is read, none of those jobs are (Sunday release sweep follow-up).
  const [heldScope, setHeldScope] = useBusinessDraftState<HeldJobScope>(UNREAD_HELD_JOB_SCOPE);
  const [loading, setLoading] = useBusinessDraftState(live && authorized);
  // A failed load and a failed acknowledgement or retry are different facts:
  // only the first means the ledger and job health could not be read.
  const [loadError, setLoadError] = useBusinessDraftState<'loadFailed' | 'loadTwoStep' | null>(null);
  const [error, setError] = useBusinessDraftState<string | null>(null);
  const [busyJobName, setBusyJobName] = useBusinessState<string | null>(null);
  const [operate] = useBusinessOperation<typeof busyJobName>(setBusyJobName, null);
  const [needsRefresh, setNeedsRefresh] = useBusinessSubjectState(JSON.stringify([actor.organizationId, actor.chapterId]), false);
  const [acceptedOperations, setAcceptedOperations] = useBusinessState(() => new Set<string>());
  const reads = useRef(0);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const jobs = useMemo(() => {
    const payload = normalizePersistedJobHealthRows(jobRows, session.selectedOrganizationId);
    return buildJobHealthDesk({
      ...payload,
      selectedOrganizationId: session.selectedOrganizationId,
    } as {
      runs: typeof payload.runs;
      acknowledgements: typeof payload.acknowledgements;
      selectedOrganizationId: string | null;
    });
  }, [jobRows, session.selectedOrganizationId]);
  // Record 12808 (ios-admin-052, android-admin-026): the stale or failed job leads, on its own tone.
  const listedJobs = useMemo(() => jobsNeedingAttentionFirst(withoutHeldJobs(jobs, heldScope)), [jobs, heldScope]);

  const refresh = useCallback(async () => {
    const ticket = requests.capture();
    if (!ticket.isCurrent()) return false;
    const at = ++reads.current;
    const current = () => ticket.isCurrent() && at === reads.current;
    setAuditEvents([]);
    setNextCursor(null);
    setAuditPageError(null);
    setJobRows([]);
    setHeldScope(UNREAD_HELD_JOB_SCOPE);
    setLoadError(null);
    if (!live || !authorized) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const [nextAudit, nextJobs, listedSettingKeys, platformOperator] = await Promise.all([
        loadMobileOperationsAudit(),
        loadMobileOperationsJobHealth(),
        loadMobileAdminListedSettingKeys(),
        loadMobileCompassPlatformOperator(),
      ]);
      if (!mounted.current || !current()) return;
      setAuditEvents(nextAudit.events);
      setNextCursor(nextAudit.nextCursor);
      setJobRows(nextJobs);
      setHeldScope({ listedSettingKeys, platformOperator });
      return true;
    } catch (caught: unknown) {
      if (!mounted.current || !current()) return;
      setLoadError(isMfaRequiredRpcError(caught)
        ? 'loadTwoStep'
        : 'loadFailed');
    } finally {
      if (mounted.current && current()) setLoading(false);
    }
  }, [authorized, live, session.selectedOrganizationId, setAuditEvents, setNextCursor, setAuditPageError, setJobRows, setHeldScope, setLoadError, setLoading, requests]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function loadOlderAudit() {
    if (!authorized || !live || !nextCursor) return;
    const ticket = requests.capture();
    const at = reads.current;
    const current = () => mounted.current && ticket.isCurrent() && reads.current === at;
    if (!current()) return;
    await pageAudit(true, async () => {
      setAuditPageError(null);
      try {
        const nextAudit = await withReadDeadline(loadMobileOperationsAudit(nextCursor));
        if (!current()) return;
        setAuditEvents((previous) => {
          const ids = new Set(previous.map((event) => event.id));
          return [...previous, ...nextAudit.events.filter((event) => !ids.has(event.id))];
        });
        setNextCursor(nextAudit.nextCursor);
      } catch (caught: unknown) {
        if (current()) setAuditPageError(isMfaRequiredRpcError(caught) ? 'loadTwoStep' : 'olderFailed');
      }
    });
  }

  async function refreshView() {
    await operate('refresh', async () => {
      const current = requests.capture().isCurrent;
      if (await checkBusinessContinuation(writer, current) === 'current' && await refresh() && current()) {
        setNeedsRefresh(false); setError(null);
      }
    });
  }

  async function remediate(jobName: string, runId: string, kind: 'acknowledge' | 'request_retry') {
    const key = `${jobName}:${runId}:${kind}`;
    await operate(key, async () => {
    const current = requests.capture().isCurrent;
    if (acceptedOperations.has(key)) return;
    setError(null);
    try {
      if (kind === 'acknowledge') await acknowledgeMobileOperationsJob(writer, jobName, runId);
      else await requestMobileOperationsJobRetry(writer, jobName, runId);
      setAcceptedOperations(previous => new Set(previous).add(key));
      setNeedsRefresh(true);
      if (!current()) return;
      const proof = await writer.check();
      if (!current() || proof !== 'current') return;
      if (await refresh() && current()) setNeedsRefresh(false);
    } catch (caught: unknown) {
      if (!current()) return;
      setError(isMfaRequiredRpcError(caught)
        ? 'Complete two-step sign-in, then retry this operation.'
        : kind === 'acknowledge'
          ? 'The acknowledgement could not be saved. Try again.'
          : 'The retry request could not be saved. Try again.');
    }

    });
  }

  const panel = operationsPanelState({ authorized, live, loading, loadError });
  const auditReason = auditLedgerReason(panel);
  // Operations reads carry instants without a group zone.
  const operationsTimeZone: string = groupTimeZone(null);
  const jobsMessage = jobsPanelMessage(panel, jobRows.length, language);
  const refreshReady = needsRefresh && (busyJobName === null || busyJobName === 'refresh');
  const savedNotice = refreshReady && !error ? t('The change was saved. Tap Refresh to see it.') : null;
  const queueAnnouncement = useAccessibilityAnnouncementQueue(`operations-health:${actor.userId ?? ''}:${actor.organizationId ?? ''}:${actor.chapterId ?? ''}:${actor.selectedHat}`);
  useEffect(() => {
    if (savedNotice) return queueAnnouncement(savedNotice);
    return undefined;
  }, [savedNotice, queueAnnouncement]);

  return (
    <Screen>
      <Heading>{catalogLabel('Operations')}</Heading>
      <Body muted>{auditCopy.overview}</Body>
      {savedNotice ? <Body>{savedNotice}</Body> : null}
      {!authorized ? (
        <StateMessage
          title={t('Admin desk')}
          body={t('Operations health opens for an active organization Admin after two-step.')}
        />
      ) : null}
      {loadError ? <Notice>{operationsHealthCopy[language][loadError]}</Notice> : null}
      {error ? <Notice>{catalogLabel(error)}</Notice> : null}
      {refreshReady ? <Button label={t('Refresh')} busy={busyJobName === 'refresh'} variant="secondary" onPress={() => void refreshView()} /> : null}
      <Card>
        <View style={{ gap: 8 }}>
          <Heading level={3}>{t('Organization audit log')}</Heading>
          {/* Ready is finished well, green (standards 2.8). */}
          <StatusPill label={panel === 'loading' ? t('Loading') : panel === 'ready' ? t('Ready') : auditCopy.unavailable} tone={panel === 'ready' ? 'ok' : undefined} />
          <Body muted>{auditCopy.summary}</Body>
          {/* "Unavailable" names its reason and next step (audit MOB-ADMIN-12). */}
          {auditReason ? <Body muted>{t(auditReason)}</Body> : null}
          {auditLedgerEmpty(panel, auditEvents.length) ? <Body muted>{auditCopy.empty}</Body> : null}
          {authorized ? auditEvents.map((event) => (
            <View key={event.id}>
              <Body>{auditDomainLabel(event.domain, language)} · {auditEventLabel(event.eventType, event.reviewStatus, language)}</Body>
              <Body muted>{wrapMeta(formatZoneInstant(parseDatabaseTimestamp(event.occurredAt), language, operationsTimeZone)) || t('Time unavailable')}</Body>
            </View>
          )) : null}
          {panel === 'ready' && auditPageError ? <Notice>{auditPageError === 'loadTwoStep' ? operationsHealthCopy[language].loadTwoStep : auditCopy.olderFailed}</Notice> : null}
          {panel === 'ready' && nextCursor ? <Button label={auditCopy.loadOlder} busy={auditPaging} variant="secondary" onPress={() => void loadOlderAudit()} /> : null}
          {panel === 'not_loaded' ? <Button label={t('Try again')} variant="secondary" onPress={() => { void operate('refresh', async () => { const current = requests.capture().isCurrent; if (await checkBusinessContinuation(writer, current) === 'current') await refresh(); }); }} /> : null}
        </View>
      </Card>
      <Heading level={2}>{operationsHealthCopy[language].jobs}</Heading>
      {/* Each state comes from the load, not the derived desk, which always
          lists the whole job catalog (#7001). */}
      {jobsMessage ? <StateMessage title={jobsMessage.title} body={jobsMessage.body} /> : null}
      {showJobCards(panel) ? listedJobs.map((job) => {
        const lastRun: OperationsJobRun | null | undefined = job.lastRun;
        const healthLabel = lastRun ? jobHealthLabels.get(job.health) ?? 'Job status unavailable' : 'No run recorded';
        const completedAt = parseDatabaseTimestamp(lastRun?.completedAt);
        const recordedAt = completedAt ?? parseDatabaseTimestamp(lastRun?.startedAt);
        const runTimeLabel = completedAt ? 'Last run · {time}' : 'Started · {time}';
        const runTime = formatZoneInstant(recordedAt, language, operationsTimeZone);
        return (
        <Card key={job.jobName}>
          <Heading level={3}>{operationsJobName(job.jobName, language)}</Heading>
          <StatusPill label={t(healthLabel)} tone={lastRun ? toneFrom(JOB_HEALTH_TONES, job.health) : 'neutral'} />
          {lastRun ? <Body muted>{runTime ? wrapMeta(t(runTimeLabel, { time: runTime })) : t('Time unavailable')}</Body> : null}
          {lastRun?.failureCode ? <Body muted>{t(jobFailureLabels.get(lastRun.failureCode) ?? 'The cause of the failure is unavailable.')}</Body> : null}
          {lastRun?.deferralCode && jobDeferralLabels.has(lastRun.deferralCode) ? <Body muted>{t(jobDeferralLabels.get(lastRun.deferralCode)!)}</Body> : null}
          {job.remediations.includes('acknowledge') && lastRun?.runId ? (
            <Button
              label={t('Mark issue as seen')}
              variant="secondary"
              busy={busyJobName === `${job.jobName}:${lastRun.runId}:acknowledge`}
              disabled={busyJobName !== null || acceptedOperations.has(`${job.jobName}:${lastRun.runId}:acknowledge`)} disabledReason={busyJobName !== null ? t('Wait for the current action to finish.') : t('This action was already recorded.')}
              onPress={() => { void remediate(job.jobName, lastRun!.runId!, 'acknowledge'); }}
            />
          ) : null}
          {job.remediations.includes('request_retry') && lastRun?.runId ? (
            <Button
              label={t('Record retry request')}
              busy={busyJobName === `${job.jobName}:${lastRun.runId}:request_retry`}
              disabled={busyJobName !== null || acceptedOperations.has(`${job.jobName}:${lastRun.runId}:request_retry`)} disabledReason={busyJobName !== null ? t('Wait for the current action to finish.') : t('This action was already recorded.')}
              onPress={() => { void remediate(job.jobName, lastRun!.runId!, 'request_retry'); }}
            />
          ) : null}
        </Card>
      ); }) : null}
    </Screen>
  );
}

// Ledger 1208 (#12631): a scheduled run that waited out a migration's lock is
// recorded as skipped with code lock_busy. The shared desk builder
// (JOB_DEFERRAL_CODES in src/features/operations/jobHealth.js) hands it over as
// deferralCode, never as a failure whose cause is unavailable.
const jobDeferralLabels = new Map<string, NativeUiKey>([
  ['lock_busy', 'Deferred: the database was busy with an update, so the job waits for its next scheduled run.'],
]);

const jobFailureLabels = new Map<string, NativeUiKey>([
  ['timeout', 'The job did not finish in time.'],
  ['provider_unset', 'The service is not set up.'],
  ['provider_rejected', 'The service rejected the request.'],
  ['authorization', 'The job did not have permission.'],
  ['transient', 'A temporary problem interrupted the job.'],
  ['invariant', 'The job could not finish because a required check failed.'],
  ['cron_failed', 'The scheduled run failed.'],
]);
