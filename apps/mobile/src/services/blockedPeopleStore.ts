// #16465: whom this person blocked, as the server last said, for a start of the
// app at which that list cannot be read. Without it every post of a blocked
// person would show in full until a read works. One secure-storage value on this
// phone only, for one account, with a list per union: account ids and no name,
// and who of them held an office, in which chapter and in which sign-in. The
// people are the same in every union, the server's list has no union; an office
// is known only in the union it was read in.
// Sign-out and account deletion delete it, and so does another account.
import type { ChannelBlocks } from '../../../../src/features/messaging/channelBlocks.js';

/** partial: the channel says that the list could not be read. Somebody blocked may be missing (the list was too long to keep, or only a block made before any list was read is known), or somebody came from another union and may hold an office here. */
export type KeptBlocks = ChannelBlocks & { login?: string; partial?: true };
type Office = { chapterId: string; login: string };
type Kept = { account: string; unions: Map<string, KeptBlocks> };

export const BLOCKED_PEOPLE_SECURE_KEY = 'org.unionground.app.blocked-people-v1';
const ACCOUNT = /^[A-Za-z0-9-]{1,64}$/;
const PERSON = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
// Secure storage takes about 2,000 bytes for one value. Of more blocked people
// than this the rest show again after a start without the list, and the channel
// says that this can be. The server's list has them all.
const MAX_PEOPLE = 40;
const MAX_LENGTH = 2_000;

const items = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

function readList(value: unknown): KeptBlocks | null {
  if (!value || typeof value !== 'object') return null;
  const { p, o, c, l, x } = value as { p?: unknown; o?: unknown; c?: unknown; l?: unknown; x?: unknown };
  const people = items(p).flatMap((id): string[] => (typeof id === 'string' && PERSON.test(id) ? [id] : []));
  if (!people.length) return null;
  const official = items(o).flatMap((at): string[] => (typeof at === 'number' && people[at] ? [people[at]] : []));
  // `o` holds places in `p`. An office without its chapter and its sign-in says nothing.
  const placed = typeof c === 'string' && c && typeof l === 'string' && l;
  const list: KeptBlocks = { people, official: placed ? official : [], ...(placed ? { chapterId: c, login: l } : {}) };
  return x === 1 ? { ...list, partial: true } : list;
}

function readKept(raw: string | null): Kept | null {
  let value: unknown = null;
  try { value = raw ? JSON.parse(raw) : null; } catch {
    return null; // swallow-ok: damaged storage is no list, and the next read of the server writes it again
  }
  if (!value || typeof value !== 'object') return null;
  const { a, u } = value as { a?: unknown; u?: unknown };
  if (typeof a !== 'string' || !u || typeof u !== 'object') return null;
  const unions = new Map<string, KeptBlocks>();
  for (const [union, stored] of Object.entries(u as Record<string, unknown>)) {
    const list = readList(stored);
    if (list) unions.set(union, list);
  }
  return { account: a, unions };
}

/** The newest union is last. The oldest ones leave when the value would get too long. */
function written({ account, unions }: Kept): string | null {
  const lists = [...unions].map(([union, list]): [string, object] => {
    const people = list.people.slice(-MAX_PEOPLE);
    return [union, { p: people, o: list.official.map((id) => people.indexOf(id)).filter((at) => at >= 0), c: list.chapterId, l: list.login, ...(list.partial || list.people.length > MAX_PEOPLE ? { x: 1 } : {}) }];
  });
  while (lists.length) {
    const value = JSON.stringify({ a: account, u: Object.fromEntries(lists) });
    if (value.length <= MAX_LENGTH || lists.length === 1) return value;
    lists.shift();
  }
  return null;
}

// The account and union the app has open. Without a union nothing is kept or read.
// waited: the one wait for a union that is not known yet is over.
let open: { userID: string; organizationID: string | null; waited?: boolean } | null = null;
const unionOf = (userID: string) => (open?.userID === userID && ACCOUNT.test(userID) ? open.organizationID : null);

// At a start the channels are read before the app knows the union.
const UNION_WAIT_MS = 3_000;
const unionListeners = new Set<(userID: string) => void>();
/** Called once when the union of the account now open becomes known. */
export function onBlockedPeopleUnion(listener: (userID: string) => void): () => void {
  unionListeners.add(listener);
  return () => { unionListeners.delete(listener); };
}
async function unionSoon(userID: string): Promise<string | null> {
  const account = open;
  if (account?.userID === userID && !account.organizationID && !account.waited) {
    await new Promise<void>((resolve) => {
      const done = () => { clearTimeout(timer); stop(); resolve(); };
      const timer = setTimeout(done, UNION_WAIT_MS);
      const stop = onBlockedPeopleUnion(done);
    });
    account.waited = true;
  }
  return unionOf(userID);
}

// Reads, saves and the sign-out delete share one queue, so a save that was
// already under way cannot bring a deleted list back.
let tail: Promise<unknown> = Promise.resolve();
const signOuts = new Map<string, number>();
function inOrder<T>(work: (SecureStore: typeof import('expo-secure-store')) => Promise<T>): Promise<T> {
  const step = async () => work(await import('expo-secure-store'));
  const run = tail.then(step, step);
  tail = run.catch(() => undefined); // swallow-ok: only the queue moves on; the caller still gets the failure
  return run;
}

