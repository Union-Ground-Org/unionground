import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const native = vi.hoisted(() => ({
  values: new Map<string, string>(), getItemAsync: vi.fn(), setItemAsync: vi.fn(),
}));
vi.mock('expo-secure-store', () => ({ ...native, WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'device-only' }));
vi.mock('expo-crypto', () => ({ CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
  digestStringAsync: async (_algorithm: string, value: string) => createHash('sha256').update(value).digest('hex'),
}));
import { filterCurrentWorkTasks, WorkFilterPresets, workFilterScopeKey, type WorkFilterScope } from './workFilterPresets';

const scope: WorkFilterScope = { backend: 'https://test.example', account: 'test-account', organization: 'test-org', chapter: 'test-chapter' };
const key = workFilterScopeKey(scope);
const activeKey = `union-ground.work-filters.v1.${createHash('sha256').update(key).digest('hex')}`;
const archiveKey = `${activeKey}.archive`;
const v1 = (presets: Array<{ name: string; query: string }>) => JSON.stringify({ version: 1, presets });
const task = (id: string, status: string) => ({ id, identifier: id, title: `Task ${id}`, workstream: 'General', status });
const rows = [task('test-one', 'todo'), task('test-two', 'done')];

beforeEach(() => {
  native.values.clear();
  native.getItemAsync.mockReset().mockImplementation(async (name: string) => native.values.get(name) ?? null);
  native.setItemAsync.mockReset().mockImplementation(async (name: string, value: string) => { native.values.set(name, value); });
});

