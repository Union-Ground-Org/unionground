// @vitest-environment jsdom
import { createElement } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { exposedNames, getExposed, press, render, type Rendered } from '../testing/reactNativeStandIn';
import { stubSessionWriter } from '../testing/stubSessionWriter';
import { nativeUiText } from '../lib/nativeUiCopy';
import { FormsWithoutStewardCard } from './FormsWithoutStewardCard';

// #16151: the card says where forms wait that no Steward can read, and takes an
// Admin or an Advisor to that chapter on the screen that assigns one.
type Reply = { data: unknown; error: unknown };
const port = vi.hoisted(() => ({ rpc: vi.fn<(name: string) => Promise<Reply>>(), language: 'en' as 'en' | 'es' }));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('../state/AppProvider', () => ({ useApp: () => ({
  mode: 'authenticated', memberLanguage: port.language, session: { access_token: 'fixture', user: { id: 'self' } }, organizationID: 'alder', authorizedRoles: ['admin'],
}) }));
vi.mock('../services/supabase', () => ({ captureSessionWriter: () => stubSessionWriter(() => ({ rpc: port.rpc }), 'self') }));

let view: Rendered;
afterEach(async () => { await view?.unmount(); port.rpc.mockReset(); });
const chapters = [{ id: 'north' }, { id: 'south' }];
const row = { chapterId: 'north', chapterName: 'Alder North', shows: 'some', forms: null, units: [{ id: 'u', name: 'Night shift' }] };
const show = async (choose = vi.fn(), busy = false) => {
  view = await render(createElement(FormsWithoutStewardCard, { chapters, revision: 0, busy, choose }));
  return choose;
};

it.each<'en' | 'es'>(['en', 'es'])('says what waits without a number the server withheld, and opens the campaign (%s)', async language => {
  port.language = language;
  const t = nativeUiText(language);
  port.rpc.mockResolvedValue({ data: [
    row, { ...row, chapterId: 'south', chapterName: 'Alder South', shows: 'number', forms: 7, units: [] }, { ...row, chapterId: 'far', chapterName: 'Alder Far' },
  ], error: null });
  const choose = await show();
  await vi.waitFor(() => expect(view.container.textContent).toContain(t('Workers without a committee member')));
  expect(port.rpc.mock.calls[0]?.[0]).toBe('get_forms_without_steward');
  const text = view.container.textContent;
  expect(text).toContain(t('{chapter}: at least one form is waiting and no committee member can read it.', { chapter: 'Alder North' }));
  expect(text).toContain(t('{chapter}: {count} forms are waiting and no committee member can read them.', { chapter: 'Alder South', count: 7 }));
  expect(text).toContain(t('Units without a committee member: {units}.', { units: 'Night shift' }));
  expect(text).not.toContain('Alder Far');
  await press(getExposed(view.container, t('Assign a committee member in {chapter}', { chapter: 'Alder South' })));
  expect(choose).toHaveBeenCalledWith('south');
});

it('shows nothing while the database does not have the call yet', async () => {
  port.language = 'en';
  port.rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } });
  await show();
  await vi.waitFor(() => expect(port.rpc).toHaveBeenCalled());
  expect(exposedNames(view.container)).toEqual([]);
});

it('says when it could not check, and checks again', async () => {
  port.language = 'en';
  port.rpc.mockResolvedValueOnce({ data: null, error: { code: '57014', message: 'canceled' } }).mockResolvedValue({ data: [row], error: null });
  await show();
  await vi.waitFor(() => expect(view.container.textContent).toContain('Could not check whether forms are waiting without a committee member.'));
  await press(getExposed(view.container, 'Try again'));
  await vi.waitFor(() => expect(view.container.textContent).toContain('Alder North: at least one form is waiting and no committee member can read it.'));
});
