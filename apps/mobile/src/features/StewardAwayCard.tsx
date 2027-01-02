import { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useStewardAway } from '../../../../src/features/caseNotes/useStewardAway.js';
import { TextInput } from '../components/Text';
import { Body, Button, ButtonRow, Card, Heading } from '../components/ui';
import { StewardFailure } from '../components/StewardFailure';
import { PRACTICE_ONLY } from '../lib/demoPracticeAnswer';
import { deviceCalendarDay } from '../lib/evidenceTimestamp';
import type { NativeUiKey } from '../lib/nativeUiCopy';
import { useBusinessWriter } from '../lib/useBusinessWriter';
import { useNativeGroupClock } from '../lib/useNativeGroupClock';
import { useNativeUi } from '../lib/useNativeUi';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';

const labels: Record<string, NativeUiKey> = {
  title: 'Away coverage',
  help: 'Choose a committee member in this campaign who covers the same workers and is not away. Coverage starts only after acceptance. It shares requests and due dates, never issue access. Only the two committee members see the note.',
  cover: 'Covering committee member',
  start: 'Away from',
  end: 'Return at',
  note: 'Optional note (up to 300 characters)',
  request: 'Request coverage',
  accept: 'Accept coverage',
  decline: 'Decline coverage',
  cancel: 'Cancel coverage',
  pending: 'Awaiting acceptance',
  accepted: 'Coverage scheduled',
  active: 'Coverage active',
  unavailable: 'Coverage unavailable. Cancel this arrangement to free these dates.',
  dates: 'Covered deadlines',
  dateHelp: 'Due dates only. Ask the campaign lead for help with an issue.',
  who: '{cover} is covering for {steward} until {end}.',
  party: '{cover} for {steward}',
  none: 'No other eligible committee member in this campaign.',
  away_period: 'Check both times and the note length. The return must be after the start and still in the future.',
  away_chapter: 'Choose another active committee member from this campaign. Someone in another campaign cannot cover you.',
  away_overlap: 'One of you is away or has a conflicting coverage request. Change the dates or the covering committee member.',
  away_changed: 'This request changed or ended. Refresh coverage to check it.',
  away_scope: 'Check your campaign and two-step sign-in before trying again.',
  save: 'Could not confirm the save. Check your connection and retry.',
  loadUnavailable: 'This feature is temporarily unavailable. Try again later.',
  load: 'Coverage did not load. Check your connection and try again.',
  saved: 'Coverage details saved.',
  retry: 'Retry',
  refresh: 'Refresh coverage',
  format: 'Use YYYY-MM-DD HH:mm (24-hour time).',
};

export function StewardAwayCard({ chapter, staff = false }: { chapter: string; staff?: boolean }) {
  const { t, locale, regionalFormats } = useNativeUi();
  const { viewerZone, formatMoment } = useNativeGroupClock();
  const writer = useBusinessWriter();
  const theme = useTheme();
  const { hidden, desk, draft, setDraft, error, readError, practice, saved, busy, load, save, retry } =
    useStewardAway(() => writer.client(), chapter, viewerZone, staff);
  const text = (name: string, values?: Record<string, string>) => t(labels[name] ?? 'Try again', values);
  // A repeated validation or failed read can leave the same line mounted.
  const [attempt, setAttempt] = useState({ id: 0, read: false });
  const latest = useRef(0);
  const track = async (result: Promise<unknown>, read = false) => {
    const id = ++latest.current;
    await result;
    if (id === latest.current) setAttempt({ id, read });
  };
  // A successful reread can uncover a previous form error. Keep it visible,
  // but it is not the result of this retry.
  // DemoPracticeNotice already says practice in its system message.
  const speak = readError || (!attempt.read && !practice);
  const action = (name: string, id: string | null = null) => <Button busy={busy} variant="secondary"
    label={text(name)} onPress={() => { void track(save(name, id)); }} />;
  if (hidden || (!staff && !error && !desk?.periods.length)) return null;
  return <Card>
    <Heading level={3}>{text('title')}</Heading>
    {desk?.periods.map((row, index) => staff ? <View key={row.id} style={styles.group}>
      <Body>{row.status === 'unavailable' ? text('unavailable') : <>{text('party', { cover: row.cover, steward: row.steward })} · {text(row.active ? 'active' : row.status)}</>}</Body>
      <Body>{formatMoment(row.start)} – {formatMoment(row.end)}</Body>
      {row.note ? <Body>{row.note}</Body> : null}
      {row.mine || row.status === 'unavailable' ? action('cancel', row.id) : row.status === 'pending' ? <ButtonRow>
        {action('accept', row.id)}{action('decline', row.id)}
      </ButtonRow> : null}
    </View> : <Body key={index}>{text('who', { cover: row.cover, steward: row.steward, end: formatMoment(row.end) ?? t('Date unavailable') })}</Body>)}
    {staff && desk ? <>
      {desk.dates.length > 0 ? <>
        <Heading level={3}>{text('dates')}</Heading>
        <Body muted>{text('dateHelp')}</Body>
        {desk.dates.map((day, index) => <Body key={index}>{deviceCalendarDay(day, locale, { dateOnly: true, regionalFormats })}</Body>)}
      </> : null}
      <Body muted>{text('help')}</Body>
      {desk.candidates.length ? <>
        <Body>{text('cover')}</Body>
        <ButtonRow accessibilityRole="radiogroup" accessibilityLabel={text('cover')}>
          {desk.candidates.map(row => <Button key={row.id} accessibilityRole="radio" variant="secondary"
            selected={draft.cover === row.id} label={row.name} busy={busy}
            onPress={() => setDraft({ ...draft, cover: row.id })} />)}
        </ButtonRow>
        <Body muted>{text('format')} · {viewerZone}</Body>
        {(['start', 'end', 'note'] as const).map(name => <View key={name} style={styles.group}>
          <Body>{text(name)}</Body>
          <TextInput keyboardAppearance={theme.appearance} editable={!busy} accessibilityLabel={text(name)} multiline={name === 'note'} value={draft[name]}
            style={[styles.input, { borderColor: theme.border, color: theme.foreground, backgroundColor: theme.input }]}
            onChangeText={value => setDraft({ ...draft, [name]: value })} />
        </View>)}
        {action('request')}
      </> : <Body>{text('none')}</Body>}
    </> : null}
    {saved ? <View accessibilityLiveRegion="polite"><Body>{text('saved')}</Body></View> : null}
    {error ? <>
      {speak ? <StewardFailure key={attempt.id}>{text(error)}</StewardFailure> : null}
      <Body accessibilityRole="alert" style={{ color: theme.destructive }}>{practice ? t(PRACTICE_ONLY) : text(error)}</Body>
    </> : null}
    {error === 'save' && !practice && retry ? <Button label={text('retry')} onPress={() => { void track(retry()); }} /> : null}
    <Button busy={busy} label={text(readError ? 'retry' : 'refresh')} variant="quiet" onPress={() => { void (readError ? track(load(), true) : load()); }} />
  </Card>;
}

const styles = StyleSheet.create({
  group: { gap: spacing.sm },
  input: { minHeight: minimumTouchTarget, borderWidth: 1, borderRadius: radii.md, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, fontSize: 16, lineHeight: 22 },
});
