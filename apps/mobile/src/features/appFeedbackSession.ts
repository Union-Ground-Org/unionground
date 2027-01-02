import { sessionIDFromAccessToken } from '../lib/sessionLineage';
import type { useApp } from '../state/AppProvider';

// The same demo account can represent a different visitor on each login.
// Use only the session identifier, never a rotating token, as a draft key.
export function appFeedbackLogin(session: ReturnType<typeof useApp>['session']): string | null {
  return session?.access_token ? sessionIDFromAccessToken(session.access_token) : null;
}
