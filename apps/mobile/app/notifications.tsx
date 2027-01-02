import { Ionicons } from '@expo/vector-icons';
import { Redirect, useIsFocused, useRouter } from 'expo-router';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, View } from 'react-native';
import { Text } from '../src/components/Text';

import { isOneCaseNotice, noticeCase } from '../../../src/lib/notificationDestinations.js';
import { formatZoneInstant } from '../../../src/lib/zoneTime.js';
import { parseDatabaseTimestamp } from '../src/lib/evidenceTimestamp';
import { useSessionViewerTimeZone } from '../src/lib/useSessionViewerTimeZone';
import { PinnedHeaderScreen, useScreenNameAlreadySpoken } from '../src/components/PinnedHeader';
import { Body, Button, Card, Group, GroupRow, Notice, Screen, StateMessage } from '../src/components/ui';
import { useWordFit } from '../src/components/useWordFit';
// #15425: a time stays whole when the line wraps ("5:46 p. m. EST").
import { wrapMeta } from '../src/lib/lineBreaks';
import { activityCopy, activityLanguage, type ActivityFilter, type ActivityLanguage } from '../src/lib/activityCopy';
import { activityRows, activityRowSummary, localizeActivityRow, noticeForChapter, type ActivityRow, type OpenPlace } from '../src/lib/activityRows';
import { canOpenFeature, explicitLiveStaffHat } from '../src/lib/featureCatalog';
import { nativeCatalogLabel, nativeUiText } from '../src/lib/nativeUiCopy';
import { noticeForHat, noticeOpensHere, notificationGlyphRole, notificationKindFamily, oneCaseHref, type NotificationGlyphRole, type NotificationKindFamily } from '../src/lib/notificationKinds';
import { MAX_DASHBOARD_NOTIFICATIONS, type MemberNotification } from '../src/models/member';
import { haptics } from '../src/services/haptics';
import { nativeDirectAudience } from '../src/services/stewardDirectInbox';
import { getSupabaseClient, loadEarlierMemberNotifications, type NotificationHistoryPage } from '../src/services/supabase';
import { useApp } from '../src/state/AppProvider';
import { useTheme } from '../src/theme/ThemeProvider';
import type { ThemeTokens } from '../src/theme/tokens';
import { minimumTouchTarget, radii, spacing } from '../src/theme/tokens';

import { typeface } from '../src/theme/typeface';
// Keyed by glyph role: the live kinds (general, deadlines, cases, forms,
// votes, events, tasks, appointments, workload, dues) and the preview kinds
// both fold onto these roles through notificationGlyphRole.
const kindIcons: Record<NotificationGlyphRole, keyof typeof Ionicons.glyphMap> = {
  vote: 'checkbox-outline',
  case: 'briefcase-outline',
  rights: 'shield-checkmark-outline',
  message: 'chatbubble-ellipses-outline',
  chapter: 'people-outline',
  appointment: 'calendar-outline',
  form: 'document-text-outline',
  report: 'bar-chart-outline',
  admin: 'settings-outline',
  general: 'mail-unread-outline',
};

// Icon roles carry meaning here (the glyph is the only per-kind signal), so
// each pair has to clear the 3:1 non-text floor against the chip it sits on.
// Gold is a fill role (brief §B): the vote chip therefore inverts to a gold
// fill with the palette's dark-gold ink (6.74:1) instead of a gold glyph on
// the lavender secondary fill (1.89:1). Dark gold on lavender is 4.51:1 and
// aubergine on lavender is 12.12:1, so those two stay as they are.
type KindTint = { fill: string; glyph: string };

function kindTint(kind: string, theme: ThemeTokens): KindTint {
  switch (notificationGlyphRole(kind)) {
    case 'vote': return { fill: theme.accent, glyph: theme.accentForeground };
    case 'rights': return { fill: theme.secondary, glyph: theme.compass };
    case 'case': return { fill: theme.secondary, glyph: theme.primary };
    case 'message': return { fill: theme.secondary, glyph: theme.primary };
    default: return { fill: theme.secondary, glyph: theme.secondaryForeground };
  }
}

