import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';

import {
  archivableMessageIds,
  getMessageArchiveStates,
  partitionArchivedMessages,
  readArchiveStates,
  setMessageArchived,
  type ArchiveChoiceState,
  type ArchiveRpcClient,
} from '../lib/messagingShared';
import { withReadDeadline } from '../lib/readDeadline';
import type { MemberMessage } from '../models/member';

// REQ-UNIONGROUND-MESSAGES-ARCHIVE-RECENT-AND-MEMBER-ONLY-DELETE-20261206
// (#12620): phone parity for the reader's own archive in a direct conversation.
// Uses the same two server RPCs (get_member_message_archive_states and
// set_member_message_archived) and the same partitioning rule
// (src/features/messaging/messageArchive.js) as the website, including the
// steward desk's unanswered-member-message rule (ledger 1634).

export type { ArchiveChoiceState };

export type NativeMessageArchiveWriter = {
  client: () => Promise<ArchiveRpcClient>;
  isCurrent: () => Promise<boolean>;
  check: () => Promise<'current' | 'changed' | 'unavailable'>;
};

export type PracticeArchiveStore = {
  states: Readonly<Record<string, ArchiveChoiceState>>;
  setState: (messageID: string, state: ArchiveChoiceState) => void;
};

type ArchiveSnapshot = {
  scopeKey: string;
  failed: boolean;
  windowSize: number | null;
  canArchive: boolean;
  states: Record<string, ArchiveChoiceState>;
};

type LocalArchiveOverride = {
  state: ArchiveChoiceState;
  commit: number;
};

type AdaptedRow = {
  id: string;
  created_at: string;
  sender_kind: 'member' | 'steward';
  read_at: string | null;
  saved: boolean;
  reminder: boolean;
  pending: boolean;
  source: MemberMessage;
};

type RawArchiveWrite = {
  messageId?: string;
  state?: ArchiveChoiceState;
  practice?: boolean;
  stale?: boolean;
};

function errorCodeOf(error: unknown): string | null {
  if (!error || typeof error !== 'object' || !('code' in error)) return null;
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' ? code : null;
}

export type RedactMemberMessageResult = {
  redacted: boolean;
  alreadyRedacted: boolean;
  held: boolean;
  reasonCode: string | null;
  message: {
    id: string;
    body: '';
    redactedAt: string | null;
    redactionReason: string | null;
    learningRemovalHeldAt: string | null;
  };
};

// REQ-UNIONGROUND-MESSAGES-ARCHIVE-RECENT-AND-MEMBER-ONLY-DELETE-20261206
// (#12620): only a member removes a message they wrote as a member in their
// own conversation; public.redact_member_message is the server authority.
export async function redactMemberMessage(
  writer: NativeMessageArchiveWriter,
  messageID: string,
): Promise<RedactMemberMessageResult> {
  const client = await writer.client();
  const { data, error } = await client.rpc('redact_member_message', { p_message_id: messageID });
  if (error) throw error;
  const payload = data && typeof data === 'object' ? data as Record<string, unknown> : null;
  const confirmed = payload?.redacted === true || payload?.alreadyRedacted === true || payload?.held === true;
  if (!payload || !confirmed) throw new Error('Message removal was not confirmed.');
  const row = payload.message && typeof payload.message === 'object' ? payload.message as Record<string, unknown> : null;
  const reasonCode = typeof payload.reasonCode === 'string' ? payload.reasonCode : null;
  return {
    redacted: payload.redacted === true,
    alreadyRedacted: payload.alreadyRedacted === true,
    held: payload.held === true,
    reasonCode,
    message: {
      id: typeof row?.id === 'string' ? row.id : messageID,
      body: '',
      redactedAt: typeof row?.redacted_at === 'string' ? row.redacted_at : null,
      redactionReason: typeof row?.redaction_reason === 'string' ? row.redaction_reason : reasonCode,
      learningRemovalHeldAt: typeof row?.learning_removal_held_at === 'string' ? row.learning_removal_held_at : null,
    },
  };
}

