import { isNativeChannelRootUnread as isChannelPostUnread } from '../lib/replyThreadUnread';
import type { MobileSessionWriter, MobileWriteAcknowledgement } from '../services/supabase';
// Live chapter channels for authenticated members, backed by the real
// backend: chapter_spaces / chapter_threads / chapter_thread_posts,
// member_message_reactions (source_kind 'channel'), chapter_channel_polls
// with RPC-guarded votes, chapter_space_reads unread cursors, and the
// insert-only realtime stream on chapter_thread_posts.
//
// The store exposes the same surface as the seeded demo channelStore
// (src/data/demoChannels.ts), so the channel surfaces swap stores by mode.

import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';

import type { ChannelMessage, ChannelPoll, ChannelReaction, DemoChannel } from './demoChannels';
import { shownChannelPost, storedChannelPost, withholdChannelPost } from '../lib/channelContent';
import type { MessageHistoryCursor } from '../models/member';
import { channelPollIsClosed } from '../lib/channelPoll';
import { changeBlockedPerson, keepBlockedPeople, onBlockedPeopleUnion, readBlockedPeople, type KeptBlocks } from '../services/blockedPeopleStore';
import { getSupabaseClient } from '../services/supabase';
import { provesNothingSaved } from '../lib/typedTextStore';
import { createRequestGeneration, type RequestGeneration } from '../lib/requestGeneration';
import { withReadDeadline } from '../lib/readDeadline';
import { isAuthoritativeReadRefusal, isReadRefusal } from '../lib/readRefusal';
import { joinChapterTopic } from '../lib/chapterTopic';
import { sessionIDFromAccessToken } from '../lib/sessionLineage';
import { isHiddenChannelPost, loadChannelBlocks, NO_CHANNEL_BLOCKS, shownChannelPostsFilter, type ChannelBlocks } from '../../../../src/features/messaging/channelBlocks.js';
import { reconcileOwnReactions } from '../../../../src/features/messaging/reactions.js';
import { dateTimeFormatCore } from '../../../../src/lib/i18n/format.js';
import { groupTimeZone, zoneDay } from '../../../../src/lib/zoneTime.js';
import { insertOnce } from '../../../../src/lib/keyedInsert.js';
import { parseDatabaseTimestamp } from '../lib/evidenceTimestamp';
import { mobileRegionalDeadline } from '../lib/organizationRegionalFormats';
import type { NativeLanguage } from '../lib/nativeUiCopy';
import {
  classifyChannelActionError,
  classifyChannelLoadError,
  classifyMarkReadError,
  isMarkReadSpaceUnavailable,
  readLastChannelLoadDiagnosis,
  recordChannelLoadDiagnosis,
  resetChannelLoadDiagnosis,
  type ChannelLoadDiagnosis,
  type ChannelLoadFault,
} from '../lib/channelLoadDiagnosis';
import { channelLoadFailureNotice, messageInboxCopy } from '../lib/messageInboxCopy';
import {
  MESSAGE_REACTIONS,
  MESSAGE_REACTION_GLYPHS,
  isMessageReactionKind,
  messageTimestamp,
} from '../lib/messagingShared';
import { compareCodeUnits, compareStamps } from '../lib/compareText';
import { channelUnreadTargetPosts, channelUnreadTargets, type ChannelUnreadTarget } from '../lib/conversationReadToggle';

// BUG-UG-MESSAGE-REACTION-PARITY-20260904: this file used to carry its own
// kind→emoji map, which is how the phone and the browser ended up offering
// different reactions than the database allows. The map now comes from the
// generated contract, so it cannot drift from
// member_message_reactions_reaction_check.
export const REACTION_KIND_EMOJI: Record<string, string> = MESSAGE_REACTION_GLYPHS;
const MAX_CHANNEL_POSTS = 1_000;
// BUG-UG-NATIVE-CHANNEL-HIDES-POSTS-PAST-NEWEST-1000-20261110: the
// window above is the chapter's newest posts across every thread. When it is
// full, each thread pages back from the window's oldest post, one bounded page
// per read (useConversationHistory keeps what the screen opened).
export const CHANNEL_HISTORY_PAGE = 200;
const POST_POLL_COLUMNS = 'chapter_channel_polls!chapter_channel_polls_post_id_fkey(id,space_id,question,closes_at)';
const POST_COLUMNS = `id,thread_id,author_id,body,body_es,author_name,author_initials,author_role,created_at,parent_post_id,mentioned_user_ids,removed_at,chapter_threads!inner(id,space_id,chapter_spaces!inner(archived_at)),${POST_POLL_COLUMNS}`;
// author_role is the label an official post carries: a block that lands later
// tells the counted posts apart by it (#16428). removed_at: a removed post is
// never unread, and it still decides where the server marks a space unread.
const POST_READ_COLUMNS = 'id,thread_id,author_id,created_at,author_role,removed_at,chapter_threads!inner(chapter_spaces!inner(archived_at))';
// Only a server with get_my_channel_blocks has the official-post mark.
// Older counts need it even before the first block: a refresh can fail.
const POST_COLUMNS_WITH_OFFICE = `${POST_COLUMNS},written_in_office,written_as_staff`;
const POST_READ_COLUMNS_WITH_OFFICE = `${POST_READ_COLUMNS},written_in_office,written_as_staff`;
const CHANNEL_BLOCKS_DEADLINE_MS = 5_000;
const CHANNEL_BLOCKS_RETRY_MS = 5_000;
const MAX_CHANNEL_BLOCKS_RETRIES = 3;
const MAX_EARLIER_UNREAD = 500;
const EARLIER_UNREAD_CONCURRENCY = 6;
// BUG-UG-MOBILE-CHAPTER-CHANNELS-CLASS-UNKNOWN-ON-DEVICE-20260918: a
// PostgREST identifier filter (`?column=in.(…)`) travels in the request line.
// The workspace gateway refuses a request line past roughly 24 KB with a
// plain-text `400 Bad Request` that never reaches PostgREST and therefore
// carries no PostgREST code. One chapter's channel history is already past
// that: the seeded SAMPLE chapter answers 700 posts, whose identifiers alone
// build a 26 KB request line, so every authorized member with a real chapter
// lost the whole surface to one refused request. Identifier lists are sent in
// bounded batches instead, so the request line stays the same small size
// whatever the chapter's size.
//
// The bound has a second, independent reason to stay small: the gateway echoes
// the whole query back in the response's `Content-Location` header, so a long
// request line also builds a long response header block. A 650-identifier read
// already overflows a strict HTTP client's header limit before any body is
// read, which is a client-side failure with no status at all. Raising this
// number therefore reintroduces two distinct faults, not one.
const MAX_FILTER_IDS_PER_REQUEST = 100;

type SpaceRow = { id: string; chapter_id?: string | null; name: string; name_es?: string | null; description: string; description_es?: string | null; visibility: string };
type ThreadRow = { id: string; space_id: string; chapter_id?: string | null; title?: string | null; title_removed_at?: string | null; status?: string | null; kind?: string | null; case_id?: string | null; created_by?: string | null; created_at: string; pinned_at?: string | null };
type PostRow = {
  id: string;
  thread_id: string;
  author_id: string;
  parent_post_id?: string | null;
  body: string;
  body_es?: string | null;
  author_name: string;
  author_initials: string;
  author_role: string | null;
  written_in_office?: boolean | null;
  written_as_staff?: boolean | null;
  created_at: string;
  removed_at?: string | null;
  mentioned_user_ids?: string[] | null;
  chapter_channel_polls?: Pick<PollRow, 'id' | 'space_id' | 'question' | 'closes_at'>[];
};
type ReactionRow = { channel_post_id: string; reaction: string; actor_id: string };
type ReadRow = { space_id: string; last_read_at: string };
type PollRow = { id: string; space_id: string; post_id: string | null; question: string; closes_at: string | null; created_at: string };
type TallyOption = { id: string; label: string; position: number; votes: number | null };
type Tally = { poll_id: string; question: string; closes_at: string | null; total: number | null; mine: string | null; options: TallyOption[] };

type LivePoll = ChannelPoll & { id: string; optionIDs: string[] };
export type ChannelLoadStatus = 'idle' | 'loading' | 'ready' | 'error';
export type UnreadHydration = 'pending' | 'complete' | 'failed';
/** `explicit`: a person's own Mark as read, which a zero count answers only once the older unread posts are counted. */
export type MarkReadOptions = { explicit?: boolean };
export type ChannelRefreshOutcome =
  | { kind: 'loaded' }
  | { kind: 'failed'; fault: ChannelLoadFault }
  | { kind: 'superseded' };

type ChannelRouteStore = {
  status(): ChannelLoadStatus;
  error(): string | null;
  loadFault?(): ChannelLoadFault | null;
  staffAccessAsks?(id: string): boolean;
  channel(id: string): DemoChannel | null;
};

export type ChannelRouteState =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'missing' }
  | { kind: 'ready'; channel: DemoChannel };

export function resolveChannelRoute(store: ChannelRouteStore, id: string): ChannelRouteState {
  const channel = store.channel(id);
  if (channel) return { kind: 'ready', channel };
  const status = store.status();
  if (status === 'idle' || status === 'loading' || store.staffAccessAsks?.(id)) return { kind: 'loading' };
  // A failed refresh can retain other readable channels. Their presence does
  // not prove that a channel outside that snapshot is missing.
  if (status === 'error' || store.loadFault?.()) {
    return { kind: 'error', message: store.error() ?? messageInboxCopy.en.channelError.unknown };
  }
  return { kind: 'missing' };
}

let version = 0;
const listeners = new Set<() => void>();
function emit() {
  version += 1;
  listeners.forEach((listener) => listener());
}

// BUG-UG-WEB-TREATS-EACH-CHAPTER-THREAD-AS-ITS-OWN-INBOX-CONVERSATION-MOBILE-FLATTENS-20260921:
// one channel row per chapter_threads row, the same identity the browser's
// Messages inbox uses, so a member's reply lands in the thread they opened.
// The store used to flatten every thread of a space into one row and post
// every new message into the space's oldest thread. A space with no thread yet
// keeps one row under its own id so the composer can start the first thread.
let channels: DemoChannel[] = [];
// The time and who wrote it, never the post's words. These posts count as
// unread without entering the body window or becoming targets for message
// actions; a block or its end recounts them before anything is read again (#16428).
type EarlierUnreadPost = Pick<PostRow, 'created_at' | 'author_id' | 'author_role' | 'written_in_office' | 'written_as_staff'>;
/** `more`: the bounded read was full, so the thread may hold still older unread posts. */
type EarlierUnread = { posts: EarlierUnreadPost[]; more: boolean };
let earlierUnreadByThread = new Map<string, EarlierUnread>();
let earlierUnreadRequest: AbortController | null = null;
// Record #13572: whether the older unread posts beyond the first window were
// counted. Catch up waits for this before it deals its cards.
let earlierUnreadFailed = false;
// Channel (thread, or thread-less space) id → its chapter space id.
let spaceByChannel = new Map<string, string>();
// Thread-less space id → the thread this session's first send created in it.
let createdThreadBySpace = new Map<string, string>();
/** The ids a send gives the rows it adds. The screen keeps them for a retry. */
export type ChannelRowIDs = { post: string; thread: string };
// Thread id → where its earlier posts start, while the newest window is full.
let earlierCursorByChannel = new Map<string, MessageHistoryCursor>();
// Post id → the thread and the latest copy of an earlier post this session
// read (or reacted to), so actions on a post shown from earlier history reach
// it. It only ever names posts the member's own reads returned.
// `step` is the newest information applied to the post's reactions (a read's
// start or a confirmed reaction), so a read that started earlier, landing
// late, never rolls them back.
let earlierPostByID = new Map<string, { channelID: string; message: LiveChannelMessage; step?: number }>();
let earlierStep = 0;
let windowReadStep = 0;
let activePoll: LivePoll | null = null;
let activePollSource: PollRow | null = null;
// The channel whose message carries `activePoll`. Only that channel renders
// the poll, so a failed vote belongs to it.
let activePollChannelID: string | null = null;
let status: ChannelLoadStatus = 'idle';
let loadError: string | null = null;
let loadFault: ChannelLoadFault | null = null;
let readRefused = false;
let authoritativeReadRefused = false;
let consumers = 0;
let realtime: RealtimeChannel | null = null;
const chapterTopicLeaves = new Map<string, () => unknown>();
let refreshTimer: ReturnType<typeof setTimeout> | null = null;
let loadSequence = 0;
const loadRequests = createRequestGeneration();
type HistoryReadLane = { before: MessageHistoryCursor; step: number; requests: RequestGeneration };
const historyRequests = new Map<string, Map<string, HistoryReadLane>>();

function invalidateLoads() {
  loadSequence += 1;
  loadRequests.invalidate();
  // The refresh after a block (#15989), or the reading after a staff role changed
  // (#16739), may be the one retired here.
  if (blocksOwed || staffAccessOwed) scheduleRefresh();
}

// #16739: a staff role that opens the channels for staff ended or came back, and no
// reading has answered since. One that is overtaken has not.
let staffAccessOwed = false;
let staffAccessQueued = false;
// The channels that left with the role. Until that reading has answered nobody knows
// whether one is closed: it may be open to the person by name, or by the role given back.
const staffAccessTaken = new Set<string>();

// Every mounted screen reports the change; together they ask once.
function readStaffAccess() {
  staffAccessOwed = true;
  if (staffAccessQueued) return;
  staffAccessQueued = true;
  queueMicrotask(() => {
    staffAccessQueued = false;
    if (!staffAccessOwed) return;
    if (consumers > 0) void load();
    else staffAccessOwed = false;
  });
}

function retireEarlierUnread() {
  const request = earlierUnreadRequest;
  earlierUnreadRequest = null;
  request?.abort();
}

// A full window answers for its range only. Older pages remain readable
// during ordinary refreshes; pages overlapping a newer window are retired.
function retireHistoryReads(channelID: string, coveredFrom?: MessageHistoryCursor | null, readStep = Infinity) {
  const lanes = historyRequests.get(channelID);
  if (!lanes) return;
  for (const [key, lane] of lanes) {
    if (lane.step > readStep) continue;
    const before = lane.before;
    if (coveredFrom && (before.createdAt < coveredFrom.createdAt
      || (before.createdAt === coveredFrom.createdAt && before.id <= coveredFrom.id))) continue;
    lane.requests.dispose();
    lanes.delete(key);
  }
  if (!lanes.size) historyRequests.delete(channelID);
}

