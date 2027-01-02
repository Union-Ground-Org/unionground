import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, View } from 'react-native';
import { Body, Button, Card, Heading, Notice, Screen } from '../components/ui';
import { useBusinessRequests, useBusinessWriter } from '../lib/useBusinessWriter';
import { postAuthorName } from '../lib/postAuthor';
import { useNativeUi } from '../lib/useNativeUi';
import { messageMoment } from '../lib/messageTimes';
import { useSessionViewerTimeZone } from '../lib/useSessionViewerTimeZone';
import { nativeThreadsApi, threadAccessRefused, threadBody, threadScope, THREADS_COPY, type ReplyThread, type ReplyThreadPage, type ThreadCursor } from '../lib/nativeReplyThreads';
import { practiseThreadRead, threadPracticeMarks, threadsPageForVisit, visitUnreadTotal } from '../lib/replyThreadPractice';
import { useApp } from '../state/AppProvider';
import { spacing } from '../theme/tokens';

export function ReplyThreadsScreen({ onOpen }: { onOpen: (row: ReplyThread, reply: boolean) => void }) {
  const app = useApp();
  // Remount immediately when semantic scope changes, including the worn role.
  // A retained page or busy operation cannot leak into the next scope.
  return <ScopedReplyThreads key={threadScope(app)} onOpen={onOpen} />;
}