export type NativeMessageArchive = {
  enabled: boolean;
  ready: boolean;
  failed: boolean;
  canArchive: boolean;
  visible: MemberMessage[];
  archived: MemberMessage[];
  archive: (messageID: string) => Promise<RawArchiveWrite>;
  restore: (messageID: string) => Promise<RawArchiveWrite>;
  retry: () => void;
};

export function useNativeMessageArchive({
  writer,
  messages,
  marks,
  marksReady = true,
  scopeKey,
  focusMessageId = null,
  readerPerspective,
  enabled,
  practiceOnly,
  practiceStore = null,
}: {
  writer: NativeMessageArchiveWriter | null;
  messages: readonly MemberMessage[];
  marks: { saved: ReadonlySet<string>; reminded: ReadonlySet<string> };
  marksReady?: boolean;
  scopeKey: string;
  focusMessageId?: string | null;
  readerPerspective: 'member' | 'steward';
  enabled: boolean;
  practiceOnly: boolean;
  practiceStore?: PracticeArchiveStore | null;
}): NativeMessageArchive {
  const active = enabled && writer !== null;
  // When saved/reminder protection reads for the loaded
  // message set have not both succeeded yet, suspend automatic partitioning so
  // no protected message can be hidden while explicit archive choices still hold.
  const adapted = useMemo<AdaptedRow[]>(() => messages.map((row) => ({
    id: row.id,
    created_at: row.createdAt,
    sender_kind: row.senderKind,
    read_at: row.readAt,
    saved: !marksReady || marks.saved.has(row.id),
    reminder: !marksReady || marks.reminded.has(row.id),
    pending: false,
    source: row,
  })), [messages, marks.saved, marks.reminded, marksReady]);

  const ids = useMemo<string[]>(() => archivableMessageIds(adapted), [adapted]);
  const idsKey = ids.join(',');
  const idsRef = useRef<string[]>(ids);
  idsRef.current = ids;

  const writerRef = useRef<NativeMessageArchiveWriter | null>(writer);
  writerRef.current = writer;
  const scopeRef = useRef<string>(scopeKey);
  scopeRef.current = scopeKey;

  const [loaded, setLoaded] = useState<ArchiveSnapshot | null>(null);
  const [overrides, setOverrides] = useState<Record<string, LocalArchiveOverride>>({});
  const [revision, setRevision] = useState(0);

  // Per-message user operation tickets (`opSeq` / `latestOpByMessage`) reject
  // superseded acknowledgements when Archive and Bring back overlap.
  // `commitSeq` orders accepted local writes against server reads so a read
  // started before a write cannot clobber it, while a fresh read started after
  // the write retires the local override and reflects cross-device changes.
  const opSeq = useRef(0);
  const latestOpByMessage = useRef<Map<string, number>>(new Map());
  const commitSeq = useRef(0);
  const generation = useRef(0);

  useEffect(() => {
    generation.current += 1;
    opSeq.current += 1;
    commitSeq.current += 1;
    latestOpByMessage.current.clear();
    setLoaded(null);
    setOverrides({});
  }, [scopeKey]);

  useEffect(() => {
    if (!active || !idsKey) {
      setLoaded(null);
      return undefined;
    }
    let mounted = true;
    let readVersion = 0;

    const load = async () => {
      const currentWriter = writerRef.current;
      if (!currentWriter) return;
      const runGeneration = generation.current;
      const version = ++readVersion;
      const startedAtCommit = commitSeq.current;
      try {
        const client = await currentWriter.client();
        const raw: unknown = await withReadDeadline(getMessageArchiveStates(client, idsRef.current));
        const owned = await currentWriter.isCurrent();
        if (!mounted || !owned || runGeneration !== generation.current || version !== readVersion) return;
        const parsed = readArchiveStates(raw);
        setLoaded({ scopeKey, failed: false, ...parsed });
        // Retire only overrides committed before this live server read began.
        if (!practiceOnly) {
          setOverrides((current) => {
            let changed = false;
            const next: Record<string, LocalArchiveOverride> = {};
            for (const [id, entry] of Object.entries(current)) {
              if (entry.commit > startedAtCommit) next[id] = entry;
              else changed = true;
            }
            return changed ? next : current;
          });
        }
      } catch (error: unknown) {
        const proof = await currentWriter.check();
        if (!mounted || proof === 'changed' || runGeneration !== generation.current || version !== readVersion) return;
        // Ledger 1634: any failed read (first or later) clears any earlier
        // window so every message shows. A 42501 refusal (PIN step-up or lost
        // sign-in) stays quiet; other failures show Try again.
        setLoaded({
          scopeKey,
          failed: errorCodeOf(error) !== '42501',
          windowSize: null,
          canArchive: false,
          states: {},
        });
      }
    };

    void load();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void load();
    });
    return () => {
      mounted = false;
      subscription.remove();
    };
  }, [active, idsKey, scopeKey, revision, practiceOnly]);

  const read = loaded?.scopeKey === scopeKey ? loaded : null;
  const windowSize = active ? read?.windowSize ?? null : null;
  const canArchive = Boolean(active && windowSize && read?.canArchive);

  const states = useMemo<Record<string, ArchiveChoiceState>>(() => {
    const merged: Record<string, ArchiveChoiceState> = {
      ...(read?.states ?? {}),
      ...(practiceOnly && practiceStore ? practiceStore.states : {}),
    };
    for (const [id, entry] of Object.entries(overrides)) {
      merged[id] = entry.state;
    }
    return merged;
  }, [read, practiceOnly, practiceStore, overrides]);

  const partitioned = useMemo<{ visible: MemberMessage[]; archived: MemberMessage[] }>(() => {
    if (!active) return { visible: [...messages], archived: [] };
    const result = partitionArchivedMessages(adapted, {
      windowSize,
      states,
      focusMessageId,
      readerPerspective,
    });
    return {
      visible: result.visible.map((row) => row.source),
      archived: result.archived.map((row) => row.source),
    };
  }, [active, adapted, messages, windowSize, states, focusMessageId, readerPerspective]);

  const setArchived = useCallback(async (messageID: string, archived: boolean): Promise<RawArchiveWrite> => {
    const expected: ArchiveChoiceState = archived ? 'archived' : 'restored';
    const opTicket = ++opSeq.current;
    latestOpByMessage.current.set(messageID, opTicket);
    if (practiceOnly) {
      if (archived && !canArchive) {
        throw Object.assign(new Error('archive is for workers'), { code: '42501' });
      }
      const commit = ++commitSeq.current;
      practiceStore?.setState(messageID, expected);
      setOverrides((current) => ({ ...current, [messageID]: { state: expected, commit } }));
      return { messageId: messageID, state: expected, practice: true };
    }
    const currentWriter = writerRef.current;
    if (!currentWriter) throw new Error('Archive unavailable.');
    const startScope = scopeRef.current;
    const startGeneration = generation.current;
    const isSuperseded = () => (
      startScope !== scopeRef.current
      || startGeneration !== generation.current
      || latestOpByMessage.current.get(messageID) !== opTicket
    );
    try {
      const client = await currentWriter.client();
      if (isSuperseded()) return { messageId: messageID, stale: true };
      const result = await setMessageArchived(client, messageID, archived);
      const owned = await currentWriter.isCurrent();
      if (!owned || isSuperseded()) {
        return { ...result, stale: true };
      }
      const state: ArchiveChoiceState | null = result?.state === 'archived' || result?.state === 'restored' ? result.state : null;
      if (!state || state !== expected) throw new Error('Archive not confirmed.');
      const commit = ++commitSeq.current;
      setOverrides((current) => ({ ...current, [messageID]: { state, commit } }));
      return result;
    } catch (error: unknown) {
      if (isSuperseded()) return { messageId: messageID, stale: true };
      throw error;
    }
  }, [canArchive, practiceOnly, practiceStore]);

  const archive = useCallback((messageID: string) => setArchived(messageID, true), [setArchived]);
  const restore = useCallback((messageID: string) => setArchived(messageID, false), [setArchived]);
  const retry = useCallback(() => setRevision((value) => value + 1), []);

  return {
    enabled: active,
    ready: Boolean(windowSize),
    failed: Boolean(active && read?.failed),
    canArchive,
    visible: partitioned.visible,
    archived: partitioned.archived,
    archive,
    restore,
    retry,
  };
}
