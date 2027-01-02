import { useIsFocused, useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { useBusinessRequests, useBusinessWriter } from '../lib/useBusinessWriter';
import { useNativeUi } from '../lib/useNativeUi';
import { nativeThreadsApi, threadScope, THREADS_COPY } from '../lib/nativeReplyThreads';
import { parseThreadPracticeMarks, threadPracticeMarks, visitUnreadTotal } from '../lib/replyThreadPractice';
import type { MessagesTile, MessagesTileCount } from '../lib/messagesHomeTiles';
import { useApp } from '../state/AppProvider';

export function useThreadsTile(): MessagesTile | null {
  const app = useApp();
  const scope = threadScope(app);
  const writer = useBusinessWriter();
  const requests = useBusinessRequests(writer, scope);
  const { language } = useNativeUi();
  const router = useRouter();
  // Read again whenever Messages regains focus, as the Messages screen does (useIsFocused).
  const focused = useIsFocused();
  const [read, setRead] = useState<{ scope: string; count: MessagesTileCount } | null>(null);
  const enabled = app.mode === 'authenticated' && !app.sessionRestricted && !app.sessionRestrictionPending;
  // In the shared demo, the visit's practice marks count as read, exactly as the
  // Threads list shows them; a new mark reads the count again.
  const marksKey = JSON.stringify(threadPracticeMarks(app.sharedDemoVisit, scope));
  const load = useCallback(async () => {
    if (!enabled) return;
    const ticket = requests.begin();
    // Ledger 1791 item 3: a read again keeps the count it shows until the new
    // one arrives, so the number does not blank every 30 seconds.
    setRead((shown) => shown?.scope === scope ? shown : { scope, count: 'loading' });
    try {
      const api = nativeThreadsApi(writer, ticket.isCurrent);
      const { total, held } = await visitUnreadTotal(await api.count(), parseThreadPracticeMarks(marksKey), (mark) => api.newerThan(mark), () => api.count());
      if (ticket.isCurrent()) setRead({ scope, count: Math.max(0, total - held) });
    } catch { if (ticket.isCurrent()) setRead({ scope, count: 'failed' }); }
  }, [enabled, marksKey, requests, scope, writer]);
  // Ledger 1791 item 3: it reads, every 30 seconds and on a return to the app,
  // only while Messages is in view, as the Later tile does.
  useEffect(() => {
    if (!focused) return;
    void load();
    const subscription = AppState.addEventListener('change', state => { if (state === 'active') void load(); });
    const timer = setInterval(() => { if (AppState.currentState === 'active') void load(); }, 30_000);
    return () => { clearInterval(timer); subscription.remove(); };
  }, [focused, load]);
  if (!enabled) return null;
  const count = read?.scope === scope ? read.count : 'loading';
  return { key: 'threads', label: THREADS_COPY[language].title, count,
    ...(typeof count === 'number' ? { spokenCount: THREADS_COPY[language].count(count) } : {}),
    onPress: () => router.push('/threads' as never) };
}
