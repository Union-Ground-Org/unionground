import { reminderScope } from '../lib/plusChooser';
import { useBusinessWriter } from '../lib/useBusinessWriter';
import type { MobileSessionWriter } from '../services/supabase';
import { useApp } from '../state/AppProvider';

// One shared eligibility hook for the + chooser, the Reminder sheet and Mine:
// requires the non-null bound writer id from useBusinessWriter to match the
// signed-in account so losing sign-in proof withdraws all three together.
export function usePersonalReminderAccess(enabled = true): {
  scope: string | null;
  writer: MobileSessionWriter | null;
  hasBoundIdentity: boolean;
} {
  const app = useApp();
  const writer = useBusinessWriter();
  const userId = writer?.userId ?? null;
  const scope = enabled ? reminderScope(app, userId) : null;
  // An identity can keep a hidden draft during step-up. Only scope grants access.
  const hasBoundIdentity = Boolean(userId && userId === app.session?.user.id);
  return { scope, writer: scope ? writer : null, hasBoundIdentity };
}
