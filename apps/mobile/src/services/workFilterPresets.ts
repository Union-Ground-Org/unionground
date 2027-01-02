import { utf8Bytes } from '../lib/publicLearning';

export const WORK_FILTER_LIMIT = 5;
export const WORK_FILTER_NAME_LIMIT = 32;
export const WORK_FILTER_QUERY_LIMIT = 160;
export type WorkFilterPreset = { name: string; query: string };
type ArchivedPreset = WorkFilterPreset & { archivedAt: number };
export type WorkFilterScope = { backend: string; account: string; organization: string; chapter: string };
type PreferenceStorage = {
  getItem(key: string, archive?: boolean): Promise<string | null>;
  setItem(key: string, value: string, archive?: boolean): Promise<void>;
};
type FilterLists = { presets: WorkFilterPreset[]; archived: ArchivedPreset[] };
type PresetState = FilterLists & { ready: boolean; saving: boolean; message: string | null };
const STORAGE_BYTES = 1_800;
const ARCHIVE_RECOVERY = 'This device has archived filters from two app versions. Permanently delete an archived filter to finish updating saved filters.';
const FILTERS_CHANGED = 'Saved filters changed on this device. Reload them before making another change.';

type ScopeGate = { tail: Promise<void>; revision: number };
const storageGates = new WeakMap<PreferenceStorage, Map<string, ScopeGate>>();

function gateFor(storage: PreferenceStorage, scope: string): ScopeGate {
  let scopes = storageGates.get(storage);
  if (!scopes) { scopes = new Map(); storageGates.set(storage, scopes); }
  let gate = scopes.get(scope);
  if (!gate) { gate = { tail: Promise.resolve(), revision: 0 }; scopes.set(scope, gate); }
  return gate;
}

function runInScope<T>(gate: ScopeGate, work: () => Promise<T>): Promise<T> {
  const result = gate.tail.then(work);
  gate.tail = result.then(() => undefined, () => undefined);
  return result;
}

// Exact, ordered scope; no truncation, slugging or account identifiers in native keys.
export function workFilterScopeKey(scope: WorkFilterScope): string {
  if (Object.values(scope).some((value) => !value.trim())) throw new Error('Campaign scope is unavailable.');
  return JSON.stringify([scope.backend, scope.account, scope.organization, scope.chapter]);
}

async function nativeKey(scope: string, archive = false): Promise<string> {
  const Crypto = await import('expo-crypto');
  const digest = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, scope);
  return `union-ground.work-filters.v1.${digest}${archive ? '.archive' : ''}`;
}

const protectedStorage: PreferenceStorage = {
  // Importing the shared task/events screen must not initialize native modules.
  getItem: async (scope, archive) => {
    const SecureStore = await import('expo-secure-store');
    return SecureStore.getItemAsync(await nativeKey(scope, archive));
  },
  setItem: async (scope, value, archive) => {
    const SecureStore = await import('expo-secure-store');
    await SecureStore.setItemAsync(await nativeKey(scope, archive), value, {
      keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    });
  },
};

function normalized(value: string): string { return value.trim().toLowerCase(); }
function validText(value: unknown, limit: number): value is string {
  return typeof value === 'string' && value === value.trim() && value.length > 0 && value.length <= limit
    && !/[\u0000-\u001f\u007f]/u.test(value);
}

// The original key must stay readable by older app builds. Its budget is
// independent of the archive, which has its own protected device value.
function serializeActive(presets: WorkFilterPreset[]): string {
  return JSON.stringify({ version: 1, presets });
}

function compactValue({ presets, archived }: FilterLists): string {
  return JSON.stringify({ version: 2, presets: [
    ...presets.map(({ name, query }) => [name, query]),
    ...archived.map(({ name, query, archivedAt }) => [name, query, archivedAt]),
  ] });
}

function serializeArchive(archived: ArchivedPreset[]): string {
  const value = compactValue({ presets: [], archived });
  if (utf8Bytes(value) > STORAGE_BYTES) {
    throw new Error('The archive on this device is full. In Archived filters, permanently delete a filter you no longer need, then try again.');
  }
  return value;
}