function beginHistoryRead(channelID: string, before: MessageHistoryCursor) {
  const step = ++earlierStep;
  let lanes = historyRequests.get(channelID);
  if (!lanes) {
    lanes = new Map();
    historyRequests.set(channelID, lanes);
  }
  const key = JSON.stringify([before.createdAt, before.id]);
  let lane = lanes.get(key);
  if (!lane) {
    lane = { before: { ...before }, step, requests: createRequestGeneration() };
    lanes.set(key, lane);
  }
  lane.step = step;
  const owner = lanes;
  const current = lane;
  const ticket = current.requests.begin();
  return {
    ...ticket,
    step,
    finish() {
      if (!ticket.isCurrent() || owner.get(key) !== current) return;
      current.requests.dispose();
      owner.delete(key);
      if (!owner.size && historyRequests.get(channelID) === owner) historyRequests.delete(channelID);
    },
  };
}
// Session-scoped token for in-flight member writes (mark-read, reaction).
// Unrelated loadSequence bumps (refresh, realtime, confirmed reaction/reply)
// must not discard the acknowledgement; only a cache/session reset invalidates
// a pending write, so a response that lands after sign-out or an account switch
// cannot repopulate or clear the next session's state.
let sessionGeneration = 0;
const pendingReactions = new Map<string, number>();
// Per-space write sequence so a stale overlapping mark-read cannot overwrite
// a later success (or failure) for the same channel.
const markReadRequestBySpace = new Map<string, number>();
// load() sequences that started at or before a successful mark-read. Those
// fetches keep their posts/reactions/polls, but their unread cursor is stale.
// `cursor` is the newest server post timestamp the device held when the
// request started; only messages at or before it are treated as read.
type MarkReadAck = { loadSeq: number; cursor: string };
const markReadAckBySpace = new Map<string, MarkReadAck>();
// Ledger 1687 (a): a landed Mark as unread, held over readings that began
// before it (or failed) until a reading after it shows what the server holds.
type MarkUnreadAck = { loadSeq: number; target: ChannelUnreadTarget };
const markUnreadAckBySpace = new Map<string, MarkUnreadAck>();
// Ledger 1687 (b): each quiet space's newest post by someone else, read apart
// from the 1,000-post window, so Mark as unread can be offered there too.
let quietUnreadTargets = new Map<string, ChannelUnreadTarget>();
let quietUnreadRead = 0;
// The people this reader blocked, as last read; `undefined` until a read
// answered, null on a server without the function (#15989).
// login: the sign-in the list was read in. Its offices never serve another one.
// unblocked: set while no list was ever read: `people` is then only who was
// blocked in this visit, and this is whose block ended in it.
type ReaderBlocks = ChannelBlocks & { chapterId?: string; loginCurrent?: () => boolean; login?: string; unblocked?: readonly string[] };
let channelBlocks: ReaderBlocks | null | undefined;
let officeColumns = false;
let channelReaderID: string | null = null;
// The last list and acknowledged additions for this user. It outlives the purge on every
// return to the app, so one failed read does not bring a blocked person back.
let knownBlocks: { userID: string; blocks: ReaderBlocks } | null = null;
// A block changed, or its list did not load, and no load has shown it yet.
let blocksOwed = false;
// The last read of the list failed. A read still on its way is no failure.
let blocksFailed = false;
// The account of which a block, or its end, may be stored without this phone
// knowing of whom. Only a good read of the list settles it.
let blockInDoubt: string | null = null;
let blocksRetries = 0;
let blocksRetryTimer: ReturnType<typeof setTimeout> | null = null;
// Per-space mark-read failures. load()/poll completion resets the shared
// diagnosis slot and must not hide these.
const markReadFaultBySpace = new Map<string, ChannelLoadDiagnosis>();
const threadCreationBySpace = new Map<string, Promise<string>>();

// The calendar day a post belongs to: older days share a weekday label, so
// day lines compare this key, never the label.
function dayKey(iso: string, zone: string = groupTimeZone()): string | null {
  return zoneDay(parseDatabaseTimestamp(iso), zone);
}

function dayLabel(day: string, language: NativeLanguage): string {
  // The key is already the channel's civil day. Format those fields in UTC
  // so the phone's clock cannot shift them when we add the weekday label.
  return dateTimeFormatCore(language, {
    timeZone: 'UTC', weekday: 'short', year: 'numeric', month: 'short', day: 'numeric',
  }).format(new Date(`${day}T12:00:00Z`));
}

function timeLabel(iso: string): string {
  return mobileRegionalDeadline(parseDatabaseTimestamp(iso), 'en', groupTimeZone()) ?? '';
}

type IdentifiedRow = { id: string; created_at: string };
type BatchedResult<Row> = { data: Row[] | null; error: unknown };

function identifierBatches(ids: readonly string[]): string[][] {
  const batches: string[][] = [];
  for (let index = 0; index < ids.length; index += MAX_FILTER_IDS_PER_REQUEST) {
    batches.push(ids.slice(index, index + MAX_FILTER_IDS_PER_REQUEST));
  }
  return batches;
}

// Ordering is a byte comparison, never a collation. An ISO-8601 timestamp with
// a fixed offset already sorts lexicographically, while `localeCompare` ranks
// the separators by the active locale's rules: ICU orders '.' after '+', so a
// whole-second `…:23+00:00` compared against a sub-second `…:23.500+00:00`
// answers "later" and the merged batches come back in a locale-dependent order.
function newestFirst(left: IdentifiedRow, right: IdentifiedRow): number {
  if (left.created_at !== right.created_at) return left.created_at < right.created_at ? 1 : -1;
  if (left.id !== right.id) return left.id < right.id ? 1 : -1;
  return 0;
}

function oldestFirst(left: IdentifiedRow, right: IdentifiedRow): number {
  return -newestFirst(left, right);
}

/**
 * Read every row matching an identifier list without ever building a request
 * line the workspace can refuse. An empty list issues no request at all, and a
 * failed batch throws the whole response — never `result.error` alone — so the
 * classifier still sees the HTTP status PostgREST keeps beside the error body.
 */
async function selectByIdentifiers<Row>(
  ids: readonly string[],
  select: (batch: string[]) => PromiseLike<BatchedResult<Row>>,
): Promise<Row[]> {
  const batches = identifierBatches(ids);
  if (!batches.length) return [];
  const results = await Promise.all(batches.map((batch) => select(batch)));
  const rows: Row[] = [];
  for (const result of results) {
    if (result.error) throw result;
    rows.push(...(result.data ?? []));
  }
  return rows;
}

// The columns asked for depend on the reader, so the client cannot name the row.
function readRows<Row>(data: unknown): Row[] {
  return Array.isArray(data) ? data as Row[] : [];
}

// A read that fails keeps what this reader's last good one said, and is asked
// again. It starts with the channels' own reads and has a limit of its own, so
// a slow answer holds the channels up for seconds at most.
async function readChannelBlocks(client: SupabaseClient, userID: string | null, login: string | undefined): Promise<{
  blocks: ReaderBlocks | null | undefined; answered: boolean; hasOfficeColumn: boolean;
}> {
  if (channelBlocks === null && channelReaderID === userID) return { blocks: null, answered: true, hasOfficeColumn: false };
  const prior = knownBlocks?.userID === userID ? inLogin(knownBlocks.blocks, login) : undefined;
  try {
    const blocks = await withReadDeadline(loadChannelBlocks(client), CHANNEL_BLOCKS_DEADLINE_MS);
    // An absent RPC means the server predates channel blocks. A failed
    // request, in contrast, must keep this reader's confirmed list.
    return { blocks, answered: true, hasOfficeColumn: blocks !== null };
  } catch {
    // A timeout says nothing about column support. Request stamps even on
    // the first load: a later block may have to use these rows offline.
    if ((prior && !prior.unblocked) || !userID) return { blocks: prior, answered: false, hasOfficeColumn: true };
    // A new start of the app: what this phone kept from the last good list,
    // with what was blocked or unblocked since.
    const before = knownBlocks;
    const kept = withKeptBlocks(await readBlockedPeople(userID), prior);
    if (kept && knownBlocks === before) knownBlocks = { userID, blocks: kept };
    return { blocks: kept && inLogin(kept, login), answered: false, hasOfficeColumn: true };
  }
}

// The list this phone kept, under the changes of a visit that has read none.
function withKeptBlocks(kept: KeptBlocks | null, changes: ReaderBlocks | undefined): ReaderBlocks | undefined {
  if (!kept) return changes;
  const { partial, ...list } = kept;
  const unblocked = changes?.unblocked ?? [];
  const others = (ids: readonly string[]) => ids.filter((id) => !unblocked.includes(id) && !changes?.people.includes(id));
  const office = changes?.official.length ? changes : null;
  // The kept list follows every block, and `changes` can hold people lent from another union, whose offices
  // are not known: only the end of a block takes a kept office away.
  const offices = list.official.filter((id) => !unblocked.includes(id) && !office?.official.includes(id));
  const sameOffice = !office || (office.chapterId === list.chapterId && office.login === list.login);
  return {
    ...list, ...(office ? { chapterId: office.chapterId, login: office.login, loginCurrent: office.loginCurrent } : {}),
    people: [...others(list.people), ...(changes?.people ?? [])],
    official: [...(sameOffice ? offices : []), ...(office?.official ?? [])],
    ...(partial ? { unblocked } : {}),
  };
}

function stopBlocksRetry() {
  if (blocksRetryTimer) clearTimeout(blocksRetryTimer);
  blocksRetryTimer = null;
}

// Everybody blocked is known, but not who of them holds an office here. Such a
// list is not whole, and the channel says so.
function withoutOffices(blocks: ReaderBlocks): ReaderBlocks {
  return { people: blocks.people, official: [], unblocked: blocks.unblocked ?? [] };
}

// What an earlier list may still say in this sign-in: always whom the reader
// blocked, and who held an office only when it is the same one.
function inLogin(blocks: ReaderBlocks, login: string | undefined): ReaderBlocks {
  return !blocks.login || blocks.login === login || blocks.loginCurrent?.() || !blocks.official.length ? blocks : withoutOffices(blocks);
}

function inChapter(blocks: ReaderBlocks, chapterID: string | null | undefined): ReaderBlocks {
  return !blocks.official.length || (chapterID && chapterID === blocks.chapterId && blocks.loginCurrent?.() !== false)
    ? blocks : { people: blocks.people, official: [], ...(blocks.unblocked ? { unblocked: blocks.unblocked } : {}) };
}

// A list read in another chapter, or one that does not say in which, names
// everybody, but not who holds an office in this one.
function readElsewhere(blocks: ReaderBlocks | null | undefined, chapterID: string | null | undefined): ReaderBlocks | null | undefined {
  return !blocks?.people.length || !chapterID || blocks.chapterId === chapterID ? blocks : withoutOffices(blocks);
}

// A block follows the person. The fallback for posts without a stamp
// follows only the chapter in which the server checked their office.
function applyBlockReceipt(personID: string, userID: string, blocked: boolean, officialChapterID?: string, loginCurrent?: () => boolean, login?: string) {
  const earlier: ReaderBlocks = knownBlocks?.userID === userID ? knownBlocks.blocks : { ...NO_CHANNEL_BLOCKS, unblocked: [] };
  const people = earlier.people.filter((id) => id !== personID);
  // An office is given for one chapter and one sign-in. In another one nobody asked for those of the others.
  const elsewhere = officialChapterID !== undefined && officialChapterID !== earlier.chapterId;
  const otherLogin = Boolean(login && earlier.login && login !== earlier.login) && earlier.official.some((id) => id !== personID);
  const known = people.length && (elsewhere || otherLogin) ? withoutOffices(earlier) : earlier;
  const chapterId = officialChapterID ?? known.chapterId;
  const official = inChapter(known, chapterId).official.filter((id) => id !== personID);
  if (blocked) people.push(personID);
  if (blocked && officialChapterID) official.push(personID);
  const unblocked = known.unblocked && [...known.unblocked.filter((id) => id !== personID), ...(blocked ? [] : [personID])];
  const blocks: ReaderBlocks = { people, official, chapterId, loginCurrent: loginCurrent ?? known.loginCurrent, login: login ?? known.login, ...(unblocked ? { unblocked } : {}) };
  knownBlocks = { userID, blocks };
  // A whole list with nobody else in it is kept as it is: an empty one left nothing on this phone to change. It is
  // whole only in the chapter now open, and with no other block in doubt.
  // Otherwise the kept list may name others, or offices of the open union: only this person changes in it.
  const alone = !people.some((id) => id !== personID);
  if (!unblocked && alone && blockInDoubt !== userID && channels[0]?.chapterID === chapterId) void keepBlockedPeople(userID, blocks);
  else void changeBlockedPerson(userID, personID, blocked, officialChapterID && login ? { chapterId: officialChapterID, login } : undefined);
  if (channelReaderID !== userID) return;
  if (officialChapterID) officeColumns = true;
  channelBlocks = blocks;
  invalidateLoads();
  quietUnreadRead += 1;
  quietUnreadTargets.clear();
  // A page started before the block would publish the old names and words.
  for (const channelID of historyRequests.keys()) retireHistoryReads(channelID);
  const project = <T extends ChannelMessage>(message: T, scoped: ReaderBlocks): T => {
    const visible = shownChannelPost(message);
    if (visible.authorId !== personID) return message;
    const hide = isHiddenChannelPost({ authorId: personID, authorRole: visible.role,
      writtenInOffice: visible.writtenInOffice, writtenAsStaff: visible.writtenAsStaff, removedAt: visible.removedAt }, scoped);
    return hide ? (message.withheld ? message : withholdChannelPost(message)) : visible;
  };
  channels = channels.map((channel) => {
    const scoped = inChapter(blocks, channel.chapterID);
    const older = earlierUnreadByThread.get(channel.id);
    const messages = channel.messages.map((message) => project(message, scoped));
    if (!messages.some((message, i) => message !== channel.messages[i]) && !older?.posts.some((post) => post.author_id === personID)) return channel;
    const updated = { ...channel, messages: messages.map((message) => ({ ...message })) };
    overlayAcknowledgedUnread(updated, channel.lastReadAt);
    return updated;
  });
  for (const [postID, earlier] of earlierPostByID) {
    const message = project(earlier.message, inChapter(blocks, resolveChannel(earlier.channelID)?.chapterID));
    if (message !== earlier.message) earlierPostByID.set(postID, { ...earlier, message });
  }
  emit();
}

