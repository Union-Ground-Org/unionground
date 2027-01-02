import { useIsFocused, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { useApp } from '../state/AppProvider';
import { laterCount, laterRpc, laterScope } from '../lib/later';
import { laterCopy } from '../lib/laterCopy';
import type { MessagesTile } from '../lib/messagesHomeTiles';
import { useNativeUi } from '../lib/useNativeUi';
import { useBusinessWriter } from '../lib/useBusinessWriter';
import { useRequestGeneration } from '../lib/useRequestGeneration';

export function useLaterTile(): MessagesTile | null {
  const app = useApp();
  const router = useRouter();
  const focused = useIsFocused();
  const { language } = useNativeUi();
  const copy = laterCopy[language];
  const writer = useBusinessWriter();
  const scope = laterScope(app);
  const requests = useRequestGeneration(focused && !app.refreshing ? scope : null);
  const [reading, setReading] = useState<{ owner: typeof requests; count: number | 'failed' } | null>(null);
  useEffect(() => {
    if (!scope || !focused || app.refreshing) return;
    const ticket = requests.begin();
    void laterRpc(writer, ticket, 'count_member_later').then(laterCount).then(
      count => { if (ticket.isCurrent()) setReading({ owner: requests, count }); },
      () => { if (ticket.isCurrent()) setReading({ owner: requests, count: 'failed' }); },
    );
  }, [scope, focused, app.refreshing, writer, requests]);
  if (!scope) return null;
  const count = reading?.owner === requests ? reading.count : 'loading';
  return {
    key: 'later', label: copy.title, count,
    ...(typeof count === 'number' ? { spokenCount: copy.count(count) } : {}),
    onPress: () => router.push('/later' as never),
  };
}
