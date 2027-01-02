// #9491: what the phones accept from the people and settings reads of a group.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const port = vi.hoisted(() => ({ businessRpc: vi.fn<(writer: unknown, name: string, args: Record<string, unknown>) => Promise<unknown>>() }));
vi.mock('./businessWriters', () => ({ businessRpc: port.businessRpc }));

import { placementHat, readGroupPeople, readGroupSettings, saveGroupSettings, setGroupPerson } from './groupPlacements';
import type { MobileSessionWriter } from './supabase';

const unused = (): never => { throw new Error('businessRpc is the only way out'); };
const writer: MobileSessionWriter = { userId: 'me', session: unused, client: unused, check: unused, isCurrent: unused, acknowledged: unused };
const people = {
  groupId: 'g', places: true, total: 1, hasMore: false, within: { name: 'Depot', kind: 'unit' }, moveTo: [{ id: 'n', path: 'Night' }],
  people: [{ userId: 'a', name: null, here: true, sameName: true, also: ['Shop', null] }],
};
const values = { forms: ['f'], templates: ['t'], workload: [{ key: 'calls', label: 'Calls', visible: true }] };
const settings = {
  released: true, groupId: 'g', defaults: { forms: ['f'] }, organization: values, inherited: values, inheritedFrom: { workload: 'National', forms: null },
  formChoices: [{ key: 'f', labelEn: 'Form', labelEs: null }], templateChoices: [],
};

beforeEach(() => { port.businessRpc.mockReset(); });

describe('group people', () => {
  it('offers the form to an Admin, a Campaign lead and a campaign chair only', () => {
    expect(['admin', 'coordinator', 'vp'].map(placementHat)).toEqual(['admin', 'coordinator', 'vp']);
    for (const hat of ['steward', 'advisor', 'regional_rep', null, undefined]) expect(placementHat(hat)).toBeNull();
  });
  it('reads a page, an answer for a campaign or unit, and refuses a broken one', async () => {
    port.businessRpc.mockResolvedValueOnce(people);
    expect(await readGroupPeople(writer, 'org', 'vp', 'g', { find: 'a', offset: 25 })).toEqual({
      people: [{ userId: 'a', name: '', here: true, sameName: true, also: ['Shop'] }], total: 1, hasMore: false, within: { name: 'Depot', unit: true }, moveTo: [{ id: 'n', path: 'Night' }],
    });
    expect(port.businessRpc).toHaveBeenCalledWith(writer, 'get_group_placements', { p_selected_hat: 'vp', p_expected_organization_id: 'org', p_group_id: 'g', p_find: 'a', p_offset: 25, p_limit: 25 });
    port.businessRpc.mockResolvedValueOnce({ groupId: 'g', places: false });
    expect(await readGroupPeople(writer, 'org', 'vp', 'g')).toBeNull();
    for (const answer of [null, { ...people, groupId: 'x' }, { ...people, places: 1 }, { ...people, people: null }, { ...people, total: -1 }, { ...people, within: {} }, { ...people, people: [{ userId: 'a' }] }, { ...people, moveTo: [{ id: 'n' }] }]) {
      port.businessRpc.mockResolvedValueOnce(answer);
      await expect(readGroupPeople(writer, 'org', 'vp', 'g')).rejects.toThrow('Invalid group people receipt');
    }
  });
  it('sends one write for placing, moving and taking out, and checks who it answers for', async () => {
    port.businessRpc.mockResolvedValue({ userId: 'a', changed: true });
    expect(await setGroupPerson(writer, 'org', 'admin', 'a', { from: 'g', to: 'n' })).toBe(true);
    expect(port.businessRpc).toHaveBeenLastCalledWith(writer, 'set_group_placement', { p_selected_hat: 'admin', p_expected_organization_id: 'org', p_user_id: 'a', p_from_group_id: 'g', p_to_group_id: 'n' });
    await setGroupPerson(writer, 'org', 'admin', 'a', { to: 'n' });
    expect(port.businessRpc.mock.lastCall?.[2]).toMatchObject({ p_from_group_id: null, p_to_group_id: 'n' });
    await expect(setGroupPerson(writer, 'org', 'admin', 'b', { from: 'g' })).rejects.toThrow('Invalid group placement receipt');
  });
});

describe('group settings', () => {
  it('reads the choices and where each value comes from', async () => {
    port.businessRpc.mockResolvedValueOnce(settings);
    expect(await readGroupSettings(writer, 'org', 'g')).toEqual({
      defaults: { forms: ['f'] }, organization: values, inherited: values, inheritedFrom: { workload: 'National' }, formChoices: [{ key: 'f', labelEn: 'Form', labelEs: '' }], templateChoices: [],
    });
  });
  it('shows nothing while held, on a server that sends no choices, and without a campaign', async () => {
    for (const answer of [{ released: false }, { released: true, groupId: 'g', defaults: {} }, { ...settings, organization: null }]) {
      port.businessRpc.mockResolvedValueOnce(answer);
      expect(await readGroupSettings(writer, 'org', 'g')).toBeNull();
    }
  });
  it('refuses a broken answer and an unconfirmed save', async () => {
    for (const answer of [null, { ...settings, groupId: 'x' }, { ...settings, defaults: [] }, { ...settings, inherited: {} }, { ...settings, inheritedFrom: null }, { ...settings, formChoices: [{}] }, { ...settings, organization: { ...values, workload: [{ key: 'calls' }] } }]) {
      port.businessRpc.mockResolvedValueOnce(answer);
      await expect(readGroupSettings(writer, 'org', 'g')).rejects.toThrow('Invalid group settings receipt');
    }
    port.businessRpc.mockResolvedValueOnce(settings);
    await saveGroupSettings(writer, 'org', 'g', { forms: [] }, { forms: ['f'] });
    expect(port.businessRpc).toHaveBeenLastCalledWith(writer, 'set_organization_group_settings', { p_selected_hat: 'admin', p_expected_organization_id: 'org', p_group_id: 'g', p_defaults: { forms: [] }, p_previous: { forms: ['f'] } });
    port.businessRpc.mockResolvedValueOnce({ released: false });
    await expect(saveGroupSettings(writer, 'org', 'g', {}, {})).rejects.toThrow('Invalid group settings receipt');
  });
});
