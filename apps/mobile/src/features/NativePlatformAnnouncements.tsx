import { HomeAccountButton } from './HomeAccountButton';
import { Ionicons } from '@expo/vector-icons';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as React from 'react';
import { useFocusEffect } from 'expo-router';
import { AppState, Pressable, StyleSheet, View } from 'react-native';
import { ANNOUNCEMENT_PAGE, announcementScope, createAnnouncementApi, type AnnouncementApi, type FollowSettings } from '../../../../src/features/platformAnnouncements/api.js';
import { useAnnouncementFeedWith } from '../../../../src/features/platformAnnouncements/useAnnouncementFeed.js';
import { loadGroupTimeZones, zoneForGroup } from '../../../../src/lib/groupTimeZoneModel.js';
import { formatZoneInstant, groupTimeZone, UNSET_GROUP_TIME_ZONE } from '../../../../src/lib/zoneTime.js';
import { Body, Button, Card, Heading, Notice } from '../components/ui';
import { Text } from '../components/Text';
import { wrapMeta } from '../lib/lineBreaks';
import type { NativeLanguage } from '../lib/nativeUiCopy';
import { useNativeUi } from '../lib/useNativeUi';
import { createCapturedSessionRpcClient } from '../services/supabase';
import { useApp } from '../state/AppProvider';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';
import { typeface } from '../theme/typeface';

const notice = "Receive Union Ground product updates in your organization's workspace. Workers can hide these updates. Union Ground sees your organization's follow status, not worker lists or reading activity. Your Admin can stop following at any time.";
// #12824 (ios-admin-167, android-admin-096): the follow control is the
// administrator's own, so its card does not send them to "your administrator".
const followNotice = "Receive Union Ground product updates in your organization's workspace. Workers can hide these updates. Union Ground sees your organization's follow status, not worker lists or reading activity. You can stop following at any time.";

function announcementContext(app: ReturnType<typeof useApp>, language: NativeLanguage | undefined) {
  const { mode, session, organizationID, dashboard, chosenStaffRole, sessionRestricted, locked, privacyCovered, assuranceUnavailable } = app;
  const chapterId = dashboard?.member?.chapterID ?? null;
  const scope = announcementScope({ session, organizationId: organizationID, chapterId,
    hat: chosenStaffRole ?? 'member', locale: language });
  const enabled = mode === 'authenticated' && !sessionRestricted && !locked && !privacyCovered && !assuranceUnavailable;
  return { scope, enabled, session, organizationID, chapterId };
}

export function NativeAnnouncementToggle({ query }: { query: string }) {
  const { language, t } = useNativeUi();
  const { scope, enabled } = announcementContext(useApp(), language);
  const theme = useTheme();
  const [expanded, setExpanded] = useState(false);
  if (!scope || !enabled || query.trim()) return null;
  const title = t('Union Ground updates');
  const description = t('Product announcements');
  return <View style={styles.disclosure}>
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ expanded }}
      onPress={() => setExpanded(value => !value)}
      style={({ pressed }) => [styles.disclosureRow, { backgroundColor: pressed ? theme.muted : theme.card, borderColor: theme.border }]}
    >
      <Ionicons accessible={false} name="megaphone-outline" size={18} color={theme.primary} />
      <View style={styles.disclosureCopy}>
        <Text style={[styles.disclosureTitle, { color: theme.foreground }]}>{title}</Text>
        <Text style={[styles.disclosureDescription, { color: theme.mutedForeground }]}>{description}</Text>
      </View>
      <Ionicons accessible={false} name={expanded ? 'chevron-up' : 'chevron-down'} size={16} color={theme.mutedForeground} />
    </Pressable>
    {expanded ? <NativePlatformAnnouncements /> : null}
  </View>;
}

const styles = StyleSheet.create({
  disclosure: { gap: spacing.sm },
  disclosureRow: {
    flexDirection: 'row', alignItems: 'center', minHeight: minimumTouchTarget, gap: spacing.sm,
    borderWidth: StyleSheet.hairlineWidth, borderRadius: radii.md, paddingHorizontal: spacing.md, paddingVertical: spacing.xs,
  },
  // Record 12862 (android-member-021): the row spans the column like the rows around it; the chevron sits at its end.
  disclosureCopy: { flex: 1 },
  disclosureTitle: { fontSize: 14, lineHeight: 19, ...typeface.controlStrong },
  disclosureDescription: { fontSize: 12, lineHeight: 16, ...typeface.bodyMedium },
});

