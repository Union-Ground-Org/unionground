import { Ionicons } from '@expo/vector-icons';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { AppState, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Text } from './Text';
import { messageReplyCounts, messageReplyPage } from '../../../../src/features/messaging/replies.js';
import { WorkflowMessageActions } from './WorkflowActions';
import { BlockedPostLine } from './BlockedPostLine';
import { Body, Button } from './ui';
import type { ChannelPostRights } from '../lib/channelModeration';
import {
  CASE_REMOVAL_REASONS,
  STAFF_REMOVAL,
  channelModerationText,
  type CaseRemovalReason,
  type ChannelPostRemovalInfo,
} from '../lib/channelModerationCopy';
import { getSupabaseClient } from '../services/supabase';
import { useTheme } from '../theme/ThemeProvider';
import { radii, spacing } from '../theme/tokens';
import { CHIP_TEXT_CAP, chipHeight, chipTargetHeight } from './quietChip';
import { useReduceMotion } from '../lib/reduceMotion';
import { LiveChartMessage } from '../features/SavedPulseCharts';
import { chartReference } from '../lib/savedPulseCharts';
import { messageWords } from '../lib/messageInboxCopy';
import { shownChannelPostText } from '../lib/channelContent';
import { formatZoneInstant } from '../../../../src/lib/zoneTime.js';
import { parseDatabaseTimestamp } from '../lib/evidenceTimestamp';
import { useSessionViewerTimeZone } from '../lib/useSessionViewerTimeZone';
import { nativeUiText, type NativeUiText } from '../lib/nativeUiCopy';
import { postAuthorName } from '../lib/postAuthor';
import { useNativeUi } from '../lib/useNativeUi';

import { typeface } from '../theme/typeface';
const english = nativeUiText('en');

export type Reply = { id: string; body: string; body_es?: string | null; author_name: string; author_id?: string | null; created_at: string; parent_id: string | null; redacted_at?: string | null; removed_at?: string | null; edited_at?: string | null;
  /** #15989: the server marks a channel reply whose author the reader blocked. */
  hidden?: boolean };
type Page = { parent: Reply; replies: Reply[]; count: number; hasMore: boolean };
type SourceKind = 'private' | 'channel';
const REPLY_LOAD_TIMEOUT_MS = 15000;

function isReplyAuthorizationError(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && 'code' in error && (error as { code: unknown }).code === '42501');
}

async function withinReplyLoadTimeout<T>(controller: AbortController, request: Promise<T>): Promise<T> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      request,
      new Promise<T>((_resolve, reject) => {
        timeout = setTimeout(() => {
          controller.abort();
          reject(new Error('Reply load timed out'));
        }, REPLY_LOAD_TIMEOUT_MS);
      }),
    ]);
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

// "1 reply", "2 replies": the reply pill under a message and the replies
// header (App Store capture, Nov 7, 2026, read "1 replies").
export function replyCountLabel(count: number, t: NativeUiText = english): string {
  return count === 1 ? t('1 reply') : t('{n} replies', { n: count });
}

