// @vitest-environment jsdom
import { staffCaseTestSession } from '../testing/staffCaseFixtures';
import { stubSessionWriter } from '../testing/stubSessionWriter';
import { createElement as h } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccessibilityInfo, getExposed, press, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';
import palette from '../theme/palette.json';
import { assigneeRefusalText, nobodyAssignableText, refusedAssignmentText } from '../../../../src/lib/caseAssigneeRefusals.js';
import { nativeUiText, type NativeLanguage } from '../lib/nativeUiCopy';

type Person = { userId: string; fullName: string; roles: string[]; refusals?: Record<string, string> };
type Refusal = { code: string; message: string; details?: string | null };
const profile = vi.hoisted(() => ({ fullName: '' as string | null, language: 'es' }));
// The server of the refusal cases (#15957); without lists the one Steward above is all there is.
const server = vi.hoisted(() => ({
  lists: null as null | unknown[], reads: 0, listFails: false, held: 'steward-a' as string | null, coordinator: null as string | null, refusal: null as unknown, saves: [] as unknown[],
}));
const currentLogin = () => () => true;
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('../state/AppProvider', () => ({ useApp: () => ({ memberLanguage: profile.language, mode: 'authenticated', session: staffCaseTestSession('member-a'), captureAccountSessionGuard: currentLogin }) }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../services/supabase', async () => {
  const fixture = await (() => ({
  getSupabaseClient: () => ({
    from: () => {
      const query = {
        select: () => query,
        eq: () => query,
        maybeSingle: async () => ({ data: { id: 'case-a', user_id: 'member-a', organization_id: 'org-a', steward_user_id: server.held, coordinator_user_id: server.coordinator }, error: null }),
      };
      return query;
    },
    rpc: async (name: string, args?: Record<string, unknown>) => {
      if (server.lists && name === 'casework_list_escalation_flags') return { data: [], error: null };
      if (server.lists && name === 'assign_member_case') {
        server.saves.push(args);
        if (!server.refusal) server.held = args?.p_steward as string | null;
        return { data: null, error: server.refusal, status: server.refusal ? 400 : 204 };
      }
      if (name !== 'list_member_case_assignment_candidates') throw new Error(`Unexpected write: ${name}`);
      server.reads += 1;
      if (server.lists) return server.listFails && server.reads > 1
        ? { data: null, error: { code: '', message: 'offline' } }
        : { data: server.lists[Math.min(server.reads, server.lists.length) - 1], error: null };
      return { data: [{ userId: 'steward-a', fullName: profile.fullName, roles: ['steward'] }], error: null };
    },
  }),
}))();
  return {
    createCapturedSessionRpcClient: fixture.getSupabaseClient,
    captureSessionWriter: () => ({
      ...stubSessionWriter(fixture.getSupabaseClient),
      session: async () => staffCaseTestSession('member-a'),
    }),
  };
});

import { CaseStewardAssignment } from './CaseStewardAssignment';

let screen: Rendered | null = null;
afterEach(async () => {
  await screen?.unmount(); screen = null; setPlatform('ios');
  Object.assign(server, { lists: null, reads: 0, listFails: false, held: 'steward-a', coordinator: null, refusal: null, saves: [] });
});

describe.each<'ios' | 'android'>(['ios', 'android'])('unnamed committee member on %s', (platform) => {
  beforeEach(() => setPlatform(platform));
  describe.each<[string, string, string, string]>([
    ['es', 'Miembro del comité sin nombre', 'Comité asignado: ', 'Asignación del asunto'],
    ['en', 'Unnamed committee member', 'Assigned committee member: ', 'Issue assignment'],
  ])('in %s', (language, fallback, assignedPrefix, heading) => {
    it.each<[string, string | null]>([
      ['empty', ''], ['null', null], ['whitespace-only', ' \t\n '],
    ])('localizes a %s profile name in both places', async (_kind, name) => {
      profile.fullName = name; profile.language = language;
      screen = await render(h(CaseStewardAssignment, { caseID: 'case-a' }));
      expect(screen.container.textContent).toContain(heading);
      expect(screen.container.textContent).toContain(assignedPrefix + fallback);
      expect(getExposed(screen.container, fallback).textContent).toBe(fallback);
      if (language === 'es') expect(screen.container.textContent).not.toContain('Unnamed committee member');
    });

    it('preserves a non-blank authored name exactly, including surrounding whitespace', async () => {
      const name = ' \t Avery Lind \n ';
      profile.fullName = name; profile.language = language;
      screen = await render(h(CaseStewardAssignment, { caseID: 'case-a' }));
      const button = [...screen.container.querySelectorAll('[aria-label]')].find((node) => node.getAttribute('aria-label') === name);
      expect(button?.textContent).toBe(name);
      expect(screen.container.textContent).toContain(assignedPrefix + name);
    });
  });
});

