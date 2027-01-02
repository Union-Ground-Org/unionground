import { useSyncExternalStore } from 'react';

import { withReadDeadline } from '../lib/readDeadline';

// REQ-UNIONGROUND-HOLD-PHONE-WIDGETS-SHORTCUTS-OFFLINE-AND-LOW-DATA-20261207
// (#12991). Two phone features are held until they are released, each
// by a platform switch under
// features.public_pages. so it can be read before anyone signs in:
// - phone_widgets_and_shortcuts: the home-screen widgets (sharing counts and
//   its Account card), the home-screen icon quick actions and the Siri
//   shortcuts (routing and the Account guide);
// - phone_offline_and_low_data: the offline guides (/offline and every link
//   to it) and the Low data setting and policy.
// public.get_public_section_release_state() names a section only once its
// release time has passed. Held means invisible (docs/contracts/
// staged-feature-releases.md), so a pending or missing read is held. A failed
// read keeps the last good answer (#12999): once offline
// guides are released they must keep working offline, so the app also restores
// the last good answer saved on the phone before its first read
// (restorePhoneFeatureReleases), and only a phone with no answer at all holds.
// This module is only the store, with no network or native import, so any
// screen can read it; components/PhoneFeatureReleaseGate.tsx makes the read,
// with its own anonymous client that never carries a member's session.
export type PhoneFeature = 'phone_widgets_and_shortcuts' | 'phone_offline_and_low_data';
export const PHONE_FEATURES: readonly PhoneFeature[] = Object.freeze(['phone_widgets_and_shortcuts', 'phone_offline_and_low_data']);

export type ReleaseRpcClient = { rpc(name: string): PromiseLike<{ data: unknown; error: unknown }> };

const NONE: ReadonlySet<PhoneFeature> = new Set();
let released: ReadonlySet<PhoneFeature> = NONE;
// True once an answer is published: a read that finished, or a saved answer
// restored before the first read. Screens may show what it says at once.
let settled = false;
// True once a read has finished (answered, failed, or hit its deadline). A
// restored answer never sets it: a shortcut or /offline at a cold launch acts
// only on the server's answer (#13133), since the saved one may be from before the feature was released or held.
let readFinished = false;
// True once a read has answered or a saved answer was restored; a failed read
// then keeps what is published instead of holding.
let known = false;
let reading = 0;
// A read that hangs (a captive portal) must still settle, so shortcut routing
// and /offline do not wait on a spinner.
export const RELEASE_READ_DEADLINE_MS = 8_000;
// A saved answer older than this is not restored.
export const SAVED_RELEASE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const listeners = new Set<() => void>();

function publish(next: ReadonlySet<PhoneFeature>, finished: boolean): void {
  const same = next.size === released.size && [...next].every((feature) => released.has(feature));
  if (same && settled && (readFinished || !finished)) return;
  settled = true;
  if (finished) readFinished = true;
  released = next;
  for (const listener of [...listeners]) listener();
}

/** The released phone features named by one read; anything else is held. */
export function releasedPhoneFeatures(data: unknown): ReadonlySet<PhoneFeature> {
  if (!data || typeof data !== 'object' || !('released' in data)) return NONE;
  const named = (data as { released: unknown }).released;
  if (!Array.isArray(named)) return NONE;
  return new Set(PHONE_FEATURES.filter((feature) => named.includes(feature)));
}

/**
 * Reads the release state once. Readings are ordered: an answer that arrives
 * after a newer read was issued is dropped. A failed read keeps the last good
 * answer, or holds both features when there is none. Returns the answer when
 * the read succeeded and was published, so the caller can save it.
 */
export async function refreshPhoneFeatureReleases(source: ReleaseRpcClient | null): Promise<ReadonlySet<PhoneFeature> | null> {
  const issued = ++reading;
  let next: ReadonlySet<PhoneFeature> | null = null;
  if (source) {
    try {
      const { data, error } = await withReadDeadline(Promise.resolve(source.rpc('get_public_section_release_state')), RELEASE_READ_DEADLINE_MS);
      next = error ? null : releasedPhoneFeatures(data);
    } catch { // swallow-ok: a failed release read keeps the last good answer, or holds
      next = null;
    }
  }
  if (issued !== reading) return null;
  if (next) {
    known = true;
    publish(next, true);
    return next;
  }
  publish(known ? released : NONE, true);
  return null;
}

/**
 * Restores the last good answer saved on the phone, before the first read
 * answers. Ignored once a read has answered, and when older than
 * SAVED_RELEASE_MAX_AGE_MS or not a list of features.
 */
export function restorePhoneFeatureReleases(saved: unknown, now: number = Date.now()): void {
  if (known || !saved || typeof saved !== 'object') return;
  const { features, savedAt } = saved as { features?: unknown; savedAt?: unknown };
  if (!Array.isArray(features) || typeof savedAt !== 'number' || !(now - savedAt >= 0 && now - savedAt <= SAVED_RELEASE_MAX_AGE_MS)) return;
  known = true;
  publish(new Set(PHONE_FEATURES.filter((feature) => features.includes(feature))), false);
}

export function isPhoneFeatureReleased(feature: PhoneFeature): boolean {
  return released.has(feature);
}

export function subscribePhoneFeatureReleases(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function isPhoneFeatureReleaseSettled(): boolean {
  return settled;
}

export function isPhoneFeatureReleaseReadFinished(): boolean {
  return readFinished;
}

/** Shortcut routing and /offline wait on this, never on a restored answer. */
export function usePhoneFeatureReleaseReadFinished(): boolean {
  return useSyncExternalStore(subscribePhoneFeatureReleases, () => readFinished, () => false);
}

export function usePhoneFeatureReleased(feature: PhoneFeature): boolean {
  return useSyncExternalStore(subscribePhoneFeatureReleases, () => released.has(feature), () => false);
}

/** Tests only: forget every read. */
export function resetPhoneFeatureReleasesForTests(): void {
  reading += 1;
  released = NONE;
  settled = false;
  readFinished = false;
  known = false;
  for (const listener of [...listeners]) listener();
}

/** Tests only: answer as a finished read that released exactly these features. */
export function setPhoneFeatureReleasesForTests(features: readonly PhoneFeature[]): void {
  reading += 1;
  settled = false;
  known = true;
  publish(new Set(features), true);
}