// Filters match on the kind family, so the live vocabulary (cases, deadlines,
// votes, ...) and the preview vocabulary (case, vote, ...) both land in the
// same pill.
const allActivity: { key: ActivityFilter; family: NotificationKindFamily | null } = { key: 'all', family: null };
const activityFilters: readonly { key: ActivityFilter; family: NotificationKindFamily | null }[] = [
  allActivity,
  { key: 'cases', family: 'cases' },
  { key: 'messages', family: 'messages' },
  { key: 'votes', family: 'votes' },
];

function useActivityLanguage(): ActivityLanguage {
  const { dashboard, memberLanguage } = useApp();
  return activityLanguage(memberLanguage ?? dashboard?.member.language, Intl.DateTimeFormat().resolvedOptions().locale);
}

export default function NotificationsScreen() {
  const { notificationHistoryScope } = useApp();
  const language = useActivityLanguage();
  const copy = activityCopy[language];
  const lookup = useNoticeLookup();
  return (
    <PinnedHeaderScreen screenName={copy.title} language={language}>
      <NotificationsContent key={notificationHistoryScope} lookup={lookup} />
    </PinnedHeaderScreen>
  );
}

// #16618: a press on a notice about one case, while its case is looked up. Its answer may move
// the person only here, signed in as they were: not after another press, on another screen or
// signed out. The privacy cover draws the list below anew, so the press is kept above it, and
// an answer that comes under the cover waits until the cover is gone, but no longer than a minute.
const PRESS_MS = 60_000;
type NoticePress = { item: ActivityRow; list: string; ownsAccount: () => boolean; where: string; at: number; found?: Awaited<ReturnType<typeof noticeCase>> };
function useNoticeLookup() {
  const { mode, session, organizationID, dashboard, sampleHat, storeDemo, authorizedRoles, privacyCovered, locked, captureAccountSessionGuard } = useApp();
  const router = useRouter();
  const focused = useIsFocused();
  const [openingID, setOpeningID] = useState<string | null>(null);
  const opening = useRef<NoticePress | null>(null);
  const staffHat = explicitLiveStaffHat(authorizedRoles);
  const covered = privacyCovered || locked || mode === 'booting' || !dashboard;
  const where = JSON.stringify([mode, session?.user.id, organizationID, dashboard?.member.chapterID, sampleHat, storeDemo]);
  const reader = useRef({ focused, staffHat, covered, where });
  const endLookup = () => { opening.current = null; setOpeningID(null); };
  const settle = () => {
    const press = opening.current;
    if (!press || press.found === undefined || reader.current.covered) return;
    endLookup();
    if (Date.now() - press.at > PRESS_MS || !reader.current.focused || reader.current.where !== press.where || !press.ownsAccount()) return;
    // The role may have changed meanwhile, and with it the list; a role without one opens nothing.
    const hat = reader.current.staffHat;
    const now = noticeForHat({ href: press.list, copyKey: press.item.copyKey }, hat).href;
    if (now) router.push(oneCaseHref(press.found, hat, now) as never);
  };
  // Before the screen is painted: an answer never meets a role that has ended.
  useLayoutEffect(() => {
    reader.current = { focused, staffHat, covered, where };
    // Leaving the screen ends the look-up, also for somebody who is back before its answer.
    if (!focused || (!covered && opening.current && opening.current.where !== where)) endLookup();
  }, [focused, staffHat, covered, where]);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- Only the cover going away is news to a waiting answer.
  useEffect(settle, [covered]);
  useLayoutEffect(() => () => { opening.current = null; }, []);
  const openItsCase = async (client: NonNullable<ReturnType<typeof getSupabaseClient>>, item: ActivityRow, list: string) => {
    const press: NoticePress = { item, list, where, at: Date.now(), ownsAccount: captureAccountSessionGuard(session?.user.id ?? null) };
    opening.current = press;
    setOpeningID(item.id);
    press.found = await noticeCase(client, { id: item.id, copy_key: item.copyKey });
    if (opening.current === press) settle();
  };
  return { openingID, openItsCase, endLookup };
}