describe('personal chapter-work presets', () => {
  it('saves, reloads, applies, renames, archives and restores without persisting task rows or an active query', async () => {
    const first = new WorkFilterPresets(key);
    await first.load();
    expect(await first.change('save', 'Finished', 'done')).toBe(true);
    const reloaded = new WorkFilterPresets(key);
    await reloaded.load();
    const preset = reloaded.getSnapshot().presets[0]!;
    expect(filterCurrentWorkTasks(rows, preset.query)).toEqual([rows[1]]);
    expect(await reloaded.change('rename', 'Completed', '', 'Finished')).toBe(true);
    const renamed = new WorkFilterPresets(key);
    await renamed.load();
    expect(renamed.getSnapshot().presets).toEqual([{ name: 'Completed', query: 'done' }]);
    expect(native.values.get(activeKey)).toBe(v1([{ name: 'Completed', query: 'done' }]));
    expect(native.setItemAsync).toHaveBeenCalledWith(expect.stringMatching(/^union-ground\.work-filters\.v1\.[a-f0-9]{64}$/),
      expect.any(String), { keychainAccessible: 'device-only' });
    expect(await renamed.change('archive', 'Completed')).toBe(true);
    const archived = new WorkFilterPresets(key);
    await archived.load();
    expect(archived.getSnapshot().presets).toEqual([]);
    expect(archived.getSnapshot().archived).toEqual([{ name: 'Completed', query: 'done', archivedAt: expect.any(Number) }]);
    expect(await archived.change('restore', 'Completed')).toBe(true);
    expect(archived.getSnapshot().presets).toEqual([{ name: 'Completed', query: 'done' }]);
    expect(archived.getSnapshot().archived).toEqual([]);
    expect(filterCurrentWorkTasks(rows, '')).toEqual(rows);
  });

  it('caps each scope at five and rejects blank names, queries and case-insensitive duplicates', async () => {
    const store = new WorkFilterPresets(key);
    await store.load();
    for (const [name, query] of [[' ', 'todo'], ['Useful', ' '], ['x'.repeat(33), 'todo'], ['Useful', 'x'.repeat(161)]]) {
      expect(await store.change('save', name!, query!)).toBe(false);
    }
    expect(await store.change('save', '  Open  ', '  todo  ')).toBe(true);
    expect(await store.change('save', 'OPEN', 'done')).toBe(false);
    expect(await store.change('save', 'Other', 'TODO')).toBe(false);
    for (let index = 1; index < 5; index += 1) expect(await store.change('save', `Preset ${index}`, `query ${index}`)).toBe(true);
    expect(await store.change('save', 'Sixth', 'six')).toBe(false);
    expect(store.getSnapshot().message).toContain('Archive a saved filter');
    expect(store.getSnapshot().presets).toHaveLength(5);
    expect(await store.change('rename', 'PRESET 1', '', 'Open')).toBe(false);
    expect(await store.change('rename', ' ', '', 'Open')).toBe(false);
    expect(await store.change('rename', 'New', '', 'Missing')).toBe(false);
    expect(await store.change('archive', 'Missing')).toBe(false);
    expect(native.setItemAsync).toHaveBeenCalledTimes(5);
  });

  it.each(['backend', 'account', 'organization', 'chapter'] as const)('isolates %s without losing the original scope', async (field) => {
    const original = new WorkFilterPresets(key);
    await original.load(); await original.change('save', 'Open', 'todo');
    await original.change('save', 'Keep', 'in progress');
    await original.change('archive', 'Keep');
    const other = new WorkFilterPresets(workFilterScopeKey({ ...scope, [field]: `${scope[field]}-other` }));
    await other.load();
    expect(other.getSnapshot().presets).toEqual([]);
    expect(other.getSnapshot().archived).toEqual([]);
    expect(await other.change('restore', 'Keep')).toBe(false);
    await other.change('save', 'Completed', 'done');
    const again = new WorkFilterPresets(key);
    await again.load();
    expect(again.getSnapshot().presets).toEqual([{ name: 'Open', query: 'todo' }]);
    expect(again.getSnapshot().archived.map(({ name }) => name)).toEqual(['Keep']);
    expect(native.values.size).toBe(3);
  });

  it('refuses missing exact scope and distinguishes values that slugging would merge', () => {
    expect(() => workFilterScopeKey({ ...scope, account: '' })).toThrow('unavailable');
    expect(workFilterScopeKey({ ...scope, chapter: 'test:a' })).not.toBe(workFilterScopeKey({ ...scope, chapter: 'test_a' }));
  });

  it.each([
    'bad-json', 'null', '[]', '{}', JSON.stringify({ version: 3, presets: [] }),
    JSON.stringify({ version: 1, presets: Array.from({ length: 6 }, (_, n) => ({ name: `${n}`, query: `${n}` })) }),
    JSON.stringify({ version: 1, presets: [{ name: '', query: 'todo' }] }),
    JSON.stringify({ version: 1, presets: [{ name: 'Open', query: ' ' }] }),
    JSON.stringify({ version: 1, presets: [{ name: 'Open', query: '\n' }] }),
    JSON.stringify({ version: 1, presets: [{ name: 'x'.repeat(33), query: 'todo' }] }),
    JSON.stringify({ version: 1, presets: [{ name: 'Open', query: 'x'.repeat(161) }] }),
    JSON.stringify({ version: 1, presets: [{ name: 'Open', query: 'todo', tasks: rows }] }),
    JSON.stringify({ version: 1, presets: [], activeQuery: 'todo' }),
    JSON.stringify({ version: 1, presets: [{ name: 'Open', query: 'todo' }, { name: 'OPEN', query: 'done' }] }),
    JSON.stringify({ version: 1, presets: [{ name: 'Open', query: 'todo' }, { name: 'Other', query: 'TODO' }] }),
    'x'.repeat(1_801),
  ])('fails closed for invalid or obsolete storage %#', async (raw) => {
    native.values.set(activeKey, raw);
    const store = new WorkFilterPresets(key);
    await store.load();
    expect(store.getSnapshot()).toMatchObject({ presets: [], ready: true, message: expect.stringContaining('No saved filter was applied') });
    expect(filterCurrentWorkTasks(rows, '')).toEqual(rows);
    expect(native.setItemAsync).not.toHaveBeenCalled();
  });

  it('can archive every existing filter even when the original value fills SecureStore', async () => {
    const presets = Array.from({ length: 3 }, (_, index) => ({
      name: `Filter ${index}`, query: `${index}${'界'.repeat(159)}`,
    }));
    const last = { name: 'Last', query: 'last' };
    presets.push(last);
    const legacy = () => JSON.stringify({ version: 1, presets });
    const remaining = 1_800 - Buffer.byteLength(legacy());
    last.query += '界'.repeat(Math.floor(remaining / 3)) + 'x'.repeat(remaining % 3);
    expect(Buffer.byteLength(legacy())).toBe(1_800);
    native.getItemAsync.mockResolvedValueOnce(legacy());
    const store = new WorkFilterPresets(key);
    await store.load();
    for (const preset of presets) expect(await store.change('archive', preset.name)).toBe(true);
    expect(store.getSnapshot().presets).toEqual([]);
    expect(store.getSnapshot().archived.map(({ name }) => name)).toEqual(presets.map(({ name }) => name));
    expect(Buffer.byteLength(native.values.get(archiveKey)!)).toBeLessThanOrEqual(1_800);
  });

  it('converts the combined value without losing its archive or rewriting subsequent older-build edits', async () => {
    native.values.set(activeKey, JSON.stringify({ version: 2, presets: [['Open', 'todo'], ['Done', 'done', 100]] }));
    const upgraded = new WorkFilterPresets(key);
    await upgraded.load();
    expect(native.values.get(activeKey)).toBe(v1([{ name: 'Open', query: 'todo' }]));
    expect(upgraded.getSnapshot().archived).toEqual([{ name: 'Done', query: 'done', archivedAt: 100 }]);
    // The old app writes the original format to the original key.
    native.values.set(activeKey, v1([{ name: 'Renamed on old build', query: 'todo' }]));
    const reopened = new WorkFilterPresets(key);
    await reopened.load();
    expect(reopened.getSnapshot()).toMatchObject({
      presets: [{ name: 'Renamed on old build', query: 'todo' }],
      archived: [{ name: 'Done', query: 'done', archivedAt: 100 }],
    });
    expect(await reopened.change('restore', 'Done')).toBe(true);
    expect(native.values.get(activeKey)).toBe(v1([{ name: 'Renamed on old build', query: 'todo' }, { name: 'Done', query: 'done' }]));
  });

  it('merges the separate archive with a later combined-format write without losing either copy', async () => {
    const first = new WorkFilterPresets(key);
    await first.load(); await first.change('save', 'Keep', 'todo'); await first.change('archive', 'Keep');
    // The first archive-capable build knows only the original key.
    native.values.set(activeKey, JSON.stringify({ version: 2, presets: [['Open', 'waiting'], ['Keep', 'done', 200]] }));
    const reopened = new WorkFilterPresets(key);
    await reopened.load();
    expect(native.values.get(activeKey)).toBe(v1([{ name: 'Open', query: 'waiting' }]));
    expect(reopened.getSnapshot().archived).toEqual([
      { name: 'Keep', query: 'todo', archivedAt: expect.any(Number) }, { name: 'Keep', query: 'done', archivedAt: 200 },
    ]);
    expect(await reopened.change('restore', 'Keep')).toBe(false);
    expect(await reopened.change('restore', 'Keep', 'done')).toBe(true);
    const again = new WorkFilterPresets(key);
    await again.load();
    expect(again.getSnapshot()).toMatchObject({
      presets: [{ name: 'Open', query: 'waiting' }, { name: 'Keep', query: 'done' }],
      archived: [{ name: 'Keep', query: 'todo' }],
    });
  });

  it('retires a separate archive copy when an older build saved the exact filter again', async () => {
    native.values.set(activeKey, JSON.stringify({ version: 2, presets: [['Open', 'todo']] }));
    native.values.set(archiveKey, JSON.stringify({ version: 2, presets: [['Open', 'todo', 100]] }));
    await new WorkFilterPresets(key).load();
    expect(native.values.get(activeKey)).toBe(v1([{ name: 'Open', query: 'todo' }]));
    native.values.set(activeKey, v1([]));
    const reopened = new WorkFilterPresets(key);
    await reopened.load();
    expect(reopened.getSnapshot().archived).toEqual([]);
  });

  it('preserves both archives if their combined size exceeds one value and lets the person free space', async () => {
    const combinedEntry = ['Combined', `4${'界'.repeat(159)}`, 100];
    const combined = JSON.stringify({ version: 2, presets: [['Open', 'todo'], combinedEntry] });
    const separate = JSON.stringify({ version: 2, presets: Array.from({ length: 3 }, (_, n) => [
      `Separate ${n}`, `${n}${'界'.repeat(159)}`, 100,
    ]) });
    native.values.set(activeKey, combined);
    native.values.set(archiveKey, separate);
    const store = new WorkFilterPresets(key);
    await store.load();
    expect(store.getSnapshot().message).toContain('archived filters from two app versions');
    expect(store.getSnapshot().archived.map(({ name }) => name)).toEqual(['Separate 0', 'Separate 1', 'Separate 2', 'Combined']);
    expect(native.values.get(activeKey)).toBe(combined);
    expect(native.values.get(archiveKey)).toBe(separate);
    expect(await store.change('purge', 'Combined')).toBe(true);
    expect(native.values.get(activeKey)).toBe(v1([{ name: 'Open', query: 'todo' }]));
    expect(native.values.get(archiveKey)).toBe(separate);
    expect(await store.change('save', 'Waiting', 'waiting')).toBe(true);
  });

  it('preserves an oversized combined value until a rename fits and removes a stale archive shadow', async () => {
    const presets = Array.from({ length: 3 }, (_, n) => [`Filter ${n}`, `${n}${'界'.repeat(159)}`]);
    const raw = () => JSON.stringify({ version: 2, presets });
    const last = ['Long last filter', ''];
    presets.push(last);
    // Fill the v2 timestamp reservation while exceeding the v1 cap.
    const remaining = 1_800 - Buffer.byteLength(raw()) - 4 * 14;
    last[1] = '界'.repeat(Math.floor(remaining / 3)) + 'a'.repeat(remaining % 3);
    const initial = raw();
    const active = presets.map(([name, query]) => ({ name: name!, query: query! }));
    expect(Buffer.byteLength(v1(active))).toBeGreaterThan(1_800);
    native.values.set(activeKey, initial);
    native.values.set(archiveKey, JSON.stringify({ version: 2, presets: [[...last, 100]] }));
    const store = new WorkFilterPresets(key);
    await store.load();
    expect(store.getSnapshot().presets).toEqual(active);
    expect(native.values.get(activeKey)).toBe(initial);
    expect(await store.change('rename', 'L', '', 'Long last filter')).toBe(true);
    expect(native.values.get(activeKey)).toBe(v1([...active.slice(0, 3), { name: 'L', query: last[1]! }]));
    const reopened = new WorkFilterPresets(key);
    await reopened.load();
    expect(reopened.getSnapshot().archived).toEqual([]);
    expect(await reopened.change('archive', 'L')).toBe(true);
  });

  it('lets people save while the archive is full and free space only by removing an archived filter', async () => {
    const store = new WorkFilterPresets(key);
    await store.load();
    for (let index = 0; index < 3; index += 1) {
      expect(await store.change('save', `Long ${index}`, `${index}${'界'.repeat(159)}`)).toBe(true);
      expect(await store.change('archive', `Long ${index}`)).toBe(true);
    }
    expect(await store.change('save', 'Keep active', `4${'界'.repeat(159)}`)).toBe(true);
    expect(await store.change('archive', 'Keep active')).toBe(false);
    expect(store.getSnapshot().message).toContain('archive on this device is full');
    expect(await store.change('purge', 'Keep active')).toBe(false);
    expect(await store.change('purge', 'Long 0')).toBe(true);
    expect(await store.change('archive', 'Keep active')).toBe(true);
    const reloaded = new WorkFilterPresets(key);
    await reloaded.load();
    expect(reloaded.getSnapshot().archived.map(({ name }) => name)).toEqual(['Long 1', 'Long 2', 'Keep active']);
  });

  it('keeps one recoverable copy through interrupted archive and restore writes', async () => {
    const store = new WorkFilterPresets(key);
    await store.load(); await store.change('save', 'Open', 'todo');
    const writer = native.setItemAsync.getMockImplementation()!;
    native.setItemAsync.mockImplementationOnce(writer).mockRejectedValueOnce(new Error('active store locked'));
    expect(await store.change('archive', 'Open')).toBe(false);
    const reloaded = new WorkFilterPresets(key);
    await reloaded.load();
    expect(reloaded.getSnapshot()).toMatchObject({ presets: [{ name: 'Open', query: 'todo' }], archived: [] });
    expect(await reloaded.change('archive', 'Open')).toBe(true);
    native.setItemAsync.mockImplementationOnce(writer).mockRejectedValueOnce(new Error('archive locked'));
    expect(await reloaded.change('restore', 'Open')).toBe(true);
    const again = new WorkFilterPresets(key);
    await again.load();
    expect(again.getSnapshot()).toMatchObject({ presets: [{ name: 'Open', query: 'todo' }], archived: [] });
    expect(JSON.parse(native.values.get(archiveKey)!)).toEqual({ version: 2, presets: [] });
  });

  it('keeps an archived filter safe when restore is blocked or the write fails', async () => {
    const store = new WorkFilterPresets(key);
    await store.load();
    for (let n = 0; n < 5; n += 1) expect(await store.change('save', `Filter ${n}`, `query ${n}`)).toBe(true);
    expect(await store.change('archive', 'Filter 0')).toBe(true);
    expect(await store.change('save', 'Replacement', 'new query')).toBe(true);
    const full = [...native.values.values()][0];
    expect(await store.change('restore', 'Filter 0')).toBe(false);
    expect(store.getSnapshot().message).toContain('Archive a saved filter');
    expect([...native.values.values()][0]).toBe(full);
    expect(await store.change('archive', 'Replacement')).toBe(true);
    native.setItemAsync.mockRejectedValueOnce(new Error('device locked'));
    expect(await store.change('restore', 'Filter 0')).toBe(false);
    expect(store.getSnapshot().archived.map(({ name }) => name)).toEqual(['Filter 0', 'Replacement']);
    expect(await store.change('restore', 'Filter 0')).toBe(true);
  });

  it('publishes only the newest requested read for one card', async () => {
    let release!: (value: string | null) => void;
    let markStarted!: () => void;
    const started = new Promise<void>((resolve) => { markStarted = resolve; });
    let reads = 0;
    const expected = [{ name: 'Open', query: 'todo' }];
    const store = new WorkFilterPresets(key, {
      getItem: async (_key, archive) => {
        if (archive) return null;
        if (++reads > 1) return v1(expected);
        return new Promise((resolve) => { release = resolve; markStarted(); });
      },
      setItem: async () => undefined,
    });
    const first = store.load();
    await started;
    const second = store.load();
    release(v1([{ name: 'Old', query: 'done' }]));
    await Promise.all([first, second]);
    expect(store.getSnapshot().presets).toEqual(expected);
  });

  it('serializes a compatibility rewrite with a new card and refuses a stale write', async () => {
    native.values.set(activeKey, JSON.stringify({ version: 2, presets: [['Open', 'todo']] }));
    let release!: (value: string | null) => void;
    let markStarted!: () => void;
    const started = new Promise<void>((resolve) => { markStarted = resolve; });
    const read = native.getItemAsync.getMockImplementation()!;
    native.getItemAsync.mockImplementationOnce(read)
      .mockImplementationOnce(() => new Promise((resolve) => { release = resolve; markStarted(); }));
    const original = new WorkFilterPresets(key);
    const oldLoad = original.load();
    await started;
    const replacement = new WorkFilterPresets(key);
    const newLoad = replacement.load();
    expect(native.getItemAsync).toHaveBeenCalledTimes(2);
    release(null);
    await Promise.all([oldLoad, newLoad]);
    expect(await replacement.change('save', 'New', 'done')).toBe(true);
    expect(await original.change('rename', 'Old change', '', 'Open')).toBe(false);
    expect(original.getSnapshot().message).toContain('Reload them before making another change');
    const reopened = new WorkFilterPresets(key);
    await reopened.load();
    expect(reopened.getSnapshot().presets).toEqual([{ name: 'Open', query: 'todo' }, { name: 'New', query: 'done' }]);
  });

  it('never widens authorized rows or hides a direct source target behind a filter', () => {
    expect(filterCurrentWorkTasks(rows, 'todo', 'test-two')).toEqual([rows[1]]);
    expect(filterCurrentWorkTasks([rows[0]!], 'done', 'test-two')).toEqual([]);
    expect(filterCurrentWorkTasks([rows[0]!], 'done')).toEqual([]);
  });

  it('reports native read/write failures and keeps the last durable presets usable', async () => {
    const store = new WorkFilterPresets(key);
    native.getItemAsync.mockRejectedValueOnce(new Error('locked'));
    await store.load();
    expect(store.getSnapshot().message).toContain('could not be restored');
    expect(store.getSnapshot().ready).toBe(false);
    expect(await store.change('save', 'Open', 'todo')).toBe(false);
    expect(native.setItemAsync).not.toHaveBeenCalled();
    await store.load();
    await store.change('save', 'Open', 'todo');
    native.setItemAsync.mockRejectedValueOnce(new Error('disk full'));
    expect(await store.change('save', 'Done', 'done')).toBe(false);
    expect(store.getSnapshot()).toMatchObject({ presets: [{ name: 'Open', query: 'todo' }], saving: false, message: expect.stringContaining('could not be updated') });
    expect(store.getSnapshot().message).not.toBe('Filter saved.');
  });

  it('preserves existing presets after a failed read until a successful retry authorizes edits', async () => {
    const seeded = new WorkFilterPresets(key);
    await seeded.load(); await seeded.change('save', 'Existing', 'todo');
    const original = [...native.values.values()][0];
    native.setItemAsync.mockClear();
    native.getItemAsync.mockRejectedValueOnce(new Error('device locked'));
    const store = new WorkFilterPresets(key);
    await store.load();
    expect(store.getSnapshot()).toMatchObject({ ready: false, presets: [] });
    const actions: Array<'save' | 'rename' | 'archive'> = ['save', 'rename', 'archive'];
    for (const action of actions) {
      expect(await store.change(action, 'New', 'done', 'Existing')).toBe(false);
    }
    expect(native.setItemAsync).not.toHaveBeenCalled();
    expect([...native.values.values()][0]).toBe(original);
    await store.load();
    expect(store.getSnapshot()).toMatchObject({ ready: true, presets: [{ name: 'Existing', query: 'todo' }] });
    expect(await store.change('save', 'New', 'done')).toBe(true);
    expect(native.values.get(activeKey)).toBe(v1([{ name: 'Existing', query: 'todo' }, { name: 'New', query: 'done' }]));
  });

  it('bounds UTF-8 bytes and rejects overlapping writes before they can lose a preset', async () => {
    const store = new WorkFilterPresets(key);
    expect(await store.change('save', 'Before load', 'todo')).toBe(false);
    await store.load();
    for (let index = 0; index < 2; index += 1) expect(await store.change('save', `${index}`, `${index}${'界'.repeat(159)}`)).toBe(true);
    expect(await store.change('save', 'Third', `3${'界'.repeat(159)}`)).toBe(true);
    expect(await store.change('save', 'Fourth', `4${'界'.repeat(159)}`)).toBe(false);
    expect(store.getSnapshot().message).toContain('Shorten');
    let release!: () => void;
    let started!: () => void;
    const writeStarted = new Promise<void>((resolve) => { started = resolve; });
    native.setItemAsync.mockImplementationOnce(() => new Promise<void>((resolve) => { release = resolve; started(); }));
    const pending = store.change('archive', '0');
    await writeStarted;
    expect(await store.change('archive', '1')).toBe(false);
    release(); expect(await pending).toBe(true);
  });
});
