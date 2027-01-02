// Staff list of reported channel posts (#15919, #16430).
// The server chooses which posts this staff person decides: never their own
// post, and never who reported. Each report shows its category, calendar day
// (never time) and optional note. Staff choose Remove post or Leave the post.

import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import {
  channelModerationRefusalKey,
  keepReportedChannelPost,
  listReportedChannelPosts,
  removeChannelPost,
  type ReportedChannelPostEntry,
} from '../lib/channelModeration';
import {
  channelModerationText,
  formatReportCalendarDay,
  type ChannelModerationCopyKey,
} from '../lib/channelModerationCopy';
import { postAuthorName } from '../lib/postAuthor';
import { useBusinessWriter } from '../lib/useBusinessWriter';
import { useNativeUi } from '../lib/useNativeUi';
import { haptics } from '../services/haptics';
import { getSupabaseClient } from '../services/supabase';
import { useTheme } from '../theme/ThemeProvider';
import { radii, spacing } from '../theme/tokens';
import { typeface } from '../theme/typeface';
import { RemoveChannelPostSheet } from './ChannelPostModerationSheet';
import { Text } from './Text';
import { SpokenOnce } from './SpokenOnce';
import { Body, Button, Card, Heading, Notice, StateMessage } from './ui';

type RpcClient = Parameters<typeof listReportedChannelPosts>[0];

