import { describe, expect, it, vi } from 'vitest';

import { WriterSessionChanged } from '../../../../src/lib/sessionBoundWriter.js';
import { ReadDeadlineError } from '../lib/readDeadline';
import { stubSessionWriter } from '../testing/stubSessionWriter';
import { attachBusinessRpcProvenance } from './businessWriters';
import {
  ADMIN_GROUP_PAGE_LIMIT,
  classifyOrganizationGroupError,
  createOrganizationGroup,
  GROUP_KIND_MAX,
  GROUP_NAME_MAX,
  isValidOrganizationGroupKind,
  isValidOrganizationGroupName,
  listAdminOrganizationGroupChildren,
  parseAdminOrganizationGroupPage,
  parseCreatedOrganizationGroup,
  revalidateOrganizationGroupPath,
  isStaleMove,
  parseChapterMoveCheck,
  parseGroupArrangement,
} from './organizationGroups';

function writerForRpc(
  rpc: (name: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown; status?: number }>,
) {
  return stubSessionWriter(() => ({ rpc }), 'admin-1');
}

describe('organizationGroups validation', () => {
  it('enforces name length, NFKC letters/numbers, and refuses control or invisible characters', () => {
    expect(isValidOrganizationGroupName('Night operations')).toBe(true);
    expect(isValidOrganizationGroupName('  Equipo nocturno 2  ')).toBe(true);
    expect(isValidOrganizationGroupName('a'.repeat(GROUP_NAME_MAX))).toBe(true);
    expect(isValidOrganizationGroupName('a'.repeat(GROUP_NAME_MAX + 1))).toBe(false);
    expect(isValidOrganizationGroupName('   ')).toBe(false);
    expect(isValidOrganizationGroupName('---')).toBe(false);
    expect(isValidOrganizationGroupName('Line\nBreak')).toBe(false);
    expect(isValidOrganizationGroupName('Right\u202ELeft')).toBe(false);
    expect(isValidOrganizationGroupName('\u2800\u2800')).toBe(false);
    expect(isValidOrganizationGroupName('\u3164')).toBe(false);
    expect(isValidOrganizationGroupName('Shift\u200B1')).toBe(false);
  });

  it('enforces kind length and refuses control characters', () => {
    expect(isValidOrganizationGroupKind('Shift')).toBe(true);
    expect(isValidOrganizationGroupKind('Department / Departamento')).toBe(true);
    expect(isValidOrganizationGroupKind('k'.repeat(GROUP_KIND_MAX))).toBe(true);
    expect(isValidOrganizationGroupKind('k'.repeat(GROUP_KIND_MAX + 1))).toBe(false);
    expect(isValidOrganizationGroupKind('  ')).toBe(false);
    expect(isValidOrganizationGroupKind('Shift\t1')).toBe(false);
  });
});

describe('organizationGroups error classification', () => {
  it('maps PostgREST 4xx refusals and WriterSessionChanged definitively', () => {
    const pgError = (code: string, status: number) => attachBusinessRpcProvenance(
      { code, message: 'refused', details: null, hint: null },
      status,
    );
    expect(classifyOrganizationGroupError(pgError('42501', 403))).toBe('denied');
    expect(classifyOrganizationGroupError(pgError('PGRST202', 404))).toBe('unavailable');
    expect(classifyOrganizationGroupError(pgError('42883', 404))).toBe('unavailable');
    expect(classifyOrganizationGroupError(pgError('22023', 400))).toBe('invalid');
    expect(classifyOrganizationGroupError(pgError('23505', 409))).toBe('conflict');
    expect(classifyOrganizationGroupError(new WriterSessionChanged())).toBe('denied');
  });

  it('treats timeouts, 5xx gateway answers, and non-PostgREST responses as uncertain error', () => {
    expect(classifyOrganizationGroupError(new ReadDeadlineError())).toBe('error');
    const gateway502 = attachBusinessRpcProvenance(
      { code: '42501', message: 'gateway', details: null, hint: null },
      502,
    );
    expect(classifyOrganizationGroupError(gateway502)).toBe('error');
    const statusZero = attachBusinessRpcProvenance({ code: '', message: 'network failed' }, 0);
    expect(classifyOrganizationGroupError(statusZero)).toBe('error');
    const nonPostgrest = attachBusinessRpcProvenance({ code: '22023', message: 'proxy' }, 400);
    expect(classifyOrganizationGroupError(nonPostgrest)).toBe('error');
  });
});

