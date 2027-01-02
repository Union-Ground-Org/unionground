import type { Session } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { query, rpc, getUser, filters, rows } = vi.hoisted(() => ({
  query: vi.fn(), rpc: vi.fn(), getUser: vi.fn(), filters: [] as unknown[][],
  rows: {} as Record<string, { data?: unknown; count?: number | null; error?: unknown }>,
}));
const widget = vi.hoisted(() => ({ resetAsync: vi.fn(), publishAsync: vi.fn() }));
vi.mock('../../modules/home-widgets/src/HomeWidgetsModule', () => ({ default: widget }));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'nonce' }));
vi.mock('./supabase', () => ({
  getSupabaseClient: () => ({ auth: { getUser } }),
  createCapturedSessionRpcClient: () => ({ from: query, rpc }),
}));
import { readHomeWidgetSnapshot } from './homeWidgets';

it('preserves the worker’s home widget across demo startup, refresh, and sign-out', async () => {
  vi.resetModules();
  const { settleDeviceStoreSpace } = await import('../lib/deviceStoreSpace');
  settleDeviceStoreSpace(true);
  const { homeWidgets, purgeHomeWidgets, suspendHomeWidgets } = await import('./homeWidgets');
  const previous = { today: 4, unread: 7 };
  let stored = previous;
  widget.resetAsync.mockImplementation(async () => { stored = { today: 0, unread: 0 }; });
  widget.publishAsync.mockImplementation(async (_generation: string, today: number, unread: number) => {
    stored = { today, unread };
  });

  suspendHomeWidgets();
  await homeWidgets.setScope(scope);
  await homeWidgets.enable(scope);
  await homeWidgets.refresh(scope, async () => {
    const now = Date.now();
    return { today: 1, unread: 2, updatedAt: now, expiresAt: now + 30_000 };
  });
  purgeHomeWidgets();
  await homeWidgets.disable();

  expect(stored).toBe(previous);
  expect(widget.resetAsync).not.toHaveBeenCalled();
  expect(widget.publishAsync).not.toHaveBeenCalled();
});

