import { useCallback, useContext, useId, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { NavigationContext } from 'expo-router/build/react-navigation/core/NavigationContext';

import { queueAccessibilityAnnouncement } from './announce';
import { AppCoverContext } from './appCover';
import { NoticeAnnouncementsDeferred } from './hatSwitchCover';

// Direct announcements bypass no-hide-descendants, so a page asks for itself
// whether something hides it: the role menu, a role switch, the app lock, the
// session check or a sign-out. The saved guides, open in front of the lock,
// are not hidden (`closed`); the pages behind them are not in front.
function useHidden(): boolean {
  const deferred = useContext(NoticeAnnouncementsDeferred);
  return useContext(AppCoverContext) === 'covered' || deferred;
}

/** Whether this page is the one in front, with nothing of the app's over it. */
export function usePageInFront(): boolean {
  const navigation = useContext(NavigationContext);
  const hidden = useHidden();
  const subscribe = useCallback((changed: () => void) => {
    if (!navigation) return () => undefined;
    const offFocus = navigation.addListener('focus', changed);
    const offBlur = navigation.addListener('blur', changed);
    return () => { offFocus(); offBlur(); };
  }, [navigation]);
  const read = () => navigation?.isFocused() ?? true;
  const focused = useSyncExternalStore(subscribe, read, read);
  return focused && !hidden;
}

/**
 * Says what a page draws, once, while that page is in front. Notice,
 * StateMessage and a failed role switch share this one dispatch path, and so
 * does every form's result (spokenResult.ts). Words that wait behind a cover
 * or another page are said on return, if they are still drawn.
 *
 * All of this ends when the words are handed to VoiceOver or TalkBack. Neither
 * gives them back: a sentence VoiceOver has queued may still be heard after the
 * phone locks, another page opens or somebody else signs in. So never pass
 * anything private: no note, name, number, case or union, only the plain
 * outcome. A form's result goes through useSpokenResult, which takes nothing
 * else. Two places that say the same sentence at the same moment are heard as
 * one (announce.ts), on purpose.
 *
 * `outcome` names what the words are about. With it they are said once for each
 * name: the same refusal twice is said twice, and an outcome already said is
 * not said again because its words changed, as with the language.
 */
export function useOutcomeAnnouncement(message: string | null, outcome?: string) {
  const announcementOwner = useId();
  const announcementAttempt = useRef(0);
  const enqueue = useCallback((words: string, onDispatch: () => void) => queueAccessibilityAnnouncement(
    words, `${announcementOwner}:${++announcementAttempt.current}`, onDispatch,
  ), [announcementOwner]);
  useSaidInFront(enqueue, message, outcome ?? message, undefined, outcome === undefined);
}

/**
 * The wait shared by every line that is said by itself (useOutcomeAnnouncement,
 * useAlertAnnouncement): only on the page in front with nothing over it, once
 * for each `said` and `attempt`. With `again`, words that went away and come
 * back are said again.
 */
export function useSaidInFront(
  enqueue: (words: string, onDispatch: () => void) => () => void,
  message: string | null,
  said: string | null,
  attempt: unknown,
  again: boolean,
) {
  const navigation = useContext(NavigationContext);
  // A11Y-UNIONGROUND-NATIVE-SCREEN-READER-MISSES-OUTCOMES-AND-CONTROLS-20261129:
  // the notice's words are queued for VoiceOver and TalkBack alike. A live
  // region on a view mounted with its text already set is dropped by Fabric
  // on Android (#11105), so TalkBack heard no newly shown notice.
  // Cancel pending work at commit, and only resume a still-mounted,
  // not-yet-dispatched outcome.
  const covered = useHidden();
  const dispatched = useRef<{ said: string | null; attempt: unknown } | null>(null);
  useLayoutEffect(() => {
    if (again && message !== dispatched.current?.said) dispatched.current = null;
    const done = () => dispatched.current !== null && dispatched.current.said === said && Object.is(dispatched.current.attempt, attempt);
    if (!message || covered || done()) return undefined;
    const send = () => enqueue(message, () => { dispatched.current = { said, attempt }; });
    // The floating menu has no enclosing navigation screen. A retained tab
    // waits for focus and gives up a pending delivery on blur.
    if (!navigation) return send();
    let cancel: (() => void) | undefined;
    const focus = () => {
      if (!cancel && !done()) cancel = send();
    };
    const blur = () => { cancel?.(); cancel = undefined; };
    const offFocus = navigation.addListener('focus', focus);
    const offBlur = navigation.addListener('blur', blur);
    if (navigation.isFocused()) focus();
    return () => { offFocus(); offBlur(); blur(); };
  }, [message, said, attempt, again, enqueue, covered, navigation]);
}
