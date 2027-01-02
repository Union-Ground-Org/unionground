import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { EMERGENCY_SCENARIOS } from '../../../../src/features/memberSupport/contract.js';
import { Body, Button, Card, Heading, StatusPill } from '../components/ui';
import { buildNativeActor } from '../lib/mi1Shared';
import { nativeCatalogLabel, type NativeLanguage } from '../lib/nativeUiCopy';
import { stewardAlertHref } from '../lib/stewardAlertLink';
import { stewardAlertSent } from '../lib/stewardAlertTime';
import { useAlertAnnouncement } from '../lib/useAlertAnnouncement';
import { useNativeUi } from '../lib/useNativeUi';
import { useSessionViewerTimeZone } from '../lib/useSessionViewerTimeZone';
import { haptics } from '../services/haptics';
import type { StewardAlert } from '../services/stewardAlerts';
import { useApp } from '../state/AppProvider';
import { useAppActive } from '../state/useAppActive';
import { useTheme } from '../theme/ThemeProvider';

// #15838: a member's urgent alert, first on the Steward's Home and above
// Member requests, as on the website. It names the member, the situation and
// when; the member's own words stay in Member support, where Open alert leads.
export type StewardAlertsState = {
  status: 'off' | 'loading' | 'ready' | 'failed' | 'refused';
  alerts: StewardAlert[];
  retry: () => void;
};

// A read again after an answer: how long it may take before the screen says so.
const SAY_CHECKING_MS = 1_000;
const NONE: StewardAlert[] = [];

export function stewardAlertSituation(scenario: string, language: NativeLanguage): string {
  const known = EMERGENCY_SCENARIOS.find((item: { id: string }) => item.id === scenario);
  return known ? nativeCatalogLabel(language, known.label) : '';
}

/**
 * Read while the screen is in view: on every return to it, so an alert resolved
 * in Member support is gone when the Steward comes back; when the app comes to
 * the foreground; when `reload` changes, the value the screen's own reads
 * replace; and when the screen starts to refresh, so an alert is found also
 * when the rest of that refresh fails.
 */
export function useStewardAlerts(active: boolean, reload?: unknown, refreshing = false): StewardAlertsState {
  const inForeground = useAppActive();
  const { dashboard, authorizedRoles, chapterMemberships, organizationID, organizationRoles, chapterRoles, refresh } = useApp();
  const chapterID = (chapterMemberships ?? []).find((entry) => entry.selected)?.chapterID ?? dashboard?.member.chapterID ?? null;
  // Right after sign-in Home is there before the person's union is known. A
  // read without it always fails, so Home waits instead of calling out that a
  // member may be waiting.
  const waitingForScope = active && !(dashboard?.member.id && organizationID);
  const actorKey = active && !waitingForScope ? JSON.stringify(buildNativeActor({
    userId: dashboard?.member.id ?? null,
    organizationId: organizationID,
    chapterId: chapterID,
    roles: authorizedRoles,
    organizationRoles,
    chapterRoles,
    selectedHat: 'steward',
    // The desk opens only after the second step; the server checks it again.
    mfaSatisfied: true,
  })) : '';
  const [scopeTimedOut, setScopeTimedOut] = useState(false);
  useEffect(() => {
    if (!waitingForScope) { setScopeTimedOut(false); return undefined; }
    if (scopeTimedOut) return undefined;
    const timer = setTimeout(() => setScopeTimedOut(true), 8_000);
    return () => clearTimeout(timer);
  }, [waitingForScope, scopeTimedOut]);
  const [answer, setAnswer] = useState<{ actorKey: string; status: StewardAlertsState['status']; alerts: StewardAlert[] }>({ actorKey: '', status: 'loading', alerts: NONE });
  // The newest answer stands; a slower, older one never replaces it.
  const started = useRef(0);
  const applied = useRef(0);
  const answered = useRef({ actorKey: '', ready: false });
  const read = useCallback((asked: boolean) => {
    if (!actorKey) return;
    const mine = ++started.current;
    // Until the first answer, and when the Steward presses Try again, the
    // screen says that it is checking. An answer that stands is only replaced
    // by that line when the next one takes long, so a quick read does not make
    // the page jump. A failure stays, with Try again, while the screen reads
    // again by itself, so it is not taken away and spoken again each time.
    const checking = () => setAnswer((current) => ({ actorKey, status: 'loading', alerts: current.actorKey === actorKey ? current.alerts : NONE }));
    if (asked || answered.current.actorKey !== actorKey) checking();
    else if (answered.current.ready) setTimeout(() => { if (mine === started.current && mine > applied.current) checking(); }, SAY_CHECKING_MS);
    // Loaded when first needed, as the desk's other sections are, so the desk
    // and Home keep their light imports.
    void import('../services/stewardAlerts').then(({ loadStewardAlerts }) => loadStewardAlerts(JSON.parse(actorKey)))
      .catch(() => ({ status: 'failed' as const, alerts: NONE })) // swallow-ok: the screen says the alerts could not be loaded
      .then((next) => {
        if (mine <= applied.current) return;
        applied.current = mine;
        answered.current = { actorKey, ready: next.status === 'ready' };
        // A known alert stays on the screen when a later read fails.
        setAnswer((current) => ({ actorKey, ...next, alerts: next.status === 'failed' && current.actorKey === actorKey ? current.alerts : next.alerts }));
      });
  }, [actorKey]);
  useFocusEffect(useCallback(() => {
    void reload; // a new value is the reason to read again
    if (inForeground) read(false);
  }, [read, inForeground, reload]));
  useEffect(() => { if (refreshing) read(false); }, [read, refreshing]);
  return useMemo(() => {
    const retry = () => read(true);
    if (waitingForScope) return { status: scopeTimedOut ? 'failed' : 'loading', alerts: NONE, retry: () => { setScopeTimedOut(false); void refresh('user-refresh'); } };
    if (!actorKey) return { status: 'off', alerts: NONE, retry };
    return answer.actorKey === actorKey ? { status: answer.status, alerts: answer.alerts, retry } : { status: 'loading', alerts: NONE, retry };
  }, [actorKey, answer, read, refresh, waitingForScope, scopeTimedOut]);
}

