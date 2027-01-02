import { StyleSheet, View } from 'react-native';
import { useNativeUi } from '../lib/useNativeUi';
import type { SentRow, UnansweredMessagesState } from '../lib/unansweredMessages';
import { useTheme } from '../theme/ThemeProvider';
import { spacing } from '../theme/tokens';
import { Text } from './Text';
import { Notice } from './ui';
import { UnansweredWords } from './UnansweredWords';

// Enough to know which message is meant; the field gets all of it back.
const QUOTE = 90;
const quoted = (body: string) => { const points = [...body]; return points.length > QUOTE ? `${points.slice(0, QUOTE).join('').trimEnd()}…` : body; };

/** Record 17151: messages of this chat that were never answered and are not in its field. */
export function UnansweredMessages<D>({ lost }: { lost: UnansweredMessagesState<D> }) {
  const { t } = useNativeUi();
  const theme = useTheme();
  const line = (row: SentRow<D>) => {
    const { refused, keyless, body } = row.sent;
    const gone = refused ? null : lost.goneLine(row);
    if (gone) return t(gone);
    if (!lost.canPutBack(row)) return t(refused ? 'Your message was not sent. You can copy it from here:' : 'We couldn’t confirm that this message was sent. You can copy it from here:');
    if (refused) return t('Your message “{text}” was not sent.', { text: quoted(body) });
    return keyless
      ? t('We couldn’t confirm that your message “{text}” was sent. Check this chat before you send it again.', { text: quoted(body) })
      : t('We couldn’t confirm that your message “{text}” was sent. If you send it again, it arrives only once.', { text: quoted(body) });
  };
  return lost.rows.length ? <View style={styles.stack} testID="unanswered-messages">
    {lost.rows.map((row) => (row.state === 'sending'
      ? <Notice key={row.id} spoken={t('One of your messages here is still being sent.')}>{t('Your message “{text}” is still being sent.', { text: quoted(row.sent.body) })}</Notice>
      : <UnansweredWords key={row.id} line={line(row)} said={row.sent.refused ? t('One of your messages here was not sent.') : undefined}
        onPutBack={lost.canPutBack(row) && lost.fieldFree ? () => lost.putBack(row) : undefined} onDiscard={() => lost.forget(row)}>
        {lost.canPutBack(row)
          ? lost.fieldFree ? null : <Text style={{ color: theme.mutedForeground }}>{t('To put it back, first send or clear the words in the field.')}</Text>
          : <Text selectable style={[styles.words, { color: theme.foreground }]}>{row.sent.body}</Text>}
      </UnansweredWords>))}
  </View> : null;
}

const styles = StyleSheet.create({
  stack: { gap: spacing.sm },
  words: { fontSize: 16, lineHeight: 22 },
});
