import { stubSessionWriter } from '../apps/mobile/src/testing/stubSessionWriter';
// The alert lines wait for the page in front; the root tests have no router package.
vi.mock("expo-router/build/react-navigation/core/NavigationContext", async () => ({ NavigationContext: (await import("react")).createContext(null) }));
vi.mock('react', async () => await import('react'));
import { forwardRef, useImperativeHandle } from 'react';
import { act, configure, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { READ_DEADLINE_MS } from '../apps/mobile/src/lib/readDeadline';

// BUG-UG-NATIVE-DIRECT-THREAD-HIDES-OLDER-MESSAGES-20261109: the
// mounted native conversation screen with 201 fictional Tamarack exchanges.
// The newest read serves 200; earlier history is opened above them.
const mock = vi.hoisted(() => ({
 load: vi.fn(), earlier: vi.fn(), revisions: vi.fn(), read: vi.fn(), refresh: vi.fn(), previewThread: vi.fn(), dashboard: {member:{chapterID:'north'}}, session: {user:{id:'marcus'}}, sampleHat: null, authorizedRoles: [],
 scroll: {props: null, scrollTo: vi.fn(), scrollToEnd: vi.fn()}, intervals: [], pinned: null, memberLanguage: 'en', message: undefined,
}));
vi.mock('@expo/vector-icons', () => ({Ionicons:()=>null}));
vi.mock('expo-crypto', () => ({ randomUUID: () => '00000000-0000-4000-8000-000000000001' }));
vi.mock('expo-router', () => ({
 useIsFocused:()=>true,
 Redirect:()=>null,
 useLocalSearchParams:()=>({id:'marcus-thread',message:mock.message}),
 useRouter:()=>({push:vi.fn(),canGoBack:()=>true}),
}));
vi.mock('react-native-safe-area-context', () => ({useSafeAreaInsets:()=>({top:0,bottom:0})}));
vi.mock('react-native', () => ({
 Animated:{Value:class {setValue(){} stopAnimation(){}},timing:()=>({start(){}}),sequence:()=>({start(){}})},
 ActionSheetIOS:{showActionSheetWithOptions:vi.fn()},
 AppState:{currentState:'active',addEventListener:()=>({remove(){}})}, Platform:{OS:'android'},
 Modal:({children,visible})=>visible ? <div>{children}</div> : null,
 StyleSheet:{create:value=>value,hairlineWidth:1},
 // onLayout stays on the element, so a test can deliver a row's layout the
 // way the device does when content above it grows (#12666 final).
 View:({children,accessibilityLabel,accessibilityRole,accessibilityElementsHidden,pointerEvents,onLayout})=>(
  <div aria-label={accessibilityLabel} role={accessibilityRole === 'header' ? 'heading' : undefined}
   aria-hidden={accessibilityElementsHidden} data-pointer-events={pointerEvents}
   ref={onLayout ? (node) => { if (node) node.onLayoutForTest = onLayout; } : undefined}>{children}</div>
 ),
 Text:({children})=><span>{children}</span>,
 KeyboardAvoidingView:({children})=><div>{children}</div>,
 ScrollView:forwardRef(function ScrollView(props, ref) {
  mock.scroll.props = props;
  useImperativeHandle(ref, () => ({scrollTo:mock.scroll.scrollTo, scrollToEnd:mock.scroll.scrollToEnd}));
  return <div data-testid="private-history-scroll">{props.children}</div>;
 }),
 TextInput:({value,onChangeText,accessibilityLabel})=><textarea aria-label={accessibilityLabel} value={value} onChange={(event)=>onChangeText(event.target.value)}/>,
 useWindowDimensions:()=>({width:390,height:844,scale:3,fontScale:1}),
 Pressable:({children,onPress,onLongPress,delayLongPress,accessibilityLabel,disabled})=>(
  <button aria-label={accessibilityLabel} disabled={disabled} onClick={onPress}
   onContextMenu={onLongPress ? (event) => { event.preventDefault(); onLongPress(); } : undefined} data-long-press-delay={delayLongPress}>
   {typeof children === 'function' ? children({pressed:false}) : children}
  </button>
 ),
}));
vi.mock('react-native-svg', () => ({default:({children})=><svg>{children}</svg>,Path:()=>null,Circle:()=>null,Rect:()=>null,Line:()=>null,Polygon:()=>null}));
vi.mock('../apps/mobile/src/lib/reduceMotion', () => ({useReduceMotion:()=>false}));
vi.mock('../apps/mobile/src/components/NumberFlow', () => ({NumberFlow:({value})=><span>{value}</span>}));
// The message-linked task sheet has its own rendered phone proof. Keep its
// native gesture boundary out of this root history/paging harness.
vi.mock('../apps/mobile/src/components/TaskQuickAddSheet', () => ({TaskQuickAdd:()=>null}));
vi.mock('../apps/mobile/src/components/PinnedHeader', async (original) => ({...await original(),usePinnedHeaderChrome:()=>mock.pinned}));
vi.mock('../apps/mobile/src/components/TopChrome', () => ({TopRamp:()=>null,FrostedCapsule:({children})=><div>{children}</div>,withAlpha:()=>undefined}));
vi.mock('../apps/mobile/src/components/ui', () => ({
 Avatar:()=>null, Body:({children})=><span>{children}</span>, Screen:({children})=><div>{children}</div>, StateMessage:({title,action})=><div>{title}{action}</div>,
 Notice:({children})=><p role="alert">{children}</p>,
 Button:({label,onPress,busy})=><button aria-busy={busy ? 'true' : undefined} disabled={busy} onClick={onPress}>{label}</button>,
}));
vi.mock('../apps/mobile/src/services/supabase', () => ({captureSessionWriter: () => stubSessionWriter(() => ({rpc:vi.fn(async (name) => name === 'get_member_message_archive_states' ? {data:{},error:null} : undefined)})),
 getSupabaseClient:()=>({rpc:vi.fn()}), loadConversationThread:mock.load, loadEarlierConversationMessages:mock.earlier,
 reactToConversationMessage:vi.fn(), markConversationRead:mock.read, sendMemberMessage:vi.fn(), sendStewardReply:vi.fn(),
}));
vi.mock('../apps/mobile/src/state/AppProvider', () => ({useApp:()=>({mode:'authenticated',session:mock.session,refresh:mock.refresh,previewThread:mock.previewThread,sampleHat:mock.sampleHat,memberLanguage:mock.memberLanguage,authorizedRoles:mock.authorizedRoles,organizationID:'tamarack',dashboard:mock.dashboard})}));
vi.mock('../apps/mobile/src/theme/ThemeProvider', () => ({useTheme:()=>({})}));
vi.mock('../apps/mobile/src/lib/screenReader', () => ({ useScreenReader: () => false, useScreenReaderKnownOff: () => true }));
vi.mock('../apps/mobile/src/services/haptics', () => ({ haptics: { select: vi.fn(), success: vi.fn(), warning: vi.fn() } }));
vi.mock('../apps/mobile/src/features/guideLayers/staffGuidesData', () => ({ finishStaffGuide: vi.fn(), liveStaffGuideHat: () => null }));
vi.mock('../apps/mobile/src/features/SavedPulseCharts', () => ({ LiveChartMessage: () => null }));
vi.mock('../src/features/messaging/messageRevisions.js', async (original) => ({ ...await original(), listMessageRevisions: (_client, messageID) => mock.revisions(messageID) }));
import ConversationScreen from '../apps/mobile/app/conversation/[id]';

// A loaded runner can miss the 1 s default for findBy and waitFor here.
configure({asyncUtilTimeout:5000});

const capsule = '[aria-hidden="true"][data-pointer-events="none"]';
const SAME = '2026-11-02T14:00:00.000Z';
function exchange(number) {
 const label = String(number).padStart(3, '0');
 return {
  id:`00000000-0000-4000-8000-000000000${label}`, conversationID:'marcus-thread',
  senderKind:number % 2 ? 'member' : 'steward', senderName:number % 2 ? 'Marcus Greene' : 'Dylan Steward',
  body:`Exchange ${label}`, readAt:null, reactions:[],
  createdAt:number <= 101 ? SAME : new Date(Date.parse(SAME) + (number - 101) * 60_000).toISOString(),
 };
}
const range = (from, to) => Array.from({length:to - from + 1}, (_, index) => exchange(from + index));
function thread(from, to, readerIsStaff = false) {
 return {
  conversation:{id:'marcus-thread',title:'Marcus Greene',initials:'MG',unreadCount:0,createdAt:SAME,updatedAt:SAME},
  messages:range(from, to), readerIsStaff, earlierCursor:{createdAt:exchange(from).createdAt,id:exchange(from).id},
 };
}
const shownBodies = () => screen.queryAllByText(/^Exchange \d{3}$/).map((node) => node.textContent);

beforeEach(() => {
 mock.memberLanguage = 'en';
 mock.message = undefined;
 mock.session = {user:{id:'marcus'}};
 mock.sampleHat = null;
 mock.authorizedRoles = [];
 mock.load.mockReset().mockResolvedValue(thread(2, 201));
 mock.earlier.mockReset();
 mock.read.mockReset().mockResolvedValue(undefined);
 mock.scroll.scrollTo.mockReset();
 mock.scroll.scrollToEnd.mockReset();
 mock.intervals = [];
 mock.pinned = null;
});

it.each([
 ['en', 'Marcus Greene and community representatives from the north chapter', 'Back'],
 ['es', 'Marcos Greene y representantes de la comunidad de la sección norte', 'Atrás'],
])('keeps the private thread name visible at the newest message in %s', async (language, title, back) => {
 mock.memberLanguage = language;
 const history = thread(2, 201);
 history.conversation.title = title;
 // Tooling ledger 1444: until the steward has written, the stored thread
 // name is the one the capsule shows.
 history.messages = history.messages.map((message) => ({...message, senderKind:'member', senderName:'Marcus Greene'}));
 mock.load.mockResolvedValue(history);
 const { container } = render(<ConversationScreen/>);
 const scroll = await screen.findByTestId('private-history-scroll');
 act(() => { mock.scroll.props.onContentSizeChange(390, 18_000); });
 expect(mock.scroll.scrollToEnd).toHaveBeenCalledWith({animated:false});
 await waitFor(() => expect(container.querySelector(capsule)).toHaveTextContent(title));
 expect(screen.getByRole('button', {name:back})).toBeInTheDocument();
 expect(within(scroll).getByText('Exchange 201')).toBeInTheDocument();
});

it.each([
 ['en', 'Messages', 'Loading conversation'],
 ['es', 'Mensajes', 'Cargando la conversación'],
])('withholds the conversation capsule while reading a linked message in %s', async (language, fallback, loading) => {
 mock.memberLanguage = language;
 mock.message = exchange(2).id;
 let finish;
 mock.load.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
 const { container } = render(<ConversationScreen/>);

 expect(mock.load).toHaveBeenCalledWith('marcus', 'marcus-thread', {messageID:mock.message, staff:false});
 expect(screen.getByText(loading)).toBeInTheDocument();
 expect(screen.getByRole('heading', {name:fallback})).toBeInTheDocument();
 expect(container.querySelector(capsule)).toBeNull();

 await act(async () => { finish({...thread(2, 2), earlierCursor:null}); });
 // #13576: the person's name and role sit in the capsule under their picture;
 // the person is the steward who wrote, named from their own message (ledger 1444).
 const named = language === 'es' ? 'Dylan Steward · Comité' : 'Dylan Steward · Committee';
 expect(within(container.querySelector(capsule)).getByText(named)).toBeInTheDocument();
 expect(screen.getByRole('heading', {name:named})).toBeInTheDocument();
 expect(screen.getByText('Exchange 002')).toBeInTheDocument();
});

it('leaves the capsule absent when a loaded conversation has an empty title', async () => {
 const history = {...thread(2, 2), earlierCursor:null};
 history.conversation.title = '';
 // No steward message yet either, so there is no one to name (ledger 1444).
 history.messages = history.messages.map((message) => ({...message, senderKind:'member', senderName:'Marcus Greene'}));
 mock.load.mockResolvedValue(history);
 const { container } = render(<ConversationScreen/>);

 expect(await screen.findByText('Exchange 002')).toBeInTheDocument();
 // #13576: with no name there is no person to paint; the screen keeps its
 // Messages heading rather than none.
 expect(screen.getByRole('heading', {name:'Messages'})).toBeInTheDocument();
 expect(container.querySelector(capsule)).toBeNull();
});

it('opens the earliest exchange above the newest 200, keeps the reader in place and states the start', async () => {
 let finish;
 mock.earlier.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
 render(<ConversationScreen/>);
 const show = await screen.findByRole('button', {name:'Show earlier messages'});
 expect(shownBodies()).toHaveLength(200);
 expect(screen.queryByText('Exchange 001')).not.toBeInTheDocument();
 expect(screen.queryByText('This is the start of the conversation.')).not.toBeInTheDocument();
 act(() => { mock.scroll.props.onScroll({nativeEvent:{contentOffset:{y:40}}}); mock.scroll.props.onContentSizeChange(390, 18_000); });
 mock.scroll.scrollToEnd.mockClear();
 fireEvent.click(show);
 expect(screen.getByRole('button', {name:'Loading earlier messages'})).toHaveAttribute('aria-busy', 'true');
 expect(mock.earlier).toHaveBeenCalledWith('marcus', 'marcus-thread', {createdAt:SAME, id:exchange(2).id}, {staff:false});
 await act(async () => { finish({messages:[exchange(1)], earlierCursor:null}); });
 expect(shownBodies()).toEqual(range(1, 201).map((row) => row.body));
 expect(screen.getByText('This is the start of the conversation.')).toBeInTheDocument();
 expect(screen.getByText('1 earlier message shown above.')).toBeInTheDocument();
 act(() => { mock.scroll.props.onContentSizeChange(390, 18_090); });
 expect(mock.scroll.scrollTo).toHaveBeenLastCalledWith({y:130, animated:false});
 expect(mock.scroll.scrollToEnd).not.toHaveBeenCalled();
});

// The server stub answers by cursor, as the server does: the page before
// Exchange 401 at once, then two controlled reads before 201 and 001.
// The history may read a page again at any time (a newest page asks for a
// re-read, and when that runs depends on when React flushes the effect), so a
// stub that answered in call order handed such a re-read the second page and
// it replaced the first (#8376).
function cursor(number) {
 const {createdAt, id} = exchange(number);
 return {createdAt, id};
}

function twoEarlierPages() {
 const second = Promise.withResolvers();
 const end = Promise.withResolvers();
 mock.earlier.mockImplementation((_user, _thread, before) => {
  if (before.id === exchange(401).id) return Promise.resolve({messages:range(201, 400), earlierCursor:cursor(201)});
  if (before.id === exchange(201).id) return second.promise;
  if (before.id === exchange(1).id) return end.promise;
  return Promise.reject(new Error(`no earlier page before ${before.id}`));
 });
 return {second, end};
}

async function finishSecondPage({second}) {
 await waitFor(() => expect(mock.earlier).toHaveBeenLastCalledWith('marcus', 'marcus-thread', cursor(201), {staff:false}));
 await act(async () => { second.resolve({messages:range(1, 200), earlierCursor:cursor(1)}); });
 expect(shownBodies()).toEqual(range(1, 600).map((row) => row.body));
 expect(screen.queryByText('This is the start of the conversation.')).not.toBeInTheDocument();
}

async function readPastFirstExchange({end}, reconciles) {
 // One initial read, at most one extra initial effect, then one per reconcile.
 const reads = mock.earlier.mock.calls.map((call) => call[2]);
 const firstPageReads = reads.filter((before) => before.id === exchange(401).id).length;
 expect([1 + reconciles, 2 + reconciles]).toContain(firstPageReads);
 expect(reads).toEqual([...Array(firstPageReads).fill(cursor(401)), cursor(201)]);
 fireEvent.click(screen.getByRole('button', {name:'Show earlier messages'}));
 await waitFor(() => expect(mock.earlier).toHaveBeenLastCalledWith('marcus', 'marcus-thread', cursor(1), {staff:false}));
 expect(screen.queryByText('This is the start of the conversation.')).not.toBeInTheDocument();
 await act(async () => { end.resolve({messages:[], earlierCursor:null}); });
 expect(mock.earlier).toHaveBeenCalledTimes(reads.length + 1);
 expect(shownBodies()).toEqual(range(1, 600).map((row) => row.body));
 expect(screen.getByText('This is the start of the conversation.')).toBeInTheDocument();
 expect(screen.queryByRole('button', {name:'Show earlier messages'})).not.toBeInTheDocument();
}

it('keeps the reader in place on a second earlier page when the loading state lays out before it arrives', async () => {
 mock.load.mockResolvedValue(thread(401, 600));
 const pending = twoEarlierPages();
 render(<ConversationScreen/>);
 const show = await screen.findByRole('button', {name:'Show earlier messages'});
 act(() => { mock.scroll.props.onScroll({nativeEvent:{contentOffset:{y:40}}}); mock.scroll.props.onContentSizeChange(390, 18_000); });
 fireEvent.click(show);
 await waitFor(() => expect(shownBodies()).toHaveLength(400));
 act(() => { mock.scroll.props.onContentSizeChange(390, 36_000); });
 expect(mock.scroll.scrollTo).toHaveBeenLastCalledWith({y:18_040, animated:false});
 act(() => { mock.scroll.props.onScroll({nativeEvent:{contentOffset:{y:18_040}}}); });
 fireEvent.click(screen.getByRole('button', {name:'Show earlier messages'}));
 expect(screen.getByRole('button', {name:'Loading earlier messages'})).toHaveAttribute('aria-busy', 'true');
 // The loading state lays out first: "200 earlier messages shown above." goes.
 act(() => { mock.scroll.props.onContentSizeChange(390, 35_982); });
 expect(mock.scroll.scrollTo).toHaveBeenLastCalledWith({y:18_022, animated:false});
 await finishSecondPage(pending);
 mock.scroll.scrollToEnd.mockClear();
 act(() => { mock.scroll.props.onContentSizeChange(390, 53_982); });
 expect(mock.scroll.scrollTo).toHaveBeenLastCalledWith({y:36_022, animated:false});
 expect(mock.scroll.scrollToEnd).not.toHaveBeenCalled();
 await readPastFirstExchange(pending, 0);
 expect(mock.scroll.scrollToEnd).not.toHaveBeenCalled();
});

// Each reconcile rereads the first earlier page. The initial newest-page
// effect can also ask for a reread after the first press.
// Each explicit reconcile must trigger another read and keep exactly the
// opened messages; total request count is not the number of history pages.
it('keeps both earlier pages when reconciles read the first one again before the second arrives', async () => {
 const interval = vi.spyOn(globalThis, 'setInterval');
 mock.load.mockResolvedValue(thread(401, 600));
 const pending = twoEarlierPages();
 render(<ConversationScreen/>);
 fireEvent.click(await screen.findByRole('button', {name:'Show earlier messages'}));
 await waitFor(() => expect(shownBodies()).toHaveLength(400));
 const timers = interval.mock.calls.filter(([, delay]) => delay === 30000).map(([callback]) => callback);
 interval.mockRestore();
 // The reconcile reads the same newest 200 as a new page, which asks the
 // history to read its earlier page again.
 const firstPageReads = () => mock.earlier.mock.calls.filter((call) => call[2].id === exchange(401).id).length;
 for (let refresh = 0; refresh < 2; refresh += 1) {
  const before = firstPageReads();
  mock.load.mockResolvedValue(thread(401, 600));
  await act(async () => { timers.forEach((callback) => callback()); });
  await waitFor(() => expect(firstPageReads()).toBeGreaterThan(before));
  expect(shownBodies()).toEqual(range(201, 600).map((row) => row.body));
 }
 fireEvent.click(screen.getByRole('button', {name:'Show earlier messages'}));
 await finishSecondPage(pending);
 await readPastFirstExchange(pending, 2);
});

it('keeps the reader in place when the busy label wraps before the earlier page arrives', async () => {
 let finish;
 mock.earlier.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
 render(<ConversationScreen/>);
 const show = await screen.findByRole('button', {name:'Show earlier messages'});
 act(() => { mock.scroll.props.onScroll({nativeEvent:{contentOffset:{y:40}}}); mock.scroll.props.onContentSizeChange(390, 18_000); });
 fireEvent.click(show);
 expect(screen.getByRole('button', {name:'Loading earlier messages'})).toHaveAttribute('aria-busy', 'true');
 // At a large text size "Loading earlier messages" takes a second line.
 act(() => { mock.scroll.props.onContentSizeChange(390, 18_020); });
 expect(mock.scroll.scrollTo).toHaveBeenLastCalledWith({y:60, animated:false});
 await act(async () => { finish({messages:[exchange(1)], earlierCursor:null}); });
 expect(shownBodies()).toHaveLength(201);
 act(() => { mock.scroll.props.onContentSizeChange(390, 18_090); });
 expect(mock.scroll.scrollTo).toHaveBeenLastCalledWith({y:130, animated:false});
});

it('keeps loaded history when an earlier page fails and loads it on Try again', async () => {
 mock.earlier.mockRejectedValueOnce(new Error('Earlier messages did not load. Try again.'));
 render(<ConversationScreen/>);
 fireEvent.click(await screen.findByRole('button', {name:'Show earlier messages'}));
 expect(await screen.findByRole('alert')).toHaveTextContent('Earlier messages did not load. The messages shown stay here. Try again.');
 expect(shownBodies()).toHaveLength(200);
 mock.earlier.mockResolvedValueOnce({messages:[exchange(1)], earlierCursor:null});
 fireEvent.click(screen.getByRole('button', {name:'Try again'}));
 await waitFor(() => expect(shownBodies()).toHaveLength(201));
 expect(mock.earlier.mock.calls.map((call) => call[2])).toEqual([{createdAt:SAME, id:exchange(2).id}, {createdAt:SAME, id:exchange(2).id}]);
});

it('keeps opened history through an incoming-message refresh, with no gap or duplicate', async () => {
 const interval = vi.spyOn(globalThis, 'setInterval');
 // The server stub honors the cursor: each refresh re-reads the opened history.
 mock.earlier.mockImplementation(async (_user, _thread, before) => ({messages:range(1, 202).filter((row) => row.createdAt < before.createdAt || (row.createdAt === before.createdAt && row.id < before.id)).slice(-200), earlierCursor:null}));
 render(<ConversationScreen/>);
 fireEvent.click(await screen.findByRole('button', {name:'Show earlier messages'}));
 await waitFor(() => expect(shownBodies()).toHaveLength(201));
 // The prepend lays out once and keeps the reader in place.
 act(() => { mock.scroll.props.onContentSizeChange(390, 18_090); });
 mock.scroll.scrollToEnd.mockClear();
 // The screen's 30 s reconcile is one of several 30 s timers on screen.
 const timers = interval.mock.calls.filter(([, delay]) => delay === 30000).map(([callback]) => callback);
 interval.mockRestore();
 // Exchange 202 arrives; the newest 200 now start at Exchange 003.
 mock.load.mockResolvedValue(thread(3, 202));
 await act(async () => { timers.forEach((callback) => callback()); });
 expect(mock.load).toHaveBeenCalledTimes(2);
 await waitFor(() => expect(shownBodies()).toHaveLength(202));
 expect(shownBodies()).toEqual(range(1, 202).map((row) => row.body));
 act(() => { mock.scroll.props.onContentSizeChange(390, 19_000); });
 expect(mock.scroll.scrollToEnd).toHaveBeenCalled();
});

it('reads earlier history for a steward with the steward read and starts over for another account', async () => {
 mock.sampleHat = 'steward';
 mock.authorizedRoles = ['steward'];
 mock.session = {user:{id:'dylan'}};
 mock.load.mockResolvedValue(thread(2, 201, true));
 mock.earlier.mockResolvedValue({messages:[exchange(1)], earlierCursor:null});
 const view = render(<ConversationScreen/>);
 fireEvent.click(await screen.findByRole('button', {name:'Show earlier messages'}));
 await waitFor(() => expect(screen.getByText('Exchange 001')).toBeInTheDocument());
 expect(mock.load).toHaveBeenCalledWith('dylan', 'marcus-thread', {messageID:undefined, staff:true});
 expect(mock.earlier).toHaveBeenCalledWith('dylan', 'marcus-thread', {createdAt:SAME, id:exchange(2).id}, {staff:true});
 mock.sampleHat = null;
 mock.authorizedRoles = [];
 mock.session = {user:{id:'marcus'}};
 mock.load.mockResolvedValue(thread(2, 201));
 view.rerender(<ConversationScreen/>);
 await screen.findByRole('button', {name:'Show earlier messages'});
 expect(screen.queryByText('Exchange 001')).not.toBeInTheDocument();
 expect(mock.load).toHaveBeenLastCalledWith('marcus', 'marcus-thread', {messageID:undefined, staff:false});
});

// Same defect class as #7900: when the server shows nothing in a
// conversation, no earlier page kept in memory may outlive it.
async function openEarlierThenReconcile(next) {
 const interval = vi.spyOn(globalThis, 'setInterval');
 mock.earlier.mockResolvedValue({messages:[exchange(1)], earlierCursor:null});
 const view = render(<ConversationScreen/>);
 fireEvent.click(await screen.findByRole('button', {name:'Show earlier messages'}));
 await waitFor(() => expect(shownBodies()).toHaveLength(201));
 const timers = interval.mock.calls.filter(([, delay]) => delay === 30000).map(([callback]) => callback);
 interval.mockRestore();
 mock.load.mockResolvedValue(next);
 await act(async () => { timers.forEach((callback) => callback()); });
 return {view, timers};
}

it('keeps no earlier page when a refresh returns an empty newest page', async () => {
 await openEarlierThenReconcile({...thread(2, 201), messages:[], earlierCursor:null});
 await waitFor(() => expect(shownBodies()).toEqual([]));
 expect(screen.queryByText('Exchange 001')).not.toBeInTheDocument();
});

it('keeps no earlier page when access to the thread is lost and later returns', async () => {
 const {timers} = await openEarlierThenReconcile(null);
 await waitFor(() => expect(screen.getByText('Conversation not available')).toBeInTheDocument());
 mock.load.mockResolvedValue(thread(2, 201));
 await act(async () => { timers.forEach((callback) => callback()); });
 await waitFor(() => expect(shownBodies()).toHaveLength(200));
 expect(screen.queryByText('Exchange 001')).not.toBeInTheDocument();
 expect(screen.getByRole('button', {name:'Show earlier messages'})).toBeInTheDocument();
});

it('keeps no earlier page across a hat change in the same account', async () => {
 mock.sampleHat = 'steward';
 mock.authorizedRoles = ['steward'];
 mock.load.mockResolvedValue(thread(2, 201, true));
 mock.earlier.mockResolvedValue({messages:[exchange(1)], earlierCursor:null});
 const view = render(<ConversationScreen/>);
 fireEvent.click(await screen.findByRole('button', {name:'Show earlier messages'}));
 await waitFor(() => expect(screen.getByText('Exchange 001')).toBeInTheDocument());
 mock.sampleHat = 'member';
 mock.authorizedRoles = [];
 mock.load.mockResolvedValue(thread(2, 201));
 view.rerender(<ConversationScreen/>);
 await screen.findByRole('button', {name:'Show earlier messages'});
 expect(screen.queryByText('Exchange 001')).not.toBeInTheDocument();
});

it('states the start of a short conversation with no earlier control', async () => {
 mock.load.mockResolvedValue({...thread(1, 12), earlierCursor:null});
 render(<ConversationScreen/>);
 expect(await screen.findByText('This is the start of the conversation.')).toBeInTheDocument();
 expect(screen.queryByRole('button', {name:'Show earlier messages'})).not.toBeInTheDocument();
 expect(mock.earlier).not.toHaveBeenCalled();
});

it('a steward can retry an unanswered conversation read and never sees its late reply', async () => {
 vi.useFakeTimers();
 let finish;
 mock.sampleHat = 'steward'; mock.authorizedRoles = ['steward'];
 mock.load.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
 const view = render(<ConversationScreen/>);
 try {
  expect(screen.getByText('Loading conversation')).toBeInTheDocument();
  await act(async () => { await vi.advanceTimersByTimeAsync(READ_DEADLINE_MS); });
  expect(screen.queryByText('Loading conversation')).not.toBeInTheDocument();
  expect(screen.getByRole('button', {name:'Try again'})).toBeEnabled();
  await act(async () => finish({...thread(1, 1, true), messages:[{...exchange(1), body:'Expired conversation'}]}));
  expect(screen.queryByText('Expired conversation')).not.toBeInTheDocument();
  mock.load.mockResolvedValue({...thread(2, 2, true), earlierCursor:null});
  await act(async () => { fireEvent.click(screen.getByRole('button', {name:'Try again'})); });
  expect(screen.getByText('Exchange 002')).toBeInTheDocument();
  expect(mock.load).toHaveBeenLastCalledWith('marcus', 'marcus-thread', {messageID:undefined, staff:true});
 } finally { view.unmount(); vi.useRealTimers(); }
});

it('shows a loaded conversation while its read acknowledgement is unanswered', async () => {
 vi.useFakeTimers();
 mock.read.mockReturnValue(new Promise(() => {}));
 const reply = {...thread(2, 2), earlierCursor:null};
 reply.conversation.unreadCount = 1;
 mock.load.mockResolvedValue(reply);
 const view = render(<ConversationScreen/>);
 try {
  await act(async () => { await Promise.resolve(); });
  expect(screen.getByText('Exchange 002')).toBeInTheDocument();
  expect(screen.queryByText('Loading conversation')).not.toBeInTheDocument();
  expect(mock.read).toHaveBeenCalledTimes(1);
 } finally { view.unmount(); vi.useRealTimers(); }
});

// BUG-UG-NATIVE-CONVERSATION-REFRESH-FAILURE-HIDES-LOADED-MESSAGES-20261115
// (#8769): a refresh that reaches its read deadline no longer replaces the open
// conversation with Try again; it keeps the messages with a not-updated notice
// and the next refresh brings the thread up to date by itself.
it('keeps the open conversation with a not-updated notice when a refresh reaches its read deadline', async () => {
 vi.useFakeTimers();
 mock.load.mockResolvedValueOnce({...thread(2, 2), earlierCursor:null}).mockReturnValueOnce(new Promise(() => {}));
 const view = render(<ConversationScreen/>);
 try {
  await act(async () => { await Promise.resolve(); });
  expect(screen.getByText('Exchange 002')).toBeInTheDocument();
  await act(async () => { await vi.advanceTimersByTimeAsync(30_000 + READ_DEADLINE_MS); });
  expect(screen.getByText('Exchange 002')).toBeInTheDocument();
  expect(screen.getByText(/^Not updated\./)).toBeInTheDocument();
  expect(screen.queryByRole('button', {name:'Try again'})).toBeNull();
  mock.load.mockResolvedValue({...thread(3, 3), earlierCursor:null});
  await act(async () => { await vi.advanceTimersByTimeAsync(30_000 - READ_DEADLINE_MS); });
  expect(screen.getByText('Exchange 003')).toBeInTheDocument();
  expect(screen.queryByText(/^Not updated\./)).toBeNull();
 } finally { view.unmount(); vi.useRealTimers(); }
});

// UX-UG-NATIVE-TITLE-BESIDE-BACK-CONTROL-20261115: the thread's own
// scroll view starts its content below the title row beside Back.
// UX-UG-NATIVE-SHARED-CHROME-EDGE-BANDS-20261118: the row no longer
// draws a hairline once messages pass under it, so the scroll view no longer
// reports its offset to the row.
it('starts below the title row and does not report its scroll offset to it', async () => {
 mock.pinned = {contentInset:126};
 render(<ConversationScreen/>);
 await screen.findByRole('button', {name:'Show earlier messages'});
 expect(mock.scroll.props.contentContainerStyle).toEqual(expect.arrayContaining([expect.objectContaining({paddingTop:126})]));
 expect(() => act(() => { mock.scroll.props.onScroll({nativeEvent:{contentOffset:{y:40}}}); })).not.toThrow();
});

// #12666: an edited staff message well above the newest
// one opens, loads and closes its earlier versions under its bubble, and the
// reader stays where they are; only a new latest message moves them.
function withEditedStaffReply(history, edited = {editedAt:'2026-11-02T15:00:00.000Z', redactedAt:null}) {
 return {...history, messages:history.messages.map((row) => row.body === 'Exchange 150' ? {...row, ...edited} : row)};
}
const editedControl = (open) => screen.getByText(open ? 'Edited ⌃' : 'Edited ›').closest('button');

it('keeps the reader in place while an edited staff message opens, loads and closes its earlier versions', async () => {
 let answer;
 mock.revisions.mockReset().mockReturnValue(new Promise((resolve) => { answer = resolve; }));
 mock.load.mockResolvedValue(withEditedStaffReply(thread(2, 201)));
 render(<ConversationScreen/>);
 await screen.findByTestId('private-history-scroll');
 act(() => { mock.scroll.props.onContentSizeChange(390, 18_000); });
 expect(mock.scroll.scrollToEnd).toHaveBeenCalledTimes(1);
 // The reader scrolls up to the edited reply, about half way.
 act(() => { mock.scroll.props.onScroll({nativeEvent:{contentOffset:{y:9_000}}}); });
 mock.scroll.scrollToEnd.mockClear();
 mock.scroll.scrollTo.mockClear();
 fireEvent.click(await waitFor(() => editedControl(false)));
 await screen.findByText('Loading earlier versions…');
 expect(mock.revisions).toHaveBeenCalledWith('00000000-0000-4000-8000-000000000150');
 act(() => { mock.scroll.props.onContentSizeChange(390, 18_040); });
 await act(async () => { answer([{revision:1, body:'Exchange 150, first wording', replacedAt:'2026-11-02T14:30:00.000Z'}]); });
 await screen.findByText('Exchange 150, first wording');
 act(() => { mock.scroll.props.onContentSizeChange(390, 18_160); });
 fireEvent.click(editedControl(true));
 await waitFor(() => expect(screen.queryByText('Exchange 150, first wording')).not.toBeInTheDocument());
 act(() => { mock.scroll.props.onContentSizeChange(390, 18_000); });
 expect(mock.scroll.scrollToEnd).not.toHaveBeenCalled();
 expect(mock.scroll.scrollTo).not.toHaveBeenCalled();
});

it('closes the earlier versions when a reload removes the open message, and does not reopen them when it returns', async () => {
 const interval = vi.spyOn(globalThis, 'setInterval');
 mock.revisions.mockReset().mockResolvedValue([{revision:1, body:'Exchange 150, first wording', replacedAt:'2026-11-02T14:30:00.000Z'}]);
 mock.load.mockResolvedValue(withEditedStaffReply(thread(2, 201)));
 render(<ConversationScreen/>);
 fireEvent.click(await waitFor(() => editedControl(false)));
 await screen.findByText('Exchange 150, first wording');
 const timers = interval.mock.calls.filter(([, delay]) => delay === 30000).map(([callback]) => callback);
 interval.mockRestore();
 mock.load.mockResolvedValue(withEditedStaffReply(thread(2, 201), {editedAt:'2026-11-02T15:00:00.000Z', redactedAt:'2026-11-02T16:00:00.000Z'}));
 await act(async () => { timers.forEach((callback) => callback()); });
 await waitFor(() => expect(screen.queryByText('Exchange 150, first wording')).not.toBeInTheDocument());
 mock.load.mockResolvedValue(withEditedStaffReply(thread(2, 201)));
 await act(async () => { timers.forEach((callback) => callback()); });
 await waitFor(() => expect(editedControl(false)).toBeInTheDocument());
 expect(screen.queryByText('Exchange 150, first wording')).not.toBeInTheDocument();
});

it('opens the message menu from a hold on Edited, with the bubble controls\' delay', async () => {
 mock.revisions.mockReset().mockResolvedValue([]);
 mock.load.mockResolvedValue(withEditedStaffReply(thread(2, 201)));
 render(<ConversationScreen/>);
 const edited = await waitFor(() => editedControl(false));
 expect(edited).toHaveAttribute('data-long-press-delay', '500');
 // This harness has no message-state backend, so the opened menu's state
 // read answers with its own refusal line: the hold reached the menu.
 expect(screen.queryByText(/^Actions unavailable/)).not.toBeInTheDocument();
 fireEvent.contextMenu(edited);
 await screen.findByText(/^Actions unavailable/);
 expect(screen.queryByText('Loading earlier versions…')).not.toBeInTheDocument();
 expect(mock.revisions).not.toHaveBeenCalled();
});

// #12666: the linked message's row lays out again when an
// earlier versions panel above it opens, loads, fails and closes. Neither that
// layout nor the content size may move the reader, on a linked-message visit
// or a plain one; the first layout of a linked visit still finds the message.
const LINKED = '00000000-0000-4000-8000-000000000200';
// A message's row is the outermost laid-out element inside the message list
// (the open bubble row and the panel's frame also report layouts).
function layOutRow(body, y) {
 let row = null;
 for (let node = screen.getByText(body); node && node.getAttribute?.('aria-label') !== 'Conversation messages'; node = node.parentElement) {
  if (node.onLayoutForTest) row = node;
 }
 if (!row) throw new Error(`no laid-out row for ${body}`);
 act(() => { row.onLayoutForTest({nativeEvent:{layout:{x:0, y, width:390, height:80}}}); });
}
// The panel's frame is the nearest laid-out element around its text.
function layOutPanel(text, y, height) {
 let node = screen.getByText(text);
 while (node && !node.onLayoutForTest) node = node.parentElement;
 if (!node) throw new Error(`no panel frame around ${text}`);
 act(() => { node.onLayoutForTest({nativeEvent:{layout:{x:0, y, width:300, height}}}); });
}

it.each([['a linked-message visit', LINKED], ['a plain visit', undefined]])('keeps the reader in place on %s while the versions above a row open, load, fail and close', async (_visit, linked) => {
 mock.message = linked;
 let fail;
 mock.revisions.mockReset()
  .mockReturnValueOnce(new Promise((_resolve, reject) => { fail = reject; }))
  .mockResolvedValueOnce([{revision:1, body:'Exchange 150, first wording', replacedAt:'2026-11-02T14:30:00.000Z'}]);
 mock.load.mockResolvedValue(withEditedStaffReply(thread(2, 201)));
 render(<ConversationScreen/>);
 await screen.findByText('Exchange 200');
 layOutRow('Exchange 200', 15_000);
 act(() => { mock.scroll.props.onContentSizeChange(390, 18_000); });
 if (linked) expect(mock.scroll.scrollTo).toHaveBeenLastCalledWith({y:14_980, animated:false});
 else expect(mock.scroll.scrollToEnd).toHaveBeenCalledWith({animated:false});
 // The reader scrolls up to the edited reply.
 act(() => { mock.scroll.props.onScroll({nativeEvent:{contentOffset:{y:11_000}}}); });
 mock.scroll.scrollTo.mockClear();
 mock.scroll.scrollToEnd.mockClear();
 const settle = (height, rowY) => {
  layOutRow('Exchange 200', rowY);
  layOutRow('Exchange 150', 11_200);
  act(() => { mock.scroll.props.onContentSizeChange(390, height); });
 };
 fireEvent.click(await waitFor(() => editedControl(false)));
 await screen.findByText('Loading earlier versions…');
 settle(18_040, 15_040);
 await act(async () => { fail(new TypeError('Network request failed')); });
 await screen.findByText('Earlier versions could not be loaded.');
 settle(18_100, 15_100);
 fireEvent.click(screen.getByRole('button', {name:'Try again'}));
 await screen.findByText('Exchange 150, first wording');
 settle(18_160, 15_160);
 fireEvent.click(editedControl(true));
 await waitFor(() => expect(screen.queryByText('Exchange 150, first wording')).not.toBeInTheDocument());
 settle(18_000, 15_000);
 expect(mock.scroll.scrollTo).not.toHaveBeenCalled();
 expect(mock.scroll.scrollToEnd).not.toHaveBeenCalled();
});

it('moves the conversation only through its one placement rule', async () => {
 const { readFileSync } = await import('node:fs');
 const source = readFileSync('apps/mobile/app/conversation/[id].tsx', 'utf8');
 const calls = source.match(/\.(scrollTo|scrollToEnd|scrollToIndex|scrollToOffset)\(/g) ?? [];
 const rule = source.slice(source.indexOf('const placeReader = '), source.indexOf('\n  };\n', source.indexOf('const placeReader = ')));
 // The anchor, a new latest message, the linked message and the initial end.
 expect(calls).toHaveLength(4);
 expect(rule.match(/\.(scrollTo|scrollToEnd|scrollToIndex|scrollToOffset)\(/g)).toEqual(calls);
});

// #12666: a panel above the reader that closes, or grows or
// shrinks, gives back or takes exactly its height, so what the reader was
// reading stays where it was on screen.
function withEditedStaffReplies(history, bodies) {
 return {...history, messages:history.messages.map((row) => bodies.includes(row.body) ? {...row, editedAt:'2026-11-02T15:00:00.000Z', redactedAt:null} : row)};
}
const editedControlIn = (body, open) => {
 let node = screen.getByText(body);
 while (node && !node.querySelector?.('button')) node = node.parentElement;
 return [...node.querySelectorAll('button')].find((button) => button.textContent === (open ? 'Edited ⌃' : 'Edited ›'));
};

it('keeps the tapped message in place when it opens its versions while another panel is open above the viewport', async () => {
 mock.revisions.mockReset()
  .mockResolvedValueOnce([{revision:1, body:'Exchange 150, first wording', replacedAt:'2026-11-02T14:30:00.000Z'}])
  .mockResolvedValueOnce([{revision:1, body:'Exchange 170, first wording', replacedAt:'2026-11-02T14:40:00.000Z'}]);
 mock.load.mockResolvedValue(withEditedStaffReplies(thread(2, 201), ['Exchange 150', 'Exchange 170']));
 render(<ConversationScreen/>);
 await screen.findByText('Exchange 200');
 layOutRow('Exchange 150', 11_000);
 layOutRow('Exchange 170', 12_600);
 act(() => { mock.scroll.props.onContentSizeChange(390, 18_000); });
 act(() => { mock.scroll.props.onScroll({nativeEvent:{contentOffset:{y:10_900}}}); });
 fireEvent.click(await waitFor(() => editedControlIn('Exchange 150', false)));
 layOutPanel('Loading earlier versions…', 90, 40);
 await screen.findByText('Exchange 150, first wording');
 // Opened in view: the list grows below the tapped message, nothing moves.
 layOutPanel('Exchange 150, first wording', 90, 700);
 layOutRow('Exchange 170', 13_260);
 act(() => { mock.scroll.props.onContentSizeChange(390, 18_700); });
 // The reader scrolls on until message 170 is near the top; 150's list is
 // now above the viewport.
 act(() => { mock.scroll.props.onScroll({nativeEvent:{contentOffset:{y:13_200}}}); });
 mock.scroll.scrollTo.mockClear();
 mock.scroll.scrollToEnd.mockClear();
 fireEvent.click(editedControlIn('Exchange 170', false));
 await screen.findByText('Exchange 170, first wording');
 expect(screen.queryByText('Exchange 150, first wording')).not.toBeInTheDocument();
 layOutRow('Exchange 170', 12_560);
 act(() => { mock.scroll.props.onContentSizeChange(390, 18_000); });
 // 170 was 60 below the top before the switch and is 60 below it after.
 expect(mock.scroll.scrollTo).toHaveBeenCalledTimes(1);
 expect(mock.scroll.scrollTo).toHaveBeenCalledWith({y:12_500, animated:false});
 expect(mock.scroll.scrollToEnd).not.toHaveBeenCalled();
});

it.each([
 ['loads', (settle) => settle.resolve([{revision:1, body:'Exchange 150, first wording', replacedAt:'2026-11-02T14:30:00.000Z'}]), 'Exchange 150, first wording', 700],
 ['fails', (settle) => settle.reject(new TypeError('Network request failed')), 'Earlier versions could not be loaded.', 120],
])('keeps the reader in place when a list above the viewport %s, and when it then closes', async (_outcome, finish, shown, height) => {
 const interval = vi.spyOn(globalThis, 'setInterval');
 const settle = {};
 mock.revisions.mockReset().mockReturnValueOnce(new Promise((resolve, reject) => { settle.resolve = resolve; settle.reject = reject; }));
 mock.load.mockResolvedValue(withEditedStaffReplies(thread(2, 201), ['Exchange 150']));
 render(<ConversationScreen/>);
 await screen.findByText('Exchange 200');
 const timers = interval.mock.calls.filter(([, delay]) => delay === 30000).map(([callback]) => callback);
 interval.mockRestore();
 layOutRow('Exchange 150', 11_000);
 act(() => { mock.scroll.props.onContentSizeChange(390, 18_000); });
 act(() => { mock.scroll.props.onScroll({nativeEvent:{contentOffset:{y:10_900}}}); });
 fireEvent.click(await waitFor(() => editedControlIn('Exchange 150', false)));
 layOutPanel('Loading earlier versions…', 90, 40);
 act(() => { mock.scroll.props.onContentSizeChange(390, 18_040); });
 // The reader scrolls on while it loads; the list is above the viewport.
 act(() => { mock.scroll.props.onScroll({nativeEvent:{contentOffset:{y:12_500}}}); });
 mock.scroll.scrollTo.mockClear();
 mock.scroll.scrollToEnd.mockClear();
 await act(async () => { finish(settle); });
 await screen.findByText(shown);
 layOutPanel(shown, 90, height);
 expect(mock.scroll.scrollTo).toHaveBeenLastCalledWith({y:12_500 + height - 40, animated:false});
 act(() => { mock.scroll.props.onContentSizeChange(390, 18_000 + height); });
 // A reload removes the message: its list closes above the viewport.
 mock.scroll.scrollTo.mockClear();
 mock.load.mockResolvedValue(withEditedStaffReply(thread(2, 201), {editedAt:'2026-11-02T15:00:00.000Z', redactedAt:'2026-11-02T16:00:00.000Z'}));
 await act(async () => { timers.forEach((callback) => callback()); });
 await waitFor(() => expect(screen.queryByText(shown)).not.toBeInTheDocument());
 act(() => { mock.scroll.props.onContentSizeChange(390, 18_000); });
 expect(mock.scroll.scrollTo).toHaveBeenCalledTimes(1);
 expect(mock.scroll.scrollTo).toHaveBeenCalledWith({y:12_500 - 40, animated:false});
 expect(mock.scroll.scrollToEnd).not.toHaveBeenCalled();
});

// #12666: a list that closes in view, its own message
// being the one the reader tapped, gives nothing back; only a list above the
// viewport or above another tapped message moves the offset.
it.each([
 ['the reader closes it', async () => {
  fireEvent.click(editedControlIn('Exchange 150', true));
 }],
 ['a reload removes its message', async (timers) => {
  mock.load.mockResolvedValue(withEditedStaffReply(thread(2, 201), {editedAt:'2026-11-02T15:00:00.000Z', redactedAt:'2026-11-02T16:00:00.000Z'}));
  await act(async () => { timers.forEach((callback) => callback()); });
 }],
])('leaves the reader in place when a list in view closes because %s', async (_cause, close) => {
 const interval = vi.spyOn(globalThis, 'setInterval');
 mock.revisions.mockReset().mockResolvedValueOnce([{revision:1, body:'Exchange 150, first wording', replacedAt:'2026-11-02T14:30:00.000Z'}]);
 mock.load.mockResolvedValue(withEditedStaffReplies(thread(2, 201), ['Exchange 150']));
 render(<ConversationScreen/>);
 await screen.findByText('Exchange 200');
 const timers = interval.mock.calls.filter(([, delay]) => delay === 30000).map(([callback]) => callback);
 interval.mockRestore();
 layOutRow('Exchange 150', 11_000);
 act(() => { mock.scroll.props.onContentSizeChange(390, 18_000); });
 act(() => { mock.scroll.props.onScroll({nativeEvent:{contentOffset:{y:10_900}}}); });
 fireEvent.click(await waitFor(() => editedControlIn('Exchange 150', false)));
 layOutPanel('Loading earlier versions…', 90, 40);
 await screen.findByText('Exchange 150, first wording');
 layOutPanel('Exchange 150, first wording', 90, 700);
 act(() => { mock.scroll.props.onContentSizeChange(390, 18_700); });
 mock.scroll.scrollTo.mockClear();
 mock.scroll.scrollToEnd.mockClear();
 await close(timers);
 await waitFor(() => expect(screen.queryByText('Exchange 150, first wording')).not.toBeInTheDocument());
 act(() => { mock.scroll.props.onContentSizeChange(390, 18_000); });
 // The message stays 100 below the top of the screen.
 expect(mock.scroll.scrollTo).not.toHaveBeenCalled();
 expect(mock.scroll.scrollToEnd).not.toHaveBeenCalled();
});

// Ledger 1701 (#13425): a list whose top is
// above the screen but which still covers the top of the screen gives back
// only the part above the scroll offset when it closes, so what followed it
// starts at the top of the screen instead of further down.
it.each([
 ['the reader closes it', async () => {
  fireEvent.click(editedControlIn('Exchange 150', true));
 }],
 ['a reload removes its message', async (timers) => {
  mock.load.mockResolvedValue(withEditedStaffReply(thread(2, 201), {editedAt:'2026-11-02T15:00:00.000Z', redactedAt:'2026-11-02T16:00:00.000Z'}));
  await act(async () => { timers.forEach((callback) => callback()); });
 }],
])('gives back only the part above the screen when a list across its top closes because %s', async (_cause, close) => {
 const interval = vi.spyOn(globalThis, 'setInterval');
 mock.revisions.mockReset().mockResolvedValueOnce([{revision:1, body:'Exchange 150, first wording', replacedAt:'2026-11-02T14:30:00.000Z'}]);
 mock.load.mockResolvedValue(withEditedStaffReplies(thread(2, 201), ['Exchange 150']));
 render(<ConversationScreen/>);
 await screen.findByText('Exchange 200');
 const timers = interval.mock.calls.filter(([, delay]) => delay === 30000).map(([callback]) => callback);
 interval.mockRestore();
 layOutRow('Exchange 150', 11_000);
 act(() => { mock.scroll.props.onContentSizeChange(390, 18_000); });
 act(() => { mock.scroll.props.onScroll({nativeEvent:{contentOffset:{y:10_900}}}); });
 fireEvent.click(await waitFor(() => editedControlIn('Exchange 150', false)));
 layOutPanel('Loading earlier versions…', 90, 40);
 await screen.findByText('Exchange 150, first wording');
 layOutPanel('Exchange 150, first wording', 90, 700);
 act(() => { mock.scroll.props.onContentSizeChange(390, 18_700); });
 // The reader scrolls into the list: its top (11,090) is above the screen,
 // and its last 90 pt (to 11,790) still show at the top of the screen.
 act(() => { mock.scroll.props.onScroll({nativeEvent:{contentOffset:{y:11_700}}}); });
 mock.scroll.scrollTo.mockClear();
 mock.scroll.scrollToEnd.mockClear();
 await close(timers);
 await waitFor(() => expect(screen.queryByText('Exchange 150, first wording')).not.toBeInTheDocument());
 act(() => { mock.scroll.props.onContentSizeChange(390, 18_000); });
 // 610 pt of the list were above the screen; what followed the list now
 // starts at 11,090, the top of the screen.
 expect(mock.scroll.scrollTo).toHaveBeenCalledTimes(1);
 expect(mock.scroll.scrollTo).toHaveBeenCalledWith({y:11_090, animated:false});
 expect(mock.scroll.scrollToEnd).not.toHaveBeenCalled();
});

// Ledger 1701 (#13425): switching from one open list to another
// keeps the tapped message in place at the switch itself, whether or not the
// content height changes, and leaves no shift waiting for a later layout.
it.each([
 ['the same height, with no content size event', 40, false],
 ['a different height, with the new list laid out before the content size', 60, true],
])('keeps the tapped message in place when a switch between lists has %s', async (_case, opened, sizeEvent) => {
 let finish170;
 mock.revisions.mockReset()
  .mockResolvedValueOnce([])
  .mockReturnValueOnce(new Promise((resolve) => { finish170 = resolve; }));
 mock.load.mockResolvedValue(withEditedStaffReplies(thread(2, 201), ['Exchange 150', 'Exchange 170']));
 render(<ConversationScreen/>);
 await screen.findByText('Exchange 200');
 layOutRow('Exchange 150', 11_000);
 layOutRow('Exchange 170', 12_600);
 act(() => { mock.scroll.props.onContentSizeChange(390, 18_000); });
 act(() => { mock.scroll.props.onScroll({nativeEvent:{contentOffset:{y:10_900}}}); });
 fireEvent.click(await waitFor(() => editedControlIn('Exchange 150', false)));
 layOutPanel('Loading earlier versions…', 90, 40);
 // 150's read keeps no earlier text: a one-line list, the loading note's height.
 await screen.findByText('No earlier text was kept for this message.');
 layOutPanel('No earlier text was kept for this message.', 90, 40);
 layOutRow('Exchange 170', 12_640);
 act(() => { mock.scroll.props.onContentSizeChange(390, 18_040); });
 // The reader scrolls on until 170 is 60 below the top; 150's list is above.
 act(() => { mock.scroll.props.onScroll({nativeEvent:{contentOffset:{y:12_580}}}); });
 mock.scroll.scrollTo.mockClear();
 mock.scroll.scrollToEnd.mockClear();
 fireEvent.click(editedControlIn('Exchange 170', false));
 await screen.findByText('Loading earlier versions…');
 expect(screen.queryByText('No earlier text was kept for this message.')).not.toBeInTheDocument();
 // 150's list (40) is gone and 170's opens with its loading note.
 layOutRow('Exchange 170', 12_600);
 layOutPanel('Loading earlier versions…', 90, opened);
 if (sizeEvent) act(() => { mock.scroll.props.onContentSizeChange(390, 18_000 + opened); });
 // 170 was 60 below the top before the switch and is 60 below it after.
 expect(mock.scroll.scrollTo).toHaveBeenCalledTimes(1);
 expect(mock.scroll.scrollTo).toHaveBeenCalledWith({y:12_540, animated:false});
 // Nothing is left waiting: 170's read keeps no earlier text either, and the
 // reader then closes its list in view, which moves nothing.
 await act(async () => { finish170([]); });
 await screen.findByText('No earlier text was kept for this message.');
 layOutPanel('No earlier text was kept for this message.', 90, opened);
 fireEvent.click(editedControlIn('Exchange 170', true));
 await waitFor(() => expect(screen.queryByText('No earlier text was kept for this message.')).not.toBeInTheDocument());
 act(() => { mock.scroll.props.onContentSizeChange(390, 18_000); });
 expect(mock.scroll.scrollTo).toHaveBeenCalledTimes(1);
 expect(mock.scroll.scrollToEnd).not.toHaveBeenCalled();
});