const scope = { userID: 'user-a', sessionID: 'session-a', organizationID: 'org-a', chapterID: 'chapter-a' };
const session = { user: { id: 'user-a' }, access_token: 'captured-token' } as Session;
const memberships = [{ chapterId: 'chapter-a', organizationId: 'org-a', selected: true }];
const groupTimeZones = { released: false };
type Row = Record<string, unknown>;
// A small PostgREST stand-in: equality, null, greater-than, `or` and
// inner-embed filters are applied to `rows[table].data` with SQL's null rule
// (null is never equal and never not equal), `count` is exact over the
// filtered rows, and a response body never carries more than MAX_ROWS rows,
// like the server's max_rows cap.
const MAX_ROWS = 1_000;
const field = (row: Row, column: string) => column.split('.').reduce<unknown>((value, key) => (value as Row | undefined)?.[key], row);
function evaluate(table: string, steps: unknown[][]) {
  const row = rows[table];
  if (!row || row.error || !Array.isArray(row.data)) return { ...row, count: row?.count ?? null };
  const select = steps.find((step) => step[0] === 'select') ?? [];
  const head = (select[2] as { head?: boolean } | undefined)?.head === true;
  const embed = /(\w+)!inner/.exec(String(select[1] ?? ''))?.[1];
  let data = (row.data as Row[]).map((item) => {
    if (embed && table === 'chapter_threads') return { ...item, [embed]: postsOf(item.id) };
    if (embed && table === 'chapter_task_assignments' && embed === 'chapter_tasks') {
      const task = (rows.chapter_tasks?.data as Row[] | undefined)?.find((candidate) => candidate.id === item.task_id);
      return { ...item, [embed]: task ? [task] : [] };
    }
    return item;
  });
  const known = (value: unknown) => value !== null && value !== undefined;
  const clause = (item: Row, column: string, operator: string, value: unknown) => operator === 'eq' ? known(item[column]) && item[column] === value
    : operator === 'neq' ? known(item[column]) && item[column] !== value
      : operator === 'is' ? (item[column] ?? null) === value
        : operator === 'gt' ? Date.parse(String(item[column])) > Date.parse(String(value)) : true;
  for (const [name, column, value] of steps) {
    if (name === 'or') {
      // `.or('a.is.null,a.neq.x', { referencedTable })`: any clause matches.
      const parts = String(column).split(',').map((part): [string, string, string | null] => { const [key = '', operator = '', ...rest] = part.split('.'); const raw = rest.join('.'); return [key, operator, raw === 'null' ? null : raw]; });
      const test = (item: Row) => parts.some(([key, operator, raw]) => clause(item, key, operator, raw));
      const parent = (value as { referencedTable?: string } | undefined)?.referencedTable;
      data = parent ? data.map((item) => ({ ...item, [parent]: (item[parent] as Row[]).filter(test) })) : data.filter(test);
      continue;
    }
    const path = String(column);
    const [parent, child] = path.includes('.') ? path.split('.') : [null, path];
    const test = (item: Row) => clause(item, child!, String(name), value);
    if (name === 'in') {
      const allowed = Array.isArray(value) ? value : [];
      data = data.filter((item) => allowed.includes(item[column as string]));
      continue;
    }
    if (!['eq', 'neq', 'is', 'gt'].includes(String(name))) continue;
    data = parent
      ? data.map((item) => ({ ...item, [parent]: (item[parent] as Row[]).filter(test) }))
      : data.filter(test);
  }
  if (embed) data = data.filter((item) => (item[embed] as Row[]).length > 0);
  const limit = steps.find((step) => step[0] === 'limit')?.[1] as number | undefined;
  const body = head ? null : data.slice(0, Math.min(limit ?? MAX_ROWS, MAX_ROWS));
  return { data: body, count: row.count !== undefined ? row.count : data.length, error: null };
}
const postsOf = (threadID: unknown) => ((rows.chapter_thread_posts?.data ?? []) as Row[]).filter((post) => post.thread_id === threadID);
const post = (thread: string, created: string, deleted: string | null = null, author: string | null = 'member-b') => ({ thread_id: thread, chapter_id: 'chapter-a', created_at: created, deleted_at: deleted, author_id: author });
const localDay = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());
beforeEach(() => {
  vi.clearAllMocks();
  filters.length = 0;
  for (const key of Object.keys(rows)) delete rows[key];
  getUser.mockResolvedValue({ data: { user: { id: 'user-a' } }, error: null });
  rpc.mockImplementation(async (name: string) => name === 'get_group_time_zones'
    ? { data: groupTimeZones, error: null }
    : { data: memberships, error: null });
  Object.assign(rows, {
    chapter_tasks: { data: [
      { id: 'own-task-a', chapter_id: 'chapter-a', due_date: localDay(), status: 'to_do', assignee_id: 'user-a' },
      { id: 'own-task-b', chapter_id: 'chapter-a', due_date: localDay(), status: 'in_progress', assignee_id: 'user-a' },
    ] },
    chapter_task_assignments: { data: [] },
    member_conversations: { data: [{ id: 'own', user_id: 'user-a', organization_id: 'org-a' }] },
    member_conversation_summaries: { data: [{ conversation_id: 'own', unread_count: 3 }, { conversation_id: 'foreign', unread_count: 99 }] },
    chapter_spaces: { data: [{ id: 'space-a', chapter_id: 'chapter-a', archived_at: null }] },
    chapter_threads: { data: [{ id: 'thread-a', space_id: 'space-a', chapter_id: 'chapter-a' }, { id: 'thread-b', space_id: 'space-a', chapter_id: 'chapter-a' }, { id: 'foreign-thread', space_id: 'foreign-space', chapter_id: 'chapter-a' }] },
    chapter_space_reads: { data: [] },
    chapter_thread_posts: { data: [post('thread-a', '2026-10-29T12:00:00-04:00'), post('thread-b', '2026-10-29T12:00:00-04:00'), post('foreign-thread', '2026-10-29T12:00:00-04:00')] },
  });
  query.mockImplementation((table: string) => {
    const steps: unknown[][] = [];
    const chain: Record<string, unknown> = {};
    for (const name of ['select', 'eq', 'neq', 'is', 'gt', 'in', 'or', 'limit']) chain[name] = (...args: unknown[]) => { filters.push([table, name, ...args]); steps.push([name, ...args]); return chain; };
    chain.then = (resolve: (value: unknown) => unknown) => Promise.resolve(evaluate(table, steps)).then(resolve);
    return chain;
  });
});
describe('fresh captured-session widget reads', () => {
  afterEach(() => vi.useRealTimers());
  it('minimizes authorized due-today and unread inbox counts, ignoring foreign rows', async () => {
    const result = await readHomeWidgetSnapshot(session, scope);
    expect(result).toMatchObject({ today: 2, unread: 3 });
    expect(Object.keys(result).sort()).toEqual(['expiresAt', 'today', 'unread', 'updatedAt']);
    expect(getUser).toHaveBeenCalledWith('captured-token');
    expect(rpc).toHaveBeenCalledTimes(4);
    expect(filters).toContainEqual(['member_conversations', 'eq', 'organization_id', 'org-a']);
    expect(filters).toContainEqual(['chapter_tasks', 'eq', 'chapter_id', 'chapter-a']);
    for (const filter of filters.filter((row) => row[1] === 'select')) {
      expect(filter[2]).not.toMatch(/title|body|name|attachment|access_token|refresh_token/);
    }
  });
  it('counts only the worker’s primary and co-assigned tasks due today', async () => {
    const day = localDay();
    rows.chapter_tasks = { data: [
      { id: 'primary', chapter_id: 'chapter-a', due_date: day, status: 'to_do', assignee_id: 'user-a' },
      { id: 'co-assigned', chapter_id: 'chapter-a', due_date: day, status: 'in_progress', assignee_id: 'other' },
      { id: 'chapter-only', chapter_id: 'chapter-a', due_date: day, status: 'to_do', assignee_id: 'other' },
    ] };
    rows.chapter_task_assignments = { data: [{ task_id: 'co-assigned', assignee_id: 'user-a', chapter_id: 'chapter-a' }] };
    await expect(readHomeWidgetSnapshot(session, scope)).resolves.toMatchObject({ today: 2 });
    expect(filters).toContainEqual(['chapter_task_assignments', 'eq', 'assignee_id', 'user-a']);
    expect(filters).toContainEqual(['chapter_task_assignments', 'select', 'task_id,chapter_tasks!inner(id,due_date,status)', { count: 'exact' }]);
    expect(filters).toContainEqual(['chapter_task_assignments', 'eq', 'chapter_tasks.due_date', day]);
    expect(filters).toContainEqual(['chapter_task_assignments', 'neq', 'chapter_tasks.status', 'done']);
    expect(filters).toContainEqual(['chapter_tasks', 'in', 'id', ['co-assigned']]);
  });
  it('uses the selected campaign timezone for both Today and its expiry', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-29T07:59:00Z'));
    rpc.mockImplementation(async (name: string) => name === 'get_group_time_zones'
      ? { data: { released: true, chapters: [{ chapterId: 'chapter-a', timeZone: 'America/Los_Angeles' }] }, error: null }
      : { data: memberships, error: null });
    rows.chapter_tasks = { data: [{ id: 'chapter-task', chapter_id: 'chapter-a', due_date: '2026-11-28', status: 'to_do', assignee_id: 'user-a' }] };
    rows.chapter_task_assignments = { data: [{ task_id: 'chapter-task', assignee_id: 'user-a', chapter_id: 'chapter-a' }] };
    await expect(readHomeWidgetSnapshot(session, scope)).resolves.toMatchObject({
      today: 1, expiresAt: Date.parse('2026-11-29T08:00:00Z'),
    });
    expect(filters).toContainEqual(['chapter_tasks', 'eq', 'due_date', '2026-11-28']);
    expect(filters).toContainEqual(['chapter_task_assignments', 'eq', 'chapter_tasks.due_date', '2026-11-28']);
    vi.advanceTimersByTime(60_000);
    await expect(readHomeWidgetSnapshot(session, scope)).resolves.toMatchObject({
      today: 0, expiresAt: Date.parse('2026-11-29T08:05:00Z'),
    });
  });
  it('expires at New York midnight while group clocks are held', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-01T03:59:59Z'));
    await expect(readHomeWidgetSnapshot(session, scope)).resolves.toMatchObject({
      expiresAt: Date.parse('2026-07-01T04:00:00Z'),
    });
    expect(filters).toContainEqual(['chapter_tasks', 'eq', 'due_date', '2026-06-30']);
  });
  it('rejects a read that finishes on the next campaign day', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-01T03:59:59Z'));
    getUser.mockImplementationOnce(async () => {
      vi.advanceTimersByTime(1_000);
      return { data: { user: { id: scope.userID } }, error: null };
    });
    await expect(readHomeWidgetSnapshot(session, scope)).rejects.toThrow('Widget counts unavailable.');
  });
  it('keeps due-today co-assigned work visible past 1,000 historical assignments', async () => {
    const day = localDay();
    rows.chapter_tasks = { data: [{ id: 'co-assigned-today', chapter_id: 'chapter-a', due_date: day, status: 'in_progress', assignee_id: 'other' }] };
    rows.chapter_task_assignments = { data: [
      ...Array.from({ length: 1_001 }, (_, index) => ({ task_id: `old-${index}`, assignee_id: 'user-a', chapter_id: 'chapter-a' })),
      { task_id: 'co-assigned-today', assignee_id: 'user-a', chapter_id: 'chapter-a' },
    ] };
    await expect(readHomeWidgetSnapshot(session, scope)).resolves.toMatchObject({ today: 1 });
    expect(filters).toContainEqual(['chapter_task_assignments', 'eq', 'chapter_tasks.due_date', day]);
    expect(filters).toContainEqual(['chapter_task_assignments', 'neq', 'chapter_tasks.status', 'done']);
  });
  it('rejects another account before any protected read', async () => {
    getUser.mockResolvedValue({ data: { user: { id: 'other' } }, error: null });
    await expect(readHomeWidgetSnapshot(session, scope)).rejects.toThrow();
    expect(query).not.toHaveBeenCalled();
  });
  it('rejects another organization or changed selected campaign', async () => {
    rpc.mockResolvedValue({ data: [{ ...memberships[0], organizationId: 'other' }], error: null });
    await expect(readHomeWidgetSnapshot(session, scope)).rejects.toThrow();
    expect(query).not.toHaveBeenCalled();
  });
  it('rejects scope revocation during the protected read', async () => {
    rpc.mockResolvedValueOnce({ data: memberships, error: null }).mockResolvedValueOnce({ data: [], error: null });
    await expect(readHomeWidgetSnapshot(session, scope)).rejects.toThrow();
  });
  it('does not fabricate counts from an error or truncated source', async () => {
    rows.chapter_tasks = { count: null, error: { code: 'denied' } };
    await expect(readHomeWidgetSnapshot(session, scope)).rejects.toThrow();
    rows.chapter_tasks = { data: [] };
    rows.chapter_spaces = { data: Array.from({ length: 1001 }, (_, index) => ({ id: `space-${index}`, chapter_id: 'chapter-a', archived_at: null })) };
    await expect(readHomeWidgetSnapshot(session, scope)).rejects.toThrow();
  });
  it('fails closed when a per-space unread count errors or comes back without a count', async () => {
    rows.chapter_threads = { error: { code: 'denied' } };
    await expect(readHomeWidgetSnapshot(session, scope)).rejects.toThrow('Widget counts unavailable.');
    rows.chapter_threads = { data: [], count: null };
    await expect(readHomeWidgetSnapshot(session, scope)).rejects.toThrow('Widget counts unavailable.');
  });
  it('fails closed on a truncated unread-summary read', async () => {
    rows.member_conversation_summaries = { data: Array.from({ length: 1001 }, (_, index) => ({ conversation_id: `c-${index}`, unread_count: 1 })) };
    await expect(readHomeWidgetSnapshot(session, scope)).rejects.toThrow('Widget counts unavailable.');
  });
});

