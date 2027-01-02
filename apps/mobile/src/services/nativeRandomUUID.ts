// The phone's UUID source (#12625): Hermes has no globalThis.crypto, so a UUID
// comes from expo-crypto, loaded only when first needed (as in
// ScheduleMeetingCard), so a module that imports the Supabase client never
// loads a native module. Kept apart from requestIdFetch.ts so the action
// trail (troubleshootingCapture.ts) can use it without an import cycle.
type UUIDSource = { randomUUID?: () => string } | undefined;

export function nativeRandomUUID(
  platform: UUIDSource = globalThis.crypto,
  loadExpoCrypto: () => { randomUUID: () => string } = () => require('expo-crypto') as typeof import('expo-crypto'),
): string {
  if (typeof platform?.randomUUID === 'function') return platform.randomUUID();
  return loadExpoCrypto().randomUUID();
}
