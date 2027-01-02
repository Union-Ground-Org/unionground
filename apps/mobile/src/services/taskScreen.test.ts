import { describe, expect, it, vi } from 'vitest';

vi.mock('./supabase', () => ({ getSupabaseClient: () => null }));
const { addTaskComment, loadTaskScreen, taskChecklist, toggleTaskChecklistItem, TASK_COMMENT_LIMIT, TASK_COMMENT_MAX, TASK_PEOPLE_DEADLINE_MS } = await import('./taskScreen');

// REQ-UNIONGROUND-PHONE-TASK-SCREEN-FIELDS-AS-ROWS-20261209 (#13580): the task
// screen's reads and writes, against a stand-in client.
type Result = { data: unknown; error: unknown };
function query(result: Result) {
  const chain: Record<string, unknown> = {};
  for (const name of ['select', 'eq', 'is', 'order', 'limit']) chain[name] = vi.fn(() => chain);
  chain.maybeSingle = vi.fn(async () => result);
  chain.then = (resolve: (value: Result) => unknown, reject: (reason: unknown) => unknown) => Promise.resolve(result).then(resolve, reject);
  return chain;
}
function writer(tables: Record<string, Result>, rpc: (name: string, args: unknown) => Result) {
  const calls: { name: string; args: unknown }[] = [];
  const client = {
    from: vi.fn((table: string) => query(tables[table] ?? { data: [], error: null })),
    rpc: vi.fn(async (name: string, args?: unknown) => { calls.push({ name, args }); return rpc(name, args); }),
  };
  return { calls, writer: { client: async () => client } as never };
}

const taskRow = { id: 't1', task_number: 7, title: 'Call the night supervisor', description: '- [ ] Ask about the rota', status: 'to_do', priority: 'low',
  workstream: 'Safety', task_type: null, assignee_name: null, due_date: null, updated_at: '2026-08-01T12:00:00Z' };

