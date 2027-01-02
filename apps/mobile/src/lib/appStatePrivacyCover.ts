import { useEffect, useRef } from 'react';
import type { AppStateStatus } from 'react-native';
import type { NativeLanguage } from './nativeUiCopy';

// Whether leaving the foreground should raise the full-screen privacy cover.
// iOS keeps an in-app provider sheet (Google's web authentication session) on
// screen while the app reports `inactive`. The cover would lie over that sheet
// and blank it. While a native sign-in prompt is open, `inactive`
// therefore leaves the cover down; real backgrounding still raises it.
export function shouldCoverOnAppState(next: AppStateStatus, protectedSurface: boolean, nativeAuthPromptOpen: boolean): boolean {
  if (!protectedSurface) return false;
  if (next === 'background') return true;
  return next === 'inactive' && !nativeAuthPromptOpen;
}

// The provider clears profile data during revalidation. Keep only the last
// known language for this cover, scoped to the same signed-in member.
export function usePrivacyCoverLanguage(userID: string | null, language: NativeLanguage | null | undefined): NativeLanguage | null {
  const last = useRef<{ userID: string; language: NativeLanguage } | null>(null);
  useEffect(() => {
    if (!userID || last.current?.userID !== userID) last.current = null;
    if (userID && language) last.current = { userID, language };
  }, [userID, language]);

  if (!userID) return null;
  if (language) return language;
  return last.current?.userID === userID ? last.current.language : null;
}
