import { zoneForGroup } from '../../../../src/lib/groupTimeZoneModel.js';
import { isTimeZone } from '../../../../src/lib/zoneTime.js';
import { withReadDeadline } from '../lib/readDeadline';
import { businessRpc, businessRpcProvenance } from './businessWriters';
import { readGroupTimeZonesOutcome } from './groupTimeZones';
import type { MobileSessionWriter } from './supabase';

export type PersonalReminder = { id: string; title: string; remindAt: string };
export type PersonalReminderClock = { homeZone: string; viewerZone: string };

// Require a released, valid personal home clock. Never fall back to Eastern
// when group time zones are held, unreadable, or missing personTimeZone.
export async function readPersonalReminderClock(
  writer: MobileSessionWriter,
  chapterId: string | null = null,
): Promise<PersonalReminderClock> {
  const { zones, failed } = await withReadDeadline(readGroupTimeZonesOutcome(writer));
  const homeZone = zones.released && typeof zones.personTimeZone === 'string' ? zones.personTimeZone : null;
  if (failed || !homeZone || !isTimeZone(homeZone)) throw new Error('Missing home clock');
  const memberClock = zones.released ? zones.memberClock : null;
  const candidate: unknown = memberClock && memberClock.chapterId === chapterId
    ? memberClock.timeZone : zoneForGroup(zones, { chapterId });
  const viewerZone = typeof candidate === 'string' && isTimeZone(candidate) ? candidate : homeZone;
  return { homeZone, viewerZone };
}

export async function reminderHomeZone(writer: MobileSessionWriter): Promise<string> {
  return (await readPersonalReminderClock(writer)).homeZone;
}

function reminder(value: unknown): PersonalReminder {
  const row = value as Partial<PersonalReminder> | null;
  if (!row || typeof row.id !== 'string' || !row.id || typeof row.title !== 'string' || !row.title.trim()
    || typeof row.remindAt !== 'string' || !/(Z|[+-]\d\d:\d\d)$/u.test(row.remindAt)
    || !Number.isFinite(Date.parse(row.remindAt))) throw new Error('Invalid reminder');
  return { id: row.id, title: row.title, remindAt: row.remindAt };
}

// Scheduled items only, at most 200. Preserve the server's full timestamp
// precision as well as the id when many alarms share a minute.
export async function listPersonalReminders(writer: MobileSessionWriter): Promise<PersonalReminder[]> {
  const items: PersonalReminder[] = [];
  const seen = new Set<string>();
  for (let page = 0; page < 4; page++) {
    const last = items.at(-1);
    const result = await businessRpc(writer, 'list_personal_reminders', {
      p_after_id: last?.id ?? null, p_after_remind_at: last?.remindAt ?? null, p_limit: 50,
    }) as { items?: unknown[]; nextCursor?: { id?: string; remindAt?: string } | null };
    if (!Array.isArray(result?.items) || result.items.length > 50) throw new Error('Invalid reminder page');
    for (const raw of result.items) {
      const item = reminder(raw);
      if (seen.has(item.id)) throw new Error('Repeated reminder');
      seen.add(item.id);
      items.push(item);
    }
    if (result.nextCursor === null) return items;
    const tail = items.at(-1);
    if (!result.items.length || !tail || result.nextCursor?.id !== tail.id || result.nextCursor.remindAt !== tail.remindAt) break;
  }
  throw new Error('Incomplete reminder list');
}

const changes = new Set<(person: string) => void>();
export function onReminderSaved(refresh: (person: string) => void) {
  changes.add(refresh);
  return () => { changes.delete(refresh); };
}

export function refreshPersonalReminders(person: string) {
  for (const refresh of changes) refresh(person);
}

export function reminderProblem(title: string, when: Date | null, now = new Date()) {
  if (!title.trim() || Array.from(title.trim()).length > 160 || /\p{Cc}/u.test(title.trim())) return 'Enter a reminder of up to 160 characters.';
  if (!when || !(when > now)) return 'Reminder must be in the future.';
  const limit = new Date(now);
  limit.setUTCFullYear(limit.getUTCFullYear() + 1);
  if (limit.getUTCMonth() !== now.getUTCMonth()) limit.setUTCDate(0);
  return when > limit ? 'Reminders can be set up to a year ahead.' : null;
}

type Outcome = 'saved' | 'existing' | 'clock' | 'unavailable' | 'uncertain' | 'invalid' | 'full' | 'refused';
export type RecheckOutcome = 'existing' | 'absent' | 'uncertain' | 'full' | 'pending' | 'unavailable';
// Bound the per-person in-flight lock so a never-settling transport cannot
// block a different reminder until app restart, while keeping the exact
// draft guarded in `ambiguous`.
export const TRANSPORT_LOCK_MS = 60_000;
const creating = new Map<string, symbol>();
// Tracks dispatched writes whose server outcome is not definitively known
// (timeout, lost reply, 5xx, mismatched reply, or sheet dismissed mid-flight).
// Because save_personal_reminder has no idempotency key and a negative list
// read is not a rollback receipt, an ambiguous attempt stays non-resubmittable
// until a definitive outcome (found in Mine as existing, or verified refusal).
const ambiguous = new Set<string>();

