import { useEffect, useRef, useState } from 'react';
import { StyleSheet } from 'react-native';
import { zonePlaceLabel } from '../../../../src/lib/groupTimeZoneModel.js';
import { formatZoneInstant } from '../../../../src/lib/zoneTime.js';
import { pickedInstant } from '../lib/dateTimeChoice';
import { BottomSheet } from '../components/BottomSheet';
import { DateTimeField } from '../components/DateTimeField';
import { TextInput } from '../components/Text';
import { Body, Button } from '../components/ui';
import { wrapMeta } from '../lib/lineBreaks';
import { useBusinessWriter } from '../lib/useBusinessWriter';
import { useNativeUi } from '../lib/useNativeUi';
import { useRequestGeneration } from '../lib/useRequestGeneration';
import { createReminder, recheckReminder, reminderHomeZone, reminderProblem } from '../services/personalReminders';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';

export type RetainedStatus = 'uncertain' | 'pending' | 'full' | 'recheck_failed' | 'absent' | 'refused' | 'unavailable' | 'clock';
// 'edit': typed and not sent yet, when the sheet was closed (#16042).
export type PersonalReminderDraft = { title: string; when: Date | null; status: RetainedStatus | 'edit' };

type FormStatus = 'edit' | 'busy' | 'checking' | RetainedStatus | Awaited<ReturnType<typeof createReminder>>;

function needsListRecheck(value: FormStatus): boolean {
  return value === 'uncertain' || value === 'pending' || value === 'full' || value === 'recheck_failed';
}

function retainedStatus(value: FormStatus): RetainedStatus | null {
  if (value === 'uncertain' || value === 'pending' || value === 'full' || value === 'recheck_failed'
    || value === 'absent' || value === 'refused' || value === 'unavailable' || value === 'clock') {
    return value;
  }
  return null;
}

