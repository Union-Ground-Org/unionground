import { useCallback, useMemo, useState, useSyncExternalStore } from "react";
import { normalizePayMark } from "../features/pay/mark.js";
import { readAuthStorageSessionLineage } from "./exactSessionStorage.js";
import { legalPathOpen } from "./legalPathOpen.js";

// The website's half
// of "This is my pay". The mark stays in this browser, under the signed-in
// person and organization, and sign-out removes it; no request carries it, so
// no Steward, officer or administrator can read it.
//
// Without cross-tab locking, keep marks for the visit only. Practice marks
// use a separate map even when the same identity visits both modes.
export const PAY_MARK_LEGAL_PATH = "pay-mark-in-browser";
const PAY_MARK_KEY_PREFIX = "ug-pay-mark:v1:";

const visitMarks = new Map();
const practiceMarks = new Map();
const listeners = new Set();
let releaseAnswer = null;

function browserStore() {
  try { return globalThis.localStorage ?? null; } catch { return null; } // swallow-ok: a browser without storage; a save then says it was not kept
}

function browserLocks() {
  try {
    const locks = globalThis.window?.navigator?.locks;
    return typeof locks?.request === "function" ? locks : null;
  } catch {
    return null; // swallow-ok: the visit-only notice explains the fallback
  }
}

// The same exclusive lock as createExactSessionStorage. This is a Web Locks
// namespace, not a key written to storage. Never await between
// the session check and the mutation, or nest this inside an auth callback
// that already holds the lock.
const AUTH_LOCK_NAMESPACE = "union-ground-auth-storage:";
function withPayLock(locks, authKey, work) {
  return locks.request(AUTH_LOCK_NAMESPACE + authKey, { mode: "exclusive" }, work);
}

function readStored(key) {
  try { return browserStore()?.getItem(key) ?? null; } catch { return null; } // swallow-ok: nothing readable is the same as no mark
}

function announce() {
  for (const listener of listeners) listener();
}

function subscribe(listener) {
  listeners.add(listener);
  globalThis.addEventListener?.("storage", listener);
  return () => {
    listeners.delete(listener);
    globalThis.removeEventListener?.("storage", listener);
  };
}

export function payMarkStorageKey(userId, organizationId) {
  return userId && organizationId ? `${PAY_MARK_KEY_PREFIX}${userId}:${organizationId}` : null;
}

function parseMark(raw) {
  if (!raw) return null;
  try { return normalizePayMark(JSON.parse(raw)); } catch { return null; } // swallow-ok: damaged storage is no mark, and the person can mark again
}

// Publication evidence only. The release pins this helper verbatim, including
// its historical comment. Its answer no longer determines storage or copy.
export function browserStorageDisclosed() {
  releaseAnswer ??= legalPathOpen(PAY_MARK_LEGAL_PATH).catch(() => false); // swallow-ok: an unproven release only means the mark lasts for this visit, which the screen says
  return releaseAnswer;
}

/** The session ended in this tab: the marks this page holds in memory go with it. */
export function forgetVisitPayMarks(userId) {
  if (!userId) return;
  for (const marks of [visitMarks, practiceMarks]) {
    for (const key of marks.keys()) if (key.startsWith(`${PAY_MARK_KEY_PREFIX}${userId}:`)) marks.delete(key);
  }
  announce();
}

/** Sign-out and account deletion: every mark this person left in this browser, for every organization. */
export function clearPayMarksForUser(userId) {
  if (!userId) return;
  const own = `${PAY_MARK_KEY_PREFIX}${userId}:`;
  try {
    const store = browserStore();
    const keys = Array.from({ length: store?.length ?? 0 }, (_, index) => store.key(index));
    for (const key of keys) if (key?.startsWith(own)) store.removeItem(key);
  } catch { /* storage unavailable: nothing was kept there */ }
  forgetVisitPayMarks(userId);
}

// A replacement may have occupied the auth slot before the exact clear.
// Re-read under the same lock: a different account never owns this prefix,
// but a later login of this person may already have written its own choice.
export async function clearDepartedPayMarks(userId, authKey, getAdapter) {
  if (!userId || !authKey) return;
  const sweep = () => {
    const adapter = getAdapter();
    const active = readAuthStorageSessionLineage(adapter, authKey);
    if (active === undefined) return;
    if (active) {
      const owner = JSON.parse(adapter.getItem(authKey))?.user?.id;
      if (!owner || owner === userId) return;
    }
    clearPayMarksForUser(userId);
  };
  try {
    const locks = browserLocks();
    if (locks) await withPayLock(locks, authKey, sweep);
    else sweep();
  } catch {
    // swallow-ok: unreadable auth storage is not proof of a departure
  }
}

/**
 * The person's mark and a `save` that answers whether it was kept. A refused
 * write leaves the earlier mark in place. `save(null)` removes it.
 * @param {{ userId?: string | null, organizationId?: string | null, demo?: boolean, authKey?: string | null, canSave?: (userId: string) => boolean }} owner
 */
export function usePayMark({ userId = null, organizationId = null, demo = false, canSave, authKey }) {
  const key = payMarkStorageKey(userId, organizationId);
  const [lockDenied, setLockDenied] = useState(false);
  const locks = !demo && authKey && !lockDenied && !visitMarks.has(key) ? browserLocks() : null;
  const memory = demo ? practiceMarks : visitMarks;
  const raw = useSyncExternalStore(subscribe, () => {
    if (!key) return null;
    return locks ? readStored(key) : memory.get(key) ?? null;
  }, () => null);
  const mark = useMemo(() => parseMark(raw), [raw]);
  const inBrowser = Boolean(key && locks);
  const save = useCallback(async (next) => {
    if (!key) return false;
    const normalized = next && normalizePayMark(next);
    if (next && !normalized) return false;
    const value = normalized ? JSON.stringify(normalized) : null;
    const saveForVisit = () => {
      if ((!demo && !canSave?.(userId)) || (memory.get(key) ?? null) !== raw) return false;
      if (value) memory.set(key, value);
      else memory.delete(key);
      announce();
      return true;
    };
    if (!locks) return saveForVisit();
    let entered = false;
    try {
      return await withPayLock(locks, authKey, () => {
        entered = true;
        const store = browserStore();
        if (!store || !canSave?.(userId) || store.getItem(key) !== raw) return false;
        if (raw === null) {
          if (!value) return false;
          store.setItem(key, value);
        } else if (value) {
          store.setItem(key, value);
        } else {
          store.removeItem(key);
        }
        announce();
        return true;
      });
    } catch {
      // Some browsers expose the API but refuse the request. Never demote
      // an existing browser mark or hide a failed storage mutation.
      if (!entered && raw === null && value) {
        setLockDenied(true);
        return saveForVisit();
      }
      return false; // swallow-ok: the caller says the mark was not saved, and the earlier one stays
    }
  }, [authKey, canSave, demo, key, locks, memory, raw, userId]);
  return { available: Boolean(key), mark, inBrowser, save };
}
