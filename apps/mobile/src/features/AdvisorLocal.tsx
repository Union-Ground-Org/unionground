import { useFocusEffect, useRouter } from 'expo-router';
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { StyleSheet, View } from 'react-native';
import { Body, Button, Card, Heading, Notice, PressableCard, Screen, SearchField, StatusPill, type SearchFieldInput } from '../components/ui';
import { useBusinessWriter } from '../lib/useBusinessWriter';
import { useNativeUi } from '../lib/useNativeUi';
import { SavedWorkCheckFailed } from '../components/SavedWorkCheckFailed';
import { explicitLiveStaffHat } from '../lib/featureCatalog';
import { READ_DEADLINE_MS, withReadDeadline } from '../lib/readDeadline';
import { isAuthoritativeReadRefusal } from '../lib/readRefusal';
import {
  readRetainedDraft, resumeDraftReadsConfirmed, retainedDraftScopeIsActive, retireRetainedDraft,
  settleRetainedDraft, subscribeResumeDrafts, useRetainedDraftKey, writeRetainedDraft, type RetainedDraftEntry,
} from '../lib/resumeDraftHolder';
import type { NativeLanguage, NativeUiText } from '../lib/nativeUiCopy';
import { mobileScreenFormatter } from '../lib/organizationRegionalFormats';
import { configuredWorkloadCategories, STEWARD_WORKLOAD_CATEGORY_NAMES, type WorkloadConfiguration } from '../lib/stewardWorkload';
import { workloadPeriodNote } from '../lib/workloadPeriod';
import { loadNativeOrganizationWorkload } from '../services/unitSettings';
import { useApp } from '../state/AppProvider';
import { spacing } from '../theme/tokens';
import {
  advisorDesk, consumeAdvisorLinkVisit, emptyRoleDraft, hasConsumedAdvisorLinkVisit, isPendingAdvisorLinkVisit,
  markPendingAdvisorLinkVisit, markRefusalTold, MAX_QUERY, nextAdvisorLinkVisit, onRoleAnswered, orderLocalChapters, readLocalOverview, readRolePage,
  readUnits, refusalWasTold, roleNames, roleSurface, submitRole, verifyRoleDraft,
  type Access, type AdvisorRole, type AdvisorScope, type LocalOverview, type LocalOverviewChapter, type LocalOverviewVote, type LocalOverviewWorkload, type RoleDraft, type RoleKey,
} from './advisorAccess';

import { AssigningSteward, FormsWithoutStewardCard } from './FormsWithoutStewardCard';

const Sheet = lazy(async () => ({ default: (await import('../components/BottomSheet')).BottomSheet }));
type Named = { id: string; name: string };
const DAY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/u;

function formatCalendarDay(iso: string, language: NativeLanguage): string {
  const match = DAY_PATTERN.exec(iso);
  if (!match) return iso;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  if (Number.isNaN(date.getTime())) return iso;
  return mobileScreenFormatter(language === 'es' ? 'es-US' : 'en-US', {
    month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC',
  }).format(date);
}

const quorumOf = ({ votes, quorumTarget }: LocalOverviewVote) => (quorumTarget ? { votes, target: quorumTarget } : null);

function formatTurnout(t: NativeUiText, vote: LocalOverviewVote): string {
  const quorum = quorumOf(vote);
  return quorum ? t('{percent}% of quorum', { percent: Math.round((quorum.votes / quorum.target) * 100) }) : t('{votes} votes cast', { votes: vote.votes });
}

function chapterFacts(t: NativeUiText, chapter: LocalOverviewChapter): string {
  if (chapter.hidden) return t('Too few workers: figures hidden');
  const parts: string[] = [];
  if (chapter.memberCount !== null) parts.push(t('Workers: {count}', { count: chapter.memberCount }));
  if (chapter.score !== null) parts.push(t('Health score: {score}', { score: chapter.score }));
  if (chapter.latestVote) parts.push(t('Latest vote: {turnout}', { turnout: formatTurnout(t, chapter.latestVote) }));
  return parts.join(' · ');
}

function chapterMarks(t: NativeUiText, chapter: LocalOverviewChapter): Array<{ label: string; tone: 'danger' | 'ok' | 'neutral' }> {
  const marks: Array<{ label: string; tone: 'danger' | 'ok' | 'neutral' }> = [];
  if (chapter.hasOverdueCases === true) marks.push({ label: t('Has overdue issues'), tone: 'danger' });
  if (chapter.noSteward) marks.push({ label: t('No committee member'), tone: 'danger' });
  if (chapter.hasOverdueCases === null && !chapter.hidden) marks.push({ label: t("Couldn't check for overdue issues"), tone: 'neutral' });
  if (chapter.hasOverdueCases === false && !chapter.noSteward) marks.push({ label: t('No overdue issues'), tone: 'ok' });
  return marks;
}