// The reply count under a message: a quiet secondary chip sized to its words
// on the message's leading edge, inside a full-height target, where a
// full-width filled primary button outweighed the message it belongs to (App
// Store capture, Nov 7, 2026). In a column (a private conversation) it takes
// its message's side (`end` under your own bubble); with no side it is a row
// item, centred in the channel's footer row a step apart from the reaction
// button (a reply count is not one more reaction).
// It follows the reaction chips beside it: its height, sides, gap, words and
// icons grow together up to their 2x text cap, and a press lays the
// add-reaction chip's muted fill under its words with a primary edge and,
// unless Reduce Motion is on, settles the chip a little (the muted fill differs
// from the secondary one in hue more than in lightness). A label that wraps keeps 4 pt clear
// above and below the chip. The chevron's own side bearing stands in for 2 pt
// of its side, so the words look evenly inset.
type ChipIcon = 'chatbubble-outline' | 'return-up-back-outline';
// A long label wraps inside the chip at large text, next to its icon, instead
// of running past its message; the chevron is left off where the leading icon
// already points.
function QuietChipControl({ icon, label, hint, onPress, align, chevron = true, beforeBody = false }: { icon: ChipIcon; label: string; hint: string; onPress: () => void; align?: 'start' | 'end'; chevron?: boolean; beforeBody?: boolean }) {
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  const textScale = Math.min(fontScale, CHIP_TEXT_CAP);
  const reducedMotion = useReduceMotion();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      onPress={onPress}
      style={[styles.replyCount, { minHeight: chipTargetHeight(textScale) }, align === 'end' ? styles.replyCountEnd : align === 'start' ? styles.replyCountStart : styles.replyCountInRow, beforeBody ? styles.chipBeforeBody : null]}
    >
      {({ pressed }) => <View style={[styles.replyCountChip, { minHeight: chipHeight(textScale), gap: Math.round(4 * textScale), paddingHorizontal: Math.round(8 * textScale), ...(chevron ? { paddingRight: Math.round(6 * textScale) } : null) }, { backgroundColor: pressed ? theme.muted : theme.secondary, borderColor: pressed ? theme.primary : theme.border }, pressed && !reducedMotion ? styles.chipPressed : null]}>
        <Ionicons name={icon} size={Math.round(16 * textScale)} color={theme.secondaryForeground} accessibilityElementsHidden />
        <Text maxFontSizeMultiplier={CHIP_TEXT_CAP} style={[styles.replyCountLabel, { color: theme.secondaryForeground }]}>{label}</Text>
        {chevron ? <Ionicons name="chevron-forward" size={Math.round(13 * textScale)} color={theme.secondaryForeground} style={styles.replyCountChevron} accessibilityElementsHidden /> : null}
      </View>}
    </Pressable>
  );
}

export function ReplyCountControl({ count, onPress, align }: { count: number; onPress: () => void; align?: 'start' | 'end' }) {
  const { t } = useNativeUi();
  return <QuietChipControl icon="chatbubble-outline" label={replyCountLabel(count, t)} hint={t('Opens the replies')} onPress={onPress} align={align} />;
}

// "View parent message" under a reply and in a reply thread's header: the same
// quiet chip, where a full-width filled primary button outweighed the reply.
// Above a channel reply's body (`beforeBody`) it takes back the column's gap and
// sets its target's spare height above the chip, lifting the target by that
// gap too, so it meets the line above without covering it: the chip sits 2 pt
// lower, the text about 6 pt closer under it, and its full touch target stays
// clear of the message's own.
// When the screen already holds the message replied to, the chip names its
// author ("Replying to Delia Torres"); otherwise it says "View parent message".
export function parentMessageLabel(author?: string | null, t: NativeUiText = english): string {
  const name = author?.trim();
  return name ? t('Replying to {name}', { name }) : t('View parent message');
}

export function ParentMessageControl({ onPress, align, beforeBody = false, author }: { onPress: () => void; align: 'start' | 'end'; beforeBody?: boolean; author?: string | null }) {
  const { t } = useNativeUi();
  return <QuietChipControl icon="return-up-back-outline" label={parentMessageLabel(author, t)} hint={t('Opens the message this replies to')} onPress={onPress} align={align} chevron={false} beforeBody={beforeBody} />;
}

export function useMessageReplyCounts(sourceKind: SourceKind, scopeKey: string, ids: string[], enabled: boolean) {
  const [counts, setCounts] = useState<Record<string, number>>({});
  const key = JSON.stringify(ids);
  useEffect(() => {
    let active = true;
    let version = 0;
    setCounts({});
    const load = async () => {
      const current = ++version;
      try {
        const next = await messageReplyCounts(getSupabaseClient(), sourceKind, JSON.parse(key) as string[]);
        if (active && current === version) setCounts(next);
      } catch (error) {
        if (active && current === version && isReplyAuthorizationError(error)) setCounts({});
      }
    };
    if (!enabled) return;
    void load();
    const timer = setInterval(() => { if (AppState.currentState === 'active') void load(); }, 30000);
    const subscription = AppState.addEventListener('change', (state) => { if (state === 'active') void load(); });
    return () => { active = false; clearInterval(timer); subscription.remove(); };
  }, [sourceKind, scopeKey, key, enabled]);
  return counts;
}