function ReportedPostCard({
  entry,
  onDone,
}: {
  entry: ReportedChannelPostEntry;
  onDone: (postId: string, notice: string) => void;
}) {
  const theme = useTheme();
  const writer = useBusinessWriter();
  const { language, t } = useNativeUi();
  const m = (key: ChannelModerationCopyKey, vars?: Record<string, string | number>) => channelModerationText(language, key, vars);
  const [removing, setRemoving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<ChannelModerationCopyKey | null>(null);
  const working = useRef(false);

  const channelName = (language === 'es' && entry.channelNameEs?.trim()) || entry.channelName;
  const bodyText = (language === 'es' && entry.bodyEs?.trim()) || entry.body;
  const author = postAuthorName(entry.authorName, t) || entry.authorName;

  async function keep() {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setFailure(null);
    const activeWriter = writer;
    try {
      await keepReportedChannelPost(activeWriter, entry.postId);
      const owned = await activeWriter.isCurrent();
      if (!owned) return;
      void haptics.success();
      onDone(entry.postId, m('list.kept'));
    } catch (error) {
      const proof = await activeWriter.check();
      if (proof !== 'changed') {
        setFailure(channelModerationRefusalKey(error));
        void haptics.warning();
      }
    } finally {
      working.current = false;
      setBusy(false);
    }
  }

  return (
    <Card testID={`reported-post-${entry.postId}`}>
      <View style={styles.cardBody}>
        <Text style={[styles.place, { color: theme.foreground }]}>
          {m('list.place', { channel: channelName, chapter: entry.chapterName })}
        </Text>
        <Text style={[styles.meta, { color: theme.mutedForeground }]}>
          {m('list.topic', { title: entry.threadTitle })}
          {entry.caseThread ? ` · ${m('list.case')}` : ''}
        </Text>
        <View style={[styles.quote, { borderLeftColor: theme.border, backgroundColor: theme.muted }]}>
          <Text style={[styles.quoteText, { color: theme.foreground }]}>{bodyText}</Text>
        </View>
        <Text style={[styles.meta, { color: theme.mutedForeground }]}>
          {m('list.author', { name: author })}
        </Text>
        <View style={styles.reports}>
          {entry.reports.map((report, index) => (
            <View key={index} style={[styles.reportRow, { borderTopColor: theme.border }, index > 0 ? styles.reportDivider : null]}>
              <Text style={[styles.reportLine, { color: theme.foreground }]}>
                {m(`category.${report.category}`)} · {m('list.day', { day: formatReportCalendarDay(report.day, language) })}
              </Text>
              {report.note ? <Text style={[styles.reportNote, { color: theme.mutedForeground }]}>{report.note}</Text> : null}
            </View>
          ))}
        </View>
        {failure ? <Notice accessibilityRole="alert">{m(failure)}</Notice> : null}
        <View style={styles.actions}>
          <Button
            label={m('remove')}
            variant="destructive"
            disabled={busy}
            disabledReason={m('working')}
            onPress={() => { setFailure(null); setRemoving(true); }}
          />
          <Button
            label={m('list.keep')}
            variant="secondary"
            busy={busy}
            onPress={() => { void keep(); }}
          />
        </View>
      </View>
      <RemoveChannelPostSheet
        open={removing}
        postId={entry.postId}
        caseThread={entry.caseThread}
        onClose={() => setRemoving(false)}
        onRemove={async ({ code, reason }) => {
          const activeWriter = writer;
          await removeChannelPost(activeWriter, { postId: entry.postId, code, reason });
          const owned = await activeWriter.isCurrent();
          if (!owned) return;
          void haptics.success();
          onDone(entry.postId, m('removedNotice'));
        }}
      />
    </Card>
  );
}

/**
 * Staff reported posts list.
 * - `inline`: renders above channels on Messages; stays hidden while there are
 *   no open reports unless it has already shown this visit or failed to load.
 * - full screen (`!inline`): always renders heading, loading, empty, or error
 *   states for `/reported-posts`.
 */
export function ReportedChannelPosts({
  scope,
  enabled,
  inline = false,
  reloadSignal = 0,
  onDecided,
}: {
  scope: string;
  enabled: boolean;
  inline?: boolean;
  reloadSignal?: number;
  onDecided?: (postId: string) => void;
}) {
  const { language } = useNativeUi();
  const m = (key: ChannelModerationCopyKey, vars?: Record<string, string | number>) => channelModerationText(language, key, vars);
  const [read, setRead] = useState<{ scope: string | null; phase: 'loading' | 'ready' | 'failed'; items: ReportedChannelPostEntry[] }>({
    scope: null,
    phase: 'loading',
    items: [],
  });
  const [turn, setTurn] = useState(0);
  // Said where the decided post stood, not above the whole list (#16126).
  const [notice, setNotice] = useState<{ text: string; postId: string; at: number } | null>(null);
  const [wasShown, setWasShown] = useState(false);

  useEffect(() => {
    setWasShown(false);
    setNotice(null);
  }, [scope]);

  useEffect(() => {
    if (!enabled) return undefined;
    const client = getSupabaseClient() as RpcClient | null;
    if (!client) {
      setRead({ scope, phase: 'failed', items: [] });
      return undefined;
    }
    let live = true;
    setRead((current) => (current.scope === scope ? current : { scope, phase: 'loading', items: [] }));
    void listReportedChannelPosts(client)
      .then((items) => { if (live) setRead({ scope, phase: 'ready', items }); })
      .catch(() => {
        if (live) setRead((current) => ({ scope, phase: 'failed', items: current.scope === scope ? current.items : [] }));
      });
    return () => { live = false; };
  }, [enabled, scope, turn, reloadSignal]);

  const current = read.scope === scope ? read : { phase: 'loading' as const, items: [] as ReportedChannelPostEntry[] };
  const shown = current.phase === 'failed' || current.items.length > 0;
  useEffect(() => { if (shown) setWasShown(true); }, [shown]);

  const onDecidedRef = useRef(onDecided);
  onDecidedRef.current = onDecided;
  const itemsRef = useRef(read.items);
  itemsRef.current = read.items;
  const done = useCallback((postId: string, text: string) => {
    setRead((state) => ({ ...state, items: state.items.filter((item) => item.postId !== postId) }));
    setNotice({ text, postId, at: Math.max(0, itemsRef.current.findIndex((item) => item.postId === postId)) });
    onDecidedRef.current?.(postId);
  }, []);

  if (!enabled) return null;
  if (inline && !shown && !(wasShown && current.phase === 'ready')) return null;

  const decided = notice ? <Notice key={notice.postId} tone="good" announce={false}>{notice.text}</Notice> : null;
  const headingText = current.items.length > 0 ? m('list.open', { count: current.items.length }) : m('list.title');
  return (
    <View style={styles.section} testID="reported-channel-posts">
      <Heading level={inline ? 2 : 1}>{headingText}</Heading>
      {notice ? <SpokenOnce key={`said:${notice.postId}`} text={notice.text} /> : null}
      {current.phase === 'loading' && !inline ? <StateMessage loading title={m('list.loading')} body="" /> : null}
      {current.phase === 'failed' ? (
        <View style={styles.failureBlock}>
          <Notice accessibilityRole="alert">{m('list.failed')}</Notice>
          <Button label={m('list.retry')} variant="secondary" onPress={() => setTurn((value) => value + 1)} />
        </View>
      ) : null}
      {current.items.length > 0 ? <Body muted>{m('list.help')}</Body> : null}
      {current.items.length === 0 && current.phase === 'ready' ? <Body muted>{m('list.empty')}</Body> : null}
      {current.items.map((entry, index) => (
        <Fragment key={entry.postId}>
          {index === notice?.at ? decided : null}
          <ReportedPostCard entry={entry} onDone={done} />
        </Fragment>
      ))}
      {notice && notice.at >= current.items.length ? decided : null}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: spacing.md },
  failureBlock: { gap: spacing.sm },
  cardBody: { gap: spacing.sm },
  place: { fontSize: 16, lineHeight: 22, ...typeface.controlStrong },
  meta: { fontSize: 13, lineHeight: 18, ...typeface.body },
  quote: {
    borderLeftWidth: 3,
    borderRadius: radii.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  quoteText: { fontSize: 15, lineHeight: 21, ...typeface.body },
  reports: { gap: spacing.xs },
  reportRow: { gap: 2 },
  reportDivider: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: spacing.xs },
  reportLine: { fontSize: 14, lineHeight: 19, ...typeface.control },
  reportNote: { fontSize: 14, lineHeight: 19, ...typeface.body },
  actions: { gap: spacing.sm, paddingTop: spacing.xs },
});