const localStyles = StyleSheet.create({
  row: { gap: spacing.xs },
  marks: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
});

export function AdvisorChoice({ label, options, value, choose, busy }: {
  label: string; options: Named[]; value?: string; choose: (id: string) => void; busy?: boolean;
}) {
  const { t } = useNativeUi();
  const [open, setOpen] = useState(false);
  const opener = useRef<View>(null);
  const name = options.find(option => option.id === value)?.name;
  return <>
    <Button label={name ? label + ': ' + name : label} variant="secondary" focusRef={opener}
      disabled={busy} disabledReason={busy ? t('Wait for the current action to finish.') : undefined} onPress={() => setOpen(true)} />
    <Suspense fallback={<Body>{t('Loading')}</Body>}>
      <Sheet open={open} title={label} onClose={() => setOpen(false)} returnFocusRef={opener}>
        {options.map(option => <Button key={option.id} variant="secondary" label={option.name}
          selected={option.id === value} onPress={() => { setOpen(false); choose(option.id); }} />)}
      </Sheet>
    </Suspense>
  </>;
}

type LocalRead = { phase: 'loading' | 'ready' | 'error'; data: LocalOverview | null };

// #16328: Roles and Invite open on top of these pages, so a page
// that comes back into view is read again. What it says stays until then; a
// read that fails says so, never the old "No Steward" or "No overdue cases".
function useLocalOverview(chapterId: string | null, enabled: boolean) {
  const writer = useBusinessWriter();
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<LocalRead>({ phase: 'loading', data: null });
  const run = useRef(0);
  const read = useCallback(() => {
    if (!enabled) return;
    const mine = ++run.current;
    void readLocalOverview(writer, chapterId)
      .then((data) => { if (run.current === mine) setState({ phase: 'ready', data }); })
      .catch(() => { if (run.current === mine) setState({ phase: 'error', data: null }); });
  }, [writer, chapterId, enabled]);
  useEffect(() => {
    setState({ phase: 'loading', data: null });
    read();
    return () => { run.current += 1; };
  }, [read, attempt]);
  const latest = useRef(read);
  latest.current = read;
  // Only the focus a page is opened with is skipped. One mounted out of view,
  // after the app came back from the background, reads on its first focus.
  const opened = useRef(false);
  useFocusEffect(useCallback(() => { if (opened.current) latest.current(); }, []));
  useEffect(() => { opened.current = true; }, []);
  // And when a role change is answered after its page was left.
  useEffect(() => onRoleAnswered(() => latest.current()), []);
  return { ...state, attempt, retry: useCallback(() => setAttempt((value) => value + 1), []) };
}

export function AdvisorLocal({ organization }: { organization: string | null }) {
  const { t } = useNativeUi();
  const router = useRouter();
  const { retry, ...state } = useLocalOverview(null, Boolean(organization));
  const chapters = state.data ? orderLocalChapters(state.data.chapters) : [];
  return <Card>
    {organization ? <>
      <Heading level={2}>{t('Your organization')}</Heading>
      <Body muted>{t('Every campaign in the organization. Open one to see more. A campaign too small to show its workers, health score, turnout and overdue issues without identifying people keeps them hidden.')}</Body>
      {state.phase === 'loading' ? <Body muted>{t('Loading your organization…')}</Body> : null}
      {state.phase === 'error' ? <>
        <Notice accessibilityRole="alert">{t("We couldn't load your organization, so we couldn't check for overdue issues.")}</Notice>
        <Button label={t('Try again')} variant="secondary" onPress={retry} />
      </> : null}
      {state.phase === 'ready' ? <>
        {chapters.length === 0 ? <Body>{t('No campaigns to show.')}</Body> : chapters.map((chapter) => {
          const facts = chapterFacts(t, chapter);
          const marks = chapterMarks(t, chapter);
          const spoken = [chapter.name, facts, ...marks.map((mark) => mark.label)].filter(Boolean).join('. ');
          return <PressableCard key={chapter.id} accessibilityRole="button" accessibilityLabel={spoken}
            accessibilityHint={t('Opens this campaign.')}
            onPress={() => router.push(`/feature/advisor?source=chapter&chapter=${encodeURIComponent(chapter.id)}` as never)}>
            <View style={localStyles.row}>
              <Heading level={3}>{chapter.name}</Heading>
              {facts ? <Body muted>{facts}</Body> : null}
              {marks.length ? <View style={localStyles.marks}>
                {marks.map((mark) => <StatusPill key={mark.label} label={mark.label} tone={mark.tone} />)}
              </View> : null}
            </View>
          </PressableCard>;
        })}
        <Button label={t('Open Analytics')} variant="secondary" onPress={() => router.push('/feature/analytics' as never)} />
      </> : null}
    </> : null}
    <Button label={t('Roles in the organization')} variant="secondary" onPress={() => router.push('/feature/advisor?source=roles' as never)} />
    <Button label={t('Invite people')} variant="secondary" onPress={() => router.push('/feature/advisor?source=invite' as never)} />
  </Card>;
}

