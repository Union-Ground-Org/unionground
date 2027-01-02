import { usePageWidth } from '../src/lib/sideTabTools';
import { DemoMessageEchoes } from '../src/components/DemoMessageEchoes';
import { SystemBButtons } from '../src/theme/buttonSystem';
import { captureSessionWriter } from '../src/services/supabase';
import { Ionicons } from '@expo/vector-icons';
import { Redirect, useIsFocused, useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { Text, TextInput } from '../src/components/Text';
import { useRevealAboveKeyboard } from '../src/components/ScreenKeyboardReveal';
import { breakLongHyphenatedRuns, keepDashesBack, platformTextWrap } from '../src/lib/lineBreaks';

import { ListHalf } from '../src/components/ListHalf';
import { DisplaySheet, type DisplayLabels } from '../src/components/DisplaySheet';
import { HighlightList, HighlightRow } from '../src/components/RowHighlight';
import { contentLanguageCopy } from '../src/lib/contentLanguage';
import { newOperationID } from '../src/lib/conversationNamedItems';
import { createOperationKeys } from '../src/lib/operationKey';
import { needsStepUp } from '../src/lib/sessionRestriction';
import { provesNothingSaved } from '../src/lib/typedTextStore';
import { SupportLink } from '../src/components/SupportLink';
import { TaskDiscussionsSection } from '../src/components/TaskDiscussionsSection';
import { ReportedChannelPosts } from '../src/components/ReportedChannelPosts';
import { hasChannelModerationStaffRole } from '../src/lib/channelModeration';
import { useResultCountAnnouncement } from '../src/features/useResultCountAnnouncement';
import { useTaskDiscussions } from '../src/features/useTaskDiscussions';
import { loadedDirectScope, useInboxOrigin, usePublishLoadedDirect } from '../src/lib/inboxOrigin';
import { useMessagesHomeTiles } from '../src/features/useMessagesHomeTiles';
import { MessagesTileRow } from '../src/components/MessagesTileRow';
import { RowHoldMenu } from '../src/components/RowHoldMenu';
import type { HoldAnchor } from '../src/components/holdMenuLayout';
import { ReadSwipeRow } from '../src/components/ReadSwipeRow';
import { READ_TOGGLE_COPY, readToggleFailure, readToggleFor, readToggleLabel, type ReadToggle } from '../src/lib/conversationReadToggle';
import { usePeerInbox } from '../src/features/PeerInbox';
import { filterTaskDiscussions, taskDiscussionChapterNames, taskDiscussionScope } from '../src/lib/taskDiscussions';
import { Avatar, Body, Button, Card, Heading, Notice, Screen, SearchField, StateMessage, StatusPill } from '../src/components/ui';
import { ProfilePhoto } from '../src/features/ProfilePhoto';
import { useChannelStore } from '../src/data/useChannels';
import { NativeAnnouncementToggle } from '../src/features/NativePlatformAnnouncements';
import { channelControlsApi, useChannelControls } from '../src/data/channelControls';
import { MessagesStrip } from '../src/components/MessagesStrip';
import { filterMentionedChannels, messagesStripOptions, type MessagesStripFilter } from '../src/lib/messagesStrip';
import { usePlusChoiceHandler } from '../src/lib/plusChooser';
import { useWindowBottomInset } from '../src/lib/windowInsets';
import { explicitLiveStaffHat } from '../src/lib/hatFunctions';
import { screenBottomInset } from '../src/lib/chrome';
import { PinnedHeaderScreen } from '../src/components/PinnedHeader';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  MESSAGE_FILTERS,
  buildMessageInbox,
  countMessageFilters,
  filterMessageInbox,
  type MessageFilter,
  type MessageInboxItem,
} from '../src/lib/messageInbox';
import { inboxChannelLoadNotice, messageInboxCopy } from '../src/lib/messageInboxCopy';
import {
  buildMessageSections,
  findNativeStewardConversation,
  messageDisplaySpec,
  messageLayoutDefault,
  messageSectionKeys,
  messagesHomeCopy,
  type MessageLayout,
  type MessageSectionKey,
} from '../src/lib/messageWorkflow';
import { haptics } from '../src/services/haptics';
import { latestMessageLayoutRequest, readMessageLayoutPreference, saveMessageLayoutPreference } from '../src/services/messageWorkflowPreference';
import { practicePeerMark } from '../src/lib/peerConversations';
import { markMyPeerConversationRead } from '../src/services/peerConversations';
import { loadMemberDirectPage, markConversationRead, markConversationUnread, startMemberConversation } from '../src/services/supabase';
import { nativeDirectAudience, type StewardDirectCursor } from '../src/services/stewardDirectInbox';
import { stewardDirectPagesCopy, stewardDirectStaleAfterMs, useStewardDirectPages, type StewardDirectPages } from '../src/features/useStewardDirectPages';
import { MAX_DASHBOARD_CONVERSATIONS, type MemberConversation } from '../src/models/member';
import { useApp } from '../src/state/AppProvider';
import { useTheme } from '../src/theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../src/theme/tokens';
import { NativeFeatureGuide } from '../src/features/guideLayers/GuideLayers';
import { useNativeUi } from '../src/lib/useNativeUi';
import { conversationAlreadyExists, useStewardUnions } from '../src/features/useStewardUnions';
import { useSessionViewerTimeZone } from '../src/lib/useSessionViewerTimeZone';
import { inboxTime } from '../src/lib/messageTimes';
import type { NativeLanguage } from '../src/lib/nativeUiCopy';
import type { OrganizationRegionalFormats } from '../src/lib/organizationRegionalFormats';

import { typeface } from '../src/theme/typeface';
import { useHeldScreenScope } from '../src/lib/heldScreenScope';
import { useRequestGeneration } from '../src/lib/useRequestGeneration';
import { useWordFit } from '../src/components/useWordFit';
const stewardDirectPagesSpanishCopy: typeof stewardDirectPagesCopy = {
  showOlder: 'Mostrar conversaciones anteriores',
  showMoreResults: 'Mostrar más conversaciones coincidentes',
  loadingOlder: 'Cargando conversaciones anteriores',
  searching: 'Buscando en todas las conversaciones de trabajadores',
  failed: 'No se cargaron las conversaciones anteriores. Las mostradas se conservan. Vuelve a intentarlo.',
  tryAgain: 'Reintentar',
  allShown: (count) => `Se muestran las ${count.toLocaleString('es-US')} conversaciones de trabajadores.`,
  allResults: 'Se muestran todas las coincidencias por nombre. El texto se busca solo en las conversaciones mostradas; carga las anteriores para incluirlas.',
};

// Messages moved off the dock (Home, Work, Guide, Campaign, Account); it opens
// from All tools, Home, and notifications as a pushed screen.
export default function MessagesScreen() {
  const { language, t } = useNativeUi();
  return <PinnedHeaderScreen screenName={t('Messages')} language={language}><MessagesScreenContent /></PinnedHeaderScreen>;
}

function MessagesScreenContent() {
  const { t } = useNativeUi();
  const actor = useApp();
  // Confirmed membership selection retires immediately, even without a dashboard or staff answer.
  const membership = useHeldScreenScope(actor.confirmedMembershipScope == null, [actor.session?.user.id], [actor.confirmedMembershipScope], true);
  const owner = useHeldScreenScope(actor.mode === 'booting' || (actor.mode === 'authenticated' && !actor.dashboard), [actor.session?.user.id, membership], [actor.mode, actor.dashboard?.member?.chapterID], true);
  const scope = useHeldScreenScope(actor.mode === 'booting' || (actor.mode === 'authenticated' && (!actor.dashboard || actor.staffScopeAvailable === false)), [owner], [actor.organizationID, actor.authorizedRoles, actor.organizationRoles, actor.chapterRoles, actor.sampleHat, actor.chosenStaffRole], true);
  // Record #13874, area 12: System B on Messages' buttons.
  return (
    <ListHalf icon="chatbubble-outline" hint={actor.dashboard && !actor.sessionRestricted ? t('Open a conversation\nto read it here.') : null}>
      <SystemBButtons><MessagesContent key={scope} /></SystemBButtons>
    </ListHalf>
  );
}

// The composer field's instance, focused by the bar's New message (#13600).
type ComposerField = TextInput;

// Brings a block into the page's view each time `request` grows, then runs
// `onRevealed` (focus its field). It sits inside the page's Screen so it
// reaches the Screen's scroll view (src/components/ScreenKeyboardReveal.tsx).
function RevealOnRequest({ request, target, onRevealed }: { request: number; target: RefObject<View | null>; onRevealed: () => void }) {
  const keyboardReveal = useRevealAboveKeyboard();
  const revealed = useRef(onRevealed);
  revealed.current = onRevealed;
  useEffect(() => {
    if (request === 0) return;
    keyboardReveal.bringIntoView(target.current, () => { revealed.current(); });
  }, [request, keyboardReveal, target]);
  return null;
}

type MessagesNavigation = {
  setParams: (params: { show: undefined }) => void;
  getParent: () => {
    getState: () => { index: number; routes: readonly { name: string }[] } | undefined;
    goBack: () => void;
  } | undefined;
};