function ScopedReplyThreads({ onOpen }: { onOpen: (row: ReplyThread, reply: boolean) => void }) {
  const app = useApp();
  const { language, regionalFormats, t } = useNativeUi();
  const { viewerZone } = useSessionViewerTimeZone();
  const copy = THREADS_COPY[language];
  const writer = useBusinessWriter();
  const requests = useBusinessRequests(writer, threadScope(app));
  const [page, setPage] = useState<ReplyThreadPage | null>(null);
  const [cursor, setCursor] = useState<ThreadCursor | null>(null);
  const [failed, setFailed] = useState<{ cursor: ThreadCursor | null } | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const control = useRef(false);
  const pageRequest = useRef(0);
  const cursorNow = useRef(cursor);
  cursorNow.current = cursor;
  const enabled = app.mode === 'authenticated' && !app.sessionRestricted && !app.sessionRestrictionPending;
  // Shared demo: Mark as read is a practice mark in this visit (replyThreadPractice.ts).
  const visit = app.sharedDemoVisit;
  const scope = threadScope(app);
  const visitNow = useRef(visit);
  visitNow.current = visit;

  // Ledger 1791 item 2: the 30-second and return-to-app reads run in the
  // background. They keep the list on screen with no loading step, so it does
  // not jump; a failed one still clears the list and offers Try again.
  const load = useCallback(async (next: ThreadCursor | null = null, background = false) => {
    if (!enabled) return;
    const request = ++pageRequest.current;
    const ticket = requests.capture();
    const current = () => ticket.isCurrent() && pageRequest.current === request;
    if (!background) { setLoading(true); setFailed(null); }
    try {
      const api = nativeThreadsApi(writer, current);
      const value = await api.list(next);
      const marks = threadPracticeMarks(visitNow.current, scope);
      const { total, held } = await visitUnreadTotal(value.unreadCount, marks, (mark) => api.newerThan(mark), () => api.count());
      if (!current()) return;
      setPage(threadsPageForVisit({ ...value, unreadCount: total }, marks, held)); setCursor(next); setFailed(null);
    } catch {
      if (!current()) return;
      // Clear content on a failed authorization/refresh; never present a failed
      // read as an empty list. Retry uses THIS request, not its next-page cursor.
      setPage(null); setFailed({ cursor: next });
    } finally { if (current()) setLoading(false); }
  }, [enabled, requests, scope, writer]);
  useEffect(() => {
    void load();
    const subscription = AppState.addEventListener('change', (state) => { if (state === 'active' && !control.current) void load(cursorNow.current, true); });
    const timer = setInterval(() => { if (AppState.currentState === 'active' && !control.current) void load(cursorNow.current, true); }, 30_000);
    return () => { clearInterval(timer); subscription.remove(); };
  }, [load]);

  async function act(row: ReplyThread, kind: 'mark' | 'open' | 'reply') {
    if (control.current || !enabled) return;
    control.current = true; setBusy(true); setNotice(null);
    const ticket = requests.capture();
    const api = nativeThreadsApi(writer, ticket.isCurrent);
    try {
      if (kind === 'mark' && visit) {
        // Nothing is written: the mark stays in this visit, as a briefing's does.
        if (row.unreadReplies > 0 && !practiseThreadRead(visit, scope, row, row.newestReply)) throw new Error('Thread unavailable');
        setNotice(copy.marked);
        await load(cursorNow.current);
      } else if (kind === 'mark') {
        const proof = await api.mark(row);
        if (!ticket.isCurrent()) return;
        if (proof !== 'current') { setPage(null); setFailed({ cursor: cursorNow.current }); setNotice(copy.markedRefresh); return; }
        setNotice(copy.marked);
        await load(cursorNow.current);
      } else {
        await api.open(row);
        if (ticket.isCurrent()) onOpen(row, kind === 'reply');
      }
    } catch (error) {
      if (!ticket.isCurrent()) return;
      if (threadAccessRefused(error)) { setPage(null); setFailed({ cursor: null }); }
      setNotice(threadAccessRefused(error) ? copy.denied : kind === 'mark' ? copy.markFailed : copy.failed);
    } finally { if (ticket.isCurrent()) { control.current = false; setBusy(false); } }
  }

  if (!enabled) return <Screen><Notice>{copy.signIn}</Notice></Screen>;
  // Ledger 1791 item 6: the screen's own refresh is the only one: pull to
  // refresh, and the Refresh button when the person turned it on (W7).
  return <Screen refreshing={loading} onRefresh={() => { void load(cursorNow.current); }}>
    <Heading>{copy.title}</Heading>
    {visit ? <Body muted>{copy.practice}</Body> : null}
    {notice ? <Notice tone={notice === copy.marked ? 'good' : 'bad'}>{notice}</Notice> : null}
    {loading ? <Body>{copy.loading}</Body> : null}
    {failed ? <><Notice>{copy.failed}</Notice><Button label={copy.retry} busy={busy || loading} onPress={() => { void load(failed.cursor); }} /></> : null}
    {page ? <>
      <Body>{copy.count(page.unreadCount)}</Body>
      {page.items.length === 0 ? <Body>{copy.empty}</Body> : null}
      {page.items.map((row) => {
        const rootWords = row.root.hidden ? t('You blocked this person.') : threadBody(row.root, language);
        return <Card key={row.rootId}>
        <Heading level={2}>{language === 'es' && row.channelNameEs ? row.channelNameEs : row.channelName}</Heading>
        <Body>{row.people.map((name) => postAuthorName(name, t)).join(', ')}</Body>
        <Body>{row.root.hidden || !row.root.author_name ? rootWords : `${postAuthorName(row.root.author_name, t)}: ${rootWords}`}</Body>
        <Body>{copy.replies(row.replyCount)}</Body>
        <Body>{row.newestReply.hidden ? t('You blocked this person.') : `${row.newestReply.author_name ? `${postAuthorName(row.newestReply.author_name, t)}: ` : ''}${threadBody(row.newestReply, language)}`}</Body>
        <Body muted>{messageMoment(row.lastActivityAt, language, viewerZone, regionalFormats) ?? copy.unknownTime}</Body>
        <View style={{ gap: spacing.sm }}>
          <Button label={copy.open} accessibilityLabel={`${copy.open}: ${rootWords}`} busy={busy} variant="secondary" onPress={() => { void act(row, 'open'); }} />
          <Button label={copy.mark} accessibilityLabel={`${copy.mark}: ${rootWords}`} busy={busy} variant="secondary" onPress={() => { void act(row, 'mark'); }} />
          <Button label={copy.reply} accessibilityLabel={`${copy.reply}: ${rootWords}`} busy={busy} onPress={() => { void act(row, 'reply'); }} />
        </View>
      </Card>;
      })}
      {cursor ? <Button label={copy.newest} busy={busy || loading} variant="secondary" onPress={() => { void load(); }} /> : null}
      {page.hasMore ? <Button label={copy.older} busy={busy || loading} variant="secondary" onPress={() => { void load(page.nextCursor); }} /> : null}
    </> : null}
  </Screen>;
}
