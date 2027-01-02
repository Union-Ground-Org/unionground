import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// BUG-UNIONGROUND-PHONE-APP-LOCK-RELEASED-ON-FACE-ID-DENIAL-20261215 (#14413):
// on a physical iPhone 15 Plus, "Union Ground is locked" -> Unlock -> Don't
// Allow on the first Face ID permission prompt -> close the passcode sheet
// opened protected content with no authentication. These cases run the real
// native boundary (expo-local-authentication mocked at the module edge) and
// the provider's own unlock and cold-restore lock steps.

const native = vi.hoisted(() => ({
  hasHardware: true,
  enrolled: true,
  level: 3,
  result: { success: true } as { success: boolean; error?: string },
  authenticateAsync: vi.fn(),
}));

vi.mock('expo-local-authentication', () => ({
  SecurityLevel: { NONE: 0, SECRET: 1, BIOMETRIC_WEAK: 2, BIOMETRIC_STRONG: 3 },
  hasHardwareAsync: async () => native.hasHardware,
  isEnrolledAsync: async () => native.enrolled,
  getEnrolledLevelAsync: async () => native.level,
  authenticateAsync: native.authenticateAsync,
}));
vi.mock('expo-secure-store', () => ({ getItemAsync: vi.fn(), setItemAsync: vi.fn(), deleteItemAsync: vi.fn() }));

const { authenticateForUnlock, biometricsAvailable, deviceCanConfirmOwner } = await import('../services/biometrics');

beforeEach(() => {
  native.hasHardware = true;
  native.enrolled = true;
  native.level = 3;
  native.result = { success: true };
  native.authenticateAsync.mockReset();
  native.authenticateAsync.mockImplementation(async () => native.result);
});

// iOS reports a refused Face ID permission as biometryNotAvailable, so both
// hasHardwareAsync and isEnrolledAsync read false while the passcode remains
// (LAPolicy.deviceOwnerAuthentication still evaluates, level SECRET).
function faceIdRefused() {
  native.hasHardware = false;
  native.enrolled = false;
  native.level = 1;
}

describe('the unlock prompt (#14413)', () => {
  it('still offers the device passcode when Face ID permission is refused', async () => {
    faceIdRefused();
    native.result = { success: true };
    expect(await biometricsAvailable()).toBe(false);
    expect(await deviceCanConfirmOwner()).toBe(true);
    await expect(authenticateForUnlock('en')).resolves.toBe(true);
    expect(native.authenticateAsync).toHaveBeenCalledWith(expect.objectContaining({ disableDeviceFallback: false }));
  });

  // #16989: the prompt was always in English. Its title, and on iPhone its Cancel, are the app's own words.
  it.each<['en' | 'es', string, string]>([['en', 'Unlock Union Ground', 'Use sign in instead'], ['es', 'Desbloquear Union Ground', 'Usar el inicio de sesión']])(
    'asks in the person’s language (%s)', async (language, promptMessage, cancelLabel) => {
      await authenticateForUnlock(language);
      expect(native.authenticateAsync).toHaveBeenCalledWith(expect.objectContaining({ promptMessage, cancelLabel }));
    });

  it('fails when the passcode sheet is closed', async () => {
    faceIdRefused();
    native.result = { success: false, error: 'user_cancel' };
    await expect(authenticateForUnlock('en')).resolves.toBe(false);
    expect(native.authenticateAsync).toHaveBeenCalledTimes(1);
  });

  it('offers the screen lock when enrollment was removed (iPhone or Android)', async () => {
    native.enrolled = false;
    native.level = 1;
    await expect(authenticateForUnlock('en')).resolves.toBe(true);
    expect(native.authenticateAsync).toHaveBeenCalledTimes(1);
  });

  it('never succeeds on a phone with no passcode and no biometrics', async () => {
    native.hasHardware = false;
    native.enrolled = false;
    native.level = 0;
    expect(await deviceCanConfirmOwner()).toBe(false);
    await expect(authenticateForUnlock('en')).resolves.toBe(false);
    expect(native.authenticateAsync).not.toHaveBeenCalled();
  });
});

const provider = readFileSync(new URL('./AppProvider.tsx', import.meta.url), 'utf8');
const compile = (source: string) => ts.transpile(`const handler = ${source}; handler;`, { target: ts.ScriptTarget.ES2022 });