function useAlertWords() {
  const { t, language } = useNativeUi();
  return (alert: StewardAlert) => ({
    name: alert.memberLabel || t('Worker'),
    situation: stewardAlertSituation(alert.scenario, language),
  });
}

/** `label`: its words, given where it stands in a row of buttons, so that the row can measure them. */
export function OpenStewardAlertButton({ alert, variant = 'primary', label }: { alert: StewardAlert; variant?: 'primary' | 'secondary'; label?: string }) {
  const router = useRouter();
  const { t } = useNativeUi();
  const { name, situation } = useAlertWords()(alert);
  return <Button label={label ?? t('Open alert')} fitWords={label !== undefined} variant={variant} accessibilityLabel={t('Open alert: {name}, {situation}', { name, situation })}
    onPress={() => { void haptics.select(); router.push(stewardAlertHref(alert.id) as never); }} />;
}

function AlertCard({ alert, lead = null }: { alert: StewardAlert; lead?: string | null }) {
  const theme = useTheme();
  const { t, language, regionalFormats } = useNativeUi();
  const { viewerZone } = useSessionViewerTimeZone();
  const { name, situation } = useAlertWords()(alert);
  const sent = stewardAlertSent(alert.alertedAt, viewerZone, language, regionalFormats);
  return <Card accent={theme.destructive}>
    <StatusPill label={t('Urgent')} tone="danger" />
    {lead ? <Body>{lead}</Body> : null}
    <Heading level={3}>{name}</Heading>
    <Body>{situation}</Body>
    {sent ? <Body muted>{t('Alert sent {when}', { when: sent })}</Body> : null}
    <OpenStewardAlertButton alert={alert} />
  </Card>;
}

/** That the alerts are being read, or why they cannot be shown; nothing once they are known. */
function UnreadAlerts({ state }: { state: StewardAlertsState }) {
  const { t } = useNativeUi();
  const message = state.status === 'failed' ? t('Open committee member alerts could not be loaded. A worker may be waiting for help.')
    : state.status === 'refused' ? t('Your access does not show committee member alerts, so this page cannot say whether a worker is waiting for help.') : null;
  useAlertAnnouncement(message);
  if (state.status === 'loading' && state.alerts.length === 0) return <Body muted>{t('Checking for open committee member alerts')}</Body>;
  if (!message) return null;
  return <Card>
    <Body>{message}</Body>
    {state.status === 'failed' ? <Button label={t('Try again')} variant="secondary" onPress={state.retry} /> : null}
  </Card>;
}

/** The newest open alert, first on the Steward's Home; one line while they are read, nothing when none is open. */
export function StewardAlertStrip({ active, reload, refreshing }: { active: boolean; reload?: unknown; refreshing?: boolean }) {
  const { t, language } = useNativeUi();
  const state = useStewardAlerts(active, reload, refreshing);
  const [newest] = state.alerts;
  const count = state.alerts.length;
  const countText = t(count === 1 ? '{count} open committee member alert' : '{count} open committee member alerts', { count: new Intl.NumberFormat(language).format(count) });
  // Another member's alert is said too when the number stays the same.
  useAlertAnnouncement(count > 0 ? countText : null, newest?.id);
  if (newest) return <>
    <AlertCard alert={newest} lead={count > 1 ? t('{count} open committee member alerts. The newest:', { count: new Intl.NumberFormat(language).format(count) }) : null} />
    <UnreadAlerts state={state} />
  </>;
  return <UnreadAlerts state={state} />;
}

/** Every open alert above the Member requests list. */
export function StewardAlertsAboveRequests({ state }: { state: StewardAlertsState }) {
  const { t } = useNativeUi();
  if (state.alerts.length === 0) return <UnreadAlerts state={state} />;
  return <>
    <Heading level={2}>{t('Open committee member alerts')}</Heading>
    {state.alerts.map((alert) => <AlertCard key={alert.id} alert={alert} />)}
    <UnreadAlerts state={state} />
  </>;
}

/** On a request that came from an open alert. */
export function RequestAlertMark({ alert }: { alert: StewardAlert }) {
  const { t, language } = useNativeUi();
  return <>
    <StatusPill label={t('Urgent')} tone="danger" />
    <Body>{t('From an open committee member alert: {situation}', { situation: stewardAlertSituation(alert.scenario, language) })}</Body>
  </>;
}