// A few tries and no more: the list, or the whole read after a block, failed.
function retryOwedBlocks() {
  stopBlocksRetry();
  if (!blocksOwed || consumers === 0 || blocksRetries >= MAX_CHANNEL_BLOCKS_RETRIES) return;
  blocksRetries += 1;
  blocksRetryTimer = setTimeout(() => { blocksRetryTimer = null; void load(); }, CHANNEL_BLOCKS_RETRY_MS);
}

function applyChannelBlocks({ blocks, answered, hasOfficeColumn }: Awaited<ReturnType<typeof readChannelBlocks>>, userID: string | null, login: string | undefined) {
  // A successful read replaces every block and office decision. Carry
  // only the proof of which login received it across a covered resume.
  const previous = knownBlocks?.userID === userID ? knownBlocks.blocks : undefined;
  if (answered && blocks?.chapterId && blocks.chapterId === previous?.chapterId && previous.loginCurrent?.()) {
    blocks = { ...blocks, loginCurrent: previous.loginCurrent };
  }
  if (answered && blocks) blocks = { ...blocks, login };
  channelReaderID = userID;
  channelBlocks = blocks;
  officeColumns = hasOfficeColumn;
  blocksOwed = !answered;
  blocksFailed = !answered;
  if (answered) {
    knownBlocks = blocks && userID ? { userID, blocks } : null;
    if (userID) void keepBlockedPeople(userID, blocks ?? null);
    blocksRetries = 0;
    blockInDoubt = null;
  } else if (userID && blocks?.unblocked && knownBlocks?.userID === userID && !knownBlocks.blocks.unblocked) {
    // Whole where it was read, not here: the next read asks this phone's copy, and a block changes one person in it.
    knownBlocks = { userID, blocks };
  }
  retryOwedBlocks();
}

// At a start the first list is often read before the union is known, and nothing
// could be kept or taken from the phone then.
onBlockedPeopleUnion((userID) => {
  if (knownBlocks?.userID === userID) {
    const { people, official, unblocked, chapterId, login } = knownBlocks.blocks;
    if (!unblocked) void keepBlockedPeople(userID, knownBlocks.blocks);
    else {
      for (const id of people) void changeBlockedPerson(userID, id, true, official.includes(id) && chapterId && login ? { chapterId, login } : undefined);
      for (const id of unblocked) void changeBlockedPerson(userID, id, false);
    }
  }
  if (blocksOwed && consumers > 0 && channelReaderID === userID) void load();
});

function beforePost({ createdAt, id }: MessageHistoryCursor): string {
  const at = JSON.stringify(createdAt);
  return `created_at.lt.${at},and(created_at.eq.${at},id.lt.${JSON.stringify(id)})`;
}

async function loadEarlierUnread(
  client: SupabaseClient, threads: ThreadRow[], reads: ReadRow[], userID: string | null,
  before: MessageHistoryCursor, signal: AbortSignal, blocks: ChannelBlocks | null | undefined, hasOfficeColumn: boolean,
): Promise<Map<string, EarlierUnread>> {
  const unread = new Map<string, EarlierUnread>();
  const shown = hasOfficeColumn ? shownChannelPostsFilter(blocks) : null;
  const readBySpace = new Map(reads.map((row) => [row.space_id, row.last_read_at]));
  const candidates = threads.filter((thread) => isChannelPostUnread(
    { created_at: before.createdAt }, readBySpace.get(thread.space_id),
  ));
  const readThread = async (thread: ThreadRow) => {
    const readAt = readBySpace.get(thread.space_id);
    let query = client.from('chapter_thread_posts')
      .select(hasOfficeColumn ? POST_READ_COLUMNS_WITH_OFFICE : POST_READ_COLUMNS)
      .eq('thread_id', thread.id)
      .is('deleted_at', null)
      // A removed post is read for everybody, as in the window (#16428).
      // Before the cap: enough removed posts would hide the unread ones.
      .is('removed_at', null)
      .is('parent_post_id', null)
      .is('chapter_threads.chapter_spaces.archived_at', null)
      .or(beforePost(before))
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(MAX_EARLIER_UNREAD + 1);
    if (readAt && messageTimestamp(readAt) !== null) query = query.gt('created_at', readAt);
    // Exclude the reader's own posts before applying the cap. A deleted
    // account's posts still count, so keep null authors explicitly.
    if (userID !== null) query = query.or(`author_id.is.null,author_id.neq.${JSON.stringify(userID)}`);
    if (shown) query = query.or(shown);
    const result = await query.abortSignal(signal);
    if (result.error) throw result;
    const rows = readRows<Pick<PostRow, 'thread_id' | 'author_id' | 'author_role' | 'written_in_office' | 'written_as_staff' | 'created_at'>>(result.data);
    const posts = rows.filter((post) => post.thread_id === thread.id && !isHiddenChannelPost(post, blocks) && isChannelPostUnread(post, readAt, userID))
      .map(({ created_at, author_id, author_role, written_in_office, written_as_staff }) => ({ created_at, author_id, author_role, written_in_office, written_as_staff }));
    if (posts.length) unread.set(thread.id, { posts, more: rows.length > MAX_EARLIER_UNREAD });
  };
  for (let offset = 0; offset < candidates.length && !signal.aborted; offset += EARLIER_UNREAD_CONCURRENCY) {
    await Promise.all(candidates.slice(offset, offset + EARLIER_UNREAD_CONCURRENCY).map(readThread));
  }
  return unread;
}

// #17403: the database gives the channels of the chapter that is open THERE. After a chapter switch without an answer, or one
// made on the website, that is not the chapter this phone shows. Such rows are not drawn, since a post would go to the
// other chapter; the app reads its chapter list instead, and with it the chapter on screen changes.
let openChapter: () => string | null = () => null;
let readChapterList: () => void = () => undefined;
const ofAnotherChapter = (chapterIDs: Iterable<string | null | undefined>) => {
  const open = openChapter();
  return open !== null && [...chapterIDs].some((chapterID) => Boolean(chapterID) && chapterID !== open);
};

async function fetchWorkspace(client: SupabaseClient, userID: string | null, login: string | undefined) {
  const blocksRead = readChannelBlocks(client, userID, login);
  const spacesResult = await client.from('chapter_spaces')
    .select('id,chapter_id,name,name_es,description,description_es,visibility')
    .is('archived_at', null)
    .order('name');
  if (spacesResult.error) throw spacesResult;
  const spaces = (spacesResult.data ?? []) as SpaceRow[];
  if (ofAnotherChapter(spaces.map((space) => space.chapter_id))) { readChapterList(); throw new Error('Another campaign is open on the account.'); }
  // An empty answer names no chapter and starts nothing: it also comes, without an error, when two-step sign-in ran out.
  const spaceIDs = spaces.map((space) => space.id);

  const [threadRows, readsResult, pollRows, lastBlocks] = await Promise.all([
    selectByIdentifiers<ThreadRow>(spaceIDs, (batch) => client.from('chapter_threads')
      .select('id,space_id,chapter_id,title,title_removed_at,status,kind,case_id,created_by,created_at,pinned_at').in('space_id', batch).order('created_at')),
    client.from('chapter_space_reads').select('space_id,last_read_at'),
    selectByIdentifiers<PollRow>(spaceIDs, (batch) => client.from('chapter_channel_polls')
      .select('id,space_id,post_id,question,closes_at,created_at').in('space_id', batch)
      .order('created_at', { ascending: false })),
    blocksRead,
  ]);
  const chapterID = spaces[0]?.chapter_id;
  const oneChapter = spaces.every((space) => space.chapter_id === chapterID)
    && threadRows.every((thread) => !thread.chapter_id || thread.chapter_id === chapterID);
  const readBlocks = lastBlocks.answered || !oneChapter ? lastBlocks : { ...lastBlocks, blocks: readElsewhere(lastBlocks.blocks, chapterID) };
  const blocks = inChapter(readBlocks.blocks ?? NO_CHANNEL_BLOCKS, oneChapter ? chapterID : null);
  if (readsResult.error) throw readsResult;
  const reads = (readsResult.data ?? []) as ReadRow[];
  // Batching moves ordering off the server for merged lists, so the merged
  // rows are re-ordered here: the first thread of a space and the newest poll
  // stay the rows one unbounded request would have produced.
  const threads = threadRows.slice().sort(oldestFirst);
  const polls = pollRows.slice().sort(newestFirst);

  const threadIDs = threads.map((thread) => thread.id);
  const knownThreadIDs = new Set(threadIDs);
  // PERF-UG-MOBILE-CHANNEL-POSTS-LIMIT-APPLIED-PER-BATCH-20260918: a
  // per-batch `.limit(MAX_CHANNEL_POSTS)` on the 100-thread identifier split
  // downloaded ceil(threads/100)×1000 bodies to keep 1000. The recent window
  // is one globally ordered read of the same non-archived spaces this load
  // kept; the inner join applies that scope before the cap so archived-space
  // posts cannot occupy the window. Order is (created_at, id) in the query
  // itself so equal timestamps at the cap are deterministic. Identifier-list
  // batching stays on threads, polls, and reactions, whose request lines
  // still carry the ids.
  const recentPosts = (withOffice: boolean) => client.from('chapter_thread_posts')
    .select(withOffice ? POST_COLUMNS_WITH_OFFICE : POST_COLUMNS)
    .is('deleted_at', null)
    .is('chapter_threads.chapter_spaces.archived_at', null)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(MAX_CHANNEL_POSTS);
  let postsResult = await recentPosts(readBlocks.hasOfficeColumn);
  // If the list timed out on an older server, only a missing stamp
  // column justifies retrying the original projection.
  if (!readBlocks.answered && postsResult.error
    && ['42703', 'PGRST204'].includes(postsResult.error.code)
    && postsResult.error.message.includes('written_in_office')) {
    readBlocks.hasOfficeColumn = false;
    postsResult = await recentPosts(false);
  }
  if (postsResult.error) throw postsResult;
  const windowRows = readRows<PostRow>(postsResult.data);
  // A full window may have cut older posts off every thread: each one starts
  // its earlier history at the window's oldest post.
  const windowOldest = windowRows.length >= MAX_CHANNEL_POSTS ? windowRows[windowRows.length - 1] : undefined;
  const earlierBefore: MessageHistoryCursor | null = windowOldest ? { createdAt: windowOldest.created_at, id: windowOldest.id } : null;
  const postRows = windowRows.filter((post) => knownThreadIDs.has(post.thread_id));
  // Newest first across every loaded thread, capped at MAX_CHANNEL_POSTS, then
  // restored to display order. The server already used (created_at, id).
  const posts = postRows.slice().sort(newestFirst).slice(0, MAX_CHANNEL_POSTS).reverse();

  const postIDs = posts.map((post) => post.id);
  const reactions = await selectByIdentifiers<ReactionRow>(postIDs, (batch) => client.from('member_message_reactions')
    .select('channel_post_id,reaction,actor_id')
    .eq('source_kind', 'channel')
    .in('channel_post_id', batch));

  const openPoll = polls.find((poll) => !poll.closes_at || new Date(poll.closes_at).getTime() > Date.now()) ?? polls[0] ?? null;
  let tally: Tally | null = null;
  let pollUnavailable = false;
  let pollDiagnosis: ChannelLoadDiagnosis | null = null;
  if (openPoll) {
    try {
      const tallyResult = await client.rpc('get_channel_poll_tally', { p_poll_id: openPoll.id });
      if (tallyResult.error) {
        pollDiagnosis = {
          class: classifyChannelLoadError(tallyResult),
          op: 'poll-tally',
        };
        pollUnavailable = true;
      } else {
        tally = tallyResult.data as Tally;
      }
    } catch (error) {
      pollDiagnosis = {
        class: classifyChannelLoadError(error),
        op: 'poll-tally',
      };
      pollUnavailable = true;
    }
  }

  return { spaces, threads, reads, posts, reactions, openPoll, tally, pollUnavailable, pollDiagnosis, userID, earlierBefore,
    readBlocks: { ...readBlocks, blocks: readBlocks.blocks ? blocks : readBlocks.blocks }, blocks };
}

function reactionsByPostID(rows: readonly ReactionRow[], userID: string | null): Map<string, ChannelReaction[]> {
  const reactionsByPost = new Map<string, ChannelReaction[]>();
  for (const row of rows) {
    if (!isMessageReactionKind(row.reaction)) continue;
    const emoji = REACTION_KIND_EMOJI[row.reaction] ?? '•';
    const list = reactionsByPost.get(row.channel_post_id) ?? [];
    const existing = list.find((entry) => entry.kind === row.reaction);
    const mine = userID != null && row.actor_id === userID;
    if (existing) {
      existing.count += 1;
      existing.mine = existing.mine || mine;
    } else {
      list.push({ kind: row.reaction, emoji, count: 1, mine });
      reactionsByPost.set(row.channel_post_id, list);
    }
  }
  // Contract order, not arrival order, so a message reads the same on every
  // device and after every refetch.
  for (const list of reactionsByPost.values()) {
    list.sort((left, right) => MESSAGE_REACTIONS.findIndex((entry) => entry.kind === left.kind)
      - MESSAGE_REACTIONS.findIndex((entry) => entry.kind === right.kind));
  }
  return reactionsByPost;
}

/** A live channel message always carries its server time; earlier history orders by it. */
export type LiveChannelMessage = ChannelMessage & { createdAt: string };

// Post reads carry the RLS-filtered poll references, without reading every tally
// or depending on the newest poll in the space.
function closedPollsForPost(post: PostRow, spaceID: string | undefined, displayedPollID?: string) {
  const now = Date.now();
  return post.chapter_channel_polls?.filter((poll) =>
    poll.space_id === spaceID && poll.id !== displayedPollID && channelPollIsClosed({ closesAt: poll.closes_at }, now),
  ).map(({ id, question }) => ({ id, question }));
}