describe('organizationGroups RPC wrappers', () => {
  it('binds admin hat and expected organization on reads and writes', async () => {
    const rpc = vi.fn(async (name: string) => {
      if (name === 'list_admin_organization_group_children') {
        return {
          data: { items: [{ id: 'g-1', name: 'Campaign 1', kind: 'chapter' }], hasMore: false, canAdd: true },
          error: null,
          status: 200,
        };
      }
      return {
        data: { id: 'g-new', parentId: 'g-1', name: 'Nights', kind: 'Shift' },
        error: null,
        status: 200,
      };
    });
    const writer = writerForRpc(rpc);

    const page = await listAdminOrganizationGroupChildren(writer, 'org-1', 'g-parent', 'g-after');
    expect(page).toEqual({
      items: [{ id: 'g-1', name: 'Campaign 1', kind: 'chapter' }],
      hasMore: false,
      canAdd: true,
    });
    expect(rpc).toHaveBeenCalledWith('list_admin_organization_group_children', {
      p_selected_hat: 'admin',
      p_expected_organization_id: 'org-1',
      p_parent_id: 'g-parent',
      p_after_id: 'g-after',
      p_limit: ADMIN_GROUP_PAGE_LIMIT,
    });

    const created = await createOrganizationGroup(writer, 'org-1', {
      id: 'g-new',
      parentId: 'g-1',
      name: 'Nights',
      kind: 'Shift',
    });
    expect(created).toEqual({ id: 'g-new', parentId: 'g-1', name: 'Nights', kind: 'Shift' });
    expect(rpc).toHaveBeenLastCalledWith('create_organization_group', {
      p_selected_hat: 'admin',
      p_expected_organization_id: 'org-1',
      p_group_id: 'g-new',
      p_parent_id: 'g-1',
      p_name: 'Nights',
      p_kind: 'Shift',
    });
  });

  it('rejects malformed read and write receipts and missing organization id', async () => {
    expect(() => parseAdminOrganizationGroupPage(null)).toThrow('Invalid group directory receipt');
    expect(() => parseAdminOrganizationGroupPage({ items: [], hasMore: true, canAdd: false })).toThrow('Invalid group directory receipt');
    expect(() => parseAdminOrganizationGroupPage({
      items: [
        { id: 'dup', name: 'One', kind: 'unit' },
        { id: 'dup', name: 'Two', kind: 'unit' },
      ],
      hasMore: false,
      canAdd: true,
    })).toThrow('Invalid group directory receipt');
    expect(() => parseCreatedOrganizationGroup({ id: 'other', parentId: 'p', name: 'A', kind: 'Shift' }, 'expected', 'p')).toThrow('Invalid group creation receipt');

    const writer = writerForRpc(vi.fn(async () => ({ data: null, error: null, status: 200 })));
    await expect(listAdminOrganizationGroupChildren(writer, '')).rejects.toThrow('Expected organization is required');
    await expect(createOrganizationGroup(writer, '', { id: 'g', parentId: 'p', name: 'A', kind: 'Shift' })).rejects.toThrow('Expected organization is required');
  });

  it('revalidates trails across sibling pages with fresh names and detects moved units', async () => {
    let moved = false;
    const rpc = vi.fn(async (_name: string, args: Record<string, unknown>) => {
      const parentId = args.p_parent_id as string | null;
      const afterId = args.p_after_id as string | null;
      if (parentId === null) {
        return { data: { items: [{ id: 'g-org', name: 'Harbor Union', kind: 'union' }], hasMore: false, canAdd: false }, error: null, status: 200 };
      }
      if (parentId === 'g-org') {
        if (!afterId) {
          return { data: { items: [{ id: 'g-other', name: 'Other Campaign', kind: 'chapter' }], hasMore: true, canAdd: false }, error: null, status: 200 };
        }
        return { data: { items: [{ id: 'g-chapter', name: 'North District', kind: 'chapter' }], hasMore: false, canAdd: false }, error: null, status: 200 };
      }
      if (parentId === 'g-chapter') {
        return {
          data: {
            items: moved ? [] : [{ id: 'g-unit', name: 'Fleet Operations', kind: 'unit' }],
            hasMore: false,
            canAdd: true,
          },
          error: null,
          status: 200,
        };
      }
      return { data: { items: [], hasMore: false, canAdd: true }, error: null, status: 200 };
    });
    const writer = writerForRpc(rpc);
    const cached = [
      { id: 'g-org', name: 'Harbor Union', kind: 'union' },
      { id: 'g-chapter', name: 'North Campaign', kind: 'chapter' },
      { id: 'g-unit', name: 'Fleet Unit', kind: 'unit' },
    ];

    const valid = await revalidateOrganizationGroupPath(writer, 'org-1', cached);
    expect(valid).toEqual({
      status: 'valid',
      trail: [
        { id: 'g-org', name: 'Harbor Union', kind: 'union' },
        { id: 'g-chapter', name: 'North District', kind: 'chapter' },
        { id: 'g-unit', name: 'Fleet Operations', kind: 'unit' },
      ],
    });

    moved = true;
    const mismatch = await revalidateOrganizationGroupPath(writer, 'org-1', cached);
    expect(mismatch).toEqual({ status: 'mismatch' });
  });
});

