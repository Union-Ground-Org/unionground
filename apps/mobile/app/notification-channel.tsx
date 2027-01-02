import { Redirect, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Screen, StateMessage } from '../src/components/ui';
import { liveChannelStore } from '../src/data/liveChannels';
import { nativeUiText, type NativeLanguage } from '../src/lib/nativeUiCopy';
import { getSupabaseClient } from '../src/services/supabase';
import { useApp } from '../src/state/AppProvider';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function Loading({ language }: { language: NativeLanguage }) {
  const t = nativeUiText(language);
  return <Screen><StateMessage loading title={t('Channel is loading')} body={t('Checking your current campaign access.')} /></Screen>;
}

function ResolveChannel({ deliveryId, chapterId, language }: { deliveryId: string; chapterId: string; language: NativeLanguage }) {
  const [destination, setDestination] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort();
      setDestination(null);
    }, 5000);

    async function resolve() {
      try {
        const result = await getSupabaseClient()?.rpc('resolve_chapter_channel_push', {
          p_delivery_id: deliveryId,
          p_chapter_id: chapterId,
        }).abortSignal(controller.signal);
        if (controller.signal.aborted) return;
        const value: unknown = result?.data;
        if (result?.error || typeof value !== 'string' || !uuid.test(value)) {
          setDestination(null);
          return;
        }
        // Another screen can keep an older channel list mounted. Use one
        // authorized refresh before sending the reader to a missing thread.
        const hasThread = () => liveChannelStore.channel(value)?.id === value;
        if (!hasThread()) await liveChannelStore.refresh();
        if (!controller.signal.aborted) setDestination(hasThread() ? value : null);
      } catch {
        if (!controller.signal.aborted) setDestination(null);
      } finally {
        clearTimeout(timer);
      }
    }

    void resolve();
    return () => { clearTimeout(timer); controller.abort(); };
  }, [deliveryId, chapterId]);

  if (destination === undefined) return <Loading language={language} />;
  if (destination === null) return <Redirect href="/notifications" />;
  return <Redirect href={{ pathname: '/channel/[id]', params: { id: destination } }} />;
}

export default function NotificationChannelRoute() {
  const { deliveryId } = useLocalSearchParams<{ deliveryId?: string }>();
  const { dashboard, error, memberLanguage, mode, organizationID, session, sharedDemoVisit } = useApp();
  const language = (memberLanguage ?? dashboard?.member.language) === 'es' ? 'es' : 'en';
  const chapterId = dashboard?.member.chapterID;
  const userId = session?.user.id;
  if (mode === 'signedOut') return <Redirect href="/sign-in" />;
  if (mode === 'mfaRequired') return <Redirect href="/mfa-challenge" />;
  if (typeof deliveryId !== 'string' || !uuid.test(deliveryId) || sharedDemoVisit) return <Redirect href="/notifications" />;
  if (mode === 'booting' || (mode === 'authenticated' && !dashboard && !error)) return <Loading language={language} />;
  if (mode !== 'authenticated' || !chapterId || !userId || !organizationID) return <Redirect href="/notifications" />;
  // Remount the resolver on a scope change so a late response from the
  // previous signed-in user, chapter, or organization cannot navigate here.
  return <ResolveChannel key={JSON.stringify([userId, organizationID, chapterId, deliveryId])}
    chapterId={chapterId} deliveryId={deliveryId} language={language} />;
}