function NotificationsContent({ lookup }: { lookup: ReturnType<typeof useNoticeLookup> }) {
  const theme = useTheme();
  const router = useRouter();
  const { dashboard, mode, error, refreshing, refresh, setNotificationRead, sampleHat, chosenStaffRole, sharedDemoVisit, liveSampleBackend, storeDemo, session, captureAccountSessionGuard, regionalFormats, organizationID, authorizedRoles, staffRoleChoices, chapterRoles, organizationRoles, chapterMemberships = [] } = useApp();
  const language = useActivityLanguage();
  // #9530: update times on the reader's delivered group clock with the zone and year, never the device's.
  const { viewerZone } = useSessionViewerTimeZone();
  const copy = activityCopy[language];
  const [busyIDs, setBusyIDs] = useState<readonly string[]>([]);
  const inFlightIDs = useRef(new Set<string>());
  const [actionError, setActionError] = useState<string | null>(null);
  const [filterKey, setFilterKey] = useState<ActivityFilter>('all');
  const [history, setHistory] = useState<NotificationHistoryPage | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [olderFailed, setOlderFailed] = useState(false);
  const olderRequest = useRef<symbol | null>(null);
  const staffHat = explicitLiveStaffHat(authorizedRoles);
  const { openingID, openItsCase, endLookup } = lookup;
  // The title row beside Back already paints and announces the title, so the
  // band does not repeat it.
  const bandEcho = useScreenNameAlreadySpoken(copy.title);

  if (mode === 'signedOut') return <Redirect href="/sign-in" />;
  if (mode === 'mfaRequired') return <Redirect href="/mfa-challenge" />;
  const retry = () => {
    endLookup();
    olderRequest.current = null;
    setHistory(null);
    setLoadingOlder(false);
    setOlderFailed(false);
    void refresh('user-refresh');
  };
  const canRecover = mode !== 'booting';
  if (!dashboard) {
    // BUG-UG-NATIVE-MESSAGES-ACTIVITY-LOADING-FOREVER-20261018: a
    // failed workspace load used to keep the loading copy on screen with no
    // way out. AppProvider records the failure in `error`; this mirrors Home
    // and WorkScreen: say it failed, offer Try again, and let pull-to-refresh
    // retry too. The recovery controls only work once bootstrap has finished
    // (refresh() needs an established session), so they stay hidden while
    // booting instead of rendering as dead controls.
    return (
      <Screen refreshing={canRecover ? refreshing : undefined} onRefresh={canRecover ? retry : undefined}>
        <StateMessage
          loading={!error}
          title={error ? copy.loadFailedTitle : copy.loadingTitle}
          body={error == null ? copy.loadingBody : nativeCatalogLabel(language, error)}
          action={error && canRecover
            ? <Button label={copy.tryAgain} variant="secondary" disabled={refreshing} busy={refreshing} onPress={retry} />
            : null}
        />
      </Screen>
    );
  }

  // Before loading history, the oldest dashboard row is the cursor. A
  // completed page owns its cursor, even when the dashboard refreshes.
  const oldestRecent = dashboard.notifications.length >= MAX_DASHBOARD_NOTIFICATIONS
    ? dashboard.notifications.at(-1)
    : null;
  const earlierCursor = history ? history.earlierCursor : oldestRecent;
  const canLoadOlder = Boolean(earlierCursor && session?.user.id === dashboard.member.id
    && mode === 'authenticated' && (sampleHat || liveSampleBackend || storeDemo));
  async function loadOlder() {
    if (!canLoadOlder || !earlierCursor || !session || !dashboard || olderRequest.current) return;
    const userID = session.user.id;
    const ownsAccount = captureAccountSessionGuard(userID);
    if (!ownsAccount()) return;
    const request = Symbol();
    olderRequest.current = request;
    setLoadingOlder(true);
    setOlderFailed(false);
    // Keep the window at the requested boundary even if newer alerts arrive.
    // Initialize before the read so a concurrent acknowledgement can update it.
    setHistory((current) => current ?? { notifications: dashboard.notifications, earlierCursor });
    const ownsRequest = () => olderRequest.current === request && ownsAccount();
    try {
      const page = await loadEarlierMemberNotifications(userID, { id: earlierCursor.id, createdAt: earlierCursor.createdAt });
      if (ownsRequest()) setHistory((current) => current ? {
        notifications: [...current.notifications, ...page.notifications],
        earlierCursor: page.earlierCursor,
      } : null);
    } catch {
      if (ownsRequest()) setOlderFailed(true);
    } finally {
      if (ownsRequest()) {
        olderRequest.current = null;
        setLoadingOlder(false);
      }
    }
  }

  const canReportEmpty = !error && !refreshing && !loadingOlder;
  const activeFilter = activityFilters.find((entry) => entry.key === filterKey) ?? allActivity;
  const matchesFilter = (item: MemberNotification) => !activeFilter.family || notificationKindFamily(item.kind) === activeFilter.family;
  // activityRows de-duplicates by ID, so current dashboard read states take
  // precedence over a previously loaded copy of the same row.
  const notifications = [...dashboard.notifications, ...(history?.notifications ?? [])].map((item) => {
    const visitRead = sampleHat && sharedDemoVisit ? sharedDemoVisit.notificationReads[item.id]?.read : undefined;
    if (visitRead === undefined) return item;
    return { ...item, readAt: visitRead ? item.readAt ?? 'visit' : null };
  });
  const directAudience = nativeDirectAudience({
    sampleHat: mode === 'authenticated' ? sampleHat : null,
    chosenStaffRole: mode === 'authenticated' ? chosenStaffRole : null,
    authorizedRoles: mode === 'authenticated' ? authorizedRoles : [],
  });
  const canOpenQueue = canOpenFeature(mode, 'coordinator', chapterRoles, organizationRoles);
  const openPlace: OpenPlace = { chapterID: dashboard.member.chapterID, organizationID, memberships: chapterMemberships };
  const t = nativeUiText(language);
  const forHat = <T extends { href?: string; copyKey?: string | null }>(item: T): T => noticeForHat(item, staffHat, directAudience, canOpenQueue);
  // #16428: a member's message to a Steward opens its own conversation, and
  // only under the Steward role. The link goes before the grouping, so under
  // another role several of them are one counted row, not one card each. Their
  // words come first too: each was stored in the language of its day.
  // #16124: so do the words of a new case, which follow the chapter that is open.
  const rows = activityRows(notifications.map((item) => (item.copyKey === 'member.message'
    ? forHat(localizeActivityRow({ ...item, notificationIDs: [item.id], oldestCreatedAt: item.createdAt }, language))
    : noticeForChapter(item, openPlace)))).map((item) => {
    const shown = forHat(noticeOpensHere(localizeActivityRow(item, language), organizationID));
    // Every role the person holds counts, not only the one in use: whoever
    // can switch to Steward is told to, and nobody else is.
    return shown.copyKey === 'member.message' && !shown.href && staffRoleChoices.includes('steward')
      ? { ...shown, body: t('activity.member.message.switch_role.body') } : shown;
  });
  const fresh = rows.filter((item) => !item.readAt && matchesFilter(item));
  const earlier = rows.filter((item) => Boolean(item.readAt) && matchesFilter(item));
  const isUpdating = (item: ActivityRow) => item.notificationIDs.some(id => inFlightIDs.current.has(id));
  const summary = (item: ActivityRow) => activityRowSummary(item, t, (value) =>
    formatZoneInstant(parseActivityTimestamp(value), language, viewerZone, regionalFormats) ?? t('Time unavailable')
  );

  async function toggleRead(item: ActivityRow, read: boolean) {
    if (isUpdating(item)) return;
    for (const id of item.notificationIDs) inFlightIDs.current.add(id);
    setBusyIDs([...inFlightIDs.current]);
    setActionError(null);
    try {
      let failed = false;
      let changed = false;
      let changedOlder = false;
      const recentIDs = new Set(dashboard?.notifications.map(({ id }) => id));
      for (const notificationID of item.notificationIDs) {
        try {
          await setNotificationRead(notificationID, read, { silent: true, previouslyRead: Boolean(item.readAt) });
          setHistory((current) => current ? {
            ...current,
            notifications: current.notifications.map((notice) => notice.id === notificationID
              ? { ...notice, readAt: read ? notice.readAt ?? 'visit' : null }
              : notice),
          } : null);
          changed = true;
          if (!recentIDs.has(notificationID)) changedOlder = true;
        } catch {
          // Keep unavailable IDs visible for refresh/retry without preventing
          // later authorized members of the group from being updated.
          failed = true;
        }
      }
      if (failed) setActionError(copy.updateError);
      // Live acknowledgements update the server's unread count. Re-read it
      // once for the group when any of the writes were outside the dashboard.
      if (changedOlder && !sampleHat) void refresh();
      if (changed) await haptics.select();
    } finally {
      for (const id of item.notificationIDs) inFlightIDs.current.delete(id);
      setBusyIDs([...inFlightIDs.current]);
    }
  }

  function open(item: ActivityRow, isRead: boolean) {
    const updating = isUpdating(item);
    if (!item.href || updating) return;
    if (!isRead) void toggleRead(item, true);
    if (isRead) void haptics.select();
    endLookup();
    const client = mode === 'authenticated' && !sampleHat && isOneCaseNotice(item.copyKey) ? getSupabaseClient() : null;
    if (client) void openItsCase(client, item, item.href);
    else router.push(item.href as never);
  }

  return (
    <Screen refreshing={canRecover ? refreshing : undefined} onRefresh={canRecover ? retry : undefined}>
      {/* #12872 (android-member-071, ios-member-059): the intro is the page's
          own words on the canvas, not a dark filled pill that reads as the
          primary button. */}
      <View style={styles.headerBand}>
        {/* The title row beside Back paints and announces the title. */}
        {bandEcho.duplicate ? null : (
          <Text accessibilityRole="header" style={[styles.bandTitle, { color: theme.foreground }]}>{copy.title}</Text>
        )}
        <Text style={[styles.bandSub, { color: theme.mutedForeground }]}>{copy.subtitle}</Text>
      </View>
      {error ? <StateMessage
        compact
        title={copy.refreshFailedTitle}
        body={nativeCatalogLabel(language, error)}
        action={canRecover
          ? <Button label={copy.tryAgain} variant="secondary" disabled={refreshing} busy={refreshing} onPress={retry} />
          : null}
      /> : null}
      <View style={styles.filterRow} accessibilityRole="tablist">
        {activityFilters.map((entry) => {
          const selected = entry.key === filterKey;
          return (
            <Pressable
              key={entry.key}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              accessibilityLabel={copy.showFilter(entry.key)}
              onPress={() => { endLookup(); void haptics.select(); setFilterKey(entry.key); }}
              style={[
                styles.filterPill,
                selected
                  ? { backgroundColor: theme.primary, borderColor: theme.primary }
                  : { backgroundColor: theme.card, borderColor: theme.border },
              ]}
            >
              <Text style={[styles.filterPillText, { color: selected ? theme.primaryForeground : theme.foreground }]}>{copy.filters[entry.key]}</Text>
            </Pressable>
          );
        })}
      </View>
      {actionError ? <Notice>{actionError}</Notice> : null}
      {canReportEmpty && !canLoadOlder && notifications.length > 0 && fresh.length === 0 && earlier.length === 0 ? (
        <Body muted>{copy.noFilterUpdates(filterKey)}</Body>
      ) : null}
      {canReportEmpty && notifications.length === 0 ? (
        <View style={styles.emptyWrap}>
          <View style={[styles.emptyBadge, { backgroundColor: theme.muted }]}>
            <Ionicons name="checkmark-done-outline" size={44} color={theme.mutedForeground} accessibilityElementsHidden />
          </View>
          <StateMessage title={copy.emptyTitle} body={copy.emptyBody} />
        </View>
      ) : null}
      {fresh.length > 0 ? (
        <View style={styles.section}>
          <Text accessibilityRole="header" style={[styles.sectionLabel, { color: theme.mutedForeground }]}>{copy.fresh}</Text>
          {fresh.map((item) => {
            const looking = openingID === item.id;
            const busy = item.notificationIDs.some(id => busyIDs.includes(id));
            const tint = kindTint(item.kind, theme);
            const unreadLabel = `${copy.unreadLabel(item.title, item.body)}, ${summary(item)}`;
            return (
              <Card key={item.id} style={{ borderColor: theme.primary }}>
                {item.href ? (
                  <Pressable accessibilityRole="button" accessibilityLabel={unreadLabel} disabled={busy || looking} accessibilityState={{ busy: looking, disabled: busy || looking }} onPress={() => open(item, false)}>
                    <NotificationContent item={item} tint={tint} unread unreadLabel={copy.unread} theme={theme} looking={looking} />
                  </Pressable>
                ) : (
                  <View accessible accessibilityLabel={unreadLabel}>
                    <NotificationContent item={item} tint={tint} unread unreadLabel={copy.unread} theme={theme} />
                  </View>
                )}
                <View style={styles.metaRow}>
                  <Body muted fitWords style={styles.metaSummary}>{wrapMeta(summary(item))}</Body>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`${copy.markReadLabel(item.title)}, ${summary(item)}`}
                    accessibilityState={{ busy, disabled: busy }}
                    disabled={busy}
                    onPress={() => { endLookup(); void toggleRead(item, true); }}
                    style={styles.metaAction}
                  >
                    <Text style={[styles.metaActionText, { color: busy ? theme.mutedForeground : theme.primary }]}>{busy ? copy.saving : copy.markRead}</Text>
                  </Pressable>
                </View>
              </Card>
            );
          })}
        </View>
      ) : null}
      {earlier.length > 0 ? (
        <View style={styles.section}>
          <Text accessibilityRole="header" style={[styles.sectionLabel, { color: theme.mutedForeground }]}>{copy.earlier}</Text>
          <Group>
            {earlier.map((item, index) => {
              const looking = openingID === item.id;
              const busy = item.notificationIDs.some(id => busyIDs.includes(id));
              return (
                <GroupRow key={item.id} last={index === earlier.length - 1} highlight={false}>
                  <View style={styles.row}>
                    <View style={[styles.icon, styles.iconSmall, { backgroundColor: theme.muted }]}>
                      <Ionicons name={kindIcons[notificationGlyphRole(item.kind)]} size={18} color={theme.mutedForeground} />
                    </View>
                    <View style={styles.copy}>
                      {item.href ? (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`${copy.openUpdate(item.title, item.body)}, ${summary(item)}`}
                          disabled={busy || looking}
                          accessibilityState={{ busy: looking, disabled: busy || looking }}
                          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                          onPress={() => open(item, true)}
                          style={styles.rowTitleTarget}
                        >
                          <Text numberOfLines={1} style={[styles.rowTitle, { color: theme.foreground }]}>{item.title}</Text>
                        </Pressable>
                      ) : <Text accessible accessibilityLabel={item.body ? `${item.title}, ${item.body}, ${summary(item)}` : `${item.title}, ${summary(item)}`} numberOfLines={1} style={[styles.rowTitle, { color: theme.foreground }]}>{item.title}</Text>}
                      <View style={styles.metaRow}>
                        <Body muted fitWords style={styles.metaSummary}>{wrapMeta(summary(item))}</Body>
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`${copy.markUnreadLabel(item.title)}, ${summary(item)}`}
                          accessibilityState={{ busy, disabled: busy }}
                          disabled={busy}
                          onPress={() => { endLookup(); void toggleRead(item, false); }}
                          style={styles.metaAction}
                        >
                          <Text style={[styles.metaActionText, { color: busy ? theme.mutedForeground : theme.primary }]}>{busy ? copy.saving : copy.markUnread}</Text>
                        </Pressable>
                      </View>
                    </View>
                    {item.href ? <RowEnd looking={looking} theme={theme} /> : <View style={styles.chevronSlot} />}
                  </View>
                </GroupRow>
              );
            })}
          </Group>
        </View>
      ) : null}
      {olderFailed ? <Notice>{copy.olderLoadFailed}</Notice> : null}
      {canLoadOlder ? (
        <Button label={copy.loadOlder} variant="secondary" busy={loadingOlder} onPress={() => { endLookup(); void loadOlder(); }} />
      ) : null}
      <Body muted fitWords>{copy.pushNote}</Body>
    </Screen>
  );
}

