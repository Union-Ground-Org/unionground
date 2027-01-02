import { createContext, useContext } from 'react';

import type { PeerConversationsState } from './usePeerConversations';

// One scoped subscription for the tab badge, Home, Messages and Catch up.
// A private conversation never joins the steward dashboard or its pager.
export const PeerInbox = createContext<PeerConversationsState & { pending: boolean; reload: () => void }>({
  items: [], pending: false, failed: false, reload: () => undefined,
});

export function usePeerInbox() {
  return useContext(PeerInbox);
}
