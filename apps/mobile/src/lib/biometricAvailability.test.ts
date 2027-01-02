import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';

import { biometricAvailabilityRefreshDue, foregroundLockAfterRefresh, readBiometricAvailability } from './biometricAvailability';

// BUG-UG-MOBILE-IOS-SWITCH-DISABLED-STATE-NOT-EXPOSED-20260918, acceptance
// item 5: "A unit assertion fails if the biometric row stops tracking
// availability." The 2026-09-27 device windows (Android 7b/7d, iPhone 9) found
// the SAMPLE Account row stuck on "Unavailable" with biometrics enrolled: the
// provider read availability once inside the cold-restore promise and dropped
// the reading whenever an auth event moved the session transition first. The
// helper is exercised directly, the provider's refresh callback is run through
// the same vm extraction biometricLockHandler.test.ts uses, and the three
// wiring points (cold restore, foreground, Account mount) are pinned by source.

const provider = readFileSync(new URL('../state/AppProvider.tsx', import.meta.url), 'utf8');
const account = readFileSync(new URL('../../app/(tabs)/account.tsx', import.meta.url), 'utf8');
const hapticCard = readFileSync(new URL('../features/HapticPreferencesCard.tsx', import.meta.url), 'utf8');

describe('readBiometricAvailability', () => {
  const passcode = async () => true;
  const noScreenLock = async () => false;

  it('reports enrolled biometrics and honours the stored preference', async () => {
    await expect(readBiometricAvailability(async () => true, async () => true, passcode)).resolves.toEqual({ available: true, lockEnabled: true, lockUnopenable: false });
    await expect(readBiometricAvailability(async () => true, async () => false, passcode)).resolves.toEqual({ available: true, lockEnabled: false, lockUnopenable: false });
  });

  // #14413: a refused Face ID permission (iPhone) or removed enrollment
  // (iPhone or Android) reads as no biometrics, but the device passcode can
  // still open the lock, so the preference stays honoured.
  it('keeps the stored preference when Face ID is refused or enrollment is removed but the passcode remains', async () => {
    const probe = vi.fn(passcode);
    await expect(readBiometricAvailability(async () => false, async () => true, probe)).resolves.toEqual({ available: false, lockEnabled: true, lockUnopenable: false });
    expect(probe).toHaveBeenCalledTimes(1);
  });

  it('marks the lock unopenable on a phone with no passcode and no biometrics, without dropping it', async () => {
    await expect(readBiometricAvailability(async () => false, async () => true, noScreenLock)).resolves.toEqual({ available: false, lockEnabled: true, lockUnopenable: true });
  });

  it('treats a failed passcode probe as openable, so the lock stays and Unlock asks the device', async () => {
    await expect(readBiometricAvailability(async () => false, async () => true, async () => { throw new Error('probe'); })).resolves.toEqual({ available: false, lockEnabled: true, lockUnopenable: false });
  });

  it('skips the passcode probe when it cannot matter', async () => {
    const probe = vi.fn(passcode);
    await readBiometricAvailability(async () => true, async () => true, probe);
    await readBiometricAvailability(async () => false, async () => false, probe);
    expect(probe).not.toHaveBeenCalled();
  });

  it('propagates a probe failure instead of guessing', async () => {
    await expect(readBiometricAvailability(async () => { throw new Error('probe'); }, async () => true, passcode)).rejects.toThrow('probe');
  });
});

describe('biometricAvailabilityRefreshDue', () => {
  it('fires on every transition into the foreground and nowhere else', () => {
    expect(biometricAvailabilityRefreshDue('background', 'active')).toBe(true);
    expect(biometricAvailabilityRefreshDue('inactive', 'active')).toBe(true);
    expect(biometricAvailabilityRefreshDue('unknown', 'active')).toBe(true);
    expect(biometricAvailabilityRefreshDue('active', 'active')).toBe(false);
    expect(biometricAvailabilityRefreshDue('active', 'background')).toBe(false);
    expect(biometricAvailabilityRefreshDue('active', 'inactive')).toBe(false);
  });
});

