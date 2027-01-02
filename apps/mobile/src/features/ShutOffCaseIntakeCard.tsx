import { useState } from 'react';
import { newRetaliationIdempotencyKey, openShutOffOrLegalThreatCase, submitShutOffRetaliationReport } from '../services/shutOffIntake';
import { StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Body, Button, Card, Heading, Notice } from '../components/ui';
import { DateField, calendarDayDate, isoCalendarDay } from '../components/DateField';
import { Text, TextInput } from '../components/Text';
import { ShutOffResponseStepsCard } from '../components/ShutOffResponseStepsCard';
import { useApp } from '../state/AppProvider';
import { useTheme } from '../theme/ThemeProvider';
import { useFormWords, type FormWords } from '../lib/formWords';
import { defineRetainedSurface } from '../lib/resumeDraftHolder';
import { useAlertAnnouncement } from '../lib/useAlertAnnouncement';
import { useNativeUi } from '../lib/useNativeUi';
import { useMemberOrganizationSwitchRead } from '../services/memberSwitches';
import { useSessionViewerTimeZone } from '../lib/useSessionViewerTimeZone';
import { zoneForGroup } from '../../../../src/lib/groupTimeZoneModel.js';
import { zoneDay } from '../../../../src/lib/zoneTime.js';
import { SHUT_OFF_AND_LEGAL_THREAT_CASE_TYPES, SHUT_OFF_AND_LEGAL_THREAT_SWITCH } from '../../../../src/lib/caseTypes.js';
import {
  SHUT_OFF_RETALIATION_LIMITS,
  shutOffRetaliationIncidentIso,
  validateShutOffRetaliationFields,
} from '../../../../src/lib/shutOffLegalThreat.js';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';
import { BallotRetaliationGuide } from './BallotRetaliationGuide';
import { typeface } from '../theme/typeface';

type CaseChoice = 'Account shut off' | 'Legal threat';
const CASE_CHOICES = SHUT_OFF_AND_LEGAL_THREAT_CASE_TYPES as readonly CaseChoice[];
type FieldErrors = Partial<Record<'title' | 'incidentDate' | 'managementPerson' | 'protectedActivity' | 'adverseAction' | 'requestedSupport', string>>;
type PendingReportCase = {
  caseId: string;
  reference: string;
  idempotencyKey: string;
  payloadFingerprint: string;
  // As sent: the chapter's clock may not be read yet when the page is opened again.
  incidentAt: string;
};

const TEN_YEARS_MS = 3650 * 86_400_000;

// The report outlives the page (../lib/formWords.ts), and with it the case that
// was opened while its report was not saved: a later try never opens a second one.
type Report = {
  open: boolean; caseType: CaseChoice; title: string; incidentDate: string;
  managementPerson: string; protectedActivity: string; adverseAction: string; requestedSupport: string;
  pending: PendingReportCase | null; failed: 'case' | 'report' | null;
};
type SavedCase = { caseId: string; reference: string };
const BLANK: Report = {
  open: false, caseType: 'Account shut off', title: '', incidentDate: '',
  managementPerson: '', protectedActivity: '', adverseAction: '', requestedSupport: '', pending: null, failed: null,
};
const written = (form: Report) => form.pending !== null
  || [form.title, form.managementPerson, form.protectedActivity, form.adverseAction, form.requestedSupport].some((text) => text.trim() !== '');
const surface = defineRetainedSurface<FormWords<Report>>('shut-off-report');

