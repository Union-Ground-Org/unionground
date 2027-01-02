import { checkBusinessContinuation } from './businessWriteContinuation';
import { withReadDeadline } from './readDeadline';
import type { MobileSessionWriter } from '../services/supabase';

/**
 * Whether a write failed without any answer from the server, so that it may
 * have been saved (#16114): the connection dropped, or a gateway answered for
 * the database. A refusal carries the database's or PostgREST's own code.
 */
export function writeWasNotAnswered(error: unknown): boolean {
  const code: unknown = typeof error === 'object' && error !== null ? Reflect.get(error, 'code') : null;
  return !(typeof code === 'string' && code !== '');
}

/** What a look for an unanswered save found: the entry, that it is not there, or that it could not be read. */
export type Looked<T> = { entry: T } | 'absent' | 'unread';

/**
 * Looks for the entry a save made whose answer was lost (#16114). Nothing may
 * be sent a second time on 'unread': the entry can be there unseen.
 */
export async function lookForSaved<T>(writer: Pick<MobileSessionWriter, 'check'>, current: () => boolean, read: () => Promise<T | null>): Promise<Looked<T>> {
  if (await checkBusinessContinuation(writer, current) !== 'current') return 'unread';
  try {
    const entry = await withReadDeadline(read());
    if (!current()) return 'unread';
    return entry === null ? 'absent' : { entry };
  } catch { return 'unread'; } // swallow-ok: the words beside the button say that the list could not be read.
}
