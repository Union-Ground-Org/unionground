import { describe, expect, it } from 'vitest';
import { asksForSignIn, isStepUpRequired, needsStepUp } from './sessionRestriction';

describe('native session restriction', () => {

  it('recognizes the database and portal refusals', () => {
    expect(isStepUpRequired({ code: '42501', message: 'step-up required' })).toBe(true);
    expect(isStepUpRequired(new Error('step-up-required'))).toBe(true);
    expect(isStepUpRequired({ code: '42501', message: 'mfa required' })).toBe(false);
    expect(isStepUpRequired(null)).toBe(false);
  });
});

// #15526
describe('a refusal that only needs the password', () => {
  it('is found inside what a service wrapped it in, and nothing else is', () => {
    const refusal = { code: '42501', message: 'step-up required' };
    expect(needsStepUp(refusal)).toBe(true);
    expect(needsStepUp(Object.assign(new Error('not_authorized'), { cause: refusal }))).toBe(true);
    for (const other of [null, 'step-up required', { code: '42501', message: 'not authorized' }, new Error('authentication required')]) expect(needsStepUp(other)).toBe(false);
  });
  it('and a missing sign-in get the same sentence', () => {
    expect(['authentication required', 'step-up required', 'mfa required', null].map(asksForSignIn)).toEqual([true, true, false, false]);
  });
});
