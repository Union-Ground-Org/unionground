// Types for messageArchive.js, read by the phone app's TypeScript (#12620).
// The shapes are what get_member_message_archive_states and
// set_member_message_archived (20261210140100 / 20261210140200) return.
export type ArchiveChoiceState = 'archived' | 'restored';

export type ArchiveRpcClient = {
  rpc: (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>;
};

export type ArchiveReadResult = {
  windowSize: number | null;
  canArchive: boolean;
  states: Record<string, ArchiveChoiceState>;
};

export type ArchiveWriteResult = {
  messageId: string;
  state: ArchiveChoiceState;
};

export type ArchivePartitionRow = {
  id: string;
  created_at?: string | null;
  sender_kind?: string | null;
  read_at?: string | null;
  saved?: boolean;
  reminder?: unknown;
  pending?: boolean;
};

export declare const ARCHIVE_STATE_BATCH: number;
export function archivableMessageIds(messages: readonly ArchivePartitionRow[]): string[];
export function readArchiveStates(result: unknown): ArchiveReadResult;
export function getMessageArchiveStates(client: ArchiveRpcClient, messageIds: readonly string[]): Promise<unknown>;
export function setMessageArchived(client: ArchiveRpcClient, messageId: string, archived: boolean): Promise<ArchiveWriteResult>;
export function partitionArchivedMessages<Row extends ArchivePartitionRow>(
  messages: readonly Row[],
  options?: {
    windowSize?: number | null;
    states?: Readonly<Record<string, ArchiveChoiceState>>;
    focusMessageId?: string | null;
    readerPerspective?: 'member' | 'steward';
  },
): { visible: Row[]; archived: Row[] };