function workloadCategoryName(key: string, explicitName: string | undefined, language: NativeLanguage): string {
  if (explicitName) return explicitName;
  const known = STEWARD_WORKLOAD_CATEGORY_NAMES[key];
  return known ? known[language === 'es' ? 1 : 0] : key.replace(/_/gu, ' ');
}

function ChapterWorkloadCard({ workload, configuration }: { workload: LocalOverviewWorkload | null; configuration: WorkloadConfiguration }) {
  const { t, language } = useNativeUi();
  const adjusted = workload ? workloadPeriodNote(workload, language) : null;
  const serverRows = workload?.enoughData ? (workload.categories ?? []) : [];
  const configured = configuration ? configuredWorkloadCategories(configuration, language) : null;
  const categories = configured
    ? configured.flatMap(({ key, name }) => serverRows.filter((row) => row.key === key).map((row) => ({ ...row, name })))
    : serverRows;
  const tiles: Array<[string, string]> = [];
  if (workload?.enoughData && workload.tiles) {
    if (workload.tiles.pctFullTime != null) tiles.push([t('Full-time'), `${workload.tiles.pctFullTime}%`]);
    if (workload.tiles.pctPartTime != null) tiles.push([t('Part-time'), `${workload.tiles.pctPartTime}%`]);
    if (workload.tiles.avgOtHours != null) tiles.push([t('Overtime hours'), String(workload.tiles.avgOtHours)]);
  }
  return <Card>
    <Heading level={2}>{t('Collective workload')}</Heading>
    <Body muted>{workload?.enoughData && workload.period && workload.submittersBand
      ? t('Previous full quarter {period} · latest log per worker · {band} submitters', { period: workload.period, band: workload.submittersBand })
      : t('Anonymized quarterly averages from worker logs.')}</Body>
    {!workload ? <Body muted>{t("Workload stats couldn't be loaded right now — try again later.")}</Body> : null}
    {workload && !workload.enoughData ? <Body muted>{
      workload.locked || workload.reason === 'quarterly_survey_gate'
        ? t('Complete the quarterly survey to see collective workload figures.')
        : adjusted ?? (workload.reason === 'history_unavailable'
          ? t('Report history is unavailable while a new reporting period is established.')
          : t('Not enough submissions yet — stats unlock once at least {min} workers have logged.', { min: workload.minSubmitters ?? 25 }))
    }</Body> : null}
    {workload?.enoughData ? <>
      {categories.map((row) => <Body key={row.key}>{workloadCategoryName(row.key, row.name, language)}: {row.avg}</Body>)}
      {tiles.map(([label, value]) => <Body key={label}>{label}: {value}</Body>)}
    </> : null}
  </Card>;
}