// The window adds the day line, unread divider and featured poll marker.
function postMessage(post: PostRow, reactions: ChannelReaction[] | undefined, userID: string | null, spaceID: string | undefined, blocks: ChannelBlocks, displayedPollID?: string): LiveChannelMessage {
  const removed = Boolean(post.removed_at);
  const closedPolls = removed ? undefined : closedPollsForPost(post, spaceID, displayedPollID);
  const message: LiveChannelMessage = {
    id: post.id,
    author: post.author_name || 'Campaign worker',
    ...(post.author_id ? { authorId: post.author_id } : {}),
    ...(post.written_in_office !== undefined ? { writtenInOffice: post.written_in_office, writtenAsStaff: post.written_as_staff } : {}),
    initials: post.author_initials || '·',
    role: post.author_role === 'president' ? 'CAMPAIGN CHAIR' : post.author_role === 'steward' ? 'COMMITTEE' : undefined,
    time: timeLabel(post.created_at),
    createdAt: post.created_at,
    ...(post.removed_at ? { removedAt: post.removed_at } : {}),
    ...storedChannelPost({ body: post.body, bodyEs: post.body_es }, removed),
    parentMessageID: post.parent_post_id ?? null,
    closedPolls: closedPolls?.length ? closedPolls : undefined,
    // An accepted empty read must override a kept page's older reactions.
    reactions: removed ? [] : (reactions ?? []),
    mentionsMe: !removed && userID != null && Array.isArray(post.mentioned_user_ids) && post.mentioned_user_ids.includes(userID) ? true : undefined,
    // The viewer's own post is never unread for them, including when a later
    // mark-read overlay recounts this message without the author column.
    mine: userID != null && post.author_id === userID ? true : undefined,
  };
  return isHiddenChannelPost(post, blocks) ? withholdChannelPost(message) : message;
}

/**
 * The day line once per day across a thread's merged history: a page read
 * earlier and the window above it may both start on the same day.
 */
export function withChannelDayLines<Message extends ChannelMessage>(messages: readonly Message[], zone: string = groupTimeZone(), language: NativeLanguage = 'en'): Message[] {
  let previous: string | null = null;
  return messages.map((message) => {
    if (!message.createdAt) return message;
    const key = dayKey(message.createdAt, zone);
    const shown = !key || key === previous ? undefined : dayLabel(key, language);
    if (key) previous = key;
    return message.day === shown ? message : { ...message, day: shown };
  });
}

function assemble(data: Awaited<ReturnType<typeof fetchWorkspace>>, readStep: number) {
  const previousChannels = channels;
  const previousWindowStep = windowReadStep;
  windowReadStep = readStep;
  earlierUnreadByThread.clear();
  // The raw cursor value travels to the shared contract, which owns the
  // parsing rule as well as the comparison.
  const lastReadBySpace = new Map(data.reads.map((row) => [row.space_id, row.last_read_at]));
  const spaceByThread = new Map(data.threads.map((thread) => [thread.id, thread.space_id]));
  const threadsBySpace = new Map<string, ThreadRow[]>();
  for (const thread of data.threads) {
    const list = threadsBySpace.get(thread.space_id) ?? [];
    list.push(thread);
    threadsBySpace.set(thread.space_id, list);
  }

  const reactionsByPost = reactionsByPostID(data.reactions, data.userID);

  const pollPostID = data.openPoll?.post_id ?? null;
  const postsByThread = new Map<string, PostRow[]>();
  for (const post of data.posts) {
    if (!spaceByThread.has(post.thread_id)) continue;
    const list = postsByThread.get(post.thread_id) ?? [];
    list.push(post);
    postsByThread.set(post.thread_id, list);
  }
  // The poll renders in the thread holding its post; a poll without a loaded
  // post belongs to the first row of its space.
  const pollSpaceID = data.openPoll?.space_id ?? null;
  const pollPostThread = pollPostID ? data.posts.find((post) => post.id === pollPostID)?.thread_id : undefined;
  const pollChannelID = !pollSpaceID
    ? null
    : pollPostThread && spaceByThread.get(pollPostThread) === pollSpaceID
      ? pollPostThread
      : threadsBySpace.get(pollSpaceID)?.[0]?.id ?? pollSpaceID;

  const nextSpaceByChannel = new Map<string, string>();
  // BUG-UG-MOBILE-CHANNEL-REPLIES-TARGET-THREAD-ID-AND-RESOLVED-THREAD-COMPOSE-20260926:
  // a thread whose status is not `open` refuses posts and replies (RLS on
  // chapter_thread_posts and reply_to_member_message). The row carries that so
  // the screen can close its composer instead of inviting a refused write.
  const rows: { id: string; name: string; nameEs?: string | null; topic: string; topicEs?: string | null; space: SpaceRow; spacePosts: PostRow[]; closed: boolean; pinnedAt: string | null; chapterID?: string; titleRemovedAt?: string | null; createdBy?: string | null; caseThread?: boolean }[] = [];
  for (const space of data.spaces) {
    const spaceThreads = threadsBySpace.get(space.id) ?? [];
    if (!spaceThreads.length) {
      rows.push({ id: space.id, name: space.name, nameEs: space.name_es, topic: space.description, topicEs: space.description_es, space, spacePosts: [], closed: false, pinnedAt: null, chapterID: space.chapter_id ?? undefined });
    }
    for (const thread of spaceThreads) {
      // A removed title keeps the replacement sentence the server stored, in
      // both languages as the website shows it. An empty string would make the
      // header and the inbox fall back to the space's name.
      const title = thread.title?.trim();
      rows.push({
        id: thread.id,
        name: title || space.name,
        nameEs: title && title !== space.name ? null : space.name_es,
        topic: title ? space.name : space.description,
        topicEs: title ? space.name_es : space.description_es,
        space,
        spacePosts: postsByThread.get(thread.id) ?? [],
        closed: thread.status != null && thread.status !== 'open',
        pinnedAt: thread.pinned_at ?? null,
        chapterID: thread.chapter_id ?? space.chapter_id ?? undefined,
        titleRemovedAt: thread.title_removed_at ?? null,
        createdBy: thread.created_by ?? null,
        caseThread: Boolean(thread.case_id) || thread.kind === 'case' || undefined,
      });
    }
  }

  channels = rows.map(({ id, name, nameEs, topic, topicEs, space, spacePosts, closed, pinnedAt, chapterID, titleRemovedAt, createdBy, caseThread }) => {
    nextSpaceByChannel.set(id, space.id);
    // The read cursor is the space's (mark_chapter_space_read); each thread
    // row counts its own posts against it, exactly as the browser does, so a
    // badge always matches the cursor on both clients.
    const lastRead = lastReadBySpace.get(space.id) ?? null;
    let unread = 0;
    let dividerPlaced = false;
    let previousDay: string | null = null;
    const messages: ChannelMessage[] = spacePosts.map((post) => {
      // TEST-UG-SHARED-UNREAD-CONTRACT: the cursor comparison, its
      // exactly-equal tie-break and its unparseable-timestamp behaviour all come
      // from the shared module the browser uses.
      const isUnread = !post.removed_at && !isHiddenChannelPost(post, data.blocks) && isChannelPostUnread(post, lastRead, data.userID);
      if (isUnread) unread += 1;
      const day = dayKey(post.created_at);
      const message: ChannelMessage = {
        ...postMessage(post, reactionsByPost.get(post.id), data.userID, space.id, data.blocks, post.id === pollPostID ? data.openPoll?.id : undefined),
        day: !day || day === previousDay ? undefined : dayLabel(day, 'en'),
        newDivider: isUnread && !dividerPlaced ? true : undefined,
        // A removed post is never the open poll: its body is the replacement
        // sentence, and the poll it carried is gone with it.
        poll: !post.removed_at && post.id === pollPostID ? true : undefined,
      };
      const known = earlierPostByID.get(post.id);
      if (known?.channelID === id && (known.step ?? 0) > readStep && !post.removed_at) message.reactions = known.message.reactions;
      if (isUnread) dividerPlaced = true;
      if (day) previousDay = day;
      return message;
    });
    return {
      id,
      name,
      nameEs,
      locked: space.visibility !== 'chapter' ? true : undefined,
      unread,
      topic,
      topicEs,
      messages,
      // The reply RPCs take the chapter_spaces id, never this row's thread id.
      spaceID: space.id,
      ...(chapterID ? { chapterID } : {}),
      spaceName: space.name,
      ...(space.name_es ? { spaceNameEs: space.name_es } : {}),
      closed: closed ? true : undefined,
      pinnedAt: pinnedAt ?? undefined,
      ...(titleRemovedAt ? { titleRemovedAt } : {}),
      ...(createdBy ? { createdBy } : {}),
      ...(caseThread ? { caseThread } : {}),
      // #13639: Messages' Mentions section holds a channel only for a mention
      // newer than this marker.
      ...(lastRead ? { lastReadAt: lastRead } : {}),
      pollUnavailable: data.pollUnavailable && pollChannelID === id ? true : undefined,
    };
  });

  spaceByChannel = nextSpaceByChannel;
  // Every thread row (never a thread-less space row) may hold posts older
  // than a full window.
  const before = data.earlierBefore;
  earlierCursorByChannel = new Map(before ? rows.filter((row) => row.id !== row.space.id).map((row) => [row.id, before]) : []);
  // A thread this load no longer shows keeps none of its earlier posts.
  const shownChannels = new Set(rows.map((row) => row.id));
  for (const channelID of historyRequests.keys()) {
    if (shownChannels.has(channelID)) retireHistoryReads(channelID, before, readStep);
    else retireHistoryReads(channelID);
  }
  const windowMessages = new Map(channels.map((channel) => [channel.id, new Map(channel.messages.map((message) => [message.id, message]))]));
  // Preserve the ordering fence when an earlier post reenters the window.
  // A covered post omitted by the window is gone and loses its action target.
  for (const [postID, entry] of earlierPostByID) {
    const at = entry.message.createdAt;
    if (!shownChannels.has(entry.channelID)) { earlierPostByID.delete(postID); continue; }
    if (!before || at > before.createdAt || (at === before.createdAt && postID >= before.id)) {
      const current = windowMessages.get(entry.channelID)?.get(postID);
      if (current?.createdAt === undefined) earlierPostByID.delete(postID);
      else earlierPostByID.set(postID, { channelID: entry.channelID, message: { ...current, createdAt: current.createdAt }, step: Math.max(entry.step ?? 0, readStep) });
    }
  }
  // A window post that a fuller window pushed out (older than its oldest post)
  // can stay on screen in the thread's opened history, so it stays an action
  // target; one that left inside the window's range was removed and does not.
  if (before) {
    const windowIDs = new Map(channels.map((channel) => [channel.id, new Set(channel.messages.map((message) => message.id))]));
    for (const previous of previousChannels) {
      const stillShown = windowIDs.get(previous.id);
      if (!stillShown) continue;
      for (const message of previous.messages) {
        const at = message.createdAt;
        if (stillShown.has(message.id) || at === undefined || earlierPostByID.has(message.id)) continue;
        if (at < before.createdAt || (at === before.createdAt && message.id < before.id)) {
          earlierPostByID.set(message.id, { channelID: previous.id, message: { ...message, createdAt: at }, step: previousWindowStep });
        }
      }
    }
  }
  for (const spaceID of createdThreadBySpace.keys()) {
    if (nextSpaceByChannel.get(spaceID) !== spaceID) createdThreadBySpace.delete(spaceID);
  }
  activePoll = data.tally ? pollFromTally(data.tally) : null;
  activePollSource = data.openPoll;
  activePollChannelID = activePoll ? pollChannelID : null;
}

function pollFromTally(tally: Tally): LivePoll {
  const selected = tally.options.findIndex((option) => option.id === tally.mine);
  return {
    id: tally.poll_id,
    question: tally.question,
    closesAt: tally.closes_at,
    options: tally.options.map((option) => ({ label: option.label, votes: option.votes })),
    optionIDs: tally.options.map((option) => option.id),
    mine: selected < 0 ? null : selected,
  };
}

function applyTally(tally: Tally) {
  activePoll = pollFromTally(tally);
  emit();
}

function applyLoadFault(fault: ChannelLoadFault, message: string) {
  status = channels.length ? 'ready' : 'error';
  loadFault = fault;
  loadError = message;
}

/**
 * A route may still name a chapter space (an older link, or a space with no
 * thread yet). It resolves to that space's only row. A space with several
 * threads is ambiguous and resolves to nothing, so no send, reaction or read
 * can land in a thread the member did not open.
 */
function resolveChannel(id: string): DemoChannel | null {
  const exact = channels.find((entry) => entry.id === id);
  if (exact) return exact;
  const inSpace = channels.filter((entry) => spaceByChannel.get(entry.id) === id);
  return inSpace.length === 1 ? inSpace[0]! : null;
}

function channelsInSpace(spaceID: string): DemoChannel[] {
  return channels.filter((entry) => spaceByChannel.get(entry.id) === spaceID);
}

// The older posts still unread after a read marker. Once the marker passes one
// of them, everything older than the read returned is read as well.
function earlierUnreadAfter(known: EarlierUnread, cursor: string | undefined): EarlierUnread {
  const posts = known.posts.filter((post) => isChannelPostUnread(post, cursor));
  return { posts, more: known.more && posts.length === known.posts.length };
}

// How many of them the reader sees. When a block empties a count that was cut
// short, posts by others may wait behind it: that count is not finished
// (unreadHydration), so its zero is never taken as nothing unread (#16428).
function shownEarlierUnread(older: EarlierUnread | undefined, chapterID: string | undefined): number {
  if (!older?.posts.length) return 0;
  const scoped = inChapter(channelBlocks ?? NO_CHANNEL_BLOCKS, chapterID);
  const visible = older.posts.filter((post) => !isHiddenChannelPost(post, scoped)).length;
  if (!visible && older.more) earlierUnreadFailed = true;
  return visible;
}

function overlayAcknowledgedUnread(channel: DemoChannel, cursor: string | undefined) {
  const known = earlierUnreadByThread.get(channel.id);
  const older = known && earlierUnreadAfter(known, cursor);
  if (older?.posts.length) earlierUnreadByThread.set(channel.id, older);
  else earlierUnreadByThread.delete(channel.id);
  const visible = shownEarlierUnread(older, channel.chapterID);
  let unread = Math.min(visible, MAX_EARLIER_UNREAD);
  let dividerPlaced = false;
  for (const message of channel.messages) {
    const isUnread = !message.withheld && !message.removedAt && isChannelPostUnread(message, cursor);
    if (isUnread) unread += 1;
    message.newDivider = isUnread && !dividerPlaced ? true : undefined;
    if (isUnread) dividerPlaced = true;
  }
  channel.unread = unread;
  channel.unreadCapped = Boolean(visible && older?.more) || undefined;
  // Ledger 1461 (c): the read marker moves with the acknowledged cursor, so a
  // load that began before the mark-read cannot show a read mention as new
  // (Messages' Mentions section, #13639). It only ever moves forward.
  if (!cursor) return;
  const acknowledged = messageTimestamp(cursor);
  const marked = channel.lastReadAt ? messageTimestamp(channel.lastReadAt) : null;
  if (acknowledged !== null && (marked === null || acknowledged > marked)) channel.lastReadAt = cursor;
}