it.each<[NativeLanguage, string, string]>([
  ['en', 'Change the assignment before saving.', 'Confirm the assignment above before saving.'],
  ['es', 'Cambia la asignación antes de guardar.', 'Confirma la asignación arriba antes de guardar.'],
])('tells why Save assignment is disabled in %s until the change is confirmed', async (language, changeReason, confirmReason) => {
  profile.language = language;
  profile.fullName = 'Avery Lind';
  const t = nativeUiText(language);
  screen = await render(h(CaseStewardAssignment, { caseID: 'case-a' }));
  const save = () => getExposed(screen!.container, t('Save assignment'));

  expect(save().getAttribute('aria-disabled')).toBe('true');
  expect(save().getAttribute('aria-description')).toBe(changeReason);
  await press(save());
  expect(save().nextElementSibling?.textContent).toBe(changeReason);

  await press(getExposed(screen.container, t('Unassigned')));
  expect(save().getAttribute('aria-disabled')).toBe('true');
  expect(save().getAttribute('aria-description')).toBe(confirmReason);
  await press(save());
  expect(save().nextElementSibling?.textContent).toBe(confirmReason);

  await press(getExposed(screen.container, t('I confirm this assignment is correct for this issue.')));
  expect(save().getAttribute('aria-disabled')).not.toBe('true');
  expect(save().getAttribute('aria-description')).toBeNull();
  expect(screen.container.textContent).not.toContain(confirmReason);
});

const steward = (userId: string, fullName: string, refusal?: string | null): Person =>
  ({ userId, fullName, roles: ['steward'], ...(refusal === undefined ? {} : { refusals: refusal ? { steward: refusal } : {} }) });
const cam: Person = { userId: 'c', fullName: 'Cam Reyes', roles: ['coordinator'], refusals: {} };

