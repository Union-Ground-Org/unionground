import { describe, expect, it } from 'vitest';
import { peerConversationScope } from './peerConversationScope';
import { taskDiscussionScope } from './taskDiscussions';

describe('participant peer history scope (#14290)', () => {
  it('permits explicit null placement only with its independently confirmed organization membership', () => {
    const confirmed = [{ chapterID: null, organizationID: 'org' }];
    expect(peerConversationScope('reader', 'org', null, confirmed)).toBe(JSON.stringify(['reader', 'org', null]));
    expect(taskDiscussionScope('reader', 'org', null)).toBeNull();
  });

  it.each([undefined, null, [], [{ chapterID: null, organizationID: 'other' }], [{ chapterID: 'old', organizationID: 'org' }],
    [{ chapterID: null, organizationID: 'org' }, { chapterID: null, organizationID: 'other' }]])(
    'refuses absent, mismatched or ambiguous selected membership: %j', (confirmed) => {
      expect(peerConversationScope('reader', 'org', null, confirmed)).toBeNull();
    },
  );

  it.each([undefined, ''])('never turns a missing or invalid campaign into an organization-only scope: %s', (chapter) => {
    expect(peerConversationScope('reader', 'org', chapter, [{ chapterID: null, organizationID: 'org' }])).toBeNull();
  });

  it('does not infer a reader or organization and preserves existing campaign scope identity', () => {
    const confirmed = [{ chapterID: null, organizationID: 'org' }];
    expect(peerConversationScope(null, 'org', null, confirmed)).toBeNull();
    expect(peerConversationScope('reader', null, null, confirmed)).toBeNull();
    expect(peerConversationScope('reader', 'org', 'chapter', null)).toBe(taskDiscussionScope('reader', 'org', 'chapter'));
    expect(peerConversationScope('reader', null, 'chapter', null)).toBe(taskDiscussionScope('reader', null, 'chapter'));
    expect(peerConversationScope('reader', 'org', null, confirmed)).not.toBe(peerConversationScope('reader', 'org', 'chapter', confirmed));
  });
});
