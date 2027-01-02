import { useEffect, useMemo, useState } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';

import {
  WEEKLY_MEASURES, WEEKLY_MEASURE_WORDS, weeklyCheckInCopy, type WeeklyClosedWeek,
} from '../../../../src/features/pulse/weeklyCheckIn.js';
import { Body, Button, Card, Heading, Notice, useOutcomeAnnouncement } from '../components/ui';
import { weekLabel } from '../lib/pulseHistory';
import { useBusinessWriter, useLoginBoundWriter } from '../lib/useBusinessWriter';
import { useNativeUi } from '../lib/useNativeUi';
import { useRequestGeneration } from '../lib/useRequestGeneration';
import { saveWeeklyCheckIn } from '../services/weeklyCheckIn';
import { useApp } from '../state/AppProvider';
import { useTheme } from '../theme/ThemeProvider';
import { spacing } from '../theme/tokens';
import { typeface } from '../theme/typeface';
import { refreshWeeklyCheckIn, useWeeklyCheckInEntry, weeklyCheckInScope, type WeeklyCheckInEntry } from './weeklyCheckInAccess';

// #13762, area 7: the closed weeks of the weekly check-in on Pulse, newest
// first, one at a time (standards 2.11 and 4.1). The server rounds and
// withholds; a week without figures keeps its place as the dashed Hidden slot
// with one reason, whatever the cause. A member also sees their own answers
// for a week while they are kept, and can delete them. Nothing shows while
// the feature is off.
export function WeeklyCheckInWeeks({ attempt = 0, hidden = false }: { attempt?: number; hidden?: boolean }) {
  const entry = useWeeklyCheckInEntry();
  // Pulse's own refresh and Retry read this again too.
  useEffect(() => { if (attempt > 0) refreshWeeklyCheckIn(); }, [attempt]);
  return entry?.state.released && !hidden ? <Weeks entry={entry} /> : null;
}

function Weeks({ entry }: { entry: WeeklyCheckInEntry }) {
  const { language, locale } = useNativeUi();
  const words = weeklyCheckInCopy[language];
  const [monday, setMonday] = useState<string | null>(null);
  const [deleted, setDeleted] = useState<string | null>(null);
  useOutcomeAnnouncement(deleted === null ? null : words.ownDeleted);
  if (entry.failed) {
    return <Card>
      <Heading level={3} fitWords>{words.summaryTitle}</Heading>
      <Notice fitWords>{words.summaryFailed}</Notice>
      <Button variant="secondary" fitWords label={words.retry} onPress={refreshWeeklyCheckIn} />
    </Card>;
  }
  const { weeks } = entry.state;
  const index = Math.max(0, weeks.findIndex((week) => week.monday === monday));
  const week = weeks[index];
  if (!week) return null;
  const older = weeks[index + 1], newer = weeks[index - 1];
  return <Card>
    <Heading level={3} fitWords>{words.summaryTitle}</Heading>
    <Body muted fitWords>{words.week.replace('{day}', weekLabel(week.monday, locale))}</Body>
    <WeekFigures week={week} />
    {deleted === `${entry.key}:${week.monday}` ? <Body fitWords>{words.ownDeleted}</Body>
      : week.own ? <OwnAnswers key={`${entry.key}:${week.own.revision}`} own={week.own} onDeleted={() => setDeleted(`${entry.key}:${week.monday}`)} /> : null}
    {older || newer ? <View style={styles.weeks}>
      {older ? <Button variant="quiet" fitWords label={words.older} onPress={() => setMonday(older.monday)} /> : null}
      {newer ? <Button variant="quiet" fitWords label={words.newer} onPress={() => setMonday(newer.monday)} /> : null}
    </View> : null}
  </Card>;
}

