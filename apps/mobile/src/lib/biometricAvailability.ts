// BUG-UG-MOBILE-IOS-SWITCH-DISABLED-STATE-NOT-EXPOSED-20260918, acceptance
// items 4 and 5 (Android window 7b/7d, iPhone windows 2/8/9, 2026-09-27): on
// SAMPLE the Account "Biometric re-lock" row read "Unavailable — no enrolled
// device biometrics detected." with the Switch disabled, warm and after a cold
// start, on phones with fingerprints and Face ID enrolled, while the fictional
// PREVIEW on the same build showed an operable switch. Mechanism: the provider
// read availability exactly once, inside the cold-restore promise, and applied
// it only when no session transition had happened in the meantime. A restored
// session raises auth events during that window (token refresh, sign-in), so
// the read was discarded and the flag kept its `false` initial value for the
// life of the process. The landing → Open the demo path restores no session, so
// nothing raced the read there and the switch was operable — the IPHONE2
// observation.
//
// The availability of device biometrics is a device fact, not a session fact.
// It is read independently of the session transition, re-read on every
// foreground and when Account mounts, and the persisted lock preference is
// resolved against the fresh reading each time.

// BUG-UNIONGROUND-PHONE-APP-LOCK-RELEASED-ON-FACE-ID-DENIAL-20261215 (#14413):
// on a physical iPhone 15 Plus, Unlock -> Don't Allow on the first Face ID
// permission prompt -> close the passcode sheet opened protected content with
// no authentication. Refusing the permission turns the biometric reading
// false, the passcode sheet's return to the foreground re-read it, and the
// re-lock decision released a lock "nothing can open", although the device
// passcode could still open it. A stored preference is therefore honoured
// while the device can confirm its owner in any way (biometrics or its
// passcode), a re-read never releases an active lock, and a phone with no
// screen lock at all ends at the lock screen, where Sign out is the way on.
export type BiometricAvailabilitySnapshot = {
  // Enrolled, usable biometrics: what the Account row needs to turn the lock on.
  available: boolean;
  // The stored preference, honoured: the app locks after the background
  // threshold.
  lockEnabled: boolean;
  // The preference is on but this phone has no passcode and no biometrics, so
  // nothing can open the lock: it is applied and then retired, and the lock
  // screen's Sign out is the only way on.
  lockUnopenable: boolean;
};

export async function readBiometricAvailability(
  probeAvailable: () => Promise<boolean>,
  readLockPreference: () => Promise<boolean>,
  probeOwnerConfirmable: () => Promise<boolean>,
): Promise<BiometricAvailabilitySnapshot> {
  const [available, preferred] = await Promise.all([probeAvailable(), readLockPreference()]);
  const lockEnabled = preferred === true;
  // The passcode probe only matters for a stored preference without usable
  // biometrics. A probe that fails is not proof that nothing can open the
  // lock: the preference stays and Unlock asks the device itself.
  const ownerConfirmable = available === true || !lockEnabled
    || await probeOwnerConfirmable().then((value) => value !== false, () => true);
  return { available: available === true, lockEnabled, lockUnopenable: lockEnabled && !ownerConfirmable };
}

// The re-read happens on the transition INTO the foreground, once per
// backgrounding; 'inactive' → 'active' (an iOS control-centre bounce, or the
// system Face ID or passcode sheet closing) counts because Settings can change
// enrollment on either side of it.
export function biometricAvailabilityRefreshDue(previous: string, next: string): boolean {
  return next === 'active' && previous !== 'active';
}

// After a foreground refresh the re-lock decision is taken again on the fresh
// reading. It can only add a lock, never release one: an active lock ends
// through Unlock (Face ID, Touch ID, fingerprint or the device passcode) or
// Sign out. A preference that just became honourable locks once the
// background threshold has passed; a preference nothing on this phone can
// open locks a protected surface at once, so it ends in Sign out instead of
// showing protected content.
export type ForegroundLockDecision = 'lock' | 'keep';

export function foregroundLockAfterRefresh(
  snapshot: BiometricAvailabilitySnapshot,
  lockDue: boolean,
  protectedSurface: boolean,
): ForegroundLockDecision {
  if (!snapshot.lockEnabled) return 'keep';
  if (lockDue) return 'lock';
  return snapshot.lockUnopenable && protectedSurface ? 'lock' : 'keep';
}
