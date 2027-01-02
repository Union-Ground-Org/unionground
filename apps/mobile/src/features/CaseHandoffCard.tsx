import { useCallback, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCaseHandoff, useCaseHandoffOffers, useOwnLoad, type HandoffOffer } from '../../../../src/features/caseHandoff/useCaseHandoff.js';
import { caseHandoffWords, fillHandoffWords as fill, handoffProblem, ownLoadLine } from '../../../../src/lib/caseHandoffWords.js';
import { dayCheckWords } from '../../../../src/lib/i18n/caseDayCheck.js';
import { DisabledStateBoundary } from '../components/DisabledStateBoundary';
import { SwitchControl } from '../components/SwitchControl';
import { TextInput } from '../components/Text';
import { Body, Button, ButtonRow, Card, Heading } from '../components/ui';
import { StewardFailure } from '../components/StewardFailure';
import { caseRowStepLabel, memberCaseTypeLabel } from '../lib/caseStepLabels';
import { deviceCalendarDay } from '../lib/evidenceTimestamp';
import { useFormWords, useSavedAfterAll } from '../lib/formWords';
import { useBusinessWriter } from '../lib/useBusinessWriter';
import { useNativeGroupClock } from '../lib/useNativeGroupClock';
import { useNativeUi } from '../lib/useNativeUi';
import { useOrganizationCaseTypes } from '../services/organizationCaseTypes';
import { useApp } from '../state/AppProvider';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';
import { typeface } from '../theme/typeface';
import { CASE_DRAFT_SCOPE, handoffSurface, handoffWritten, type HandoffForm } from './caseRetainedDrafts';

const NOTE_LIMIT = 2000;
const BLANK: HandoffForm = { open: false, to: '', note: '', reminders: false, sentTo: null, failed: '' };

/**
 * #14158 (AS3): the website's CaseHandoff in the phone's case Tools. The Steward
 * who holds the case offers it to another Steward, and nothing moves until that
 * Steward accepts. A Grievance coordinator reads the open offer and the notes.
 */
