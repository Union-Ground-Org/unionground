import { useRouter } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';

import { Body, Card, Heading } from './ui';
import { nativeTaskConversationRoute } from '../lib/connectedWorkflowRoutes';
import { useNativeUi } from '../lib/useNativeUi';
import { taskDiscussionChapterNames, type TaskDiscussion } from '../lib/taskDiscussions';
import { useApp } from '../state/AppProvider';
import { minimumTouchTarget, spacing } from '../theme/tokens';

// Messages > Task discussions: every chapter task conversation the person has
// sent or received a message in, with or without a staff role, newest first.
// Messages owns the list (useTaskDiscussions) and its search, so its result
// count and empty state include these rows. Each row opens the task
// conversation screen, which re-checks access
// (BUG-UNIONGROUND-NATIVE-CASE-ROWS-AND-TASK-TITLES-DO-NOT-OPEN-20261111).
export function TaskDiscussionsSection({ items, failed, onOpen }: {
  items: readonly TaskDiscussion[]; failed: boolean; onOpen?: (href: string) => void;
}) {
  const router = useRouter();
  const { t } = useNativeUi();
  const { chapterMemberships } = useApp();
  if (items.length === 0) {
    return failed ? <Body muted>{t('Task discussions could not load. Pull down to try again.')}</Body> : null;
  }
  const chapterNames = taskDiscussionChapterNames(chapterMemberships);
  return (
    <View style={styles.section}>
      <Heading level={2}>{t('Task discussions')}</Heading>
      {items.map((item) => {
        const chapterName = item.chapterID ? chapterNames.get(item.chapterID) : undefined;
        const preview = item.latestFromYou ? t('You: {body}', { body: item.latestPreview }) : item.latestPreview;
        return (
          <Pressable
            key={item.taskID}
            accessibilityRole="button"
            accessibilityLabel={`${item.title}${chapterName ? `, ${chapterName}` : ''}. ${preview}`}
            accessibilityHint={t('Opens this task discussion.')}
            onPress={() => {
              const href = nativeTaskConversationRoute(item.taskID);
              if (!href) return;
              if (onOpen) onOpen(href);
              else router.push(href as never);
            }}
            style={({ pressed }) => [styles.row, { opacity: pressed ? 0.82 : 1 }]}
          >
            <Card>
              <Heading level={3}>{item.title}</Heading>
              {chapterName ? <Body muted>{chapterName}</Body> : null}
              <Body numberOfLines={2}>{preview}</Body>
            </Card>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: spacing.sm },
  row: { minHeight: minimumTouchTarget },
});
