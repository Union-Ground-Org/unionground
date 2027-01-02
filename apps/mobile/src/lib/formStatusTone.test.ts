import { describe, expect, it } from 'vitest';

import { formStatusTone, returnedFormsFirst } from './formStatusTone';

// Record #12808: the one form that needs the reader's action looks it and
// comes first; finished, in-review and draft forms each keep their own tone.
describe('form status tone', () => {
  it('gives each form state its own tone', () => {
    expect(['returned', 'approved', 'submitted', 'in_review', 'draft', 'archived'].map(formStatusTone))
      .toEqual(['due', 'ok', 'info', 'info', 'neutral', 'neutral']);
  });

  it('lists returned forms first and keeps the rest in order', () => {
    const forms = [{ id: 'a', status: 'approved' }, { id: 'b', status: 'approved' }, { id: 'c', status: 'returned' }, { id: 'd', status: 'draft' }];
    expect(returnedFormsFirst(forms).map((form) => form.id)).toEqual(['c', 'a', 'b', 'd']);
    expect(forms.map((form) => form.id)).toEqual(['a', 'b', 'c', 'd']);
  });
});
