import { useIsFocused, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { BottomSheet } from '../../components/BottomSheet';
import { Body, Button, ButtonRow, Card, Heading, Notice, PressableCard, StateMessage, StatusPill } from '../../components/ui';
import { deviceCalendarDay } from '../../lib/evidenceTimestamp';
import { settleRetainedDraft, type RetainedDraftEntry } from '../../lib/resumeDraftHolder';
import { useBusinessWriter } from '../../lib/useBusinessWriter';
import { useNativeUi } from '../../lib/useNativeUi';
import { useRequestGeneration } from '../../lib/useRequestGeneration';
import { onWorkplaceIssueSaved } from '../../lib/workplaceIssueSaved';
import { workplaceIssueWords } from '../../lib/workplaceIssuesCopy';
import type { StatusTone } from '../../theme/statusRamp';
import {
  OTHER_WORKSITE, WORKPLACE_ISSUE_PAGE, WORKPLACE_ISSUE_READ_MAX, WORKPLACE_ISSUE_STATUSES, WorkplaceIssueError, listWorkplaceIssues,
  type IssueCursor, type IssueFilter, type IssuePage, type IssueRefusal, type WorkplaceIssue, type WorkplaceIssueStatus,
} from '../../services/workplaceIssues';
import { useTheme } from '../../theme/ThemeProvider';
import { spacing } from '../../theme/tokens';
import { useNewIssueReview, WorkplaceIssueForm } from './WorkplaceIssueForm';

// #14666 S3: the chapter's workplace issues on the phone, a
// Steward desk tool on the Work tab. Status chips with true counts, the
// worksite chosen in the shared sheet, quiet rows that open the issue, pages
// of 25. Log a workplace issue opens the form in the shared sheet. A failed
// read keeps the rows with Try again; a refused read takes them away and says
// why (switch off, another chapter, two-step verification). Coming back to the
// list reads it again, with the rows in place until the answer (#15752), and so
// does a save that answers while the list is in front.

export const ISSUE_STATUS_TONES: Readonly<Record<WorkplaceIssueStatus, StatusTone>> = { open: 'neutral', in_progress: 'info', closed: 'ok' };

type Read = {
  review?: RetainedDraftEntry<true> | null;
  key: string; phase: 'loading' | 'ready' | 'error'; page: IssuePage | null; rows: WorkplaceIssue[];
  reason: IssueRefusal | null; more: 'idle' | 'loading' | 'failed';
};

export function issueWorksiteLabel(language: string, issue: Pick<WorkplaceIssue, 'worksiteName' | 'worksiteOther'>): string {
  return issue.worksiteName ?? issue.worksiteOther ?? workplaceIssueWords(language, 'worksiteNone');
}

export function issueDay(value: string, locale: string): string {
  return deviceCalendarDay(value, locale, { dateOnly: true }) ?? value;
}

/** @param scopeKey the Steward desk's scope: a new person, chapter or hat starts over. */
export function WorkplaceIssuesSection({ scopeKey, chapterID }: { scopeKey: string; chapterID: string }) {
  const { language, locale } = useNativeUi();
  const w = (key: string, values?: Record<string, string | number>) => workplaceIssueWords(language, key, values);
  const theme = useTheme();
  const router = useRouter();
  const writer = useBusinessWriter();
  const focused = useIsFocused();
  const { covered, review } = useNewIssueReview(chapterID);
  const [filter, setFilter] = useState<IssueFilter>({ status: null, worksite: null });
  const [read, setRead] = useState<Read | null>(null);
  const [sitesOpen, setSitesOpen] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const generation = useRef(0);
  const readKey = JSON.stringify([scopeKey, chapterID, filter.status, filter.worksite]);
  // How many issues Load more had brought: reading the same list again asks for as many.
  const held = useRef({ key: readKey, rows: 0 });
  if (read?.page) held.current = { key: read.key, rows: read.rows.length };

  // A new person, chapter or hat starts over with no filters and no sheet open.
  const shownScope = useRef(scopeKey);
  useEffect(() => {
    if (shownScope.current === scopeKey) return;
    shownScope.current = scopeKey;
    setFilter({ status: null, worksite: null });
    setFormOpen(false);
    setSitesOpen(false);
  }, [scopeKey]);
  const { status: statusFilter, worksite: worksiteFilter } = filter;

  const load = useCallback(async () => {
    const ticket = ++generation.current;
    setRead((current) => ({ key: readKey, phase: 'loading', page: current?.key === readKey ? current.page : null,
      rows: current?.key === readKey ? current.rows : [], reason: null, more: 'idle' }));
    try {
      const rows = held.current.key === readKey ? held.current.rows : 0;
      const page = await listWorkplaceIssues(writer, chapterID, { status: statusFilter, worksite: worksiteFilter }, null,
        Math.min(WORKPLACE_ISSUE_READ_MAX, Math.max(WORKPLACE_ISSUE_PAGE, rows)));
      if (ticket !== generation.current) return;
      if (page.chapterId !== chapterID) throw new WorkplaceIssueError(null);
      setRead({ key: readKey, phase: 'ready', page, rows: page.issues, reason: null, more: 'idle', review });
    } catch (error) {
      if (ticket !== generation.current) return;
      const named = error instanceof WorkplaceIssueError ? error.reason : null;
      // A server without the tracker yet reads as off.
      const reason = named === 'absent' ? 'switch_off' : named;
      // A refused read takes the rows away; any other failure keeps them with Try again.
      const refused = reason !== null && reason !== 'fields' && reason !== 'practice';
      setRead((current) => ({ key: readKey, phase: 'error', page: refused ? null : current?.key === readKey ? current.page : null,
        rows: refused ? [] : current?.key === readKey ? current.rows : [], reason: refused ? reason : null, more: 'idle' }));
    }
  }, [chapterID, readKey, statusFilter, worksiteFilter, writer, review]);

  useEffect(() => {
    if (covered) { setRead(null); return; }
    void load();
    return () => { generation.current += 1; };
  }, [load, covered]);

  const left = useRef(false);
  useEffect(() => {
    if (focused && left.current && !covered) void load();
    left.current = !focused;
  }, [focused, covered, load]);
  // Back can come before the answer: that read was too early to show the change.
  useEffect(() => (focused && !covered ? onWorkplaceIssueSaved(() => { void load(); }) : undefined), [focused, covered, load]);

  async function loadMore(cursor: IssueCursor) {
    const ticket = generation.current;
    setRead((current) => (current ? { ...current, more: 'loading' } : current));
    try {
      const page = await listWorkplaceIssues(writer, chapterID, filter, cursor);
      if (ticket !== generation.current) return;
      if (page.chapterId !== chapterID) throw new WorkplaceIssueError(null);
      setRead((current) => {
        if (!current || current.key !== readKey) return current;
        const seen = new Set(current.rows.map((row) => row.id));
        return { ...current, page, rows: [...current.rows, ...page.issues.filter((row) => !seen.has(row.id))], more: 'idle' };
      });
    } catch {
      if (ticket === generation.current) setRead((current) => (current ? { ...current, more: 'failed' } : current));
    }
  }

  const shown = read?.key === readKey ? read : null;
  const page = shown?.page ?? null;
  const counts = page?.counts ?? null;
  const total = counts ? counts.open + counts.in_progress + counts.closed : null;
  const worksites = page?.worksites ?? null;
  const siteName = filter.worksite === OTHER_WORKSITE ? w('worksiteOther')
    : filter.worksite ? worksites?.find((site) => site.id === filter.worksite)?.name ?? w('filterWorksite') : w('worksiteAll');
  const refused = shown?.phase === 'error' && shown.reason;
  const filtered = Boolean(filter.status || filter.worksite);
  // A worksite probe, cached page or read from before this exact lost save
  // cannot unlock either editor. Only the person can judge the list.
  const reviewed = review && focused && !filtered && !sitesOpen && !formOpen && shown?.phase === 'ready'
    && shown.more === 'idle' && shown.review === review ? shown : null;
  const presentation = useRequestGeneration(reviewed);
  const label = (status: WorkplaceIssueStatus | null, value: number | null) => {
    const name = w(status ? `status.${status}` : 'status.all');
    return value === null ? name : `${name} · ${value}`;
  };

  if (covered) return null;
  return (
    <>
      <Body muted>{w('intro')}</Body>
      {!refused ? <>
        <ButtonRow accessibilityRole="radiogroup" accessibilityLabel={w('filterStatus')}>
          {([null, ...WORKPLACE_ISSUE_STATUSES] as const).map((status) => (
            <Button key={status ?? 'all'} fitWords keepPill accessibilityRole="radio" variant="secondary"
              label={label(status, status ? counts?.[status] ?? null : total)} selected={filter.status === status}
              onPress={() => { setNotice(null); setFilter((current) => ({ ...current, status })); }} />
          ))}
        </ButtonRow>
        <ButtonRow>
          <Button fitWords variant="secondary" label={`${w('filterWorksite')}: ${siteName}`} expanded={sitesOpen}
            disabled={!worksites} disabledReason={w('loading')} onPress={() => setSitesOpen(true)} />
          <Button fitWords label={w('newIssue')} disabled={!worksites} disabledReason={w('loading')}
            onPress={() => { setNotice(null); setFormOpen(true); }} />
        </ButtonRow>
      </> : null}
      {notice ? <Notice tone="good">{notice}</Notice> : null}
      {shown?.phase === 'error' ? (
        <Card>
          <Body accessibilityRole="alert" style={{ color: theme.destructive }}>{w(refused ? `refused.${shown.reason}` : 'loadFailed')}</Body>
          {shown.reason !== 'switch_off' ? <Button label={w('tryAgain')} variant="secondary" onPress={() => { void load(); }} /> : null}
        </Card>
      ) : null}
      {!shown || (shown.phase === 'loading' && shown.rows.length === 0) ? <StateMessage loading title={w('loading')} body={w('loadingBody')} /> : null}
      {shown?.phase === 'ready' && shown.rows.length === 0 ? <StateMessage title={w(filtered ? 'emptyFiltered' : 'empty')} body={w(filtered ? 'emptyFilteredBody' : 'emptyBody')} /> : null}
      {(shown?.rows ?? []).map((issue) => (
        <PressableCard key={issue.id} accessibilityRole="button" accessibilityLabel={`${issue.title}, ${w(`status.${issue.status}`)}`}
          onPress={() => router.push(`/workplace-issue/${encodeURIComponent(issue.id)}` as never)}>
          <View style={styles.row}>
            <Heading level={3}>{issue.title}</Heading>
            <StatusPill label={w(`status.${issue.status}`)} tone={ISSUE_STATUS_TONES[issue.status]} />
            <Body muted>{[issueWorksiteLabel(language, issue), w('raisedOn', { date: issueDay(issue.raisedOn, locale) }),
              issue.membersCount === 0 ? '' : issue.membersCount === 1 ? w('membersOne') : w('membersMany', { count: issue.membersCount })]
              .filter(Boolean).join(' · ')}</Body>
          </View>
        </PressableCard>
      ))}
      {shown?.phase === 'ready' && page?.nextBefore ? (
        <>
          {shown.more === 'failed' ? <Body accessibilityRole="alert" style={{ color: theme.destructive }}>{w('loadFailed')}</Body> : null}
          <Button label={shown.more === 'failed' ? w('tryAgain') : w('loadMore')} variant="quiet" busy={shown.more === 'loading'}
            disabled={shown.more === 'loading'} disabledReason={w('loading')} onPress={() => { void loadMore(page.nextBefore!); }} />
        </>
      ) : shown?.phase === 'ready' && shown.rows.length > 0 ? <Body muted>{w('endOfList')}</Body> : null}
      {reviewed && review ? (
        <View style={styles.row}>
          <Notice>{w('reviewBeforeNew')}</Notice>
          <Button label={w('checkedList')} variant="secondary" onPress={() => {
            if (presentation.capture().isCurrent()) settleRetainedDraft(review, null);
          }} />
        </View>
      ) : null}
      <BottomSheet open={sitesOpen} title={w('filterWorksite')} onClose={() => setSitesOpen(false)} testID="workplace-issue-worksites">
        <View accessibilityRole="radiogroup" accessibilityLabel={w('filterWorksite')} style={styles.sheet}>
          {[{ id: null as string | null, name: w('worksiteAll') }, ...(worksites ?? []).map((site) => ({ id: site.id as string | null, name: site.name })),
            { id: OTHER_WORKSITE as string | null, name: w('worksiteOther') }].map((site) => (
            <Button key={site.id ?? 'all'} fitWords accessibilityRole="radio" variant="secondary" label={site.name} selected={filter.worksite === site.id}
              onPress={() => { setFilter((current) => ({ ...current, worksite: site.id })); setSitesOpen(false); }} />
          ))}
        </View>
      </BottomSheet>
      <BottomSheet open={formOpen} title={w('newIssue')} onClose={() => setFormOpen(false)} testID="workplace-issue-form">
        {formOpen ? (
          <WorkplaceIssueForm chapterID={chapterID} worksites={worksites}
            onCancel={() => setFormOpen(false)}
            onReviewIssues={() => {
              setFormOpen(false);
              if (filtered) setFilter({ status: null, worksite: null });
              else void load();
            }}
            onSaved={(issue) => {
              setFormOpen(false);
              setNotice(w('saved'));
              router.push(`/workplace-issue/${encodeURIComponent(issue.id)}` as never);
            }} />
        ) : null}
      </BottomSheet>
    </>
  );
}

const styles = StyleSheet.create({
  row: { gap: spacing.xs },
  sheet: { gap: spacing.sm },
});
