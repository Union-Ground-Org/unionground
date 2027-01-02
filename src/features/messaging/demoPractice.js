export const DEMO_MESSAGE_PRACTICE = "inbox.demoMessagePractice";

export function demoPracticeMessage(body, fields = {}) {
  return {
    id: `local-practice-${globalThis.crypto.randomUUID()}`,
    body: body.trim(),
    created_at: new Date().toISOString(),
    ...fields,
    practice: true,
  };
}

// The visit's practice messages by conversation or channel topic, with this one
// added, or in the place of its earlier version.
export function withPracticePost(current, key, message) {
  const rows = current.get(key) || [];
  return new Map(current).set(key, [...rows.filter((row) => row.id !== message.id), message]);
}

export function overlayDemoMessages(messages, practice) {
  if (!practice?.length) return messages;
  const byId = new Map(messages.map((message) => [message.id, message]));
  for (const message of practice) byId.set(message.id, message);
  return [...byId.values()].sort((a, b) => (a.created_at ?? "").localeCompare(b.created_at ?? "") || a.id.localeCompare(b.id));
}

export function demoConversationPreview(conversation, practice, label, formatDate) {
  if (!practice?.length) return conversation;
  const messages = overlayDemoMessages(conversation.messages || [], practice);
  const latest = messages.at(-1);
  if (!latest?.practice) return { ...conversation, messages };
  return {
    ...conversation,
    messages,
    preview: `${label} · ${latest.body}`,
    dateLabel: formatDate(latest.created_at),
    updatedAt: latest.created_at,
  };
}