export function CaseHandoffCard({ caseID, refreshKey = null }: { caseID: string; refreshKey?: unknown }) {
  const { language } = useNativeUi();
  const { formatMoment } = useNativeGroupClock();
  const writer = useBusinessWriter();
  const theme = useTheme();
  const words = caseHandoffWords(language);
  const [said, setSaid] = useState('');
  const server = useCaseHandoff(() => writer.client(), caseID, refreshKey);
  const { state, desk, error, setError, load, offer, takeBack } = server;
  // The offer being written outlives the page (../lib/formWords.ts).
  const { form, sending, edit, begin } = useFormWords(handoffSurface, caseID, CASE_DRAFT_SCOPE, BLANK, handoffWritten, () => { void load(); });
  const busy = server.busy || sending;
  const open = form.open;
  useSavedAfterAll(begin, !sending && form.sentTo !== null && desk?.mine === true && desk.pending?.to === form.sentTo);
  const [failureEvent, setFailureEvent] = useState(0);
  const reportFailure = () => setFailureEvent((n) => n + 1);
  // Refresh leaves the old line visible. Never read it as a new outcome
  // when a write refusal clears, or when a superseded retry finishes.
  const [dismissed, setDismissed] = useState<number>();
  const retryRead = () => { setDismissed(server.failedRead); void load(); };
  const readFailure = server.failedRead !== dismissed && !busy
    ? <StewardFailure key={server.failedRead}>{words.errors.load}</StewardFailure> : null;
  if (state === 'loading' || state === 'hidden') return null;
  if (!desk) return <Card>
    <Heading level={2}>{words.title}</Heading>
    {readFailure}
    <Body accessibilityRole="alert" style={{ color: theme.destructive }}>{words.errors.load}</Body>
    <Button label={words.retry} variant="secondary" fitWords onPress={retryRead} />
  </Card>;
  const { mine, blocked, pending, notes, candidates, reminders } = desk;
  const moment = (value: string) => formatMoment(value) ?? '';
  const offerable = mine && !blocked && !pending;
  // Somebody who can no longer take the case is no choice any more.
  const chosen = candidates.find((person) => person.id === form.to) ?? null;
  if (!pending && !notes.length && (!mine || blocked === 'closed')) return null;

  // Also what an earlier visit to this case left unsaid.
  const problem = error || (offerable ? form.failed : '');
  const failure = handoffProblem(words, problem || 'load');
  const choose = (patch: Partial<HandoffForm>) => { edit({ ...patch, sentTo: null, failed: '' }); setError(''); setSaid(''); };
  const settle = async (message: string) => { setSaid(message); await load(); };
  const send = async () => {
    const end = chosen ? begin({ failed: '' }) : null;
    if (!chosen || !end) return;
    setDismissed(server.failedRead);
    let failed = 'save';
    const answer = await offer(form.to, form.note, form.reminders, (problem) => { failed = problem; reportFailure(); });
    end(answer ? null : (now) => ({ ...now, sentTo: chosen.name, failed }));
    if (answer) await settle(fill(words.offered, { name: chosen.name }));
  };

  return <Card>
    <Heading level={2}>{mine ? words.title : words.notes}</Heading>
    {mine && notes.length ? <Heading level={3}>{words.notes}</Heading> : null}
    {notes.map((row) => <View key={row.id} style={styles.group}>
      <Body muted>{fill(row.from ? words.noteFrom : words.noteFromGone, { from: row.from ?? '', to: row.to ?? words.formerSteward, date: moment(row.at) })}</Body>
      <Body>{row.note}</Body>
    </View>)}
    {pending ? <Body>{fill(mine ? words.pending : words.pendingStaff, { name: pending.to ?? words.someone, date: moment(pending.sentAt) })}</Body> : null}
    {pending && mine ? <Button label={busy ? words.working : words.takeBack} variant="secondary" fitWords busy={busy}
      onPress={() => { setDismissed(server.failedRead); setSaid(''); void takeBack(pending.id).then((answer) => (answer ? settle(words.takenBack) : reportFailure())); }} /> : null}
    {mine && blocked === 'restricted' ? <Body>{words.restricted}</Body> : null}
    {offerable && !candidates.length ? <Body>{words.nobody}</Body> : null}
    {offerable && candidates.length ? <>
      <Body>{words.stays}</Body>
      <Button label={open ? words.close : words.open} variant="secondary" fitWords expanded={open} onPress={() => { edit({ open: !open }); setSaid(''); }} />
      {open ? <>
        <Body>{words.to}</Body>
        <View accessibilityRole="radiogroup" accessibilityLabel={words.to} style={styles.group}>
          {candidates.map((person) => <Button key={person.id} accessibilityRole="radio" variant="secondary" fitWords selected={form.to === person.id} busy={busy}
            label={fill(person.open === 1 ? words.loadOne : words.load, { name: person.name, count: person.open })} onPress={() => choose({ to: person.id })} />)}
        </View>
        <Body>{words.note}</Body>
        <TextInput keyboardAppearance={theme.appearance} accessibilityLabel={words.note} accessibilityHint={words.noteHelp} multiline editable={!busy} maxLength={NOTE_LIMIT}
          value={form.note} onChangeText={(note) => choose({ note })}
          style={[styles.input, { borderColor: theme.border, color: theme.foreground, backgroundColor: theme.input }]} />
        <Body muted>{`${words.noteHelp} ${fill(words.noteLeft, { count: NOTE_LIMIT - form.note.length })}`}</Body>
        {reminders > 0 ? <>
          <View style={styles.choice}>
            <View style={styles.choiceWords}><Body fitWords>{fill(words.reminders, { count: reminders })}</Body></View>
            <DisabledStateBoundary disabled={busy} accessibilityRole="switch" accessibilityLabel={fill(words.reminders, { count: reminders })} checked={form.reminders}>
              <SwitchControl accessibilityLabel={fill(words.reminders, { count: reminders })} disabled={busy} busy={busy}
                value={form.reminders} onValueChange={(next) => choose({ reminders: next })} />
            </DisabledStateBoundary>
          </View>
          <Body muted>{words.remindersHelp}</Body>
        </> : null}
        <Button label={busy ? words.working : words.offer} fitWords busy={busy} disabled={!chosen} disabledReason={words.pickFirst} onPress={() => { void send(); }} />
      </> : null}
    </> : null}
    {problem || state === 'error' ? <>
      {/* DemoPracticeNotice already says practice in its system message. */}
      {problem === 'practice' ? null : problem ? <StewardFailure key={`write:${failureEvent}`}>{failure}</StewardFailure> : readFailure}
      <Body accessibilityRole="alert" style={{ color: theme.destructive }}>{failure}</Body>
      <Button label={words.refresh} variant="quiet" fitWords onPress={() => { setError(''); if (form.failed) edit({ failed: '' }); retryRead(); }} />
    </> : null}
    {said ? <View accessibilityLiveRegion="polite"><Body>{said}</Body></View> : null}
  </Card>;
}