// The end of a row that opens something: a spinner while its case is looked up.
// The row itself tells a screen reader that it is busy.
function RowEnd({ looking, theme }: { looking: boolean; theme: ThemeTokens }) {
  return looking
    ? <ActivityIndicator size="small" color={theme.mutedForeground} style={styles.chevron} accessibilityElementsHidden importantForAccessibility="no" />
    : <Ionicons name="chevron-forward" size={CHEVRON_SIZE} color={theme.mutedForeground} style={styles.chevron} accessibilityElementsHidden />;
}

function NotificationContent({ item, tint, unread, unreadLabel, theme, looking = false }: { item: MemberNotification; tint: KindTint; unread: boolean; unreadLabel: string; theme: ThemeTokens; looking?: boolean }) {
  const fit = useWordFit(true, item.title, styles.rowTitle);
  return (
    <View style={styles.row}>
      <View style={[styles.icon, { backgroundColor: tint.fill }]}>
        <Ionicons name={kindIcons[notificationGlyphRole(item.kind)]} size={22} color={tint.glyph} />
      </View>
      <View style={styles.copy}>
        <View style={styles.titleRow}>
          {/* Single unread encoding (brief §D, b02b-29): an update has no
              countable number, and the dot pairs with the kind glyph, so the
              dot is the encoding and the title reads at the same weight as a
              row in Earlier. It used to be dot plus a heavier heading. */}
          <Text accessibilityRole="header" style={[styles.rowTitle, styles.flex, { color: theme.foreground }, fit.style]}
            onLayout={fit.onLayout} allowFontScaling={fit.allowFontScaling}>{item.title}</Text>
          {unread ? <View accessible style={[styles.dot, { backgroundColor: theme.primary }]} accessibilityLabel={unreadLabel} /> : null}
        </View>
        {item.body ? <Body fitWords>{item.body}</Body> : null}
      </View>
      {item.href ? <RowEnd looking={looking} theme={theme} /> : <View style={styles.chevronSlot} />}
    </View>
  );
}