// #16618: VoiceOver and TalkBack hear who the case has now, once, before anything is replaced.
describe.each<'ios' | 'android'>(['ios', 'android'])('a campaign lead somebody else named meanwhile, on %s', (platform) => {
  it.each<NativeLanguage>(['en', 'es'])('is spoken with the refusal, and the choice stays (%s)', async (language) => {
    const t = nativeUiText(language);
    const spoken: string[] = [];
    const hear = (...said: unknown[]) => { spoken.push(String(said[0])); };
    const spies = [vi.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(hear), vi.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions').mockImplementation(hear)];
    setPlatform(platform); profile.language = language;
    server.lists = [[steward('steward-a', 'Avery Lind'), cam, { ...cam, userId: 'l', fullName: 'Luis Ortega' }]];
    screen = await render(h(CaseStewardAssignment, { caseID: 'case-a' }));
    await press(getExposed(screen.container, language === 'en' ? 'Choose the campaign lead' : 'Elegir líder de campaña'));
    await press(getExposed(screen.container, 'Cam Reyes'));
    await press(getExposed(screen.container, t('I confirm this assignment is correct for this issue.')));
    server.coordinator = 'l';
    await press(getExposed(screen.container, t('Save assignment')));
    await vi.waitFor(() => expect(spoken.filter((line) => line.includes(language === 'en' ? 'It is now: Luis Ortega.' : 'Ahora es: Luis Ortega.'))).toHaveLength(1));
    expect(server.saves).toEqual([]);
    // Still chosen: only the confirmation is missing.
    expect(getExposed(screen.container, t('Save assignment')).getAttribute('aria-description')).toBe(t('Confirm the assignment above before saving.'));
    for (const spy of spies) spy.mockRestore();
  });
});

// #15957: the card offers only who the save accepts, says why the others cannot be
// chosen before the save, and what to do when nobody can.
describe.each<'ios' | 'android'>(['ios', 'android'])('people the save would refuse, on %s', (platform) => {
  describe.each<NativeLanguage>(['en', 'es'])('in %s', (language) => {
    const t = nativeUiText(language);
    let held: string | null = null;
    afterEach(() => { held = null; });
    const open = async (...lists: Person[][]) => {
      setPlatform(platform); profile.language = language; server.lists = lists; server.held = held;
      screen = await render(h(CaseStewardAssignment, { caseID: 'case-a' }));
      return screen.container;
    };
    const choose = async (container: HTMLElement, name: string) => {
      await press(getExposed(container, name));
      await press(getExposed(container, t('I confirm this assignment is correct for this issue.')));
      await press(getExposed(container, t('Save assignment')));
    };

    it('closes who the save would refuse, says the reason, and never chooses them', async () => {
      const container = await open([steward('b', 'Bo Okafor', 'not_covering'), steward('a', 'Avery Lind', null), steward('d', 'Dee Park', 'no_second_step'), cam]);
      for (const { name, reason } of [{ name: 'Bo Okafor', reason: 'not_covering' }, { name: 'Dee Park', reason: 'no_second_step' }]) {
        const closed = getExposed(container, name);
        expect(closed.getAttribute('aria-disabled')).toBe('true');
        expect(closed.getAttribute('aria-description')).toBe(assigneeRefusalText(language, reason));
        expect(container.textContent).toContain(`${name}: ${assigneeRefusalText(language, reason)}`);
        await press(closed);
        expect(getExposed(container, t('Save assignment')).getAttribute('aria-description')).toBe(t('Change the assignment before saving.'));
      }
      const names = [...container.querySelectorAll('[aria-label]')].map((node) => node.getAttribute('aria-label'));
      expect(names.indexOf('Avery Lind')).toBeLessThan(names.indexOf('Bo Okafor'));
      await choose(container, 'Avery Lind');
      expect(server.saves).toMatchObject([{ p_steward: 'a' }]);
    });

    it('says that nobody can be chosen and what to do next', async () => {
      const people = [steward('b', 'Bo Okafor', 'not_covering'), cam];
      const container = await open(people);
      expect(container.textContent).toContain(nobodyAssignableText(language, people, 'steward'));
      expect(container.textContent).not.toContain(nobodyAssignableText(language, [{ ...cam, refusals: { coordinator: 'not_covering' } }], 'coordinator'));
    });

    it('offers everybody, as before, when the database gives no reasons', async () => {
      const container = await open([steward('b', 'Bo Okafor'), steward('a', 'Avery Lind')]);
      for (const name of ['Bo Okafor', 'Avery Lind']) expect(getExposed(container, name).getAttribute('aria-disabled')).not.toBe('true');
    });

    it('keeps the committee member who has the issue choosable and says what changed for them', async () => {
      held = 'b';
      const container = await open([steward('b', 'Bo Okafor', 'not_covering'), steward('a', 'Avery Lind', null)]);
      expect(container.textContent).toContain(`Bo Okafor: ${assigneeRefusalText(language, 'not_covering')}`);
      await press(getExposed(container, 'Avery Lind'));
      expect(getExposed(container, 'Bo Okafor').getAttribute('aria-disabled')).not.toBe('true');
    });

    it('names the true reason of a refused save, keeps the choice and reads the list again', async () => {
      const refusal: Refusal = { code: '23514', message: 'steward is outside case scope or lacks role', details: 'no_second_step' };
      server.refusal = refusal;
      const container = await open([steward('a', 'Avery Lind', null)], [steward('a', 'Avery Lind', 'no_second_step')]);
      await choose(container, 'Avery Lind');
      expect(container.textContent).toContain(refusedAssignmentText(language, refusal, 'Avery Lind'));
      const chosen = getExposed(container, 'Avery Lind');
      expect(chosen.getAttribute('aria-disabled')).toBe('true');
      // Still the choice: it is what Save assignment now waits for.
      expect(getExposed(container, t('Save assignment')).getAttribute('aria-description')).toBe(`Avery Lind: ${assigneeRefusalText(language, 'no_second_step')}`);
      expect(container.textContent).toContain(t('Assigned committee member: {name}', { name: t('Unassigned') }));
      expect(server.saves).toHaveLength(1);
    });

    it('keeps the card and the choice when the list cannot be read again', async () => {
      server.refusal = { code: '23514', message: 'steward is outside case scope or lacks role', details: 'not_covering' };
      server.listFails = true;
      const container = await open([steward('a', 'Avery Lind', null)]);
      await choose(container, 'Avery Lind');
      expect(container.textContent).toContain(refusedAssignmentText(language, server.refusal as Refusal, 'Avery Lind'));
      expect(getExposed(container, 'Avery Lind')).toBeTruthy();
      expect(container.textContent).not.toContain(t('Eligible assignees couldn’t be loaded.'));
    });
  });
});