function WeekFigures({ week }: { week: WeeklyClosedWeek }) {
  const { language, locale } = useNativeUi();
  const theme = useTheme();
  const words = weeklyCheckInCopy[language];
  const stacked = useWindowDimensions().fontScale > 1.3;
  const { figures } = week;
  if (!figures) {
    return <View accessible accessibilityLabel={`${words.hidden}. ${words.hiddenReason}`} style={[styles.slot, { borderColor: theme.mutedForeground }]}>
      <Body fitWords>{words.hidden}</Body>
      <Body muted fitWords>{words.hiddenReason}</Body>
    </View>;
  }
  return <>
    <View style={styles.values}>
      {WEEKLY_MEASURES.map((key) => {
        const value = figures[key].toLocaleString(locale);
        const label = words[WEEKLY_MEASURE_WORDS[key]];
        return <View key={key} accessible accessibilityLabel={`${label}: ${value}`} style={[styles.row, stacked ? styles.stacked : styles.inline]}>
          <Body fitWords style={[styles.label, !stacked && styles.flex]}>{label}</Body>
          <Body fitWords style={styles.value}>{value}</Body>
        </View>;
      })}
    </View>
    <Body muted fitWords>{words.rounded}</Body>
  </>;
}

function OwnAnswers({ own, onDeleted }: { own: NonNullable<WeeklyClosedWeek['own']>; onDeleted: () => void }) {
  const { language } = useNativeUi();
  const words = weeklyCheckInCopy[language];
  const scopeKey = weeklyCheckInScope(useApp())?.key ?? '';
  const writer = useBusinessWriter();
  const login = useLoginBoundWriter(scopeKey);
  const bound = useMemo(() => ({ ...writer, client: login.client }), [login, writer]);
  const requests = useRequestGeneration(scopeKey);
  const [step, setStep] = useState<'shown' | 'confirm' | 'deleting' | 'failed'>('shown');

  async function remove() {
    if (step === 'deleting' || !login.current()) return;
    const ticket = requests.begin();
    setStep('deleting');
    try {
      const result = await saveWeeklyCheckIn(bound, { scopeID: scopeKey, periodID: own.period, operation: 'delete', expected: own.revision });
      if (!ticket.isCurrent()) return;
      if (typeof result === 'object') onDeleted(); else setStep('failed');
    } catch { // swallow-ok: an unconfirmed deletion says so and offers it again; the read below settles it.
      if (ticket.isCurrent()) setStep('failed');
    }
    refreshWeeklyCheckIn();
  }

  return <View style={styles.values}>
    <Body fitWords accessibilityRole="header">{words.ownTitle}</Body>
    <Body fitWords>{words.workload}: {words[own.workload]}</Body>
    <Body fitWords>{words.safety} {words[own.safety]}</Body>
    {step === 'failed' ? <Notice fitWords>{words.ownFailed}</Notice> : null}
    {step === 'confirm' ? <>
      <Body fitWords>{words.ownConfirm}</Body>
      <Button variant="danger" fitWords label={words.ownConfirmYes} onPress={() => void remove()} />
      <Button variant="secondary" fitWords label={words.cancel} onPress={() => setStep('shown')} />
    </> : step === 'deleting' ? <Button busy fitWords label={words.ownDeleting} onPress={() => undefined} />
      : <Button variant="quiet" fitWords label={words.ownDelete} onPress={() => setStep('confirm')} />}
  </View>;
}

const styles = StyleSheet.create({
  values: { gap: spacing.xs },
  row: { paddingVertical: 5 },
  inline: { flexDirection: 'row', alignItems: 'baseline', gap: spacing.md },
  stacked: { flexDirection: 'column', gap: spacing.xs },
  label: { fontSize: 14, lineHeight: 20 },
  flex: { flex: 1 },
  value: { fontSize: 18, ...typeface.controlStrong, fontVariant: ['tabular-nums'] },
  slot: { borderStyle: 'dashed', borderWidth: 1.5, padding: spacing.sm, gap: spacing.xs },
  weeks: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
});
