import { useEffect, useState } from 'react';
import { formatCount } from '../../../../src/lib/formatCount.js';
import { Body, Button, Card, Heading, StateMessage, StatusPill } from '../components/ui';
import type { NativeUiKey } from '../lib/nativeUiCopy';
import type { StewardWorkload, StewardWorkloadReason, StewardWorkloadTrend } from '../lib/stewardWorkload';
import { useNativeUi } from '../lib/useNativeUi';
import { workloadPeriodNote } from '../lib/workloadPeriod';
import { loadStewardWorkload } from '../services/stewardWorkload';
import { useTheme } from '../theme/ThemeProvider';

// Record #14665, area 1: the website's Workload intelligence panel on the
// Steward desk (src/views/StewardView.jsx WorkloadIntelligencePanel), with the
// same reads, words and states: chapter trends with a four-week forecast, and
// Assignment review with each steward's case counts and the suggested
// assignment reviews. Read only, as on the website.

const UNAVAILABLE: Record<StewardWorkloadReason, NativeUiKey> = {
  history_unavailable: 'Report history is unavailable while a new reporting period is established.',
  anonymity_floor: 'Trend data appears after at least 25 campaign workers log in the same week.',
  insufficient_weeks: 'At least two eligible weeks are needed for a trend and forecast.',
  chapter_unavailable: 'No workload intelligence for one campaign is available for this account.',
  read_error: 'Workload intelligence could not be loaded right now.',
};

type Load = { status: 'loading' } | { status: 'ready'; workload: StewardWorkload } | { status: 'failed' };

export function StewardWorkloadSection({ scopeKey }: { scopeKey: string }) {
  const { t, language } = useNativeUi();
  const theme = useTheme();
  const [attempt, setAttempt] = useState(0);
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  useEffect(() => {
    const controller = new AbortController();
    setLoad({ status: 'loading' });
    loadStewardWorkload(language, controller.signal).then(
      (workload) => { if (!controller.signal.aborted) setLoad({ status: 'ready', workload }); },
      () => { if (!controller.signal.aborted) setLoad({ status: 'failed' }); },
    );
    return () => controller.abort();
  }, [scopeKey, attempt, language]);

  const privacy = <Body muted>{t("Trends use campaign aggregates with at least 25 workers per week. Rebalancing uses assigned-issue counts and never workers' private workload logs.")}</Body>;
  if (load.status === 'loading') {
    return <>{privacy}<StateMessage loading title={t('Loading workload intelligence')} body={t('Getting your campaign\'s workload trends and assignment counts.')} /></>;
  }
  if (load.status === 'failed') {
    return (
      <>
        {privacy}
        <Card>
          <Body accessibilityRole="alert" style={{ color: theme.destructive }}>{t('Workload intelligence could not be loaded right now.')}</Body>
          <Button label={t('Try again')} variant="secondary" onPress={() => setAttempt((value) => value + 1)} />
        </Card>
      </>
    );
  }
  const { workload } = load;
  // The adjusted-period line, as on the website, which shows the band on a
  // history_unavailable reply too (#14818). Only the note's own
  // "history unavailable" sentence is dropped: the unavailable message below
  // already says it.
  const note = workloadPeriodNote(workload.period, language);
  const period = note === t(UNAVAILABLE.history_unavailable) ? null : note;
  const number = (value: number) => String(formatCount(value, language));
  return (
    <>
      {privacy}
      {period ? <Body muted>{period}</Body> : null}
      {!workload.available ? <Card><Body>{t(UNAVAILABLE[workload.reason])}</Body></Card> : (
        <>
          <Heading level={2}>{t('Campaign workload trends')}</Heading>
          <Body muted>{t(workload.eligibleWeeks === 1 ? '{count} week of data' : '{count} weeks of data', { count: number(workload.eligibleWeeks) })}</Body>
          {workload.trends.map((trend) => <TrendCard key={trend.key} trend={trend} number={number} />)}
          <Heading level={2}>{t('Assignment review')}</Heading>
          {workload.stewards.length > 0 ? (
            <Card>
              {workload.stewards.map((steward) => (
                <Body key={steward.key}>{t('{name}: {active} active · {due} due soon · {overdue} overdue', {
                  name: steward.name, active: number(steward.active), due: number(steward.dueSoon), overdue: number(steward.overdue),
                })}</Body>
              ))}
            </Card>
          ) : null}
          {workload.suggestions.length === 0
            ? <Body muted>{t('No material imbalance in issue counts to review.')}</Body>
            : (
              <Card>
                {workload.suggestions.map((suggestion) => (
                  <Body key={suggestion.key}>{t('Review {count} assignments from {from} with {to}.', {
                    count: number(suggestion.count), from: suggestion.fromName, to: suggestion.toName,
                  })}</Body>
                ))}
              </Card>
            )}
        </>
      )}
    </>
  );
}

function TrendCard({ trend, number }: { trend: StewardWorkloadTrend; number: (value: number) => string }) {
  const { t } = useNativeUi();
  // Each category is work waiting, so rising is amber, falling green and
  // steady neutral, as on the website (record 12826).
  const tone = trend.slope > 0 ? 'due' : trend.slope < 0 ? 'ok' : 'neutral';
  const slope = number(Math.abs(trend.slope));
  const label = trend.slope > 0 ? t('Rising {slope} per week', { slope }) : trend.slope < 0 ? t('Falling {slope} per week', { slope }) : t('Steady');
  return (
    <Card>
      <Heading level={3}>{trend.name}</Heading>
      <Body>{`${number(trend.latest)} → ${number(trend.forecast)}`}</Body>
      <Body muted>{t('Forecast for four weeks from now')}</Body>
      <StatusPill label={label} tone={tone} />
    </Card>
  );
}
