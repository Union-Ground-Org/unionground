import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const device = vi.hoisted(() => ({ values: new Map<string, string>(), refuse: false, writes: 0 }));
vi.mock('expo-secure-store', () => {
  const allowed = () => { if (device.refuse) throw new Error('locked'); };
  return {
    WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'device',
    getItemAsync: async (key: string) => { allowed(); return device.values.get(key) ?? null; },
    setItemAsync: async (key: string, value: string, options: { keychainAccessible?: string }) => {
      allowed(); expect(options.keychainAccessible).toBe('device'); device.writes += 1; device.values.set(key, value);
    },
    deleteItemAsync: async (key: string) => { allowed(); device.values.delete(key); },
  };
});
import { BLOCKED_PEOPLE_SECURE_KEY as KEY, changeBlockedPerson, forgetBlockedPeople, keepBlockedPeople, openBlockedPeople, readBlockedPeople } from './blockedPeopleStore';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const list = { people: [id(1), id(2)], official: [id(2)], chapterId: 'chapter-a', login: id(9) };
beforeEach(async () => { device.refuse = false; device.values.clear(); await openBlockedPeople('ann', 'union-1'); device.writes = 0; });

it('gives a list back to its own account only, writes the same list once, and lends the people to a union without a list', async () => {
  await keepBlockedPeople('ann', list);
  await keepBlockedPeople('ann', { ...list });
  expect(device.writes).toBe(1);
  expect(await readBlockedPeople('ann')).toEqual(list);
  expect(await readBlockedPeople('ben')).toBeNull();
  await openBlockedPeople('ann', 'union-2');
  // The people are the same in every union; who holds an office here is not known, and the list says so.
  expect(await readBlockedPeople('ann')).toEqual({ people: list.people, official: [], partial: true });
  expect(device.writes).toBe(1);
});

it('lets the lists kept for other unions follow: a block belongs to the account, an office to its campaign', async () => {
  const inUnion = async (union: string) => { await openBlockedPeople('ann', union); return readBlockedPeople('ann'); };
  await keepBlockedPeople('ann', list);
  await openBlockedPeople('ann', 'union-2');
  await keepBlockedPeople('ann', { people: [id(2), id(3)], official: [id(3)], chapterId: 'chapter-b', login: id(9) });
  // Somebody new there may hold an office in it: the list is not called whole any more.
  expect(await inUnion('union-1')).toEqual({ ...list, people: [id(2), id(3)], partial: true });
  expect(await inUnion('union-2')).toEqual({ people: [id(2), id(3)], official: [id(3)], chapterId: 'chapter-b', login: id(9) });
  await changeBlockedPerson('ann', id(4), true);
  await changeBlockedPerson('ann', id(2), false);
  expect(await inUnion('union-1')).toEqual({ people: [id(3), id(4)], official: [], chapterId: 'chapter-a', login: id(9), partial: true });
  // The end of a block alone brings nobody new: the other list stays as whole as it was.
  await keepBlockedPeople('ann', { people: [id(3), id(4)], official: [] });
  await openBlockedPeople('ann', 'union-2');
  await changeBlockedPerson('ann', id(3), false);
  expect(await inUnion('union-1')).toEqual({ people: [id(4)], official: [] });
  await keepBlockedPeople('ann', { people: [], official: [] });
  expect(device.values.size).toBe(0);
});

it('adds a block, or takes one away, from the people lent to a union without a list, also for the next union', async () => {
  await keepBlockedPeople('ann', list);
  await openBlockedPeople('ann', 'union-2');
  await changeBlockedPerson('ann', id(3), true);
  const all = { people: [id(1), id(2), id(3)], official: [], partial: true };
  expect(await readBlockedPeople('ann')).toEqual(all);
  await openBlockedPeople('ann', 'union-3');
  expect(await readBlockedPeople('ann')).toEqual(all);
  await changeBlockedPerson('ann', id(1), false);
  expect(await readBlockedPeople('ann')).toEqual({ ...all, people: [id(2), id(3)] });
});

afterEach(() => { vi.useRealTimers(); });

it('keeps and reads nothing while the union is not known, and waits for it once, for three seconds', async () => {
  vi.useFakeTimers();
  await openBlockedPeople('ben', null);
  await keepBlockedPeople('ben', list);
  expect(device.values.size).toBe(0);
  const read = readBlockedPeople('ben');
  await vi.advanceTimersByTimeAsync(2_900);
  expect(vi.getTimerCount()).toBe(1);
  await vi.advanceTimersByTimeAsync(100);
  expect(await read).toBeNull();
  expect(await readBlockedPeople('ben')).toBeNull();
  // The same account with its union unknown for a moment keeps the one it had.
  await openBlockedPeople('ben', 'union-1');
  await openBlockedPeople('ben', null);
  await keepBlockedPeople('ben', list);
  expect(await readBlockedPeople('ben')).toEqual(list);
});

it('deletes what another account left as soon as an account opens, also without a union', async () => {
  for (const union of ['union-1', null]) {
    await openBlockedPeople('ann', 'union-1');
    await keepBlockedPeople('ann', list);
    expect(device.values.size).toBe(1);
    await openBlockedPeople('ben', union);
    expect(device.values.size).toBe(0);
  }
});

it('leaves nothing on the phone when nobody is blocked any more, or the server has no list', async () => {
  for (const none of [{ people: [], official: [] }, null]) {
    await keepBlockedPeople('ann', list);
    await keepBlockedPeople('ann', none);
    expect(device.values.size).toBe(0);
  }
});

