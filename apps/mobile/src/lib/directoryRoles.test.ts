import { describe, expect, it } from 'vitest';

import { directoryRoleText } from './directoryRoleCopy';
import { roleFailure, roleReason } from './directoryRoles';

const PRACTICE = 'Shared demo regions are practice only.';

describe('a role change that the shared demo refuses (#16464)', () => {
  it.each<['en' | 'es', string]>([
    ['en', 'Practice only. The demo did not keep this.'],
    ['es', 'Solo para practicar. La demostración no guardó esto.'],
  ])('is called practice, for one person of a list and for the whole call (%s)', (language, sentence) => {
    const t = directoryRoleText(language);
    expect(t(roleReason(PRACTICE))).toBe(sentence);
    expect(t(roleFailure({ code: '42501', message: PRACTICE, hint: 'shared-demo-practice-only' }, true).key)).toBe(sentence);
  });

  it('leaves every other refusal as it was', () => {
    expect(roleReason('role change blocked; review this person and retry')).toBe('batch.refused');
    expect(roleFailure({ code: '42501', message: 'organization admin required' }, true).key).toBe('batch.access');
  });
});
