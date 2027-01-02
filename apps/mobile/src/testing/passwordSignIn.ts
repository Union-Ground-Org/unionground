import { dropTypedText, holdTypedText, typedTextLoginChanged } from '../lib/typedTextStore';

// #15526: what the provider does around the sign-in a PIN session is asked
// for, for a screen test with its own app fixture. The words are read while
// the screen is mounted, the screen goes, and the new login is judged before
// the next one mounts (AppProvider.tsx, resumeDraftHolder.ts).
export async function passwordSignIn(unmount: () => Promise<void>, stepUp = true): Promise<void> {
  holdTypedText('pin-login');
  await unmount();
  typedTextLoginChanged('password-login', stepUp);
}
export function forgetPasswordSignIn(): void { dropTypedText(); }