export function NativePlatformAnnouncements({ settings = false }: { settings?: boolean }) {
  const { language } = useNativeUi();
  // A feed changes with its language. An in-flight follow action keeps its scope.
  const { scope, enabled, session, organizationID, chapterId } = announcementContext(useApp(), settings ? undefined : language);
  const client = useMemo(() => scope && enabled && session ? createCapturedSessionRpcClient(session) : null, [scope, enabled, session]);
  const api = useMemo(() => client && organizationID ? createAnnouncementApi(client, organizationID) : null, [client, organizationID]);
  const readTimeZone = useCallback(async (): Promise<string> => {
    const zones = await loadGroupTimeZones(client);
    const memberClock = zones.released ? zones.memberClock : undefined;
    return memberClock && memberClock.chapterId === chapterId
      ? groupTimeZone(memberClock.timeZone)
      : zoneForGroup(zones, { chapterId });
  }, [client, chapterId]);
  if (!scope || !api) return null;
  return settings ? <NativeAnnouncementFollow key={scope} api={api} /> : <NativeAnnouncementReader key={scope} api={api} readTimeZone={readTimeZone} />;
}

export function NativeAnnouncementReader({ api, readTimeZone }: { api: AnnouncementApi; readTimeZone?: () => Promise<string> }) {
  const { language, regionalFormats, t } = useNativeUi();
  const [timeZone, setTimeZone] = useState(UNSET_GROUP_TIME_ZONE);
  useEffect(() => {
    if (!readTimeZone) return;
    let live = true;
    void readTimeZone().then((zone) => { if (live) setTimeZone(zone); });
    return () => { live = false; };
  }, [readTimeZone]);
  const { state, refresh, clear, preference } = useAnnouncementFeedWith(React, api, language, false, { keepOnFailedSave: true });
  useFocusEffect(useCallback(() => {
    let focused = true;
    void refresh();
    const listener = AppState.addEventListener('change', next => {
      if (!focused) return;
      if (next === 'active') void refresh(); else clear();
    });
    return () => { focused = false; listener.remove(); clear(); };
  }, [refresh, clear]));
  return <Card>
    <Heading level={2}>{t('Union Ground updates')}</Heading>
    <Body>{t(notice)}</Body>
    <Button label={t('Refresh updates')} variant="secondary" disabled={state.loading || state.busy} disabledReason={state.loading ? t('Loading…') : t('Saving your product updates preference…')} onPress={() => { void refresh(); }} />
    <Button label={t(state.hidden ? 'Show these updates' : 'Hide these updates')} variant="secondary" disabled={state.loading || state.busy} disabledReason={state.loading ? t('Loading…') : t('Saving your product updates preference…')} onPress={() => { void preference(!state.hidden); }} />
    {state.saveFailed ? <Notice>{t('Your choice could not be saved. Try again.')}</Notice> : null}
    {state.loading ? <Body>{t('Loading updates…')}</Body> : null}
    {state.error ? <Notice>{t('Updates are unavailable. Refresh to try again.')}</Notice> : null}
    {state.hidden ? <Body>{t('Product updates are hidden for you.')}</Body> : null}
    {state.expired ? <Body>{t('Refresh to check for current updates.')}</Body> : null}
    {!state.loading && !state.error && !state.saveFailed && !state.hidden && !state.expired && !state.items.length ? <Body>{t('No product updates to show.')}</Body> : null}
    {state.items.map(item => <View key={`${state.generation}:${item.id}`} style={{ gap: spacing.sm }}>
      <Heading level={3}>{item.title}</Heading><Body>{item.body}</Body>
      <Body muted>{wrapMeta(formatZoneInstant(item.publishedAt, language, timeZone, regionalFormats)) || t('time unavailable')}</Body>
    </View>)}
    {state.items.length === ANNOUNCEMENT_PAGE ? <Button label={t('Older updates')} variant="secondary" disabled={state.busy} disabledReason={t('Wait for the current action to finish.')} onPress={() => { void refresh(state.items.at(-1)); }} /> : null}
  </Card>;
}

