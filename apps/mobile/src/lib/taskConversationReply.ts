// A reply in a chapter task's conversation (app/task-conversation/[id].tsx).
//
// BUG-UG-NATIVE-IOS-TASK-DISCUSSION-HAS-NO-REPLY-FIELD-20261117
// (#9081): the phone screen listed a task's messages but had no way to answer
// them. A reply goes through public.send_chapter_task_message, the function the
// website's task conversation uses (src/lib/memberApi.js
// sendChapterTaskMessage). The server picks the recipient (the assignee writes
// to the creator, the creator to the assignee), checks both are in the task's
// chapter, trims the text and refuses anything outside 1 to 2,000 characters.
//
// #9537: a reply carries the screen's operation key for its text, so Send
// again after a lost answer reaches the keyed send_chapter_task_message (from
// 20261203123439), which returns the first reply instead of posting a second.

import { TASK_MESSAGE_MAX, taskMessageBlock } from '../../../../src/lib/shared-core/taskMessageLimit.js';
import type { TaskMessage } from './taskConversationLoad';

export const TASK_REPLY_LIMIT = TASK_MESSAGE_MAX;

export type TaskReplyRpc = (
  name: 'send_chapter_task_message',
  args: { p_task_id: string; p_body: string; p_operation_id?: string },
) => PromiseLike<{ data: unknown; error: unknown }>;

export class TaskReplyNotSent extends Error {
  constructor() { super('Task reply not sent'); this.name = 'TaskReplyNotSent'; }
}

export class TaskReplyUnconfirmed extends Error {
  constructor() { super('Task reply not confirmed'); this.name = 'TaskReplyUnconfirmed'; }
}

// Ledger 1013 (#12202): a kept key whose first reply was saved
// for an earlier recipient or chapter is refused with this exact 22023
// (20261203123439). Nothing new was posted; the screen drops that key so the
// next Send of the text is a new reply to the task as it is now.
const RETRY_MISMATCH = 'task reply retry does not match the original send';
export class TaskReplyRetryMismatch extends TaskReplyNotSent {
  constructor() { super(); this.name = 'TaskReplyRetryMismatch'; }
}

// Task RPC validation and authorization refusals, PostgREST pre-dispatch
// refusals, and a cancelled SQL statement cannot have inserted a reply.
const definitiveRefusals = new Set<unknown>(['22023', '42501', '57014', 'PGRST202', 'PGRST301', 'PGRST302', 'PGRST303']);

function taskReplyFailure(error: unknown) {
  const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
  const message = error && typeof error === 'object' && 'message' in error ? error.message : undefined;
  if (code === '22023' && message === RETRY_MISMATCH) return new TaskReplyRetryMismatch();
  return definitiveRefusals.has(code) ? new TaskReplyNotSent() : new TaskReplyUnconfirmed();
}

// The text that would be sent, or null when there is nothing to send or it is
// over the limit.
export function taskReplyBody(draft: string): string | null {
  const body = draft.trim();
  return taskMessageBlock(body) ? null : body;
}

// Posts the reply and returns the saved row in the screen's message shape. A
// refused or unconfirmed reply carries a typed outcome without server text.
export async function sendTaskReply(rpc: TaskReplyRpc | null, taskID: string, draft: string, operationID?: string): Promise<TaskMessage> {
  const body = taskReplyBody(draft);
  if (!rpc || !body) throw new TaskReplyNotSent();
  let response: Awaited<ReturnType<TaskReplyRpc>>;
  try {
    response = await rpc('send_chapter_task_message', operationID
      ? { p_task_id: taskID, p_body: body, p_operation_id: operationID }
      : { p_task_id: taskID, p_body: body });
  } catch (error) {
    throw taskReplyFailure(error);
  }
  const { data, error } = response;
  if (error) throw taskReplyFailure(error);
  const saved = (Array.isArray(data) ? data[0] : data) as {
    id?: unknown; body?: unknown; createdAt?: unknown; senderId?: unknown; recipientId?: unknown;
  } | null;
  if (!saved || typeof saved.id !== 'string' || typeof saved.createdAt !== 'string') throw new TaskReplyUnconfirmed();
  return {
    id: saved.id,
    body: typeof saved.body === 'string' ? saved.body : body,
    created_at: saved.createdAt,
    sender_id: typeof saved.senderId === 'string' ? saved.senderId : '',
    recipient_id: typeof saved.recipientId === 'string' ? saved.recipientId : '',
  };
}
