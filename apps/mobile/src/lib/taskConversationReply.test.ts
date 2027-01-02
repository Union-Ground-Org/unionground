import { describe, expect, it, vi } from 'vitest';

import { sendTaskReply, taskReplyBody, TaskReplyNotSent, TaskReplyRetryMismatch, TASK_REPLY_LIMIT, type TaskReplyRpc } from './taskConversationReply';

// BUG-UG-NATIVE-IOS-TASK-DISCUSSION-HAS-NO-REPLY-FIELD-20261117
// (#9081): a phone reply goes through the website's send function with the
// trimmed text, and comes back as the screen's message row.
const taskID = '5b0d6c2e-7f41-4c39-9a52-1f3e8d7c6b10';
const saved = { id: 'saved-1', taskId: taskID, chapterId: 'chapter-a', senderId: 'steward', recipientId: 'officer', body: 'On my way.', createdAt: '2026-11-17T23:50:00.000Z' };

describe('task conversation reply', () => {
  it('sends the trimmed text through send_chapter_task_message and returns the saved row', async () => {
    const rpc = vi.fn<TaskReplyRpc>(async () => ({ data: saved, error: null }));
    await expect(sendTaskReply(rpc, taskID, '  On my way.  ')).resolves.toEqual({ id: 'saved-1', body: 'On my way.', created_at: saved.createdAt, sender_id: 'steward', recipient_id: 'officer' });
    expect(rpc).toHaveBeenCalledWith('send_chapter_task_message', { p_task_id: taskID, p_body: 'On my way.' });
  });

  // #9537: with the screen's operation key the reply reaches the keyed
  // send_chapter_task_message, which returns the first reply on a retry.
  it('passes the operation key to the keyed send when the screen gives one', async () => {
    const rpc = vi.fn<TaskReplyRpc>(async () => ({ data: saved, error: null }));
    await sendTaskReply(rpc, taskID, '  On my way.  ', 'op-1');
    expect(rpc).toHaveBeenCalledWith('send_chapter_task_message', { p_task_id: taskID, p_body: 'On my way.', p_operation_id: 'op-1' });
  });

  it('sends nothing for blank text, text over 2,000 characters, or no client', async () => {
    const rpc = vi.fn<TaskReplyRpc>(async () => ({ data: saved, error: null }));
    for (const draft of ['', '   ', 'x'.repeat(TASK_REPLY_LIMIT + 1)]) await expect(sendTaskReply(rpc, taskID, draft)).rejects.toBeInstanceOf(TaskReplyNotSent);
    await expect(sendTaskReply(null, taskID, 'On my way.')).rejects.toBeInstanceOf(TaskReplyNotSent);
    expect(rpc).not.toHaveBeenCalled();
    expect(taskReplyBody('x'.repeat(TASK_REPLY_LIMIT))).toHaveLength(TASK_REPLY_LIMIT);
  });

  it.each(['PGRST301', 'PGRST302', 'PGRST303'])('treats %s as a definite pre-dispatch refusal', async (code) => {
    const rpc = vi.fn<TaskReplyRpc>(async () => ({ data: null, error: { code } }));
    await expect(sendTaskReply(rpc, taskID, 'On my way.')).rejects.toBeInstanceOf(TaskReplyNotSent);
  });

  it('distinguishes a known refusal from a missing receipt or a codeless error', async () => {
    const refused = vi.fn<TaskReplyRpc>(async () => ({ data: null, error: { code: '22023', message: 'task unavailable' } }));
    const empty = vi.fn<TaskReplyRpc>(async () => ({ data: null, error: null }));
    await expect(sendTaskReply(refused, taskID, 'On my way.')).rejects.toThrow('Task reply not sent');
    const codeless = vi.fn<TaskReplyRpc>(async () => ({ data: null, error: { message: 'connection dropped' } }));
    await expect(sendTaskReply(empty, taskID, 'On my way.')).rejects.toThrow('Task reply not confirmed');
    await expect(sendTaskReply(codeless, taskID, 'On my way.')).rejects.toThrow('Task reply not confirmed');
  });

  // Ledger 1013: only the keyed function's retry-mismatch refusal is told
  // apart; every other 22023 stays a plain not-sent refusal.
  it('names the retry-mismatch refusal and leaves other 22023 refusals as not sent', async () => {
    const mismatch = vi.fn<TaskReplyRpc>(async () => ({ data: null, error: { code: '22023', message: 'task reply retry does not match the original send' } }));
    const other = vi.fn<TaskReplyRpc>(async () => ({ data: null, error: { code: '22023', message: 'message recipient is unavailable' } }));
    const changed = await sendTaskReply(mismatch, taskID, 'On my way.', 'key-1').catch((error: unknown) => error);
    expect(changed).toBeInstanceOf(TaskReplyRetryMismatch);
    expect(changed).toBeInstanceOf(TaskReplyNotSent);
    const refused = await sendTaskReply(other, taskID, 'On my way.', 'key-1').catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(TaskReplyNotSent);
    expect(refused).not.toBeInstanceOf(TaskReplyRetryMismatch);
  });
});
