import { useIsFocused } from 'expo-router';
import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import { AppState, View } from 'react-native';
import { dayCheckWords } from '../../../../src/lib/i18n/caseDayCheck.js';
import { formatZoneInstant } from '../../../../src/lib/zoneTime.js';
import { Body, Button, ButtonRow, Card, Heading } from '../components/ui';
import { parseDatabaseTimestamp } from '../lib/evidenceTimestamp';
import { memberCaseLabels } from '../lib/caseStepLabels';
import { mobileScreenFormatter } from '../lib/organizationRegionalFormats';
import { useOrganizationCaseTypes } from '../services/organizationCaseTypes';
import { pulseObject, pulseRows, pulseText } from '../lib/pulseCatalog';
import { withReadDeadline } from '../lib/readDeadline';
import { useBusinessWriter } from '../lib/useBusinessWriter';
import { useNativeUi } from '../lib/useNativeUi';
import { useSessionViewerTimeZone } from '../lib/useSessionViewerTimeZone';
import { businessRpc } from '../services/businessWriters';
import type { MobileSessionWriter } from '../services/supabase';
import { useApp } from '../state/AppProvider';
import { typeface } from '../theme/typeface';

// #14656: this card is the phone's Needs exec attention. Its
// overdue cases come from get_vp_overview, which sends each case's reference,
// step and deadline and the full overdue count, never a member name or case
// title; President reviews name each case by its reference and step only.
// attentionQueue is every overdue case, the ones not reviewed yet first; a
// database without it sends only the six earliest deadlines (#15823).
type Overdue = { total: number; whole: boolean; rows: { id: string; reference: string; step: string; deadline: string; checkDay: boolean; reviewed: boolean }[] };

// The website's review history shows six rows a page (workspaceListWindow).
const PAGE_SIZE = 6;
const ROLE_UNCONFIRMED = 'Your campaign chair role could not be confirmed.';
const SCOPE_UNCONFIRMED = 'Your selected campaign could not be confirmed.';
const HISTORY_UNAVAILABLE = 'Campaign chair reviews could not be loaded.';
type Failure = typeof ROLE_UNCONFIRMED | typeof SCOPE_UNCONFIRMED | typeof HISTORY_UNAVAILABLE;

// Where the person was in the list, kept while the privacy cover hides it
// (iOS reports 'inactive' for Notification Center and Control Center, and the
// provider raises the cover then). No rows are kept: the list read applies
// current case and reviewer access and per-case topic visibility, which can
// change while the phone is covered, so every return reads the list again
// and only the page is restored, for the same person, organization, chapter
// and selection revision. A background, a scope change or a failed check
// drops it.
type RetainedReviews = { key: string; revision: string; page: number };

class ReviewScopeError extends Error {
  constructor(readonly failure: Failure) { super(failure); }
}

const sameText = (text: string) => text;

// chapterText applies the organization's own chapter term to English copy.
export function PresidentReviewHistory({ chapterText = sameText }: { chapterText?: (text: string) => string }) {
  const { chapterMemberships, organizationID, mode, session, sessionRestricted, privacyCovered, assuranceUnavailable } = useApp();
  const { t } = useNativeUi();
  const focused = useIsFocused();
  const chapterID = chapterMemberships.find((entry) => entry.selected && entry.organizationID === organizationID)?.chapterID;
  // This component stays mounted under the cover; the list below it does not.
  const retained = useRef<RetainedReviews | null>(null);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'background') retained.current = null;
    });
    return () => { subscription.remove(); };
  }, []);
  if (!focused || mode !== 'authenticated' || !session || sessionRestricted || privacyCovered || assuranceUnavailable) return null;
  const scopeKey = JSON.stringify([session.user.id, organizationID, chapterID]);
  return <Card>
    <Heading level={2}>{t('Needs exec attention')}</Heading>
    {chapterID && organizationID
      ? <Reviews key={scopeKey} scopeKey={scopeKey} retained={retained} chapterID={chapterID} organizationID={organizationID} chapterText={chapterText} />
      : <Body muted>{chapterText(t('Choose a campaign to see its issue reviews.'))}</Body>}
  </Card>;
}