export default function PersonalReminderForm({
  close,
  initialDraft = null,
  onDraftChange,
}: {
  close: () => void;
  initialDraft?: PersonalReminderDraft | null;
  onDraftChange?: (draft: PersonalReminderDraft | null) => void;
}) {
  const { t, language, regionalFormats } = useNativeUi();
  const theme = useTheme();
  const writer = useBusinessWriter();
  const requests = useRequestGeneration(writer);
  const [title, setTitle] = useState(initialDraft?.title ?? '');
  const [when, setWhen] = useState<Date | null>(initialDraft?.when ?? null);
  const [zone, setZone] = useState<string | null | undefined>();
  const [status, setStatus] = useState<FormStatus>(initialDraft?.status ?? 'edit');
  const sending = useRef(false);
  const pendingAtMount = useRef(initialDraft?.status === 'pending');
  const draftCallback = useRef(onDraftChange);
  draftCallback.current = onDraftChange;

  useEffect(() => {
    const keep = retainedStatus(status);
    if (keep) draftCallback.current?.({ title, when, status: keep });
    else if (status === 'edit') draftCallback.current?.(title.trim() || when ? { title, when, status } : null);
    else if (status === 'saved' || status === 'existing') draftCallback.current?.(null);
  }, [status, title, when]);

  useEffect(() => {
    if (zone !== undefined) return;
    const ticket = requests.begin();
    void reminderHomeZone(writer).then(
      (value) => { if (ticket.isCurrent()) setZone(value); },
      () => { if (ticket.isCurrent()) setZone(null); },
    );
  }, [requests, writer, zone]);

  // Reconcile a pending snapshot published before an earlier dismissal once
  // the released home clock loads for this reopen (never during an active submit).
  useEffect(() => {
    if (!zone || !pendingAtMount.current) return;
    pendingAtMount.current = false;
    sending.current = true;
    const ticket = requests.begin();
    setStatus('checking');
    void recheckReminder(writer, title, when, ticket.isCurrent).then((outcome) => {
      if (!ticket.isCurrent()) return;
      const next: FormStatus = outcome === 'unavailable' ? 'recheck_failed' : outcome;
      setStatus(next);
      sending.current = next === 'existing';
    });
  }, [requests, title, when, writer, zone]);

  const problem = reminderProblem(title, when);
  const busy = status === 'busy' || status === 'checking';
  const recheckOnly = needsListRecheck(status);
  const lockedForReconcile = status === 'uncertain' || status === 'pending' || status === 'checking' || status === 'busy';

  async function submit() {
    if (!zone || !when || sending.current || problem || recheckOnly) return;
    sending.current = true;
    // Publish a scoped pending snapshot before awaiting create so dismissing
    // the sheet before settlement preserves the draft and reconciles on reopen.
    draftCallback.current?.({ title, when, status: 'pending' });
    const ticket = requests.begin();
    setStatus('busy');
    const outcome = await createReminder(writer, title, when, zone, ticket.isCurrent);
    if (!ticket.isCurrent()) return;
    if (outcome === 'clock') {
      setZone(undefined);
      setWhen(null);
    }
    setStatus(outcome);
    sending.current = outcome === 'saved' || outcome === 'existing';
  }

  async function recheck() {
    if (!zone || sending.current) return;
    sending.current = true;
    const ticket = requests.begin();
    setStatus('checking');
    const outcome = await recheckReminder(writer, title, when, ticket.isCurrent);
    if (!ticket.isCurrent()) return;
    const next: FormStatus = outcome === 'unavailable' ? 'recheck_failed' : outcome;
    setStatus(next);
    sending.current = next === 'existing';
  }

  function discard() {
    if (busy) return;
    sending.current = false;
    draftCallback.current?.(null);
    setTitle('');
    setWhen(null);
    setStatus('edit');
  }

  return (
    <BottomSheet open title={t('Reminder')} onClose={close} testID="personal-reminder-sheet">
      {zone === undefined ? <Body>{t('Loading…')}</Body> : !zone ? <>
        <Body accessibilityRole="alert">{t('Your home time zone could not be loaded.')}</Body>
        <Button label={t('Try again')} onPress={() => setZone(undefined)} />
      </> : status === 'saved' || status === 'existing' ? <>
        <Body accessibilityRole="alert">{status === 'saved' ? t('Reminder set') : t('This reminder is already in My work.')}</Body>
        <Body>{title.trim()}</Body>
        {when ? <Body>{wrapMeta(formatZoneInstant(when, language, zone, regionalFormats))}</Body> : null}
      </> : <>
        <Body>{t('What')}</Body>
        <TextInput
          accessibilityLabel={t('What')} keyboardAppearance={theme.appearance}
          maxLength={160} value={title} onChangeText={setTitle} editable={!lockedForReconcile}
          style={[styles.input, { backgroundColor: theme.input, color: theme.foreground, borderColor: theme.border }]}
        />
        {status === 'clock' ? <Body accessibilityRole="alert">{t('Your home time zone changed. Choose the time again.')}</Body> : null}
        <DateTimeField
          key={zone} label={t('When') + ' · ' + zonePlaceLabel(zone, language)} timeZone={zone}
          minimumDate={new Date()} disabled={lockedForReconcile} value={when}
          onChange={(picked) => {
            setWhen(pickedInstant(picked, zone));
            if (!recheckOnly && status !== 'absent') setStatus('edit');
          }}
        />
        {status === 'uncertain' ? <Body accessibilityRole="alert">{t('We could not confirm this reminder. Use Check reminders, or check My work after restarting, instead of entering it again.')}</Body> : null}
        {status === 'pending' ? <Body accessibilityRole="alert">{t('Still saving this reminder. Wait a moment and check again.')}</Body> : null}
        {status === 'full' ? <Body accessibilityRole="alert">{t('You already have 200 scheduled reminders.')}</Body> : null}
        {status === 'recheck_failed' ? <Body accessibilityRole="alert">{t('We could not check your reminders. Try again.')}</Body> : null}
        {status === 'absent' ? <Body accessibilityRole="alert">{t('This reminder is not in My work yet. You can set it again.')}</Body> : null}
        {status === 'refused' ? <Body accessibilityRole="alert">{t('That change was not saved. Try again.')}</Body> : null}
        {status === 'unavailable' ? <Body accessibilityRole="alert">{t('We could not check your reminders. Try again.')}</Body> : null}
        {recheckOnly || status === 'checking' ? (
          <Button label={t('Check reminders')} busy={status === 'checking'} onPress={() => void recheck()} />
        ) : (
          <Button label={t('Set reminder')} disabled={Boolean(problem)} disabledReason={problem ? t(problem) : undefined}
            busy={busy} onPress={() => void submit()} />
        )}
        {retainedStatus(status) ? (
          <Button label={t('Discard')} variant="secondary" onPress={discard} />
        ) : null}
      </>}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  input: { minHeight: minimumTouchTarget, borderWidth: 1, borderRadius: radii.md, paddingHorizontal: spacing.md, fontSize: 16 },
});
