import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { asksConversationUnionsAgain, conversationUnionWords, inOpenUnion, loadConversationUnions, loadMemberUnions, needsMemberUnions, type ConversationUnions, type MemberUnion } from '../../../../src/lib/memberUnions.js';
import { loadOrganizationName } from '../../../../src/lib/organizationName.js';
import { withReadDeadline } from '../lib/readDeadline';
import { useNativeUi } from '../lib/useNativeUi';
import type { MemberConversation } from '../models/member';
import { getSupabaseClient } from '../services/supabase';
import { useApp } from '../state/AppProvider';

type Read = { key: string; unions: MemberUnion[] | null; name: string | null; available: boolean | null };
const UNREAD: Read = { key: '', unions: null, name: null, available: null };
type Told = { base: string; asked: string; value: ConversationUnions | null; openWith: readonly MemberConversation[] | null };
const UNTOLD: Told = { base: '', asked: '', value: null, openWith: null };

// Short: what opens the right conversation waits for this answer.
async function readMemberships(userID: string): Promise<MemberUnion[] | null> {
  try {
    const client = getSupabaseClient();
    return client ? await withReadDeadline(loadMemberUnions(client, userID), 3_000) : null;
  } catch { // swallow-ok: unread memberships are unknown; the recorded union and the server decide, and the next list asks again.
    return null;
  }
}

// Whether a Steward of the open union can receive a message now; null when unread.
async function readAvailable(): Promise<boolean | null> {
  try {
    const client = getSupabaseClient();
    if (!client) return null;
    const { data, error }: { data: unknown; error: unknown } = await withReadDeadline(Promise.resolve(client.rpc('get_member_steward_message_available')));
    return !error && typeof data === 'boolean' ? data : null;
  } catch { // swallow-ok: the words stay what they were before; the server decides at the send.
    return null;
  }
}

// Only for the words a member of several unions reads; nothing waits for it.
async function readWords(organizationID: string): Promise<Pick<Read, 'name' | 'available'>> {
  let name: string | null = null;
  try {
    const client = getSupabaseClient();
    if (client) name = await loadOrganizationName(client, organizationID);
  } catch { /* swallow-ok: a name that could not be read is left out of the words */ }
  return { name, available: await readAvailable() };
}

async function readConversationUnions(): Promise<ConversationUnions | null> {
  try {
    const client = getSupabaseClient();
    return client ? await withReadDeadline(loadConversationUnions(client)) : null;
  } catch { // swallow-ok: the words stay what they were before; the server decides at the send.
    return null;
  }
}

const opensIn = (unions: MemberUnion[] | null, openUnionID: string | null) => ({
  prefers: (row: MemberConversation) => Boolean(openUnionID) && row.organizationId === openUnionID,
  allows: (row: MemberConversation) => inOpenUnion(row, unions, openUnionID),
});

/**
 * #15989: which union's Stewards each of the member's conversations is with
 * (src/lib/memberUnions.js, the website's rule too). A member with one union
 * gets no words here and the conversation they got before. `showsWords` is false
 * for a screen that only opens a conversation: it reads nothing for the words.
 */