function parse(raw: string, archiveStore = false): FilterLists & { version: 1 | 2 } {
  if (utf8Bytes(raw) > STORAGE_BYTES) throw new Error('Invalid presets');
  const value: unknown = JSON.parse(raw);
  if (!value || typeof value !== 'object' || !('version' in value) || (value.version !== 1 && value.version !== 2)
    || !('presets' in value) || !Array.isArray(value.presets)
    || Object.keys(value).length !== 2) throw new Error('Invalid presets');
  const presets: WorkFilterPreset[] = [];
  const archived: ArchivedPreset[] = [];
  const names = new Set<string>();
  const queries = new Set<string>();
  const pairs = new Set<string>();
  for (const entry of value.presets as unknown[]) {
    let name: unknown;
    let query: unknown;
    let archivedAt: number | undefined;
    if (value.version === 1) {
      if (!entry || typeof entry !== 'object' || !('name' in entry) || !('query' in entry)
        || Object.keys(entry).length !== 2) throw new Error('Invalid presets');
      ({ name, query } = entry);
    } else {
      if (!Array.isArray(entry) || (entry.length !== 2 && entry.length !== 3)) throw new Error('Invalid presets');
      [name, query] = entry;
      if (entry.length === 3) {
        const time: unknown = entry[2];
        if (typeof time !== 'number' || !Number.isSafeInteger(time) || time <= 0) throw new Error('Invalid presets');
        archivedAt = time;
      }
    }
    if (!validText(name, WORK_FILTER_NAME_LIMIT) || !validText(query, WORK_FILTER_QUERY_LIMIT)) throw new Error('Invalid presets');
    const pair = workFilterArchiveKey({ name, query });
    // Independent app versions may archive different filters with the same
    // name or search. Preserve both when merging their archives.
    if (archiveStore ? pairs.has(pair) : names.has(normalized(name)) || queries.has(normalized(query))) {
      throw new Error('Invalid presets');
    }
    names.add(normalized(name));
    queries.add(normalized(query));
    pairs.add(pair);
    if (archivedAt === undefined) presets.push({ name, query });
    else archived.push({ name, query, archivedAt });
  }
  if (presets.length > WORK_FILTER_LIMIT) throw new Error('Invalid presets');
  return { presets, archived, version: value.version };
}

function samePreset(a: WorkFilterPreset, b: WorkFilterPreset): boolean {
  return a.name === b.name && a.query === b.query;
}

export function workFilterArchiveKey({ name, query }: WorkFilterPreset): string {
  return JSON.stringify([name, query]);
}

function mergeArchive(first: ArchivedPreset[], second: ArchivedPreset[]): ArchivedPreset[] {
  const byPair = new Map<string, ArchivedPreset>();
  for (const entry of [...first, ...second]) {
    const key = workFilterArchiveKey(entry);
    if ((byPair.get(key)?.archivedAt ?? 0) < entry.archivedAt) byPair.set(key, entry);
  }
  return [...byPair.values()];
}

function clashes(a: WorkFilterPreset, b: WorkFilterPreset): boolean {
  return normalized(a.name) === normalized(b.name) || normalized(a.query) === normalized(b.query);
}

