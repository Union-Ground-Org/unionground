export type StewardMessagePurpose = 'case_help' | 'group_proposal' | 'bargaining_note' | 'member_share';
export type StewardMessageRecipient = { id: string; name: string; initials: string; named: boolean };
export type StewardMessageRefusal = 'recipient' | 'limit' | 'words' | 'stepUp' | 'practice' | 'unconfirmed';
export type StewardMessageClient = { rpc: (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }> };
export type StewardMessageWords = Record<'to' | 'standIn' | 'coordinator' | 'member' | 'readers' | 'memberReaders' | 'what' | 'edit' | 'send' | 'sending' | 'sent' | 'open' | 'another'
  | 'nobody' | 'nobodyMember' | 'unread' | 'retry' | StewardMessageFailure, string>;
export declare const STEWARD_MESSAGE_LIMIT: number;
export declare const STEWARD_MESSAGE_WORDS: Readonly<Record<'en' | 'es', StewardMessageWords>>;
export type StewardMessageFailure = StewardMessageRefusal | 'unsure' | 'unsureStepUp';
export type StewardMessageAnswer = { via: 'peer' | 'steward'; conversationId: string; messageId: string | null };
export type StewardMessageKept = StewardMessageAnswer & { name: string };
export type StewardMessageTopic = { purpose: StewardMessagePurpose; caseId?: string | null; body: string };
export type StewardMessageTry = {
  operationId: string;
  answered(answer: StewardMessageAnswer, seen: boolean): void;
  failed(error: unknown, seen: boolean): { answer: StewardMessageKept; reason: null } | { answer: null; reason: StewardMessageFailure };
};
export type StewardMessageKeys = {
  start(senderId: string | null | undefined, message: StewardMessageTopic & { recipientId: string; name: string }): StewardMessageTry;
  takeLate(senderId: string | null | undefined, message: StewardMessageTopic): StewardMessageKept | null;
};
export function createStewardMessageKeys(randomUUID?: () => string, now?: () => number): StewardMessageKeys;
export class StewardMessageNotSent extends Error {
  constructor(reason: StewardMessageRefusal, cause?: unknown);
  reason: StewardMessageRefusal;
}
export function loadStewardMessageRecipients(client: StewardMessageClient, purpose: StewardMessagePurpose, caseId?: string | null): Promise<StewardMessageRecipient[] | null>;
export function sendStewardMessage(client: StewardMessageClient, message: {
  purpose: StewardMessagePurpose; caseId?: string | null; recipientId: string; body: string; operationId: string;
}): Promise<{ via: 'peer' | 'steward'; conversationId: string; messageId: string | null }>;
export function stewardMessageRefusal(error: unknown): StewardMessageRefusal;
export function stewardMessageWords(lang: string, name?: string): StewardMessageWords;
