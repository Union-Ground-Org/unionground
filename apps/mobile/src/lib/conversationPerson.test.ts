import { describe, expect, it } from 'vitest';

import { otherSenderKind, otherSenderName, type SenderKind } from './conversationPerson';

// Tooling ledger 1444: the person at the top of a two-person conversation is
// the other side, named from their own newest message.
describe('the other person in a conversation', () => {
  const messages: { senderKind: SenderKind; senderName: string }[] = [
    { senderKind: 'steward', senderName: 'Dylan Kowalski' },
    { senderKind: 'member', senderName: 'Marcus Greene' },
    { senderKind: 'steward', senderName: 'Rosa Delgado' },
    { senderKind: 'member', senderName: '  ' },
  ];

  it('is the committee member for a worker and the worker for a committee member', () => {
    expect(otherSenderKind(false)).toBe('steward');
    expect(otherSenderKind(true)).toBe('member');
  });

  it('takes the other side\'s one named sender', () => {
    expect(otherSenderName(messages, 'member')).toBe('Marcus Greene');
    expect(otherSenderName([...messages.slice(0, 2), { senderKind: 'steward', senderName: 'Dylan Kowalski ' }], 'steward')).toBe('Dylan Kowalski');
  });

  // Tooling ledger 1457 (a): a member's general steward thread answered by two
  // stewards keeps its stored title instead of following whoever wrote last.
  it('is unknown when more than one person on the other side has written', () => {
    expect(otherSenderName(messages, 'steward')).toBeNull();
  });

  it('is unknown until the other side has written', () => {
    expect(otherSenderName([{ senderKind: 'member', senderName: 'Marcus Greene' }], 'steward')).toBeNull();
    expect(otherSenderName([], 'member')).toBeNull();
  });
});
