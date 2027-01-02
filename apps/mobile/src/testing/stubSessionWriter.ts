import type { Session, SupabaseClient } from '@supabase/supabase-js';
import type { MobileSessionWriter } from '../services/supabase';

// A protocol-test fixture, deliberately not an Auth substitute. Session race
// coverage uses the real SDK and captureSessionWriter in onlineWriters.session.
export function stubSessionWriter(getClient: () => unknown, userId = 'member-a'): MobileSessionWriter {
  return {
    userId,
    client: async () => {
      const client = getClient();
      if (!client) throw new Error('Test backend unavailable');
      return client as SupabaseClient;
    },
    session: async () => (await (getClient() as SupabaseClient).auth.getSession()).data.session as Session,
    isCurrent: async () => true,
    check: async () => 'current',
    acknowledged: async <T>(value: T) => ({ acknowledged: true, value, continuationCurrent: true }),
  };
}

/** An `rpc` stand-in whose request can be given a stop signal, as the real client's can. */
export function stoppableRpc<A extends unknown[], T>(rpc: (...args: A) => Promise<T>) {
  return (...args: A) => { const answer = rpc(...args); return Object.assign(answer, { abortSignal: () => answer }); };
}

type StoredRow = Record<string, unknown>;
type TableAnswer = { data: StoredRow[] | null; error: unknown };

/** `client.from` over rows a test holds, for a screen's look after a lost answer (#16114): the filters are applied as PostgREST applies them, newest order is the test's own. */
export function tableStandIn(read: (table: string, columns: string) => { rows: readonly StoredRow[]; error?: unknown }) {
  return (table: string) => {
    const filters: ((row: StoredRow) => boolean)[] = [];
    let most = Number.POSITIVE_INFINITY;
    let asked = '';
    const query = {
      select: (columns = '') => { asked = columns; return query; },
      order: () => query,
      eq: (column: string, value: unknown) => { filters.push((row) => row[column] === value); return query; },
      gt: (column: string, value: string) => { filters.push((row) => String(row[column]) > value); return query; },
      is: (column: string, value: unknown) => { filters.push((row) => (row[column] ?? null) === value); return query; },
      limit: (count: number) => { most = count; return query; },
      then: <T>(done: (answer: TableAnswer) => T, failed?: (reason: unknown) => T) => Promise.resolve().then((): TableAnswer => {
        const { rows, error } = read(table, asked);
        return error ? { data: null, error } : { data: rows.filter((row) => filters.every((keeps) => keeps(row))).slice(0, most), error: null };
      }).then(done, failed),
    };
    return query;
  };
}
