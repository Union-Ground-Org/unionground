import { useIsFocused } from 'expo-router';
import { useCallback, useContext, useId, useLayoutEffect, useRef } from 'react';

import { queueAccessibilityAnnouncement } from '../lib/announce';
import { AppCoverContext } from '../lib/appCover';
import { NoticeAnnouncementsDeferred } from '../lib/hatSwitchCover';

// #15979: a retained Home or Settings card can lose its screen while a
// request is out. Retire both the callback and any still-queued words.
export function useCardFailureAnnouncement(owner: string | undefined, language: string) {
  const id = useId();
  const focused = useIsFocused();
  const covered = useContext(AppCoverContext) !== 'none';
  const deferred = useContext(NoticeAnnouncementsDeferred);
  const active = useRef(false);
  const attempt = useRef(0);
  const pending = useRef<(() => void) | null>(null);

  const cancel = useCallback(() => {
    attempt.current += 1;
    pending.current?.();
    pending.current = null;
  }, []);

  useLayoutEffect(() => {
    active.current = Boolean(owner) && focused && !covered && !deferred;
    return () => { active.current = false; cancel(); };
  }, [owner, language, focused, covered, deferred, cancel]);

  const begin = useCallback(() => {
    cancel();
    const current = attempt.current;
    return (words: string) => {
      if (active.current && attempt.current === current && !pending.current) {
        pending.current = queueAccessibilityAnnouncement(words, `${id}:${current}`);
      }
    };
  }, [cancel, id]);

  return { begin, cancel };
}