describe('BUG-UG-UNREAD-WIDGET-FAILS-PAST-1000-CHANNEL-POSTS-20261106', () => {
  const readAt = '2026-11-06T09:00:00.000Z';
  beforeEach(() => {
    const threads = Array.from({ length: 30 }, (_, index) => ({ id: `thread-${index}`, space_id: 'space-a', chapter_id: 'chapter-a' }));
    const history = Array.from({ length: 1_500 }, (_, index) => post(`thread-${index % 30}`, new Date(Date.parse(readAt) - (index + 1) * 60_000).toISOString()));
    Object.assign(rows, {
      chapter_spaces: { data: [{ id: 'space-a', chapter_id: 'chapter-a', archived_at: null }, { id: 'space-b', chapter_id: 'chapter-a', archived_at: null }] },
      chapter_threads: { data: [...threads, { id: 'thread-b', space_id: 'space-b', chapter_id: 'chapter-a' }] },
      chapter_space_reads: { data: [{ space_id: 'space-a', user_id: 'user-a', last_read_at: readAt }, { space_id: 'space-b', user_id: 'user-a', last_read_at: readAt }] },
      chapter_thread_posts: { data: [
        ...history,
        post('thread-3', '2026-11-06T10:00:00.000Z'),
        post('thread-3', '2026-11-06T10:05:00.000Z'),
        post('thread-b', '2026-11-06T11:00:00.000Z'),
        post('thread-7', '2026-11-06T12:00:00.000Z', '2026-11-06T12:01:00.000Z'),
      ] },
    });
  });
  it('counts unread channel items among 1,500 read posts instead of threads', async () => {
    await expect(readHomeWidgetSnapshot(session, scope)).resolves.toMatchObject({ today: 2, unread: 1 + 2 });
    expect(filters.some((row) => row[0] === 'chapter_thread_posts')).toBe(false);
    expect(filters).toContainEqual(['chapter_threads', 'select', 'id,chapter_thread_posts!inner(id)', { count: 'exact', head: true }]);
    expect(filters).toContainEqual(['chapter_threads', 'gt', 'chapter_thread_posts.created_at', readAt]);
    expect(filters).toContainEqual(['chapter_threads', 'is', 'chapter_thread_posts.deleted_at', null]);
    expect(filters).toContainEqual(['member_conversation_summaries', 'gt', 'unread_count', 0]);
  });
  // #16465: what the inbox leaves out, the widget leaves out.
  it('leaves out removed posts and posts of people the worker blocked, on a server that has the list', async () => {
    const BLOCKED = '00000000-0000-4000-8000-000000000002', OFFICER = '00000000-0000-4000-8000-000000000003';
    const read = () => readHomeWidgetSnapshot(session, scope);
    const answers = rpc.getMockImplementation()!;
    let list: { data: unknown; error: unknown } = { data: { people: [BLOCKED, OFFICER], official: [OFFICER], chapterId: 'chapter-a' }, error: null };
    rpc.mockImplementation(async (name: string) => (name === 'get_my_channel_blocks' ? list : answers(name)));
    await read();
    const official = `author_id.is.null,author_id.not.in.(${BLOCKED},${OFFICER}),and(written_in_office.is.null,author_role.not.is.null),and(written_in_office.is.null,written_as_staff.is.true),written_in_office.is.true,and(written_in_office.is.null,author_id.in.(${OFFICER}))`;
    expect(filters).toContainEqual(['chapter_threads', 'or', official, { referencedTable: 'chapter_thread_posts' }]);
    expect(filters).toContainEqual(['chapter_threads', 'is', 'chapter_thread_posts.removed_at', null]);
    // A server without the function, and a person who blocked nobody: only the member's own posts are left out.
    for (const answer of [{ data: null, error: { code: 'PGRST202' } }, { data: { people: [], official: [] }, error: null }]) {
      list = answer;
      filters.length = 0;
      await read();
      expect(filters.filter((row) => row[1] === 'or').every((row) => row[2] === 'author_id.is.null,author_id.neq.user-a')).toBe(true);
    }
    // A list that could not be read is no list of nobody.
    list = { data: null, error: { code: '57014' } };
    await expect(read()).rejects.toThrow('Widget counts unavailable.');
  });

  // BUG-UNIONGROUND-OWN-POSTS-COUNT-AS-UNREAD-20261111: a reply the member
  // wrote after reading does not make its thread unread for them.
  it("leaves out the worker's own posts", async () => {
    (rows.chapter_thread_posts!.data as Row[]).push({ ...post('thread-9', '2026-11-06T13:00:00.000Z'), author_id: 'user-a' });
    (rows.chapter_thread_posts!.data as Row[]).push({ ...post('thread-3', '2026-11-06T13:05:00.000Z'), author_id: 'user-a' });
    await expect(readHomeWidgetSnapshot(session, scope)).resolves.toMatchObject({ unread: 3 });
    expect(filters).toContainEqual(['chapter_threads', 'or', 'author_id.is.null,author_id.neq.user-a', { referencedTable: 'chapter_thread_posts' }]);
  });
  // BUG-UG-NATIVE-HOME-WIDGET-UNREAD-SKIPS-POSTS-BY-DELETED-AUTHORS-20261115 (#8774):
  // a deleted account's posts keep a null author and are still unread, as in
  // the channel list (isOwnChannelPost), while the member's own posts are not.
  it('counts a thread whose unread post has a deleted author, beside own and other workers\' posts', async () => {
    const posts = rows.chapter_thread_posts!.data as Row[];
    posts.push(post('thread-9', '2026-11-06T13:00:00.000Z', null, null));
    posts.push(post('thread-10', '2026-11-06T13:01:00.000Z', null, 'user-a'));
    posts.push(post('thread-11', '2026-11-06T13:02:00.000Z', null, 'member-c'));
    // thread-3 and thread-b (another member), thread-9 (deleted author) and
    // thread-11 (another member) are unread; thread-10 holds only the member's own post.
    await expect(readHomeWidgetSnapshot(session, scope)).resolves.toMatchObject({ unread: 5 });
    const { isOwnChannelPost } = await import('../../../../src/features/messaging/unread.js');
    const unreadByChannelRule = new Set(posts.filter((row) => !row.deleted_at && Date.parse(String(row.created_at)) > Date.parse(readAt) && !isOwnChannelPost(row, 'user-a')).map((row) => row.thread_id));
    expect(unreadByChannelRule.size).toBe(4);
  });
  it('counts every thread with a live post in a never-read space, past 1,000 posts', async () => {
    rows.chapter_space_reads = { data: [{ space_id: 'space-b', user_id: 'user-a', last_read_at: 'not a date' }] };
    await expect(readHomeWidgetSnapshot(session, scope)).resolves.toMatchObject({ unread: 32 });
    expect(filters.filter((row) => row[0] === 'chapter_threads' && row[1] === 'gt')).toEqual([]);
  });

  it('counts two unread threads among 1,500 read posts instead of failing', async () => {
    await expect(readHomeWidgetSnapshot(session, scope)).resolves.toMatchObject({ today: 2, unread: 1 + 2 });
    expect(filters.some((row) => row[0] === 'chapter_thread_posts')).toBe(false);
    expect(filters).toContainEqual(['chapter_threads', 'select', 'id,chapter_thread_posts!inner(id)', { count: 'exact', head: true }]);
    expect(filters).toContainEqual(['chapter_threads', 'gt', 'chapter_thread_posts.created_at', readAt]);
    expect(filters).toContainEqual(['chapter_threads', 'is', 'chapter_thread_posts.deleted_at', null]);
    expect(filters).toContainEqual(['member_conversation_summaries', 'gt', 'unread_count', 0]);
  });
});
