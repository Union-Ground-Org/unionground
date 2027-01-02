import { createContext } from 'react';

/**
 * What the app lock and the privacy cover ask of the windows open under them
 * (#16084): `covered`, stay as they are, blank, and let no new one come up;
 * `closed`, go away (the saved guides are open while the app is locked).
 */
export type WindowsUnderCover = 'none' | 'covered' | 'closed';
export const AppCoverContext = createContext<WindowsUnderCover>('none');

/**
 * Completion of an account deletion takes priority; the saved guides stay
 * readable under the lock. A sign-out covers those too: from the confirmed
 * press until it is settled, whoever holds the phone reads nothing (#16275).
 */
export function appCover({ deletionShown, privacyCovered, locked, signingOut, pathname }: { deletionShown: boolean; privacyCovered: boolean; locked: boolean; signingOut: boolean; pathname: string }): { shown: boolean; windows: WindowsUnderCover } {
  const covered = !deletionShown && (privacyCovered || locked || signingOut);
  const shown = covered && (signingOut || pathname !== '/offline');
  return { shown, windows: shown ? 'covered' : covered && locked ? 'closed' : 'none' };
}