export function AdvisorChapterScreen({ chapterId, ownChapterName }: { chapterId: string; ownChapterName: string | null }) {
  const { t, language } = useNativeUi();
  const router = useRouter();
  const { retry, attempt, ...state } = useLocalOverview(chapterId, true);
  const [configuration, setConfiguration] = useState<WorkloadConfiguration>(null);
  // #16328: the optional workload form read never delays or
  // fails the chapter page; it has its own read deadline and falls back to null.
  useEffect(() => {
    let alive = true;
    void withReadDeadline(loadNativeOrganizationWorkload())
      .then((form) => { if (alive) setConfiguration(form); })
      .catch(() => { if (alive) setConfiguration(null); });
    return () => { alive = false; };
  }, [attempt]);
  const chapter = state.data?.chapters.find((row) => row.id === chapterId) ?? null;
  const failed = state.phase === 'error' || (state.phase === 'ready' && !chapter);
  const query = encodeURIComponent(chapterId);
  const vote = chapter?.latestVote ?? null;
  const quorum = vote ? quorumOf(vote) : null;
  return <Screen>
    <Heading>{chapter?.name ?? t('Campaign of your organization')}</Heading>
    {chapter ? <Body muted>{t('This page covers one campaign. You do not join it, and your own campaign stays {chapter}.', { chapter: ownChapterName || '—' })}</Body> : null}
    <Button label={t('Back to your organization')} variant="secondary" onPress={() => {
      if (router.canGoBack()) router.back();
      else router.replace('/feature/advisor' as never);
    }} />
    {state.phase === 'loading' ? <Body muted>{t('Loading')}</Body> : null}
    {failed ? <>
      <Notice accessibilityRole="alert">{t("We couldn't load this campaign, so we couldn't check for overdue issues. Try again. If it still fails, the campaign may not be in your organization.")}</Notice>
      <Button label={t('Try again')} onPress={retry} />
    </> : null}
    {chapter ? <>
      <Card>
        <Heading level={2}>{t('Figures of this campaign')}</Heading>
        {chapter.hidden ? <Body>{t('This campaign has too few workers to show its workers, health score, turnout and overdue issues without identifying people.')}</Body> : <>
          <Body>{t('Workers')}: {chapter.memberCount ?? '—'}</Body>
          <Body>{t('Health score')}: {chapter.score ?? '—'}</Body>
          <Body muted>{chapter.measuredOn ? t('Measured {date}', { date: formatCalendarDay(chapter.measuredOn, language) }) : t('Not measured yet')}</Body>
          <Body>{t('Latest vote turnout')}: {vote ? formatTurnout(t, vote) : '—'}</Body>
          {!vote ? <Body muted>{t('No closed vote yet')}</Body> : null}
          {quorum ? <Body muted>{t(quorum.votes >= quorum.target ? 'Quorum reached: {votes} votes, {target} needed' : '{votes} of {target} votes needed for quorum', { votes: quorum.votes, target: quorum.target })}</Body> : null}
          {vote?.closedOn ? <Body muted>{t('Closed {date}', { date: formatCalendarDay(vote.closedOn, language) })}</Body> : null}
          {vote?.wholeUnion ? <Body muted>{t('A vote of the whole organization, not of this campaign alone')}</Body> : null}
        </>}
        <Button label={t('Roles in this campaign')} variant="secondary" onPress={() => router.push(`/feature/advisor?source=roles&chapter=${query}&visit=${nextAdvisorLinkVisit()}` as never)} />
        <Button label={t('Invite people to this campaign')} variant="secondary" onPress={() => router.push(`/feature/advisor?source=invite&chapter=${query}&visit=${nextAdvisorLinkVisit()}` as never)} />
      </Card>
      <Card>
        <Heading level={2}>{t('At-risk signals')}</Heading>
        <Body muted>{t('Live flags from issues and coverage.')}</Body>
        {!chapter.hidden && !chapter.noSteward && chapter.hasOverdueCases === false ? <Body>{t('No risk flags right now.')}</Body> : null}
        {chapter.hidden ? <>
          <Heading level={3}>{t('Overdue issues')}</Heading>
          <Body muted>{t('Too few workers: figures hidden')}</Body>
        </> : chapter.hasOverdueCases === null ? <Body>{t("We couldn't check for overdue issues.")}</Body>
          : chapter.hasOverdueCases ? <>
            <Heading level={3}>{t('Overdue issues')}</Heading>
            <Body>{chapter.noSteward ? t('This campaign has overdue issues.')
              : `${t('This campaign has overdue issues.')} ${t('Their committee members and the campaign lead follow them up in Issue work.')}`}</Body>
          </> : <>
            <Heading level={3}>{t('No overdue issues')}</Heading>
            <Body muted>{t('Every open issue is within its deadline.')}</Body>
          </>}
        {chapter.noSteward ? <>
          <Heading level={3}>{t('No committee members assigned')}</Heading>
          <Body>{t('No committee members granted yet — workers have nobody assigned to them.')}</Body>
        </> : <>
          <Heading level={3}>{t('Committee members in place')}</Heading>
          <Body muted>{t('Workers have a committee member to turn to. This does not count issues that wait for one.')}</Body>
        </>}
      </Card>
      <ChapterWorkloadCard workload={state.data?.workload ?? null} configuration={configuration} />
    </> : null}
  </Screen>;
}

export function AdvisorUnit({ chapter, unit, choose, busy, give }: {
  chapter: string; unit?: string; choose: (id: string) => void; busy: boolean; give?: () => void;
}) {
  const { t } = useNativeUi();
  const writer = useBusinessWriter();
  const [revision, retry] = useState(0);
  const [units, setUnits] = useState<Named[] | 'failed' | null>(null);
  useEffect(() => {
    let current = true;
    setUnits(null);
    void readUnits(writer, chapter).then(list => { if (current) setUnits(list); })
      .catch(() => { if (current) setUnits('failed'); });
    return () => { current = false; };
  }, [writer, chapter, revision]);
  useEffect(() => {
    if (give && unit && Array.isArray(units) && !units.some(row => row.id === unit)) choose('');
  }, [give, unit, units, choose]);
  if (!units) return <Body>{t('Loading')}</Body>;
  if (units === 'failed') return <>
    <Notice>{t('Could not load the campaign units.')}</Notice>
    <Button label={t('Try again')} variant="secondary" onPress={() => retry(n => n + 1)} />
  </>;
  if (!units.length) return <Body>{t('This campaign needs a unit before you can choose committee member. Ask an Admin to add one.')}</Body>;
  const valid = units.some(row => row.id === unit);
  return <>
    <AdvisorChoice label={t('Unit')} options={units} value={unit} choose={choose} busy={busy} />
    {give ? <Button label={t('Give role')} disabled={!valid} disabledReason={t('Choose one unit in this campaign for the committee member.')}
      onPress={() => { if (valid) give(); }} /> : null}
  </>;
}

