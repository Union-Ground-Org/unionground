import { useEffect, useId } from 'react';
import { View } from 'react-native';
import { useAccessibilityAnnouncementQueue } from '../lib/announce';
import { useNativeUi } from '../lib/useNativeUi';
import type { DemoPracticeMessage } from '../state/useSharedDemoVisit';
import { useTheme } from '../theme/ThemeProvider';
import { typeface } from '../theme/typeface';
import { Text } from './Text';

const bodyText = { ...typeface.body, fontSize: 16, lineHeight: 23 };

export function DemoMessageEchoes({ messages }: { messages?: readonly DemoPracticeMessage[] }) {
  const { t } = useNativeUi();
  const theme = useTheme();
  const notice = t('Practice only: kept for this demo visit, and nothing was saved.');
  const latestMessage = messages?.at(-1);
  const announcePractice = useAccessibilityAnnouncementQueue(useId());
  // A11Y-UNIONGROUND-NATIVE-SCREEN-READER-MISSES-OUTCOMES-AND-CONTROLS-20261129:
  // each practice message is answered aloud on both platforms. The line's
  // live region was a View flattened away on Android, so TalkBack heard
  // nothing (#10918).
  useEffect(() => {
    if (latestMessage) return announcePractice(notice);
  }, [announcePractice, latestMessage, notice]);
  if (!messages?.length) return null;
  return <View>
    <Text style={[bodyText, { color: theme.mutedForeground }]}>{notice}</Text>
    {messages.map((message) => <Text key={message.sequence} style={[bodyText, { color: theme.foreground }]}>{message.body}</Text>)}
  </View>;
}