describe('foregroundLockAfterRefresh', () => {
  const enrolled = { available: true, lockEnabled: true, lockUnopenable: false };
  const faceIdRefused = { available: false, lockEnabled: true, lockUnopenable: false };
  const noScreenLock = { available: false, lockEnabled: true, lockUnopenable: true };
  const off = { available: false, lockEnabled: false, lockUnopenable: false };

  it('locks a due preference and otherwise keeps', () => {
    expect(foregroundLockAfterRefresh(enrolled, true, true)).toBe('lock');
    expect(foregroundLockAfterRefresh(enrolled, false, true)).toBe('keep');
    expect(foregroundLockAfterRefresh({ ...enrolled, lockEnabled: false }, true, true)).toBe('keep');
  });

  // #14413: Unlock -> Don't Allow -> close the passcode sheet returned the app
  // to the foreground with biometrics unavailable and the lock was released.
  it('never releases a lock when Face ID is refused, enrollment is removed or the passcode sheet is closed', () => {
    for (const snapshot of [enrolled, faceIdRefused, noScreenLock, off]) {
      for (const lockDue of [true, false]) {
        for (const protectedSurface of [true, false]) {
          expect(foregroundLockAfterRefresh(snapshot, lockDue, protectedSurface)).not.toBe('release');
        }
      }
    }
    expect(foregroundLockAfterRefresh(faceIdRefused, true, true)).toBe('lock');
    expect(foregroundLockAfterRefresh(faceIdRefused, false, true)).toBe('keep');
  });

  it('locks a protected surface at once when nothing on the phone can open the lock, so it ends in Sign out', () => {
    expect(foregroundLockAfterRefresh(noScreenLock, false, true)).toBe('lock');
    expect(foregroundLockAfterRefresh(noScreenLock, true, true)).toBe('lock');
    expect(foregroundLockAfterRefresh(noScreenLock, false, false)).toBe('keep');
  });
});

describe('AppProvider.refreshBiometricAvailability', () => {
  const callback = provider.match(/const refreshBiometricAvailability = useCallback\((async[\s\S]*?), \[\]\);/)?.[1];
  if (!callback) throw new Error('Provider refreshBiometricAvailability callback was not found');
  const executable = ts.transpile(`const handler = ${callback}; handler;`, { target: ts.ScriptTarget.ES2022 });

  function run(options: { available: boolean; preferred: boolean; passcode?: boolean }) {
    const biometricsAvailable = vi.fn(async () => options.available);
    const readBiometricLockPreference = vi.fn(async () => options.preferred);
    const deviceCanConfirmOwner = vi.fn(async () => options.passcode ?? true);
    const setBiometricAvailable = vi.fn();
    const setBiometricLockEnabled = vi.fn();
    const biometricLockEnabledRef = { current: !options.preferred };
    const handler = runInNewContext(executable, {
      readBiometricAvailability, biometricsAvailable, readBiometricLockPreference, deviceCanConfirmOwner,
      setBiometricAvailable, setBiometricLockEnabled, biometricLockEnabledRef,
    }) as () => Promise<{ available: boolean; lockEnabled: boolean; lockUnopenable: boolean }>;
    return { handler, biometricsAvailable, setBiometricAvailable, setBiometricLockEnabled, biometricLockEnabledRef };
  }

  it('re-reads the device and publishes an operable switch when biometrics are enrolled', async () => {
    const enrolled = run({ available: true, preferred: true });
    await expect(enrolled.handler()).resolves.toEqual({ available: true, lockEnabled: true, lockUnopenable: false });
    expect(enrolled.biometricsAvailable).toHaveBeenCalledTimes(1);
    expect(enrolled.setBiometricAvailable).toHaveBeenCalledWith(true);
    expect(enrolled.setBiometricLockEnabled).toHaveBeenCalledWith(true);
    expect(enrolled.biometricLockEnabledRef.current).toBe(true);
  });

  it('publishes the unavailable row but keeps the stored lock while the passcode can open it (#14413)', async () => {
    const gone = run({ available: false, preferred: true });
    await expect(gone.handler()).resolves.toEqual({ available: false, lockEnabled: true, lockUnopenable: false });
    expect(gone.setBiometricAvailable).toHaveBeenCalledWith(false);
    expect(gone.setBiometricLockEnabled).toHaveBeenCalledWith(true);
    expect(gone.biometricLockEnabledRef.current).toBe(true);
  });

  it('reports an unopenable lock on a phone with no screen lock and leaves retiring it to the lock decision', async () => {
    const bare = run({ available: false, preferred: true, passcode: false });
    await expect(bare.handler()).resolves.toEqual({ available: false, lockEnabled: true, lockUnopenable: true });
    expect(bare.biometricLockEnabledRef.current).toBe(true);
  });
});