it('changes one person and leaves everybody else', async () => {
  await keepBlockedPeople('ann', list);
  await changeBlockedPerson('ann', id(3), true);
  expect(await readBlockedPeople('ann')).toEqual({ ...list, people: [id(1), id(2), id(3)] });
  await changeBlockedPerson('ann', id(4), true, { chapterId: 'chapter-a', login: id(9) });
  expect(await readBlockedPeople('ann')).toEqual({ ...list, people: [id(1), id(2), id(3), id(4)], official: [id(2), id(4)] });
  await changeBlockedPerson('ann', id(2), false);
  expect(await readBlockedPeople('ann')).toEqual({ ...list, people: [id(1), id(3), id(4)], official: [id(4)] });
  // An office of another sign-in or chapter takes the earlier ones with it, never the people. Nobody asked for those of
  // the others there, so the list is not whole.
  await changeBlockedPerson('ann', id(5), true, { chapterId: 'chapter-b', login: id(9) });
  expect(await readBlockedPeople('ann')).toEqual({ people: [id(1), id(3), id(4), id(5)], official: [id(5)], chapterId: 'chapter-b', login: id(9), partial: true });
  // With nobody else in it nothing is unknown.
  await keepBlockedPeople('ann', { ...list, people: [id(5)], official: [] });
  await changeBlockedPerson('ann', id(5), true, { chapterId: 'chapter-b', login: id(9) });
  expect(await readBlockedPeople('ann')).toEqual({ people: [id(5)], official: [id(5)], chapterId: 'chapter-b', login: id(9) });
});

it('says that a list is not whole when a block came before any list, until the server gives one', async () => {
  await changeBlockedPerson('ann', id(1), false);
  expect(device.values.size).toBe(0);
  await changeBlockedPerson('ann', id(1), true);
  await changeBlockedPerson('ann', id(2), true);
  expect(await readBlockedPeople('ann')).toEqual({ people: [id(1), id(2)], official: [], partial: true });
  await keepBlockedPeople('ann', { people: [id(2)], official: [] });
  expect(await readBlockedPeople('ann')).toEqual({ people: [id(2)], official: [] });
});

it('deletes the list at sign-out for good, also with a save under way or one that comes after, and says when it could not', async () => {
  for (const late of [() => keepBlockedPeople('ann', list), () => changeBlockedPerson('ann', id(1), true)]) {
    const save = late();
    await forgetBlockedPeople('ann');
    await save;
    await late();
    expect(device.values.size).toBe(0);
    await openBlockedPeople('ann', 'union-1');
  }
  await keepBlockedPeople('ann', list);
  device.refuse = true;
  await expect(forgetBlockedPeople('ann')).rejects.toThrow('locked');
});

it('leaves the list of the account now open when an earlier sign-out is cleaned up late', async () => {
  await openBlockedPeople('ben', 'union-1');
  await keepBlockedPeople('ben', list);
  await forgetBlockedPeople('ann');
  expect(await readBlockedPeople('ben')).toEqual(list);
});

it('is opened by the account and union on screen, and deleted by the clean-up of sign-out and account deletion', () => {
  const provider = readFileSync(join(import.meta.dirname, '../state/AppProvider.tsx'), 'utf8');
  expect(provider).toMatch(/purgeCaptures: async \(userID, isCurrent\) => \{[^}]*forgetBlockedPeople\(userID\)[^}]*if \(!\(await forgotten\)\) throw/u);
  expect(provider).toMatch(/if \(analyticsUserID\) void openBlockedPeople\(analyticsUserID, organizationID\);\s*\}, \[analyticsUserID, organizationID\]\);/u);
  expect(provider).toMatch(/accountLocalTeardown\.request\(userID, stillDeleted\)/u);
});

it('is in no backup of the phone', () => {
  const config = readFileSync(join(import.meta.dirname, '../../app.config.ts'), 'utf8');
  expect(config).toMatch(/\n {4}allowBackup: false,/u);
  expect(config).toMatch(/configureAndroidBackup: false/u);
});

it('keeps an office only with its campaign and sign-in, and reads damaged storage as no list', async () => {
  await keepBlockedPeople('ann', { people: list.people, official: list.official, chapterId: 'chapter-a' });
  expect(await readBlockedPeople('ann')).toEqual({ people: list.people, official: [] });
  for (const raw of ['{', '7', '{"p":["Pat"]}', '{"a":"ann","u":7}', '{"a":"ann","u":{"union-1":{"p":["Pat"]}}}', '{"a":"ann","u":{"union-1":{"p":7,"o":[0]}}}']) {
    device.values.set(KEY, raw);
    expect(await readBlockedPeople('ann')).toBeNull();
    await keepBlockedPeople('ann', list);
    expect(await readBlockedPeople('ann')).toEqual(list);
  }
  device.refuse = true;
  expect(await readBlockedPeople('ann')).toBeNull();
});

it('stays inside what secure storage takes, says that a cut list is not whole, and tries a refused save again', async () => {
  const people = Array.from({ length: 200 }, (_unused, n) => id(n));
  const long = { people, official: people, chapterId: id(8), login: id(9) };
  for (const union of [id(6), id(7)]) {
    await openBlockedPeople(id(5), union);
    await keepBlockedPeople(id(5), long);
    expect(device.values.get(KEY)!.length).toBeLessThanOrEqual(2_000);
    expect(await readBlockedPeople(id(5))).toMatchObject({ people: people.slice(-40), partial: true });
  }
  // Two such lists do not fit: the union opened last keeps its own, and lends its people.
  await openBlockedPeople(id(5), id(6));
  expect(await readBlockedPeople(id(5))).toEqual({ people: people.slice(-40), official: [], partial: true });
  device.refuse = true;
  await keepBlockedPeople(id(5), list);
  device.refuse = false;
  await keepBlockedPeople(id(5), list);
  expect(await readBlockedPeople(id(5))).toEqual(list);
});
