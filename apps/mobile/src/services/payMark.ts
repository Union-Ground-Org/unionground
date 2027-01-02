// REQ-UNIONGROUND-PAY-SCALE-MARK-MY-STEP-20261224 (#16170): the phone's half of
// "This is my pay". One secure-storage value per signed-in account holds the
// grade and step the person marked in each organization. Nothing is sent to a
// server, so no Steward, officer or administrator can read it, and sign-out
// deletes it. A demo visit is practice: its mark stays in this run's memory.
import * as SecureStore from 'expo-secure-store';

import { normalizePayMark } from '../../../../src/features/pay/mark.js';

export type PayMark = { grade: string; stepNumber: number };
export type PayMarkOwner = { userID: string; organizationID: string; practice: boolean };

const ACCOUNT = /^[A-Za-z0-9-]{1,64}$/;
const practiceMarks = new Map<string, Map<string, PayMark>>();

export function payMarkSecureKey(userID: string): string | null {
  return ACCOUNT.test(userID) ? `org.unionground.app.pay-mark-v1.${userID}` : null;
}

function parseMarks(raw: string | null): Map<string, PayMark> {
  const marks = new Map<string, PayMark>();
  let value: unknown = null;
  try { value = raw ? JSON.parse(raw) : null; } catch {
    return marks; // swallow-ok: damaged storage is no mark, and the person can mark again
  }
  if (!value || typeof value !== 'object') return marks;
  for (const [organizationID, stored] of Object.entries(value)) {
    const mark: PayMark | null = normalizePayMark(stored);
    if (mark) marks.set(organizationID, mark);
  }
  return marks;
}

// Reads, saves and the sign-out delete share one queue, so a save that was
// already under way cannot bring a deleted mark back.
let tail: Promise<unknown> = Promise.resolve();
function inOrder<T>(work: () => Promise<T>): Promise<T> {
  const run = tail.then(work, work);
  tail = run.catch(() => undefined); // swallow-ok: only the queue moves on; the caller still gets the failure
  return run;
}

export function readPayMark({ userID, organizationID, practice }: PayMarkOwner): Promise<PayMark | null> {
  if (practice) return Promise.resolve(practiceMarks.get(userID)?.get(organizationID) ?? null);
  const key = payMarkSecureKey(userID);
  if (!key) return Promise.resolve(null);
  return inOrder(async () => parseMarks(await SecureStore.getItemAsync(key)).get(organizationID) ?? null);
}

/** Rejects when the phone refuses the change; the earlier mark is then still there. */
export function savePayMark({ userID, organizationID, practice }: PayMarkOwner, mark: PayMark | null): Promise<void> {
  if (practice) {
    const marks = practiceMarks.get(userID) ?? new Map<string, PayMark>();
    if (mark) marks.set(organizationID, mark);
    else marks.delete(organizationID);
    practiceMarks.set(userID, marks);
    return Promise.resolve();
  }
  const key = payMarkSecureKey(userID);
  if (!key) return Promise.reject(new Error('This account cannot keep a mark on this phone.'));
  return inOrder(async () => {
    const marks = parseMarks(await SecureStore.getItemAsync(key));
    if (mark) marks.set(organizationID, mark);
    else marks.delete(organizationID);
    if (marks.size > 0) await SecureStore.setItemAsync(key, JSON.stringify(Object.fromEntries(marks)));
    else await SecureStore.deleteItemAsync(key);
  });
}

/** Sign-out: every mark this account left on this phone. Rejects so the clean-up is tried again. */
export function forgetPayMarks(userID: string): Promise<void> {
  practiceMarks.delete(userID);
  const key = payMarkSecureKey(userID);
  return key ? inOrder(() => SecureStore.deleteItemAsync(key)) : Promise.resolve();
}
