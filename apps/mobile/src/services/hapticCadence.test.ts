import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import { createRequestGeneration } from '../lib/requestGeneration';
import { stewardRequestEnded } from '../lib/stewardReplyRefusal';

const provider = readFileSync(new URL('../state/AppProvider.tsx', import.meta.url), 'utf8');
const conversation = readFileSync(new URL('../../app/conversation/[id].tsx', import.meta.url), 'utf8');

function feedback() {
  return { select: vi.fn(), success: vi.fn(), warning: vi.fn(), impact: vi.fn() };
}
function executable(source: string, environment: Record<string, unknown>): () => Promise<void> {
  return runInNewContext(ts.transpile(source, { target: ts.ScriptTarget.ES2022 }), environment) as () => Promise<void>;
}

const lostMessages = {
  own: { current: 'none' },
  during: (_sent: unknown, work: () => Promise<unknown>) => work(),
  keyFor: (keys: { keyFor: (intent: string) => string }, intent: string) => keys.keyFor(intent),
  // #16797: nothing was sent before in these tests.
  before: () => undefined, went: () => false,
};
describe('feedback belongs to the initiating action', () => {
  it.each(['current', 'changed', 'unavailable', 'retired-during-proof'])('Guide keeps its answer but gates the success cue on %s Auth proof', async (state) => {
    const haptics = feedback();
    const received = vi.fn();
    const reply = { answer: 'Accepted answer', sources: [] };
    const callback = provider.match(/const askCompass = useCallback\((async[\s\S]*?), \[(?:mode, )?session(?:, captureAuthenticatedSessionGuard)?\]\);/)?.[1];
    if (!callback) throw new Error('Guide callback missing');
    let active = true;
    const writer = { isCurrent: async () => {
      if (state === 'retired-during-proof') active = false;
      return state === 'current' || state === 'retired-during-proof';
    } };
    const run = executable(`const ask = ${callback}; const run = async () => received(await ask('Question', [], writer)); run;`, {
      mode: 'authenticated', writer, received, haptics, sendCompassQuestion: async () => reply,
      captureAuthenticatedSessionGuard: () => () => active,
    });
    await run();
    expect(received).toHaveBeenCalledWith(reply);
    expect(haptics.success).toHaveBeenCalledTimes(state === 'current' ? 1 : 0);
  });
  it.each(['preview', 'authenticated', 'failed'])('dashboard refresh stays silent: %s', async (mode) => {
    const haptics = feedback();
    const callback = provider.match(/const refresh = useCallback\((async[\s\S]*?), \[.*?\]\);/)?.[1];
    if (!callback) throw new Error('Refresh callback missing');
    const run = executable(`const run = ${callback}; run;`, {
      mode, session: {}, previewHat: 'member', dashboard: {}, previewDesk: {}, previewThreads: {},
      setRefreshing: vi.fn(), snapshotPreviewHat: vi.fn(), haptics, doorOpen: () => true,
      setTimeout: (done: () => void) => done(),
      fetchDashboard: mode === 'failed' ? vi.fn().mockRejectedValue(new Error('offline')) : vi.fn(),
    });
    await run();
    for (const pulse of Object.values(haptics)) expect(pulse).not.toHaveBeenCalled();
  });

  it.each(['confirmed', 'refresh-failed', 'refused'])('conversation send reports its write outcome, not its reload: %s', async (outcome) => {
    const haptics = feedback();
    const setDraft = vi.fn();
    const setSendError = vi.fn();
    const start = conversation.indexOf('async function send()');
    // send() is followed by the screen's loading return (#13576 removed the
    // conversation's own react(), which used to follow it).
    const end = conversation.indexOf("\n  if (loading || mode === 'booting')", start);
    expect(end).toBeGreaterThan(start);
    const run = executable(`${conversation.slice(start, end)}; send;`, {
      stewardRequestEnded, draft: 'Message', draftEdits: createRequestGeneration(), thread: {}, id: 'thread', sending: false, loading: false, scope: { current: 'same' },
      writer: {}, mode: 'authenticated', userID: 'member', composeAction: null, readVersion: { current: 1 },
      // #15043: the in-flight text and its held copy (no refresh hides the thread here).
      sendingText: { current: '' }, pendingKept: { current: null },
      // #15893: what a lost answer is compared with (unconfirmedSend.ts); this reload never holds the message.
      history: { messages: [] }, threadMessages: [], unconfirmedSend: { current: null }, unseenSends: { current: [] }, sentMessageArrived: () => false, sameSentWords: () => false, MESSAGE_NOT_CONFIRMED: 'not confirmed',
      withReadDeadline: (read: Promise<unknown>) => read, setRefreshStale: vi.fn(), isReadRefusal: () => false, noStewardCanRead: () => false,
      // #15526: the send runs through the typed text holder (conversationRefresh.screen.test.tsx).
      typedSend: (_sent: unknown, work: () => Promise<unknown>) => work(),
      sentWords: { during: (_text: string, work: () => Promise<unknown>) => work() }, letGoOfSent: vi.fn(),
      // #17151: and through what waits for a lost answer (the same suite).
      lost: lostMessages, ITEM_NOT_AVAILABLE: 'This item is no longer available to you. Remove it or retry after checking your access.',
      // A member conversation: the staff guide finisher stays out of it.
      staffAccess: false, chosenStaffRole: null, authorizedRoles: [], finishStaffGuide: vi.fn(), liveStaffGuideHat: vi.fn(),
      setSending: vi.fn(), setSendError, setDraft, setThread: vi.fn(), refresh: vi.fn(), haptics,
      // #14123: no task or form attached, so the plain reply path runs.
      attached: null, items: { api: null }, itemSends: { keyFor: () => 'op-1', clear: vi.fn() }, wordsIntent: (body: string) => body, namedItems: { reload: vi.fn() }, setAttached: vi.fn(), namedItemRefusal: () => null,
      sendMemberMessage: outcome === 'refused' ? vi.fn().mockRejectedValue(new Error('refused')) : vi.fn(),
      loadConversationThread: outcome === 'refresh-failed' ? vi.fn().mockRejectedValue(new Error('offline')) : vi.fn().mockResolvedValue({ messages: [] }),
    });
    await run();
    expect(haptics.success).toHaveBeenCalledTimes(outcome === 'refused' ? 0 : 1);
    expect(haptics.warning).toHaveBeenCalledTimes(outcome === 'refused' ? 1 : 0);
    if (outcome === 'refused') expect(setDraft).not.toHaveBeenCalled();
    else expect(setDraft).toHaveBeenCalledWith('');
    if (outcome === 'refresh-failed') expect(setSendError).toHaveBeenLastCalledWith('Message saved. Refresh is unavailable.');
  });

  // #14123: a message with a task or form attached reports the same way, keeps
  // the text and the item when the item is refused, and retries a lost answer
  // under the same operation key.
  it.each(['confirmed', 'item-refused'])('a send with an attached item reports its write outcome: %s', async (outcome) => {
    const haptics = feedback();
    const setDraft = vi.fn();
    const setAttached = vi.fn();
    const setSendError = vi.fn();
    const reload = vi.fn();
    const keyFor = vi.fn(() => 'op-1');
    const send = outcome === 'item-refused' ? vi.fn().mockRejectedValue({ code: '42501', message: 'item unavailable' }) : vi.fn().mockResolvedValue({ messageID: 'm1', message: {} });
    const start = conversation.indexOf('async function send()');
    const end = conversation.indexOf("\n  if (loading || mode === 'booting')", start);
    // The module's own rule (conversationNamedItems.test.ts); this file loads no phone runtime.
    const namedItemRefusal = (error: { code?: string; message?: string }) => (error?.code === '42501' && error.message?.includes('item') ? 'item' : null);
    const run = executable(`${conversation.slice(start, end)}; send;`, {
      stewardRequestEnded, draft: 'Please look', draftEdits: createRequestGeneration(), thread: {}, id: 'thread', sending: false, loading: false, scope: { current: 'same' },
      writer: {}, mode: 'authenticated', userID: 'member', composeAction: null, readVersion: { current: 1 },
      // #15043: the in-flight text and its held copy (no refresh hides the thread here).
      sendingText: { current: '' }, pendingKept: { current: null },
      // #15893: what a lost answer is compared with (unconfirmedSend.ts); this reload never holds the message.
      history: { messages: [] }, threadMessages: [], unconfirmedSend: { current: null }, unseenSends: { current: [] }, sentMessageArrived: () => false, sameSentWords: () => false, MESSAGE_NOT_CONFIRMED: 'not confirmed',
      withReadDeadline: (read: Promise<unknown>) => read, setRefreshStale: vi.fn(), isReadRefusal: () => false, noStewardCanRead: () => false,
      // #15526: the send runs through the typed text holder (conversationRefresh.screen.test.tsx).
      typedSend: (_sent: unknown, work: () => Promise<unknown>) => work(),
      sentWords: { during: (_text: string, work: () => Promise<unknown>) => work() }, letGoOfSent: vi.fn(),
      // #17151: and through what waits for a lost answer (the same suite).
      lost: lostMessages, ITEM_NOT_AVAILABLE: 'This item is no longer available to you. Remove it or retry after checking your access.',
      staffAccess: false, chosenStaffRole: null, authorizedRoles: [], finishStaffGuide: vi.fn(), liveStaffGuideHat: vi.fn(),
      setSending: vi.fn(), setSendError, setDraft, setThread: vi.fn(), refresh: vi.fn(), haptics,
      attached: { kind: 'form', id: 'form-1', title: 'Issue' }, items: { api: { send }, canShare: true }, itemSends: { keyFor, clear: vi.fn() },
      namedItems: { reload }, setAttached, namedItemRefusal,
      sendMemberMessage: vi.fn(), sendStewardReply: vi.fn(),
      loadConversationThread: vi.fn().mockResolvedValue({ messages: [] }),
    });
    await run();
    expect(send).toHaveBeenCalledWith({ kind: 'private', conversationID: 'thread', body: 'Please look', item: { kind: 'form', id: 'form-1', title: 'Issue' }, operationID: 'op-1' });
    expect(haptics.success).toHaveBeenCalledTimes(outcome === 'confirmed' ? 1 : 0);
    expect(haptics.warning).toHaveBeenCalledTimes(outcome === 'confirmed' ? 0 : 1);
    if (outcome === 'confirmed') {
      expect(setAttached).toHaveBeenCalledWith(null);
      expect(reload).toHaveBeenCalled();
      expect(setDraft).toHaveBeenCalledWith('');
    } else {
      expect(setAttached).not.toHaveBeenCalled();
      expect(setDraft).not.toHaveBeenCalled();
      expect(setSendError).toHaveBeenLastCalledWith('This item is no longer available to you. Remove it or retry after checking your access.');
    }
  });
});