function MessagesContent() {
  const { language, locale, t, catalogLabel, regionalFormats } = useNativeUi();
  // #12858 and #13057: a row written in the other language says so.
  const rowLanguage = (item: { title: string; preview: string }) => contentLanguageCopy(t, language, item.title, item.preview);
  // Inbox times are read on the reader's delivered group clock.
  const { viewerZone } = useSessionViewerTimeZone();
  const router = useRouter();
  const navigation = useNavigation<MessagesNavigation>();
  const { setParams } = navigation;
  const theme = useTheme();
  const homeTiles = useMessagesHomeTiles();
  const {
    dashboard, mode, session, previewHat, startPreviewConversation, authorizedRoles, organizationRoles, chapterRoles, error, refreshing, refresh,
    sessionRestricted, sessionRestrictionPending, locked, assuranceUnavailable, privacyCovered,
    sampleHat, sharedDemoVisit, chosenStaffRole, organizationID, conversationPollIntervalMs,
    conversationPollConnected, notificationHistoryScope, captureAccountSessionGuard, chapterMemberships,
  } = useApp();
  const insets = useSafeAreaInsets();
  const windowBottomInset = useWindowBottomInset();
  const focused = useIsFocused();
  const rememberResults = useInboxOrigin(taskDiscussionScope(session?.user.id, organizationID, dashboard?.member?.chapterID), focused);
  // Ledger 1439 (b): the composer focuses only while Messages is in front.
  const focusedNow = useRef(focused);
  focusedNow.current = focused;
  const [draft, setDraft] = useState('');
  // #15782: one key per first message, so sending it again after a lost answer
  // opens the conversation the first try started.
  const [startKeys] = useState(() => createOperationKeys(newOperationID, { maxAgeMs: Infinity }));
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<MessageFilter>('all');
  const [stripFilter, setStripFilter] = useState<MessagesStripFilter>('all');
  const filterScroll = useRef<ScrollView>(null);
  const [filterViewportWidth, setFilterViewportWidth] = useState(0);
  const [filterContentWidth, setFilterContentWidth] = useState(0);
  const [stewardLanding, setStewardLanding] = useState(false);
  const [taskLanding, setTaskLanding] = useState(false);
  const [filterLanding, setFilterLanding] = useState(false);
  // A task-message notification opens the task filter with an empty search,
  // then clears the navigation intent (tooling ledger 50, record 9042).
  const { show } = useLocalSearchParams<{ show?: string }>();
  // #13762: + on another tab links here to open the composer once.
  const { compose } = useLocalSearchParams<{ compose?: string }>();
  // A case pushes a new tab host. Pop that host on the parent stack so the
  // tab navigator cannot take Back to its initial tab instead of the case.
  const caseStack = show === 'case' && focused ? navigation.getParent() : undefined;
  const stackState = caseStack?.getState();
  const caseBack = caseStack && stackState?.routes[stackState.index - 1]?.name === 'issue/[id]'
    ? <Button label={t('Back to issue')} variant="secondary" onPress={caseStack.goBack} />
    : null;
  useEffect(() => {
    if (show !== 'tasks') return;
    setFilter('task');
    setQuery('');
    // #13571: the alert lands on the Tasks list in Newest first, whatever
    // layout the person keeps, until they leave Messages or pick a layout.
    setTaskLanding(true);
    router.setParams({ show: undefined });
    setStripFilter('all');
    setStewardLanding(false);
    setFilterLanding(false);
  }, [router, show]);
  useEffect(() => { if (!focused) setTaskLanding(false); }, [focused]);
  useEffect(() => {
    if (filter === 'task' && filterContentWidth > filterViewportWidth) {
      filterScroll.current?.scrollToEnd({ animated: false });
    }
  }, [filter, filterContentWidth, filterViewportWidth]);
  const [composerOpen, setComposerOpen] = useState(false);
  // #13600: New message rides the bottom bar, so the inbox may be
  // scrolled far below the composer. Every request brings the composer into
  // view and focuses its field, the first time and every time after.
  const [composerReveal, setComposerReveal] = useState(0);
  const composerBlockRef = useRef<View>(null);
  const composerFieldRef = useRef<ComposerField>(null);
  const [busy, setBusy] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const unconfirmed = t('We couldn’t confirm whether your message was sent. Your draft is still here. You can send it again. If it already arrived, it is not sent twice.');
  const sends = useRequestGeneration('first-conversation');
  const sendingNow = useRef(false);
  // #13571: Sections or Newest first, kept per person on this phone. #13639:
  // chosen only in the shared Display sheet, opened from the Display button
  // beside the title; nothing on the page itself switches the layout.
  const [layout, setLayout] = useState<MessageLayout>(messageLayoutDefault);
  const [displayOpen, setDisplayOpen] = useState(false);
  // Record #13572 (look C): a steward conversation's press-and-hold menu, and
  // the last Mark as unread or Mark as read while it runs or when it failed.
  // The menu keeps its row's key and place, and draws the row from the current inbox (#13728).
  const [readMenu, setReadMenu] = useState<{ key: string; anchor: HoldAnchor } | null>(null);
  const [readMark, setReadMark] = useState<{ key: string; kind: MessageInboxItem['kind']; toggle: ReadToggle; status: 'pending' | 'failed' | 'nothing' } | null>(null);
  const readMarkPending = useRef(false);
  const inboxRowRefs = useRef(new Map<string, View>());
  const displayButton = useRef<View>(null);
  // Ledger 1461 (a): how many layout choices the person has made here. The
  // count is read out again after one, never when the kept layout loads or a
  // shortcut lands on Newest first.
  const [layoutChoices, setLayoutChoices] = useState(0);
  // Sections the person folded; every section starts open.
  const [foldedSections, setFoldedSections] = useState<ReadonlySet<MessageSectionKey>>(NO_FOLDED_SECTIONS);
  const [mentions, setMentions] = useState<MentionsState>(MENTIONS_OFF);
  const [mentionsReload, setMentionsReload] = useState(0);
  const [briefingExpanded, setBriefingExpanded] = useState(false);
  const [taskDiscussionsReload, setTaskDiscussionsReload] = useState(0);
  const [reportedPostsReload, setReportedPostsReload] = useState(0);
  const store = useChannelStore();
  useSyncExternalStore(store.subscribe, store.getVersion);
  const channelControls = useChannelControls().controls;
  const pinningOn = channelControls.switches.channelPinning;

  const directAudience = nativeDirectAudience({
    previewHat: mode === 'preview' ? previewHat : null,
    sampleHat: mode === 'authenticated' ? sampleHat : null,
    chosenStaffRole: mode === 'authenticated' ? chosenStaffRole : null,
    authorizedRoles: mode === 'authenticated' ? authorizedRoles : [],
  });
  const canKeepStewardLanding = focused && mode === 'authenticated';
  const dashboardReady = dashboard !== null;
  // Tooling ledger 1004: Home's count of member conversations awaiting a reply
  // sends `awaiting`, the steward landing on the Direct filter, so the list
  // holds the conversations it counts. The Steward messages shortcut keeps All.
  const stewardIntent = show === 'steward' || show === 'awaiting';
  useEffect(() => {
    if (!canKeepStewardLanding) {
      setStewardLanding(false);
      // Use this route's navigation because the global router follows focus.
      if (stewardIntent) setParams({ show: undefined });
      return;
    }
    if (!stewardIntent || !dashboardReady) return;
    const allowed = directAudience === 'steward';
    setStewardLanding(allowed);
    if (allowed && (show === 'awaiting' || !stewardLanding)) {
      setFilter(show === 'awaiting' ? 'direct' : 'all');
      setStripFilter('all');
      setFilterLanding(false);
      setQuery('');
    }
    setParams({ show: undefined });
  }, [canKeepStewardLanding, show, stewardIntent, dashboardReady, directAudience, setParams, stewardLanding]);
  const stewardFirst = canKeepStewardLanding && stewardLanding && directAudience === 'steward';
  const mentionsOn = mode === 'authenticated' && channelControls.switches.mentionSearch;
  const activeStripFilter: MessagesStripFilter = stripFilter === 'mentions' && !mentionsOn ? 'all' : stripFilter;
  useEffect(() => {
    if (stripFilter === 'mentions' && !mentionsOn) setStripFilter('all');
  }, [stripFilter, mentionsOn]);
  // #13571, #13762: a shortcut's landing, an upper filter chosen from Newest
  // first, or a Messages strip filter (DMs, Mentions) shows that list in Newest
  // first without changing the person's saved layout; All restores their own layout.
  const view: MessageLayout = stewardFirst || taskLanding || filterLanding || activeStripFilter !== 'all' ? 'newest' : layout;
  const userId = session?.user.id ?? null;
  const isStewardDirectRow = useCallback(
    (item: MessageInboxItem) => item.kind === 'direct' && !item.peer && item.ownerUserId !== userId,
    [userId],
  );
  const stewardDirect = directAudience === 'steward';
  const canReadOwnHistory = userId !== null && dashboard?.member.id === userId
    && !sessionRestricted && !sessionRestrictionPending && !locked && !assuranceUnavailable && !privacyCovered;
  const readOwnPage = useCallback(({ after }: { after: StewardDirectCursor | null }) => {
    if (!userId) throw new Error('Sign in to read earlier conversations.');
    return loadMemberDirectPage(userId, after, captureAccountSessionGuard(userId));
  }, [captureAccountSessionGuard, userId]);
  // The dashboard and summary poll confirm the first page. The same pager
  // revalidates deeper private rows with the reader for the active audience.
  const directPages = useStewardDirectPages({
    enabled: mode === 'authenticated' && (stewardDirect || canReadOwnHistory),
    scopeKey: JSON.stringify([
      userId, organizationID ?? null, dashboard?.member?.chapterID ?? null, directAudience, sampleHat ?? null,
      chosenStaffRole ?? null, authorizedRoles ?? null, organizationRoles ?? null, chapterRoles ?? null,
      stewardDirect ? null : [notificationHistoryScope, canReadOwnHistory],
    ]),
    firstPage: dashboard?.conversations ?? NO_CONVERSATIONS,
    query: stewardDirect ? query : '',
    pageSize: stewardDirect ? undefined : MAX_DASHBOARD_CONVERSATIONS,
    readPage: stewardDirect ? undefined : readOwnPage,
    // An older row not read again within two summary polls leaves the screen.
    staleAfterMs: stewardDirectStaleAfterMs(conversationPollIntervalMs),
  });
  const conversations = directPages.conversations;
  // The paired list beside an open conversation lists these older pages too.
  usePublishLoadedDirect(mode === 'authenticated' ? loadedDirectScope({ session, organizationID, dashboard, sampleHat,
    chosenStaffRole, authorizedRoles, organizationRoles, chapterRoles }) : null, conversations,
  dashboard?.conversations ?? NO_CONVERSATIONS);
  const stewardUnions = useStewardUnions(conversations);
  const unionNote = stewardUnions.note;
  const stewardConversation = findNativeStewardConversation(conversations, null, stewardUnions.opens);
  // A general conversation of another union never stands in for this one's.
  const generalElsewhere = stewardConversation ? null : findNativeStewardConversation(conversations);
  const copy = messageInboxCopy[language];
  // Tooling ledger 1183: at the largest accessibility text the subtitle beside
  // the compose button split "conversations" inside the word. It now grows
  // with the text size only while its longest word fits its line (#6929).
  const subtitleFit = useWordFit(true, copy.subtitle, styles.subtitle);
  const windowSize = useWindowDimensions();
  const { fontScale } = windowSize;
  const windowWidth = windowSize.width;
  const pageWidth = usePageWidth(windowWidth);
  const headerWraps = Number.isFinite(fontScale) && fontScale >= MESSAGES_HEADER_WRAP_TEXT_SCALE;
  const wideSearchToolbar = pageWidth >= 600 && !headerWraps && mode === 'authenticated';
  const homeCopy = messagesHomeCopy[language];
  // A fresh array each render: the live store updates a row's unread count in
  // place, and the inbox below must rebuild when it does. A refused channel
  // read suppresses cached channel rows, counts and taps until revalidated.
  const channelStatus = store.status();
  const channelsReadRefused = mode === 'authenticated' && Boolean(store.readRefused?.());
  const channels = channelsReadRefused ? [] : store.channels().filter((channel) => mode !== 'preview' || previewHat !== 'member' || !channel.locked);
  // Private two-person conversations (a member writing to an officer, and
  // every other pair), listed as the website lists them (#9162). They belong
  // to the account under every hat and to the selected chapter's scope.
  const peerConversations = usePeerInbox();
  const plainItems = useMemo(
    () => buildMessageInbox(conversations, channels, copy, locale, pinningOn, peerConversations.items),
    [channels, conversations, copy, locale, pinningOn, peerConversations.items],
  );
  const inboxItems = useMemo(() => {
    const notes = new Map(conversations.map((row) => [`direct-${row.id}`, unionNote(row)]));
    return plainItems.map((item) => {
      const note = notes.get(item.key);
      return note ? { ...item, meta: `${item.meta} · ${note}` } : item;
    });
  }, [conversations, plainItems, unionNote]);
  // The hold menu's row as the inbox has it now; a row that left the inbox closes its menu.
  const readMenuItem = readMenu ? inboxItems.find((entry) => entry.key === readMenu.key) ?? null : null;
  useEffect(() => {
    if (readMenu && !readMenuItem) setReadMenu(null);
  }, [readMenu, readMenuItem]);
  // Task discussions count toward All and Tasks. Their list belongs to the
  // selected chapter (taskDiscussionScope).
  const taskDiscussions = useTaskDiscussions(
    mode === 'authenticated' ? taskDiscussionScope(session?.user.id, organizationID, dashboard?.member?.chapterID) : null,
    taskDiscussionsReload,
    conversationPollIntervalMs,
    // The conversation poller's own network signal: no task-discussion poll
    // while the device is offline.
    conversationPollConnected !== false,
  );
  const filterCounts = useMemo(
    () => countMessageFilters(inboxItems, taskDiscussions.items.length),
    [inboxItems, taskDiscussions.items.length],
  );
  const effectiveFilter: MessageFilter = activeStripFilter === 'dms' ? 'direct' : filter;
  const visibleItems = useMemo(() => {
    if (activeStripFilter === 'mentions') {
      return mentions.status === 'ready' ? filterMentionedChannels(inboxItems, mentions.mentionedAt, query, locale) : [];
    }
    return filterMessageInbox(inboxItems, effectiveFilter, query, locale);
  }, [activeStripFilter, effectiveFilter, inboxItems, locale, mentions, query]);
  // Newest first: one list in the inbox's order; on the steward landing the
  // member conversations lead under their own heading.
  const newestGroups = useMemo((): NewestGroup[] => {
    if (!stewardFirst) return [{ key: 'newest', items: visibleItems }];
    const direct = visibleItems.filter(isStewardDirectRow);
    const rest: NewestGroup = { key: 'newest', items: visibleItems.filter((item) => !isStewardDirectRow(item)) };
    return direct.length > 0 ? [{ key: 'steward-direct', items: direct }, rest] : [rest];
  }, [stewardFirst, visibleItems, isStewardDirectRow]);
  // #13571, Sections: Unread, Mentions, Direct messages and Channels, each
  // with a count, over the same search as Newest first.
  const searchedItems = useMemo(() => filterMessageInbox(inboxItems, 'all', query, locale), [inboxItems, locale, query]);
  const sections = useMemo(() => buildMessageSections(searchedItems, {
    mentionedAt: mentionsOn && mentions.status === 'ready' ? mentions.mentionedAt : null,
    stewardConversationID: stewardConversation?.id ?? null,
  }), [mentions, mentionsOn, searchedItems, stewardConversation?.id]);
  const shownTaskDiscussions = useMemo(() => {
    if (activeStripFilter === 'mentions' || activeStripFilter === 'dms') return [];
    if (filter === 'task' || filter === 'all' || view === 'sections') return filterTaskDiscussions(taskDiscussions.items, query, locale, taskDiscussionChapterNames(chapterMemberships));
    return [];
  }, [activeStripFilter, chapterMemberships, filter, view, locale, query, taskDiscussions.items]);
  // Sections shows every searched conversation, so its count and its loading
  // and failure state are the 'all' ones, never a chip filter it hides (a task
  // alert leaves the filter on Tasks; #13604).
  const countFilter: MessageFilter = view === 'sections' ? 'all' : effectiveFilter;
  const resultCount = (view === 'sections' ? searchedItems : visibleItems).length + shownTaskDiscussions.length;
  const unreadBriefingCount = inboxItems.filter((item) => item.unread > 0).length;
  const waitingBriefingCount = inboxItems.filter((item) => item.kind === 'direct' && item.unread === 0).length;
  const staffBriefingHat = mode === 'preview'
    ? previewHat && previewHat !== 'member' ? previewHat : null
    : directAudience === 'steward'
      ? 'steward'
      : mode === 'authenticated' ? explicitLiveStaffHat(authorizedRoles) : null;
  const channelsLoading = mode === 'authenticated' && !channelsReadRefused && (channelStatus === 'idle' || channelStatus === 'loading');
  const channelsFailed = mode === 'authenticated' && (channelStatus === 'error' || channelsReadRefused);
  const channelsError = mode === 'authenticated'
    ? inboxChannelLoadNotice(copy, store.loadFault(), channelsFailed)
    : null;

  // The rows already read may stay usable, but a filter total is meaningful
  // only after all the sources it includes have answered.
  const stewardSearchLoading = directPages.searching && directPages.status === 'loading';
  const stewardSearchFailed = directPages.searching && directPages.status === 'error';
  const directLoading = peerConversations.pending || stewardSearchLoading;
  const directFailed = peerConversations.failed || stewardSearchFailed;
  const briefingLoading = channelsLoading || directLoading;
  const briefingFailed = channelsFailed || directFailed;
  const loadingByFilter = {
    all: channelsLoading || directLoading || taskDiscussions.pending,
    unread: channelsLoading || directLoading,
    direct: directLoading,
    channel: channelsLoading,
    task: taskDiscussions.pending,
  };
  const failureByFilter = {
    all: channelsFailed || directFailed || taskDiscussions.failed,
    unread: channelsFailed || directFailed,
    direct: directFailed,
    channel: channelsFailed,
    task: taskDiscussions.failed,
  };
  const countLoading = activeStripFilter === 'mentions'
    ? channelsLoading || mentions.status === 'loading'
    : loadingByFilter[countFilter];
  const countFailed = (activeStripFilter === 'mentions'
    ? channelsFailed || mentions.status === 'error'
    : failureByFilter[countFilter]) || (countLoading && conversationPollConnected === false);
  const countKnown = !countLoading && !countFailed;
  const resultLabel = countKnown ? copy.resultCount(resultCount) : countFailed ? copy.loadFailedTitle : copy.loadingTitle;

  useEffect(() => {
    let active = true;
    const userID = session?.user.id;
    // The request counter lasts for the whole app process, so only a choice
    // made while this read runs may override what it returns (#13604: a later mount ignored every stored layout once one was saved).
    const startedAt = latestMessageLayoutRequest(userID);
    void readMessageLayoutPreference(userID)
      .then((saved) => { if (active && latestMessageLayoutRequest(userID) === startedAt) setLayout(saved); })
      .catch(() => undefined);
    return () => { active = false; };
  }, [session?.user.id]);

  // The person's mentions, for the Mentions section: the same read as Your
  // mentions, only while the organization has mention search on. Each hit
  // keeps its time, so only a mention newer than the channel's read marker
  // counts (#13639).
  useEffect(() => {
    if (!mentionsOn) { setMentions(MENTIONS_OFF); return undefined; }
    let active = true;
    setMentions((current) => ({ status: 'loading', mentionedAt: current.mentionedAt }));
    channelControlsApi.searchMentions('')
      .then((hits) => { if (active) setMentions({ status: 'ready', mentionedAt: mentionTimesByThread(hits) }); })
      .catch(() => { if (active) setMentions((current) => ({ status: 'error', mentionedAt: current.mentionedAt })); });
    return () => { active = false; };
  }, [mentionsOn, mentionsReload, session?.user.id]);

  // #13639: a choice belongs to the account that made it. When the
  // signed-in account changes, the sheet closes, and a save that fails later
  // leaves the other account's screen alone.
  const signedInUser = useRef(session?.user.id);
  signedInUser.current = session?.user.id;
  useEffect(() => { setDisplayOpen(false); }, [session?.user.id]);

  useEffect(() => {
    if (!staffBriefingHat) return;
    setComposerOpen(false);
    setDraft('');
    startKeys.clear();
    setSendError(null);
  }, [staffBriefingHat, startKeys]);

  // The count is spoken after the member's own filter, search or layout
  // change, never when a background refresh moves it (#13639: a layout change
  // in the Display sheet changes what the count counts). Ledger 1461 (a): the
  // layout part is the person's choices, not the view, which also changes when
  // the kept layout loads or a shortcut lands.
  const resultCountLiveRegion = useResultCountAnnouncement(JSON.stringify([filter, activeStripFilter, query, layoutChoices]), resultLabel);

  // A layout choice shows at once; if the phone cannot store it, the screen
  // goes back to the layout it had and the Display sheet says why. Only the
  // newest choice of the account that made it may answer, so a late failure
  // never undoes a later choice and never reaches another account.
  async function chooseLayout(next: MessageLayout) {
    setLayoutChoices((count) => count + 1);
    setTaskLanding(false);
    setStewardLanding(false);
    setFilterLanding(false);
    setStripFilter('all');
    if (next === layout) return;
    const userID = session?.user.id;
    const previous = layout;
    setLayout(next);
    const saving = saveMessageLayoutPreference(next, userID);
    const request = latestMessageLayoutRequest(userID);
    try {
      await saving;
    } catch (error) {
      if (signedInUser.current !== userID || request !== latestMessageLayoutRequest(userID)) return;
      setLayout(previous);
      throw error;
    }
  }
  const displayLabels: DisplayLabels<MessageLayout, 'inbox', 'inbox', never> = {
    views: homeCopy.layouts,
    groupings: { inbox: copy.inbox },
    orderings: { inbox: copy.inbox },
    properties: {},
    showDone: '',
  };

  function toggleSection(key: MessageSectionKey) {
    void haptics.select();
    setFoldedSections((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  }

  // #13762: Message is a choice of + beside
  // the bottom bar, on every tab (inside the page above the tab bar on older
  // iPhones before iOS 26). A staff briefing has no composer, so it takes no
  // Message choice. In focus, this page takes the choice in place; another tab
  // links here with ?compose=steward, which opens the same way once and then clears.
  const composeShown = !staffBriefingHat && mode !== 'signedOut' && mode !== 'mfaRequired' && !sessionRestricted && Boolean(dashboard);
  // Messages is a screen of its own here, not a tab: it draws its filters and its compose button itself.
  const stripEligible = Boolean(dashboard) && mode !== 'signedOut' && mode !== 'mfaRequired'
    && !sessionRestricted && !locked && !privacyCovered && !caseBack;
  const stripAvailable = focused && stripEligible;
  const selectStripFilter = useCallback((next: MessagesStripFilter) => {
    setStripFilter(next);
    setStewardLanding(false);
    setTaskLanding(false);
    setFilterLanding(false);
    setFilter(next === 'dms' ? 'direct' : 'all');
  }, []);
  const stripSelected: MessagesStripFilter | null =
    activeStripFilter === 'mentions' ? 'mentions'
      : view === 'newest' && effectiveFilter === 'direct' ? 'dms'
        : view === 'sections' || (effectiveFilter === 'all' && !stewardFirst && !taskLanding) ? 'all'
          : null;
  const stripOptions = useMemo(() => messagesStripOptions({ mentionsAvailable: mentionsOn }), [mentionsOn]);
  const messagesStrip = useMemo(() => (
    stripAvailable ? <MessagesStrip options={stripOptions} selected={stripSelected} onSelect={selectStripFilter} /> : null
  ), [stripAvailable, stripOptions, stripSelected, selectStripFilter]);
  const bottomInset = screenBottomInset(insets.bottom);
  usePlusChoiceHandler('message', composeShown && focused ? openSteward : null);
  const composeRequested = compose === 'steward' && focused && composeShown
    && !(stewardUnions.pending && !stewardConversation?.organizationId);
  useEffect(() => {
    if (composeRequested) {
      router.setParams({ compose: undefined } as never);
      openSteward();
      return;
    }
    // Retire a stale ?compose=steward intent once focused and settled ineligible.
    if (compose === 'steward' && focused && !composeShown && mode !== 'booting' && (Boolean(dashboard) || sessionRestricted)) {
      router.setParams({ compose: undefined } as never);
    }
  // openSteward reads this render's conversation; the request is taken once.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [composeRequested, compose, focused, composeShown, mode, dashboard, sessionRestricted]);

  if (mode === 'signedOut') return <Redirect href="/sign-in" />;
  if (mode === 'mfaRequired') return <Redirect href="/mfa-challenge" />;
  // D5-3: a restricted PIN session sees the step-up instead (the server already refuses it).
  if (!dashboard) {
    // BUG-UG-NATIVE-MESSAGES-ACTIVITY-LOADING-FOREVER-20261018: a
    // failed workspace load used to keep the loading copy on screen with no
    // way out. AppProvider records the failure in `error`; this mirrors Home
    // and WorkScreen: say it failed, offer Try again, and let pull-to-refresh
    // retry too. The recovery controls only work once bootstrap has finished
    // (refresh() needs an established session), so they stay hidden while
    // booting instead of rendering as dead controls.
    const canRecover = mode !== 'booting';
    const retry = () => { void refresh('user-refresh'); };
    return (
      <Screen bottomInset={bottomInset} refreshing={canRecover ? refreshing : undefined} onRefresh={canRecover ? retry : undefined}>
        {caseBack}
        <StateMessage
          loading={!error}
          title={error ? copy.loadFailedTitle : copy.loadingTitle}
          body={error == null ? copy.loadingBody : catalogLabel(error)}
          action={error && canRecover
            ? <Button label={copy.tryAgain} variant="secondary" disabled={refreshing} busy={refreshing} onPress={retry} />
            : null}
        />
      </Screen>
    );
  }

  async function beginConversation() {
    if (staffBriefingHat) return;
    if ((mode !== 'authenticated' && mode !== 'preview') || (mode === 'authenticated' && !session) || sendingNow.current) return;
    const cleanDraft = draft.trim();
    if (!cleanDraft) {
      setSendError(copy.composerEmptyError);
      return;
    }
    if (sharedDemoVisit) {
      sharedDemoVisit.writeMessage('direct:first', cleanDraft);
      setDraft(''); setSendError(null);
      return;
    }
    setBusy(true);
    sendingNow.current = true;
    setSendError(null);
    const ticket = sends.begin();
    const writer = captureSessionWriter(session);
    try {
      const id = mode === 'preview' ? startPreviewConversation(cleanDraft) : await startMemberConversation(writer, cleanDraft, startKeys.keyFor(cleanDraft));
      if (!id) throw new Error('unavailable');
      startKeys.clear();
      if (!ticket.isCurrent()) return;
      // Retire this owner's accepted draft even when the later Auth proof is
      // unavailable. That proof gates refresh/navigation, never acceptance.
      setDraft('');
      setComposerOpen(false);
      if (mode !== 'preview') {
        const current = await writer.isCurrent();
        if (!ticket.isCurrent() || !current) return;
        void haptics.success();
        // The start is already accepted. A failed inbox read cannot turn it
        // back into a retryable first message.
        await refresh().catch(() => undefined);
        const stillCurrent = await writer.isCurrent();
        if (!ticket.isCurrent() || !stillCurrent) return;
      }
      router.replace(`/conversation/${id}` as never);
    } catch (error: unknown) {
      const proof = await writer.check();
      if (!ticket.isCurrent() || proof === 'changed') return;
      // The server answers that this union's conversation already exists: one
      // this list has not read yet. Nothing here says which row that is, so
      // none is taken for it: the list is read again and the words stay.
      if (generalElsewhere && conversationAlreadyExists(error)) {
        void refresh().catch(() => undefined);
        setSendError(t('You already have a conversation with these committee members. Open it under Messages to write there. Your text is still here and has not been sent.'));
        void haptics.warning();
        return;
      }
      // Without an answer it may have started; the same words are safe to send again (#15782).
      setSendError(provesNothingSaved(error) || needsStepUp(error) ? copy.composerError : unconfirmed);
      void haptics.warning();
    } finally {
      if (ticket.isCurrent()) { sendingNow.current = false; setBusy(false); }
    }
  }

  async function reloadMessages() {
    peerConversations.reload();
    setTaskDiscussionsReload((value) => value + 1);
    setMentionsReload((value) => value + 1);
    setReportedPostsReload((value) => value + 1);
    await Promise.all([refresh(), store.refresh()]);
  }

  function openSteward() {
    // While the memberships are being read, the press waits as a link does.
    if (stewardUnions.pending && !stewardConversation?.organizationId) {
      router.setParams({ compose: 'steward' } as never);
      return;
    }
    // Keep the CTA's recipient promise exact. If the canonical steward thread
    // is absent, open the backed composer instead of falling through to an
    // unrelated first conversation.
    if (stewardConversation) {
      void haptics.select();
      router.push(`/conversation/${stewardConversation.id}` as never);
      return;
    }
    setSendError(null);
    setComposerOpen(true);
    setComposerReveal((count) => count + 1);
  }

  function openResult(href: string) {
    const filtered = countFilter !== 'all' || activeStripFilter === 'mentions' || query.trim().length > 0;
    router.push((filtered ? rememberResults(href, [
      ...(view === 'sections' ? searchedItems : visibleItems).map(row => row.key),
      ...shownTaskDiscussions.map(row => 'task-' + row.taskID),
    ]) : href) as never);
  }

  function openItem(item: MessageInboxItem) {
    if (item.kind === 'channel' && channelsReadRefused) return;
    void haptics.select();
    openResult(item.peer
      ? `/peer-conversation/${item.id}`
      : item.kind === 'direct'
        ? `/conversation/${item.id}`
        : `/channel/${item.id}`);
  }

  const readCopy = READ_TOGGLE_COPY[language];
  // A signed-in member's own steward conversations, and channels (conversationReadToggle.ts). A channel
  // offers Mark as unread only on the thread holding its space's newest post by someone else, which the
  // store reads apart from its 1,000-post window for a quiet space (ledger 1687).
  const unreadTargets = store.markUnread && store.markUnreadTargets ? store.markUnreadTargets() : new Set<string>();
  const rowReadToggle = (item: MessageInboxItem): ReadToggle | null => (mode === 'authenticated' && session ? readToggleFor(item, unreadTargets) : null);
  // The write runs once at a time; a failure leaves the row as it was and says why.
  async function markRow(item: MessageInboxItem) {
    const toggle = rowReadToggle(item);
    if (!toggle || !session || readMarkPending.current) return;
    readMarkPending.current = true;
    void haptics.select();
    const { kind } = item;
    setReadMark({ key: item.key, kind, toggle, status: 'pending' });
    try {
      if (kind === 'channel') {
        // The channel store writes the space's read cursor and reads the channels again, which brings
        // this row, Unread, Mentions, the tiles and the tab badge up to date. Only its explicit done counts.
        const done = toggle === 'read' ? await store.markRead(item.id, { explicit: true }) : await store.markUnread?.(item.id);
        if (done !== true) throw new Error('The channel was not marked.');
        setReadMark(null);
        return;
      }
      if (item.peer) {
        const chat = peerConversations.items.find((row) => row.id === item.id);
        if (!chat) throw new Error('Private chat unavailable');
        const count = sharedDemoVisit ? practicePeerMark(sharedDemoVisit, chat, toggle)
          : await markMyPeerConversationRead(session, item.id, toggle);
        setReadMark(toggle === 'unread' && !count ? { key: item.key, kind, toggle, status: 'nothing' } : null);
        return;
      }
      const writer = captureSessionWriter(session);
      if (toggle === 'read') await markConversationRead(writer, session.user.id, item.id);
      else if (!(await markConversationUnread(writer, session.user.id, item.id))) {
        setReadMark({ key: item.key, kind, toggle, status: 'nothing' });
        return;
      }
      setReadMark(null);
      // The dashboard read brings this row, the Unread section, the tiles and the tab badge up to date together.
      void refresh();
    } catch {
      setReadMark({ key: item.key, kind, toggle, status: 'failed' });
    } finally {
      readMarkPending.current = false;
    }
  }
  function openRowMenu(item: MessageInboxItem) {
    if (!rowReadToggle(item)) return;
    const fallback: HoldAnchor = { x: 0, y: 160, width: windowWidth, height: 84 };
    const row = inboxRowRefs.current.get(item.key);
    void haptics.select();
    if (!row || typeof row.measureInWindow !== 'function') { setReadMenu({ key: item.key, anchor: fallback }); return; }
    row.measureInWindow((x, y, width, height) => {
      setReadMenu({ key: item.key, anchor: width > 0 && height > 0 ? { x, y, width, height } : fallback });
    });
  }

  const hasActiveQuery = query.trim().length > 0;
  // A member with no steward conversation yet starts one from the first Direct messages row.
  const showStewardStart = mode === 'authenticated' && !staffBriefingHat && !stewardConversation && !hasActiveQuery;
  // A section that could not load says so, with Retry; it is never an empty list.
  const sectionFailure: Record<MessageSectionKey, boolean> = {
    unread: channelsFailed || directFailed,
    mentions: mentionsOn && (mentions.status === 'error' || channelsFailed),
    direct: directFailed,
    channels: channelsFailed,
  };
  const sectionsLoading = channelsLoading || directLoading || (mentionsOn && mentions.status === 'loading');
  const inboxRow = (item: MessageInboxItem, index: number) => {
    const time = formatInboxTime(item, language, viewerZone, regionalFormats);
    const toggle = rowReadToggle(item);
    const toggleLabel = toggle ? readToggleLabel(toggle, readCopy, item.kind) : '';
    return (
    <HighlightRow key={item.key}>
      <ReadSwipeRow testID={`messages-row-swipe-${item.key}`} toggle={toggle} label={toggleLabel} onCommit={() => { void markRow(item); }}>
      <Pressable
        ref={(node) => { if (node) inboxRowRefs.current.set(item.key, node); else inboxRowRefs.current.delete(item.key); }}
        accessibilityRole="button"
        accessibilityLabel={`${item.accessibilityTitle ?? item.title}, ${item.meta}, ${item.preview}${rowLanguage(item).spokenSuffix}${item.unread ? `, ${copy.unreadCount(item.unread, item.unreadCapped)}` : ''}`}
        accessibilityValue={time ? { text: time } : undefined}
        accessibilityActions={toggle ? [{ name: 'activate' }, { name: 'toggleRead', label: toggleLabel }] : undefined}
        onAccessibilityAction={toggle ? (event) => { if (event.nativeEvent.actionName === 'toggleRead') void markRow(item); else openItem(item); } : undefined}
        onPress={() => openItem(item)}
        onLongPress={toggle ? () => openRowMenu(item) : undefined}
        delayLongPress={toggle ? 500 : undefined}
        style={styles.inboxPressable}
      >
        {index > 0 ? <View style={[styles.rowDivider, { backgroundColor: theme.border }]} /> : null}
        {inboxRowFace(item, time)}
      </Pressable>
      </ReadSwipeRow>
    </HighlightRow>
    );
  };
  const inboxRowFace = (item: MessageInboxItem, time = formatInboxTime(item, language, viewerZone, regionalFormats)) => (
        <View style={styles.inboxRow}>
          <View>
            {item.kind === 'direct' ? (
              <ProfilePhoto name={item.title} conversationId={item.id} glowUserId={item.ownerUserId} size={52} interactive={false}>
                <Avatar initials={item.initials ?? '·'} size={52} glowUserId={item.ownerUserId ?? null} />
              </ProfilePhoto>
            ) : item.staffOnly ? (
              // #12808 (android-advisor-041): a staff-only channel is marked with a lock on the
              // neutral body, so it is not mistaken for a member-visible "#" channel.
              <View style={[styles.channelMark, { backgroundColor: theme.muted }]}><Ionicons name="lock-closed" size={22} color={theme.foreground} accessibilityElementsHidden importantForAccessibility="no" /></View>
            ) : (
              <View style={[styles.channelMark, { backgroundColor: theme.secondary }]}><Text style={[styles.hash, { color: theme.secondaryForeground }]}>#</Text></View>
            )}
          </View>
          <View style={styles.rowCopy}>
            <View style={[styles.rowTop, headerWraps && styles.rowStack]}>
              <Text numberOfLines={headerWraps ? undefined : 2} {...platformTextWrap(Platform.OS)} style={[styles.rowTitle, { color: theme.foreground, fontWeight: item.unread ? '800' : '700' }, headerWraps && { flex: 0 }]}>{breakLongHyphenatedRuns(keepDashesBack(item.title))}</Text>
              <Text maxFontSizeMultiplier={1.4} style={[styles.time, { color: item.unread ? theme.primary : theme.mutedForeground }]}>{time}</Text>
            </View>
            <Text numberOfLines={1} style={[styles.preview, { color: item.unread ? theme.foreground : theme.mutedForeground, fontWeight: item.unread ? '600' : '400' }]}>{item.preview}</Text>
            <View style={styles.rowMetaLine}>
              {item.awaitingReply
                ? <View style={styles.metaPill}><StatusPill label={`${rowLanguage(item).prefix}${item.meta}`} tone="due" /></View>
                : <Text style={[styles.meta, { color: theme.mutedForeground }]}>{`${rowLanguage(item).prefix}${item.meta}`}</Text>}
              {item.unread > 0 ? <View style={[styles.badge, { backgroundColor: theme.primary }]}><Text maxFontSizeMultiplier={1.4} style={[styles.badgeText, { color: theme.primaryForeground }]}>{item.unread}{item.unreadCapped ? '+' : ''}</Text></View> : null}
            </View>
          </View>
        </View>
  );
  const emptyTitle = hasActiveQuery ? copy.noSearchTitle
    : activeStripFilter === 'mentions' ? t('No mentions yet')
      : effectiveFilter === 'unread' ? copy.caughtUpTitle
        : effectiveFilter === 'task' ? copy.noTaskDiscussionsTitle : copy.noKindTitle(copy.filters[effectiveFilter]);

  return (
    <Screen bottomInset={bottomInset} refreshing={refreshing} onRefresh={() => { void reloadMessages(); }}>
      <View style={styles.header}>
        <View testID="messages-header-row" style={[styles.headerRow, headerWraps ? styles.headerRowWrapped : null]}>
          <View style={[styles.headerCopy, headerWraps ? styles.headerCopyWrapped : null]}>
            <Text
              accessibilityRole="header"
              adjustsFontSizeToFit
              minimumFontScale={0.5}
              numberOfLines={1}
              style={[styles.title, { color: theme.foreground }]}
            >
              {copy.title}
            </Text>
            <Text onLayout={subtitleFit.onLayout} allowFontScaling={subtitleFit.allowFontScaling} style={[styles.subtitle, { color: theme.mutedForeground }, subtitleFit.style]}>{copy.subtitle}</Text>
          </View>
          {/* #13639: no switch on the working page (standards 3.5, W7, W9);
              Sections or Newest first opens in the Display sheet, as My work's
              List or Board does. A screen reader hears the layout shown. */}
          <Button
            label={t('Display')}
            variant="quiet"
            icon={<Ionicons name="options-outline" size={18} color={theme.primary} accessibilityElementsHidden />}
            accessibilityValue={{ text: homeCopy.layouts[view] }}
            expanded={displayOpen}
            focusRef={displayButton}
            onPress={() => setDisplayOpen(true)}
            testID="messages-display-button"
          />
          {!staffBriefingHat ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={stewardConversation ? copy.messageSteward : copy.composerTitle}
              onPress={openSteward}
              style={({ pressed }) => [styles.composeButton, { backgroundColor: theme.primary, opacity: pressed ? 0.82 : 1 }]}
            >
              <Ionicons name="create-outline" size={22} color={theme.primaryForeground} />
            </Pressable>
          ) : null}
        </View>
        {messagesStrip}
        {/* Ledger 1183: the same fit keeps "demostración:" whole in Spanish. */}
        {sharedDemoVisit ? <Body muted fitWords>{t('Demo practice: direct messages you write stay in this visit. They are not sent or saved.')}</Body> : null}
        {caseBack}
        {/* On a wide iPhone (the Duo unfolded) search and the shortcuts share
            one row. The field keeps one place in the tree in both layouts, so a
            fold or unfold never remounts it and the keyboard stays up. Reading
            order stays shortcuts, then search, as on a narrow phone. */}
        <View style={wideSearchToolbar ? styles.wideSearchToolbar : styles.searchStack}>
          {mode === 'authenticated' ? (
            <View style={styles.shortcuts}>
              <Pressable accessibilityRole="button" accessibilityLabel={t('Reminders')}
                onPress={() => router.push('/reminders' as never)}
                style={[styles.shortcut, { backgroundColor: theme.secondary, borderColor: theme.border }]}>
                <Text style={[styles.shortcutLabel, { color: theme.secondaryForeground }]}>{t('Reminders')}</Text>
              </Pressable>
              {channelControls.switches.mentionSearch ? (
                <Pressable accessibilityRole="button" accessibilityLabel={t('Your mentions')}
                  onPress={() => router.push('/mentions' as never)}
                  style={[styles.shortcut, { backgroundColor: theme.secondary, borderColor: theme.border }]}>
                  <Text style={[styles.shortcutLabel, { color: theme.secondaryForeground }]}>{t('Your mentions')}</Text>
                </Pressable>
              ) : null}
            </View>
          ) : null}
          <View style={wideSearchToolbar ? styles.wideSearchField : null}>
            <SearchField value={query} onChangeText={setQuery} placeholder={copy.search} accessibilityLabel={Platform.OS === 'ios' ? undefined : copy.search} />
          </View>
        </View>
        {/* The same authorized tiles follow search in both layouts. */}
        {mode === 'authenticated' ? <MessagesTileRow tiles={homeTiles} /> : null}
        {readMark && readMark.status !== 'pending' ? (
          <Notice accessibilityRole="alert">{readMark.status === 'nothing' ? (readMark.key.startsWith('peer-') ? readCopy.noPeerMessage : readCopy.nothingToMark) : readToggleFailure(readMark.toggle, readCopy, readMark.kind)}</Notice>
        ) : null}
      </View>

      {/* Mounted only while a row's menu is open (record #13572). */}
      {readMenu && readMenuItem ? <RowHoldMenu
        anchor={focused ? readMenu.anchor : null}
        row={inboxRowFace(readMenuItem)}
        label={readCopy.menu}
        items={rowReadToggle(readMenuItem) ? [{
          id: 'read-toggle',
          label: readToggleLabel(rowReadToggle(readMenuItem) ?? 'unread', readCopy, readMenuItem.kind),
          onPress: () => { setReadMenu(null); void markRow(readMenuItem); },
        }] : []}
        onClose={() => setReadMenu(null)}
      /> : null}

      <DisplaySheet
        open={displayOpen && focused}
        onClose={() => setDisplayOpen(false)}
        returnFocusRef={displayButton}
        spec={messageDisplaySpec}
        labels={displayLabels}
        // Ledger 1461 (b): the sheet shows the layout the person keeps, also
        // while a shortcut's landing shows Newest first for this visit, so
        // choosing Newest first there keeps it.
        value={{ ...messageDisplaySpec.defaults, view: layout }}
        onChange={(next) => chooseLayout(next.view)}
        testID="messages-display-sheet"
      />

      {/* #9162 part 2: the website's Write to an officer. The server lists who
          this member may write to; the screen opens the private conversation. */}
      {mode === 'authenticated' && !staffBriefingHat ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('Write to an officer')}
          accessibilityHint={t('Only you and the officer you choose can read it')}
          onPress={() => { void haptics.select(); router.push('/officer-contact' as never); }}
          style={({ pressed }) => [styles.stewardAction, { borderColor: theme.border, backgroundColor: pressed ? theme.muted : theme.card }]}
        >
          <View style={[styles.stewardIcon, { backgroundColor: theme.secondary }]}>
            <Ionicons name="person-circle-outline" size={20} color={theme.secondaryForeground} />
          </View>
          <View style={styles.stewardCopy}>
            <Text style={[styles.stewardActionText, { color: theme.foreground }]}>{t('Write to an officer')}</Text>
            <Text style={[styles.stewardHint, { color: theme.mutedForeground }]}>{t('Only you and the officer you choose can read it')}</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={theme.mutedForeground} />
        </Pressable>
      ) : null}

      {composerOpen && !staffBriefingHat ? (
        <View ref={composerBlockRef} collapsable={false}>
        <RevealOnRequest request={composerReveal} target={composerBlockRef} onRevealed={() => { if (focusedNow.current) composerFieldRef.current?.focus(); }} />
        <Card>
          <View style={styles.composerHead}>
            <View style={styles.composerTitle}>
              <Heading level={2}>{copy.composerTitle}</Heading>
              <Body muted>{copy.composerBody}</Body>
              {generalElsewhere ? <Body muted>{t('Your other conversation is with the committee members of another union. They cannot read what you write here.')}</Body> : null}
              <DemoMessageEchoes messages={sharedDemoVisit?.messages.get('direct:first')} />
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={copy.composerClose}
              onPress={() => { setComposerOpen(false); setSendError(null); }}
              style={styles.closeComposer}
            >
              <Ionicons name="close" size={20} color={theme.foreground} />
            </Pressable>
          </View>
          {/* Ledger 1439 (a): the field never focuses itself on mount. RevealOnRequest focuses it
              once the page has scrolled to it, on the first open too, so the
              native focus cannot cut that scroll short on iPhone. */}
          <TextInput
            ref={composerFieldRef}
            accessibilityLabel={copy.composerLabel}
            multiline
            maxLength={4_000}
            keyboardAppearance={theme.appearance}
            selectionColor={theme.primary}
            value={draft}
            editable={!busy}
            onChangeText={(value) => {
              if (!value.trim() && !busy) startKeys.clear();
              // Changed words are a new message: what was said of the last ones ends.
              if (sendError === unconfirmed) setSendError(null);
              setDraft(value);
            }}
            placeholder={copy.composerPlaceholder}
            placeholderTextColor={theme.quietForeground}
            style={[styles.input, { backgroundColor: theme.input, borderColor: theme.border, color: theme.foreground }]}
          />
          <View style={styles.composerRow}>
            <Text style={[styles.counter, { color: theme.mutedForeground }]}>{draft.length}/4,000</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={busy ? copy.composerSending : copy.composerSend}
              accessibilityState={{ disabled: busy || !draft.trim() }}
              disabled={busy || !draft.trim()}
              onPress={() => { void beginConversation(); }}
              style={({ pressed }) => [styles.send, { backgroundColor: busy || !draft.trim() ? theme.muted : theme.primary, opacity: pressed && !busy ? 0.82 : 1 }]}
            >
              <Ionicons name="arrow-up" size={22} color={busy || !draft.trim() ? theme.mutedForeground : theme.primaryForeground} />
            </Pressable>
          </View>
          {sendError ? <Notice>{sendError}</Notice> : null}
        </Card>
        </View>
      ) : null}

      {view === 'newest' ? <View style={[styles.filterSection, styles.edgeRow]}>
        <View style={[styles.filterHeading, styles.edgeInset]}>
          <Text style={[styles.filterLabel, { color: theme.mutedForeground }]}>{copy.filterInbox}</Text>
          {filterViewportWidth > 0 && filterContentWidth > filterViewportWidth ? (
            <Text style={[styles.filterLabel, { color: theme.mutedForeground }]}>{copy.scrollFilters}</Text>
          ) : null}
        </View>
        <View accessibilityRole="tablist" accessibilityLabel={copy.filterMessages}>
          <ScrollView
            ref={filterScroll}
            horizontal
            showsHorizontalScrollIndicator
            contentContainerStyle={styles.filterRow}
            onLayout={(event) => setFilterViewportWidth(event.nativeEvent.layout.width)}
            onContentSizeChange={setFilterContentWidth}
          >
            {MESSAGE_FILTERS.map((key) => {
              const selected = activeStripFilter !== 'mentions' && effectiveFilter === key;
              const known = !loadingByFilter[key] && !failureByFilter[key];
              return (
                <Pressable
                  key={key}
                  accessibilityRole="button"
                  accessibilityLabel={copy.filters[key]}
                  accessibilityValue={known ? { text: copy.filterCount(key, copy.filters[key], filterCounts[key], selected) } : undefined}
                  accessibilityState={{ selected }}
                  onPress={() => {
                    if (key === 'direct' || key === 'all') {
                      selectStripFilter(key === 'direct' ? 'dms' : 'all');
                      return;
                    }
                    setFilter(key);
                    setTaskLanding(false);
                    setStripFilter('all');
                    setStewardLanding(false);
                    setFilterLanding(true);
                  }}
                  style={({ pressed }) => [
                    styles.filter,
                    {
                      backgroundColor: selected ? theme.primary : theme.secondary,
                      borderColor: selected ? theme.primary : theme.border,
                      opacity: pressed ? 0.82 : 1,
                    },
                  ]}
                >
                  <Text style={[styles.filterText, { color: selected ? theme.primaryForeground : theme.secondaryForeground }]}>{copy.filters[key]}</Text>
                  {known ? <View style={[styles.filterCount, { backgroundColor: selected ? theme.primaryForeground : theme.card }]}>
                    <Text maxFontSizeMultiplier={1.4} style={[styles.filterCountText, { color: selected ? theme.primary : theme.foreground }]}>{filterCounts[key]}</Text>
                  </View> : null}
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      </View> : null}

      {view === 'newest' && activeStripFilter !== 'mentions' && effectiveFilter === 'unread' ? <Body muted>{copy.unreadScope}</Body> : null}
      <NativeAnnouncementToggle query={query} />
      {mode === 'authenticated' && peerConversations.failed && peerConversations.items.length === 0 ? <Body muted>{t('Private worker conversations could not load. Pull down to try again.')}</Body> : null}
      {channelsLoading ? <Body muted>{copy.checkingChannels}</Body> : null}
      {channelsError ? <Notice>{channelsError}</Notice> : null}

      <ReportedChannelPosts
        inline
        scope={JSON.stringify([userId, organizationID, dashboard?.member?.chapterID, authorizedRoles, sampleHat, chosenStaffRole])}
        enabled={mode === 'authenticated' && hasChannelModerationStaffRole(authorizedRoles) && !sessionRestricted && !sessionRestrictionPending && !locked && !assuranceUnavailable && !privacyCovered && Boolean(dashboard?.member?.chapterID)}
        reloadSignal={reportedPostsReload}
        onDecided={() => { void store.refresh(); }}
      />

      {staffBriefingHat ? (
        <View style={[styles.briefing, { borderColor: theme.border, backgroundColor: theme.card }]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={briefingExpanded ? homeCopy.briefing.collapse : homeCopy.briefing.expand}
            accessibilityState={{ expanded: briefingExpanded }}
            onPress={() => setBriefingExpanded((value) => !value)}
            style={({ pressed }) => [styles.briefingToggle, { backgroundColor: pressed ? theme.muted : theme.card }]}
          >
            <View style={styles.briefingTitleCopy}>
              <Text style={[styles.briefingTitle, { color: theme.foreground }]}>{homeCopy.briefing.title}</Text>
              {briefingExpanded ? <Text style={[styles.briefingHint, { color: theme.mutedForeground }]}>{homeCopy.briefing.body}</Text> : null}
            </View>
            <Ionicons name={briefingExpanded ? 'remove' : 'add'} size={24} color={theme.foreground} />
          </Pressable>
          {briefingExpanded ? <View style={[styles.briefingBody, { borderTopColor: theme.border }]}>
            {briefingLoading || briefingFailed ? <Body muted>{briefingFailed ? copy.loadFailedTitle : copy.loadingTitle}</Body> : <>
              <BriefingRow title={homeCopy.briefing.changed} body={homeCopy.briefing.changedValue(inboxItems.length)} />
              <BriefingRow title={homeCopy.briefing.needsYou} body={homeCopy.briefing.needsYouValue(unreadBriefingCount)} />
              <BriefingRow title={homeCopy.briefing.waiting} body={homeCopy.briefing.waitingValue(waitingBriefingCount)} />
            </>}
            <BriefingRow title={homeCopy.briefing.delivery} body={homeCopy.briefing.deliveryValue} />
          </View> : null}
        </View>
      ) : null}

      <View style={styles.feedHead}>
        <View style={[styles.feedTitleCopy, headerWraps && styles.feedTitleLine]}>
          <Heading level={2}>{view === 'newest' ? copy.newestFirst : copy.inbox}</Heading>
        </View>
        <Text accessibilityLiveRegion={resultCountLiveRegion} style={[styles.resultCount, { color: theme.mutedForeground }]}>{resultLabel}</Text>
      </View>
      {/* Both layouts: when the Inbox line says Messages could not load, Try
          again sits under it (device look of #13604: in Sections a failed
          task or poll read named the failure with nothing to retry). */}
      {countFailed ? <Button label={copy.tryAgain} variant="secondary" disabled={refreshing} busy={refreshing} onPress={() => {
        if (directAudience === 'steward' && directPages.searching && directPages.status === 'error'
          && (countFilter === 'all' || countFilter === 'unread' || countFilter === 'direct')) directPages.loadMore();
        void reloadMessages();
      }} /> : null}

      {view === 'newest' ? (visibleItems.length > 0 ? (
        <>
          <View style={[styles.inboxList, { borderColor: theme.border }]}>
            {newestGroups.map((group, groupIndex) => (
              <HighlightList key={group.key}>
                {group.key === 'steward-direct' ? (
                  <Text accessibilityRole="header" style={[styles.groupTitle, { color: theme.mutedForeground }]}>{t('Committee messages')}</Text>
                ) : groupIndex > 0 ? <View style={[styles.groupRule, { backgroundColor: theme.border }]} /> : null}
                {group.items.map(inboxRow)}
              </HighlightList>
            ))}
          </View>
          {activeStripFilter === 'mentions' ? (
            <Pressable accessibilityRole="link" onPress={() => router.push('/mentions' as never)} style={styles.sectionLink}>
              <Text style={[styles.sectionLinkText, { color: theme.primary }]}>{homeCopy.allMentions}</Text>
            </Pressable>
          ) : null}
        </>
      ) : shownTaskDiscussions.length > 0 || !countKnown ? null : (
        <Card style={styles.emptyState}>
          <View style={[styles.emptyIcon, { backgroundColor: theme.secondary }]}>
            <Ionicons accessible={false} name={activeStripFilter !== 'mentions' && effectiveFilter === 'unread' ? 'checkmark' : 'search'} size={22} color={theme.secondaryForeground} />
          </View>
          <Heading level={2}>{emptyTitle}</Heading>
          <Body muted>{hasActiveQuery ? copy.noSearchBody : copy.noMessagesBody}</Body>
          {(activeStripFilter !== 'all' || effectiveFilter !== 'all' || hasActiveQuery) ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => { selectStripFilter('all'); setQuery(''); }}
              style={[styles.resetAction, { borderColor: theme.border, backgroundColor: theme.secondary }]}
            >
              <Text style={[styles.resetActionText, { color: theme.secondaryForeground }]}>{copy.showAll}</Text>
            </Pressable>
          ) : null}
        </Card>
      )) : (
        <>
          {messageSectionKeys.map((key) => {
            const section = sections.find((candidate) => candidate.key === key);
            const items = section?.items ?? [];
            const failed = sectionFailure[key];
            const stewardStart = key === 'direct' && showStewardStart;
            if (items.length === 0 && !failed && !stewardStart) return null;
            const title = homeCopy.sections[key];
            const open = !foldedSections.has(key);
            return (
              <View key={key} testID={`messages-section-${key}`} style={styles.section}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={homeCopy.sectionCount(title, items.length)}
                  accessibilityHint={open ? homeCopy.collapseSection(title) : homeCopy.expandSection(title)}
                  accessibilityState={{ expanded: open }}
                  onPress={() => toggleSection(key)}
                  style={({ pressed }) => [styles.sectionHead, { opacity: pressed ? 0.72 : 1 }]}
                >
                  <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.foreground }]}>{title}</Text>
                  {items.length > 0 ? (
                    <View style={[styles.sectionCount, { backgroundColor: key === 'unread' ? theme.primary : theme.muted }]}>
                      <Text maxFontSizeMultiplier={1.4} style={[styles.sectionCountText, { color: key === 'unread' ? theme.primaryForeground : theme.foreground }]}>{items.length}</Text>
                    </View>
                  ) : null}
                  <Ionicons name={open ? 'chevron-down' : 'chevron-forward'} size={18} color={theme.mutedForeground} accessibilityElementsHidden importantForAccessibility="no" />
                </Pressable>
                {open && failed ? (
                  <View style={styles.sectionFailure}>
                    <Notice>{homeCopy.sectionFailed[key]}</Notice>
                    <Button label={homeCopy.retry} variant="secondary" disabled={refreshing} busy={refreshing} onPress={() => { void reloadMessages(); }} />
                  </View>
                ) : null}
                {open && (items.length > 0 || stewardStart) ? (
                  <View style={[styles.inboxList, { borderColor: theme.border }]}>
                    <HighlightList>
                      {stewardStart ? (
                        <HighlightRow>
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={`${homeCopy.stewardStartTitle}, ${homeCopy.stewardStartHint}`}
                            onPress={openSteward}
                            style={styles.inboxPressable}
                          >
                            <View style={styles.inboxRow}>
                              <View style={[styles.channelMark, { backgroundColor: theme.secondary }]}><Ionicons name="chatbubble-ellipses" size={22} color={theme.secondaryForeground} accessibilityElementsHidden importantForAccessibility="no" /></View>
                              <View style={styles.rowCopy}>
                                <Text style={[styles.rowTitle, { color: theme.foreground }]}>{homeCopy.stewardStartTitle}</Text>
                                <Text style={[styles.preview, { color: theme.mutedForeground }]}>{homeCopy.stewardStartHint}</Text>
                              </View>
                            </View>
                          </Pressable>
                        </HighlightRow>
                      ) : null}
                      {items.map((item, index) => inboxRow(item, stewardStart ? index + 1 : index))}
                    </HighlightList>
                  </View>
                ) : null}
                {open && key === 'mentions' && items.length > 0 ? (
                  <Pressable accessibilityRole="link" onPress={() => router.push('/mentions' as never)} style={styles.sectionLink}>
                    <Text style={[styles.sectionLinkText, { color: theme.primary }]}>{homeCopy.allMentions}</Text>
                  </Pressable>
                ) : null}
              </View>
            );
          })}
          {sections.length === 0 && !showStewardStart && !Object.values(sectionFailure).some(Boolean) && !sectionsLoading && shownTaskDiscussions.length === 0 ? (
            <Card style={styles.emptyState}>
              <View style={[styles.emptyIcon, { backgroundColor: theme.secondary }]}>
                <Ionicons accessible={false} name="search" size={22} color={theme.secondaryForeground} />
              </View>
              <Heading level={2}>{hasActiveQuery ? copy.noSearchTitle : copy.noKindTitle(copy.filters.all)}</Heading>
              <Body muted>{hasActiveQuery ? copy.noSearchBody : copy.noMessagesBody}</Body>
            </Card>
          ) : null}
        </>
      )}
      {mode === 'authenticated' && activeStripFilter !== 'mentions' && (view === 'sections' || (stewardDirect ? effectiveFilter !== 'task' : ['all', 'unread', 'direct'].includes(effectiveFilter))) ? (
        <DirectPagesFooter pages={directPages} loadedCount={conversations.length} showEnd={stewardDirect} />
      ) : null}
      {mode === 'authenticated' && activeStripFilter !== 'mentions' && (view === 'sections' || effectiveFilter === 'all' || effectiveFilter === 'task') ? (
        <TaskDiscussionsSection items={shownTaskDiscussions} failed={taskDiscussions.failed} onOpen={openResult} />
      ) : null}
      <NativeFeatureGuide feature="messages" blocksPractice={() => sendingNow.current} />
    </Screen>
  );
}

const NO_CONVERSATIONS: readonly MemberConversation[] = [];

// The continuation, loading, failure and end states of Direct lists. A failed page keeps every loaded row and offers the same request again.
function DirectPagesFooter({ pages, loadedCount, showEnd }: { pages: StewardDirectPages; loadedCount: number; showEnd: boolean }) {
  const { language } = useNativeUi();
  const copy = language === 'es' ? stewardDirectPagesSpanishCopy : stewardDirectPagesCopy;
  if (pages.status === 'error') {
    return (
      <View style={styles.pagesFooter}>
        <Notice>{copy.failed}</Notice>
        <Button label={copy.tryAgain} variant="secondary" onPress={pages.loadMore} />
      </View>
    );
  }
  if (pages.status === 'loading') {
    return (
      <View style={styles.pagesFooter}>
        <Button label={pages.searching ? copy.searching : copy.loadingOlder} variant="secondary" busy onPress={pages.loadMore} />
      </View>
    );
  }
  if (pages.hasMore) {
    return (
      <View style={styles.pagesFooter}>
        <Button label={pages.searching ? copy.showMoreResults : copy.showOlder} variant="secondary" onPress={pages.loadMore} />
      </View>
    );
  }
  if (!showEnd || !pages.ended || (loadedCount === 0 && !pages.searching)) return null;
  return (
    <View style={styles.pagesFooter}>
      <Body muted>{pages.searching ? copy.allResults : copy.allShown(loadedCount)}</Body>
      {/* A name search cannot see message text in conversations not yet
          opened, so older pages stay one press away during a search. */}
      {pages.searching && pages.olderHasMore ? (
        <Button
          label={pages.olderStatus === 'loading' ? copy.loadingOlder : pages.olderStatus === 'error' ? copy.tryAgain : copy.showOlder}
          variant="secondary"
          busy={pages.olderStatus === 'loading'}
          onPress={pages.loadOlder}
        />
      ) : null}
    </View>
  );
}

function BriefingRow({ title, body }: { title: string; body: string }) {
  const theme = useTheme();
  return <View style={styles.briefingRow}><Text style={[styles.briefingRowTitle, { color: theme.foreground }]}>{title}</Text><Text style={[styles.briefingRowBody, { color: theme.mutedForeground }]}>{body}</Text></View>;
}

function formatInboxTime(item: MessageInboxItem, language: NativeLanguage, zone: string, formats: OrganizationRegionalFormats | null | undefined): string {
  if (!item.timestamp) return item.fallbackTime;
  return inboxTime(new Date(item.timestamp), language, zone, formats) ?? item.fallbackTime;
}

const NO_FOLDED_SECTIONS: ReadonlySet<MessageSectionKey> = new Set();
// Ledger 1461 (d): from this text size up (the accessibility sizes) the
// title and subtitle take the whole line and the Display button wraps under
// them, as on My work, instead of shrinking the title beside a grown button.
// Below it the header is one row, as before.
const MESSAGES_HEADER_WRAP_TEXT_SCALE = 1.5;
type NewestGroup = { key: 'newest' | 'steward-direct'; items: MessageInboxItem[] };
type MentionsState = { status: 'off' | 'loading' | 'ready' | 'error'; mentionedAt: ReadonlyMap<string, readonly string[]> };
const MENTIONS_OFF: MentionsState = { status: 'off', mentionedAt: new Map() };

/** Each mentioned channel with the times the person was mentioned there. */
function mentionTimesByThread(hits: readonly { threadId: string; createdAt: string }[]): ReadonlyMap<string, readonly string[]> {
  const byThread = new Map<string, string[]>();
  for (const hit of hits) byThread.set(hit.threadId, [...(byThread.get(hit.threadId) ?? []), hit.createdAt]);
  return byThread;
}

const styles = StyleSheet.create({
  // The header's own gap, so a narrow phone keeps its 12pt between shortcuts and search.
  searchStack: { gap: spacing.md },
  wideSearchToolbar: { flexDirection: 'row-reverse', alignItems: 'center', gap: spacing.sm },
  wideSearchField: { flex: 1, minWidth: 0 },
  shortcuts: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  shortcut: { minHeight: minimumTouchTarget, maxWidth: '100%', flexShrink: 1, justifyContent: 'center', paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderRadius: radii.pill, borderWidth: StyleSheet.hairlineWidth },
  shortcutLabel: { fontSize: 14, lineHeight: 20, ...typeface.controlStrong, flexShrink: 1 },
  header: { gap: spacing.md },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  // Give both headings a definite width at either size. Returning to flex: 1
  // can leave a mounted heading with the previous whole-line basis (#15752).
  headerCopy: { flexGrow: 1, width: '0%', gap: 2 },
  // Ledger 1461 (d): at the accessibility text sizes the buttons wrap under
  // the title and subtitle, which take the whole line.
  headerRowWrapped: { flexWrap: 'wrap' },
  // #15416: a '100%' basis ran the subtitle past the cover display's edge on
  // the iPhone Duo; a whole-line width keeps it inside the line.
  headerCopyWrapped: { width: '100%' },
  // UX-UNIONGROUND-AUDIT-APPS-TYPE-SCALE-OFF-20261207 (#12859): every tab root
  // and pushed page title is on the one page-title scale, 22/28 (ui.tsx
  // heading1); Messages' 34 pt title outranked Pulse and Work.
  title: { fontSize: 22, lineHeight: 28, ...typeface.heading, letterSpacing: -0.25 },
  subtitle: { fontSize: 14, lineHeight: 19, ...typeface.bodyMedium },
  // #13571: a folding section with its count.
  section: { gap: spacing.xs },
  sectionHead: { minHeight: minimumTouchTarget, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  sectionTitle: { flexShrink: 1, fontSize: 17, lineHeight: 22, ...typeface.heading },
  sectionCount: { minWidth: 24, minHeight: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.xs },
  sectionCountText: { fontSize: 12, lineHeight: 16, ...typeface.controlStrong },
  sectionFailure: { gap: spacing.sm },
  sectionLink: { minHeight: minimumTouchTarget, justifyContent: 'center', alignSelf: 'flex-start' },
  sectionLinkText: { fontSize: 15, lineHeight: 20, ...typeface.control, textDecorationLine: 'underline' },
  groupRule: { height: StyleSheet.hairlineWidth },
  composeButton: { width: minimumTouchTarget, height: minimumTouchTarget, borderRadius: radii.pill, alignItems: 'center', justifyContent: 'center' },
  // BUG-UNIONGROUND-AUDIT-APPS-TEXT-CUT-OFF-20261207 (#12780, android-member-018,
  // ios-member-020/021): the sideways rows ended at the page margin, so the chip or
  // item that did not fit was sliced there. They now run to the screen edges, with
  // the page margin inside their content, so the next one passes off the edge whole.
  // The bleed sits on the two sections, which are direct children of the full-width
  // page content, so each ScrollView stays inside its parent's bounds and Android
  // still delivers a drag that starts in the edge strip; their labels keep the margin.
  stewardAction: { minHeight: 64, borderWidth: StyleSheet.hairlineWidth, borderRadius: radii.lg, paddingHorizontal: spacing.md, flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  stewardIcon: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  stewardCopy: { flex: 1, gap: 1 },
  stewardActionText: { fontSize: 15, lineHeight: 20, ...typeface.controlStrong },
  stewardHint: { fontSize: 12, lineHeight: 16, ...typeface.bodyMedium },
  composerHead: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md },
  composerTitle: { flex: 1, gap: spacing.xs },
  closeComposer: { width: minimumTouchTarget, height: minimumTouchTarget, alignItems: 'center', justifyContent: 'center' },
  input: { minHeight: 132, borderWidth: 1, borderRadius: radii.md, padding: spacing.md, fontSize: 16, lineHeight: 23, textAlignVertical: 'top' },
  composerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  counter: { fontSize: 12, lineHeight: 16 },
  send: { width: minimumTouchTarget, height: minimumTouchTarget, borderRadius: radii.pill, alignItems: 'center', justifyContent: 'center' },
  // BUG-UNIONGROUND-AUDIT-APPS-TEXT-CUT-OFF-20261207 (#12780): the sideways chip row runs to the screen
  // edges with the page margin inside its content, so a chip that does not fit passes off the edge whole.
  edgeRow: { marginHorizontal: -spacing.lg },
  edgeInset: { paddingHorizontal: spacing.lg },
  filterSection: { gap: spacing.xs },
  filterHeading: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: spacing.sm },
  filterLabel: { fontSize: 12, lineHeight: 16, ...typeface.controlStrong },
  filterRow: { flexDirection: 'row', gap: spacing.sm, paddingBottom: spacing.xs, paddingHorizontal: spacing.lg },
  filter: { minHeight: minimumTouchTarget, borderWidth: StyleSheet.hairlineWidth, borderRadius: radii.pill, paddingHorizontal: spacing.md, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  filterText: { fontSize: 14, lineHeight: 19, ...typeface.controlStrong },
  filterCount: { minWidth: 24, minHeight: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.xs, paddingVertical: 2 },
  filterCountText: { fontSize: 11, lineHeight: 15, ...typeface.controlStrong },
  briefing: { overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth, borderRadius: radii.lg },
  briefingToggle: { minHeight: minimumTouchTarget, flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.md },
  briefingTitleCopy: { flex: 1, gap: 2 },
  briefingTitle: { fontSize: 16, lineHeight: 22, ...typeface.heading },
  briefingHint: { fontSize: 12, lineHeight: 17 },
  briefingBody: { borderTopWidth: StyleSheet.hairlineWidth },
  briefingRow: { minHeight: 70, gap: 3, padding: spacing.md },
  briefingRowTitle: { fontSize: 13, lineHeight: 18, ...typeface.controlStrong },
  briefingRowBody: { fontSize: 13, lineHeight: 18 },
  feedHead: { flexWrap: 'wrap', flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', gap: spacing.md },
  feedTitleCopy: { flexGrow: 1, width: '0%', gap: 1 },
  // At large text the list's name takes the line and the count wraps under it
  // (a percentage width, as headerCopyWrapped: #15416).
  feedTitleLine: { width: '100%' },
  // Record 12874, area 9 (ios-vp-205): the count matches the line beside it, so the
  // two sit on one baseline in one size.
  resultCount: { flexShrink: 1, ...typeface.body, fontSize: 16, lineHeight: 23 },
  inboxList: { borderTopWidth: StyleSheet.hairlineWidth, borderBottomWidth: StyleSheet.hairlineWidth },
  // Record 12862 (android-admin-157): keep the larger gap above each section label and the full-width hairline.
  groupTitle: { paddingTop: spacing.md, paddingBottom: 0, fontSize: 11, lineHeight: 15, ...typeface.controlStrong, letterSpacing: 0.8, textTransform: 'uppercase' },
  inboxPressable: { minHeight: minimumTouchTarget, paddingVertical: spacing.sm },
  // Record 12862 (android-member-183): a row's hairline starts at the text column (the 52 avatar plus the row gap),
  // so avatars stay grouped with their rows; section boundaries stay full width (groupTitle).
  rowDivider: { position: 'absolute', top: 0, right: 0, left: 52 + spacing.md, height: StyleSheet.hairlineWidth },
  // Record 12862 (android-advisor-155): the avatar or # disc tops the title line, as the date does, not the middle of
  // a four-line channel row.
  inboxRow: { minHeight: 52, flexDirection: 'row', gap: spacing.md, alignItems: 'flex-start' },
  channelMark: { width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center' },
  hash: { fontSize: 20, lineHeight: 24, ...typeface.controlStrong },
  rowCopy: { flex: 1, gap: 2 },
  rowTop: { flexDirection: 'row', alignItems: 'baseline', gap: spacing.sm },
  rowStack: { flexDirection: 'column', alignItems: 'stretch', gap: spacing.xs },
  rowTitle: { flex: 1, fontSize: 16.5, lineHeight: 22, ...typeface.controlStrong },
  time: { flexShrink: 0, fontSize: 12, lineHeight: 16 },
  preview: { fontSize: 14.5, lineHeight: 20 },
  rowMetaLine: { minHeight: 20, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  meta: { flex: 1, fontSize: 12, lineHeight: 16, ...typeface.bodyMedium },
  metaPill: { flex: 1, alignItems: 'flex-start' },
  badge: { minWidth: 22, minHeight: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 },
  badgeText: { fontSize: 11, lineHeight: 15, ...typeface.controlStrong },
  emptyState: { alignItems: 'flex-start' },
  emptyIcon: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  resetAction: { minHeight: minimumTouchTarget, borderWidth: StyleSheet.hairlineWidth, borderRadius: radii.md, paddingHorizontal: spacing.lg, alignItems: 'center', justifyContent: 'center' },
  resetActionText: { fontSize: 14, lineHeight: 19, ...typeface.controlStrong },
  pagesFooter: { gap: spacing.sm, paddingTop: spacing.sm },
});
