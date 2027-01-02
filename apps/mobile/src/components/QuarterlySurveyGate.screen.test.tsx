// @vitest-environment jsdom
import { createElement as h } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { samplePersonas } from '../../../../src/lib/sampleBackend';
import { demoPracticeFetch, PRACTICE_ONLY } from '../lib/demoPracticeAnswer';
import { render, type Rendered } from '../testing/reactNativeStandIn';

// #16388: a demo visitor's survey is practice, so the server keeps the figures
// behind the gate locked. The card stays and says so, in that visit alone.
const port = vi.hoisted(() => ({ token: '', load: vi.fn<() => Promise<unknown>>() }));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('./ui', () => import('../testing/uiStandIn'));
vi.mock('expo-router', () => ({ useIsFocused: () => true, useRouter: () => ({ push: vi.fn() }) }));
vi.mock('../services/memberSurveys', () => ({ loadMobileQuarterlySurveyGateStatus: port.load }));
vi.mock('../services/memberSwitches', () => ({ useMemberChapterLabel: () => null }));
vi.mock('../lib/useNativeUi', async () => {
  const { nativeUiText } = await vi.importActual<typeof import('../lib/nativeUiCopy')>('../lib/nativeUiCopy');
  return { useNativeUi: () => ({ t: nativeUiText('en'), language: 'en' }) };
});
vi.mock('../state/AppProvider', () => ({ useApp: () => ({ mode: 'authenticated', organizationID: 'org-1', session: { user: { id: 'person' }, access_token: port.token } }) }));
const { QuarterlySurveyGate } = await import('./QuarterlySurveyGate');

const VISIT = [1, 2, 3, 4].map((visit) => `00000000-0000-4000-8000-00000000000${visit}`);
const token = (email: string, visit: string) => `h.${Buffer.from(JSON.stringify({ email, session_id: visit })).toString('base64url')}.s`;
const takeSurvey = (bearer: string) => demoPracticeFetch<typeof fetch>('https://fixture.invalid', async () => new Response('{}'))(
  'https://fixture.invalid/rest/v1/rpc/submit_organization_survey_session', { method: 'POST', headers: { Authorization: `Bearer ${bearer}` } });
let screen: Rendered | null = null;
const look = async (bearer: string) => {
  await screen?.unmount();
  port.token = bearer;
  screen = await render(h(QuarterlySurveyGate, null, 'The charts'));
  return screen.container.textContent ?? '';
};
beforeEach(() => { port.load.mockResolvedValue({ status: 'locked', gate: { unlocked: false, surveyId: 's', periodKey: '2026-Q4' } }); });
afterEach(async () => { await screen?.unmount(); screen = null; });

it('stays with the server after a demo visitor\'s practice survey and says that it was practice, in that visit alone', async () => {
  const visitor = samplePersonas()[0]!.email;
  expect(await look(token(visitor, VISIT[0]!))).toContain('Take the survey');
  await takeSurvey(token(visitor, VISIT[0]!));
  const after = await look(token(visitor, VISIT[0]!));
  expect(after).toContain('Take the survey');
  expect(after).toContain(PRACTICE_ONLY);
  expect(after).not.toContain('The charts');
  expect(await look(token(visitor, VISIT[1]!))).not.toContain(PRACTICE_ONLY);
  port.load.mockResolvedValue({ status: 'open', gate: { unlocked: true } });
  expect(await look(token(visitor, VISIT[0]!))).toBe('The charts');
});

it('stays with the server for everybody else', async () => {
  const member = token('a.member@example.org', VISIT[2]!);
  await takeSurvey(member);
  expect(await look(member)).toContain('Take the survey');
  expect(await look(member)).not.toContain(PRACTICE_ONLY);
});

it('stays a failed check for a demo visitor when the check failed', async () => {
  const visitor = token(samplePersonas()[0]!.email, VISIT[3]!);
  await takeSurvey(visitor);
  port.load.mockRejectedValue(new Error('offline'));
  expect(await look(visitor)).toContain('Try again');
});