export function NativeAnnouncementFollow({ api }: { api: AnnouncementApi }) {
  const { t } = useNativeUi();
  const [settings, setSettings] = useState<FollowSettings | null>(null);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  // The generation a follow answer produced; its acknowledgement shows only
  // while that state is the one on screen.
  const [savedGeneration, setSavedGeneration] = useState<number | null>(null);
  const [confirm, setConfirm] = useState(false);
  // The settings read is keyed to the api, so a renewed api (a refreshed token
  // for the same scope) reads again. The follow write has its own run that
  // only leaving the screen retires, so that read never drops a follow still
  // writing or its acknowledgement.
  const run = useRef(0);
  const followRun = useRef(0);
  const working = useRef(false);
  // The server's generation only grows (a follow makes it odd, a revoke the
  // next even number), so every read, follow answer and failure reload installs
  // its settings only when they are not older than the newest already
  // installed: a late answer never replaces another administrator's newer
  // change (#9391), and an equal one is the same state.
  const newest = useRef(-1);
  const install = useCallback((next: FollowSettings) => {
    if (next.generation < newest.current) return false;
    newest.current = next.generation;
    setSettings(next);
    return true;
  }, []);
  const load = useCallback(async () => {
    const current = ++run.current;
    setSettings(null); setError(false);
    try { const result = await api.settings(); if (run.current === current) install(result); }
    catch (cause) { if (run.current === current && !(cause as { denied?: boolean })?.denied) setError(true); }
  }, [api, install]);
  const latestLoad = useRef(load);
  latestLoad.current = load;
  useFocusEffect(useCallback(() => { void load(); return () => { run.current += 1; setSettings(null); }; }, [load]));
  useFocusEffect(useCallback(() => () => { followRun.current += 1; }, []));
  async function follow(enabled: boolean) {
    if (working.current || !settings) return;
    working.current = true; setBusy(true); setSavedGeneration(null); setConfirm(false);
    const current = ++followRun.current;
    try {
      const result = await api.follow(enabled, settings.generation);
      // An answer older than the state on screen installs nothing and shows no
      // acknowledgement: the write happened, but a newer change replaced it.
      if (followRun.current === current) { if (install(result)) setSavedGeneration(result.generation); setError(false); }
    }
    // Leaving the screen during the reload retires the failure line with it.
    catch { if (followRun.current === current) { await latestLoad.current(); if (followRun.current === current) setError(true); } }
    finally { working.current = false; setBusy(false); }
  }
  if (!settings && !error) return null;
  return <Card>
    <Heading level={2}>{t('Organization product updates')}</Heading>
    <Body>{t(followNotice)}</Body>
    {error ? <Notice>{t('Updates are unavailable. Refresh to try again.')}</Notice> : null}
    {settings ? <>
      <Body>{t(settings.enabled ? 'Your organization is following product updates.' : 'Your organization is not following product updates.')}</Body>
      {confirm ? <>
        <Body>{t('Stop following for everyone in your organization? Previous updates will no longer be available and new deliveries will stop.')}</Body>
        <HomeAccountButton label={t('Stop following for everyone')} variant="danger" busy={busy} disabled={busy} onPress={() => { void follow(false); }} />
        <HomeAccountButton label={t('Cancel')} variant="quiet" disabled={busy} disabledReason={t('Saving your product updates preference…')} onPress={() => setConfirm(false)} />
      </> : <HomeAccountButton label={t(settings.enabled ? 'Stop following' : 'Follow product updates')} variant={settings.enabled ? 'destructive' : 'secondary'} busy={busy} disabled={busy} onPress={() => settings.enabled ? setConfirm(true) : void follow(true)} />}
    </> : null}
    {settings && savedGeneration === settings.generation ? <Body>{t('Preference saved.')}</Body> : null}
    <HomeAccountButton label={t('Refresh updates')} variant="secondary" disabled={busy} disabledReason={t('Saving your product updates preference…')} onPress={() => { void load(); }} />
  </Card>;
}
