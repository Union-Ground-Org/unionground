import { useIsFocused, useRouter } from 'expo-router';
import { useContext, useState, useSyncExternalStore } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { sideBarTopOffset, useReadingRegions, useWindowEdges, useWindowMetrics } from '../lib/readingRegions';

import { Text } from '../components/Text';
import { Body, Button, Heading, Notice, SearchField } from '../components/ui';
import { useChannelStore } from '../data/useChannels';
import { useChapterTaskTools } from '../lib/chapterTaskAccess';
import { nativeTaskConversationRoute } from '../lib/connectedWorkflowRoutes';
import { taskDiscussionScope } from '../lib/taskDiscussions';
import { InboxOrigins, LoadedDirectRows, loadedDirectScope, useLoadedDirect, withInboxOrigin, withLoadedDirect } from '../lib/inboxOrigin';
import { buildMessageInbox, foldMessageSearch } from '../lib/messageInbox';
import { messageInboxCopy } from '../lib/messageInboxCopy';
import { filterChapterRows, useMyWorkFilters } from '../lib/myWorkFilters';
import { MY_WORK_FAILED_KIND_WORDS, MY_WORK_KIND_WORDS, myWorkHref, myWorkSections } from '../lib/myWorkList';
import { resumeDraftReadsConfirmed } from '../lib/resumeDraftOwnership';
import { useNativeUi } from '../lib/useNativeUi';
import { useApp } from '../state/AppProvider';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';
import { typeface } from '../theme/typeface';
import { usePeerInbox } from './PeerInbox';
import { useMyWork } from './useMyWork';
import { useTaskDiscussions } from './useTaskDiscussions';

// `key` names a row whose address others share: every vote opens Voting.
type Entry = { key?: string; href: string; title: string; meta: string };

export default function Companion({ messages, current, origin }: { messages: boolean; current: string; origin?: string }) {
  const app = useApp();
  const focused = useIsFocused();
  if (!focused || app.mode !== 'authenticated' || !app.session || !app.dashboard
    || app.session.user.id !== app.dashboard.member.id || app.sessionRestricted || app.sessionRestrictionPending
    || app.locked || app.privacyCovered || app.assuranceUnavailable || app.deletionOutcome || app.signOutBusy
    || !resumeDraftReadsConfirmed(app)) return null;
  // A new membership can arrive before the replacement dashboard. Never
  // start a list read or show the old chapter's titles during that gap.
  const chapter = app.dashboard.member.chapterID;
  if (!app.confirmedMembershipScope?.some(entry =>
    entry.organizationID === app.organizationID && entry.chapterID === chapter)) return null;
  const key = JSON.stringify([app.session.user.id, app.organizationID, app.dashboard.member.chapterID,
    app.confirmedMembershipScope, app.chosenStaffRole, app.sampleHat, app.authorizedRoles, app.organizationRoles, app.chapterRoles]);
  return messages ? <Inbox key={key} current={current} origin={origin} /> : <Work key={key} current={current} />;
}

function Inbox({ current, origin }: { current: string; origin?: string }) {
  const { language, locale, t } = useNativeUi();
  const app = useApp();
  const { dashboard, session, organizationID, conversationPollConnected } = app;
  const loaded = useLoadedDirect(useContext(LoadedDirectRows));
  const [reload, setReload] = useState(0);
  // The Messages tab already polls. Refresh this snapshot on entry,
  // foreground, reconnect or retry, without adding a second poll timer.
  const scope = taskDiscussionScope(session?.user.id, organizationID, dashboard?.member.chapterID);
  const origins = useContext(InboxOrigins);
  const source = origin ? origins?.get(origin) : undefined;
  const keys = source?.scope === scope ? source.keys : undefined;
  const showTasks = !keys || Array.from(keys).some(key => key.startsWith('task-'));
  const discussions = useTaskDiscussions(showTasks ? scope : null,
    reload, 0, conversationPollConnected !== false);
  const copy = messageInboxCopy[language];
  const store = useChannelStore();
  useSyncExternalStore(store.subscribe, store.getVersion);
  const peers = usePeerInbox();
  const refused = store.readRefused?.();
  const channels = !refused && store.status() === 'ready' ? store.channels() : [];
  const directScope = loadedDirectScope(app);
  const direct = directScope ? withLoadedDirect(dashboard?.conversations ?? [], loaded, directScope) : dashboard?.conversations ?? [];
  const items = buildMessageInbox(direct, channels, copy, locale, false,
    peers.failed ? [] : peers.items);
  const entries = items.filter(item => !item.concealed && (!keys || keys.has(item.key))).map(item => ({
    href: (item.peer ? 'peer-conversation/' : item.kind === 'direct' ? 'conversation/' : 'channel/') + encodeURIComponent(item.id),
    title: item.title, meta: item.unread ? copy.unreadCount(item.unread, item.unreadCapped) : item.meta,
  }));
  if (!discussions.failed) {
    for (const item of discussions.items) {
      if (keys && !keys.has('task-' + item.taskID)) continue;
      const href = nativeTaskConversationRoute(item.taskID);
      if (href) entries.push({ href: href.slice(1), title: item.title, meta: t('Task conversation') });
    }
  }
  return <CompanionList title={copy.title} entries={entries} current={current} origin={keys ? origin : undefined}
    loading={peers.pending || discussions.pending || store.status() === 'loading'}
    error={peers.failed || discussions.failed || refused || store.status() === 'error' ? copy.loadFailedTitle : null}
    retry={() => {
      if (peers.failed) peers.reload();
      if (discussions.failed) setReload(value => value + 1);
      if (refused || store.status() === 'error') void store.refresh();
    }} />;
}

