// #14158: the Steward's messages on the phones, through the website's own
// calls (src/lib/stewardMessages.js). The list is a read on the shared client;
// a send carries the session of the person who pressed it (#9203), so an
// account change in flight sends nothing.
import type { Session } from '@supabase/supabase-js';
import {
  loadStewardMessageRecipients, sendStewardMessage, StewardMessageNotSent, type StewardMessagePurpose, type StewardMessageRecipient,
} from '../../../../src/lib/stewardMessages.js';
import { peerConversationsChanged } from './peerConversations';
import { captureSessionWriter, getSupabaseClient } from './supabase';

export type { StewardMessagePurpose, StewardMessageRecipient };

export async function listMyStewardMessageRecipients(purpose: StewardMessagePurpose, caseID: string | null): Promise<StewardMessageRecipient[] | null> {
  const client = getSupabaseClient();
  if (!client) return null;
  return loadStewardMessageRecipients(client, purpose, caseID);
}

export async function sendMyStewardMessage(session: Session | null, message: {
  purpose: StewardMessagePurpose; caseId: string | null; recipientId: string; body: string; operationId: string;
}): Promise<{ via: 'peer' | 'steward'; conversationId: string; messageId: string | null }> {
  const writer = captureSessionWriter(session);
  let client: Awaited<ReturnType<typeof writer.client>>;
  try {
    client = await writer.client();
  } catch (cause) {
    throw new StewardMessageNotSent('unconfirmed', cause);
  }
  const answer = await sendStewardMessage(client, message);
  peerConversationsChanged();
  return answer;
}
