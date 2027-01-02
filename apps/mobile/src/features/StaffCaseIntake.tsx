import { useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { paySignalCopy, readPayFamilies, type PayFamily } from '../lib/issueIntelligence';
import { Alert, StyleSheet, View } from 'react-native';

import { DateField, calendarDayDate } from '../components/DateField';
import { Text, TextInput } from '../components/Text';
import { Body, Button, Card, Heading } from '../components/ui';
import { formatZoneInstant } from '../../../../src/lib/zoneTime.js';
import { parseDatabaseTimestamp } from '../lib/evidenceTimestamp';
import { useSessionViewerTimeZone } from '../lib/useSessionViewerTimeZone';
import { memberCaseTypeLabel } from '../lib/caseStepLabels';
import { defineRetainedSurface, useRetainedDraft, type Held } from '../lib/retainedDraft';
import { retainedWordsWait } from '../lib/resumeDraftHolder';
import { useAlertAnnouncement } from '../lib/useAlertAnnouncement';
import { useNativeUi } from '../lib/useNativeUi';
import { caseTypeChoices } from '../../../../src/lib/caseTypes.js';
import { useOrganizationCaseTypes } from '../services/organizationCaseTypes';
import {
  CASE_TEXT_LIMIT, MEMBER_SEARCH_MAX, loadStewardSignals, checkRecentStaffCases, openStaffCase, openStaffCaseFromIssue, searchCaseMemberCandidates,
  type CaseCandidate, type StaffCaseFields, type StaffCaseRole, type StaffCaseWrite,
} from '../services/staffCaseIntake';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';
import { typeface } from '../theme/typeface';
import { caseActionError, staffCaseCopy } from './staffCaseIntakeCopy';
import { useStaffCaseAccess, type StaffCaseAccess } from './useStaffCaseAccess';

type IntakeDraft = Omit<StaffCaseFields, 'memberId'> & { query: string; member: CaseCandidate | null };
const EMPTY: IntakeDraft = {
  query: '', member: null, title: '', description: '', caseType: '',
  incidentDate: '', filingStatus: '', deadline: '', remedy: '',
};
const draftSurface = defineRetainedSurface<Held<IntakeDraft>>('staff-case-intake', { retireOnChapterSwitch: true });
/** Whether a grievance begun from this workplace issue holds words that were not saved. */
export const issueIntakeWaits = (issueID: string): boolean => retainedWordsWait(draftSurface, (item) => item.endsWith(`:issue:${issueID}`));
type Confirmed = Extract<StaffCaseWrite, { kind: 'confirmed' }>;

/**
 * #14666 S3: a grievance opened from a workplace issue. The
 * intake opens prefilled with the issue's title, description and raised date,
 * offers the members named on it first, and saves through the conversion,
 * which links the grievance and moves an Open issue to In progress. Nothing is
 * written until Open case.
 */
export type CaseIntakeIssueSource = {
  issueId: string; title: string; description: string; raisedOn: string;
  members: readonly { userId: string; name: string }[];
  intro: string; onConverted: () => void;
  /** A refusal that may mean the issue is lost: its page reads it once, and that answer decides (#16739). */
  onRefused?: () => void;
};

export function StaffCaseIntake({ role, onChanged, fromIssue, payPatterns }: { role: StaffCaseRole; payPatterns?: boolean; onChanged?: () => void; fromIssue?: CaseIntakeIssueSource }) {
  const { language } = useNativeUi();
  const copy = staffCaseCopy[language];
  const { access, allowed, switching, app } = useStaffCaseAccess(role);
  const catalog = useOrganizationCaseTypes(app);
  if (!allowed) return null;
  if (!access) return (
    <Card>
      <Heading level={2}>{copy.start}</Heading>
      <Body muted>{switching ? copy.switching : copy.scopeUnavailable}</Body>
      {!switching && <Button fitWords variant="secondary" label={copy.refresh} busy={app.refreshing} onPress={() => void app.refresh('user-refresh')} />}
    </Card>
  );
  return <IntakeEditor key={access.key} role={role} access={access} catalog={catalog} onChanged={onChanged} fromIssue={fromIssue} payPatterns={payPatterns} />;
}

function StewardPayPatterns({ access, start }: { access: StaffCaseAccess; start: (title: string, description: string) => void }) {
  const { language } = useNativeUi();
  const copy = paySignalCopy[language];
  // IntakeEditor remounts on a different session, chapter, actor or role.
  const [owner] = useState(access);
  const [attempt, retry] = useState(0);
  const [patterns, setPatterns] = useState<PayFamily[] | null>([]);
  useEffect(() => {
    let active = true;
    const scope = owner.capture();
    void loadStewardSignals(scope).then((data) => {
      if (active && scope.current()) setPatterns(readPayFamilies(data, 'staff'));
    }).catch(() => {
      if (active && scope.current()) setPatterns(null);
    });
    return () => { active = false; };
  }, [owner, attempt]);
  if (!patterns) return <>
    <Body>{copy.failed}</Body>
    <Button label={copy.retry} onPress={() => { setPatterns([]); retry(attempt + 1); }} />
  </>;
  return <>{patterns.map((family) => (
    <View key={family}>
      <Heading level={3}>{copy[family].title}</Heading>
      <Body>{copy[family].detail}</Body>
      <Body muted>{copy.source}</Body>
      <Body>{copy.intro}</Body>
      <Button fitWords variant="secondary" label={copy.start} onPress={() => start(copy[family].draft, copy.description)} />
    </View>
  ))}</>;
}

function IntakeEditor({ role, access, catalog, onChanged, fromIssue, payPatterns }: {
  payPatterns?: boolean;
  role: StaffCaseRole;
  access: StaffCaseAccess;
  catalog: ReturnType<typeof useOrganizationCaseTypes>;
  onChanged?: () => void;
  fromIssue?: CaseIntakeIssueSource;
}) {
  const router = useRouter();
  const theme = useTheme();
  const { language, regionalFormats, catalogLabel } = useNativeUi();
  const { viewerZone } = useSessionViewerTimeZone();
  const copy = staffCaseCopy[language];
  // Whole, never cut here: a text over a limit is said at its box (overLimit).
  const [empty] = useState<IntakeDraft>(() => (fromIssue ? {
    ...EMPTY, title: fromIssue.title, description: fromIssue.description,
    incidentDate: fromIssue.raisedOn,
  } : EMPTY));
  const draft = useRetainedDraft({ surface: draftSurface, item: fromIssue ? `${access.key}:issue:${fromIssue.issueId}` : access.key, empty, fresh: true });
  const value = draft.value;
  const [editing, setEditing] = useState(false);
  const [practice, setPractice] = useState(false);
  const [showTypes, setShowTypes] = useState(false);
  const [search, setSearch] = useState<Awaited<ReturnType<typeof searchCaseMemberCandidates>> | null>(null);
  const [searchError, setSearchError] = useState<unknown>(null);
  const [finding, setFinding] = useState(false);
  const searchOwner = useRef(0);
  const [checking, setChecking] = useState(false);
  const checkingRef = useRef(false);
  const [checkError, setCheckError] = useState<unknown>(null);
  const [recent, setRecent] = useState<Awaited<ReturnType<typeof checkRecentStaffCases>> | null>(null);
  const [saved, setSaved] = useState<Confirmed | null>(null);
  const retryAttempt = useRef(0);
  const busy = draft.pending === 'sending';
  const uncertain = draft.pending === 'uncertain';
  const editable = !busy && !uncertain;
  const typeChoices: string[] = caseTypeChoices(catalog);
  const typeLabel = (type: string) => memberCaseTypeLabel(type, catalogLabel, { language, catalog });
  const invalidDates = {
    incidentDate: Boolean(value.incidentDate.trim() && !calendarDayDate(value.incidentDate)),
    deadline: Boolean(value.deadline.trim() && !calendarDayDate(value.deadline)),
  };
  const overLimit = Object.entries(CASE_TEXT_LIMIT).some(([name, limit]) =>
    [...value[name as keyof typeof CASE_TEXT_LIMIT]].length > limit);
  const problem = !value.member || !value.title.trim() || !typeChoices.includes(value.caseType)
    ? copy.required : invalidDates.incidentDate || invalidDates.deadline || overLimit ? copy.reviewFields : null;
  const queryLength = value.query.trim().length;
  const queryProblem = queryLength < 2 || queryLength > MEMBER_SEARCH_MAX ? copy.findHelp : null;
  const openedLine = role === 'steward' && saved && !saved.assigned ? copy.openedUnassigned : copy.opened;
  const feedback = saved ? copy.confirmed(openedLine, saved.number)
    : busy ? copy.opening : uncertain ? copy.uncertain : practice ? copy.practiceDone : null;
  const failed = !draft.failed ? null : uncertain && draft.failed === 'ambiguous' ? copy.ambiguousRetry : caseActionError(copy, new Error(draft.failed));
  // Drawn with the case number; said without it.
  useAlertAnnouncement(saved?.number ? `${openedLine}.` : feedback, retryAttempt.current);
  useAlertAnnouncement(failed, retryAttempt.current);
  useAlertAnnouncement(finding ? copy.finding : searchError ? caseActionError(copy, searchError)
    : search?.capped ? copy.narrow : search?.rows.some((member) => member.ambiguous) ? copy.ambiguity
      : search?.rows.length === 0 ? copy.noMembers : null, searchOwner.current);
  useAlertAnnouncement(checking ? copy.refreshing : checkError ? caseActionError(copy, checkError)
    : recent ? recent.length ? copy.refreshed : copy.noRecent : null);

  async function find() {
    if (queryProblem || !editable || finding) return;
    const scope = access.capture();
    if (!scope.current()) return;
    const ticket = ++searchOwner.current;
    setFinding(true);
    setSearch(null);
    setSearchError(null);
    try {
      const found = await searchCaseMemberCandidates(scope, value.query);
      if (scope.current() && ticket === searchOwner.current) setSearch(found);
    } catch (error) {
      if (scope.current() && ticket === searchOwner.current) setSearchError(error);
    } finally {
      if (scope.current() && ticket === searchOwner.current) setFinding(false);
    }
  }

  function changeQuery(query: string) {
    searchOwner.current += 1;
    setFinding(false);
    setSearch(null);
    setSearchError(null);
    draft.set({ query });
  }

  async function submit(retry = false) {
    if (busy || checkingRef.current || uncertain !== retry || problem || !value.member) return;
    const scope = access.capture();
    if (!scope.current()) return;
    if (scope.practice) { setPractice(true); return; }
    const attempt = draft.begin();
    if (!attempt || !attempt.value.member) return;
    retryAttempt.current += 1;
    const { member, ...fields } = attempt.value;
    const result = fromIssue
      ? await openStaffCaseFromIssue(scope, fromIssue.issueId, { ...fields, memberId: member.id }, attempt.key)
      : await openStaffCase(scope, { ...fields, memberId: member.id });
    if (result.kind === 'refused') {
      // Retire only the stale pick. A refusal on a retry cannot settle
      // the outcome of the earlier write, so keep that retry lock intact.
      if (!retry && !fromIssue && (result.cause === 'changed' || result.cause === 'ambiguous')) {
        if (attempt.settle({ failed: result.cause, afterRead: {
          value: { ...attempt.value, member: null }, basis: access.key,
        } }) && scope.current()) setSearch(null);
      } else attempt.settle({ failed: result.cause });
      if (result.lost) fromIssue?.onRefused?.();
      return;
    }
    if (result.kind !== 'confirmed') { attempt.settle('uncertain'); return; }
    if (!attempt.settle('done') || !scope.current()) return;
    setSaved(result);
    setEditing(false);
    setRecent(null);
    setCheckError(null);
    setSearch(null);
    setSearchError(null);
    setShowTypes(false);
    onChanged?.();
    fromIssue?.onConverted();
  }

  async function refresh() {
    if (!uncertain || checkingRef.current || !value.member) return;
    const scope = access.capture();
    if (!scope.current()) return;
    checkingRef.current = true;
    setChecking(true);
    setCheckError(null);
    try {
      const cases = await checkRecentStaffCases(scope, value.member.id);
      if (scope.current()) {
        setRecent(cases);
        onChanged?.();
      }
    } catch (error) {
      if (scope.current()) { setCheckError(error); setRecent(null); }
    } finally {
      checkingRef.current = false;
      if (scope.current()) setChecking(false);
    }
  }

  function askDiscard() {
    // #15869: one press erased everything typed. A form nobody has written in goes without a question.
    if (value === empty) { discard(); return; }
    const scope = access.capture();
    Alert.alert(copy.discardTitle, uncertain ? copy.discardUncertain : copy.discardBody, [
      { text: copy.keep, style: 'cancel' },
      { text: copy.confirmDiscard, style: 'destructive', onPress: () => { if (scope.current()) discard(); } },
    ]);
  }

  function discard() {
    draft.discard();
    changeQuery('');
    setEditing(false);
    setPractice(false);
    setShowTypes(false);
    setRecent(null);
    setCheckError(null);
  }

  const view = (id: string) => {
    if (access.capture().current()) router.push(`/issue/${encodeURIComponent(id)}` as never);
  };
  const updateText = (name: keyof typeof CASE_TEXT_LIMIT, label: string, multiline = false) => (
    <IntakeField label={label} hint={copy.max(CASE_TEXT_LIMIT[name])} value={value[name]} editable={editable}
      multiline={multiline} error={[...value[name]].length > CASE_TEXT_LIMIT[name] ? copy.over(CASE_TEXT_LIMIT[name]) : null}
      onChange={(next) => draft.set({ [name]: next })} />
  );
  const dateField = (name: 'incidentDate' | 'deadline', label: string) => (
    <DateField label={label} title={label} value={value[name]} onChange={(next) => draft.set({ [name]: next })}
      editable={editable} error={invalidDates[name] ? copy.dateInvalid : null}
      fallback={<IntakeField label={label} hint={copy.dateHelp} value={value[name]} editable={editable}
        error={invalidDates[name] ? copy.dateInvalid : null} onChange={(next) => draft.set({ [name]: next })} />} />
  );

  if (!draft.shown) return <Card><Heading level={2}>{copy.start}</Heading><Body muted>{copy.scopeUnavailable}</Body></Card>;
  return (
    <Card>
      {saved && <><Body>{feedback}</Body>{saved.id ? <Button fitWords variant="secondary" label={copy.view} onPress={() => view(saved.id)} /> : null}</>}
      {!(editing || fromIssue || value !== empty || busy || uncertain) ? (
        <>
          <Button fitWords label={copy.start} variant="secondary" onPress={() => { setEditing(true); setSaved(null); }} />
          {payPatterns && role === 'steward' && <StewardPayPatterns access={access} start={(title, description) => {
            draft.set({ title, description });
            setEditing(true);
            setSaved(null);
          }} />}
        </>
      ) : (
        <>
          <Heading level={2}>{copy.start}</Heading>
          <Body muted>{copy[role]}</Body>
          {fromIssue ? <Body muted>{fromIssue.intro}</Body> : null}
          {access.practice && <Body muted>{copy.practice}</Body>}
          {value.member ? (
            <>
              <Body>{copy.selected}: {value.member.label}</Body>
              {editable && <Button fitWords variant="secondary" label={copy.change}
                onPress={() => { draft.set({ member: null }); setSearch(null); }} />}
            </>
          ) : (
            <>
              {fromIssue?.members.map((member) => (
                <Button key={member.userId} fitWords variant="secondary" label={member.name} disabled={!editable}
                  disabledReason={uncertain ? copy.uncertain : copy.opening}
                  onPress={() => { if (access.capture().current()) draft.set({ member: { id: member.userId, label: member.name, ambiguous: false } }); }} />
              ))}
              <IntakeField label={copy.findLabel} hint={copy.findHelp} value={value.query} editable={editable} onChange={changeQuery} />
              <Button fitWords variant="secondary" label={copy.find} busy={finding} disabled={Boolean(queryProblem)} disabledReason={queryProblem ?? undefined} onPress={() => void find()} />
              {searchError !== null && <Body>{caseActionError(copy, searchError)}</Body>}
              {search?.capped ? <Body>{copy.narrow}</Body> : search?.rows.length === 0 ? <Body>{copy.noMembers}</Body> : null}
              {search && !search.capped && search.rows.map((candidate) => (
                <Button key={candidate.id} fitWords variant="secondary" label={candidate.label}
                  disabled={candidate.ambiguous} disabledReason={copy.ambiguity}
                  onPress={() => { if (!candidate.ambiguous && access.capture().current()) draft.set({ member: candidate }); }} />
              ))}
            </>
          )}
          {updateText('title', copy.title)}
          {updateText('description', copy.description, true)}
          {dateField('incidentDate', copy.incidentDate)}
          <Text style={[styles.label, { color: theme.foreground }]}>{copy.caseType}</Text>
          {editable && typeChoices.length ? (
            <>
              <Button fitWords label={value.caseType ? typeLabel(value.caseType) : copy.pickType} variant="secondary"
                expanded={showTypes} onPress={() => setShowTypes(!showTypes)} />
              {showTypes && typeChoices.map((type) => (
                <Button key={type} fitWords label={typeLabel(type)} variant="secondary" selected={value.caseType === type}
                  onPress={() => { draft.set({ caseType: type }); setShowTypes(false); }} />
              ))}
            </>
          ) : <Body muted>{typeChoices.length ? typeLabel(value.caseType) : copy.noTypes}</Body>}
          <Text style={[styles.label, { color: theme.foreground }]}>{copy.filing}</Text>
          {editable ? (['', 'informal', 'filed'] as const).map((status) => (
            <Button key={status} fitWords label={copy[status || 'unset']} variant="secondary" selected={value.filingStatus === status}
              onPress={() => draft.set({ filingStatus: status })} />
          )) : <Body muted>{copy[value.filingStatus || 'unset']}</Body>}
          <Body muted>{copy.deadlineHelp}</Body>
          {dateField('deadline', copy.deadline)}
          {updateText('remedy', copy.remedy, true)}
          {failed && <Body>{failed}</Body>}
          {feedback && <Body>{feedback}</Body>}
          <Button fitWords label={copy.submit} busy={busy} disabled={Boolean(uncertain || problem)}
            disabledReason={uncertain ? copy.uncertain : problem ?? undefined} onPress={() => void submit()} />
          {uncertain && (
            <>
              <Button fitWords variant="secondary" label={copy.refresh} busy={checking} onPress={() => void refresh()} />
              {checkError !== null && <Body>{caseActionError(copy, checkError)}</Body>}
              {recent && <Body>{recent.length ? copy.refreshed : copy.noRecent}</Body>}
              {recent?.map((item) => (
                <Button key={item.id} fitWords variant="secondary"
                  label={[copy.view, item.number ?? copy.noNumber, formatZoneInstant(parseDatabaseTimestamp(item.createdAt), language, viewerZone, regionalFormats)].filter(Boolean).join(' · ')}
                  onPress={() => view(item.id)} />
              ))}
              <Button fitWords variant="secondary" label={copy.retry} busy={checking}
                disabled={Boolean(problem)} disabledReason={problem ?? undefined} onPress={() => void submit(true)} />
            </>
          )}
          <Button fitWords variant="secondary" label={copy.discard} busy={busy || checking} onPress={askDiscard} />
        </>
      )}
    </Card>
  );
}

function IntakeField({ label, hint, value, editable, onChange, error, multiline = false }: {
  label: string; hint: string; value: string; editable: boolean; onChange(value: string): void; error?: string | null; multiline?: boolean;
}) {
  const theme = useTheme();
  return (
    <View style={styles.field}>
      <Text style={[styles.label, { color: theme.foreground }]}>{label}</Text>
      <Body muted>{hint}</Body>
      <TextInput accessibilityLabel={label} accessibilityHint={hint} value={value}
        editable={editable} onChangeText={onChange} multiline={multiline}
        keyboardAppearance={theme.appearance} selectionColor={theme.primary}
        style={[styles.input, multiline && styles.multiline, { borderColor: theme.border, color: theme.foreground }]} />
      {error && <Body>{error}</Body>}
    </View>
  );
}

const styles = StyleSheet.create({
  field: { gap: spacing.xs },
  label: { fontSize: 15, lineHeight: 20, ...typeface.controlStrong },
  input: { borderWidth: StyleSheet.hairlineWidth, borderRadius: radii.md, padding: spacing.sm, minHeight: minimumTouchTarget },
  multiline: { minHeight: minimumTouchTarget * 2, textAlignVertical: 'top' },
});
