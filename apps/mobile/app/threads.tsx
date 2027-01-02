import { useRouter } from 'expo-router';
import { PinnedHeaderScreen } from '../src/components/PinnedHeader';
import { ReplyThreadsScreen } from '../src/features/ReplyThreadsScreen';
import { THREADS_COPY, threadLanding } from '../src/lib/nativeReplyThreads';
import { useNativeUi } from '../src/lib/useNativeUi';

export default function ThreadsRoute() {
  const router = useRouter();
  const { language } = useNativeUi();
  return <PinnedHeaderScreen screenName={THREADS_COPY[language].title} language={language}>
    <ReplyThreadsScreen onOpen={(row, reply) => router.push(threadLanding(row, reply))} />
  </PinnedHeaderScreen>;
}
