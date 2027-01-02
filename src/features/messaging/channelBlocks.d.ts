export type ChannelBlocks = { readonly people: readonly string[]; readonly official: readonly string[]; readonly chapterId?: string };
export type ChannelPostAuthor = {
  author_id?: string | null; authorId?: string | null; author_role?: string | null; authorRole?: string | null;
  written_in_office?: boolean | null; writtenInOffice?: boolean | null; written_as_staff?: boolean | null; writtenAsStaff?: boolean | null; removed_at?: string | null; removedAt?: string | null;
};
export declare const NO_CHANNEL_BLOCKS: ChannelBlocks;
export function loadChannelBlocks(client: unknown): Promise<ChannelBlocks | null>;
export function confirmedChannelBlocks(previous: Partial<ChannelBlocks> | null | undefined, answer: unknown, blocked: boolean, chapterId?: string | null): ChannelBlocks | null;
export function isHiddenChannelPost(post: ChannelPostAuthor | null | undefined, blocks: ChannelBlocks | null | undefined): boolean;
export function shownChannelPostsFilter(blocks: ChannelBlocks | null | undefined): string | null;
