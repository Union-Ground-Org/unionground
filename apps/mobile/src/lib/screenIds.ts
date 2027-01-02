// REQ-UNIONGROUND-TROUBLESHOOTING-TELEMETRY-PAGE-IDS-ACTION-TRAIL-20261206
// (#12625, part 1): every phone screen carries a stable screen id that a
// person can read out to support. A feature screen (/feature/<key>) is
// p.<feature key>; every other screen is named for its route file under app/,
// with route parameters dropped (p.conversation, never a conversation id).
// Where the website shows the same page the key part matches its page id
// (p.messages beside w.messages; src/features/pageExplainers/pageIds.js).
// Held in memory only: nothing is stored or sent by this module.
import { useState } from 'react';

import { FEATURE_KEYS } from './featureCatalog';

export const SCREEN_ID_PATTERN = /^p\.[a-z0-9]+(?:[.-][a-z0-9]+)*$/;
export const UNKNOWN_SCREEN_ID = 'p.unknown';
const FEATURE_SCREEN_PREFIX = 'p.';

// Route file (under app/, without .tsx, groups and index removed) → screen id.
// tests in screenIds.test.ts fail when a route file has no row here.
export const SCREEN_ROUTES: readonly (readonly [string, string])[] = Object.freeze([
  ['', 'p.start'],
  ['home', 'p.home'],
  ['messages', 'p.messages'],
  ['pulse', 'p.pulse'],
  ['work', 'p.work'],
  ['account', 'p.account'],
  ['auth/callback', 'p.auth.callback'],
  ['issue/[id]', 'p.case'],
  ['catch-up', 'p.catch-up'],
  ['channel/[id]', 'p.channel'],
  ['compass', 'p.compass'],
  ['conversation/[id]', 'p.conversation'],
  ['feature/[key]', 'p.feature'],
  ['later', 'p.later'],
  ['legal/[page]', 'p.legal'],
  ['mentions', 'p.mentions'],
  ['mfa-challenge', 'p.mfa-challenge'],
  ['notification-channel', 'p.notification-channel'],
  ['notifications', 'p.notifications'],
  ['officer-contact', 'p.officer-contact'],
  ['offline', 'p.offline'],
  ['os-quick-action/[id]', 'p.os-quick-action'],
  ['peer-conversation/[id]', 'p.peer-conversation'],
  ['public/unions', 'p.public.unions'],
  ['public/unions/[key]', 'p.public.union'],
  ['reminders', 'p.reminders'],
  ['reported-posts', 'p.reported-posts'],
  ['share-intake', 'p.share-intake'],
  ['sign-in', 'p.sign-in'],
  ['swipe', 'p.swipe'],
  ['task-conversation/[id]', 'p.task-conversation'],
  ['task/[id]', 'p.task'],
  ['threads', 'p.threads'],
  ['campaign', 'p.campaign'],
  ['recognition', 'p.recognition'],
  // #14666 S3: one steward workplace issue.
  ['workplace-issue/[id]', 'p.workplace-issue'],
]);

const FEATURE_KEY_SET = new Set<string>(FEATURE_KEYS);

// A feature key that is a role id (regional_rep) reads with a hyphen, as its
// website page id does (w.regional-rep, #14556).
export function featureScreenId(featureKey: string): string {
  return `${FEATURE_SCREEN_PREFIX}${featureKey.replaceAll('_', '-')}`;
}

function pathSegments(pathname: string): string[] {
  return (String(pathname || '/').split(/[?#]/)[0] ?? '')
    .split('/')
    .filter((segment) => segment !== '' && !/^\(.*\)$/.test(segment));
}

function routeMatches(route: string, segments: readonly string[]): boolean {
  const parts = route === '' ? [] : route.split('/');
  return parts.length === segments.length && parts.every((part, index) => /^\[.+\]$/.test(part) || part === segments[index]);
}

// The screen id for an Expo Router pathname ("/messages", "/(tabs)/work",
// "/feature/cases", "/conversation/<id>"). An address no route file serves is
// p.unknown, never the address itself.
export function screenIdForPath(pathname: string): string {
  const segments = pathSegments(pathname);
  const featureKey = segments.length === 2 && segments[0] === 'feature' ? segments[1] ?? '' : null;
  if (featureKey !== null) return FEATURE_KEY_SET.has(featureKey) ? featureScreenId(featureKey) : 'p.feature';
  const row = SCREEN_ROUTES.find(([route]) => routeMatches(route, segments));
  return row ? row[1] : UNKNOWN_SCREEN_ID;
}

let currentScreen: string | null = null;
let previousScreen: string | null = null;

// The root layout reports each pathname as it renders, so the recovery screen
// still names the screen that was opening when a render threw.
export function noteScreenPath(pathname: string): string {
  const id = screenIdForPath(pathname);
  if (id !== currentScreen) {
    previousScreen = currentScreen;
    currentScreen = id;
  }
  return id;
}

export function currentScreenId(): string | null {
  return currentScreen;
}

// The id to give support from Account's Help row: the screen the person came
// from, since Account itself is rarely where the problem was.
export function screenIdForSupport(): string | null {
  return currentScreen === 'p.account' ? previousScreen ?? currentScreen : currentScreen;
}

// Account's Help row: the support id taken once when Account opens. The pages
// Account opens on top of itself (Privacy, Notifications) come and go while
// it stays mounted, and must not replace it (#12634).
export function useSupportScreenId(): string | null {
  const [id] = useState(screenIdForSupport);
  return id;
}

export function resetScreenIdsForTests(): void {
  currentScreen = null;
  previousScreen = null;
}
