// REQ-UG-HOME-OVERRIDE-UNREAD-STEWARD-MESSAGE-20261001: the newest unread
// committee message and the newest unread broadcast sit at the top of the live
// Home until the worker opens or marks them read, as the old worker home's
// override slot did. The server decides what qualifies and enforces the
// organization switch (get_member_home_takeover). Home stays usable if the
// read fails; a temporary failure gets a retry in the card's slot.

import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useEffect, useState, type ReactElement, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from '../../components/Text';

import { Body, ButtonRow, Card, Heading, Notice } from '../../components/ui';
import { HomeAccountButton as Button } from '../HomeAccountButton';
import { useWordFit } from '../../components/useWordFit';
import { formatZoneInstant } from '../../../../../src/lib/zoneTime.js';
import { parseDatabaseTimestamp } from '../../lib/evidenceTimestamp';
import type { HomeTakeover } from '../../lib/memberHomeShared';
import { nativeUiText } from '../../lib/nativeUiCopy';
import { noticeSenderLabel, stewardSenderLabel } from '../../lib/noticeSender';
import { messageWords } from '../../lib/messageInboxCopy';
import { useNativeUi } from '../../lib/useNativeUi';
import { useSessionViewerTimeZone } from '../../lib/useSessionViewerTimeZone';
import { haptics } from '../../services/haptics';
import { loadMemberHomeTakeover, markMemberBroadcastRead } from '../../services/memberHome';
import { markConversationRead } from '../../services/supabase';
import { captureSessionWriter } from '../../services/supabase';
import { useApp } from '../../state/AppProvider';
import { useTheme } from '../../theme/ThemeProvider';
import { radii, spacing } from '../../theme/tokens';

import { typeface } from '../../theme/typeface';
const EMPTY: HomeTakeover = { enabled: false, message: null, broadcast: null };

export function takeoverUnreadSignature(conversations: readonly { id: string; unreadCount: number }[]): string {
  return conversations.map((item) => `${item.id}:${item.unreadCount}`).sort().join('|');
}

// "ANNOUNCEMENT" split between letters at the largest iPhone text size
// (ledger 381): the label grows only while its longest word fits its line.
function Eyebrow({ children, color }: { children: string; color: string }) {
  const fit = useWordFit(true, children, styles.eyebrow, 'caps');
  return (
    <Text onLayout={fit.onLayout} allowFontScaling={fit.allowFontScaling} style={[styles.eyebrow, { color }, fit.style]}>
      {children}
    </Text>
  );
}

type HomeTakeoverSlots = {
  message: ReactElement | null;
  broadcast: ReactElement | null;
  broadcastID: string | null;
  isBroadcastDismissed: (id: string) => boolean;
};
type HomeTakeoverProps = {
  enabled?: boolean;
  render?: (updates: HomeTakeoverSlots) => ReactNode;
};

export function HomeTakeoverUpdates({ message, broadcast }: Pick<HomeTakeoverSlots, 'message' | 'broadcast'>) {
  const { t } = useNativeUi();
  return message || broadcast ? (
    <View style={styles.section} accessibilityLabel={t('Unread updates')}>
      {message}
      {broadcast}
    </View>
  ) : null;
}

export function HomeTakeoverCards(props: HomeTakeoverProps = {}) {
  const app = useApp();
  return <HomeTakeoverContent key={app.sharedDemoVisit?.key ?? app.session?.user.id ?? 'ordinary'} app={app} {...props} />;
}

