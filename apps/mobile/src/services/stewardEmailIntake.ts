// Record #14665, area 2: steward email intake in both phone apps. The same two
// server functions the website's steward desk uses (src/lib/memberApi.js
// listStewardEmailIntakes and reviewStewardEmailIntake): the database decides
// who may read and review, and refuses a transition another steward already
// made.
import { withReadDeadline } from '../lib/readDeadline';
import type { MobileSessionWriter } from './supabase';
import { getSupabaseClient } from './supabase';

export const EMAIL_INTAKE_STATUSES = ['pending', 'reviewing', 'accepted', 'rejected'] as const;
export type EmailIntakeStatus = (typeof EMAIL_INTAKE_STATUSES)[number];
export type EmailIntakeAction = 'claim' | 'accept' | 'reject' | 'reopen';

export type StewardEmailIntake = {
  id: string;
  from: string;
  subject: string;
  text: string;
  /** The email is attached to a case this person cannot open: no sender, subject or text. */
  textWithheld: boolean;
  receivedAt: string | null;
  status: string;
  // Who took the last review step, by the server's own word.
  reviewedBy: string | null;
  autoRoutedAt: string | null;
  routeHold: string | null;
  routedCaseReference: string | null;
  caseAttached: boolean;
  knowledgeDraft: boolean;
};

const PAGE = 50;

const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const stamp = (value: unknown): string | null => (typeof value === 'string' && value ? value : null);

export function projectEmailIntake(row: Record<string, unknown>): StewardEmailIntake | null {
  const id = text(row.id);
  if (!id) return null;
  const routedCase = row.routedCase && typeof row.routedCase === 'object' ? row.routedCase as Record<string, unknown> : null;
  return {
    id,
    from: text(row.from),
    subject: text(row.subject),
    text: text(row.text),
    textWithheld: row.textWithheld === true,
    receivedAt: stamp(row.receivedAt),
    status: text(row.status),
    reviewedBy: stamp(row.reviewedBy),
    autoRoutedAt: stamp(row.autoRoutedAt),
    routeHold: stamp(row.routeHold),
    routedCaseReference: routedCase ? text(routedCase.reference) || null : null,
    caseAttached: row.caseAttached === true,
    knowledgeDraft: row.knowledgeDraft === true,
  };
}

// The reason a review was refused, in plain words. The server's messages
// (MFA staff role required, staff chapter required, intake unavailable,
// intake transition unavailable) map to what the steward can do about it.
export type EmailIntakeRefusal = 'staff' | 'gone' | 'moved' | 'failed';

export class EmailIntakeError extends Error {
  readonly reason: EmailIntakeRefusal;
  constructor(reason: EmailIntakeRefusal, cause?: unknown) {
    super(reason, { cause });
    this.reason = reason;
  }
}

export function emailIntakeRefusal(error: unknown): EmailIntakeRefusal {
  const value = error && typeof error === 'object' ? error as { code?: unknown; message?: unknown } : {};
  const message = typeof value.message === 'string' ? value.message.toLowerCase() : '';
  if (message.includes('transition unavailable')) return 'moved';
  if (message.includes('intake unavailable')) return 'gone';
  if (value.code === '42501' || message.includes('staff role required') || message.includes('staff chapter required')) return 'staff';
  return 'failed';
}

function client() {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('The secure mobile backend is not configured.');
  return supabase;
}

export async function loadStewardEmailIntakes(status: EmailIntakeStatus): Promise<StewardEmailIntake[]> {
  const result = await withReadDeadline(Promise.resolve(client().rpc('list_steward_email_intakes', { p_status: status, p_limit: PAGE })));
  if (result.error) throw new EmailIntakeError(emailIntakeRefusal(result.error), result.error);
  const rows = Array.isArray(result.data) ? result.data : [];
  return rows.flatMap((row) => {
    const item = row && typeof row === 'object' ? projectEmailIntake(row as Record<string, unknown>) : null;
    return item ? [item] : [];
  });
}

const REVIEWED_STATUS: Record<EmailIntakeAction, EmailIntakeStatus> = { claim: 'reviewing', accept: 'accepted', reject: 'rejected', reopen: 'reviewing' };

// After a refused step: did this person's own earlier press make it? Its answer
// can be lost while the server stored it (#16272). Unread or not found is a no.
export async function reviewedByPerson(intakeID: string, action: EmailIntakeAction, person: string | null): Promise<boolean> {
  if (!person) return false;
  try {
    return (await loadStewardEmailIntakes(REVIEWED_STATUS[action])).some((item) => item.id === intakeID && item.reviewedBy === person);
  } catch { return false; } // swallow-ok: the screen then says only that the email was changed
}

export async function reviewStewardEmailIntake(writer: MobileSessionWriter, intakeID: string, action: EmailIntakeAction): Promise<void> {
  const supabase = await writer.client();
  const result = await supabase.rpc('review_steward_email_intake', { p_intake_id: intakeID, p_action: action });
  if (result.error) throw new EmailIntakeError(emailIntakeRefusal(result.error), result.error);
}