function forgetEarlierHistory(channelID: string) {
  retireHistoryReads(channelID);
  earlierCursorByChannel.delete(channelID);
  for (const [postID, entry] of earlierPostByID) if (entry.channelID === channelID) earlierPostByID.delete(postID);
}

// A post the member sees in this thread: in the window, or on an earlier page
// this session read for it.
function shownPost(channelID: string, messageID: string): ChannelMessage | null {
  const channel = resolveChannel(channelID);
  if (!channel) return null;
  const inWindow = channel.messages.find((entry) => entry.id === messageID);
  if (inWindow) return inWindow;
  const earlier = earlierPostByID.get(messageID);
  return earlier && earlier.channelID === channel.id ? earlier.message : null;
}

// A confirmed reaction keeps its fence even while its post moves into and
// out of the newest window. Earlier reads cannot roll it back.
function rememberConfirmedReaction(channelID: string, messageID: string, message: ChannelMessage) {
  const channel = resolveChannel(channelID);
  if (!channel || message.createdAt === undefined) return;
  earlierPostByID.set(messageID, { channelID: channel.id, message: { ...message, createdAt: message.createdAt }, step: ++earlierStep });
}

function evictSpace(id: string) {
  for (const entry of channelsInSpace(id)) {
    forgetEarlierHistory(entry.id);
    earlierUnreadByThread.delete(entry.id);
  }
  channels = channels.filter((entry) => spaceByChannel.get(entry.id) !== id);
  createdThreadBySpace.delete(id);
  threadCreationBySpace.delete(id);
  markReadAckBySpace.delete(id);
  markReadRequestBySpace.delete(id);
  markUnreadAckBySpace.delete(id);
  quietUnreadTargets.delete(id);
}

function applyAcknowledgedMarkReads(loadSeq: number) {
  for (const [spaceId, ack] of markReadAckBySpace) {
    if (loadSeq > ack.loadSeq) {
      markReadAckBySpace.delete(spaceId);
      continue;
    }
    for (const channel of channelsInSpace(spaceId)) overlayAcknowledgedUnread(channel, ack.cursor);
  }
}

function applyAcknowledgedMarkUnreads(loadSeq: number) {
  for (const [spaceId, ack] of markUnreadAckBySpace) {
    if (loadSeq > ack.loadSeq) {
      markUnreadAckBySpace.delete(spaceId);
      continue;
    }
    overlayAcknowledgedMarkUnread(spaceId, ack.target);
  }
}

// What mark_chapter_space_unread_top_level wrote: the read cursor just before
// the target post, so that post is unread again (and a newer own post stays read).
function overlayAcknowledgedMarkUnread(spaceId: string, target: ChannelUnreadTarget) {
  const thread = channels.find((channel) => channel.id === target.thread);
  if (!thread) return;
  const cursor = new Date(target.at - 1).toISOString();
  for (const channel of channelsInSpace(spaceId)) {
    const known = channel.lastReadAt ? messageTimestamp(channel.lastReadAt) : null;
    if (known === null || known >= target.at) channel.lastReadAt = cursor;
  }
  if (thread.unread > 0) return;
  thread.unread = 1;
  const post = thread.messages.find((message) => !message.mine && !message.withheld && messageTimestamp(message.createdAt) === target.at);
  if (post) post.newDivider = true;
}

// Ledger 1687 (b): only a full window can leave a space's newest post by
// someone else unheld. One bounded read per such space, newest first, limit 1,
// apart from the window and its unread recount; until it answers (or if it
// fails) the space keeps what was known, and a space nobody else wrote in has
// no target.
function startQuietUnreadTargets(client: SupabaseClient, data: Awaited<ReturnType<typeof fetchWorkspace>>) {
  const read = ++quietUnreadRead;
  const present = new Set(channels.map((channel) => channel.id));
  quietUnreadTargets = new Map([...quietUnreadTargets].filter(([, target]) => present.has(target.thread)));
  if (!data.earlierBefore) {
    quietUnreadTargets = new Map();
    return;
  }
  const held = channelUnreadTargetPosts(channels);
  const threadsBySpace = new Map<string, string[]>();
  for (const thread of data.threads) {
    if (held.has(thread.space_id)) continue;
    threadsBySpace.set(thread.space_id, [...(threadsBySpace.get(thread.space_id) ?? []), thread.id]);
  }
  if (!threadsBySpace.size) {
    quietUnreadTargets = new Map();
    return;
  }
  const generation = sessionGeneration;
  void readQuietUnreadTargets(client, threadsBySpace, data.userID, data.blocks).then((found) => {
    if (generation !== sessionGeneration || read !== quietUnreadRead) return;
    quietUnreadTargets = found;
    emit();
  }, () => undefined);
}

async function readQuietUnreadTargets(
  client: SupabaseClient, threadsBySpace: ReadonlyMap<string, string[]>, userID: string | null, blocks: ChannelBlocks,
): Promise<Map<string, ChannelUnreadTarget>> {
  const found = new Map<string, ChannelUnreadTarget>();
  const shown = officeColumns ? shownChannelPostsFilter(blocks) : null;
  // Too many blocked people for a request line: a page is sorted out here.
  const sortHere = blocks.people.length > 0 && !shown;
  const readSpace = async ([space, threadIDs]: [string, string[]]) => {
    const rows = await withReadDeadline(selectByIdentifiers<Pick<PostRow, 'id' | 'thread_id' | 'author_id' | 'author_role' | 'written_in_office' | 'written_as_staff' | 'created_at' | 'removed_at'>>(threadIDs, async (batch) => {
      let query = client.from('chapter_thread_posts')
        .select(officeColumns ? POST_READ_COLUMNS_WITH_OFFICE : POST_READ_COLUMNS)
        .in('thread_id', batch)
        .is('deleted_at', null)
      .is('parent_post_id', null)
        .is('chapter_threads.chapter_spaces.archived_at', null)
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        // Two: a post beside a removed one at the same moment does turn unread.
        .limit(sortHere ? MAX_EARLIER_UNREAD : 2);
      // As the server counts: someone else's post, a deleted account's included.
      if (userID !== null) query = query.or(`author_id.is.null,author_id.neq.${JSON.stringify(userID)}`);
      if (shown) query = query.or(shown);
      const result = await query;
      return { ...result, data: result.data && readRows<Pick<PostRow, 'id' | 'thread_id' | 'author_id' | 'author_role' | 'written_in_office' | 'written_as_staff' | 'created_at' | 'removed_at'>>(result.data) };
    }));
    for (const row of rows) {
      if ((userID !== null && row.author_id === userID) || isHiddenChannelPost(row, blocks)) continue;
      const at = messageTimestamp(row.created_at);
      if (at === null) continue;
      const known = found.get(space);
      if (!known || at > known.at || (at === known.at && known.removed && !row.removed_at)) found.set(space, { thread: row.thread_id, at, ...(row.removed_at ? { removed: true } : {}) });
    }
  };
  const entries = [...threadsBySpace];
  for (let offset = 0; offset < entries.length; offset += EARLIER_UNREAD_CONCURRENCY) {
    await Promise.all(entries.slice(offset, offset + EARLIER_UNREAD_CONCURRENCY).map(readSpace));
  }
  return found;
}

function applyMarkReadFault(value: unknown, spaceId: string) {
  const classified = classifyMarkReadError(value);
  const diagnosis: ChannelLoadDiagnosis = { class: classified, op: 'mark_read', spaceId };
  markReadFaultBySpace.set(spaceId, diagnosis);
  recordChannelLoadDiagnosis(diagnosis);
  loadError = messageInboxCopy.en.markReadError;
  if (isMarkReadSpaceUnavailable(value)) evictSpace(spaceId);
  emit();
}

// The RPC stores database now() for the whole space and returns nothing. Every
// post this device already holds in that space predates that cursor, so the
// newest held post timestamp (a server value) bounds the overlay without
// trusting the device clock.
function markReadBoundary(spaceID: string): string {
  let latest = '';
  for (const channel of channelsInSpace(spaceID)) {
    for (const post of earlierUnreadByThread.get(channel.id)?.posts ?? []) {
      const at = post.created_at;
      if (!latest || Date.parse(at) > Date.parse(latest)) latest = at;
    }
    for (const message of channel.messages) {
      const at = message.createdAt;
      if (at && (!latest || Date.parse(at) > Date.parse(latest))) latest = at;
    }
  }
  return latest;
}

function applyMarkReadSuccess(id: string, cursor: string) {
  const spaceChannels = channelsInSpace(id);
  if (!spaceChannels.length) return;
  // Remember this load generation so an in-flight refresh can keep its
  // posts/reactions/polls without resurrecting the pre-mark unread count.
  // Posts newer than the boundary stay unread until a later load (or the
  // screen's next markRead) confirms them.
  markReadAckBySpace.set(id, { loadSeq: loadSequence, cursor });
  markUnreadAckBySpace.delete(id);
  for (const channel of spaceChannels) overlayAcknowledgedUnread(channel, cursor);
  markReadFaultBySpace.delete(id);
  const last = readLastChannelLoadDiagnosis();
  if (last?.op === 'mark_read' && last.spaceId === id) {
    resetChannelLoadDiagnosis();
  }
  if (!markReadFaultBySpace.size && loadError === messageInboxCopy.en.markReadError) {
    loadError = null;
  }
  emit();
}

async function load(): Promise<ChannelRefreshOutcome> {
  const sequence = ++loadSequence;
  const request = loadRequests.begin();
  const readStep = ++earlierStep;
  const client = getSupabaseClient();
  if (!client) {
    staffAccessOwed = false;
    recordChannelLoadDiagnosis({ class: 'unknown', op: 'load' });
    applyLoadFault('unknown', messageInboxCopy.en.channelError.unknown);
    emit();
    return { kind: 'failed', fault: 'unknown' };
  }
  status = channels.length ? 'ready' : 'loading';
  emit();
  try {
    const session = await withReadDeadline(client.auth.getSession());
    if (!request.isCurrent()) return { kind: 'superseded' };
    const userID = session.data.session?.user.id ?? null;
    const login = sessionIDFromAccessToken(session.data.session?.access_token ?? '') ?? undefined;
    const data = await withReadDeadline(fetchWorkspace(client, userID, login));
    if (!request.isCurrent()) return { kind: 'superseded' };
    staffAccessOwed = false;
    applyChannelBlocks(data.readBlocks, userID, login);
    retireEarlierUnread();
    assemble(data, readStep);
    applyAcknowledgedMarkReads(sequence);
    applyAcknowledgedMarkUnreads(sequence);
    startQuietUnreadTargets(client, data);
    if (consumers > 0) {
      const chapterIDs = new Set<string>();
      for (const space of data.spaces) if (space.chapter_id) chapterIDs.add(space.chapter_id);
      for (const thread of data.threads) if (thread.chapter_id) chapterIDs.add(thread.chapter_id);
      syncChapterTopics(client, chapterIDs);
    }
    status = 'ready';
    loadError = null;
    loadFault = null;
    readRefused = false;
    authoritativeReadRefused = false;
    if (data.pollDiagnosis) recordChannelLoadDiagnosis(data.pollDiagnosis);
    else resetChannelLoadDiagnosis();
    const before = data.earlierBefore;
    if (!before) clearSettledMarkReadFaults();
    // This count belongs to the published workspace. In-place message
    // updates retire stale body reads, without changing that workspace.
    const countRequest = before ? new AbortController() : null;
    earlierUnreadRequest = countRequest;
    earlierUnreadFailed = false;
    emit();
    if (before && countRequest && earlierUnreadRequest === countRequest) {
      void supplementEarlierUnread(client, data, before, sequence, countRequest);
    }
    return { kind: 'loaded' };
  } catch (error) {
    if (!request.isCurrent()) return { kind: 'superseded' };
    staffAccessOwed = false;
    // Preserve the authoritative decision separately from diagnostic classes:
    // a codeless 403 is a request fault, but still refuses this read. Transport
    // failures do not retire a draft or undo an earlier refusal.
    if (isReadRefusal(error) || (typeof error === 'object' && error !== null && 'error' in error && isReadRefusal(error.error))) {
      readRefused = true;
      retireEarlierUnread();
    }
    if (isAuthoritativeReadRefusal(error) || (typeof error === 'object' && error !== null && 'error' in error && isAuthoritativeReadRefusal(error.error))) authoritativeReadRefused = true;
    const classified = classifyChannelLoadError(error);
    recordChannelLoadDiagnosis({ class: classified, op: 'load' });
    if (classified === 'authorized-empty') {
      retireEarlierUnread();
      for (const channelID of historyRequests.keys()) retireHistoryReads(channelID);
      channels = [];
      earlierUnreadByThread.clear();
      spaceByChannel = new Map();
      earlierCursorByChannel = new Map();
      earlierPostByID = new Map();
      createdThreadBySpace = new Map();
      threadCreationBySpace.clear();
      activePoll = null;
      activePollSource = null;
      activePollChannelID = null;
      status = 'ready';
      loadError = null;
      loadFault = null;
      emit();
      return { kind: 'loaded' };
    }
    applyLoadFault(
      classified,
      channelLoadFailureNotice(messageInboxCopy.en, classified) ?? messageInboxCopy.en.channelError.unknown,
    );
    // The whole read failed, and with it the list that is owed.
    if (blocksOwed) blocksFailed = true;
    retryOwedBlocks();
    emit();
    return { kind: 'failed', fault: classified };
  }
}

function clearSettledMarkReadFaults() {
  // A write whose response was lost may still have committed. Wait until
  // the count is complete before treating its failure notice as stale.
  for (const spaceID of markReadFaultBySpace.keys()) {
    const entries = channelsInSpace(spaceID);
    if (entries.length && entries.every((entry) => entry.unread === 0)) markReadFaultBySpace.delete(spaceID);
  }
}