describe('the lock screen Unlock action (#14413)', () => {
  const callback = provider.match(/const unlock = useCallback\((async[\s\S]*?), \[\]\);/)?.[1];
  if (!callback) throw new Error('Provider unlock callback was not found');

  function run(success: boolean) {
    const setLocked = vi.fn();
    const ask = vi.fn(async () => success);
    const handler = runInNewContext(compile(callback!), {
      authenticateForUnlock: ask, setLocked,
      haptics: { success: vi.fn(async () => undefined), warning: vi.fn(async () => undefined) },
    }) as (language: string) => Promise<boolean>;
    return { handler, setLocked, ask };
  }

  it('keeps the lock when Face ID is refused and the passcode sheet is closed', async () => {
    const closed = run(false);
    await expect(closed.handler('es')).resolves.toBe(false);
    expect(closed.setLocked).not.toHaveBeenCalled();
  });

  it('opens only after the device confirms the person', async () => {
    const confirmed = run(true);
    await expect(confirmed.handler('es')).resolves.toBe(true);
    expect(confirmed.setLocked).toHaveBeenCalledWith(false);
    expect(confirmed.ask).toHaveBeenCalledExactlyOnceWith('es');
  });

  it('has no other path that releases the lock on a biometric reading', () => {
    expect(provider).not.toContain("decision === 'release'");
    expect(provider).not.toContain('const lockEnabled = enabled && available;');
  });
});

describe('the cold-start lock (#14413)', () => {
  const source = provider.match(/const lockRestoredSession = (\(\) => \{[\s\S]*?\n {6}\});/)?.[1];
  if (!source) throw new Error('Provider lockRestoredSession step was not found');

  function run(biometric: { available: boolean; lockEnabled: boolean; lockUnopenable: boolean }) {
    const env = {
      lockEnabled: biometric.lockEnabled, biometric,
      setLocked: vi.fn(), setBiometricLockEnabled: vi.fn(), biometricLockEnabledRef: { current: biometric.lockEnabled },
      saveBiometricLockPreference: vi.fn(async () => undefined),
    };
    (runInNewContext(compile(source!), env) as () => void)();
    return env;
  }

  it('locks a restored session when Face ID permission was refused but the passcode remains', () => {
    const env = run({ available: false, lockEnabled: true, lockUnopenable: false });
    expect(env.setLocked).toHaveBeenCalledWith(true);
    expect(env.saveBiometricLockPreference).not.toHaveBeenCalled();
    expect(env.biometricLockEnabledRef.current).toBe(true);
  });

  it('locks a phone with no screen lock and retires the preference, so Sign out ends it', () => {
    const env = run({ available: false, lockEnabled: true, lockUnopenable: true });
    expect(env.setLocked).toHaveBeenCalledWith(true);
    expect(env.setLocked).not.toHaveBeenCalledWith(false);
    expect(env.saveBiometricLockPreference).toHaveBeenCalledWith(false);
    expect(env.biometricLockEnabledRef.current).toBe(false);
  });

  it('does not lock when the person never turned the lock on', () => {
    const env = run({ available: true, lockEnabled: false, lockUnopenable: false });
    expect(env.setLocked).not.toHaveBeenCalled();
  });
});

// Device proof on the iPhone 15 Plus: after Face ID was refused, a cold
// relaunch opened Home. The restored session's own auth event moved the
// session transition before the cold reading landed, and the transition guard
// returned before any lock was applied.
describe('the cold-start lock when an auth meeting wins the restore race (#14413)', () => {
  const start = provider.indexOf('const lockEnabled = biometric.lockEnabled;');
  const guard = 'if (!active || sessionTransition.current !== coldRestoreTransition) return;';
  const end = provider.indexOf(guard, start);
  if (start < 0 || end < 0) throw new Error('Provider cold-restore lock segment was not found');
  const segment = ts.transpile(`(() => { ${provider.slice(start, end + guard.length)} })`, { target: ts.ScriptTarget.ES2022 });

  function run(options: { moved: boolean; identity: unknown; lockEnabled: boolean }) {
    const env = {
      active: true,
      biometric: { available: false, lockEnabled: options.lockEnabled, lockUnopenable: false },
      sessionTransition: { current: options.moved ? 8 : 7 }, coldRestoreTransition: 7,
      observedAuthIdentity: { current: options.identity },
      setLocked: vi.fn(), setBiometricLockEnabled: vi.fn(), biometricLockEnabledRef: { current: false },
      saveBiometricLockPreference: vi.fn(async () => undefined),
    };
    (runInNewContext(segment, env) as () => void)();
    return env;
  }

  it('still locks the session the auth meeting restored', () => {
    const env = run({ moved: true, identity: { userID: 'robin' }, lockEnabled: true });
    expect(env.setLocked).toHaveBeenCalledWith(true);
    expect(env.biometricLockEnabledRef.current).toBe(true);
    expect(env.setBiometricLockEnabled).toHaveBeenCalledWith(true);
  });

  it('does not lock when the auth meeting signed the person out', () => {
    const env = run({ moved: true, identity: null, lockEnabled: true });
    expect(env.setLocked).not.toHaveBeenCalled();
  });

  it('does not lock when the person never turned the lock on', () => {
    const env = run({ moved: true, identity: { userID: 'robin' }, lockEnabled: false });
    expect(env.setLocked).not.toHaveBeenCalled();
  });

  it('leaves the normal restore path to the steps after the guard', () => {
    const env = run({ moved: false, identity: { userID: 'robin' }, lockEnabled: true });
    expect(env.setLocked).not.toHaveBeenCalled();
  });
});
