import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useNativeUi } from '../lib/useNativeUi';
import { useAlertAnnouncement } from '../lib/useAlertAnnouncement';
import { spacing } from '../theme/tokens';
import { Button, Notice } from './ui';
import { useNoticeInView } from './useNoticeInView';

/** Record 17130: words whose send was never answered, after their form was left (src/lib/unansweredSends.ts). */
export function UnansweredWords({ line, said, entry = null, children, onPutBack, onDiscard }: { line: string; /** Said aloud instead: never the words themselves. */ said?: string; /** The unanswered send itself: it comes into view once. */ entry?: object | null; children?: ReactNode; onPutBack?: () => void; onDiscard: () => void }) {
  const { t } = useNativeUi();
  // Said aloud without the words themselves, which somebody nearby could hear (#15979).
  useAlertAnnouncement(said ?? t('We couldn’t confirm something you sent from this page.'), entry);
  const inView = useNoticeInView(entry);
  return (
    <View ref={inView} collapsable={false} style={styles.stack}>
      <Notice accessibilityRole="alert" announce={false}>{line}</Notice>
      {children}
      <View style={styles.actions}>
        {onPutBack ? <Button label={t('Put it back')} variant="secondary" onPress={onPutBack} /> : null}
        <Button label={t('Discard')} variant="quiet" onPress={onDiscard} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: spacing.sm },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
});