/** The website's CaseHandoffOffers: cases other Stewards ask this one to take, without the member's name. */
export function CaseHandoffOffersCard({ onAccepted, onReturn }: { onAccepted: () => void; onReturn?: () => void }) {
  const { catalogLabel, language, locale, regionalFormats } = useNativeUi();
  const writer = useBusinessWriter();
  const router = useRouter();
  const theme = useTheme();
  const words = caseHandoffWords(language);
  const caseTypes = useOrganizationCaseTypes(useApp());
  const [answered, setAnswered] = useState<{ text: string; caseID: string | null } | null>(null);
  // Coming back to the screen, as from a case or a notice of an offer, reads the
  // offers again, and the caseload with them; not where the database has none.
  const [visit, setVisit] = useState(0);
  const seen = useRef(false);
  const returned = useRef<() => void>(() => {});
  useFocusEffect(useCallback(() => {
    if (seen.current) returned.current();
    seen.current = true;
  }, []));
  const { state, offers, busy, error, setError, load, answer } = useCaseHandoffOffers(() => writer.client(), visit);
  returned.current = () => {
    if (state === 'hidden') return;
    setVisit((value) => value + 1);
    onReturn?.();
  };
  if (state === 'loading' || state === 'hidden' || (state === 'ready' && !offers.length && !answered && !error)) return null;
  const reply = async (action: 'accept' | 'decline', row: HandoffOffer) => {
    const result = await answer(action, row.id);
    if (!result) return;
    setAnswered({ text: fill(action === 'accept' ? words.accepted : words.declined, { name: row.from }), caseID: result.caseId ?? null });
    if (action === 'accept') onAccepted();
    await load();
  };
  const facts = (row: HandoffOffer): [string, string][] => [
    [words.kind, memberCaseTypeLabel(row.caseType ?? '', catalogLabel, { catalog: caseTypes, language })],
    [words.step, caseRowStepLabel({ step: row.step }, catalogLabel)],
    [words.due, row.dueOn ? deviceCalendarDay(row.dueOn, locale, { dateOnly: true, regionalFormats }) ?? words.noDue : words.noDue],
  ];
  return <Card>
    <Heading level={2}>{words.offersTitle}</Heading>
    {offers.length ? <Body muted>{words.offersHelp}</Body> : null}
    {offers.map((row) => <View key={row.id} style={styles.group}>
      <Heading level={3}>{fill(words.offerFrom, { name: row.from })}</Heading>
      {facts(row).map(([label, value]) => <Body key={label}>{`${label}: ${value}`}</Body>)}
      {/* #16894: the day is the last fact, and the database says with it whether to check it. */}
      {row.dueOn && row.checkDue === true ? <Body style={typeface.controlStrong}>{dayCheckWords(language).check}</Body> : null}
      <ButtonRow>
        <Button label={words.accept} fitWords busy={busy} onPress={() => { void reply('accept', row); }} />
        <Button label={words.decline} variant="secondary" fitWords busy={busy} onPress={() => { void reply('decline', row); }} />
      </ButtonRow>
    </View>)}
    {error || state === 'error' ? <>
      <Body accessibilityRole="alert" style={{ color: theme.destructive }}>{handoffProblem(words, error || 'load')}</Body>
      <Button label={error ? words.refresh : words.retry} variant="quiet" fitWords onPress={() => {
        // An acceptance whose reply was lost may have moved the case: the caseload is read again too.
        if (error) onAccepted();
        setError('');
        void load();
      }} />
    </> : null}
    {answered ? <View accessibilityLiveRegion="polite"><Body>{answered.text}</Body></View> : null}
    {answered?.caseID ? <Button label={words.openCase} variant="secondary" fitWords onPress={() => router.push(`/issue/${answered.caseID}`)} /> : null}
  </Card>;
}

/** The website's StewardOwnLoad: the Steward's own open cases beside the chapter's average. */
export function StewardOwnLoad({ refreshKey = null }: { refreshKey?: unknown }) {
  const { language } = useNativeUi();
  const writer = useBusinessWriter();
  const load = useOwnLoad(() => writer.client(), refreshKey);
  return load ? <Body>{ownLoadLine(caseHandoffWords(language), load, language === 'es' ? 'es-US' : 'en-US')}</Body> : null;
}

const styles = StyleSheet.create({
  choice: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: minimumTouchTarget },
  choiceWords: { flex: 1 },
  group: { gap: spacing.sm },
  input: { minHeight: minimumTouchTarget * 2, borderWidth: 1, borderRadius: radii.md, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, fontSize: 16, lineHeight: 22 },
});
