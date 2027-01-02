import { expect, it, vi } from 'vitest';
import { stubSessionWriter } from '../testing/stubSessionWriter';
import { feedbackDestination } from './appFeedback';

vi.mock('../lib/config', () => ({ mobileConfig: { portalBaseUrl: 'https://example.invalid' } }));

const answering = (result: { data: unknown; error: unknown; status?: number }) =>
  stubSessionWriter(() => ({ rpc: async () => result }), 'person');

it.each(['PGRST202', '42883'])('keeps the campaign topic while the database has no destination function (%s)', async (code) => {
  expect(await feedbackDestination(answering({ data: null, error: { code, message: 'Could not find the function' }, status: 404 }))).toBe('chapter');
});

it('takes an explicit no destination as an answer, not a failure (#15572)', async () => {
  expect(await feedbackDestination(answering({ data: null, error: null }))).toBe('retired');
});

it('leaves every other failure and any other answer unknown', async () => {
  for (const code of ['42501', 'XX000', '57014', '']) {
    expect(await feedbackDestination(answering({ data: null, error: { code, message: 'function does not exist' }, status: 500 }))).toBe('unknown');
  }
  expect(await feedbackDestination(answering({ data: undefined, error: null }))).toBe('unknown');
  expect(await feedbackDestination(answering({ data: 'elsewhere', error: null }))).toBe('unknown');
  expect(await feedbackDestination(stubSessionWriter(() => { throw new Error('offline'); }, 'person'))).toBe('unknown');
  expect(await feedbackDestination(answering({ data: 'chapter', error: null }))).toBe('chapter');
  expect(await feedbackDestination(answering({ data: 'developers', error: null }))).toBe('developers');
});
