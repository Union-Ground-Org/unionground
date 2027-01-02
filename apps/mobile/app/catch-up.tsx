// Catch up (record #13572): the unread conversations one card at a time, with
// Keep unread and Mark as read, ending on "All caught up". The rules for the
// cards and both choices are in src/lib/catchUp.ts. No card flies off: a card
// changes in place, which is also what Reduce Motion asks.
//
// #13728:
// - The cards are dealt once the steward conversations, the channels and the
//   channels' older unread posts have loaded. After that their order and the
//   decisions made stay fixed, but every card still to come is drawn from
//   what the person can read now: a removed message no longer shows, and a
//   conversation that is gone, refused or read elsewhere leaves the stack.
// - A channel card stands for its whole space, the unit Mark as read writes
//   (channelsBySpace), and the write's own answer decides whether it moved on.
// - Progress belongs to the signed-in account. A foreground check (booting,
//   then authenticated again) keeps it; a confirmed change of organization,
//   chapter or role starts over.
// - A restricted PIN session is asked to step up first, as a conversation is.
// #13728: a space card keeps the space's id while the thread it writes
// through changes; steward conversations are brought up to date on every
// reading even while the channels are not; a channel read the server refused
// hides every channel card, as the channel screen does; and a failure whose
// conversation then left the stack is still said.
// #13728: a channel card shows no content while the read is refused
// or the channels are being checked again after a session check, pending or
// not; its Mark as read waits while its write cannot happen; and only the
// store's explicit "done" moves a card on.
// #13728 third final: a channel card follows every good reading of the
// channels, even while their older unread posts are recounted or could not
// be counted, so a space the person may no longer read leaves the stack; and
// while that count is not complete the store writes the read cursor rather
// than taking a zero count as already read.
import { SystemBButtons } from '../src/theme/buttonSystem';
import { practicePeerMark } from '../src/lib/peerConversations';
import { usePeerInbox } from '../src/features/PeerInbox';
import { markMyPeerConversationRead } from '../src/services/peerConversations';
import { Redirect, useIsFocused, useRouter } from 'expo-router';
import { Fragment, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { AccessibilityInfo, StyleSheet, View } from 'react-native';

import { PinnedHeaderScreen } from '../src/components/PinnedHeader';
import { Body, Button, Card, Heading, Notice, Screen, StateMessage } from '../src/components/ui';
import {
  CATCH_UP_COPY,
  cardsLeft,
  catchUpWriteTargets,
  channelsBySpace,
  currentCard,
  isCaughtUp,
  keepUnread,
  markReadFailed,
  markReadStarted,
  markReadSucceeded,
  reconcileCatchUp,
  startCatchUp,
  type CatchUpState,
} from '../src/lib/catchUp';
import { useChannelStore } from '../src/data/useChannels';
import { AppCoverContext } from '../src/lib/appCover';
import { NoticeAnnouncementsDeferred } from '../src/lib/hatSwitchCover';
import { buildMessageInbox, type MessageInboxItem } from '../src/lib/messageInbox';
import { messageInboxCopy } from '../src/lib/messageInboxCopy';
import { inboxTime } from '../src/lib/messageTimes';
import { useNativeUi } from '../src/lib/useNativeUi';
import { useSessionViewerTimeZone } from '../src/lib/useSessionViewerTimeZone';
import { captureSessionWriter, markConversationRead } from '../src/services/supabase';
import { useApp } from '../src/state/AppProvider';
import { spacing } from '../src/theme/tokens';

export default function CatchUpRoute() {
  const { language } = useNativeUi();
  const { mode, session, dashboard, organizationID, chosenStaffRole, confirmedMembershipScope, sessionRestricted, resumeDraftReads } = useApp();
  const sameUser = Boolean(session && dashboard?.member.id === session.user.id);
  // A membership answer may publish before the new dashboard. Retire the old
  // stack then, but wait for that placement's dashboard and readers to deal.
  // An absent answer is unknown; an explicitly confirmed null chapter is not.
  const placement = confirmedMembershipScope?.length === 1 ? confirmedMembershipScope[0]
    : confirmedMembershipScope?.find((selected) => sameUser && selected.chapterID !== null && selected.organizationID === organizationID && selected.chapterID === dashboard?.member.chapterID)
      ?? (confirmedMembershipScope == null && sameUser && typeof dashboard?.member.chapterID === 'string'
        ? { organizationID, chapterID: dashboard.member.chapterID } : null);
  // Legacy chapters can have no organization. Require their explicit single
  // selection and chapter identity; a missing scope is never that evidence.
  const legacyChapter = confirmedMembershipScope?.length === 1 && placement?.organizationID === null
    && typeof placement.chapterID === 'string' && placement.chapterID.length > 0;
  const placementKey = mode === 'authenticated' && !sessionRestricted && session && (placement?.organizationID || legacyChapter)
    ? JSON.stringify([session.user.id, placement.organizationID, placement.chapterID]) : null;
  const placementReady = placementKey !== null && sameUser && organizationID === placement?.organizationID
    && dashboard?.member.chapterID === placement?.chapterID;
  const roleReady = resumeDraftReads?.staff !== false && (!legacyChapter || resumeDraftReads?.memberships === true);
  const role = chosenStaffRole ?? null;
  const [held, setHeld] = useState({ placement: placementKey, role });
  // Adjusting the key before the children render conceals the old stack in the
  // very first changed-scope render. Unresolved rechecks keep the same child,
  // including its decisions and pending mark. Roles wait for a settled read.
  if (placementKey !== null && (held.placement !== placementKey || (placementReady && roleReady && held.role !== role))) {
    setHeld({ placement: placementKey, role: placementReady && roleReady ? role : held.role });
  }
  if (mode === 'signedOut') return <Redirect href="/sign-in" />;
  if (mode === 'mfaRequired') return <Redirect href="/mfa-challenge" />;
  // Record #13874, area 12: System B on Catch up's buttons.
  return <SystemBButtons><PinnedHeaderScreen screenName={CATCH_UP_COPY[language].title} language={language}><CatchUpCards key={JSON.stringify([session?.user.id ?? null, held])} placementReady={placementReady && held.role === role} roleReady={roleReady} /></PinnedHeaderScreen></SystemBButtons>;
}

function CatchUpCards({ placementReady, roleReady }: { placementReady: boolean; roleReady: boolean }) {
  const { language, locale, regionalFormats } = useNativeUi();
  const { viewerZone } = useSessionViewerTimeZone();
  const copy = CATCH_UP_COPY[language];
  const router = useRouter();
  const app = useApp();
  const { mode, dashboard, session, refresh, sessionRestricted, sharedDemoVisit } = app;
  const unreadDirect = app.storeDemo ? undefined : app.unreadDirect;
  const peers = usePeerInbox();
  const store = useChannelStore();
  const version = useSyncExternalStore(store.subscribe, store.getVersion, store.getVersion);
  const channelStatus = store.status();
  const hydration = store.unreadHydration?.() ?? 'complete';
  const readRefused = store.readRefused?.() ?? false;
  const authenticated = mode === 'authenticated';
  // Channels count once their older unread posts are counted too; a channel load that failed, or a read the
  // server refused, leaves them out.
  const channelsUsable = channelStatus === 'ready' && !readRefused;
  const channelsReady = channelsUsable && hydration !== 'pending';
  const channelsSettled = channelsReady || channelStatus === 'error' || readRefused;
  const [state, setState] = useState<CatchUpState | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const [withoutChannels, setWithoutChannels] = useState(false);
  const [countIncomplete, setCountIncomplete] = useState(false);
  const [directIncomplete, setDirectIncomplete] = useState(false);
  // #14232: a channel load that failed, or a read the server refused,
  // while this stack was open. A refusal drops the channel cards and a later
  // good load never deals them back, so the stack stays incomplete until a new
  // stack is dealt (first open, or a confirmed change of account, organization,
  // chapter or role), however the channels read afterwards.
  const [channelsLost, setChannelsLost] = useState(false);
  // After a session check the channels load again; until a complete reading
  // newer than the check arrives, kept channel cards show no content.
  const [channelsStaleSince, setChannelsStaleSince] = useState<number | null>(null);
  useEffect(() => {
    if (!authenticated) {
      setChannelsStaleSince((current) => current ?? version);
      return;
    }
    if (channelsStaleSince !== null && version > channelsStaleSince && channelsUsable && hydration === 'complete') setChannelsStaleSince(null);
  }, [authenticated, channelsStaleSince, channelsUsable, hydration, version]);
  const channelsStale = channelsStaleSince !== null;
  const peersReady = !peers.pending && !peers.failed;
  const directRows = unreadDirect?.status === 'ready' ? unreadDirect.rows : dashboard?.conversations;

  const items = useMemo(
    () => (dashboard
      ? buildMessageInbox(directRows ?? [], channelsUsable ? channelsBySpace(store.channels(), language) : [], messageInboxCopy[language], locale, false, peers.items)
      : null),
    // The store keeps its identity while its rows change; the version says when they did.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [channelsUsable, dashboard, directRows, language, locale, peers.items, store, version],
  );
  const writeTargets = useMemo(
    () => catchUpWriteTargets(channelsUsable ? store.channels() : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [channelsUsable, store, version],
  );

  useEffect(() => {
    if (state || !placementReady || !roleReady || !authenticated || !items || !peersReady || !channelsSettled || (unreadDirect && unreadDirect.status !== 'ready')) return;
    setWithoutChannels(!channelsUsable);
    setCountIncomplete(channelsUsable && hydration === 'failed');
    setDirectIncomplete(unreadDirect?.complete === false);
    setChannelsLost(false);
    setState(startCatchUp(items));
  }, [authenticated, channelsSettled, channelsUsable, hydration, items, peersReady, placementReady, roleReady, state, unreadDirect]);

  useEffect(() => {
    // Steward conversations against every reading. Channel cards only against a
    // complete one: while a refresh recounts older unread posts, a channel's
    // count is low for a moment and must not drop its card. A refused read
    // drops them, since their content must not show.
    if (!state || !placementReady || !authenticated || !items) return;
    // A recount that failed reads the older unread posts as none, so it must
    // not drop a card either (#13728 second reader): a failed one is said
    // instead. But a reading of the channels decides which spaces the person
    // may read, whatever the recount does (#13728 third final): a card whose
    // space it no longer lists leaves the stack, and the others show what it
    // shows, with only their counts held.
    const channels = readRefused || (channelsUsable && hydration === 'complete')
      ? 'reconcile'
      : channelsUsable ? 'counts-uncertain' : 'keep';
    setState((current) => (current ? reconcileCatchUp(current, items, undefined, channels, !unreadDirect || unreadDirect.status === 'ready', peersReady) : current));
    if (channelsUsable && hydration === 'failed') setCountIncomplete(true);
    if (readRefused || channelStatus === 'error') setChannelsLost(true);
  }, [authenticated, channelStatus, channelsUsable, hydration, items, peersReady, placementReady, readRefused, state, unreadDirect]);

  const card = state ? currentCard(state) : null;
  const pending = Boolean(state?.pending);

  // Only a complete read ends on All caught up. Channels that could not be read
  // when the cards were dealt, older posts that could not be counted, or
  // channels that failed or were refused since, even when a later load
  // succeeded (#14232): "Some conversations couldn’t load". The 1,000
  // limit keeps its own title.
  const channelsMissed = withoutChannels || countIncomplete || channelsLost || channelStatus === 'error' || readRefused;
  const endingTitle = directIncomplete ? copy.moreTitle : channelsMissed ? copy.incompleteTitle : copy.doneTitle;
  const endingBody = state ? copy.doneBody(state.read, state.kept, directIncomplete || channelsMissed) : '';
  const endingWords = `${endingTitle}. ${endingBody}`;

  // Refresh can remove the last card too. Only a choice that advanced the
  // stack is owed the focus, once. `said` is the ending the focus read out.
  const decisions = state ? state.kept + state.read : 0;
  const nextKey = card?.key ?? null;
  const focused = useIsFocused();
  const covered = useContext(NoticeAnnouncementsDeferred);
  const appCover = useContext(AppCoverContext);
  const [choice, setChoice] = useState({ count: 0, nextKey, owed: false, said: null as string | null });
  if (decisions > choice.count) setChoice({ count: decisions, nextKey, owed: true, said: null });
  // Given up when the person leaves, changes role, must step up, decides again or the card has gone.
  else if (choice.owed && (!focused || covered || sessionRestricted || pending || choice.nextKey !== nextKey)) setChoice({ ...choice, owed: false });
  const result = useRef<View>(null);
  // A write can land while the same placement is revalidating, under the privacy
  // cover. The focus waits for the cover to lift and its target to be drawn. A
  // replacement placement gets a fresh CatchUpCards; never retain the preview itself.
  useLayoutEffect(() => {
    const node = result.current;
    if (!choice.owed || appCover !== 'none' || !node) return;
    const frame = requestAnimationFrame(() => {
      if (node !== result.current) return;
      setChoice((current) => (current.count === choice.count ? { ...current, owed: false, said: choice.nextKey === null ? endingWords : null } : current));
      AccessibilityInfo.sendAccessibilityEvent(node, 'focus');
    });
    return () => cancelAnimationFrame(frame);
  });

  const markRead = useCallback(async () => {
    if (!card || !session || pending || !placementReady) return;
    const key = card.key;
    setState((current) => (current ? markReadStarted(current) : current));
    try {
      if (card.kind === 'channel') {
        // The write's own answer: a refused space is evicted, so a later fault lookup could not see it.
        // Only an explicit "done" moves the card on.
        if ((await store.markRead(writeTargets.get(card.id) ?? card.id, { explicit: true })) !== true) throw new Error('The channel was not marked read.');
      } else if (card.peer) {
        const chat = peers.items.find((row) => row.id === card.id);
        if (!chat) throw new Error('Private chat unavailable');
        if (sharedDemoVisit) practicePeerMark(sharedDemoVisit, chat, 'read');
        else await markMyPeerConversationRead(session, card.id);
      } else {
        await markConversationRead(captureSessionWriter(session), session.user.id, card.id);
        if (!mounted.current) return;
        unreadDirect?.confirmRead(card.id);
      }
      if (!mounted.current) return;
      setState((current) => (current ? markReadSucceeded(current, key) : current));
      void refresh();
    } catch {
      if (!mounted.current) return;
      setState((current) => (current ? markReadFailed(current, key) : current));
    }
  }, [card, peers.items, pending, placementReady, refresh, session, sharedDemoVisit, store, writeTargets, unreadDirect]);

  const cardTime = (item: MessageInboxItem) => (item.timestamp
    ? inboxTime(new Date(item.timestamp), language, viewerZone, regionalFormats) ?? item.fallbackTime
    : item.fallbackTime);

  const backToMessages = useCallback(() => {
    if (router.canGoBack()) router.back();
    else router.replace('/messages' as never);
  }, [router]);

  if (authenticated && peers.failed) return <Screen><StateMessage title={copy.title} body={copy.peerFailure} /><Button label={copy.retryPeers} onPress={peers.reload} /></Screen>;
  if (authenticated && unreadDirect?.status === 'failed') return <Screen><StateMessage title={copy.title} body={copy.loadFailed} /><Button label={copy.retry} onPress={unreadDirect.retry} /></Screen>;
  // Staff's per-read flag is false during every refresh. It gates a new role
  // or first deal, never an already-held same-role stack, its focus or writes.
  // A failed scope read offers a read-only retry without revealing any cards.
  if (!placementReady || (!state && !roleReady)) {
    const scopeReadFailed = Boolean(app.error) || (app.resumeDraftReads?.dashboard && app.resumeDraftReads.memberships && !roleReady)
      || (app.resumeDraftReads?.dashboard && app.resumeDraftReads.staff && app.resumeDraftReads.memberships === false)
      || (app.resumeDraftReads?.memberships === true && app.confirmedMembershipScope?.length === 0);
    if (authenticated && !app.refreshing && scopeReadFailed) return <Screen><StateMessage title={copy.title} body={copy.loadFailed} /><Button label={copy.retry} onPress={() => { void refresh('user-refresh'); }} /></Screen>;
    return <Screen><StateMessage loading title={copy.title} body={copy.intro} /></Screen>;
  }
  // While the session revalidates nothing is shown; the stack is kept.
  // A scope change or a fresh list can remove a peer before reconciliation
  // runs. Never paint the previous card during that render.
  const peerGone = card?.peer && !peers.items.some((row) => row.id === card.id);
  if (!authenticated || peers.pending || peerGone || !state) return <Screen><StateMessage loading title={copy.title} body={copy.intro} /></Screen>;
  const notices = (
    <Fragment key="notices">
      {withoutChannels ? <Notice>{copy.channelsLeftOut}</Notice> : null}
      {countIncomplete ? <Notice>{copy.countIncomplete}</Notice> : null}
      {directIncomplete ? <Notice>{copy.directIncomplete}</Notice> : null}
      {state.lostFailure ? <Notice accessibilityRole="alert">{copy.failedGone}</Notice> : null}
    </Fragment>
  );
  if (isCaughtUp(state) || !card) {
    const ending = <StateMessage title={endingTitle} body={endingBody} />;
    // The focus speaks the ending it is given. Without it, and for any later
    // words, StateMessage announces as usual.
    const spokenByFocus = choice.owed || choice.said === endingWords;
    return (
      <Screen>
        <View style={styles.stack}>
          {choice.count > 0 && choice.nextKey === null ? (
            <View ref={result} accessible accessibilityRole="header" accessibilityLabel={endingWords}>
              <NoticeAnnouncementsDeferred.Provider value={covered || spokenByFocus}>{ending}</NoticeAnnouncementsDeferred.Provider>
            </View>
          ) : ending}
          {notices}
          <Button label={copy.back} variant="secondary" onPress={backToMessages} />
        </View>
      </Screen>
    );
  }

  const unread = copy.unread(card.unread);
  const time = cardTime(card);
  const when = time ? `${time} · ${unread}` : unread;
  const isChannel = card.kind === 'channel';
  // No content for a card the person may not read now, whether or not its write is on its way.
  const hidden = Boolean(card.concealed) || (isChannel && (readRefused || channelsStale
    || (channelsUsable && !items?.some((item) => item.kind === 'channel' && item.key === card.key))));
  // A channel's write waits for a complete, current reading and a thread to write through.
  const writeTarget = writeTargets.get(card.id) ?? card.id;
  const writeWaits = isChannel && (hidden || hydration === 'pending' || !channelsUsable || !store.channel(writeTarget));
  return (
    <Screen>
      <View style={styles.stack}>
        <Heading>{copy.title}</Heading>
        <Body muted>{copy.intro}</Body>
        <Body accessibilityRole="text">{copy.left(cardsLeft(state))}</Body>
        {notices}
        <Card>
          {hidden ? (
            <View ref={result} accessible accessibilityLabel={`${copy.hiddenTitle}. ${copy.hiddenBody}`} style={styles.cardText}>
              <Heading level={3}>{copy.hiddenTitle}</Heading>
              <Body muted>{copy.hiddenBody}</Body>
            </View>
          ) : (
            <View ref={result} accessible accessibilityLabel={copy.card(card.accessibilityTitle ?? card.title, time, unread, card.preview)} style={styles.cardText}>
              <Heading level={3}>{card.title}</Heading>
              <Body muted>{when}</Body>
              <Body>{card.preview}</Body>
            </View>
          )}
          {state.failed === card.key ? <Notice accessibilityRole="alert">{copy.failed}</Notice> : null}
          <View style={styles.choices}>
            <Button label={copy.keepUnread} variant="secondary" disabled={pending} disabledReason={pending ? copy.marking : undefined} onPress={() => setState((current) => (current ? keepUnread(current) : current))} />
            <Button label={pending ? copy.marking : copy.markRead} busy={pending} disabled={!pending && writeWaits}
              disabledReason={!pending && writeWaits ? copy.waitingForChannels : undefined} onPress={() => { void markRead(); }} />
          </View>
        </Card>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  stack: { gap: spacing.lg },
  cardText: { gap: spacing.sm },
  choices: { gap: spacing.md, marginTop: spacing.lg },
});