describe('the biometric row tracks availability', () => {
  it('applies the cold-restore reading before the session-transition guard can discard it', () => {
    const restore = provider.indexOf('if (active) setBiometricAvailable(biometric.available);');
    const guard = provider.indexOf('if (!active || sessionTransition.current !== coldRestoreTransition) return;');
    expect(restore).toBeGreaterThan(-1);
    expect(guard).toBeGreaterThan(restore);
  });

  it('re-reads the device on every transition into the foreground and re-takes the re-lock decision on the fresh reading', () => {
    expect(provider).toContain('if (biometricAvailabilityRefreshDue(previous, next)) {');
    expect(provider).toContain('void refreshBiometricAvailability().then((snapshot) => {\n            if (deletionReceipt.current) return;\n            if (foregroundLockAfterRefresh(snapshot, lockDue, protectedSurface) !== \'lock\') return;\n            setLocked(true);\n            if (!snapshot.lockUnopenable) return;');
    // The synchronous decision on the last known state still runs first, so
    // a slow probe never delays a lock that was already due.
    expect(provider.indexOf('if (biometricLockEnabled && lockDue) setLocked(true);')).toBeLessThan(provider.indexOf('foregroundLockAfterRefresh(snapshot, lockDue, protectedSurface)'));
  });

  it('re-reads the device when the Account screen mounts and exposes the callback to it', () => {
    expect(provider).toContain('refreshBiometricAvailability: () => Promise<BiometricAvailabilitySnapshot>;');
    expect(account).toContain('void refreshBiometricAvailability().catch(() => undefined);\n  }, [refreshBiometricAvailability]);');
    // The row itself still keys every copy and state off the live flag.
    expect(account).toContain("body={biometricFallback ?? (biometricAvailable ? t(\"Lock after the app has been backgrounded.\") : biometricUnavailableBody)}");
    // #12885: Android names its own biometrics, iPhone keeps Face ID and Touch ID.
    expect(account).toContain("const biometricUnavailableBody = Platform.OS === 'android'\n    ? t(\"Unavailable: this phone has no fingerprint or face unlock set up.\")\n    : t(\"Unavailable: this phone has no Face ID, Touch ID or fingerprint set up.\");");
    expect(account).toContain('disabled={!biometricRowOperable}');
    // #14413: a lock that is on stays operable while biometrics
    // read unavailable, so the passcode can turn it off; turning it on still
    // needs enrolled biometrics (setBiometricLock refuses it).
    expect(account).toContain('const biometricRowOperable = biometricAvailable || biometricLockEnabled;');
  });
});

// #12885: each platform names its own biometrics in
// the refusal notices, and its own power and feedback settings in the haptics
// note; iPhone keeps its wording.
describe('platform-named biometrics and power settings (#12885)', () => {
  it('names Android\'s biometrics in both refusal notices and keeps iPhone\'s', () => {
    expect(account).toContain("? t('Biometrics unavailable, or the confirmation was cancelled. Set up fingerprint or face unlock in system settings first.')\n        : t('Biometrics unavailable, or the confirmation was cancelled. Set up Face ID, Touch ID, or device biometrics in system settings first.')");
    expect(account).toContain("? t('Biometric re-lock is still on. Confirm with your fingerprint, face unlock or screen lock to turn it off.')\n        : t('Biometric re-lock is still on. Confirm with Face ID, Touch ID, or your device passcode to turn it off.')");
  });

  it('names Battery Saver on Android and Low Power Mode on iPhone in the haptics note', () => {
    expect(hapticCard).toContain(`<Body muted>{Platform.OS === 'android'
        ? t("Feedback depends on your phone’s hardware and system settings. On Android, Battery Saver or turning off vibration and haptics in Settings may suppress it.")
        : t("Feedback depends on your phone’s hardware and system settings. On iPhone, Low Power Mode, camera use or dictation may suppress it.")}</Body>`);
  });
});