function Work({ current }: { current: string }) {
  const { dashboard, session } = useApp();
  const { t } = useNativeUi();
  const [filters] = useMyWorkFilters(session?.user.id ?? null);
  const chapter = useChapterTaskTools().canSeeChapter && filters.scope === 'chapter' && !current.startsWith('issue/');
  // Beside a fold this stands where My work's own list stood (record 15492),
  // so it holds every kind. A personal reminder opens only on that page.
  const { width, height } = useWindowMetrics();
  const beside = Boolean(useReadingRegions(width, height)?.divisions.length);
  const work = useMyWork(dashboard?.cases ?? [], true, chapter ? 'chapter' : 'mine', beside ? 'all' : 'tasks-and-cases');
  const rows = chapter && filters.query.trim() ? filterChapterRows(work.rows, filters.query, dashboard?.member.chapterID ?? null) : work.rows;
  const entries = myWorkSections(rows, work.today, work.weekEnd).flatMap(section =>
    section.rows.filter(row => row.kind === 'case' || row.kind === 'task' || (beside && !('personal' in row))).map(row => ({
      key: row.key, href: myWorkHref(row).slice(1), title: row.title,
      meta: row.kind === 'case' ? t('Issue') + ' · ' + row.item.reference : t(MY_WORK_KIND_WORDS[row.kind]),
    })));
  // Every kind listed here that did not load is named, as My work names it.
  const failed = work.failedReads.filter(key => key !== 'personalReminders').map(key => t(MY_WORK_FAILED_KIND_WORDS[key]));
  const error = beside && failed.length
    ? t('Some of your work could not be loaded: {kinds}. Everything else is shown below.', { kinds: failed.join(', ') })
    : work.failedReads.includes('tasks') ? t('Tasks could not be refreshed.') : null;
  return <CompanionList title={t('My work')} entries={entries} current={current}
    loading={beside ? work.loading : work.tasksLoading} error={error} retry={work.retry} />;
}

function CompanionList({ title, entries, current, origin, loading, error, retry }: {
  origin?: string;
  title: string; entries: Entry[]; current: string; loading: boolean; error: string | null; retry: () => void;
}) {
  const { t, locale } = useNativeUi();
  const theme = useTheme();
  const router = useRouter();
  const windowEdges = useWindowEdges();
  const topPad = spacing.lg + (Platform.OS === 'ios' ? sideBarTopOffset(windowEdges) : 0);
  const [query, setQuery] = useState('');
  const needle = foldMessageSearch(query.trim(), locale);
  const filtered = needle ? entries.filter(row => foldMessageSearch(row.title + ' ' + row.meta, locale).includes(needle)) : entries;
  // Opening a detail from a filtered inbox may put the selection many
  // screens down in the combined list. Keep it visible on first paint.
  const active = filtered.find(row => row.href === current);
  const visible = active ? [active, ...filtered.filter(row => row !== active)] : filtered;
  return <ScrollView contentInsetAdjustmentBehavior="never" automaticallyAdjustKeyboardInsets
    keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.list, { paddingTop: topPad }]} style={{ backgroundColor: theme.background }}>
    <Heading level={2}>{title}</Heading>
    <SearchField value={query} onChangeText={setQuery} accessibilityLabel={t('Search')} placeholder={t('Search')} />
    {error ? <View><Notice>{error}</Notice><Button label={t('Try again')} variant="secondary" onPress={retry} /></View> : null}
    {visible.map(row => {
      const selected = row.href === current;
      return <Pressable key={row.key ?? row.href} accessibilityRole={selected ? 'text' : 'link'} accessibilityState={{ selected }}
        accessibilityLabel={row.title + ', ' + row.meta} onPress={selected ? undefined : () => router.replace(withInboxOrigin('/' + row.href, origin) as never)}
        style={({ pressed }) => [styles.entry, { backgroundColor: selected ? theme.secondary : pressed ? theme.muted : theme.card, borderColor: selected ? theme.primary : theme.border }]}>
        <Text numberOfLines={2} style={[styles.title, { color: selected ? theme.secondaryForeground : theme.foreground }]}>{row.title}</Text>
        <Text numberOfLines={1} style={[styles.meta, { color: selected ? theme.secondaryForeground : theme.mutedForeground }]}>{row.meta}</Text>
      </Pressable>;
    })}
    {loading ? <Body>{t('Loading…')}</Body> : !error && !filtered.length ? <Body>{t('Nothing to show yet.')}</Body> : null}
  </ScrollView>;
}

const styles = StyleSheet.create({
  list: { padding: spacing.lg, gap: spacing.sm },
  entry: { minHeight: minimumTouchTarget, borderRadius: radii.md, borderWidth: StyleSheet.hairlineWidth, justifyContent: 'center', padding: spacing.md, gap: spacing.xs },
  title: { ...typeface.controlStrong, fontSize: 15, lineHeight: 20 },
  meta: { fontSize: 13, lineHeight: 18 },
});