function parseActivityTimestamp(value: unknown): Date | null {
  if (typeof value !== 'string') return null;
  const timestamp = value.trim();
  const match = /^(\d{4}-\d{2}-\d{2})[T ](?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d{2}(?::?\d{2})?)$/u.exec(timestamp);
  if (!match) return null;

  // Date can roll an impossible calendar day into the next month.
  const day = new Date(`${match[1]}T00:00:00Z`);
  if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== match[1]) return null;
  return parseDatabaseTimestamp(timestamp);
}

const TITLE_LINE_HEIGHT = 22;
const META_ACTION_LINE_HEIGHT = 18;
const CHEVRON_SIZE = 18;

const styles = StyleSheet.create({
  heading: { gap: spacing.xs },
  headerBand: { gap: spacing.xs },
  bandTitle: { fontSize: 28, lineHeight: 34, fontWeight: '600', fontFamily: Platform.select({ ios: 'Georgia', default: 'serif' }) },
  // iOS review 2026-09-13 D4: 78% opacity composited to 3.95:1 in Night
  // Shift; the full semantic foreground keeps the pair at AA.
  bandSub: { fontSize: 13.5, lineHeight: 19 },
  filterRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  filterPill: {
    minHeight: minimumTouchTarget,
    borderRadius: radii.pill,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing.lg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterPillText: { fontSize: 13, lineHeight: 18, ...typeface.controlStrong },
  section: { gap: spacing.sm },
  sectionLabel: { fontSize: 13, lineHeight: 18, ...typeface.controlStrong, letterSpacing: 0.4, textTransform: 'uppercase' },
  row: { flexDirection: 'row', gap: spacing.md, alignItems: 'flex-start' },
  copy: { flex: 1, gap: spacing.xs },
  // Record 12862 (android-coordinator-153, android-steward-099): the unread dot
  // sits on the title's first line, not midway down a wrapped title.
  titleRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: spacing.sm },
  icon: { width: minimumTouchTarget, height: minimumTouchTarget, borderRadius: radii.pill, alignItems: 'center', justifyContent: 'center' },
  iconSmall: { width: 36, height: 36 },
  dot: { width: 10, height: 10, borderRadius: 5, marginTop: (TITLE_LINE_HEIGHT - 10) / 2 },
  // Record 12862 (android-admin-191, android-coordinator-049, android-member-075,
  // android-coordinator-156): every row keeps the chevron's slot, so the dot and
  // the Mark unread column stay put on rows that open nothing.
  chevron: { width: CHEVRON_SIZE, marginTop: (TITLE_LINE_HEIGHT - CHEVRON_SIZE) / 2 },
  chevronSlot: { width: CHEVRON_SIZE },
  flex: { flex: 1 },
  // One title weight for New and Earlier rows: unread is the dot's job.
  rowTitle: { fontSize: 16, lineHeight: TITLE_LINE_HEIGHT, ...typeface.control },
  // iOS review 2026-09-13 D3: the title used to be a 22pt press target.
  // Record 12862 (android-advisor-184, android-member-212, android-vp-145): the
  // 48 pt title target overlaps its row instead of floating the title in a band.
  rowTitleTarget: { minHeight: minimumTouchTarget, justifyContent: 'center', marginVertical: -(minimumTouchTarget - TITLE_LINE_HEIGHT) / 2 },
  metaRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  // A date and time never break apart inside themselves ("21 jul 2025, 11 /
  // :28 p. m."): where the action leaves the summary less than a time's width,
  // the action takes the next line.
  metaSummary: { flexGrow: 1, flexShrink: 1, minWidth: 150 },
  // Record 12862 (ios-member-201, ios-steward-541, ios-coordinator-238, ios-advisor-146,
  // android-admin-190, android-advisor-180, android-coordinator-154, android-member-211,
  // android-steward-233, android-vp-140): Mark read keeps its 48 pt target, but the
  // target's empty half-height overlaps the card's gap and padding instead of
  // adding a dead band above and below the date row.
  metaAction: { minHeight: minimumTouchTarget, maxWidth: '100%', justifyContent: 'center', paddingHorizontal: spacing.xs, marginVertical: -(minimumTouchTarget - META_ACTION_LINE_HEIGHT) / 2 },
  metaActionText: { fontSize: 14, lineHeight: META_ACTION_LINE_HEIGHT, ...typeface.controlStrong },
  emptyWrap: { alignItems: 'center', gap: spacing.md },
  emptyBadge: { width: 96, height: 96, borderRadius: radii.md, alignItems: 'center', justifyContent: 'center' },
});