export function ShutOffCaseIntakeCard() {
  const enabled = useMemberOrganizationSwitchRead(SHUT_OFF_AND_LEGAL_THREAT_SWITCH, false) === true;
  const { mode, session, dashboard, sessionRestricted, refresh } = useApp();
  const { language, t } = useNativeUi();
  const theme = useTheme();
  const router = useRouter();

  const typed = useFormWords<Report, SavedCase>(surface, 'report', 'member-chapter', BLANK, written, (saved) => { if (saved) setSavedCase(saved); });
  const { form, begin, edit } = typed;
  const busy = typed.sending;
  const { open, caseType, title, incidentDate, managementPerson, protectedActivity, adverseAction, requestedSupport } = form;
  const pendingReportCase = form.pending;
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [checkFields, setCheckFields] = useState(false);
  const [savedCase, setSavedCase] = useState<SavedCase | null>(null);
  useAlertAnnouncement(savedCase ? t('Issue opened and retaliation report saved.') : null, savedCase);
  // The case's clock: the incident day is sent as noon in the chapter's zone so
  // the server reads back the same calendar day (#14575). Only a
  // clock the server answered for this session is used; while the read is
  // pending or failed, the helper keeps noon UTC.
  const { zones, resolvedViewerZone } = useSessionViewerTimeZone();
  const caseZone: string | null = resolvedViewerZone ? String(zoneForGroup(zones, { chapterId: dashboard?.member.chapterID ?? null })) : null;
  // #15633: the latest day is today on that clock, or on this phone's while it is not known.
  const latestDay = (now: Date): string => (caseZone ? zoneDay(now, caseZone) : null) ?? isoCalendarDay(now);

  // Hidden until release: render nothing when switch is held/off or member has no chapter.
  if (!enabled || mode !== 'authenticated' || sessionRestricted || !session || !dashboard?.member.chapterID) {
    return null;
  }

  function errorLine(field: string, code: string | undefined, min: number, max: number): string | null {
    if (!code) return null;
    if (code === 'required') return t('{field} is required.', { field });
    if (code === 'tooShort') return t('{field} needs at least {min} characters.', { field, min });
    if (code === 'tooLong') return t('{field} must be {max} characters or fewer.', { field, max });
    return t('{field} contains unsupported control characters.', { field });
  }

  function clearError(key: keyof FieldErrors) {
    setFieldErrors((current) => {
      if (!current[key]) return current;
      const next = { ...current };
      delete next[key];
      return next;
    });
  }

  async function submit() {
    if (busy || !session) return;
    const now = new Date();
    const minDay = isoCalendarDay(new Date(now.getTime() - TEN_YEARS_MS));
    const nextErrors: FieldErrors = {};
    const trimmedTitle = title.trim();
    if (!trimmedTitle) nextErrors.title = 'required';
    else if ([...trimmedTitle].length > 200) nextErrors.title = 'tooLong';

    const checked = validateShutOffRetaliationFields({
      managementPerson,
      protectedActivity,
      adverseAction,
      requestedSupport,
    });
    const trimmedDate = incidentDate.trim();
    const payloadFingerprint = JSON.stringify([
      trimmedDate,
      checked.values.managementPerson,
      checked.values.protectedActivity,
      checked.values.adverseAction,
      checked.values.requestedSupport ?? '',
    ]);
    // An unchanged report goes out again as it was sent, whatever clock is known by now.
    const repeated = pendingReportCase?.payloadFingerprint === payloadFingerprint;
    // The report goes out with exactly this day, or not at all: never with today in its place.
    const incidentAt = shutOffRetaliationIncidentIso(trimmedDate, now, caseZone);
    const past = trimmedDate <= latestDay(now) && zoneDay(incidentAt, caseZone ?? 'UTC') === trimmedDate;
    if (!trimmedDate) nextErrors.incidentDate = 'required';
    else if (!calendarDayDate(trimmedDate)) nextErrors.incidentDate = 'invalidDate';
    else if (!repeated && !past) nextErrors.incidentDate = 'future';
    else if (trimmedDate < minDay) nextErrors.incidentDate = 'tooOld';

    if (!checked.ok) Object.assign(nextErrors, checked.errors);

    if (Object.keys(nextErrors).length > 0) {
      setFieldErrors(nextErrors);
      setCheckFields(true);
      return;
    }

    const end = begin({ failed: null });
    if (!end) return;
    setFieldErrors({});
    setCheckFields(false);
    let target = pendingReportCase;
    try {
      if (!target) {
        const opened = await openShutOffOrLegalThreatCase(session, {
          title: trimmedTitle,
          caseType,
          incidentDate: trimmedDate,
          description: null,
        });
        target = {
          ...opened,
          idempotencyKey: newRetaliationIdempotencyKey(),
          payloadFingerprint,
          incidentAt,
        };
      } else if (!repeated) {
        // Member edited a retaliation field or date before retrying: allocate a
        // fresh idempotency key so the updated payload is never ignored.
        target = {
          ...target,
          idempotencyKey: newRetaliationIdempotencyKey(),
          payloadFingerprint,
          incidentAt,
        };
      }
      await submitShutOffRetaliationReport(session, {
        caseId: target.caseId,
        incidentAt: target.incidentAt,
        managementPerson: checked.values.managementPerson,
        protectedActivity: checked.values.protectedActivity,
        adverseAction: checked.values.adverseAction,
        requestedSupport: checked.values.requestedSupport,
        idempotencyKey: target.idempotencyKey,
      });
    } catch {
      end((now) => ({ ...now, pending: target, failed: target ? 'report' : 'case' }));
      return;
    }
    const saved = { caseId: target.caseId, reference: target.reference };
    end(null, saved);
    setSavedCase(saved);
    try {
      await refresh('user-refresh');
    } catch { /* swallow-ok: the case is saved; the page keeps what it showed before the reread */ }
  }

  const inputStyle = [
    styles.input,
    { backgroundColor: theme.input, borderColor: theme.border, color: theme.foreground },
  ];
  const submitError = checkFields ? t('Check the highlighted fields above before submitting.')
    : form.failed === 'case' ? t('The issue could not be opened. Your entries are still here — try again.')
      : form.failed === 'report' && pendingReportCase ? t(
        'Issue {reference} was opened, but the retaliation report could not be saved yet. Try again to save the report without opening a second issue.',
        { reference: pendingReportCase.reference || pendingReportCase.caseId },
      ) : null;
  const minDay = isoCalendarDay(new Date(Date.now() - TEN_YEARS_MS));
  const dateLabel = t('Date it happened');
  const personLabel = t('Who shut off the account or sent the threat');
  const activityLabel = t('What happened before this');
  const actionLabel = t('What the notice or threat says');
  const supportLabel = t('Support you need right now (optional)');
  const titleErr = fieldErrors.title === 'required'
    ? t('Title is required (1 to 200 characters).')
    : fieldErrors.title === 'tooLong' ? t('Title must be 200 characters or fewer.') : null;
  const incidentDateErr = fieldErrors.incidentDate === 'required'
    ? t('Add the day it happened. Reminders in the app count from it.')
    : fieldErrors.incidentDate === 'future'
      ? t('Choose the day it happened: today or earlier.')
      : fieldErrors.incidentDate === 'tooOld'
        ? t('Choose a date within the last 10 years.')
        : fieldErrors.incidentDate === 'invalidDate'
          ? t('Enter a valid date (YYYY-MM-DD).')
          : null;
  const personErr = errorLine(personLabel, fieldErrors.managementPerson, SHUT_OFF_RETALIATION_LIMITS.managementPersonMin, SHUT_OFF_RETALIATION_LIMITS.managementPersonMax);
  const activityErr = errorLine(activityLabel, fieldErrors.protectedActivity, SHUT_OFF_RETALIATION_LIMITS.protectedActivityMin, SHUT_OFF_RETALIATION_LIMITS.protectedActivityMax);
  const actionErr = errorLine(actionLabel, fieldErrors.adverseAction, SHUT_OFF_RETALIATION_LIMITS.adverseActionMin, SHUT_OFF_RETALIATION_LIMITS.adverseActionMax);
  const supportErr = errorLine(supportLabel, fieldErrors.requestedSupport, SHUT_OFF_RETALIATION_LIMITS.requestedSupportMin, SHUT_OFF_RETALIATION_LIMITS.requestedSupportMax);

  return (
    <View style={styles.root}>
      {savedCase ? (
        <Card>
          {/* It holds the case number: no live region, or TalkBack could say it. */}
          <Body>{t('Issue {reference} opened and retaliation report saved.', { reference: savedCase.reference })}</Body>
          <Button label={t('Open issue')} variant="secondary" onPress={() => router.push(`/issue/${savedCase.caseId}` as never)} />
        </Card>
      ) : null}
      {!open ? (
        <Button
          label={t('Report account shut off or legal threat')}
          variant="secondary"
          onPress={() => { setSavedCase(null); typed.edit({ open: true }); }}
        />
      ) : (
        <Card>
          <View style={styles.header}>
            <Heading level={2}>{t('Report account shut off or legal threat')}</Heading>
            <Button label={t('Cancel report')} variant="quiet" busy={busy} disabled={busy} onPress={() => typed.edit({ open: false })} />
          </View>
          <View style={styles.choices}>
            {CASE_CHOICES.map((option) => {
              const selected = caseType === option;
              return (
                <Button
                  key={option}
                  label={t(option)}
                  variant={selected ? 'primary' : 'secondary'}
                  busy={busy}
                  disabled={busy || Boolean(pendingReportCase)}
                  disabledReason={pendingReportCase ? t(
                    'Issue {reference} was opened, but the retaliation report could not be saved yet. Try again to save the report without opening a second issue.',
                    { reference: pendingReportCase.reference || pendingReportCase.caseId },
                  ) : undefined}
                  onPress={() => edit({ caseType: option })}
                />
              );
            })}
          </View>
          <ShutOffResponseStepsCard
            language={language}
            onOpenMessages={() => router.push({ pathname: '/messages', params: { show: 'case' } } as never)}
          />
          {/* #14158 (A5): what the rights guide says about retaliation, before the report. */}
          <BallotRetaliationGuide show />
          <View style={styles.field}>
            <Text style={[styles.label, { color: theme.foreground }]}>{t('Short title')}</Text>
            <TextInput
              keyboardAppearance={theme.appearance}
              accessibilityLabel={t('Short title')}
              value={title}
              editable={!busy && !pendingReportCase}
              maxLength={200}
              onChangeText={(value) => { edit({ title: value }); clearError('title'); }}
              style={inputStyle}
            />
            <Body muted>{t('Up to 200 characters.')}</Body>
            {titleErr ? <Notice accessibilityRole="alert">{titleErr}</Notice> : null}
          </View>
          <View style={styles.field}>
            <DateField
              label={dateLabel}
              title={dateLabel}
              value={incidentDate}
              onChange={(value) => { edit({ incidentDate: value }); clearError('incidentDate'); }}
              editable={!busy}
              clearable={false}
              minimumDate={minDay}
              maximumDate={latestDay(new Date())}
              error={incidentDateErr}
              fallback={(
                <View style={styles.field}>
                  <Text style={[styles.label, { color: theme.foreground }]}>{t('Date it happened (YYYY-MM-DD)')}</Text>
                  <TextInput
                    keyboardAppearance={theme.appearance}
                    accessibilityLabel={dateLabel}
                    value={incidentDate}
                    editable={!busy}
                    maxLength={10}
                    onChangeText={(value) => { edit({ incidentDate: value }); clearError('incidentDate'); }}
                    style={inputStyle}
                  />
                  {incidentDateErr ? <Notice accessibilityRole="alert">{incidentDateErr}</Notice> : null}
                </View>
              )}
            />
            <Body muted>{t('Required for this type of issue. Reminders in the app count from this day.')}</Body>
          </View>
          <View style={styles.field}>
            <Text style={[styles.label, { color: theme.foreground }]}>{personLabel}</Text>
            <TextInput
              keyboardAppearance={theme.appearance}
              accessibilityLabel={personLabel}
              value={managementPerson}
              editable={!busy}
              maxLength={SHUT_OFF_RETALIATION_LIMITS.managementPersonMax}
              onChangeText={(value) => { edit({ managementPerson: value }); clearError('managementPerson'); }}
              style={inputStyle}
            />
            <Body muted>{t('App, company, or manager name. 2 to 200 characters.')}</Body>
            {personErr ? <Notice accessibilityRole="alert">{personErr}</Notice> : null}
          </View>
          <View style={styles.field}>
            <Text style={[styles.label, { color: theme.foreground }]}>{activityLabel}</Text>
            <TextInput
              keyboardAppearance={theme.appearance}
              accessibilityLabel={activityLabel}
              value={protectedActivity}
              editable={!busy}
              multiline
              maxLength={SHUT_OFF_RETALIATION_LIMITS.protectedActivityMax}
              onChangeText={(value) => { edit({ protectedActivity: value }); clearError('protectedActivity'); }}
              style={[...inputStyle, styles.textarea]}
            />
            <Body muted>{t('For example, comparing pay with coworkers or raising a concern. 8 to 4,000 characters.')}</Body>
            {activityErr ? <Notice accessibilityRole="alert">{activityErr}</Notice> : null}
          </View>
          <View style={styles.field}>
            <Text style={[styles.label, { color: theme.foreground }]}>{actionLabel}</Text>
            <TextInput
              keyboardAppearance={theme.appearance}
              accessibilityLabel={actionLabel}
              value={adverseAction}
              editable={!busy}
              multiline
              maxLength={SHUT_OFF_RETALIATION_LIMITS.adverseActionMax}
              onChangeText={(value) => { edit({ adverseAction: value }); clearError('adverseAction'); }}
              style={[...inputStyle, styles.textarea]}
            />
            <Body muted>{t('Describe the shut-off message, email, or legal letter you received. 8 to 4,000 characters.')}</Body>
            {actionErr ? <Notice accessibilityRole="alert">{actionErr}</Notice> : null}
          </View>
          <View style={styles.field}>
            <Text style={[styles.label, { color: theme.foreground }]}>{supportLabel}</Text>
            <TextInput
              keyboardAppearance={theme.appearance}
              accessibilityLabel={supportLabel}
              value={requestedSupport}
              editable={!busy}
              multiline
              maxLength={SHUT_OFF_RETALIATION_LIMITS.requestedSupportMax}
              onChangeText={(value) => { edit({ requestedSupport: value }); clearError('requestedSupport'); }}
              style={[...inputStyle, styles.textarea]}
            />
            <Body muted>{t('Optional. If entered, 3 to 2,000 characters.')}</Body>
            {supportErr ? <Notice accessibilityRole="alert">{supportErr}</Notice> : null}
          </View>
          {/* Drawn with the case number; said without it. */}
          {submitError ? <Notice accessibilityRole="alert" {...(!checkFields && form.failed === 'report' && pendingReportCase ? { spoken: t('The issue was opened, but the retaliation report could not be saved yet. Try again to save the report without opening a second issue.') } : {})}>{submitError}</Notice> : null}
          <Button
            label={busy ? t('Saving…') : pendingReportCase ? t('Retry saving retaliation report') : t('Open issue and retaliation report')}
            busy={busy}
            disabled={busy}
            onPress={() => { void submit(); }}
          />
        </Card>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: spacing.md },
  header: { gap: spacing.xs },
  choices: { gap: spacing.sm },
  field: { gap: spacing.xs },
  label: { fontSize: 15, lineHeight: 20, ...typeface.controlStrong },
  input: {
    minHeight: minimumTouchTarget,
    borderWidth: 1,
    borderRadius: radii.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    fontSize: 15,
    lineHeight: 21,
  },
  textarea: { minHeight: 84, textAlignVertical: 'top' },
});