/** Owns one authorized scope. Hydration never writes the member's active query. */
export class WorkFilterPresets {
  private state: PresetState = { presets: [], archived: [], ready: false, saving: false, message: null };
  private listeners = new Set<() => void>();
  private loadRevision = 0;
  private snapshotRevision = 0;
  private gate: ScopeGate;
  private archiveCleanupPending = false;
  private archiveRecovery: { combined: ArchivedPreset[]; separate: ArchivedPreset[] } | null = null;
  constructor(private scope: string, private storage: PreferenceStorage = protectedStorage) {
    this.gate = gateFor(storage, scope);
  }
  getSnapshot = (): PresetState => this.state;
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  private publish(next: PresetState): void {
    this.state = next;
    this.listeners.forEach((listener) => listener());
  }
  private async write(value: string, archive = false): Promise<void> {
    await this.storage.setItem(this.scope, value, archive);
    this.gate.revision += 1;
  }
  private publishLoaded(lists: FilterLists, message: string | null = null): void {
    this.snapshotRevision = this.gate.revision;
    this.publish({ ...lists, ready: true, saving: false, message });
  }
  async load(): Promise<void> {
    if (this.state.saving) return;
    const revision = ++this.loadRevision;
    this.publish({ presets: [], archived: [], ready: false, saving: false, message: null });
    await runInScope(this.gate, () => this.loadLocked(revision));
  }
  private async loadLocked(revision: number): Promise<void> {
    if (revision !== this.loadRevision) return;
    let raw: string | null;
    let archiveRaw: string | null;
    try {
      raw = await this.storage.getItem(this.scope);
      if (revision !== this.loadRevision) return;
      archiveRaw = await this.storage.getItem(this.scope, true);
    } catch {
      // A failed read tells us nothing about the durable list. Mutations must
      // wait for a successful retry, rather than replacing it with an empty list.
      if (revision === this.loadRevision) this.publishUnavailable();
      return;
    }
    if (revision !== this.loadRevision) return;
    let active: ReturnType<typeof parse> = { presets: [], archived: [], version: 1 };
    try { if (raw !== null) active = parse(raw); }
    catch {
      if (archiveRaw === null) {
        this.archiveRecovery = null;
        this.archiveCleanupPending = false;
        this.publishLoaded({ presets: [], archived: [] },
          'Saved filters could not be restored. No saved filter was applied; you can still filter campaign work.');
        return;
      }
      // Do not erase a separate archive if the active list cannot be read.
      this.publishUnavailable();
      return;
    }
    try {
      const stored = archiveRaw === null ? null : parse(archiveRaw, true);
      if (stored && (stored.version !== 2 || stored.presets.length)) throw new Error('Invalid archive');
      const separate = stored?.archived ?? [];
      const copies = mergeArchive(separate, active.archived);
      // A move copies to its destination first. If the second write was
      // interrupted, the active list wins and the duplicate is safe to drop.
      const archived = copies.filter((entry) => !active.presets.some((preset) => samePreset(preset, entry)));
      const activeV1 = serializeActive(active.presets);
      this.archiveCleanupPending = false;
      this.archiveRecovery = null;
      if (active.version === 2 && utf8Bytes(activeV1) <= STORAGE_BYTES) {
        if (utf8Bytes(compactValue({ presets: [], archived })) > STORAGE_BYTES) {
          // Don't overwrite either source with a partial merge. The person
          // can remove one archived filter at a time to clear the overflow.
          this.archiveRecovery = { combined: active.archived, separate };
          this.publishLoaded({ presets: active.presets, archived }, ARCHIVE_RECOVERY);
          return;
        }
        if (archived.length || archiveRaw !== null) await this.write(serializeArchive(archived), true);
        await this.write(activeV1);
      } else if (archived.length < copies.length) {
        await this.write(serializeArchive(archived), true)
          .catch(() => { this.archiveCleanupPending = true; });
      }
      // A compact v2 value can be a few bytes too large for v1. Keep reading
      // that value intact until archiving or a shorter name makes it fit.
      this.publishLoaded({ presets: active.presets, archived });
    } catch {
      this.publishUnavailable();
    }
  }
  private publishUnavailable(message = 'Saved filters could not be restored. Retry before changing saved filters; you can still filter campaign work.'): void {
    this.publish({ presets: [], archived: [], ready: false, saving: false,
      message });
  }

  private async purgeRecovery(target: ArchivedPreset): Promise<void> {
    const recovery = this.archiveRecovery;
    if (!recovery) return;
    const keep = (entry: ArchivedPreset) => !samePreset(entry, target);
    if (recovery.separate.some((entry) => samePreset(entry, target))) {
      await this.write(serializeArchive(recovery.separate.filter(keep)), true);
    }
    if (recovery.combined.some((entry) => samePreset(entry, target))) {
      // This is still the old compatible combined value, only shorter.
      await this.write(compactValue({
        presets: this.state.presets, archived: recovery.combined.filter(keep),
      }));
    }
  }