export function AdvisorRoles({ scope, initialChapter, initialChapterVisit }: { scope: AdvisorScope; initialChapter?: string | null; initialChapterVisit?: string | null }) {
  const app = useApp();
  const { t } = useNativeUi();
  const key = useRetainedDraftKey(app, roleSurface, JSON.stringify([scope.organizationWide, scope.chapterId]), 'organization');
  if (!key || !retainedDraftScopeIsActive(key) || !resumeDraftReadsConfirmed(app) || app.locked || app.privacyCovered
    || app.sessionRestricted || app.sessionRestrictionPending || app.assuranceUnavailable
    || explicitLiveStaffHat(app.authorizedRoles) !== 'advisor') {
    return <Screen>{app.refreshing ? <Body>{t('Loading')}</Body> : <SavedWorkCheckFailed />}</Screen>;
  }
  return <RoleDesk key={key.id} scope={scope} draftKey={key} initialChapter={initialChapter} initialChapterVisit={initialChapterVisit} />;
}

type SettledCrossChapterOutcome =
  | { kind: 'confirmed'; role: AdvisorRole; removing: boolean; memberName: string; chapterName: string }
  | { kind: 'refused'; refusal: NonNullable<RoleDraft['refusal']>; chapterName: string };

function RoleDesk({ scope, draftKey, initialChapter, initialChapterVisit }: { scope: AdvisorScope; draftKey: RoleKey; initialChapter?: string | null; initialChapterVisit?: string | null }) {
  const { t } = useNativeUi();
  const writer = useBusinessWriter();
  const [chapters, setChapters] = useState<Named[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [revision, retry] = useState(0);
  const { organizationWide, chapterId } = scope;
  // #16151: a new object for each press on a chapter without a Steward.
  const [assign, setAssign] = useState<{ chapter: string } | null>(null);
  const assigned = useCallback(() => setAssign(null), []);
  const [settledOutcome, setSettledOutcome] = useState<SettledCrossChapterOutcome | null>(null);
  const entry = useSyncExternalStore(subscribeResumeDrafts, () => readRetainedDraft(draftKey), () => null);
  const visitKey = initialChapter && organizationWide
    ? `${draftKey.id}::roles::${initialChapter}::${initialChapterVisit ?? ''}`
    : null;
  // #16328: seed
  // initialChapter once per navigation
  // visit (tracked outside component state so foreground remounts and lower
  // stacked screens never re-seed, while a new tap on the same chapter link
  // gets a fresh visit token). Any write already in flight at open stays shown
  // with its chapter label until it settles, lifting either its confirmed
  // receipt or its refusal into a notice before switching to initialChapter.
  const leaveDraft = useCallback((saved: RetainedDraftEntry<RoleDraft>, list: Named[]) => {
    const refusal = saved.value.refusal;
    // A refusal nobody has read yet is told beside the chapter it was for.
    if (refusal && !refusalWasTold(saved)) setSettledOutcome({ kind: 'refused', refusal, chapterName: list.find(row => row.id === saved.value.chapter)?.name ?? '' });
    retireRetainedDraft(draftKey);
  }, [draftKey]);
  const refreshChapters = useCallback(async (current: () => boolean) => {
    const api = await import('../services/chapterInvitations');
    const raw = await api.loadChapterInvitations(writer);
    if (!current()) return false;
    const list = advisorDesk(raw, { organizationWide, chapterId }).chapters;
    const saved = readRetainedDraft(draftKey);
    const lost = saved && !list.some(row => row.id === saved.value.chapter);
    const initialMatch = initialChapter && organizationWide && visitKey && !hasConsumedAdvisorLinkVisit(visitKey)
      ? list.find(row => row.id === initialChapter)
      : undefined;
    let left = false;
    if (initialMatch && visitKey) {
      if (saved && saved.value.chapter !== initialMatch.id && (saved.value.started !== undefined || saved.pending)) {
        markPendingAdvisorLinkVisit(visitKey);
      } else {
        consumeAdvisorLinkVisit(visitKey);
        if (saved && saved.value.chapter !== initialMatch.id) left = true;
      }
    }
    setChapters(list);
    if (saved && (lost || left)) leaveDraft(saved, list);
    return !lost;
  }, [writer, organizationWide, chapterId, draftKey, initialChapter, visitKey, leaveDraft]);
  useLayoutEffect(() => {
    if (!initialChapter || !organizationWide || !visitKey || hasConsumedAdvisorLinkVisit(visitKey)) return;
    const match = chapters?.find(row => row.id === initialChapter);
    if (chapters && !match) return;
    const saved = readRetainedDraft(draftKey);
    const elsewhere = saved && saved.value.chapter !== initialChapter ? saved : null;
    if (elsewhere && (elsewhere.value.started !== undefined || elsewhere.pending)) {
      markPendingAdvisorLinkVisit(visitKey);
      return;
    }
    if (!chapters) return;
    consumeAdvisorLinkVisit(visitKey);
    if (elsewhere) leaveDraft(elsewhere, chapters);
  }, [initialChapter, organizationWide, chapters, draftKey, entry, visitKey, leaveDraft]);
  const revoke = useCallback(() => {
    setChapters(null);
    setFailed(true);
    retireRetainedDraft(draftKey);
  }, [draftKey]);
  useEffect(() => {
    let current = true;
    setFailed(false);
    void refreshChapters(() => current).catch((error: unknown) => {
      if (!current) return;
      if (isAuthoritativeReadRefusal(error)) revoke();
      else setFailed(true);
    });
    return () => { current = false; };
  }, [refreshChapters, revoke, revision]);
  const draft = entry?.value ?? emptyRoleDraft;
  const preferred = initialChapter && organizationWide ? chapters?.find(row => row.id === initialChapter) : undefined;
  const chapter = chapters?.find(row => row.id === draft.chapter) ?? preferred ?? chapters?.[0];
  const onSettled = useCallback((outcome: { role: AdvisorRole; removing: boolean; memberName: string; chapterName: string }) => {
    if (visitKey && isPendingAdvisorLinkVisit(visitKey)) setSettledOutcome({ kind: 'confirmed', ...outcome });
  }, [visitKey]);
  // Drawn with the person and the chapter; said without them.
  const settledAloud = !settledOutcome ? '' : settledOutcome.kind === 'confirmed'
    ? t(settledOutcome.removing ? 'Removed {role} from {name}.' : 'Gave {role} to {name}.', { role: t(roleNames[settledOutcome.role]), name: t('this person') })
    : t(settledOutcome.refusal);
  function edit(patch: Partial<RoleDraft>) {
    if (!chapter || draft.started !== undefined || readRetainedDraft(draftKey) !== entry) return;
    setSettledOutcome(null);
    writeRetainedDraft(draftKey, { ...draft, chapter: chapter.id, refusal: undefined, ...patch });
  }
  return <Screen>
    <Heading>{t('Roles in the organization')}</Heading>
    <Body>{t('You can give or remove committee member, campaign lead and Advisor. Only an Admin can give Admin, campaign chair or an office.')}</Body>
    {failed ? <>
      <Notice>{t('Could not load the campaigns you manage.')}</Notice>
      <Button label={t('Try again')} onPress={() => retry(n => n + 1)} />
    </> : !chapters ? <Body>{t('Loading')}</Body> : !chapter ? <Body>{t('No campaigns to show.')}</Body> : <>
      {draft.started !== undefined && preferred && chapter.id !== preferred.id
        ? <Notice spoken={t('The campaign you opened will be shown after the pending role change finishes.')}>{t('Campaign: {chapter}', { chapter: chapter.name })}</Notice> : null}
      {settledOutcome ? <Notice spoken={settledOutcome.chapterName === chapter.name ? settledAloud : t('In the previous campaign: {outcome}', { outcome: settledAloud })}>{settledOutcome.kind === 'confirmed'
        ? `${t(settledOutcome.removing ? 'Removed {role} from {name}.' : 'Gave {role} to {name}.', { role: t(roleNames[settledOutcome.role]), name: settledOutcome.memberName })} ${t('Campaign: {chapter}', { chapter: settledOutcome.chapterName })}`
        : [t(settledOutcome.refusal), settledOutcome.chapterName && t('Campaign: {chapter}', { chapter: settledOutcome.chapterName })].filter(Boolean).join(' ')}</Notice> : null}
      {draft.started === undefined ? <FormsWithoutStewardCard chapters={chapters} revision={draft.search}
        choose={id => { edit({ ...emptyRoleDraft, chapter: id, role: undefined }); setAssign({ chapter: id }); }} /> : null}
      {chapters.length > 1 ? <AdvisorChoice label={t('Campaign')} value={chapter.id} options={chapters}
        busy={draft.started !== undefined} choose={id => { edit({ ...emptyRoleDraft, chapter: id, role: undefined }); setAssign(null); }} /> : <Body>{chapter.name}</Body>}
      <ChapterRoles key={chapter.id} chapter={chapter.id} assign={assign?.chapter === chapter.id ? assign : null} assigned={assigned} onSettled={onSettled} chapterName={chapter.name} draftKey={draftKey} entry={entry} edit={edit}
        refreshChapters={refreshChapters} revoke={revoke} />
    </>}
  </Screen>;
}

function ChapterRoles({ chapter, chapterName, assign, assigned, onSettled, draftKey, entry, edit, refreshChapters, revoke }: {
  chapter: string; chapterName: string; assign: object | null; assigned: () => void;
  onSettled: (outcome: { role: AdvisorRole; removing: boolean; memberName: string; chapterName: string }) => void;
  draftKey: RoleKey; entry: RetainedDraftEntry<RoleDraft> | null; edit: (patch: Partial<RoleDraft>) => void;
  refreshChapters: (current: () => boolean) => Promise<boolean>; revoke: () => void;
}) {
  const { t } = useNativeUi();
  const { session } = useApp();
  const self = session?.user.id;
  const writer = useBusinessWriter();
  const draft = entry?.value ?? emptyRoleDraft;
  const { name, search, person, role, unit, started, refusal } = draft;
  const [result, setResult] = useState<{ search: RoleDraft['search']; access: Access } | null>(null);
  const access = result?.search === search ? result.access : null;
  const [failed, setFailed] = useState(false);
  const [revision, retry] = useState(0);
  const [receipt, setReceipt] = useState<{ role: AdvisorRole; removing: boolean } | null>(null);
  const [expired, setExpired] = useState(() => started !== undefined && Date.now() >= started + READ_DEADLINE_MS ? started : undefined);
  const waiting = entry?.pending === true && started !== expired;
  const uncertain = started !== undefined && !waiting;
  useEffect(() => {
    if (!waiting || started === undefined) return;
    const timer = setTimeout(() => setExpired(started), Math.max(0, started + READ_DEADLINE_MS - Date.now()));
    return () => clearTimeout(timer);
  }, [waiting, started]);

  useEffect(() => {
    if (waiting) return;
    let current = true;
    setFailed(false);
    setResult(null);
    const ticket = readRetainedDraft(draftKey);
    const pending = ticket?.value.started !== undefined ? ticket : null;
    const active = () => current && retainedDraftScopeIsActive(draftKey)
      && (!pending || readRetainedDraft(draftKey) === pending);
    async function load() {
      if (pending && !await refreshChapters(active)) return null;
      if (!active()) return null;
      return readRolePage(writer, chapter, search, pending?.value ?? null, active);
    }
    void withReadDeadline(load()).then(page => {
      if (!page || !active()) return;
      const next = page.access;
      const held = readRetainedDraft(draftKey);
      if (held && held.value.search !== search) return;
      if (held) {
        const value = held.value;
        const { member, matches, chosen } = verifyRoleDraft(value, next, self);
        if (value.started !== undefined && matches && value.role) {
          setReceipt({ role: value.role, removing: Boolean(value.removing) });
          onSettled({ role: value.role, removing: Boolean(value.removing), memberName: member?.name ?? '', chapterName });
          if (value.role === 'steward' && !value.removing) assigned();
          settleRetainedDraft(held, { ...value, search: page.search, role: undefined, unit: '', started: undefined });
          setResult(page);
          return;
        } else if (value.started === undefined && ((!member && value.person) || (value.role && !chosen))) {
          settleRetainedDraft(held, { ...value, person: member?.id ?? '', role: undefined, unit: '' });
        }
      }
      setResult({ search, access: next });
    }).catch((error: unknown) => {
      if (!active()) return;
      current = false;
      if (isAuthoritativeReadRefusal(error)) revoke();
      else setFailed(true);
    });
    return () => { current = false; };
  }, [chapter, chapterName, draftKey, search, writer, revision, self, waiting, refreshChapters, revoke, assigned, onSettled]);

  const refusalShown = Boolean(refusal && access && !waiting && !failed);
  useEffect(() => { if (refusalShown && entry) markRefusalTold(entry); }, [refusalShown, entry]);

  function selectMember(id: string) {
    setReceipt(null);
    edit({ person: id, role: undefined, unit: '' });
  }
  function find(query: string, page: number) {
    setReceipt(null);
    edit({ person: '', role: undefined, unit: '', search: { query, page } });
  }
  // #16151: "Assign a Steward" leads to the member search, once it is there.
  const memberSearch = useRef<SearchFieldInput | null>(null);
  const led = useRef<object | null>(null);
  const searchShown = access !== null && !uncertain;
  useEffect(() => {
    if (!assign || !searchShown || led.current === assign) return;
    led.current = assign;
    memberSearch.current?.focus();
  }, [assign, searchShown]);
  const members = access?.members.filter(row => row.id !== self) ?? [];
  const member = members.find(row => row.id === person);
  const grant = access?.grants.find(row => row.userId === person && row.role === role);
  const limit = t('Enter up to {max} characters.', { max: MAX_QUERY });
  function save() {
    if (entry && access && verifyRoleDraft(draft, access, self).chosen) void submitRole(writer, entry);
  }
  if (waiting) return <Body>{t('Loading')}</Body>;
  return <>
    {uncertain ? <>
      <Notice>{t('The change could not be confirmed. Check the current roles before trying again.')}</Notice>
      <Button label={t('Check again')} variant="secondary" onPress={() => retry(n => n + 1)} />
    </> : null}
    {failed ? <>
      <Notice>{t('Could not load campaign roles. Check your access and two-step sign-in, then try again.')}</Notice>
      {!uncertain ? <Button label={t('Try again')} onPress={() => retry(n => n + 1)} /> : null}
    </> : !access ? <Body>{t('Loading')}</Body> : <>
      {!uncertain ? <Card>
        <Heading level={2}>{t('Find a worker')}</Heading>
        <AssigningSteward chapter={assign ? chapterName : undefined} />
        <Body muted>{limit}</Body>
        <SearchField inputRef={memberSearch} value={name} onChangeText={text => edit({ name: text })} accessibilityLabel={t('Worker name')} placeholder={t('Worker name')} />
        <Button label={t('Find workers')} variant="secondary" disabled={name.trim().length > MAX_QUERY}
          disabledReason={limit} onPress={() => find(name.trim(), 0)} />
        {/* A search answers on the page: the people it found, each one press away. */}
        {!members.length ? <Body>{t('No other workers on this page.')}</Body>
          : search.query ? <>
            <Body accessibilityRole="header">{t('Workers whose name matches “{query}”', { query: search.query })}</Body>
            {members.map(row => <Button key={row.id} variant="secondary" fitWords label={row.name} selected={row.id === person} onPress={() => selectMember(row.id)} />)}
          </> : <AdvisorChoice label={t('Worker')} options={members} value={person} choose={selectMember} />}
        {search.page > 0 ? <Button label={t('Previous workers')} variant="secondary" onPress={() => find(search.query, search.page - 1)} /> : null}
        {access.hasMoreMembers ? <Button label={t('Next workers')} variant="secondary" onPress={() => find(search.query, search.page + 1)} /> : null}
      </Card> : null}
      {member ? <Card>
        <Heading level={2}>{member.name}</Heading>
        {access.grants.filter(row => row.userId === person).map(row =>
          <Body key={row.role}>{t(roleNames[row.role])}{row.scopeName ? ' · ' + row.scopeName : ''}</Body>)}
        {!uncertain ? <>
          {access.grantableRoles.length ? <AdvisorChoice label={t('Role')} value={role}
            options={access.grantableRoles.map(id => ({ id, name: t(roleNames[id]) }))}
            choose={id => {
              setReceipt(null);
              edit({ role: access.grantableRoles.find(item => item === id), unit: '',
                removing: access.grants.some(row => row.userId === person && row.role === id) });
            }} />
            : <Body>{t('You cannot change roles in this campaign.')}</Body>}
          {role && access.grantableRoles.includes(role) ? grant?.organizationGrantBacked
            ? <Body>{t('Ask an Admin to change this organization committee role.')}</Body>
            : role === 'steward' && !grant
              ? <AdvisorUnit chapter={chapter} unit={unit} choose={id => edit({ unit: id })} busy={false} give={save} />
              : <Button label={t(grant ? 'Remove role' : 'Give role')} variant={grant ? 'destructive' : 'primary'} onPress={save} /> : null}
          {receipt ? <Notice tone="good" spoken={t(receipt.removing ? 'Removed {role} from {name}.' : 'Gave {role} to {name}.',
            { role: t(roleNames[receipt.role]), name: t('this person') })}>{t(receipt.removing ? 'Removed {role} from {name}.' : 'Gave {role} to {name}.',
            { role: t(roleNames[receipt.role]), name: member.name })}</Notice> : null}
        </> : null}
      </Card> : null}
      {refusal ? <Notice>{t(refusal)}</Notice> : null}
    </>}
  </>;
}
