import type { Session } from '@supabase/supabase-js';

export const originalLogin = '11111111-1111-4111-8111-111111111111';
export const replacementLogin = '22222222-2222-4222-8222-222222222222';

export function staffCaseTestSession(userId: string, sessionID = originalLogin, rotation = 0): Session {
  return {
    user: { id: userId },
    access_token: `header.${btoa(JSON.stringify({ session_id: sessionID, rotation }))}.signature`,
  } as Session;
}