  async change(action: 'save' | 'rename' | 'archive' | 'restore' | 'purge', name: string, query = '', previousName = ''): Promise<boolean> {
    if (!this.state.ready || this.state.saving) return false;
    this.publish({ ...this.state, saving: true });
    return runInScope(this.gate, async () => {
      if (this.snapshotRevision !== this.gate.revision) {
        this.publishUnavailable(FILTERS_CHANGED);
        return false;
      }
      try { return await this.changeLocked(action, name, query, previousName); }
      finally { this.snapshotRevision = this.gate.revision; }
    });
  }
  private async changeLocked(action: 'save' | 'rename' | 'archive' | 'restore' | 'purge', name: string, query: string, previousName: string): Promise<boolean> {
    try {
      const nextName = name.trim();
      const nextQuery = query.trim();
      let { presets, archived } = this.state;
      if (this.archiveRecovery && action !== 'purge') throw new Error(ARCHIVE_RECOVERY);
      if (action === 'save' || action === 'rename') {
        if (!validText(nextName, WORK_FILTER_NAME_LIMIT)) throw new Error('Enter a name of 1–32 characters.');
        const renamed = action === 'rename' ? previousName : null;
        if (presets.some((preset) => preset.name !== renamed && normalized(preset.name) === normalized(nextName))) {
          throw new Error('A saved filter already has that name.');
        }
        if (archived.some((preset) => normalized(preset.name) === normalized(nextName))) {
          throw new Error('An archived filter already has that name. Restore it or use another name.');
        }
      }
      if ((action === 'save' || action === 'restore') && presets.length >= WORK_FILTER_LIMIT) {
        throw new Error('Archive a saved filter before adding or restoring another.');
      }
      if (action === 'save') {
        if (!validText(nextQuery, WORK_FILTER_QUERY_LIMIT)) throw new Error('Enter a filter of 1–160 characters.');
        if (presets.some((preset) => normalized(preset.query) === normalized(nextQuery))) throw new Error('That filter is already saved.');
        if (archived.some((preset) => normalized(preset.query) === normalized(nextQuery))) throw new Error('That filter is archived. Restore it to use it again.');
        presets = [...presets, { name: nextName, query: nextQuery }];
      } else if (action === 'restore' || action === 'purge') {
        const matches = archived.filter((preset) => preset.name === name && (!query || preset.query === query));
        const target = matches.length === 1 ? matches[0] : null;
        if (!target) throw new Error('That archived filter is unavailable.');
        if (this.archiveRecovery) {
          ++this.loadRevision;
          this.publish({ ...this.state, saving: true, message: null });
          try { await this.purgeRecovery(target); }
          catch { throw new Error('Saved filters could not be updated on this device. Your current filter is still available.'); }
          await this.loadLocked(++this.loadRevision);
          if (this.state.ready && !this.state.message) this.publish({ ...this.state, message: 'Archived filter permanently deleted.' });
          return true;
        }
        if (action === 'restore') {
          if (presets.some((preset) => clashes(preset, target))) {
            throw new Error('A saved filter already uses this name or search. Rename or archive it before restoring this filter.');
          }
          presets = [...presets, { name: target.name, query: target.query }];
        }
        archived = archived.filter((preset) => preset !== target);
      } else {
        const target = presets.find((preset) => preset.name === (action === 'rename' ? previousName : name));
        if (!target) throw new Error('That saved filter is unavailable.');
        if (action === 'archive') {
          if (archived.some((preset) => clashes(preset, target))) {
            throw new Error('The archive already has a filter with this name or search. Permanently delete that archived filter to make room.');
          }
          presets = presets.filter((preset) => preset !== target);
          // The scope already identifies the only account that can archive it.
          archived = [...archived, { ...target, archivedAt: Date.now() }];
        } else {
          presets = presets.map((preset) => preset === target ? { name: nextName, query: preset.query } : preset);
        }
      }
      const activeValue = action === 'purge' ? null : serializeActive(presets);
      if (activeValue !== null && utf8Bytes(activeValue) > STORAGE_BYTES) {
        throw new Error('Shorten a filter or name before saving another preset.');
      }
      const archiveValue = action === 'archive' || action === 'restore' || action === 'purge'
        ? serializeArchive(archived) : null;
      ++this.loadRevision;
      this.publish({ ...this.state, saving: true, message: null });
      try {
        if (archiveValue !== null && action !== 'restore') {
          await this.write(archiveValue, true);
          this.archiveCleanupPending = action === 'archive';
        } else if (this.archiveCleanupPending) {
          // Clear any interrupted move before a rename can make its shadow
          // look like a distinct archived filter.
          await this.write(serializeArchive(this.state.archived), true);
          this.archiveCleanupPending = false;
        }
        if (activeValue !== null) await this.write(activeValue);
        if (action === 'archive') this.archiveCleanupPending = false;
        // After this active write the restore has committed. A failed cleanup
        // leaves a shadow copy, which load removes without hiding active work.
        if (archiveValue !== null && action === 'restore') {
          await this.write(archiveValue, true)
            .catch(() => { this.archiveCleanupPending = true; });
        }
      }
      catch { throw new Error('Saved filters could not be updated on this device. Your current filter is still available.'); }
      const message = action === 'archive' ? 'Filter archived.' : action === 'restore' ? 'Filter restored.'
        : action === 'purge' ? 'Archived filter permanently deleted.' : 'Filter saved.';
      this.publishLoaded({ presets, archived }, message);
      return true;
    } catch (error) {
      this.publish({ ...this.state, saving: false, message: error instanceof Error ? error.message : 'Saved filters could not be updated.' });
      return false;
    }
  }
}

/** Only narrows the freshly authorized rows. Source links always keep their exact target. */
export function filterCurrentWorkTasks<T extends { id: string; identifier: string; title: string; workstream: string; status: string }>(
  tasks: T[], query: string, sourceID?: string,
): T[] {
  return tasks.filter((task) => sourceID ? task.id === sourceID
    : `${task.identifier} ${task.title} ${task.workstream} ${task.status}`.toLowerCase().includes(normalized(query)));
}
