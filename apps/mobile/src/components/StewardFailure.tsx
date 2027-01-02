import { useContext } from 'react';
import { AppCoverContext } from '../lib/appCover';
import { NoticeAnnouncementsDeferred } from '../lib/hatSwitchCover';
import { useOutcomeAnnouncement } from './ui';

function Speak({ message }: { message: string }) {
  useOutcomeAnnouncement(message);
  return null;
}

// Only the fixed failure sentence, never the form or the server's own words.
// Keep the same speaker mounted across both covers: passing null on lock
// would make an already delivered message sound new on unlock.
export function StewardFailure({ children }: { children: string }) {
  const deferred = useContext(NoticeAnnouncementsDeferred);
  const cover = useContext(AppCoverContext);
  return <NoticeAnnouncementsDeferred.Provider value={deferred || cover !== 'none'}>
    <Speak message={children} />
  </NoticeAnnouncementsDeferred.Provider>;
}