// list_vp_case_reviews admits any staff role and returns the reviews of the
// server-side selected workspace (private.current_member_chapter, #8311); its
// rows carry no chapter. So the phone confirms, on both sides of the read,
// that the person is still a President of this organization, that the
// server's selection is still this chapter, and that the selection was not
// changed and changed back in between: switch_my_chapter stamps the chosen
// chapter's lastSelectedAt every time, so an A to B to A switch moves it
// (from null too, for a membership that was granted and never switched to).
// Any difference discards the read.
async function verifyReviewScope(writer: MobileSessionWriter, organizationID: string, chapterID: string, signal: AbortSignal): Promise<string> {
  const [scope, memberships] = await Promise.all([
    businessRpc(writer, 'get_my_mobile_staff_scope', {}, signal),
    businessRpc(writer, 'get_my_chapter_memberships', {}, signal),
  ]);
  const staff = pulseObject(scope);
  const roles = [staff.roles, staff.chapterRoles].flatMap((value) => Array.isArray(value) ? value : []);
  if (staff.staffAuthorized !== true || staff.organizationId !== organizationID || !roles.includes('vp')) {
    throw new ReviewScopeError(ROLE_UNCONFIRMED);
  }
  const selected = pulseRows(memberships).find((entry) => entry.selected === true);
  if (!selected || selected.chapterId !== chapterID || selected.organizationId !== organizationID) {
    throw new ReviewScopeError(SCOPE_UNCONFIRMED);
  }
  // A membership granted without a switch has no stamp yet (null). The read is
  // kept only when the revision, null included, is the same on both sides; a
  // switch to this chapter always stamps it.
  return pulseText(selected.lastSelectedAt);
}