describe('regions above campaigns (#9491)', () => {
  const check = { chapterId: 'lake', to: 'north', moves: true, seen: 's', gains: [{ userId: 'ana', name: 'Ana Ruiz', role: 'steward' }], gainsCount: 1, loses: [], losesCount: 0,
    settings: ['forms'], settingsReleased: true, timeZone: null, timeZoneAfter: null, noticesGained: 0, noticesLost: 0 };
  it('keeps where each row sits, and reads an answer that does not say', () => {
    const page = { hasMore: false, canAdd: false, items: [{ id: 'g', name: 'Lakeview', kind: 'chapter', level: 'chapter', chapterId: 'lake' }, { id: 'x', name: 'X', kind: 'Y', level: 'odd', chapterId: 'z' }] };
    expect(parseAdminOrganizationGroupPage({ ...page, canArrange: true })).toEqual({ hasMore: false, canAdd: false, canArrange: true,
      items: [{ id: 'g', name: 'Lakeview', kind: 'chapter', level: 'chapter', chapterId: 'lake' }, { id: 'x', name: 'X', kind: 'Y' }] });
    expect(parseAdminOrganizationGroupPage(page).canArrange).toBeUndefined();
  });
  it('offers only groups above campaigns and refuses officers it does not know', () => {
    const officer = { userId: 'sam', name: 'Sam Osei', role: 'vp', chapters: ['Millbrook'], groups: ['north'] };
    const district = (parentId: string) => ({ id: `${parentId}-harbor`, name: 'Harbor', kind: 'District', parentId, officers: true });
    const groups = [{ id: 'north', name: 'North', kind: 'Region', parentId: 'top', officers: true }, district('north'), { id: 'south', name: 'South', kind: 'Region', parentId: 'top', officers: true }, district('south'), { id: 'crew', name: 'Crew', kind: 'Team', officers: false }];
    const read = parseGroupArrangement({ groups, officers: [officer] });
    expect(read.officers).toEqual([officer]);
    expect(read.places.map((place) => place.path)).toEqual(['North', 'North / Harbor', 'South', 'South / Harbor']);
    for (const bad of [null, { groups: [] }, { groups: [{ officers: true }], officers: [] }, { groups: [], officers: [{ ...officer, role: 'admin' }] }]) expect(() => parseGroupArrangement(bad)).toThrow();
  });
  it('trusts a move check only for the campaign and place that were asked', () => {
    expect(parseChapterMoveCheck(check, 'lake', 'north')).toMatchObject({ moves: true, seen: 's', settings: ['forms'] });
    expect(parseChapterMoveCheck({ ...check, to: 'top' }, 'lake', null).moves).toBe(true);
    for (const bad of [null, { ...check, to: 'south' }, { ...check, chapterId: 'mill' }, { ...check, seen: '' }, { ...check, settings: ['dues'] }, { ...check, gainsCount: -1 }, { ...check, gains: [{ userId: 'x', role: 'admin' }] }]) {
      expect(() => parseChapterMoveCheck(bad, 'lake', 'north')).toThrow();
    }
  });
  it('tells a stale check from any other failure', () => {
    expect(isStaleMove({ code: 'PT409' })).toBe(true);
    for (const other of [null, new Error('offline'), { code: '42501' }]) expect(isStaleMove(other)).toBe(false);
  });
});
