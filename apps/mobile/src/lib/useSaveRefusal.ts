import { useContext, useId, useLayoutEffect, useRef } from 'react';
import { NavigationContext } from 'expo-router/build/react-navigation/core/NavigationContext';
import { useAccessibilityAnnouncementQueue } from './announce';
import { AppCoverContext } from './appCover';
import { staffAuthorityScopeKey } from './hatFunctions';
import { NoticeAnnouncementsDeferred } from './hatSwitchCover';
import { useNativeUi } from './useNativeUi';
import { useRequestGeneration } from './useRequestGeneration';
import { useApp } from '../state/AppProvider';

// #15979: speak from the rejected action, never by replaying an error left
// on screen or in device storage. A retry or privacy cover retires both a
// pending result and words still waiting in the shared queue.
export function useSaveRefusal(scope = '') {
  const cover = useContext(AppCoverContext);
  const deferred = useContext(NoticeAnnouncementsDeferred);
  const navigation = useContext(NavigationContext);
  const { language, locale } = useNativeUi();
  // Settings can stay mounted through a role change, even without a chapter.
  const app = useApp();
  const owner = staffAuthorityScopeKey(app, [useId(), scope, cover, deferred, language, locale]);
  const requests = useRequestGeneration(owner);
  const announce = useAccessibilityAnnouncementQueue(owner);
  const cancel = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    // A retained screen can lose and regain focus without rendering between
    // the two events. Retire the speech ticket on blur, not the save itself.
    const retire = () => {
      requests.invalidate();
      cancel.current?.();
      cancel.current = null;
    };
    const offBlur = navigation?.addListener('blur', retire);
    return () => { offBlur?.(); retire(); };
  }, [navigation, requests]);
  return () => {
    cancel.current?.();
    const startedHere = !navigation || navigation.isFocused();
    const attempt = requests.begin();
    return (message: string) => {
      if (startedHere && attempt.isCurrent() && (!navigation || navigation.isFocused())
        && cover === 'none' && !deferred && !app.locked && !app.privacyCovered) {
        cancel.current = announce(message);
      }
    };
  };
}
