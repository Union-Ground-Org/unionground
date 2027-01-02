import { describe, expect, it } from 'vitest';

import { qaStatusTone } from './qaStatusTone';

// Record #12808: open, replied and accepted questions look different.
describe('qaStatusTone', () => {
  it('tells open, replied and accepted questions apart', () => {
    expect(['open', 'replied', 'accepted', 'archived'].map(qaStatusTone)).toEqual(['due', 'info', 'ok', 'neutral']);
  });
});