async function supplementEarlierUnread(
  client: SupabaseClient, data: Awaited<ReturnType<typeof fetchWorkspace>>, before: MessageHistoryCursor,
  sequence: number, controller: AbortController,
) {
  try {
    const unread = await withReadDeadline(loadEarlierUnread(client, data.threads, data.reads, data.userID, before, controller.signal, data.readBlocks.blocks, data.readBlocks.hasOfficeColumn));
    if (earlierUnreadRequest !== controller || controller.signal.aborted) return;
    channels = channels.map((channel) => {
      const counted = unread.get(channel.id);
      if (!counted) return channel;
      const space = spaceByChannel.get(channel.id);
      const ack = space === undefined ? undefined : markReadAckBySpace.get(space);
      const remaining = ack && ack.loadSeq >= sequence ? earlierUnreadAfter(counted, ack.cursor) : counted;
      if (!remaining.posts.length) return channel;
      earlierUnreadByThread.set(channel.id, remaining);
      // A block can land while this count is on its way, even if the next
      // read fails: the blocks known now decide.
      const visible = shownEarlierUnread(remaining, channel.chapterID);
      return { ...channel, unread: channel.unread + Math.min(visible, MAX_EARLIER_UNREAD),
        unreadCapped: Boolean(visible && remaining.more) || undefined };
    });
    clearSettledMarkReadFaults();
    emit();
  } catch {
    // The body window has already published. An optional count refused or
    // timed out; keep the usable channels and their window counts.
    if (earlierUnreadRequest === controller) {
      earlierUnreadFailed = true;
      emit();
    }
  } finally {
    controller.abort();
    if (earlierUnreadRequest === controller) earlierUnreadRequest = null;
  }
}

function scheduleRefresh() {
  if (refreshTimer) return;
  refreshTimer = setTimeout(() => {
    refreshTimer = null;
    void load();
  }, 400);
}

function startRealtime() {
  const client = getSupabaseClient();
  if (!client || realtime) return;
  // Insert-only stream (see 20260820150000 privacy review); RLS scopes each
  // payload to subscribers who can read the space. Any insert triggers a
  // debounced refetch, which also refreshes reactions and poll tallies.
  realtime = client
    .channel('chapter-thread-posts')
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'chapter_thread_posts' }, () => {
      scheduleRefresh();
    })
    .subscribe();
}

function syncChapterTopics(client: SupabaseClient, chapterIDs: ReadonlySet<string>) {
  if (typeof client.channel !== 'function') return;
  for (const [chapterId, leave] of chapterTopicLeaves) {
    if (!chapterIDs.has(chapterId)) {
      chapterTopicLeaves.delete(chapterId);
      try { void leave(); } catch { /* ignore */ }
    }
  }
  for (const chapterId of chapterIDs) {
    if (chapterTopicLeaves.has(chapterId)) continue;
    chapterTopicLeaves.set(chapterId, joinChapterTopic(client, chapterId, {
      channel_post_removed: (payload) => {
        if (payload && typeof payload.threadId === 'string') scheduleRefresh();
      },
    }));
  }
}

function stopChapterTopics() {
  for (const leave of chapterTopicLeaves.values()) {
    try { void leave(); } catch { /* ignore */ }
  }
  chapterTopicLeaves.clear();
}

function stopRealtime() {
  const client = getSupabaseClient();
  if (client && realtime) void client.removeChannel(realtime).catch(() => undefined);
  realtime = null;
  stopChapterTopics();
}

function clearAuthorizedCache(sameSession = false) {
  staffAccessOwed = false;
  staffAccessTaken.clear();
  // This module outlives the authenticated React tree. Invalidate any pending
  // load and purge every user-scoped row before another session can mount.
  invalidateLoads();
  retireEarlierUnread();
  for (const channelID of historyRequests.keys()) retireHistoryReads(channelID);
  windowReadStep = 0;
  sessionGeneration += 1;
  pendingReactions.clear();
  markReadRequestBySpace.clear();
  markReadAckBySpace.clear();
  markReadFaultBySpace.clear();
  markUnreadAckBySpace.clear();
  quietUnreadTargets = new Map();
  quietUnreadRead += 1;
  // Resume clears protected rows too. Only a still-current login can
  // retain office across that reset; recheck it inChapter after the read.
  // A list that names its sign-in is checked at the next read (inLogin).
  if (!sameSession && knownBlocks && !knownBlocks.blocks.login && !knownBlocks.blocks.loginCurrent?.()) {
    const { people, unblocked } = knownBlocks.blocks;
    knownBlocks.blocks = { people, official: [], ...(unblocked ? { unblocked } : {}) };
  }
  channelReaderID = null;
  channelBlocks = undefined;
  officeColumns = false;
  blocksOwed = false;
  blocksFailed = false;
  blocksRetries = 0;
  stopBlocksRetry();
  if (refreshTimer) clearTimeout(refreshTimer);
  refreshTimer = null;
  channels = [];
  earlierUnreadByThread.clear();
  spaceByChannel = new Map();
  earlierCursorByChannel = new Map();
  earlierPostByID = new Map();
  createdThreadBySpace = new Map();
  threadCreationBySpace.clear();
  activePoll = null;
  activePollSource = null;
  activePollChannelID = null;
  status = 'idle';
  loadError = null;
  loadFault = null;
  readRefused = false;
  authoritativeReadRefused = false;
  // A send/reaction/vote notice belongs to the session that raised it; the next
  // account must not inherit it.
  lastSendDiagnosis = null;
  lastSendErrorObj = null;
  clearActionFailure();
  resetChannelLoadDiagnosis();
  emit();
}

let lastSendDiagnosis: ChannelLoadDiagnosis | null = null;
let lastSendErrorObj: unknown = null;
// Each failed reaction or vote is retained under the action it belongs to:
// its kind, the chapter space it was attempted in, and its target (the poll for
// a vote, the message and reaction for a reaction). A success clears only the
// entry with the same key, so an unrelated reaction, or an action in another
// channel, cannot erase a vote that was never saved. Every attempt takes the
// next number and the latest attempt on a key wins, so an earlier completion
// cannot erase the newer failure the member has not seen yet.
type ActionOutcome = { attempt: number; spaceID: string | null; diagnosis: ChannelLoadDiagnosis | null };
const actionOutcomes = new Map<string, ActionOutcome>();
let actionSequence = 0;

function actionKey(op: 'reaction' | 'vote', spaceID: string | null, target: string): string {
  return JSON.stringify([op, spaceID, target]);
}

// Actions are scoped to the channel row, whichever id (thread or its space)
// the caller used to name it.
function channelScope(id: string): string {
  return resolveChannel(id)?.id ?? id;
}

type ChannelActionResult = { data?: unknown; error?: unknown };

// Whether the last send that failed was refused, or never left, so that its
// words are certainly not posted (leftWords.ts).
let lastSendUnsaved = false;
function sendUnsaved(error: unknown): boolean {
  const response = error as { error?: { code?: unknown } | null; status?: unknown } | null;
  return error === null || provesNothingSaved(response?.error ? { code: response.error.code, status: response.status } : error);
}

function rememberSendFailure(error: unknown): ChannelLoadDiagnosis {
  lastSendUnsaved = sendUnsaved(error);
  lastSendErrorObj = error;
  lastSendDiagnosis = recordChannelLoadDiagnosis({
    class: classifyChannelLoadError(error),
    op: 'send',
  });
  return lastSendDiagnosis;
}

/** Retain a failure under its action key unless a newer attempt on that key already settled. */
function rememberActionFailure(
  op: 'reaction' | 'vote',
  error: unknown,
  spaceID: string | null,
  target: string,
  attempt: number,
): boolean {
  const key = actionKey(op, spaceID, target);
  if ((actionOutcomes.get(key)?.attempt ?? 0) > attempt) return false;
  actionOutcomes.set(key, {
    attempt,
    spaceID,
    diagnosis: recordChannelLoadDiagnosis({
      // Both write RPCs raise 42501 for an absent caller or an unsatisfied MFA,
      // which the load classifier would report as an authorized-empty inbox.
      class: classifyChannelActionError(error),
      op,
    }),
  });
  return true;
}

/** A success clears only its own action's failure, and only if no newer attempt on it settled. */
function clearActionFailureOnSuccess(
  op: 'reaction' | 'vote',
  spaceID: string | null,
  target: string,
  attempt: number,
): boolean {
  const key = actionKey(op, spaceID, target);
  const retained = actionOutcomes.get(key);
  if ((retained?.attempt ?? 0) > attempt) return false;
  actionOutcomes.set(key, { attempt, spaceID, diagnosis: null });
  return Boolean(retained?.diagnosis);
}

function clearActionFailure() {
  actionOutcomes.clear();
}

/** The most recent retained failure, optionally only those attempted in `spaceID`. */
function latestActionFailure(spaceID?: string): ChannelLoadDiagnosis | null {
  let latest: ActionOutcome | null = null;
  for (const outcome of actionOutcomes.values()) {
    if (!outcome.diagnosis) continue;
    if (spaceID !== undefined && outcome.spaceID !== channelScope(spaceID)) continue;
    if (!latest || outcome.attempt > latest.attempt) latest = outcome;
  }
  return latest?.diagnosis ?? null;
}