export type ChannelRepliesModeration = {
  postRights: Readonly<Record<string, ChannelPostRights>>;
  removedHere: Readonly<Record<string, { removedAt: string }>>;
  currentUserId?: string | null;
  onIdsLoaded?: (ids: readonly string[]) => void;
  /** The replies as read, for a page that waits for one of its own. */
  onRepliesRead?: (replies: readonly Reply[]) => void;
  /** What became of a report or a removal, drawn at its own reply (#16126). */
  notice?: { postId: string; line: ReactNode } | null;
  onAction: (action: { kind: 'removeOwn' | 'removeStaff' | 'report'; postId: string; rights: ChannelPostRights }) => void;
};

export function MessageReplies({ sourceKind, targetID, parentID, onClose, onCompose, onReplyChosen, offerReply = true, onOpenParent, readPage, onShown, readStatusFailure, channelModeration }: {
  sourceKind: SourceKind; targetID: string; parentID: string; onClose: () => void;
  onOpenParent?: (id: string) => void;
  onCompose: (kind: 'reply' | 'edit', row: Reply) => void;
  onReplyChosen?: () => void;
  /** #16430: a channel that takes no post offers no Reply on a reply row either. */
  offerReply?: boolean;
  readPage?: (cursor: Reply | null) => Promise<Page>;
  onShown?: (reply: Reply) => Promise<boolean>;
  readStatusFailure?: string;
  channelModeration?: ChannelRepliesModeration;
}) {
  const theme = useTheme();
  const { t, language, regionalFormats } = useNativeUi();
  // #9530: reply times on the reader's delivered group clock, never the device's.
  const { viewerZone } = useSessionViewerTimeZone();
  const [page, setPage] = useState<Page | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  // Replies of a blocked person the reader opened, for this visit only.
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const toggle = (id: string) => setOpened((current) => {
    const next = new Set(current);
    if (!next.delete(id)) next.add(id);
    return next;
  });
  const generation = useRef(0);
  const working = useRef<number | null>(null);
  const read = useRef(0);
  const inflight = useRef<AbortController | null>(null);
  // Ledger 1791 item 4: the 30-second and return-to-app reads were set up by
  // the first render and kept its page reader, which a later session check
  // retires, so they failed with "Replies unavailable." They read through the
  // reader of the latest render. A reader given at the start that is now gone
  // (the session is being checked) fails the read rather than falling back to
  // the ordinary channel reader.
  const pageReader = useRef(readPage);
  pageReader.current = readPage;
  const threadReader = useRef(Boolean(readPage)).current;
  async function load(more = false) {
    if (working.current !== null) return;
    const scope = generation.current;
    const version = ++read.current;
    const controller = new AbortController();
    inflight.current = controller;
    working.current = version; setBusy(true); setError(false);
    const cursor = more ? page?.replies.at(-1) ?? null : null;
    try {
      const reader = pageReader.current;
      if (threadReader && !reader) throw new Error('Replies unavailable');
      const next = await withinReplyLoadTimeout(
        controller,
        reader ? reader(cursor) : messageReplyPage(getSupabaseClient(), sourceKind, parentID, targetID, cursor, controller.signal) as Promise<Page>,
      );
      if (scope !== generation.current || version !== read.current) return;
      setPage((current) => {
        const merged = { ...next, replies: more && current
          ? [...current.replies, ...next.replies.filter((row) => !current.replies.some((old) => old.id === row.id))] : next.replies };
        if (sourceKind === 'channel') {
          onIdsLoadedRef.current?.([merged.parent.id, ...merged.replies.map((row) => row.id)]);
          onRepliesReadRef.current?.(merged.replies);
        }
        return merged;
      });
    } catch (error) {
      if (scope === generation.current && version === read.current) {
        if (isReplyAuthorizationError(error)) setPage(null);
        // Then no reply is drawn, so nothing can stand at one (#16126).
        if (isReplyAuthorizationError(error) && sourceKind === 'channel') onIdsLoadedRef.current?.([]);
        setError(true);
      }
    } finally {
      if (inflight.current === controller) inflight.current = null;
      if (working.current === version) working.current = null;
      if (scope === generation.current && version === read.current) setBusy(false);
    }
  }
  useEffect(() => {
    generation.current += 1; working.current = null; inflight.current?.abort(); inflight.current = null; setPage(null);
    void load();
    const timer = setInterval(() => { if (AppState.currentState === 'active') void load(); }, 30000);
    const subscription = AppState.addEventListener('change', (state) => { if (state === 'active') void load(); });
    return () => { generation.current += 1; working.current = null; inflight.current?.abort(); inflight.current = null; clearInterval(timer); subscription.remove(); if (sourceKind === 'channel') onIdsLoadedRef.current?.([]); };
  }, [sourceKind, targetID, parentID]);

  const lastShown = page?.replies.at(-1);
  const onIdsLoadedRef = useRef(channelModeration?.onIdsLoaded);
  onIdsLoadedRef.current = channelModeration?.onIdsLoaded;
  const onRepliesReadRef = useRef(channelModeration?.onRepliesRead);
  onRepliesReadRef.current = channelModeration?.onRepliesRead;

  return <View style={{ gap: spacing.sm }}>
    <Button label={t('All messages')} onPress={onClose} />
    {busy ? <Text accessibilityLiveRegion="polite" style={{ color: theme.foreground }}>{t('Loading replies…')}</Text> : null}
    {onShown && lastShown ? <ShownReplyMarker key={`${parentID}:${lastShown.id}`} reply={lastShown} onShown={onShown} failure={readStatusFailure} /> : null}
    {error ? <><Text accessibilityRole="alert" style={{ color: theme.destructive }}>{t('Replies unavailable.')}</Text><Button label={t('Try replies again')} onPress={() => { void load(); }} /></> : null}
    {page ? <>
      <Text accessibilityRole="header" style={{ color: theme.foreground }}>{replyCountLabel(page.count, t)}</Text>
      {page.parent.parent_id && onOpenParent ? <ParentMessageControl align="start" onPress={() => onOpenParent(page.parent.parent_id!)} /> : null}
      {/* A11Y-UG-MOBILE-CHANNEL-AND-REPLY-ROW-NAMES-OMIT-SENDER-20260915:
          the reply control was named by its body alone with the author in the
          metadata line beside it, so VoiceOver read a reply with no writer. The
          control now carries `sender: body`, the name the conversation screen
          composes. The metadata line keeps its visible author for sighted
          readers but announces only the time and the edited state — the author
          and the timestamp share one Text node, so naming that node is how the
          sender stops being said twice without losing the time. */}
      {[page.parent, ...page.replies].map((row) => {
        const localRemoval = sourceKind === 'channel' ? channelModeration?.removedHere[row.id] : undefined;
        const rights = sourceKind === 'channel' ? channelModeration?.postRights[row.id] : undefined;
        const channelRemoved = sourceKind === 'channel' && Boolean(localRemoval || row.removed_at || rights?.removal);
        const bodyText = channelRemoved
          ? shownChannelPostText({ removedAt: localRemoval?.removedAt ?? row.removed_at ?? row.created_at }, language)
          : row.redacted_at ? t('Message removed.') : language === 'es' && row.body_es?.trim() ? row.body_es : row.body;
        const meta = `${formatZoneInstant(parseDatabaseTimestamp(row.created_at), language, viewerZone, regionalFormats) ?? t('Time unavailable')}${row.edited_at ? ` · ${t('Edited')}` : ''}`;
        const line = !channelRemoved && row.hidden ? <BlockedPostLine open={opened.has(row.id)} onToggle={() => toggle(row.id)} /> : null;
        const receipt = sourceKind === 'channel' && channelModeration?.notice?.postId === row.id ? channelModeration.notice.line : null;
        if (!channelRemoved && row.hidden && !opened.has(row.id)) return <View key={row.id}>{line}{receipt}</View>;
        const menuActions = sourceKind === 'channel' && !channelRemoved && rights && channelModeration ? [
          ...(rights.removeOwn ? [{ id: 'removeOwn', label: channelModerationText(language, 'removeOwn'), destructive: true, afterClose: true, run: () => channelModeration.onAction({ kind: 'removeOwn', postId: row.id, rights }) }] : []),
          ...(rights.removeAsStaff ? [{ id: 'removeAsStaff', label: channelModerationText(language, 'remove'), destructive: true, afterClose: true, run: () => channelModeration.onAction({ kind: 'removeStaff', postId: row.id, rights }) }] : []),
          ...(rights.report ? [{ id: 'report', label: channelModerationText(language, 'report'), afterClose: true, run: () => channelModeration.onAction({ kind: 'report', postId: row.id, rights }) }] : []),
        ] : [];
        const menuNote = sourceKind === 'channel' && !channelRemoved && rights
          ? rights.reportedByMe
            ? channelModerationText(language, 'reported')
            : (channelModeration?.currentUserId && row.author_id === channelModeration.currentUserId && !rights.removeOwn)
              ? channelModerationText(language, rights.caseThread ? 'refused.caseStaffOnly' : 'refused.staffPostStays')
              : null
          : null;
        return <View key={row.id} style={{ gap: spacing.xs }}>
          {line}
          <Text accessibilityLabel={meta} style={{ color: theme.mutedForeground }}>{postAuthorName(row.author_name, t)} · {meta}</Text>
          {channelRemoved ? (
            <RemovedChannelReplyBox
              removedAt={localRemoval?.removedAt ?? row.removed_at ?? row.created_at}
              removal={rights?.removal ?? null}
              viewerZone={viewerZone}
            />
          ) : (
            <WorkflowMessageActions withConnectedActions={false} sourceKind={sourceKind} messageID={row.id} enabled={!row.redacted_at}
              offerReply={offerReply} menuActions={menuActions} menuNote={menuNote}
              accessibilityLabel={`${postAuthorName(row.author_name, t)}: ${messageWords(bodyText, t)}`} separateName={!row.redacted_at && chartReference(row.body) !== null}
              onReplyChosen={onReplyChosen} onCompose={(kind) => onCompose(kind, row)}>
              {!row.redacted_at && chartReference(row.body) ? <LiveChartMessage body={row.body} /> : <Body>{bodyText}</Body>}
            </WorkflowMessageActions>
          )}
          {!channelRemoved && rights?.reportedByMe ? <Text style={{ color: theme.mutedForeground }}>{channelModerationText(language, 'reported')}</Text> : null}
          {receipt}
          {row.id !== parentID && onOpenParent ? <Button label={t('View replies')} onPress={() => onOpenParent(row.id)} /> : null}
        </View>;
      })}
      {page.hasMore ? <Button label={t('Load more replies')} busy={busy} disabled={busy} onPress={() => { void load(true); }} /> : null}
    </> : null}
  </View>;
}

