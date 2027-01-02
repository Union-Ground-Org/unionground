// #13579 area 3: My work's Chapter view reads the chapter's tasks, open ones
// and those finished in the last 30 days, each with its assignee's name.
import { beforeEach, expect, it, vi } from 'vitest';

type Call = { table: string; filters: string[] };
const port = vi.hoisted(() => ({
  calls: [] as { table: string; filters: string[] }[],
  results: [] as { data: unknown; error: unknown }[],
}));

function query(table: string) {
  const call: Call = { table, filters: [] };
  port.calls.push(call);
  const result = () => port.results.shift() ?? { data: [], error: null };
  const chain = {
    select: (columns: string) => { call.filters.push(`select:${columns}`); return chain; },
    eq: (column: string, value: unknown) => { call.filters.push(`${column}=${String(value)}`); return chain; },
    neq: (column: string, value: unknown) => { call.filters.push(`${column}!=${String(value)}`); return chain; },
    is: (column: string, value: unknown) => { call.filters.push(`${column} is ${String(value)}`); return chain; },
    gte: (column: string, value: unknown) => { call.filters.push(`${column}>=${String(value)}`); return chain; },
    order: () => chain,
    limit: () => Promise.resolve(result()),
    range: (from: number, to: number) => { call.filters.push(`range:${from}-${to}`); return Promise.resolve(result()); },
  };
  return chain;
}

vi.mock('./supabase', () => ({ getSupabaseClient: () => ({ from: query }) }));
vi.mock('./taskEditing', () => ({ TaskEditError: class extends Error {}, saveTaskStatus: vi.fn() }));

import { loadChapterWorkTasks } from './myWorkTasks';

const row = (id: string, extra: Record<string, unknown> = {}) => ({
  id, title: `Task ${id}`, status: 'to_do', priority: 'high', workstream: 'Committee members', due_date: '2026-12-11', done_at: null,
  updated_at: '2026-12-01T14:00:00Z', task_number: 7, assignee_name: 'Ana López', ...extra,
});

beforeEach(() => {
  port.calls = [];
  port.results = [];
});

it('reads the campaign\'s open tasks and those finished in the last 30 days, with who each is assigned to', async () => {
  port.results = [
    { data: [row('open'), row('nobody', { assignee_name: null })], error: null },
    { data: [row('done', { status: 'done', done_at: '2026-12-05T10:00:00Z' })], error: null },
  ];
  const tasks = await loadChapterWorkTasks(new Date('2026-12-10T12:00:00Z'));
  expect(tasks.map((task) => [task.id, task.status, task.assignee])).toEqual([
    ['open', 'to_do', 'Ana López'],
    ['nobody', 'to_do', null],
    ['done', 'done', 'Ana López'],
  ]);
  expect(port.calls.map((call) => call.table)).toEqual(['chapter_tasks', 'chapter_tasks']);
  expect(port.calls[0]!.filters).toEqual(expect.arrayContaining(['status!=done', 'deleted_at is null']));
  expect(port.calls[0]!.filters.find((filter) => filter.startsWith('select:'))).toContain('assignee_name');
  expect(port.calls[1]!.filters).toEqual(expect.arrayContaining(['status=done', 'done_at>=2026-11-10T12:00:00.000Z']));
});

// Ledger 1700: the retired screen read every open task; so does Chapter.
it('reads every open task page by page, past the first 200', async () => {
  const first = Array.from({ length: 200 }, (_, at) => row(`open-${at}`));
  port.results = [
    { data: first, error: null },
    { data: [row('done', { status: 'done', done_at: '2026-12-05T10:00:00Z' })], error: null },
    { data: [row('open-200')], error: null },
  ];
  const tasks = await loadChapterWorkTasks(new Date('2026-12-10T12:00:00Z'));
  expect(tasks.filter((task) => task.status !== 'done')).toHaveLength(201);
  expect(tasks.map((task) => task.id)).toContain('open-200');
  const pages = port.calls.flatMap((call) => call.filters.filter((filter) => filter.startsWith('range:')));
  expect(pages).toEqual(['range:0-199', 'range:200-399']);
});

// Ledger 1700: like the retired screen, it reads every row the policy
// allows, not only the dashboard chapter's, and keeps each task's chapter.
it('reads every campaign the policy allows, and keeps each task\'s own campaign', async () => {
  port.results = [{ data: [row('a', { chapter_id: 'chapter-a' }), row('b', { chapter_id: 'chapter-b' })], error: null }, { data: [], error: null }];
  const tasks = await loadChapterWorkTasks(new Date('2026-12-10T12:00:00Z'));
  expect(tasks.map((task) => task.chapterID)).toEqual(['chapter-a', 'chapter-b']);
  expect(port.calls.flatMap((call) => call.filters).some((filter) => filter.startsWith('chapter_id='))).toBe(false);
  expect(port.calls[0]!.filters.find((filter) => filter.startsWith('select:'))).toContain('chapter_id');
});

it('throws a failed read rather than reading it as no tasks', async () => {
  port.results = [{ data: null, error: { code: '57014' } }, { data: [], error: null }];
  await expect(loadChapterWorkTasks()).rejects.toEqual({ code: '57014' });
});