function HomeTakeoverContent({ app, enabled = true, render }: HomeTakeoverProps & { app: ReturnType<typeof useApp> }) {
  const router = useRouter();
  const theme = useTheme();
  const { mode, session, sampleHat, sharedDemoVisit, dashboard, refresh, captureAuthenticatedSessionGuard } = app;
  const language = app.memberLanguage ?? dashboard?.member?.language ?? 'en';
  const t = nativeUiText(language);
  const [read, setRead] = useState<{ session: typeof session; reload: number; value: HomeTakeover; failed: boolean } | null>(null);
  const [dismissed, setDismissed] = useState<readonly string[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const { viewerZone } = useSessionViewerTimeZone(reload);
  const signature = takeoverUnreadSignature(dashboard?.conversations ?? []);

  useEffect(() => {
    if (!enabled || mode !== 'authenticated' || !session?.access_token) {
      setRead(null);
      return undefined;
    }
    let active = true;
    void loadMemberHomeTakeover(session)
      .then((value) => { if (active) setRead({ session, reload, value, failed: false }); })
      .catch(() => { if (active) setRead({ session, reload, value: EMPTY, failed: true }); });
    return () => { active = false; };
  }, [enabled, mode, session, signature, reload]);

  const current = enabled && mode === 'authenticated' && read?.session === session ? read : null;
  const visibleTakeover = current?.value ?? EMPTY;
  const isDismissed = (key: string) => dismissed.includes(key) || (sharedDemoVisit?.dismissed.includes(key) ?? false);
  const message = visibleTakeover.message && !isDismissed(`m:${visibleTakeover.message.id}`) ? visibleTakeover.message : null;
  const broadcast = visibleTakeover.broadcast && !isDismissed(`b:${visibleTakeover.broadcast.id}`) ? visibleTakeover.broadcast : null;
  const updateTime = (value: string): string => formatZoneInstant(parseDatabaseTimestamp(value), language, viewerZone, app.regionalFormats) ?? t('Time unavailable');

  async function markRead(key: string, write: (userID: string) => Promise<void>) {
    const userID = session?.user.id;
    if (!userID || busy) return;
    // A shared demo visitor can dismiss this card on this phone for this visit.
    if (sampleHat) {
      void haptics.success();
      sharedDemoVisit?.dismiss(key);
      return;
    }
    const current = captureAuthenticatedSessionGuard();
    setBusy(key);
    setFailed(null);
    try {
      await write(userID);
      if (!current()) return;
      void haptics.success();
      setDismissed((items) => [...items, key]);
      setReload((value) => value + 1);
      void refresh();
    } catch {
      if (current()) setFailed(key);
    } finally {
      if (current()) setBusy(null);
    }
  }

  const updates: HomeTakeoverSlots = {
    broadcastID: broadcast?.id ?? null,
    isBroadcastDismissed: (id) => isDismissed(`b:${id}`),
    message: message ? (
      <Card accent={theme.primary} style={styles.card}>
        <View style={styles.head}>
          <Ionicons name="mail-outline" size={EYEBROW_ICON_SIZE} color={theme.primary} style={styles.headIcon} accessibilityElementsHidden />
          <Text style={[styles.eyebrow, { color: theme.mutedForeground }]}>{t('MESSAGE FROM YOUR COMMITTEE')} · {updateTime(message.createdAt)}</Text>
        </View>
        <Heading level={2}>{message.senderName ? t('{name} wrote to you', { name: stewardSenderLabel(message.senderName, 'steward', t) }) : t('The committee wrote to you')}</Heading>
        <Body>{message.truncated ? `${message.body.trimEnd()}…` : messageWords(message.body, t)}</Body>
        {/* Ledger 1774: ButtonRow fits the words of the shared Button only, and these are the area 11 adapter,
            so each asks for the fit itself: at large text sizes a label grows only while its longest word fits. */}
        <ButtonRow>
          <Button
            label={t('Open conversation')}
            fitWords
            onPress={() => { void haptics.select(); router.push(`/conversation/${message.conversationId}`); }}
          />
          <Button
            label={t('Mark read')}
            fitWords
            variant="secondary"
            busy={busy === `m:${message.id}`}
            disabled={busy !== null} disabledReason={t('Wait for the other update to be marked read.')}
            onPress={() => { void markRead(`m:${message.id}`, (userID) => markConversationRead(captureSessionWriter(session), userID, message.conversationId)); }}
          />
        </ButtonRow>
        {failed === `m:${message.id}` ? <Notice>{t('That couldn’t be marked read. Try again.')}</Notice> : null}
      </Card>
    ) : null,
    broadcast: broadcast ? (
      <Card accent={theme.accent} style={styles.card}>
        <View style={styles.head}>
          <Ionicons name="megaphone-outline" size={EYEBROW_ICON_SIZE} color={theme.primary} style={styles.headIcon} accessibilityElementsHidden />
          <Eyebrow color={theme.mutedForeground}>
            {`${t(broadcast.audience === 'chapter' ? 'CAMPAIGN ANNOUNCEMENT' : 'ANNOUNCEMENT')} · ${updateTime(broadcast.publishedAt)}`}
          </Eyebrow>
        </View>
        <Heading level={2}>{broadcast.title}</Heading>
        {broadcast.sender ? <Body muted>{noticeSenderLabel(broadcast.sender, t)}</Body> : null}
        {broadcast.body ? <Body>{broadcast.truncated ? `${broadcast.body.trimEnd()}…` : broadcast.body}</Body> : null}
        <View style={styles.actions}>
          <Button
            label={t('Mark read')}
            variant="secondary"
            busy={busy === `b:${broadcast.id}`}
            disabled={busy !== null} disabledReason={t('Wait for the other update to be marked read.')}
            onPress={() => { void markRead(`b:${broadcast.id}`, (userID) => markMemberBroadcastRead(userID, broadcast.id)); }}
          />
        </View>
        {failed === `b:${broadcast.id}` ? <Notice>{t('That couldn’t be marked read. Try again.')}</Notice> : null}
      </Card>
    ) : null,
  };
  const content = render ? render(updates) : <HomeTakeoverUpdates {...updates} />;
  return (
    <>
      {current?.failed ? (
        <View style={styles.section}>
          <Notice>{t('We couldn’t load unread updates.')}</Notice>
          <Button label={t('Try again')} variant="secondary" busy={current.reload !== reload} onPress={() => setReload((value) => value + 1)} />
        </View>
      ) : null}
      {content}
    </>
  );
}

const EYEBROW_LINE_HEIGHT = 15;
const EYEBROW_ICON_SIZE = 18;

const styles = StyleSheet.create({
  section: { gap: spacing.sm },
  // Record 12862 (android-vp-093): the text column matches the cards around
  // it; #12869: the stripe is the Card's accent, drawn inside its clip.
  card: { gap: spacing.sm, borderRadius: radii.md },
  // Record 12862 (android-advisor-118, android-member-174, android-steward-179): the
  // icon sits on the eyebrow's first line, not midway down a wrapped eyebrow.
  head: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.xs },
  headIcon: { marginTop: (EYEBROW_LINE_HEIGHT - EYEBROW_ICON_SIZE) / 2 },
  eyebrow: { flex: 1, fontSize: 11, lineHeight: EYEBROW_LINE_HEIGHT, ...typeface.controlStrong, letterSpacing: 0.8 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
});