function isDefinitiveRefusal(error: unknown): boolean {
  const refusal = businessRpcProvenance(error);
  return Boolean(refusal?.postgrestShape && [400, 401, 403].includes(refusal.httpStatus));
}

function ambiguousKey(person: string, title: string, when: Date): string {
  return `${person}\0${title.trim()}\0${when.getTime()}`;
}

function matchesDraft(title: string, when: Date | null) {
  const trimmed = title.trim();
  const target = when ? when.getTime() : Number.NaN;
  return (item: PersonalReminder) => Boolean(trimmed) && item.title === trimmed && Date.parse(item.remindAt) === target;
}

// Read-only reconciliation after an uncertain save, full list, or mid-flight
// dismissal. Preserves the single-flight lock while a write is in flight, and
// keeps any ambiguous attempt non-resubmittable until confirmed in Mine.
export async function recheckReminder(
  writer: MobileSessionWriter,
  title: string,
  when: Date | null,
  current: () => boolean,
): Promise<RecheckOutcome> {
  const person = writer.userId;
  if (!person || !current()) return 'unavailable';
  if (creating.has(person)) return 'pending';
  try {
    const items = await withReadDeadline(listPersonalReminders(writer));
    if (!current()) return 'unavailable';
    if (items.some(matchesDraft(title, when))) {
      if (when) ambiguous.delete(ambiguousKey(person, title, when));
      refreshPersonalReminders(person);
      return 'existing';
    }
    if (when && ambiguous.has(ambiguousKey(person, title, when))) return 'uncertain';
    if (items.length >= 200) return 'full';
    return 'absent';
  } catch {
    return 'unavailable';
  }
}

// A create has no idempotency key. Hold the person across dismiss/reopen,
// check the scheduled list before any dispatch, and refuse to resubmit an
// ambiguous attempt whose server transaction may still be committing.
export async function createReminder(writer: MobileSessionWriter, title: string, when: Date, homeZone: string,
  current: () => boolean): Promise<Outcome> {
  const person = writer.userId;
  if (!person || creating.has(person) || !current()) return 'unavailable';
  if (!isTimeZone(homeZone)) return 'clock';
  if (reminderProblem(title, when)) return 'invalid';
  const token = Symbol(person);
  creating.set(person, token);
  const releaseLock = () => {
    if (creating.get(person) === token) creating.delete(person);
  };
  const key = ambiguousKey(person, title, when);
  const matches = matchesDraft(title, when);
  let sent = false;
  try {
    const items = await withReadDeadline(listPersonalReminders(writer));
    if (!current()) return 'unavailable';
    if (items.some(matches)) {
      ambiguous.delete(key);
      refreshPersonalReminders(person);
      return 'existing';
    }
    if (ambiguous.has(key)) return 'uncertain';
    if (items.length >= 200) return 'full';
    let confirmedZone: string;
    try {
      confirmedZone = await reminderHomeZone(writer);
    } catch {
      return 'clock';
    }
    if (confirmedZone !== homeZone) return 'clock';
    // Resolve the session before the final scope check: a lock or role
    // change while the auth client waits must not dispatch this draft.
    const client = await withReadDeadline(writer.client());
    if (!current()) return 'unavailable';
    if (reminderProblem(title, when)) return 'invalid';
    sent = true;
    ambiguous.add(key);
    const bound = { ...writer, client: async () => client };
    // The UI deadline can expire while the server is still processing.
    // Hold the person lock up to TRANSPORT_LOCK_MS (retaining the per-draft
    // ambiguous guard even after release) and process definitive refusals on
    // the underlying promise even if they arrive after the screen deadline.
    const rawWrite = businessRpc(bound, 'save_personal_reminder', {
      p_id: null, p_title: title.trim(), p_note: '', p_repeat: 'none',
      p_remind_at: when.toISOString(), p_time_zone: homeZone,
    });
    const lockTimer = setTimeout(releaseLock, TRANSPORT_LOCK_MS);
    const settledWrite = rawWrite.then(
      (value) => value,
      (error: unknown) => {
        if (isDefinitiveRefusal(error)) ambiguous.delete(key);
        throw error;
      },
    );
    void settledWrite.then(
      () => undefined,
      () => undefined, // swallow-ok: caller awaits settledWrite via withReadDeadline; this branch only prevents an unhandled rejection after UI timeout while cleanup runs in finally.
    ).finally(() => {
      clearTimeout(lockTimer);
      releaseLock();
      refreshPersonalReminders(person);
    });
    const result = await withReadDeadline(settledWrite) as { status?: string; repeat?: string };
    if (!matches(reminder(result)) || result.status !== 'scheduled' || result.repeat !== 'none'
      || !await withReadDeadline(writer.isCurrent()) || !current()) return 'uncertain';
    ambiguous.delete(key);
    return 'saved';
  } catch (error) {
    if (sent && isDefinitiveRefusal(error)) {
      ambiguous.delete(key);
      return 'refused';
    }
    return sent ? 'uncertain' : 'unavailable';
  } finally {
    if (!sent) releaseLock();
  }
}