function RemovedChannelReplyBox({
  removedAt,
  removal,
  viewerZone,
}: {
  removedAt: string;
  removal: ChannelPostRemovalInfo | null;
  viewerZone: string;
}) {
  const theme = useTheme();
  const { language, regionalFormats } = useNativeUi();
  const when = formatZoneInstant(parseDatabaseTimestamp(removedAt), language, viewerZone, regionalFormats);
  const caseCodes: readonly string[] = CASE_REMOVAL_REASONS;
  const reasonText = removal
    ? (removal.code === STAFF_REMOVAL && removal.reason
      ? removal.reason
      : caseCodes.includes(removal.code)
        ? channelModerationText(language, `code.${removal.code as CaseRemovalReason}`)
        : null)
    : null;
  return (
    <View style={{ borderWidth: StyleSheet.hairlineWidth, borderRadius: radii.md, borderColor: theme.border, backgroundColor: theme.muted, padding: spacing.sm, gap: spacing.xs }}>
      <Text style={{ color: theme.mutedForeground, fontSize: 13.5, lineHeight: 19, ...typeface.body }}>
        {when ? `${channelModerationText(language, 'removed')} · ${when}` : channelModerationText(language, 'removed')}
      </Text>
      {reasonText ? (
        <Text style={{ color: theme.foreground, fontSize: 13.5, lineHeight: 19, ...typeface.body }}>
          {channelModerationText(language, 'removedReason', { reason: reasonText })}
        </Text>
      ) : null}
    </View>
  );
}