export function useStewardUnions(conversations: readonly MemberConversation[], showsWords = true) {
  const { mode, session, organizationID } = useApp();
  const { t } = useNativeUi();
  const userID = mode === 'authenticated' ? session?.user.id ?? null : null;
  const own = conversations.filter((row) => !row.ownerUserId || row.ownerUserId === userID);
  const key = userID && organizationID && needsMemberUnions(own, organizationID) ? `${userID} ${organizationID}` : '';
  const [read, setRead] = useState<Read>(UNREAD);
  const reading = useRef<Promise<MemberUnion[] | null> | null>(null);
  // A read that failed is made again with the next list of conversations.
  const failed = Boolean(key) && read.key === key && read.unions === null;
  const failedWith = useRef<readonly MemberConversation[] | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const before = failedWith.current;
    failedWith.current = failed ? conversations : null;
    if (failed && before !== null && before !== conversations) setAttempt((count) => count + 1);
  }, [conversations, failed]);
  useEffect(() => {
    if (!key || !userID || !organizationID) return undefined;
    let live = true;
    const memberships = readMemberships(userID);
    reading.current = memberships;
    void memberships.then(async (unions) => {
      if (!live) return;
      setRead({ ...UNREAD, key, unions });
      // A member of one union sees and reads nothing more.
      if (!showsWords || !unions || unions.length < 2) return;
      const words = await readWords(organizationID);
      if (live) setRead({ key, unions, ...words });
    });
    return () => { live = false; };
  }, [attempt, key, organizationID, showsWords, userID]);
  const { unions, name, available } = key && read.key === key ? read : UNREAD;
  // While nobody in the open union can receive a message, that is asked again
  // with each next list too, because a Steward can come back. An answer that
  // is lost changes nothing.
  const closedWith = useRef<readonly MemberConversation[] | null>(null);
  useEffect(() => {
    const before = closedWith.current;
    closedWith.current = available === false ? conversations : null;
    if (available !== false || before === null || before === conversations) return undefined;
    let live = true;
    void readAvailable().then((value) => {
      if (live && value !== null) setRead((old) => (old.key === key && old.available !== value ? { ...old, available: value } : old));
    });
    return () => { live = false; };
  }, [available, conversations, key]);
  // The name of each conversation's union, and whether a Steward there can read
  // it, for a member of several. Nothing waits for it. Asked again for a new
  // conversation, and with the next list after a failure or while a
  // conversation has nobody to read it (the website's
  // useMemberUnions does the same).
  const base = showsWords && unions && unions.length > 1 ? key : '';
  const asked = base && `${base} ${own.map((row) => row.id).sort().join(',')}`;
  const [answer, setAnswer] = useState<Told>(UNTOLD);
  const list = useRef(conversations);
  list.current = conversations;
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    if (answer.asked === asked && answer.openWith && answer.openWith !== conversations) setTurn((count) => count + 1);
  }, [answer, asked, conversations]);
  useEffect(() => {
    if (!asked) return undefined;
    let live = true;
    void readConversationUnions().then((value) => {
      if (live) setAnswer((old) => ({ base, asked, value: value ?? (old.base === base ? old.value : null), openWith: asksConversationUnionsAgain(value) ? list.current : null }));
    });
    return () => { live = false; };
  }, [asked, base, turn]);
  const told = base && answer.base === base ? answer.value : null;
  const openUnionID = mode === 'authenticated' ? organizationID : null;

  const words = useCallback((row: MemberConversation) => (
    row.ownerUserId && row.ownerUserId !== userID ? null
      : conversationUnionWords(row, { unions, openUnionId: openUnionID, openName: name, openCanRead: available, told })
  ), [available, name, openUnionID, told, unions, userID]);
  const note = useCallback((row: MemberConversation): string | null => {
    const said = words(row);
    if (!said) return null;
    if (said.standing === 'left') return said.name ? t('With the committee members of {union}, a union you left', { union: said.name }) : t('With the committee members of a union you left');
    if (said.name) return t('With the committee members of {union}', { union: said.name });
    return said.standing === 'open' ? t('With the committee members of the union you have open') : t('With the committee members of another union of yours');
  }, [t, words]);
  /** Who reads it, where that is not the open chapter's Stewards. */
  const readers = useCallback((row: MemberConversation): string | null => {
    const said = words(row);
    return said && said.standing !== 'open'
      ? t('You and the committee members of the union this conversation belongs to can read it, with any organization-wide committee member there. Your employer cannot.')
      : null;
  }, [t, words]);
  /** Said by the message box, before anything is sent. */
  const before = useCallback((row: MemberConversation): string | null => {
    const said = words(row);
    if (!said?.before) return null;
    if (said.before === 'left') return t('You left this union, so its committee members may not be able to read a new message here.');
    if (said.before === 'waits') return said.name
      ? t('None of the committee members of {union} can read this conversation right now, so a message here would wait unread until one can.', { union: said.name })
      : t('None of the committee members of the union this conversation belongs to can read it right now, so a message here would wait unread until one can.');
    if (said.name) return t('None of the committee members of {union} can receive messages right now, so a message here would not be sent.', { union: said.name });
    return said.standing === 'open'
      ? t('None of the committee members of the union you have open can receive messages right now, so a message here would not be sent.')
      : t('None of the committee members of the union this conversation belongs to can receive messages right now, so a message here would not be sent.');
  }, [t, words]);
  /** Said when the server refused a message because no Steward could read it. */
  const refused = useCallback((row: MemberConversation): string | null => {
    const said = words(row);
    if (!said) return null;
    return said.name
      ? t('None of the committee members of {union} can read this conversation right now, so your message was not sent. Your text is kept.', { union: said.name })
      : t('None of the committee members of the union this conversation belongs to can read it right now, so your message was not sent. Your text is kept.');
  }, [t, words]);
  const opens = useMemo(() => opensIn(unions, openUnionID), [openUnionID, unions]);
  // Still asking, for at most three seconds, about an older conversation with no union recorded.
  const pending = Boolean(key) && read.key !== key && own.some((row) => !row.organizationId);
  /** The answer a press made while asking waits for. */
  const settled = async () => (pending ? opensIn(await reading.current, openUnionID) : opens);
  return { opens, note, readers, before, refused, pending, settled };
}

export function noStewardCanRead(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'details' in error && error.details === 'no_steward_assigned';
}

export function conversationAlreadyExists(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === '23505';
}
