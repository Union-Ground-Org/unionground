// Your mentions: campaign channel posts that mention the worker or ping @here,
// newest first (REQ-UG-CHANNEL-CONTROLS-RESTORED-20261001). The server
// searches only live bodies in channels the member can read now.
import { SystemBButtons } from '../src/theme/buttonSystem';
import { Redirect, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Platform, StyleSheet, View } from 'react-native';

import { PinnedHeaderScreen } from '../src/components/PinnedHeader';
import { Body, Button, Card, Heading, Notice, Screen, SearchField, StateMessage } from '../src/components/ui';
import { channelControlsApi, useChannelControls, type MentionHit } from '../src/data/channelControls';
import { isChannelControlDisabled } from '../src/lib/channelControlsShared';
import { staffAuthorityScopeKey } from '../src/lib/hatFunctions';
import { isReadRefusal } from '../src/lib/readRefusal';
import { resumeDraftReadsFailed, subscribeResumeDrafts } from '../src/lib/resumeDraftHolder';
import { useApp } from '../src/state/AppProvider';
import { spacing } from '../src/theme/tokens';
import { postAuthorName } from '../src/lib/postAuthor';
import { useNativeUi } from '../src/lib/useNativeUi';

export default function MentionsRoute() {
  const { catalogLabel, language } = useNativeUi();
  const app = useApp();
  const { mode, locked, assuranceUnavailable, privacyCovered, sessionRestricted, sessionRestrictionPending } = app;
  const providerReadRefused = useSyncExternalStore(
    subscribeResumeDrafts,
    () => resumeDraftReadsFailed() === 'refused',
    () => false,
  );
  if (mode === 'signedOut') return <Redirect href="/sign-in" />;
  if (mode === 'mfaRequired') return <Redirect href="/mfa-challenge" />;
  const canShowMentions = mode === 'authenticated'
    && !locked
    && !assuranceUnavailable
    && !privacyCovered
    && !sessionRestricted
    && !sessionRestrictionPending
    && !providerReadRefused;
  const scope = staffAuthorityScopeKey(app, [providerReadRefused]);
  // Record #13874, area 12: System B on Your mentions' buttons.
  return <SystemBButtons><PinnedHeaderScreen screenName={catalogLabel("Your mentions")} language={language}><MentionList key={scope} enabled={canShowMentions} refused={providerReadRefused} /></PinnedHeaderScreen></SystemBButtons>;
}

const MENTIONS_COPY = {
  en: {
    signInTitle: 'Sign in to see your mentions',
    signInBody: 'Mentions come from your campaign channels.',
    intro: 'Posts in your campaign channels that mention you or use @here.',
    search: 'Search your mentions',
    searching: 'Searching…',
    loadFailed: 'Mentions could not be loaded.',
    refused: 'Sign in again to check your mentions.',
    disabled: 'Your organization has turned mention search off.',
    empty: 'No channel posts mention you yet.',
    noMatches: 'No mentions match this search.',
    someone: 'Someone',
    mention: (author: string, channel: string) => `${author} mentioned you in ${channel}`,
    here: (author: string, channel: string) => `${author} used @here in ${channel}`,
    open: (channel: string) => `Open the post in ${channel}`,
  },
  es: {
    signInTitle: 'Inicia sesión para ver tus menciones',
    signInBody: 'Las menciones vienen de los canales de tu campaña.',
    intro: 'Publicaciones de los canales de tu campaña donde se te menciona o se usa @here.',
    search: 'Buscar en tus menciones',
    searching: 'Buscando…',
    loadFailed: 'No se pudieron cargar las menciones.',
    refused: 'Vuelve a iniciar sesión para ver tus menciones.',
    disabled: 'Tu organización ha desactivado la búsqueda de menciones.',
    empty: 'Aún no hay publicaciones de canal que te mencionen.',
    noMatches: 'Ninguna mención coincide con tu búsqueda.',
    someone: 'Alguien',
    mention: (author: string, channel: string) => `${author} te mencionó en ${channel}`,
    here: (author: string, channel: string) => `${author} usó @here en ${channel}`,
    open: (channel: string) => `Abrir la publicación en ${channel}`,
  },
};

