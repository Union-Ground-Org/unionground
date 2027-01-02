import * as LocalAuthentication from 'expo-local-authentication';
import * as SecureStore from 'expo-secure-store';

import { nativeCatalogLabel, type NativeLanguage } from '../lib/nativeUiCopy';

const preferenceKey = 'org.unionground.app.biometric-lock';

// Enrolled, usable biometrics. This drives the Account "Biometric re-lock" row
// (turning the lock on needs a biometric). On iPhone it also reads false when
// the person has refused Union Ground's Face ID permission, while the device
// passcode can still confirm them, so it never decides whether a lock may be
// released (BUG-UNIONGROUND-PHONE-APP-LOCK-RELEASED-ON-FACE-ID-DENIAL-20261215).
export async function biometricsAvailable(): Promise<boolean> {
  const [hardware, enrolled] = await Promise.all([
    LocalAuthentication.hasHardwareAsync(),
    LocalAuthentication.isEnrolledAsync(),
  ]);
  return hardware && enrolled;
}

// Whether the device can confirm its owner at all: a passcode, PIN, pattern or
// password, or enrolled biometrics (iOS LAPolicy.deviceOwnerAuthentication,
// Android KeyguardManager.isDeviceSecure). A refused Face ID permission still
// leaves the passcode, so this stays true; only a phone with no screen lock
// reads false.
export async function deviceCanConfirmOwner(): Promise<boolean> {
  return (await LocalAuthentication.getEnrolledLevelAsync()) !== LocalAuthentication.SecurityLevel.NONE;
}

// The title is the app's on both phones, and so is Cancel on iPhone; they take the
// person's language (#16989). The rest of the sheet is the phone's own.
export async function authenticateForUnlock(language: NativeLanguage): Promise<boolean> {
  if (!(await deviceCanConfirmOwner())) return false;
  const result = await LocalAuthentication.authenticateAsync({
    promptMessage: nativeCatalogLabel(language, 'Unlock Union Ground'),
    cancelLabel: nativeCatalogLabel(language, 'Use sign in instead'),
    disableDeviceFallback: false,
  });
  return result.success;
}

export async function readBiometricLockPreference(): Promise<boolean> {
  return (await SecureStore.getItemAsync(preferenceKey)) === 'enabled';
}

export async function saveBiometricLockPreference(enabled: boolean): Promise<void> {
  if (enabled) await SecureStore.setItemAsync(preferenceKey, 'enabled');
  else await SecureStore.deleteItemAsync(preferenceKey);
}