export const liveChannelStore = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
  getVersion: () => version,
  status: () => status,
  /** Record #13572: 'pending' while the older unread posts are still being counted, 'failed' when that count did not arrive. */
  unreadHydration: (): UnreadHydration => (earlierUnreadRequest ? 'pending' : earlierUnreadFailed ? 'failed' : 'complete'),
  error: () => loadError,
  loadFault: () => loadFault,
  readRefused: () => readRefused,
  authoritativeReadRefused: () => authoritativeReadRefused,
  diagnosis: () => readLastChannelLoadDiagnosis(),
  markReadFault: (id: string) => {
    const channel = resolveChannel(id);
    const spaceID = channel ? spaceByChannel.get(channel.id) ?? id : id;
    return markReadFaultBySpace.get(spaceID) ?? null;
  },
  // Lifecycle: screens acquire on mount (authenticated mode only) and release
  // on unmount; realtime and cached data live while any consumer is mounted.
  acquire() {
    consumers += 1;
    if (consumers === 1) {
      void load();
      startRealtime();
    } else if (status === 'error') {
      void load();
    }
  },
  release() {
    consumers = Math.max(0, consumers - 1);
    if (consumers === 0) {
      stopRealtime();
      clearAuthorizedCache(true);
    }
  },
  /** `open`: the chapter on screen, null while none is known. `readList`: the server has another one open. */
  bindOpenChapter(open: () => string | null, readList: () => void): () => void {
    openChapter = open;
    readChapterList = readList;
    return () => { if (openChapter === open) { openChapter = () => null; readChapterList = () => undefined; } };
  },
  /** The chapter on screen changed: rows of the one before go at once. */
  openChapterPublished() {
    if (ofAnotherChapter(channels.map((channel) => channel.chapterID))) liveChannelStore.resetForSession();
  },
  resetForSession() {
    stopRealtime();
    clearAuthorizedCache();
    if (consumers > 0) {
      void load();
      startRealtime();
    }
  },
  async hydrateSource(threadID: string, postID: string, active: () => boolean = () => true): Promise<boolean> {
    const client = getSupabaseClient();
    if (!client) return false;
    const sequence = loadSequence;
    const current = () => active() && sequence === loadSequence;
    const unavailable = () => {
      if (current() && channels.some((row) => row.id === threadID)) {
        channels = channels.filter((row) => row.id !== threadID);
        spaceByChannel.delete(threadID);
        forgetEarlierHistory(threadID);
        emit();
      }
      return false;
    };
    const context: { data: unknown; error: unknown } = await client.rpc('get_connected_workflow_context', { p_kind: 'channel_post', p_id: postID });
    if (!current()) return false;
    if (context.error) throw context.error;
    const source = context.data as { available?: boolean; state?: string } | null;
    if (!source?.available || source.state === 'removed') return unavailable();
    const blocks = channelBlocks ?? NO_CHANNEL_BLOCKS;
    const [postResult, threadResult] = await Promise.all([
      client.from('chapter_thread_posts').select(`id,thread_id,author_id,parent_post_id,body,body_es,author_name,author_initials,author_role,created_at,removed_at,${officeColumns ? 'written_in_office,written_as_staff,' : ''}${POST_POLL_COLUMNS}`).eq('id', postID).eq('thread_id', threadID).is('deleted_at', null).maybeSingle<PostRow>(),
      client.from('chapter_threads').select('id,space_id,chapter_id,title,title_removed_at,status,kind,case_id,created_by').eq('id', threadID).maybeSingle<ThreadRow>(),
    ]);
    if (!current()) return false;
    if (postResult.error) throw postResult.error;
    if (threadResult.error) throw threadResult.error;
    if (!postResult.data || !threadResult.data) return unavailable();
    const spaceResult = await client.from('chapter_spaces').select('id,chapter_id,name,name_es,description,description_es,visibility')
      .eq('id', threadResult.data.space_id).is('archived_at', null).maybeSingle<SpaceRow>();
    if (!current()) return false;
    if (spaceResult.error) throw spaceResult.error;
    if (!spaceResult.data) return unavailable();
    const post = postResult.data as PostRow;
    const prior = channels.find((row) => row.id === threadID);
    const priorMessage = prior?.messages.find((row) => row.id === postID);
    const removed = Boolean(post.removed_at);
    const closedPolls = removed ? undefined : closedPollsForPost(post, spaceResult.data.id, priorMessage?.poll ? activePoll?.id : undefined);
    const read: ChannelMessage = {
      id: post.id, author: post.author_name || 'Coworker', ...(post.author_id ? { authorId: post.author_id } : {}), initials: post.author_initials || '·',
      ...(post.written_in_office !== undefined ? { writtenInOffice: post.written_in_office, writtenAsStaff: post.written_as_staff } : {}),
      role: post.author_role === 'president' ? 'CAMPAIGN CHAIR' : post.author_role === 'steward' ? 'COMMITTEE' : undefined,
      ...storedChannelPost({ body: post.body, bodyEs: post.body_es }, removed), createdAt: post.created_at, time: timeLabel(post.created_at), parentMessageID: post.parent_post_id,
      ...(post.removed_at ? { removedAt: post.removed_at } : {}),
      reactions: removed ? [] : priorMessage?.reactions,
      poll: removed ? undefined : priorMessage?.poll,
      closedPolls: closedPolls?.length ? closedPolls : undefined,
    };
    const space = spaceResult.data as SpaceRow;
    const title = threadResult.data.title?.trim();
    const chapterID = threadResult.data.chapter_id ?? space.chapter_id ?? prior?.chapterID;
    // It is there, in the other chapter: not loaded, with Try again, until the chapter on screen has changed.
    if (ofAnotherChapter([chapterID])) { readChapterList(); throw new Error('Another campaign is open on the account.'); }
    const exact = isHiddenChannelPost(post, inChapter(blocks, chapterID)) ? withholdChannelPost(read) : read;
    const landed: DemoChannel = {
      ...(prior ?? { unread: 0 }), id: threadID, name: title || space.name,
      nameEs: title && title !== space.name ? null : space.name_es,
      topic: space.description, topicEs: space.description_es, locked: space.visibility !== 'chapter', spaceID: space.id,
      ...(chapterID ? { chapterID } : {}),
      ...(threadResult.data.title_removed_at ? { titleRemovedAt: threadResult.data.title_removed_at } : {}),
      ...(threadResult.data.created_by ? { createdBy: threadResult.data.created_by } : {}),
      ...(threadResult.data.case_id || threadResult.data.kind === 'case' ? { caseThread: true } : {}),
      closed: threadResult.data.status !== 'open',
      messages: [...(prior?.messages ?? []).filter((row) => row.id !== postID), exact]
        .sort((a, b) => compareStamps(a.createdAt ?? '', b.createdAt ?? '') || compareCodeUnits(a.id, b.id)),
    };
    if (JSON.stringify(prior) !== JSON.stringify(landed)) {
      channels = [...channels.filter((row) => row.id !== threadID), landed];
      spaceByChannel.set(threadID, space.id);
      emit();
    }
    return true;
  },
  acceptConfirmedActions(channelID: string, messageID: string, reactions: string[]) {
    const message = shownPost(channelID, messageID);
    if (!message) return;
    invalidateLoads();
    message.reactions = reconcileOwnReactions(message.reactions ?? [], reactions).map((entry) => ({ ...entry, emoji: entry.glyph }));
    rememberConfirmedReaction(channelID, messageID, message);
    emit();
  },
  acceptConfirmedReply(channelID: string, post: PostRow) {
    const channel = resolveChannel(channelID);
    if (!channel || channel.messages.some((message) => message.id === post.id)) return;
    // Invalidate reads started before the write acknowledgement.
    invalidateLoads();
    channel.messages.push({ id: post.id, author: post.author_name, ...(post.author_id ? { authorId: post.author_id } : {}), initials: post.author_initials,
      time: timeLabel(post.created_at), createdAt: post.created_at, ...storedChannelPost({ body: post.body, bodyEs: post.body_es }, Boolean(post.removed_at)), parentMessageID: post.parent_post_id, mine: true });
    channel.messages.sort((a, b) => compareStamps(a.createdAt ?? '', b.createdAt ?? '') || compareCodeUnits(a.id, b.id));
    emit();
  },
  acceptConfirmedRemoval(channelID: string, result: { postId: string; body: string; bodyEs?: string | null; removedAt: string; title?: string; titleRemovedAt?: string | null }) {
    const channel = resolveChannel(channelID);
    if (!channel) return;
    invalidateLoads();
    const clearRemoved = <Message extends ChannelMessage>(message: Message): Message => ({
      ...storedChannelPost(message, true),
      removedAt: result.removedAt,
      reactions: [],
      mentionsMe: undefined,
      withheld: undefined,
      poll: undefined,
      closedPolls: undefined,
    });
    channel.messages = channel.messages.map((message) => (message.id === result.postId ? clearRemoved(message) : message));
    const earlier = earlierPostByID.get(result.postId);
    if (earlier && earlier.channelID === channel.id) {
      earlierPostByID.set(result.postId, { ...earlier, message: clearRemoved(earlier.message), step: ++earlierStep });
    }
    if (result.titleRemovedAt) {
      const nextTitle = result.title?.trim();
      channel.name = nextTitle || channel.spaceName || channel.name;
      channel.nameEs = nextTitle ? null : (channel.spaceNameEs ?? null);
      channel.titleRemovedAt = result.titleRemovedAt;
    }
    emit();
  },
  acceptConfirmedTitleRemoval(channelID: string, result: { title: string; titleRemovedAt: string }) {
    const channel = resolveChannel(channelID);
    if (!channel) return;
    invalidateLoads();
    const nextTitle = result.title.trim();
    channel.name = nextTitle || channel.spaceName || channel.name;
    channel.nameEs = nextTitle ? null : (channel.spaceNameEs ?? null);
    channel.titleRemovedAt = result.titleRemovedAt;
    emit();
  },
  refresh: () => load(),
  /**
   * #16739: the last staff role that opens the channels for staff has ended. They
   * leave at once with their posts, and everything is read again; one the person
   * was invited to by name comes back with that reading. No reading sent before counts.
   */
  staffAccessEnded() {
    if (staffAccessQueued) return;
    staffAccessOwed = false;
    invalidateLoads();
    const closed = channels.filter((row) => row.locked);
    for (const { id } of closed) {
      if (activePollChannelID === id || activePollChannelID === spaceByChannel.get(id)) { activePoll = null; activePollSource = null; activePollChannelID = null; }
      staffAccessTaken.add(id).add(spaceByChannel.get(id) ?? id);
      spaceByChannel.delete(id);
      earlierUnreadByThread.delete(id);
      forgetEarlierHistory(id);
    }
    readStaffAccess();
    if (closed.length) { channels = channels.filter((row) => !row.locked); emit(); }
  },
  /** #16739: a role that opens them is held again. */
  staffAccessBack: () => readStaffAccess(),
  /** Whether this channel left with a staff role and no reading has answered since: not known to be closed. */
  staffAccessAsks: (id: string): boolean => staffAccessOwed && staffAccessTaken.has(id),
  /** The reader blocked or unblocked somebody: what a mounted screen shows follows at once (#15989). */
  blocksChanged(blockedID: string | null = null, userID = channelReaderID,
    receipt?: { officialChapterID?: string; loginCurrent?: () => boolean; unblockedID?: string; login?: string; inDoubt?: boolean }) {
    if (channelReaderID && channelReaderID !== userID) return;
    if (receipt?.inDoubt) blockInDoubt = userID;
    // The server may have got the function since it last said it had none.
    if (channelBlocks === null) channelBlocks = undefined;
    if (blockedID && userID) applyBlockReceipt(blockedID, userID, true, receipt?.officialChapterID, receipt?.loginCurrent, receipt?.login);
    else if (receipt?.unblockedID && userID) applyBlockReceipt(receipt.unblockedID, userID, false, undefined, undefined, receipt.login);
    if (consumers === 0) return;
    blocksOwed = true;
    blocksRetries = 0;
    void load();
  },
  /** The reactions on a post shown from earlier history, as last read or confirmed. */
  earlierReactions: (messageID: string): ChannelReaction[] | undefined => earlierPostByID.get(messageID)?.message.reactions,
  /** Whether the list of blocked people was asked for, did not answer, and no whole one is known from before, or a block since may be missing in it. */
  blockedPeopleUnknown: (): boolean => (channelBlocks === undefined || channelBlocks?.unblocked !== undefined || blockInDoubt === channelReaderID) && blocksFailed && channelReaderID !== null,
  /** Whether a post an open screen still holds from earlier history is by somebody blocked now (#15989); undefined when the store holds no copy, or a removed one: its words never come back. */
  earlierWithheld: (messageID: string): boolean | undefined => {
    const earlier = earlierPostByID.get(messageID);
    return earlier && !earlier.message.removedAt ? Boolean(earlier.message.withheld) : undefined;
  },
  /** Where this thread's earlier posts start, or null when the window holds them all. */
  earlierCursor: (channelID: string): MessageHistoryCursor | null => {
    const channel = resolveChannel(channelID);
    return channel ? earlierCursorByChannel.get(channel.id) ?? null : null;
  },
  // BUG-UG-NATIVE-CHANNEL-HIDES-POSTS-PAST-NEWEST-1000-20261110: one
  // bounded page of the thread's posts strictly before `before`, oldest first,
  // with the next cursor when the page was full. It reads exactly what the
  // window reads (the member's own row access, the same thread, posts not
  // deleted, spaces not archived) and nothing that landed after a sign-out or
  // an account change.
  async earlierPosts(channelID: string, before: MessageHistoryCursor): Promise<{ messages: LiveChannelMessage[]; earlierCursor: MessageHistoryCursor | null }> {
    const channel = resolveChannel(channelID);
    const request = beginHistoryRead(channel?.id ?? channelID, before);
    try {
      const client = getSupabaseClient();
      if (!client || !channel || channel.id === spaceByChannel.get(channel.id)) throw new Error('Earlier messages did not load. Try again.');
      const readStep = request.step;
      const session = await client.auth.getSession();
      request.assertCurrent();
      const userID = session.data.session?.user.id ?? null;
      const blocks = inChapter(channelBlocks ?? NO_CHANNEL_BLOCKS, channel.chapterID);
      const result = await client.from('chapter_thread_posts')
        .select(officeColumns ? POST_COLUMNS_WITH_OFFICE : POST_COLUMNS)
        .eq('thread_id', channel.id)
        .is('deleted_at', null)
        .is('chapter_threads.chapter_spaces.archived_at', null)
        .or(beforePost(before))
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .limit(CHANNEL_HISTORY_PAGE);
      request.assertCurrent();
      if (result.error) throw result;
      const newestFirst = readRows<PostRow>(result.data).filter((post) => post.thread_id === channel.id);
      const reactions = await selectByIdentifiers<ReactionRow>(newestFirst.map((post) => post.id), (batch) => client.from('member_message_reactions')
        .select('channel_post_id,reaction,actor_id')
        .eq('source_kind', 'channel')
        .in('channel_post_id', batch));
      request.assertCurrent();
      const byPost = reactionsByPostID(reactions, userID);
      const oldest = newestFirst[newestFirst.length - 1];
      const messages = [...newestFirst].reverse().map((post) => postMessage(post, byPost.get(post.id), userID, channel.spaceID, blocks));
      // This page is the thread's posts strictly before `before` and, when it
      // is full, back to its oldest post: a remembered post in that range that
      // it no longer returns was removed or hidden, so it stops being a target.
      const returned = new Set(messages.map((message) => message.id));
      const inPage = (message: LiveChannelMessage) => (message.createdAt < before.createdAt || (message.createdAt === before.createdAt && message.id < before.id))
        && (newestFirst.length < CHANNEL_HISTORY_PAGE || !oldest || message.createdAt > oldest.created_at || (message.createdAt === oldest.created_at && message.id >= oldest.id));
      for (const [postID, entry] of earlierPostByID) {
        if (entry.channelID === channel.id && !returned.has(postID) && inPage(entry.message) && (entry.step ?? 0) <= readStep) earlierPostByID.delete(postID);
      }
      for (const message of messages) {
        const prior = earlierPostByID.get(message.id);
        const newerKnown = prior?.step !== undefined && prior.step > readStep;
        earlierPostByID.set(message.id, newerKnown && prior
          ? { channelID: channel.id, message: { ...message, reactions: prior.message.reactions }, step: prior.step }
          : { channelID: channel.id, message, step: readStep });
      }
      return {
        messages,
        earlierCursor: newestFirst.length >= CHANNEL_HISTORY_PAGE && oldest ? { createdAt: oldest.created_at, id: oldest.id } : null,
      };
    } catch (error) {
      request.assertCurrent();
      throw error;
    } finally {
      request.finish();
    }
  },
  // BUG-UG-MOBILE-CHANNEL-REPLIES-TARGET-THREAD-ID-AND-RESOLVED-THREAD-COMPOSE-20260926: a 42501 on a
  // reply send is not proof that the thread was resolved. reply_to_member_message
  // returns it through get_member_message_actions for a missing session, expired
  // MFA or lost read access, and for lost chapter access, so the screen asks for
  // the thread's current status before naming the closed thread. Only a fresh
  // status other than `open` answers true; a row hidden by lost access answers
  // false and keeps the generic notice. A closed reading also closes the row so
  // the composer leaves the screen.
  async threadClosed(channelID: string): Promise<boolean> {
    const client = getSupabaseClient();
    const channel = resolveChannel(channelID);
    if (!client || !channel || (spaceByChannel.get(channel.id) ?? channel.id) === channel.id) return false;
    const result = await client.from('chapter_threads').select('id,status').in('id', [channel.id]);
    if (result.error || !Array.isArray(result.data)) return false;
    const row = (result.data as { id: string; status?: string | null }[]).find((entry) => entry.id === channel.id);
    const closed = Boolean(row && row.status != null && row.status !== 'open');
    if (closed && !channel.closed) { channel.closed = true; emit(); }
    return closed;
  },
  channels: () => channels,
  channel: (id: string) => resolveChannel(id),
  poll: (): ChannelPoll | null => activePoll,
  featuredPollID(channelID: string, postID: string): string | null {
    // The featured poll can outlast the workspace's recent-post window.
    // Resolve it from the current poll and its authorized parent, since the
    // post might come from an earlier page or a direct link.
    const source = activePollSource;
    if (readRefused || !source || source.post_id !== postID) return null;
    const channel = resolveChannel(channelID);
    return channel?.spaceID === source.space_id && shownPost(channelID, postID) ? source.id : null;
  },
  async closedPollTally(channelID: string, postID: string, pollID: string): Promise<ChannelPoll> {
    const generation = sessionGeneration;
    const current = () => generation === sessionGeneration && !readRefused
      && shownPost(channelID, postID)?.closedPolls?.some((poll) => poll.id === pollID);
    const client = getSupabaseClient();
    if (!client || !current()) throw new Error('Channel poll unavailable');
    const result: { data: unknown; error: unknown } = await withReadDeadline(
      Promise.resolve(client.rpc('get_channel_poll_tally', { p_poll_id: pollID })),
    );
    if (result.error) throw result;
    const tally = result.data as Tally | null;
    if (!current() || tally?.poll_id !== pollID || !channelPollIsClosed({ closesAt: tally.closes_at })) {
      throw new Error('Channel poll unavailable');
    }
    return pollFromTally(tally);
  },
  pollTotal: () => (activePoll ? activePoll.options.some((option) => option.votes === null)
    ? null : activePoll.options.reduce((sum, option) => sum + (option.votes ?? 0), 0) : 0),
  /**
   * Resolves true once the space's cursor is written and applied, false when
   * the write was refused or failed (record #13572: the outcome, not a later
   * fault lookup, which an evicted space can no longer answer).
   */
  markRead(writer: MobileSessionWriter, channelID: string, options?: MarkReadOptions): Promise<boolean> {
    const channel = liveChannelStore.channel(channelID);
    // An explicit answer either way (#13728): a channel the store
    // cannot find is not marked; one with nothing unread is already read.
    // A person's own Mark as read (Catch up) takes a zero as read only once
    // the older unread posts are counted: while that count is on its way or
    // failed, a zero may hide unread posts older than the window, so the
    // cursor is written (#13728 third final). Opening a channel keeps the
    // shortcut, since it marks again on every change of the channel.
    if (!channel) return Promise.resolve(false);
    if (channel.unread === 0 && (!options?.explicit || liveChannelStore.unreadHydration() === 'complete')) return Promise.resolve(true);
    // The read cursor is per space: reading one thread stamps its whole space.
    const id = spaceByChannel.get(channel.id) ?? channel.id;
    const generation = sessionGeneration;
    const boundary = markReadBoundary(id);
    const request = (markReadRequestBySpace.get(id) ?? 0) + 1;
    markReadRequestBySpace.set(id, request);
    return writer.client().then((client) => client.rpc('mark_chapter_space_read', { p_space_id: id }))
      .then((result: { data: unknown; error: unknown }) => {
        if (generation !== sessionGeneration) return false;
        if (markReadRequestBySpace.get(id) !== request) return false;
        if (result.error) {
          applyMarkReadFault(result, id);
          return false;
        }
        applyMarkReadSuccess(id, boundary);
        return true;
      }, (error: unknown) => {
        if (generation !== sessionGeneration) return false;
        if (markReadRequestBySpace.get(id) !== request) return false;
        applyMarkReadFault(error, id);
        return false;
      });
  },
  /**
   * The channel threads where Mark as unread lands, one per space: the thread
   * holding the space's newest post by someone else, from the window or, for
   * a quiet space, from its own read (ledger 1687 (b)).
   */
  markUnreadTargets: (): ReadonlySet<string> => channelUnreadTargets(channels, quietUnreadTargets),
  /**
   * Mark a channel unread (record #13572): the person's own
   * read cursor for the space moves to just before its newest top-level post by
   * someone else. This phone counts top-level posts only and reads replies in
   * Threads (#13574), so it uses mark_chapter_space_unread_top_level; the
   * every-post mark_chapter_space_unread stays for older installed apps.
   * Resolves true once the write lands, false when it was refused or
   * failed (which changes nothing here) or the space has nothing to mark.
   * A landed write shows at once and holds until a reading after it, even if
   * the reading that follows fails (ledger 1687 (a)).
   */
  markUnread(writer: MobileSessionWriter, channelID: string): Promise<boolean> {
    const channel = liveChannelStore.channel(channelID);
    if (!channel) return Promise.resolve(false);
    const id = spaceByChannel.get(channel.id) ?? channel.id;
    const target = channelUnreadTargetPosts(channels, quietUnreadTargets).get(channel.spaceID ?? `channel:${channel.id}`);
    if (!target || target.removed) return Promise.resolve(false);
    const generation = sessionGeneration;
    // A Mark as read still on its way for this space no longer decides it.
    const request = (markReadRequestBySpace.get(id) ?? 0) + 1;
    markReadRequestBySpace.set(id, request);
    return writer.client().then((client) => client.rpc('mark_chapter_space_unread_top_level', { p_space_id: id }))
      .then(async (result: { data: unknown; error: unknown }) => {
        if (generation !== sessionGeneration || markReadRequestBySpace.get(id) !== request) return false;
        if (result.error) {
          // The same refusal as Mark as read: a space the person may no longer read leaves the store.
          if (isMarkReadSpaceUnavailable(result)) { evictSpace(id); emit(); }
          return false;
        }
        // The landed write shows now and outlasts a reading that began before
        // it or fails; the fresh reading below replaces it with the server's.
        markReadAckBySpace.delete(id);
        markUnreadAckBySpace.set(id, { loadSeq: loadSequence, target });
        overlayAcknowledgedMarkUnread(id, target);
        emit();
        await load();
        return true;
      }, () => false);
  },
  reactionPending(messageID: string, kind?: string) {
    return kind ? pendingReactions.has(JSON.stringify([messageID, kind]))
      : [...pendingReactions.keys()].some((key) => JSON.parse(key)[0] === messageID);
  },
  toggleReaction(writer: MobileSessionWriter, channelID: string, messageID: string, kind: string) {
    const reactionChannel = liveChannelStore.channel(channelID);
    const message = shownPost(channelID, messageID);
    if (!isMessageReactionKind(kind) || !reactionChannel || !message) return;
    const scope = reactionChannel.id;
    const target = JSON.stringify([messageID, kind]);
    if (pendingReactions.has(target)) return;
    const generation = sessionGeneration;
    const attempt = ++actionSequence;
    pendingReactions.set(target, attempt);
    emit();
    return writer.client().then((client) => client.rpc('toggle_member_message_reaction', { p_source_kind: 'channel', p_message_id: messageID, p_reaction: kind }))
      .then((result: ChannelActionResult) => {
        if (generation !== sessionGeneration) return;
        pendingReactions.delete(target);
        if (result.error) {
          rememberActionFailure('reaction', result, scope, target, attempt);
          emit(); scheduleRefresh(); return;
        }
        const confirmed = result.data && typeof result.data === 'object' && 'reacted' in result.data
          ? (result.data as { reacted: unknown }).reacted : null;
        // Unknown response shapes are not confirmations. Re-read authoritative
        // rows; never animate a guessed count after an unconfirmed mutation.
        if (typeof confirmed !== 'boolean') { emit(); scheduleRefresh(); return; }
        const current = shownPost(channelID, messageID);
        if (!current) { emit(); return; }
        invalidateLoads();
        const list = current.reactions ?? (current.reactions = []);
        const reaction = list.find((entry) => entry.kind === kind);
        const count = Math.max(0, (reaction?.count ?? 0) - (reaction?.mine ? 1 : 0) + (confirmed ? 1 : 0));
        current.reactions = list.filter((entry) => entry.kind !== kind);
        if (count) current.reactions.push({ kind, emoji: MESSAGE_REACTION_GLYPHS[kind] ?? '•', count, mine: confirmed });
        rememberConfirmedReaction(channelID, messageID, current);
        clearActionFailureOnSuccess('reaction', scope, target, attempt);
        emit();
      }, (error: unknown) => {
        if (generation !== sessionGeneration) return;
        pendingReactions.delete(target);
        rememberActionFailure('reaction', error, scope, target, attempt);
        emit(); scheduleRefresh();
      });
  },
  vote(writer: MobileSessionWriter, index: number) {
    if (!activePoll || channelPollIsClosed(activePoll)) return;
    const clearing = activePoll.mine === index;
    const optionID = clearing ? null : activePoll.optionIDs[index];
    if (!clearing && !optionID) return;
    // A vote completion is invalidated by a session reset or by the open poll
    // being replaced — not by an unrelated workspace refresh. Guarding on
    // `loadSequence` dropped the rejection whenever a realtime insert or a
    // scheduled refresh landed first, which is the silent vote this change
    // exists to end.
    const generation = sessionGeneration;
    const pollID = activePoll.id;
    const spaceID = activePollChannelID;
    const attempt = ++actionSequence;
    const stale = () => generation !== sessionGeneration || activePoll?.id !== pollID;
    return writer.client().then((client) => client.rpc('cast_channel_poll_vote', { p_poll_id: pollID, p_option_id: optionID }))
      .then((result: ChannelActionResult) => {
        if (stale()) return;
        if (!result.error && result.data) {
          clearActionFailureOnSuccess('vote', spaceID, pollID, attempt);
          applyTally(result.data as Tally);
        } else {
          if (rememberActionFailure('vote', result, spaceID, pollID, attempt)) emit();
          scheduleRefresh();
        }
      }, (error: unknown) => {
        if (stale()) return;
        if (rememberActionFailure('vote', error, spaceID, pollID, attempt)) emit();
        scheduleRefresh();
      });
  },
  // rowIDs names the new post, and the thread it may have to start, so sending
  // again after a lost answer finds the first ones (src/lib/keyedInsert.js).
  async send(writer: MobileSessionWriter, channelID: string, body: string, author: string, initials: string, mentionIDs: readonly string[] = [], rowIDs?: ChannelRowIDs): Promise<boolean> {
    return (await liveChannelStore.sendOutcome(writer, channelID, body, author, initials, mentionIDs, rowIDs)).acknowledged;
  },
  async sendOutcome(writer: MobileSessionWriter, channelID: string, body: string, _author: string, _initials: string, mentionIDs: readonly string[] = [], rowIDs?: ChannelRowIDs): Promise<MobileWriteAcknowledgement<PostRow> | { acknowledged: false; continuationCurrent: boolean }> {
    // Author identity is stamped server-side; the caller-provided display
    // strings are demo-store interface compatibility only.
    const clean = body.trim();
    lastSendUnsaved = false;
    lastSendErrorObj = null;
    // The post goes into the thread this row is. A space id naming several
    // threads resolves to no row, so a send can never fall back to the
    // space's oldest thread.
    const channel = resolveChannel(channelID);
    const spaceID = channel ? spaceByChannel.get(channel.id) : undefined;
    if (!clean || !channel || !spaceID) {
      rememberSendFailure(null);
      emit();
      return { acknowledged: false, continuationCurrent: await writer.isCurrent() };
    }
    const sequence = loadSequence;
    let accepted: MobileWriteAcknowledgement<PostRow> | null = null;
    try {
      const client = await writer.client();
      let target = channel.id !== spaceID ? channel.id : createdThreadBySpace.get(spaceID);
      if (!target) {
        let pending = threadCreationBySpace.get(spaceID);
        if (!pending) {
          pending = (async () => {
            const created = await insertOnce(rowIDs?.thread, (threadID) => client.from('chapter_threads')
              // The first post must not rename its space after a refresh.
              .insert({ ...(threadID ? { id: threadID } : {}), space_id: spaceID, title: channel.name, kind: 'topic' })
              .select('id')
              .single(), (threadID) => client.from('chapter_threads').select('id,space_id,created_by').eq('id', threadID).maybeSingle(), { space_id: spaceID, created_by: writer.userId });
            if (created.error) throw created;
            return (created.data as { id: string }).id;
          })();
          threadCreationBySpace.set(spaceID, pending);
        }
        try {
          target = await pending;
        } finally {
          if (threadCreationBySpace.get(spaceID) === pending) threadCreationBySpace.delete(spaceID);
        }
        const current = await writer.isCurrent();
        if (!current) return { acknowledged: false, continuationCurrent: false };
        // A same-person refresh may retire the cache while the thread is
        // accepted. Finish this bound operation, but never repopulate the
        // retired cache (nor treat creating a thread alone as a sent post).
        if (sequence === loadSequence) createdThreadBySpace.set(spaceID, target);
      }
      // Structured mentions are a request: the database keeps only people who
      // can read this channel, and none while the organization switch is off.
      // Thread creation can outlast the token checked above. Recheck the same
      // composing person and use that read's token for the post itself.
      const postClient = await writer.client();
      const columns = 'id,thread_id,author_id,body,body_es,author_name,author_initials,author_role,created_at,parent_post_id';
      const inserted = await insertOnce(rowIDs?.post, (id) => postClient.from('chapter_thread_posts')
        .insert({ ...(id ? { id } : {}), thread_id: target, body: clean, ...(mentionIDs.length > 0 ? { mentioned_user_ids: [...mentionIDs] } : {}) })
        .select(columns)
        .single(), (id) => postClient.from('chapter_thread_posts').select(`${columns},removed_at`).eq('id', id).maybeSingle(),
        { thread_id: target, body: clean, author_id: writer.userId });
      if (inserted.error) throw inserted;
      const post = inserted.data as PostRow | null;
      if (!post?.id) throw new Error('The channel post was not confirmed');
      const outcome = await writer.acknowledged(post);
      accepted = outcome;
      // Retirement prevents cache continuation, never acknowledgement.
      if (sequence !== loadSequence || !outcome.continuationCurrent) return { ...outcome, continuationCurrent: false };
      if (!channel.messages.some((entry) => entry.id === post.id)) {
        channel.messages.push({
          id: post.id,
          author: post.author_name || 'You',
          ...(post.author_id ? { authorId: post.author_id } : {}),
          initials: post.author_initials || '·',
          role: post.author_role === 'president' ? 'CAMPAIGN CHAIR' : post.author_role === 'steward' ? 'COMMITTEE' : undefined,
          time: timeLabel(post.created_at),
          createdAt: post.created_at,
          ...storedChannelPost({ body: post.body, bodyEs: post.body_es }, Boolean(post.removed_at)),
          ...(post.removed_at ? { removedAt: post.removed_at } : {}),
          mine: true,
        });
      }
      lastSendDiagnosis = null;
      lastSendErrorObj = null;
      emit();
      return outcome;
    } catch (error: unknown) {
      if (accepted) return { ...accepted, continuationCurrent: false };
      // Before the checks below: the channel can be read again while a send is on
      // its way, and the screen still has to know how this one went out.
      lastSendUnsaved = sendUnsaved(error);
      lastSendErrorObj = error;
      const proof = await writer.check();
      // The check can renew this person's session, which resets the store.
      if (proof !== 'changed') lastSendErrorObj = error;
      if (sequence !== loadSequence || proof === 'changed') return { acknowledged: false, continuationCurrent: false };
      rememberSendFailure(error);
      emit();
      scheduleRefresh();
      return { acknowledged: false, continuationCurrent: proof === 'current' };
    }
  },
  sendUnsaved: () => lastSendUnsaved,
  lastSendError: () => lastSendErrorObj,
  sendDiagnosis() {
    if (status === 'idle') {
      lastSendDiagnosis = null;
      clearActionFailure();
    }
    return lastSendDiagnosis;
  },
  // `spaceID` is the channel asking. A notice belongs to the channel the action
  // was attempted in; every other route reads null.
  actionDiagnosis(spaceID?: string) {
    if (status === 'idle') {
      lastSendDiagnosis = null;
      clearActionFailure();
    }
    return latestActionFailure(spaceID);
  },
};
