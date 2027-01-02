// @vitest-environment jsdom
import { act, createElement as h, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccessibilityInfo, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';

// UX-UNIONGROUND-PHONE-SAVE-RESULTS-NOT-SAID-ALOUD-20261230: the one way a form
// says what became of something a person saved or sent.
type Member = { user: { id: string }; access_token?: string };
type App = { mode: string; session: Member; memberLanguage: 'en' | 'es'; organizationID: string; dashboard: { member: { chapterID: string | null } } | null; authorizedRoles: string[]; organizationRoles: string[]; chapterRoles: string[]; resumeDraftReads?: { dashboard: boolean; memberships: boolean; staff: boolean } };
const host = vi.hoisted((): { app: App | null } => ({ app: null }));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../state/AppProvider', () => ({ useApp: () => host.app }));
vi.mock('../services/supabase', () => ({ captureSessionWriter: vi.fn(), createCapturedSessionRpcClient: vi.fn() }));
vi.mock('./sessionLineage', () => ({ sessionIDFromAccessToken: (token: string) => token.split('.')[0] }));
import { useSpokenResult, type Answer, type PlainSentence } from './spokenResult';
import { useNativeUi } from './useNativeUi';
import { nativeUiText } from './nativeUiCopy';

let screen: Rendered | null = null;
let press: () => Answer = () => () => false;
let draw: (outcome: PlainSentence | null) => void = () => undefined;
const heard: string[] = [];
// A form as the helper's comment writes it: it draws only what an answer draws.
function Form({ subject = null }: { subject?: string | null }) {
  const { t } = useNativeUi();
  const [outcome, setOutcome] = useState<PlainSentence | null>(null);
  draw = setOutcome;
  press = useSpokenResult(outcome, subject);
  return h('p', null, outcome && t(outcome));
}
const show = async (subject: string | null = null) => {
  if (screen) await screen.rerender(h(Form, { subject })); else screen = await render(h(Form, { subject }));
};
const turn = () => act(async () => { await new Promise((resolve) => { setTimeout(resolve, 5); }); });
const settle = (answer: Answer, outcome: PlainSentence) => { answer(outcome, () => { draw(outcome); }); };
const answered = async (answer: Answer, outcome: PlainSentence = 'Saved.') => { await act(async () => { settle(answer, outcome); }); await turn(); };
const pressed = async () => { let answer: Answer = () => false; await act(async () => { answer = press(); }); return answer; };
const drawn = () => screen!.container.textContent;
const admin: App = { mode: 'authenticated', session: { user: { id: 'member-a' }, access_token: 'login-1.a' }, memberLanguage: 'en', organizationID: 'org-1', dashboard: { member: { chapterID: null } }, authorizedRoles: ['admin'], organizationRoles: ['admin'], chapterRoles: [] };

beforeEach(() => {
  host.app = admin; heard.length = 0;
  vi.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions').mockImplementation((...args: unknown[]) => { heard.push(String(args[0])); });
  vi.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation((...args: unknown[]) => { heard.push(String(args[0])); });
});
afterEach(async () => { await screen?.unmount(); screen = null; setPlatform('ios'); vi.restoreAllMocks(); });

// Checked by the compiler: a caller that passes a sentence with something to fill
// in, or any other text, does not build.
type Takes<Text extends string> = Text extends PlainSentence ? 'said' : 'refused';
it('takes a fixed sentence of the catalog and nothing that is filled in', () => {
  const plain: Takes<'Phone number saved.'> = 'said';
  const note: Takes<"This channel's staff will be reminded {when}: {note}"> = 'refused';
  const reference: Takes<'Issue {reference} opened and retaliation report saved.'> = 'refused';
  const anyText: Takes<string> = 'refused';
  expect([plain, note, reference, anyText]).toEqual(['said', 'refused', 'refused', 'refused']);
  // And the catalog's sentences that may be said have nothing left to fill in.
  expect(nativeUiText('en')('Phone number saved.')).not.toMatch(/[{}]/);
});

describe.each<'ios' | 'android'>(['ios', 'android'])('the result of a press on %s', (os) => {
  const start = async () => { setPlatform(os); await show(); return pressed(); };
  const failed = 'The change could not be saved.';

  it('is drawn and said once, and nothing is said without a press', async () => {
    setPlatform(os); await show();
    await act(async () => { draw('Saved.'); }); await turn();
    expect(heard).toEqual([]);
    await answered(await pressed());
    await show(); await turn();
    expect(drawn()).toBe('Saved.'); expect(heard).toEqual(['Saved.']);
  });

  it('is said again for a second press with the same outcome, and in both outcomes of one press', async () => {
    const first = await start();
    await answered(first); await answered(first);
    const second = await pressed(); await answered(second);
    expect(heard).toEqual(['Saved.', 'Saved.']);
    await answered(second, failed);
    expect(drawn()).toBe(failed); expect(heard).toEqual(['Saved.', 'Saved.', failed]);
  });

  it('is retired by a newer press: an older answer is neither drawn nor said, before the newer one', async () => {
    const older = await start(); const newer = await pressed();
    await answered(older, failed);
    expect(drawn()).toBe(''); expect(heard).toEqual([]);
    await answered(newer);
    expect(drawn()).toBe('Saved.'); expect(heard).toEqual(['Saved.']);
  });

  it('keeps what the newer press drew and said when the older answer comes after it', async () => {
    const older = await start(); const newer = await pressed();
    await answered(newer);
    await answered(older, failed);
    expect(drawn()).toBe('Saved.'); expect(heard).toEqual(['Saved.']);
  });

  it('says only the sentence it was answered with, not another one drawn some other way', async () => {
    await answered(await start());
    await act(async () => { draw(failed); }); await turn();
    expect(heard).toEqual(['Saved.']);
  });

  it('is retired while it waits to be said', async () => {
    const older = await start();
    await act(async () => { settle(older, 'Saved.'); press(); }); await turn();
    expect(heard).toEqual([]);
  });

  it.each<[string, Partial<App>]>([
    ['another person', { session: { user: { id: 'member-b' }, access_token: 'login-2.a' } }],
    ['the same person signed in again', { session: { user: { id: 'member-a' }, access_token: 'login-2.a' } }],
    ['another role without a campaign', { authorizedRoles: [], organizationRoles: [] }],
    ['the same role name for a campaign only', { organizationRoles: [], chapterRoles: ['admin'] }],
    ['another organization', { organizationID: 'org-2' }],
  ])('is neither drawn nor said to %s, and does not replace theirs', async (_who, changed) => {
    const older = await start();
    host.app = { ...admin, ...changed }; await show();
    const theirs = await pressed();
    await answered(theirs); await answered(older, failed);
    expect(drawn()).toBe('Saved.'); expect(heard).toEqual(['Saved.']);
    host.app = admin; await show(); await answered(older, failed);
    expect(drawn()).toBe('Saved.'); expect(heard).toEqual(['Saved.']);
  });

  it('is kept through a new token and a check of the same sign-in', async () => {
    const answer = await start();
    host.app = { ...admin, session: { user: { id: 'member-a' }, access_token: 'login-1.b' } }; await show();
    host.app = { ...host.app, dashboard: null, authorizedRoles: [], organizationRoles: [] }; await show();
    host.app = { ...admin, session: { user: { id: 'member-a' }, access_token: 'login-1.c' } }; await show();
    await answered(answer);
    expect(heard).toEqual(['Saved.']);
  });

  // The provider can have read the roles while the memberships are still open.
  it.each<[string, Partial<App>, boolean]>([
    ['names other roles', { authorizedRoles: [], organizationRoles: [] }, false],
    ['names the same roles', {}, true],
  ])('is treated rightly during a check whose read of the roles %s', async (_what, read, said) => {
    const answer = await start();
    host.app = { ...admin, resumeDraftReads: { dashboard: false, memberships: false, staff: false }, authorizedRoles: [], organizationRoles: [] }; await show();
    host.app = { ...admin, ...read, resumeDraftReads: { dashboard: true, memberships: false, staff: true } }; await show();
    await answered(answer);
    expect(heard).toEqual(said ? ['Saved.'] : []); expect(drawn()).toBe(said ? 'Saved.' : '');
  });

  it('belongs to the issue it was about', async () => {
    setPlatform(os); await show('case-1');
    const older = await pressed();
    await show('case-2'); await answered(older);
    await show('case-1'); await answered(older);
    expect(drawn()).toBe(''); expect(heard).toEqual([]);
  });

  it('is said in the language shown by then, and not again in another', async () => {
    const answer = await start();
    host.app = { ...admin, memberLanguage: 'es' }; await show();
    await answered(answer, 'Phone number saved.');
    host.app = admin; await show(); await turn();
    expect(drawn()).toBe('Phone number saved.'); expect(heard).toEqual(['Número de teléfono guardado.']);
  });
});
