// #9491: people in a department or another group below a unit or a chapter, and
// the settings a region's chapters start from. The server decides, on the role
// in use, who may read and change them.
import { businessRpc } from './businessWriters';
import type { MobileSessionWriter } from './supabase';

export const GROUP_PEOPLE_PAGE = 25;
const PLACEMENT_HATS = ['admin', 'coordinator', 'vp'] as const;
export type PlacementHat = (typeof PLACEMENT_HATS)[number];
export const placementHat = (hat: string | null | undefined): PlacementHat | null => PLACEMENT_HATS.find((known) => known === hat) ?? null;

export type GroupPerson = { userId: string; name: string; here: boolean; sameName: boolean; also: string[] };
export type GroupPeoplePage = {
  people: GroupPerson[];
  total: number;
  hasMore: boolean;
  /** Whose people this group takes: the unit above it, or the chapter. */
  within: { name: string; unit: boolean };
  moveTo: { id: string; path: string }[];
};

type Row = Record<string, unknown>;
const SETTING_KEYS = ['forms', 'templates', 'workload'] as const;
export type GroupSettingKey = (typeof SETTING_KEYS)[number];
export type GroupCategory = { key: string; label: string; visible: boolean };
export type GroupSettingValues = { forms: string[]; templates: string[]; workload: GroupCategory[] };
export type GroupSettingChoice = { key: string; labelEn: string; labelEs: string };
export type GroupSettingsAnswer = {
  defaults: Partial<GroupSettingValues>;
  organization: GroupSettingValues;
  inherited: GroupSettingValues;
  inheritedFrom: Partial<Record<GroupSettingKey, string>>;
  formChoices: GroupSettingChoice[];
  templateChoices: GroupSettingChoice[];
};

const isRow = (value: unknown): value is Row => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const rowsOf = (value: unknown): Row[] | null => Array.isArray(value) && value.every(isRow) ? value : null;

// Null for a chapter or a unit: its people are chosen on the website, in the chapter's access settings.
export function parseGroupPeople(data: unknown, groupId: string): GroupPeoplePage | null {
  const page = isRow(data) ? data : {};
  if (page.groupId !== groupId || typeof page.places !== 'boolean') throw new Error('Invalid group people receipt');
  if (!page.places) return null;
  const people = rowsOf(page.people);
  const moveTo = rowsOf(page.moveTo);
  const within = isRow(page.within) ? page.within : {};
  if (!people || people.length > GROUP_PEOPLE_PAGE || !moveTo || !isCount(page.total) || typeof page.hasMore !== 'boolean' || !isText(within.name)) {
    throw new Error('Invalid group people receipt');
  }
  return {
    people: people.map((row) => {
      if (!isText(row.userId) || typeof row.here !== 'boolean' || !Array.isArray(row.also)) throw new Error('Invalid group people receipt');
      return { userId: row.userId, name: isText(row.name) ? row.name : '', here: row.here, sameName: row.sameName === true, also: row.also.filter(isText) };
    }),
    total: page.total,
    hasMore: page.hasMore,
    within: { name: within.name, unit: within.kind === 'unit' },
    moveTo: moveTo.map((row) => {
      if (!isText(row.id) || !isText(row.path)) throw new Error('Invalid group people receipt');
      return { id: row.id, path: row.path };
    }),
  };
}

export async function readGroupPeople(
  writer: MobileSessionWriter, organizationId: string, hat: PlacementHat, groupId: string, { find = null, offset = 0 }: { find?: string | null; offset?: number } = {},
): Promise<GroupPeoplePage | null> {
  return parseGroupPeople(await businessRpc(writer, 'get_group_placements', {
    p_selected_hat: hat, p_expected_organization_id: organizationId, p_group_id: groupId, p_find: find, p_offset: offset, p_limit: GROUP_PEOPLE_PAGE,
  }), groupId);
}

// Into a group (no `from`), out of one (no `to`), or from one to the other.
export async function setGroupPerson(
  writer: MobileSessionWriter, organizationId: string, hat: PlacementHat, userId: string, { from = null, to = null }: { from?: string | null; to?: string | null },
): Promise<boolean> {
  const receipt = await businessRpc(writer, 'set_group_placement', {
    p_selected_hat: hat, p_expected_organization_id: organizationId, p_user_id: userId, p_from_group_id: from, p_to_group_id: to,
  });
  if (!isRow(receipt) || receipt.userId !== userId || typeof receipt.changed !== 'boolean') throw new Error('Invalid group placement receipt');
  return receipt.changed;
}

const broken = (): never => { throw new Error('Invalid group settings receipt'); };
const texts = (value: unknown): string[] => Array.isArray(value) && value.every((item) => typeof item === 'string') ? value : broken();
const categories = (value: unknown): GroupCategory[] => (rowsOf(value) ?? broken()).map((row) =>
  isText(row.key) && typeof row.label === 'string' && typeof row.visible === 'boolean' ? { key: row.key, label: row.label, visible: row.visible } : broken());
const choices = (value: unknown): GroupSettingChoice[] => (rowsOf(value) ?? broken()).map((row) =>
  isText(row.key) ? { key: row.key, labelEn: isText(row.labelEn) ? row.labelEn : '', labelEs: isText(row.labelEs) ? row.labelEs : '' } : broken());
function settingValues(value: unknown): GroupSettingValues {
  const row = isRow(value) ? value : broken();
  return { forms: texts(row.forms), templates: texts(row.templates), workload: categories(row.workload) };
}
function ownValues(value: unknown): Partial<GroupSettingValues> {
  const row = isRow(value) ? value : broken();
  return {
    ...(row.forms === undefined ? {} : { forms: texts(row.forms) }),
    ...(row.templates === undefined ? {} : { templates: texts(row.templates) }),
    ...(row.workload === undefined ? {} : { workload: categories(row.workload) }),
  };
}

// Null while the switch is held, on a server that does not send the choices yet, and without a chapter to name them.
export function parseGroupSettings(data: unknown, groupId: string): GroupSettingsAnswer | null {
  const row = isRow(data) ? data : broken();
  if (row.released === false) return null;
  if (row.released !== true || row.groupId !== groupId) return broken();
  if (!row.organization) return null;
  const sources = isRow(row.inheritedFrom) ? row.inheritedFrom : broken();
  const inheritedFrom: GroupSettingsAnswer['inheritedFrom'] = {};
  for (const key of SETTING_KEYS) {
    const name = sources[key];
    if (isText(name)) inheritedFrom[key] = name;
  }
  return {
    defaults: ownValues(row.defaults), organization: settingValues(row.organization), inherited: settingValues(row.inherited),
    inheritedFrom, formChoices: choices(row.formChoices), templateChoices: choices(row.templateChoices),
  };
}

export async function readGroupSettings(writer: MobileSessionWriter, organizationId: string, groupId: string): Promise<GroupSettingsAnswer | null> {
  return parseGroupSettings(await businessRpc(writer, 'get_organization_group_settings', {
    p_selected_hat: 'admin', p_expected_organization_id: organizationId, p_group_id: groupId,
  }), groupId);
}

export async function saveGroupSettings(
  writer: MobileSessionWriter, organizationId: string, groupId: string, defaults: Partial<GroupSettingValues>, previous: Partial<GroupSettingValues>,
): Promise<void> {
  const receipt = await businessRpc(writer, 'set_organization_group_settings', {
    p_selected_hat: 'admin', p_expected_organization_id: organizationId, p_group_id: groupId, p_defaults: defaults, p_previous: previous,
  });
  if (!isRow(receipt) || receipt.released !== true || receipt.groupId !== groupId) broken();
}
