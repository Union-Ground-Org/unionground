// Which device-storage space this run of the app uses
// (REQ-UNIONGROUND-NATIVE-DEMO-PRACTICE-ISOLATION-20261130, #11124).
//
// The store build runs either on Production or, after Explore the demo, on the
// SAMPLE demo (lib/storeDemo). The demo's session already lives under its own
// storage key. Device stores that a session fills or purges (offline notes,
// public downloads and their sign-out clean-up marker) also get a separate
// demo space, so a demo visit can never read, overwrite or erase what a member
// keeps on this phone. lib/config settles the space once, from the same
// launch-time decision that picks the backend; it cannot change until the
// app restarts. Until it is settled (tests that replace lib/config), the run
// uses the Production space, which is how every build behaved before.

export type DeviceStoreSpace = 'production' | 'store-demo';

let settled: DeviceStoreSpace | null = null;

export function settleDeviceStoreSpace(storeDemo: boolean): void {
  const next: DeviceStoreSpace = storeDemo ? 'store-demo' : 'production';
  if (settled !== null && settled !== next) throw new Error('The device storage space is already decided for this run.');
  settled = next;
}

export function deviceStoreSpace(): DeviceStoreSpace {
  return settled ?? 'production';
}

export function inStoreDemoSpace(): boolean {
  return deviceStoreSpace() === 'store-demo';
}
