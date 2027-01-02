import type { MemberConversation } from '../models/member';
import type { UnreadDirectState } from '../features/useUnreadDirectConversations';

// Provider lifecycle VM tests model native I/O explicitly. Their dashboard
// fixtures already own the conversation rows; no additional backend read is
// relevant to those auth/session cases. Catch up tests exercise the real hook.
const idle: UnreadDirectState = { rows: [], total: 0, complete: false, status: 'ready', retry() {}, confirmRead() {} };
export const unreadDirectProviderFixture = {
  useUnreadDirectConversations: () => idle,
  unreadDirectFits: () => true,
  mergeUnreadDirectConversations: (recent: MemberConversation[]) => recent,
};