function Reviews({ scopeKey, retained, chapterID, organizationID, chapterText }: {
  scopeKey: string; retained: MutableRefObject<RetainedReviews | null>;
  chapterID: string; organizationID: string; chapterText: (text: string) => string;
}) {
  const { catalogLabel, language, locale, regionalFormats, t } = useNativeUi();
  const caseTypes = useOrganizationCaseTypes(useApp());
  const writer = useBusinessWriter();
  const [rows, setRows] = useState<Record<string, unknown>[] | null>(null);
  // null while loading; 'failed' when the overview read failed on its own.
  const [overdue, setOverdue] = useState<Overdue | 'failed' | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [page, setPage] = useState(0);
  const [overduePage, setOverduePage] = useState(0);
  const [attempt, retry] = useState(0);
  // The viewer's own clock: their unit's zone when they belong to one unit of
  // this chapter, else the chapter's, else the organization's; the app's held
  // zone (never UTC) while the read is pending or failed.
  const zone: string = useSessionViewerTimeZone(attempt).viewerZone;
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const load = async () => {
      const before = await verifyReviewScope(writer, organizationID, chapterID, signal);
      if (signal.aborted) return { rows: [], page: 0, revision: before, overdue: null };
      // The saved page is only read here. It changes only when fresh rows are
      // published below, so an interrupted read leaves it for the next one.
      const kept = retained.current;
      // Both reads use the server-side selected chapter, so one pair of scope
      // checks covers them. A failed overview read fails only its own block.
      const [payload, overview] = await Promise.all([
        businessRpc(writer, 'list_vp_case_reviews', {}, signal),
        businessRpc(writer, 'get_vp_overview', {}, signal).then(overdueFrom, (): 'failed' => 'failed'),
      ]);
      if (signal.aborted) return { rows: [], page: 0, revision: before, overdue: null };
      const after = await verifyReviewScope(writer, organizationID, chapterID, signal);
      if (after !== before) throw new ReviewScopeError(SCOPE_UNCONFIRMED);
      if (!Array.isArray(payload)) throw new ReviewScopeError(HISTORY_UNAVAILABLE);
      const fresh = pulseRows(payload).filter((row) => pulseText(row.caseId));
      // Back from an inactive-only interruption with the same scope and
      // revision: the fresh rows open on the page the person was reading.
      const page = kept && kept.key === scopeKey && kept.revision === before ? kept.page : 0;
      return { rows: fresh, page, revision: before, overdue: overview };
    };
    if (AppState.currentState === 'active') {
      void withReadDeadline(load()).then((result) => {
        if (signal.aborted) return;
        // Published together with the rows, so a superseded read changes neither.
        retained.current = { key: scopeKey, revision: result.revision, page: result.page };
        setRows(result.rows);
        setOverdue(result.overdue);
        setPage(result.page);
      }).catch((error: unknown) => {
        if (signal.aborted) return;
        controller.abort();
        retained.current = null;
        setRows(null);
        setOverdue(null);
        setFailure(error instanceof ReviewScopeError ? error.failure : HISTORY_UNAVAILABLE);
      });
    }
    // Only a real return from the background reads again. An 'active' event
    // while the app is already active (iOS can send more than one) keeps the
    // read in flight instead of aborting it for another. 'inactive' (iOS
    // Notification Center, Control Center, the app switcher) is not leaving:
    // the list stays on screen.
    let backgrounded = AppState.currentState !== 'active';
    const listener = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        if (!backgrounded) return;
        backgrounded = false;
        controller.abort();
        setFailure(null);
        retry((value) => value + 1);
      } else if (state === 'background') {
        backgrounded = true;
        retained.current = null;
        controller.abort();
        setRows(null);
        setOverdue(null);
      }
    });
    return () => { controller.abort(); listener.remove(); };
  }, [attempt, chapterID, organizationID, retained, scopeKey, writer]);

  // The page the person is reading, for the return from an interruption. It
  // is recorded only while rows are shown, so a remount does not reset it,
  // and as the page actually shown: clamped to a shorter list, 0 when empty.
  useEffect(() => {
    if (rows === null || retained.current?.key !== scopeKey) return;
    retained.current.page = rows.length ? Math.min(page, Math.ceil(rows.length / PAGE_SIZE) - 1) : 0;
  }, [page, rows, retained, scopeKey]);

  if (failure) return <>
    <Body accessibilityRole="alert">{chapterText(t(failure))}</Body>
    <Button variant="secondary" label={t('Try again')} onPress={() => { setFailure(null); retry((value) => value + 1); }} />
  </>;
  if (rows === null) return <View accessibilityLiveRegion="polite"><Body muted>{t('Loading issue reviews…')}</Body></View>;
  // Known stages are translated; an organization's own step name (such as
  // "Open") is shown as stored, as on the case list.
  const stepLabel = (step: unknown) => memberCaseLabels({ caseType: '', step: pulseText(step) }, catalogLabel, { catalog: caseTypes, language }).step;
  const dueDay = (day: string) => {
    const date = /^\d{4}-\d{2}-\d{2}$/.test(day) ? new Date(`${day}T12:00:00Z`) : null;
    if (!date || !Number.isFinite(date.getTime())) return t('Date unavailable');
    return mobileScreenFormatter(locale, { year: 'numeric', day: 'numeric', month: 'short', timeZone: 'UTC' }, regionalFormats).format(date);
  };
  const listed = overdue && overdue !== 'failed' ? overdue : null;
  const overduePages = Math.max(1, Math.ceil((listed?.rows.length ?? 0) / PAGE_SIZE));
  const overdueShown = Math.min(overduePage, overduePages - 1);
  const toReview = listed?.rows.filter((row) => !row.reviewed).length ?? 0;
  // The database that sends the whole list also counts a case whose open step
  // is overdue; one without it looks only at the case's own date (#15888).
  const stepsNotCounted = listed?.whole ? null : <Body muted>{t('Deadlines of single steps are not counted here yet.')}</Body>;
  const overdueBlock = <View>
    <Heading level={3}>{t('Overdue issues')}</Heading>
    {overdue === 'failed' ? <>
      <Body accessibilityRole="alert">{t('Overdue issues could not be loaded.')}</Body>
      <Button variant="secondary" label={t('Try again')} onPress={() => { setOverdue(null); setRows(null); retry((value) => value + 1); }} />
    </> : overdue === null || overdue.total === 0 ? <>
      <Body muted>{overdue?.whole ? t('No overdue issues to show.') : t('No issue is past its own date.')}</Body>
      {stepsNotCounted}
    </> : <>
      <Body>{t('Issues past deadline: {count}', { count: overdue.total })}</Body>
      {stepsNotCounted}
      {overdue.total > overdue.rows.length ? <Body muted>{t('Only the issues with the earliest deadlines are listed here.')}</Body> : null}
      {overdue.whole ? <Body muted>{toReview ? t('Not reviewed yet: {count}. They are listed first.', { count: toReview }) : t('Every issue past its deadline has been reviewed.')}</Body> : null}
      {overdue.rows.slice(overdueShown * PAGE_SIZE, (overdueShown + 1) * PAGE_SIZE).map((row) => <View key={row.id}>
        <Body>{t('Issue reference {reference}', { reference: row.reference })}</Body>
        <Body muted>{[t('Was due {date}', { date: dueDay(row.deadline) }), stepLabel(row.step), row.reviewed ? t('Reviewed') : ''].filter(Boolean).join(' · ')}</Body>
        {row.checkDay ? <Body style={typeface.controlStrong}>{dayCheckWords(language).check}</Body> : null}
        <Body muted>{t('For the issue’s details, ask its campaign lead or the committee member assigned to it.')}</Body>
      </View>)}
      {overduePages > 1 ? <View>
        <View accessibilityLiveRegion="polite"><Body>{t('Page {page} of {pages}', { page: overdueShown + 1, pages: overduePages })}</Body></View>
        <ButtonRow>
          <Button variant="secondary" label={t('Previous overdue issues')} disabled={overdueShown === 0}
            disabledReason={t('This is the first page.')} onPress={() => setOverduePage(overdueShown - 1)} />
          <Button variant="secondary" label={t('More overdue issues')} disabled={overdueShown + 1 === overduePages}
            disabledReason={t('This is the last page.')} onPress={() => setOverduePage(overdueShown + 1)} />
        </ButtonRow>
      </View> : null}
    </>}
  </View>;
  if (!rows.length) return <>
    {overdueBlock}
    <Heading level={3}>{t('Campaign chair reviews')}</Heading>
    <Body muted>{t('No issues have been reviewed yet.')}</Body>
  </>;
  const pages = Math.ceil(rows.length / PAGE_SIZE);
  const shown = Math.min(page, pages - 1);
  return <>
    {overdueBlock}
    <Heading level={3}>{t('Campaign chair reviews')}</Heading>
    {rows.slice(shown * PAGE_SIZE, (shown + 1) * PAGE_SIZE).map((row, index) => {
      const title = [t('Issue reference {reference}', { reference: pulseText(row.caseReference) }), stepLabel(row.caseStep)].filter(Boolean).join(' · ');
      const reviewer = pulseText(row.reviewerName) || t('Former staff member');
      // Postgres sends microseconds; read it as the sibling phone clocks do.
      const time = formatZoneInstant(parseDatabaseTimestamp(row.reviewedAt), language, zone, regionalFormats) ?? t('Time unavailable');
      // One row per review, and a case can be reviewed more than once.
      return <View key={`${shown * PAGE_SIZE + index}:${pulseText(row.caseId)}:${pulseText(row.reviewedAt)}`}>
        <Body>{title}</Body>
        <Body muted>{t('Issue reviewed by {name}', { name: reviewer })} · {time}</Body>
      </View>;
    })}
    {pages > 1 ? <View>
      <View accessibilityLiveRegion="polite"><Body>{t('Page {page} of {pages}', { page: shown + 1, pages })}</Body></View>
      <ButtonRow>
        <Button variant="secondary" label={t('Newer reviews')} disabled={shown === 0}
          disabledReason={t('These are the newest reviews.')} onPress={() => setPage(shown - 1)} />
        <Button variant="secondary" label={t('Older reviews')} disabled={shown + 1 === pages}
          disabledReason={t('These are the oldest reviews.')} onPress={() => setPage(shown + 1)} />
      </ButtonRow>
    </View> : null}
  </>;
}

// The overview's overdue rows: id, reference, step, deadline, whether that date
// should be checked (#16894; only a plain yes says so, as on the website) and
// whether the case was reviewed. Any other key is ignored, and a payload that
// is not the overview's shape is a failed read, never an empty list.
function overdueFrom(payload: unknown): Overdue | 'failed' {
  const overview = pulseObject(payload);
  if (!Array.isArray(overview.attention)) return 'failed';
  const whole = Array.isArray(overview.attentionQueue);
  const rows = pulseRows(whole ? overview.attentionQueue : overview.attention)
    .map((row) => ({ id: pulseText(row.id), reference: pulseText(row.reference), step: pulseText(row.step), deadline: pulseText(row.deadline), checkDay: row.checkDeadline === true, reviewed: row.reviewed === true }))
    .filter((row) => row.id && row.reference);
  const total = typeof overview.attentionTotal === 'number' && Number.isSafeInteger(overview.attentionTotal) && overview.attentionTotal >= rows.length
    ? overview.attentionTotal : rows.length;
  return { total, whole, rows };
}
