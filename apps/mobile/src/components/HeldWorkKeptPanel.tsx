import { useState, type ComponentProps, type ComponentType } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  archiveOwnHeldText, discardOwnHeldText, restoreOwnHeldText, useOwnHeldArchive, useOwnHeldText,
} from '../lib/resumeDraftHolder';
import { useAlertAnnouncement } from '../lib/useAlertAnnouncement';
import { useNativeUi } from '../lib/useNativeUi';
import { useApp } from '../state/AppProvider';
import { elevation } from '../theme/elevation';
import { useTheme } from '../theme/ThemeProvider';
import { radii, spacing } from '../theme/tokens';
import { HomeAccountButton } from '../features/HomeAccountButton';
import { Body, Button, Card, Heading } from './ui';

type ActionButtonComponent = ComponentType<ComponentProps<typeof Button>>;

// #9369: one shell panel, outside every protected screen and route. After a
// read that got no answer at all it shows the signed-in person only their own
// words. Unsent words can be archived; unresolved sends keep Discard. It reads nothing from the
// server and restores no access fact, so the screens behind it stay exactly
// as concealed as the failed read left them.
export function HeldWorkKeptPanel() {
  const { session, locked, privacyCovered } = useApp();
  const { t } = useNativeUi();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const userID = session?.user.id ?? null;
  const held = useOwnHeldText(userID);
  const archived = useOwnHeldArchive(userID, 'recovery');
  const visible = !locked && !privacyCovered;
  const warning = t('This may already have been sent.');
  const uncertainInvitation = visible ? held.find((row) => row.entry.key.surface === 'invitation' && row.uncertain) : undefined;
  useAlertAnnouncement(uncertainInvitation ? warning : null, uncertainInvitation?.entry.key.id);
  if (!visible || !userID || (held.length === 0 && archived.length === 0)) return null;
  return (
    <View
      testID="held-work-panel"
      accessibilityLabel={t('Your unsent words')}
      style={[styles.panel, elevation.level3, { backgroundColor: theme.card, borderColor: theme.border, bottom: insets.bottom + spacing.xl }]}
    >
      <Heading level={2}>{t('Your unsent words')}</Heading>
      <Body muted>{t('We could not reach the server. This shows only what you typed on this phone.')}</Body>
      <ScrollView style={styles.list}>
        <RecoveryDrafts key={userID} userID={userID} held={held} archived={archived} />
      </ScrollView>
    </View>
  );
}

function RecoveryDrafts({ userID, held, archived }: {
  userID: string;
  held: ReturnType<typeof useOwnHeldText>;
  archived: ReturnType<typeof useOwnHeldArchive>;
}) {
  const { t } = useNativeUi();
  const [confirm, setConfirm] = useState<(typeof held)[number]['entry'] | null>(null);
  const [showArchive, setShowArchive] = useState(false);
  const archiveOpen = showArchive && archived.length > 0;
  return <>
    {archived.length > 0 && <Button
      label={t(archiveOpen ? 'Back to unsent drafts' : 'Archived drafts')}
      variant="secondary"
      onPress={() => { setConfirm(null); setShowArchive(!archiveOpen); }}
    />}
    {archiveOpen ? <ArchivedDraftList rows={archived} onRestore={(id) => {
      if (restoreOwnHeldText(userID, id, 'recovery') && archived.length === 1) setShowArchive(false);
    }} /> : held.map((row) => (
      <View key={row.entry.key.id} style={styles.item}>
        <Body muted>{t(row.label)}</Body>
        {row.lines.map((line, index) => <Body key={index}>{line}</Body>)}
        {row.uncertain ? <>
          <Body muted accessibilityRole="alert">{t('This may already have been sent.')}</Body>
          <Button
            label={t('Discard')}
            variant="secondary"
            testID="held-work-discard"
            disabled={!row.canDiscard}
            disabledReason={t('Still sending. You can discard this once the send finishes or fails.')}
            onPress={() => { discardOwnHeldText(row.entry); }}
          />
        </> : confirm === row.entry && row.canArchive ? <>
          <Body>{t('Archive this draft? You can restore it from Account during this session.')}</Body>
          <Button label={t('Confirm archive')} onPress={() => {
            archiveOwnHeldText(userID, row.entry);
            setConfirm(null);
          }} />
          <Button label={t('Cancel')} variant="secondary" onPress={() => setConfirm(null)} />
        </> : <Button label={t('Archive')} variant="secondary" disabled={!row.canArchive}
          disabledReason={t('The archive is full. Restore a draft to make room.')}
          onPress={() => setConfirm(row.entry)} />}
      </View>
    ))}
  </>;
}

// Account is the stable way back to the session archive after reconnection.
// It becomes available only when the original access scope is confirmed.
export function HeldWorkArchiveCard() {
  const { session, locked, privacyCovered, sessionRestricted } = useApp();
  const userID = session?.user.id ?? null;
  const archived = useOwnHeldArchive(userID, 'active');
  if (!userID || locked || privacyCovered || sessionRestricted || archived.length === 0) return null;
  return <AccountDraftArchive key={userID} userID={userID} rows={archived} />;
}

function AccountDraftArchive({ userID, rows }: { userID: string; rows: ReturnType<typeof useOwnHeldArchive> }) {
  const { t } = useNativeUi();
  const [open, setOpen] = useState(false);
  return <Card>
    <Heading level={3}>{t('Archived drafts')}</Heading>
    <Body muted>{t('Restore a draft to return it to its original screen. Archived drafts stay in this session.')}</Body>
    <HomeAccountButton label={t(open ? 'Hide archived drafts' : 'Show archived drafts')} variant="secondary"
      onPress={() => setOpen(!open)} />
    {open && <ArchivedDraftList rows={rows} ActionButton={HomeAccountButton} onRestore={(id) => { restoreOwnHeldText(userID, id, 'active'); }} />}
  </Card>;
}

function ArchivedDraftList({ rows, onRestore, ActionButton = Button }: {
  rows: ReturnType<typeof useOwnHeldArchive>;
  onRestore: (id: number) => void;
  ActionButton?: ActionButtonComponent;
}) {
  const { t } = useNativeUi();
  return rows.map((row) => <View key={row.id} style={styles.item}>
    <Body muted>{t(row.label)}</Body>
    {row.lines.map((line, index) => <Body key={index}>{line}</Body>)}
    <ActionButton label={t('Restore')} variant="secondary" disabled={!row.canRestore}
      disabledReason={t('Finish the current draft before restoring this one.')}
      onPress={() => onRestore(row.id)} />
  </View>);
}

const styles = StyleSheet.create({
  panel: {
    position: 'absolute', left: spacing.md, right: spacing.md, maxHeight: '55%',
    borderWidth: 1, borderRadius: radii.cardRadius, padding: spacing.lg, gap: spacing.sm,
  },
  list: { flexGrow: 0 },
  item: { gap: spacing.xs, paddingVertical: spacing.sm },
});