function ShownReplyMarker({ reply, onShown, failure }: { reply: Reply; onShown: (reply: Reply) => Promise<boolean>; failure?: string }) {
  const theme = useTheme();
  const { t } = useNativeUi();
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const generation = useRef(0);
  // Ledger 1791 item 5: every refresh hands over a new object for the same
  // reply; it is marked again only when the reply shown changes, or
  // when the last mark failed, so a refresh still retries it as the failure
  // text says. A mark that succeeded is not repeated.
  const shown = useRef(reply);
  shown.current = reply;
  const unconfirmed = useRef(false);
  const pending = useRef(false);
  const mark = useCallback(async () => {
    const request = ++generation.current;
    pending.current = true;
    setBusy(true);
    const settle = (confirmed: boolean) => { if (request === generation.current) { unconfirmed.current = !confirmed; setFailed(!confirmed); } };
    try { settle(await onShown(shown.current)); }
    catch { settle(false); }
    finally { if (request === generation.current) { pending.current = false; setBusy(false); } }
  }, [onShown]);
  useEffect(() => { void mark(); return () => { generation.current += 1; pending.current = false; }; }, [mark, reply.id, reply.created_at]);
  const refreshed = useRef(reply);
  useEffect(() => {
    const before = refreshed.current;
    refreshed.current = reply;
    if (before === reply || before.id !== reply.id || before.created_at !== reply.created_at) return;
    if (unconfirmed.current && !pending.current) void mark();
  }, [reply, mark]);
  return failed ? <View>
    <Text accessibilityRole="alert" style={{ color: theme.foreground }}>{failure ?? t('Replies unavailable.')}</Text>
    <Button label={t('Try again')} busy={busy} onPress={() => { void mark(); }} />
  </View> : null;
}

const styles = StyleSheet.create({
  replyCount: { maxWidth: '100%', justifyContent: 'center', paddingVertical: spacing.xs },
  replyCountStart: { alignSelf: 'flex-start' },
  replyCountEnd: { alignSelf: 'flex-end' },
  // The footer row's own column gap spaces it from the chip before it.
  replyCountInRow: { marginLeft: 0 },
  chipBeforeBody: { justifyContent: 'flex-end', paddingBottom: 0, marginTop: -spacing.xs, marginBottom: -spacing.xs },
  chipPressed: { transform: [{ scale: 0.96 }] },
  replyCountChevron: { opacity: 0.7 },
  replyCountChip: { flexShrink: 1, flexDirection: 'row', alignItems: 'center', paddingVertical: spacing.xs, borderRadius: radii.pill, borderWidth: StyleSheet.hairlineWidth },
  replyCountLabel: { flexShrink: 1, fontSize: 14, lineHeight: 19, ...typeface.control },
});
