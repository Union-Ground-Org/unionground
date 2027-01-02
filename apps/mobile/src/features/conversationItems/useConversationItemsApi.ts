import { useMemo } from 'react';

import { conversationItemsApi, type ConversationHat, type ConversationItemsApi, type ConversationItemsWriter } from '../../lib/conversationNamedItems';
import { canOpenFeature } from '../../lib/featureCatalog';
import { captureSessionWriter } from '../../services/supabase';
import { nativeDirectAudience } from '../../services/stewardDirectInbox';
import { useApp } from '../../state/AppProvider';

// #14123: the one place a screen gets the named-item calls. They go out under
// the session the screen holds now, and a new person, organization, chapter,
// role set or worn hat gives a new scope key, so nothing read or sent for one
// reader reaches the next (an account switch cannot publish an old send). A
// shared demo visit still reads its cards, as it reads its messages, but
// writes nothing to the server, so it offers no sharing (canShare).
export function useConversationItemsApi(): { api: ConversationItemsApi | null; canShare: boolean; hat: ConversationHat; scopeKey: string; mayOpenTasks: boolean } {
  const { mode, session, organizationID, dashboard, authorizedRoles, organizationRoles, chapterRoles, sampleHat, chosenStaffRole, sharedDemoVisit } = useApp();
  const live = mode === 'authenticated' && Boolean(session);
  const hat = nativeDirectAudience({
    sampleHat: live ? sampleHat : null,
    chosenStaffRole: live ? chosenStaffRole : null,
    authorizedRoles: live ? authorizedRoles : [],
  });
  const userID = session?.user.id ?? null;
  const chapterID = dashboard?.member.chapterID ?? null;
  const scopeKey = JSON.stringify([userID, organizationID ?? null, chapterID, authorizedRoles ?? null, organizationRoles ?? null, chapterRoles ?? null, sampleHat ?? null, chosenStaffRole ?? null, hat]);
  const api = useMemo(() => {
    if (!live) return null;
    const writer = captureSessionWriter(session);
    const calls: ConversationItemsWriter = { client: () => writer.client() };
    return conversationItemsApi(calls, hat);
    // The scope key names everything the calls belong to.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, scopeKey]);
  const mayOpenTasks = canOpenFeature(mode, 'tasks', chapterRoles, organizationRoles);
  return { api, canShare: api !== null && !sharedDemoVisit, hat, scopeKey, mayOpenTasks };
}
