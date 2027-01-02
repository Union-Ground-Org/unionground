import { useLayoutEffect } from 'react';
import { Alert } from 'react-native';

import CoveredAlerts from '../../modules/covered-alerts/src/CoveredAlertsModule';
import type { WindowsUnderCover } from './appCover';
import { coverShares } from './coveredShares';

// An alert stands above everything in the app, the lock included (#16084). One
// that is open is hidden under the cover, and one asked for there waits; both
// come when the same person has the app back, so not over the saved guides of
// an app still locked. A late button event belongs to that same login too.
type AlertCall = Parameters<typeof Alert.alert>;
let holding = false;
let owner: string | null = null;
let held: AlertCall[] = [];
const show = Alert.alert;
let generation = 0;
function present([title, message, buttons, options]: AlertCall) {
  const login = generation;
  const current = () => login === generation && !holding;
  show(title, message, buttons?.map(button => ({
    ...button, onPress: button.onPress && (() => { if (current()) button.onPress?.(); }),
  })), options?.onDismiss ? { ...options, onDismiss: () => { if (current()) options.onDismiss?.(); } } : options);
}
Alert.alert = (...call: AlertCall) => { if (holding) held.push(call); else present(call); };

const cover = (covered: boolean, keep: boolean) => { void CoveredAlerts?.coverAlertsAsync(covered, keep).catch(() => undefined); }; // swallow-ok: the lock itself does not wait for it

export function useAlertsUnderCover(windows: WindowsUnderCover, person: string | null, signingOut = false, access?: { reader: string | null | undefined }): void {
  const covered = windows !== 'none';
  const reader = access ? access.reader : person;
  useLayoutEffect(() => holdAlerts(covered, person, { reader }), [covered, person, reader]);
}

export function holdAlerts(covered: boolean, person: string | null, access?: { reader: string | null | undefined }): void {
  const same = person === owner;
  const reader = access ? access.reader : person;
  const changed = coverShares(covered || reader === undefined, !same, reader);
  if (!same) {
    // Nobody gets an alert of the person before them.
    generation += 1;
    held = [];
    if (holding || owner !== null) cover(false, false);
  }
  owner = person;
  if (covered || (holding && same)) cover(covered, true);
  holding = covered;
  if (covered) return;
  const due = held;
  held = [];
  due.forEach(present);
}