// A block belongs to the account, so the lists kept for its other unions follow with the same people. Whether
// somebody new holds an office there is not known.
function follow(list: KeptBlocks, people: readonly string[]): KeptBlocks {
  const { partial, ...rest } = list;
  const someoneNew = people.some((id) => !list.people.includes(id));
  return { ...rest, people, official: list.official.filter((id) => people.includes(id)), ...(partial || someoneNew ? { partial: true } : {}) };
}
// Nothing kept for a union: the people of the union read last, whose offices say nothing there.
function lent(unions: Map<string, KeptBlocks>): KeptBlocks | null {
  const last = [...unions.values()].at(-1);
  return last ? { people: last.people, official: [], partial: true } : null;
}
function change(userID: string, next: (list: KeptBlocks | null) => KeptBlocks | null, elsewhere: (list: KeptBlocks) => KeptBlocks | null): Promise<void> {
  const union = unionOf(userID);
  if (!union) return Promise.resolve();
  const signOut = signOuts.get(userID);
  return inOrder(async (SecureStore) => {
    // Deleted at sign-out since: nothing is written any more.
    if (signOuts.get(userID) !== signOut) return;
    const raw = await SecureStore.getItemAsync(BLOCKED_PEOPLE_SECURE_KEY);
    const stored = readKept(raw);
    const unions = stored?.account === userID ? stored.unions : new Map<string, KeptBlocks>();
    const list = next(unions.get(union) ?? lent(unions));
    unions.delete(union);
    for (const [other, kept] of [...unions]) {
      const same = elsewhere(kept);
      if (same?.people.length) unions.set(other, same);
      else unions.delete(other);
    }
    if (list?.people.length) unions.set(union, list);
    const value = written({ account: userID, unions });
    if (value === raw) return;
    if (value === null) await SecureStore.deleteItemAsync(BLOCKED_PEOPLE_SECURE_KEY);
    else await SecureStore.setItemAsync(BLOCKED_PEOPLE_SECURE_KEY, value, { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY });
  }).catch(() => undefined); // swallow-ok: the next list the server gives is written again, and the server keeps the block itself
}

/** The account and union now open; null while the union is not known. What another account left on this phone is deleted. */
export function openBlockedPeople(userID: string, organizationID: string | null): Promise<void> {
  const known = open?.userID === userID ? open.organizationID : null;
  if (organizationID || open?.userID !== userID) open = { userID, organizationID };
  const cleaned = inOrder(async (SecureStore) => {
    const raw = await SecureStore.getItemAsync(BLOCKED_PEOPLE_SECURE_KEY);
    if (raw && readKept(raw)?.account !== userID) await SecureStore.deleteItemAsync(BLOCKED_PEOPLE_SECURE_KEY);
  }).catch(() => undefined); // swallow-ok: another account's list is never read or kept, and the next save replaces it
  if (organizationID && !known) for (const listener of [...unionListeners]) listener(userID);
  return cleaned;
}

/** The list kept for this account in the open union, or null: none was kept, or this phone cannot give it. */
export async function readBlockedPeople(userID: string): Promise<KeptBlocks | null> {
  const union = await unionSoon(userID);
  if (!union) return null;
  return inOrder(async (SecureStore) => {
    const stored = readKept(await SecureStore.getItemAsync(BLOCKED_PEOPLE_SECURE_KEY));
    if (stored?.account !== userID) return null;
    return stored.unions.get(union) ?? lent(stored.unions);
  }).catch(() => null); // swallow-ok: the channel then says that the list could not be read
}

/** Keeps the server's list, also a shorter one. An empty one, or a server without the list, leaves nothing. */
export function keepBlockedPeople(userID: string, blocks: ChannelBlocks & { login?: string } | null): Promise<void> {
  return change(userID, () => blocks && { people: blocks.people, official: blocks.official, chapterId: blocks.chapterId, login: blocks.login },
    (list) => blocks && follow(list, blocks.people));
}

/** One block or its end, confirmed before any list was read: adds or takes this person and leaves everybody else. */
export function changeBlockedPerson(userID: string, personID: string, blocked: boolean, office?: Office): Promise<void> {
  const others = (ids: readonly string[]) => ids.filter((id) => id !== personID);
  const withPerson = (people: readonly string[]) => [...others(people), ...(blocked ? [personID] : [])];
  return change(userID, (list) => {
    if (!list && !blocked) return null;
    const known: KeptBlocks = list ?? { people: [], official: [], partial: true };
    const sameOffice = !office || (office.chapterId === known.chapterId && office.login === known.login);
    // The list takes the office's chapter and sign-in, in which nobody asked for the offices of the others.
    const othersUnknown = !sameOffice && others(known.people).length > 0;
    return {
      ...known, ...(blocked && office ? office : {}),
      people: withPerson(known.people),
      official: [...(sameOffice ? others(known.official) : []), ...(blocked && office ? [personID] : [])],
      ...(othersUnknown ? { partial: true } : {}),
    };
  }, (list) => follow(list, withPerson(list.people)));
}

/** Sign-out and account deletion. Rejects so the clean-up is tried again; another account's list stays. */
export function forgetBlockedPeople(userID: string): Promise<void> {
  signOuts.set(userID, (signOuts.get(userID) ?? 0) + 1);
  // A channel read still on its way must not write the list back; the next sign-in opens the account again.
  if (open?.userID === userID) open = null;
  return inOrder(async (SecureStore) => {
    const raw = await SecureStore.getItemAsync(BLOCKED_PEOPLE_SECURE_KEY);
    const account = readKept(raw)?.account;
    if (raw && (!account || account === userID)) await SecureStore.deleteItemAsync(BLOCKED_PEOPLE_SECURE_KEY);
  });
}