describe('the task screen reads (#13580)', () => {
  it('reads the task, its activity and comments, with names when the campaign list can be read', async () => {
    const { writer: w } = writer({
      chapter_tasks: { data: taskRow, error: null },
      chapter_task_activity: { data: [{ id: 'a1', actor_id: 'p1', action: 'created', created_at: '2026-08-01T12:00:00Z' }], error: null },
      chapter_task_comments: { data: [{ id: 'c1', author_id: 'p1', body: 'On it.', created_at: '2026-08-01T13:00:00Z' }], error: null },
    }, () => ({ data: [{ user_id: 'p1', full_name: 'Darnell Foster', initials: 'DF' }], error: null }));
    const data = await loadTaskScreen(w, 't1');
    expect(data?.task).toMatchObject({ id: 't1', number: 7, priority: 'low', assignee: 'Unassigned', dueDate: null });
    expect(data?.activity).toEqual([{ id: 'a1', actorId: 'p1', action: 'created', at: '2026-08-01T12:00:00Z' }]);
    expect(data?.comments[0]).toMatchObject({ authorId: 'p1', body: 'On it.' });
    expect(data?.names.get('p1')).toBe('Darnell Foster');
  });

  // #13716: a task with more comments than the screen shows
  // keeps its newest, oldest first, and says older ones exist.
  it('reads the newest page of comments, oldest first, and says when older ones exist', async () => {
    const newestFirst = Array.from({ length: TASK_COMMENT_LIMIT + 1 }, (_, index) => ({
      id: `c${TASK_COMMENT_LIMIT + 1 - index}`, author_id: 'p1', body: `Comment ${TASK_COMMENT_LIMIT + 1 - index}`, created_at: new Date(Date.UTC(2026, 7, 1) + (TASK_COMMENT_LIMIT + 1 - index) * 60_000).toISOString(),
    }));
    const comments = query({ data: newestFirst, error: null });
    const client = {
      from: vi.fn((table: string) => table === 'chapter_task_comments' ? comments : query(table === 'chapter_tasks' ? { data: taskRow, error: null } : { data: [], error: null })),
      rpc: vi.fn(async () => ({ data: [], error: null })),
    };
    const data = await loadTaskScreen({ client: async () => client } as never, 't1');
    expect(comments.order).toHaveBeenCalledWith('created_at', { ascending: false });
    expect(comments.limit).toHaveBeenCalledWith(TASK_COMMENT_LIMIT + 1);
    expect(data?.comments).toHaveLength(TASK_COMMENT_LIMIT);
    expect(data?.comments[0]?.id).toBe('c2');
    expect(data?.comments.at(-1)?.id).toBe(`c${TASK_COMMENT_LIMIT + 1}`);
    expect(data?.olderComments).toBe(true);
    const short = await loadTaskScreen({ client: async () => ({ ...client, from: vi.fn((table: string) => query(table === 'chapter_tasks' ? { data: taskRow, error: null } : table === 'chapter_task_comments' ? { data: newestFirst.slice(0, 2), error: null } : { data: [], error: null })) }) } as never, 't1');
    expect(short?.comments.map((comment) => comment.id)).toEqual([`c${TASK_COMMENT_LIMIT}`, `c${TASK_COMMENT_LIMIT + 1}`]);
    expect(short?.olderComments).toBe(false);
  });

  it('reads no task as null, and still shows activity when the names cannot be read', async () => {
    expect(await loadTaskScreen(writer({ chapter_tasks: { data: null, error: null } }, () => ({ data: [], error: null })).writer, 't1')).toBeNull();
    const data = await loadTaskScreen(writer({ chapter_tasks: { data: taskRow, error: null } }, () => ({ data: null, error: { message: 'denied' } })).writer, 't1');
    expect(data?.names.size).toBe(0);
  });

  // #13716: the best-effort names have their own bound,
  // so a people list that never answers does not hold the task.
  it('shows the task without names when the people list does not answer in time', async () => {
    vi.useFakeTimers();
    try {
      const client = {
        from: vi.fn((table: string) => query(table === 'chapter_tasks' ? { data: taskRow, error: null } : { data: [], error: null })),
        rpc: vi.fn(() => new Promise(() => undefined)),
      };
      const read = loadTaskScreen({ client: async () => client } as never, 't1');
      await vi.advanceTimersByTimeAsync(TASK_PEOPLE_DEADLINE_MS + 1);
      const data = await read;
      expect(data?.task.id).toBe('t1');
      expect(data?.names.size).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('refuses a failed read rather than showing an empty task', async () => {
    await expect(loadTaskScreen(writer({ chapter_tasks: { data: taskRow, error: null }, chapter_task_comments: { data: null, error: { code: '42501', message: 'denied' } } }, () => ({ data: [], error: null })).writer, 't1'))
      .rejects.toThrow();
  });
});

describe('the task screen writes (#13580)', () => {
  it('ticks one checklist line with the last-read version, keeping the rest of the description', async () => {
    const { writer: w, calls } = writer({}, () => ({ data: [{ ...taskRow, description: '- [x] Ask about the rota', updated_at: '2026-08-01T12:05:00Z' }], error: null }));
    const task = { id: 't1', number: 7, title: 'x', description: 'Note\n- [ ] Ask about the rota', status: 'to_do', priority: 'low', workstream: 'Safety', type: null, assignee: 'Unassigned', dueDate: null, updatedAt: '2026-08-01T12:00:00Z' };
    expect(taskChecklist(task.description)).toMatchObject({ done: 0, total: 1, items: [{ index: 1, text: 'Ask about the rota' }] });
    const next = await toggleTaskChecklistItem(w, task, 1);
    expect(calls).toEqual([{ name: 'update_chapter_task_content', args: { p_task_id: 't1', p_expected_updated_at: '2026-08-01T12:00:00Z', p_description: 'Note\n- [x] Ask about the rota' } }]);
    expect(next.updatedAt).toBe('2026-08-01T12:05:00Z');
  });

  it('posts a trimmed comment and refuses an empty or over-long one without a call', async () => {
    const { writer: w, calls } = writer({}, () => ({ data: {}, error: null }));
    await addTaskComment(w, 't1', '  Agenda printed.  ');
    expect(calls).toEqual([{ name: 'add_chapter_task_comment', args: { p_task_id: 't1', p_body: 'Agenda printed.', p_mention_ids: [] } }]);
    await expect(addTaskComment(w, 't1', '   ')).rejects.toThrow();
    await expect(addTaskComment(w, 't1', 'x'.repeat(TASK_COMMENT_MAX + 1))).rejects.toThrow();
    expect(calls).toHaveLength(1);
  });

  it('hands on a practice answer whole, and any other refusal as a task failure', async () => {
    const practice = { code: '42501', message: 'Practice only', details: null, hint: 'shared-demo-practice-only' };
    await expect(addTaskComment(writer({}, () => ({ data: null, error: practice })).writer, 't1', 'Agenda printed.')).rejects.toBe(practice);
    await expect(addTaskComment(writer({}, () => ({ data: null, error: { ...practice, hint: null } })).writer, 't1', 'Agenda printed.')).rejects.toMatchObject({ reason: 'not_allowed' });
  });
});
