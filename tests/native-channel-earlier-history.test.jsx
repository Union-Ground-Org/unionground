import { stubSessionWriter } from '../apps/mobile/src/testing/stubSessionWriter';
// The alert lines wait for the page in front; the root tests have no router package.
vi.mock("expo-router/build/react-navigation/core/NavigationContext", async () => ({ NavigationContext: (await import("react")).createContext(null) }));
vi.mock('react', async () => await import('react'));
import { act, configure, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

// BUG-UG-NATIVE-CHANNEL-HIDES-POSTS-PAST-NEWEST-1000-20261110: the
// mounted native channel screen for a thread whose newest window was full.
// Earlier posts open above the window, page by page, with fictional Tamarack
// posts only.
const mock = vi.hoisted(() => ({
 session: {user:{id:'member-a'}}, channels: [], cursors: new Map(), earlier: vi.fn(), mode: 'authenticated', version: 0, memberLanguage: 'en',
 hydrateSource: vi.fn(), post: undefined, held: new Map(),
 screen: {props: null, scrollTo: vi.fn(), scrollToEnd: vi.fn()}, threadLayout: null,
}));
vi.mock('@expo/vector-icons', () => ({Ionicons:()=>null}));
vi.mock('expo-router', () => ({
 Redirect:()=>null,
 useLocalSearchParams:()=>({id:'thread-quiet',post:mock.post}),
 useRouter:()=>({push:vi.fn(),canGoBack:()=>true}),
}));
vi.mock('react-native-safe-area-context', () => ({useSafeAreaInsets:()=>({top:0,bottom:0})}));
vi.mock('react-native', () => {
 // #12970: the thread reports its own layout, which the channel's open position reads (#12957).
 const Host = ({children, accessibilityLabel, accessibilityRole, accessibilityElementsHidden, pointerEvents, onLayout}) => {
  if (onLayout && /^(Messages in|Mensajes en) /.test(accessibilityLabel ?? '')) mock.threadLayout = onLayout;
  return (
  <div aria-label={accessibilityLabel} role={accessibilityRole === 'header' ? 'heading' : undefined}
   aria-hidden={accessibilityElementsHidden} data-pointer-events={pointerEvents}>{children}</div>
  );
 };
 return {
  Animated:{Value:class {}},
  AppState:{currentState:'active',addEventListener:()=>({remove(){}})}, Platform:{OS:'android'},
  View:Host, ScrollView:Host,
  Pressable:({children,onPress,accessibilityLabel,disabled})=>(
   <button aria-label={accessibilityLabel} disabled={disabled} onClick={onPress}>
    {typeof children === 'function' ? children({pressed:false}) : children}
   </button>
  ),
  Text:({children})=><span>{children}</span>,
  TextInput:({accessibilityLabel})=><textarea aria-label={accessibilityLabel}/>,
  StyleSheet:{create:(value)=>value,hairlineWidth:1},
  useWindowDimensions:()=>({width:390,height:844,scale:3,fontScale:1}),
 };
});
vi.mock('../apps/mobile/src/features/SavedPulseCharts', () => ({LiveChartMessage:()=>null}));
vi.mock('../apps/mobile/src/components/TopChrome', () => ({TopRamp:()=>null,FrostedCapsule:({children})=><div>{children}</div>,withAlpha:()=>undefined}));
vi.mock('../apps/mobile/src/components/ui', () => {
 const Host = ({children}) => <div>{children}</div>;
 return { useOutcomeAnnouncement: () => undefined,
  Avatar:()=>null, Body:Host, StateMessage:({title})=><p>{title}</p>,
  Notice:({children})=><p role="alert">{children}</p>,
  Button:({label,onPress,busy})=><button aria-busy={busy ? 'true' : undefined} disabled={busy} onClick={onPress}>{label}</button>,
  Screen:(props) => {
   mock.screen.props = props;
   if (props.scrollRef) props.scrollRef.current = {scrollTo:mock.screen.scrollTo, scrollToEnd:mock.screen.scrollToEnd};
   return <div>{props.children}</div>;
  },
 };
});
vi.mock('../apps/mobile/src/components/WorkflowActions', () => ({WorkflowMessageActions:({children,accessibilityLabel})=><article aria-label={accessibilityLabel}>{children}</article>}));
vi.mock('../apps/mobile/src/components/MessageReactions', () => ({AddReactionChip:()=>null,MessageReactionButton:()=>null,MessageReactionPicker:()=>null}));
vi.mock('../apps/mobile/src/components/NativeMessageActions', () => ({NativeMessageActions:()=>null}));
vi.mock('../apps/mobile/src/components/ChannelPollCard', () => ({ChannelPollCard:()=>null}));
vi.mock('../apps/mobile/src/components/ChannelPostModerationSheet', () => ({RemoveOwnPostSheet:()=>null,RemoveChannelPostSheet:()=>null,ReportChannelPostSheet:()=>null,RemovedChannelPostView:()=>null,RemovedTopicTitleNote:()=>null}));
vi.mock('../apps/mobile/src/components/MessageReplies', () => ({MessageReplies:()=>null,ParentMessageControl:()=>null,ReplyCountControl:()=>null,useMessageReplyCounts:()=>({})}));
vi.mock('../apps/mobile/src/components/ChannelControls', () => ({
 CHANNEL_BODY_LINE_HEIGHT:21, ChannelHighlightedBody:({body})=><p>{body}</p>, ChannelSettingsPanel:()=>null, MentionPickerPanel:()=>null, channelHasAnyControl:()=>false,
}));
vi.mock('../apps/mobile/src/data/channelControls', () => ({channelControlsApi:{}, useChannelControls:()=>({controls:{switches:{}},live:false,applySetting:vi.fn()})}));
vi.mock('../apps/mobile/src/lib/announce', () => ({
  announceForAccessibility: vi.fn(),
  useAccessibilityAnnouncementQueue: () => () => {},
}));
vi.mock('../apps/mobile/src/services/supabase', () => ({captureSessionWriter: () => stubSessionWriter(() => (null)),getSupabaseClient:()=>null}));
// The list a phone keeps needs its secure storage, which root CI does not install.
vi.mock('../apps/mobile/src/services/blockedPeopleStore', () => ({
 onBlockedPeopleUnion:()=>()=>{}, readBlockedPeople:async()=>null, keepBlockedPeople:async()=>{}, changeBlockedPerson:async()=>{},
}));
vi.mock('../apps/mobile/src/services/haptics', () => ({haptics:{impact:vi.fn(),select:vi.fn()}}));
vi.mock('../apps/mobile/src/theme/ThemeProvider', () => ({useTheme:()=>({})}));
vi.mock('../apps/mobile/src/state/AppProvider', () => ({useApp:()=>({mode:mock.mode,session:mock.session,dashboard:null,previewHat:null,authorizedRoles:[],organizationID:'tamarack',memberLanguage:mock.memberLanguage})}));
vi.mock('../apps/mobile/src/data/liveChannels', async (original) => {
 const actual = await original();
 const live = {
  ...actual.liveChannelStore,
  acquire:()=>undefined, release:()=>undefined,
  channels:()=>mock.channels, channel:(id)=>mock.channels.find((row)=>row.id===id) ?? null,
  getVersion:()=>mock.version, subscribe:()=>()=>undefined,
  status:()=>'ready', error:()=>null, loadFault:()=>null, poll:()=>null, markRead:()=>undefined,
  actionDiagnosis:()=>null, markReadFault:()=>null,
  earlierCursor:(id)=>mock.cursors.get(id) ?? null,
  earlierPosts:mock.earlier, hydrateSource:mock.hydrateSource, earlierWithheld:(id)=>mock.held.get(id),
 };
 return {...actual, liveChannelStore:live};
});
import ChannelScreen from '../apps/mobile/app/channel/[id]';

configure({asyncUtilTimeout:5000});

const capsule = '[aria-hidden="true"][data-pointer-events="none"]';
const BASE = Date.parse('2026-09-01T15:00:00.000Z');
function post(number) {
 const label = String(number).padStart(4, '0');
 return {id:`post-${label}`, author:'Member B', initials:'MB', time:'', body:`Tamarack post ${label}`, createdAt:new Date(BASE + number * 60_000).toISOString()};
}
const range = (from, to) => Array.from({length:to - from + 1}, (_, index) => post(from + index));
const shownBodies = () => screen.queryAllByText(/^Tamarack post \d{4}$/).map((node) => node.textContent);
function thread(messages) {
 return {id:'thread-quiet', spaceID:'space-1', name:'quiet', topic:'general', unread:0, messages};
}

beforeEach(() => {
 mock.mode = 'authenticated';
 mock.memberLanguage = 'en';
 mock.post = undefined;
 mock.hydrateSource.mockReset();
 mock.version += 1;
 mock.channels = [thread(range(401, 403))];
 mock.cursors = new Map([['thread-quiet', {createdAt:post(401).createdAt, id:post(401).id}]]);
 mock.earlier.mockReset();
 mock.held = new Map();
 mock.screen.scrollTo.mockReset();
 mock.screen.scrollToEnd.mockReset();
});

it.each([
 ['en', 'Long chapter meeting thread and announcements for the next meeting', 'Back'],
 ['es', 'Conversación de la sección sobre las próximas reuniones y anuncios', 'Atrás'],
])('keeps the channel name visible at the newest message in %s', async (language, name, back) => {
 mock.memberLanguage = language;
 mock.channels = [{...thread(range(304, 403)), name}];
 const { container } = render(<ChannelScreen/>);
 await screen.findByText('Tamarack post 0403');
 // A hundred posts run far past the first screen, so the channel opens at the newest one (#12957).
 act(() => mock.threadLayout({nativeEvent:{layout:{x:0, y:120, width:390, height:9000}}}));
 act(() => mock.screen.props.children.props.onLayout({nativeEvent:{layout:{x:0, y:96, width:390, height:9200}}}));
 await waitFor(() => expect(mock.screen.scrollToEnd).toHaveBeenCalledWith({animated:false}));
 expect(within(container.querySelector(capsule)).getByText(name)).toBeInTheDocument();
 expect(screen.getByRole('button', {name:back})).toBeInTheDocument();
});

it.each([
 ['en', 'Channel', 'Loading selected message'],
 ['es', 'Canal', 'Cargando el mensaje seleccionado'],
])('withholds the channel capsule while validating a linked post in %s', async (language, fallback, loading) => {
 mock.memberLanguage = language;
 mock.post = post(403).id;
 let finish;
 mock.hydrateSource.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
 const { container } = render(<ChannelScreen/>);

 expect(mock.hydrateSource).toHaveBeenCalledWith('thread-quiet', mock.post, expect.any(Function));
 expect(screen.getByText(loading)).toBeInTheDocument();
 expect(screen.getByRole('heading', {name:fallback})).toBeInTheDocument();
 expect(container.querySelector(capsule)).toBeNull();

 await act(async () => { finish(true); });
 expect(within(container.querySelector(capsule)).getByText('quiet')).toBeInTheDocument();
 expect(screen.getByRole('heading', {name:'quiet'})).toBeInTheDocument();
 expect(screen.getByText('Tamarack post 0403')).toBeInTheDocument();
});

it('speaks channel history controls and the prepend announcement in the session language', async () => {
 mock.memberLanguage = 'es';
 mock.earlier.mockResolvedValueOnce({messages:range(400, 400), earlierCursor:null});
 render(<ChannelScreen/>);
 fireEvent.click(await screen.findByRole('button', {name:'Mostrar mensajes anteriores'}));
 expect(await screen.findByText('Este es el inicio del canal.')).toBeInTheDocument();
 expect(screen.getByText('Se muestra 1 mensaje anterior arriba.')).toBeInTheDocument();
 expect(shownBodies()).toEqual(range(400, 403).map((row) => row.body));
});

function cursor(number) {
 const {createdAt, id} = post(number);
 return {createdAt, id};
}

// Each full page keeps a cursor. Only the empty read before post 0001
// establishes the start, even when the last 200 posts are already visible.
function twoEarlierPages() {
 const first = Promise.withResolvers();
 const end = Promise.withResolvers();
 mock.earlier.mockImplementation((_thread, before) => {
  if (before.id === post(401).id) return first.promise;
  if (before.id === post(201).id) return Promise.resolve({messages:range(1, 200), earlierCursor:cursor(1)});
  if (before.id === post(1).id) return end.promise;
  return Promise.reject(new Error(`no earlier page before ${before.id}`));
 });
 return {first, end};
}

async function readSecondPage() {
 fireEvent.click(screen.getByRole('button', {name:'Show earlier messages'}));
 await screen.findByText('Tamarack post 0001');
 expect(mock.earlier).toHaveBeenLastCalledWith('thread-quiet', cursor(201));
 expect(shownBodies()).toEqual(range(1, 403).map((row) => row.body));
 expect(screen.getByText('200 earlier messages shown above.')).toBeInTheDocument();
 expect(screen.queryByText('This is the start of this channel.')).not.toBeInTheDocument();
}

async function readPastFirstPost(end) {
 const reads = mock.earlier.mock.calls.length;
 fireEvent.click(screen.getByRole('button', {name:'Show earlier messages'}));
 expect(mock.earlier).toHaveBeenLastCalledWith('thread-quiet', cursor(1));
 expect(screen.queryByText('This is the start of this channel.')).not.toBeInTheDocument();
 await act(async () => { end.resolve({messages:[], earlierCursor:null}); });
 expect(mock.earlier).toHaveBeenCalledTimes(reads + 1);
 expect(shownBodies()).toEqual(range(1, 403).map((row) => row.body));
 expect(screen.getByText('This is the start of this channel.')).toBeInTheDocument();
 expect(screen.queryByRole('button', {name:'Show earlier messages'})).not.toBeInTheDocument();
}

it('opens earlier posts above a full window, oldest first, keeps the reader in place and states the start', async () => {
 const {first, end} = twoEarlierPages();
 render(<ChannelScreen/>);
 const show = await screen.findByRole('button', {name:'Show earlier messages'});
 expect(shownBodies()).toEqual(['Tamarack post 0401', 'Tamarack post 0402', 'Tamarack post 0403']);
 act(() => { mock.screen.props.onScrollOffset(40); mock.screen.props.onContentHeight(2_000); });
 fireEvent.click(show);
 expect(screen.getByRole('button', {name:'Loading earlier messages'})).toHaveAttribute('aria-busy', 'true');
 expect(mock.earlier).toHaveBeenCalledWith('thread-quiet', {createdAt:post(401).createdAt, id:post(401).id});
 // The loading layout first, then the page.
 act(() => { mock.screen.props.onContentHeight(1_982); });
 expect(mock.screen.scrollTo).toHaveBeenLastCalledWith({y:22, animated:false});
 await act(async () => { first.resolve({messages:range(201, 400), earlierCursor:cursor(201)}); });
 expect(shownBodies()).toEqual(range(201, 403).map((row) => row.body));
 expect(screen.getByText('200 earlier messages shown above.')).toBeInTheDocument();
 act(() => { mock.screen.props.onContentHeight(21_982); });
 expect(mock.screen.scrollTo).toHaveBeenLastCalledWith({y:20_022, animated:false});
 act(() => { mock.screen.props.onScrollOffset(20_022); });
 await readSecondPage();
 act(() => { mock.screen.props.onContentHeight(41_982); });
 expect(mock.screen.scrollTo).toHaveBeenLastCalledWith({y:40_022, animated:false});
 await readPastFirstPost(end);
 expect(mock.earlier.mock.calls.map((call) => call[1])).toEqual([cursor(401), cursor(201), cursor(1)]);
});

// #16465: a page read while the person was blocked, and one read before the block.
it('follows a block and its end on an earlier page that is already open, before anything is read again', async () => {
 const away = ({author, initials, body, ...row}) => ({...row, author:'', initials:'', body:'', withheld:{author, initials, body}});
 mock.earlier.mockResolvedValueOnce({messages:[away(post(399)), post(400)], nextCursor:null});
 mock.held = new Map([['post-0399', true], ['post-0400', false]]);
 const view = render(<ChannelScreen/>);
 fireEvent.click(await screen.findByRole('button', {name:'Show earlier messages'}));
 await waitFor(() => expect(shownBodies()).toEqual(['Tamarack post 0400', 'Tamarack post 0401', 'Tamarack post 0402', 'Tamarack post 0403']));
 mock.held = new Map([['post-0399', false], ['post-0400', true]]);
 view.rerender(<ChannelScreen/>);
 expect(shownBodies()).toEqual(['Tamarack post 0399', 'Tamarack post 0401', 'Tamarack post 0402', 'Tamarack post 0403']);
 // The store no longer holds the page: each row stays as it was read.
 mock.held = new Map();
 view.rerender(<ChannelScreen/>);
 expect(shownBodies()).toEqual(['Tamarack post 0400', 'Tamarack post 0401', 'Tamarack post 0402', 'Tamarack post 0403']);
 expect(mock.earlier).toHaveBeenCalledTimes(1);
});

it('offers the earlier posts of a thread with none in the window', async () => {
 mock.channels = [thread([])];
 mock.earlier.mockResolvedValueOnce({messages:range(1, 3), earlierCursor:null});
 render(<ChannelScreen/>);
 fireEvent.click(await screen.findByRole('button', {name:'Show earlier messages'}));
 await waitFor(() => expect(shownBodies()).toEqual(range(1, 3).map((row) => row.body)));
 expect(screen.getByText('This is the start of this channel.')).toBeInTheDocument();
});

it('keeps the posts shown when an earlier page fails, and loads them on Try again with the same cursor', async () => {
 mock.earlier.mockRejectedValueOnce(new Error('Earlier messages did not load. Try again.'));
 render(<ChannelScreen/>);
 fireEvent.click(await screen.findByRole('button', {name:'Show earlier messages'}));
 expect(await screen.findByRole('alert')).toHaveTextContent('Earlier messages did not load. The messages shown stay here. Try again.');
 expect(shownBodies()).toHaveLength(3);
 const {first, end} = twoEarlierPages();
 fireEvent.click(screen.getByRole('button', {name:'Try again'}));
 await act(async () => { first.resolve({messages:range(201, 400), earlierCursor:cursor(201)}); });
 await waitFor(() => expect(shownBodies()).toHaveLength(203));
 expect(mock.earlier.mock.calls.map((call) => call[1])).toEqual([{createdAt:post(401).createdAt, id:post(401).id}, {createdAt:post(401).createdAt, id:post(401).id}]);
 // The next page continues before the oldest post shown.
 await readSecondPage();
 await readPastFirstPost(end);
 expect(mock.earlier.mock.calls.map((call) => call[1])).toEqual([cursor(401), cursor(401), cursor(201), cursor(1)]);
});

it('shows no earlier control while the window holds every post, and none in preview', async () => {
 mock.cursors = new Map();
 const { unmount } = render(<ChannelScreen/>);
 await waitFor(() => expect(shownBodies()).toHaveLength(3));
 expect(screen.queryByRole('button', {name:'Show earlier messages'})).not.toBeInTheDocument();
 expect(screen.queryByText('This is the start of this channel.')).not.toBeInTheDocument();
 unmount();
 mock.mode = 'preview';
 mock.cursors = new Map([['thread-quiet', {createdAt:post(401).createdAt, id:post(401).id}]]);
 render(<ChannelScreen/>);
 expect(screen.queryByRole('button', {name:'Show earlier messages'})).not.toBeInTheDocument();
 expect(mock.earlier).not.toHaveBeenCalled();
});
