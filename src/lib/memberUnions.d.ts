export type MemberUnion = { organizationId: string; from: number; until: number | null };
export type UnionStanding = 'open' | 'other' | 'left';
type UnionConversation = { organizationId?: string | null; createdAt?: string | null };

export function loadMemberUnions(client: unknown, userId: string | null | undefined): Promise<MemberUnion[] | null>;
export function normalizeMemberUnions(rows: unknown): MemberUnion[] | null;
export function conversationUnion(conversation: UnionConversation, unions: readonly MemberUnion[] | null, openUnionId: string | null | undefined): string | null | undefined;
export function inOpenUnion(conversation: UnionConversation, unions: readonly MemberUnion[] | null, openUnionId: string | null | undefined): boolean;
export function unionStanding(conversation: UnionConversation, unions: readonly MemberUnion[] | null, openUnionId: string | null | undefined): UnionStanding | null;
export type ConversationUnions = Readonly<Record<string, { union: string | null; stewardCanRead: boolean }>>;
export function loadConversationUnions(client: unknown): Promise<ConversationUnions | null>;
export function asksConversationUnionsAgain(told: ConversationUnions | null): boolean;
export function conversationUnionWords(conversation: UnionConversation & { id: string; stewardUserId?: string | null }, known: {
  unions: readonly MemberUnion[] | null; openUnionId: string | null | undefined; openName?: string | null; openCanRead?: boolean | null; told?: ConversationUnions | null;
}): { standing: UnionStanding; name: string | null; before: 'refused' | 'waits' | 'left' | null } | null;
export function needsMemberUnions(conversations: readonly { counterpartRole?: string }[] | null | undefined, openUnionId: string | null | undefined): boolean;
