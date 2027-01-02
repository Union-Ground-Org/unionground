import { vi } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { createMemberSessionLoader } from "../../src/lib/memberSessionLoader.js";
import { POSTGREST_MAX_ROWS as cap } from "../../src/lib/boundedPage.js";
const owner = 'member-own';
let clients = 0;
const at = '2026-12-01T12:00:00Z';
const conv = (i, fields = {}) => ({ id: `c-${String(i).padStart(5, '0')}`, user_id: owner,
  title: `Steward ${i}`, initials: 'ST', created_at: at, updated_at: new Date(Date.parse(at) - i * 1000).toISOString(), ...fields });
// Real Supabase query builder and real session loader. The only server is this
// in-process fetch fixture: cap/order/filters are applied BEFORE returning JSON.
function backend(ownCount, { role = 'member', tied = false, reverse = false, unread = [ownCount - 1], foreign = true, userId = owner, loaderOptions = {} } = {}) {
  const owner = userId;
  let intercept = null;
  const own = Array.from({ length: ownCount }, (_, i) => conv(i, { ...(tied ? { updated_at: at } : {}), user_id: owner }));
  const others = foreign ? [conv(99999, { user_id: 'foreign-member', updated_at: '2026-12-12T12:00:00Z' })] : [];
  const rows = [...(reverse ? [...own].reverse() : own), ...others];
  const messages = [...own.filter((_, i) => unread.includes(i)), ...others].map(c => ({
    id: `message-${c.id}`, conversation_id: c.id, user_id: c.user_id, sender_kind: 'steward',
    sender_name: c.title, body: `Late note ${c.id}`, created_at: c.updated_at, read_at: null, redacted_at: null,
  }));
  const calls = [];
  const fetch = vi.fn(async (input, init = {}) => {
    const url = new URL(String(input));
    if (url.origin !== 'https://offline-cap.invalid') throw new Error('Hosted request blocked');
    const table = url.pathname.split('/').at(-1);
    const call = { table, url, method: init.method || 'GET', body: init.body ? JSON.parse(init.body) : null };
    calls.push(call);
    const intercepted = await intercept?.(call);
    if (intercepted) return intercepted;
    // Each filter is parsed once per request, not once per row: re-splitting a
    // 100-id in.() list for each of 10,000 rows on each of 100 summary batches
    // took the 10,000-row test past the loader's 10 s deadline under coverage.
    const tests = [...url.searchParams].map(([key, term]) => {
      if (key === 'or') return row => expressionMatches(row, term.slice(1, -1), false);
      if (term.startsWith('eq.')) { const value = term.slice(3); return row => String(row[key]) === value; }
      if (term.startsWith('gt.')) { const value = term.slice(3); return row => row[key] > value; }
      if (term.startsWith('is.')) return term.slice(3) === 'null' ? row => row[key] == null : null;
      if (term.startsWith('in.')) { const values = new Set(term.slice(4, -1).split(',').map(x => x.replaceAll('"', ''))); return row => values.has(String(row[key])); }
      return null;
    }).filter(Boolean);
    const filter = (data) => data.filter(row => tests.every(test => test(row)));
    let data = [];
    if (url.pathname.includes('/rpc/')) data = table === 'get_my_chapter_memberships' ? [{
      chapterId: 'chapter-own', organizationId: '11111111-1111-4111-8111-111111111111', selected: true,
      roles: [role], organizationRoles: role === 'admin' ? ['admin'] : [], chapterRoles: role === 'steward' ? ['steward'] : [],
    }] : table === 'get_my_channel_blocks' ? { people: [], official: [] } : null;
    else if (table === 'member_profiles') data = { id: owner, first_name: 'Offline', full_name: 'Offline Member', language: 'en', chapter_id: 'chapter-own' };
    else if (table === 'member_roles') data = [{ role: 'admin' }]; // stale legacy grant must not widen current tenant roles
    else if (table === 'member_conversations') data = filter(rows);
    else if (table === 'member_messages') {
      data = filter(messages);
      if (call.method === 'PATCH') for (const message of data) Object.assign(message, call.body);
    } else if (table === 'member_conversation_summaries') {
      // Model a security-invoker own-member view; its IN predicate is still
      // recorded and asserted, independently of a staff actor's broader RLS.
      data = filter(own.filter(c => c.user_id === owner).map(c => ({ conversation_id: c.id, latest_message: messages.find(m => m.conversation_id === c.id)?.body || null,
        unread_count: messages.filter(m => m.conversation_id === c.id && !m.read_at && !m.redacted_at).length })));
    }
    if (Array.isArray(data)) {
      const order = url.searchParams.get('order')?.split(',') ?? [];
      data = [...data].sort((a, b) => {
        for (const term of order) {
          const [key, direction] = term.split('.');
          const cmp = a[key] < b[key] ? -1 : a[key] > b[key] ? 1 : 0;
          if (cmp) return direction === 'desc' ? -cmp : cmp;
        }
        return 0;
      });
      const offset = Number(url.searchParams.get('offset') || 0);
      data = data.slice(offset, offset + Math.min(cap, Number(url.searchParams.get('limit') || cap)));
    }
    return new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } });
  });
  const client = createClient('https://offline-cap.invalid', 'offline-fixture-key', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: `offline-cap-${++clients}` }, global: { fetch },
  });
  const loader = createMemberSessionLoader(client, { id: owner }, { concurrency: 8, ...loaderOptions });
  return { loader, client, calls, own, messages, owner, setIntercept(fn) { intercept = fn; } };
}
function splitTerms(source) {
  const terms = []; let start = 0, depth = 0, quoted = false;
  for (let index = 0; index < source.length; index++) {
    const char = source[index];
    if (char === '"') quoted = !quoted;
    if (!quoted) {
      if (char === '(') depth++;
      if (char === ')') depth--;
      if (char === ',' && depth === 0) { terms.push(source.slice(start, index)); start = index + 1; }
    }
  }
  return [...terms, source.slice(start)];
}
function expressionMatches(row, source, all) {
  const answers = splitTerms(source).map(term => {
    if (term.startsWith('and(')) return expressionMatches(row, term.slice(4, -1), true);
    const [, key, op, text] = /^(\w+)\.(eq|lt|gt)\.(.*)$/.exec(term) || [];
    if (!key) throw new Error('Unsupported fixture predicate ' + term);
    const value = text.startsWith('"') ? JSON.parse(text) : text;
    return op === 'eq' ? row[key] === value : op === 'lt' ? row[key] < value : row[key] > value;
  });
  return all ? answers.every(Boolean) : answers.some(Boolean);
}

export { backend, cap };