function MentionList({ enabled, refused }: { enabled: boolean; refused: boolean }) {
  const { catalogLabel, language, t } = useNativeUi();
  const copy = MENTIONS_COPY[language];
  const router = useRouter();
  const { refresh } = useApp();
  const { controls, status, reload } = useChannelControls();
  const [retryingControls, setRetryingControls] = useState(false);
  const controlsRetryInFlight = useRef(false);
  const [query, setQuery] = useState('');
  const needle = query.trim();
  const [rows, setRows] = useState<MentionHit[]>([]);
  const [state, setState] = useState<'idle' | 'loading' | 'ready' | 'error' | 'refused' | 'off'>('idle');
  const run = useRef(0);
  const search = useCallback(async (needle: string) => {
    const current = ++run.current;
    setState('loading');
    try {
      const found = await channelControlsApi.searchMentions(needle.trim());
      if (current !== run.current) return;
      setRows(found);
      setState('ready');
    } catch (error) {
      if (current !== run.current) return;
      setRows([]);
      setState(isChannelControlDisabled(error) ? 'off' : isReadRefusal(error) ? 'refused' : 'error');
    }
  }, []);
  function changeQuery(value: string) {
    setQuery(value);
    if (value.trim() === needle) return;
    run.current += 1;
    setRows([]);
    setState('loading');
  }

  useEffect(() => () => { run.current += 1; }, []);

  useEffect(() => {
    if (!enabled || status !== 'ready' || !controls.switches.mentionSearch) {
      run.current += 1;
      setRows([]);
      return undefined;
    }
    const timer = setTimeout(() => { void search(needle); }, 250);
    return () => { clearTimeout(timer); run.current += 1; };
  }, [controls.switches.mentionSearch, enabled, needle, search, status]);

  async function retryControls() {
    if (controlsRetryInFlight.current) return;
    controlsRetryInFlight.current = true;
    setRetryingControls(true);
    try {
      if (refused) await refresh?.('user-refresh');
      await reload();
    } finally {
      controlsRetryInFlight.current = false;
      setRetryingControls(false);
    }
  }

  if (refused) {
    return <Screen>
      <Notice>{copy.refused}</Notice>
      <Button label={t('Try again')} variant="secondary" busy={retryingControls} onPress={() => { void retryControls(); }} />
    </Screen>;
  }
  if (!enabled) return <Screen><StateMessage title={copy.signInTitle} body={copy.signInBody} /></Screen>;
  if (status === 'loading') return <Screen><StateMessage loading title={t('Loading your mentions')} body={t('Checking your campaign channels.')} /></Screen>;
  if (status !== 'ready') {
    return <Screen>
      <Notice>{t('Could not check mention search.')}</Notice>
      <Button label={t('Try again')} variant="secondary" busy={retryingControls} onPress={() => { void retryControls(); }} />
    </Screen>;
  }
  if (!controls.switches.mentionSearch) {
    return <Screen><Notice>{t('Mention search is off.')}</Notice></Screen>;
  }
  return (
    <Screen>
      <View style={styles.stack}>
        <Heading>{catalogLabel("Your mentions")}</Heading>
        <Body muted>{copy.intro}</Body>
        <SearchField value={query} onChangeText={changeQuery} placeholder={copy.search} accessibilityLabel={Platform.OS === 'ios' ? undefined : copy.search} />
        {state === 'idle' || state === 'loading' ? <Body muted accessibilityRole="text">{copy.searching}</Body> : null}
        {state === 'error' ? <><Notice>{copy.loadFailed}</Notice><Button label={t('Try again')} variant="secondary" onPress={() => { void search(query); }} /></> : null}
        {state === 'refused' ? <><Notice>{copy.refused}</Notice><Button label={t('Try again')} variant="secondary" onPress={() => { void search(query); }} /></> : null}
        {state === 'off' ? <Notice>{copy.disabled}</Notice> : null}
        {state === 'ready' && rows.length === 0 ? <Body muted>{needle ? copy.noMatches : copy.empty}</Body> : null}
        {rows.map((hit) => (
          <Card key={hit.postId}>
            <Body>{copy[hit.reason === 'here' ? 'here' : 'mention'](postAuthorName(hit.authorName, t) ?? copy.someone, hit.threadTitle)}</Body>
            <Body muted>{hit.body}</Body>
            <Button label={copy.open(hit.threadTitle)} variant="secondary"
              onPress={() => router.push(`/channel/${encodeURIComponent(hit.threadId)}?post=${encodeURIComponent(hit.postId)}` as never)} />
          </Card>
        ))}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  // Record 12862 (android-steward-238): cards sit a Screen gap apart, the same as their inner padding.
  stack: { gap: spacing.lg },
});
