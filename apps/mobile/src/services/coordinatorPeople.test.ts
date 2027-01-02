import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

import {
  coordinatorPeopleCopy,
  coordinatorPeopleT,
  formatCoordinatorPeopleMoment,
  type CoordinatorPeopleCopyKey,
} from '../lib/coordinatorPeopleCopy';
import { stubSessionWriter } from '../testing/stubSessionWriter';
import {
  CoordinatorPeopleError,
  classifyCoordinatorPeopleError,
  isCoordinatorPeopleDenied,
  listCoordinatorPeopleLists,
  loadCoordinatorPeopleHistory,
  loadCoordinatorPeoplePage,
  loadCoordinatorPeoplePerson,
  normalizeFilterCounts,
  updateCoordinatorPeopleCurrent,
} from './coordinatorPeople';

type RpcResponse = { data: unknown; error: unknown; status?: number };
type RpcFn = (name: string, args?: Record<string, unknown>) => Promise<RpcResponse>;

function mockWriter(rpc: RpcFn) {
  return stubSessionWriter(() => ({ rpc }));
}

describe('coordinatorPeople service', () => {
  it('lists authorized organizing lists and normalizes campaigns, stages and time zone', async () => {
    const rpc = vi.fn<RpcFn>().mockResolvedValue({
      data: [
        {
          id: 'list-1',
          name: 'Spring organizing',
          chapterId: 'ch-north',
          revision: 3,
          timeZone: 'America/New_York',
          chapters: [{ value: 'ch-north', label: 'North campaign' }],
          stages: [{ id: 'st-1', en: 'Contacted', es: 'Contactado' }],
        },
        { id: '', name: 'Broken' },
      ],
      error: null,
    });
    const lists = await listCoordinatorPeopleLists(mockWriter(rpc));
    expect(rpc).toHaveBeenCalledWith('list_coordinator_people_lists');
    expect(lists).toEqual([
      {
        id: 'list-1',
        name: 'Spring organizing',
        chapterId: 'ch-north',
        revision: 3,
        timeZone: 'America/New_York',
        chapters: [{ value: 'ch-north', label: 'North campaign' }],
        stages: [{ id: 'st-1', en: 'Contacted', es: 'Contactado' }],
      },
    ]);
  });

  it('loads a people page, passes only active filters, and preserves supplied zero vs withheld null counts', async () => {
    const rpc = vi.fn<RpcFn>().mockResolvedValue({
      data: {
        people: [
          {
            id: 'mem-1',
            name: 'Sam Rivera',
            role: 'Worker',
            chapterId: 'ch-north',
            chapter: 'North campaign',
            stageId: 'st-1',
            lastContactAt: '2026-12-10T15:30:00Z',
            nextStep: 'Invite to Friday meeting',
            needsFollowUp: true,
            revision: 2,
            timeZone: 'America/Chicago',
          },
        ],
        nextCursor: 'mem-1',
        filterCounts: {
          total: 0,
          chapters: { 'ch-north': 0 },
          stages: { 'st-1': null, 'st-2': -3 },
          followUp: null,
        },
        goal: { hidden: true, reason: 'small-group' },
        privacyReason: 'small-group',
      },
      error: null,
    });

    const page = await loadCoordinatorPeoplePage(mockWriter(rpc), {
      listId: 'list-1',
      chapter: 'ch-north',
      stage: null,
      followUp: true,
      cursor: 'cursor-0',
    });

    expect(rpc).toHaveBeenCalledWith('get_coordinator_people_page', {
      p_list: 'list-1',
      p_filters: { chapter: 'ch-north', followUp: true, cursor: 'cursor-0' },
    });
    expect(page.people).toHaveLength(1);
    expect(page.people[0]?.name).toBe('Sam Rivera');
    expect(page.nextCursor).toBe('mem-1');
    // Ledger 1593(a): supplied zero stays zero; null or invalid counts stay null (Hidden).
    expect(page.filterCounts).toEqual({
      total: 0,
      chapter: { 'ch-north': 0 },
      stage: { 'st-1': null, 'st-2': null },
      needsFollowUp: null,
    });
    expect(page.goal).toEqual({ hidden: true, reason: 'small-group' });
    expect(page.privacyReason).toBe('small-group');
  });

  it('returns null filterCounts when omitted or non-object and never synthesizes raw counts', () => {
    expect(normalizeFilterCounts(null)).toBeNull();
    expect(normalizeFilterCounts(undefined)).toBeNull();
    expect(normalizeFilterCounts([])).toBeNull();
  });

  it('loads a single person record and sends explicit update_coordinator_people_current payload', async () => {
    const rpc = vi.fn<RpcFn>()
      .mockResolvedValueOnce({
        data: {
          id: 'mem-1',
          stageId: 'st-2',
          lastContactAt: '2026-12-11T16:00:00Z',
          nextStep: 'Follow up Monday',
          needsFollowUp: false,
          revision: 4,
        },
        error: null,
      })
      .mockResolvedValueOnce({
        data: {
          id: 'mem-1',
          stageId: 'st-2',
          lastContactAt: '2026-12-12T18:00:00Z',
          nextStep: 'Confirmed attendance',
          needsFollowUp: false,
          revision: 5,
        },
        error: null,
      });

    const writer = mockWriter(rpc);
    const current = await loadCoordinatorPeoplePerson(writer, { listId: 'list-1', memberId: 'mem-1' });
    expect(rpc).toHaveBeenNthCalledWith(1, 'get_coordinator_people_person', {
      p_list: 'list-1',
      p_member: 'mem-1',
    });
    expect(current?.revision).toBe(4);

    const saved = await updateCoordinatorPeopleCurrent(writer, {
      listId: 'list-1',
      memberId: 'mem-1',
      expectedRevision: 4,
      requestId: '11111111-1111-4111-8111-111111111111',
      changes: { stageId: 'st-2', nextStep: 'Confirmed attendance', needsFollowUp: false },
      recordContact: true,
    });
    expect(rpc).toHaveBeenNthCalledWith(2, 'update_coordinator_people_current', {
      p_update: {
        listId: 'list-1',
        memberId: 'mem-1',
        expectedRevision: 4,
        requestId: '11111111-1111-4111-8111-111111111111',
        changes: { stageId: 'st-2', nextStep: 'Confirmed attendance', needsFollowUp: false },
        recordContact: true,
      },
    });
    expect(saved?.revision).toBe(5);
  });

  it('loads paginated contact history with before cursor', async () => {
    const rpc = vi.fn<RpcFn>().mockResolvedValue({
      data: {
        entries: [
          { id: 'h-2', kind: 'contact', recordedAt: '2026-12-11T14:00:00Z', nextStep: null },
          { id: 'h-1', kind: 'next_step', recordedAt: '2026-12-10T14:00:00Z', nextStep: 'Call Tuesday' },
        ],
        nextCursor: { before: '2026-12-10T14:00:00Z', id: 'h-1' },
      },
      error: null,
    });
    const history = await loadCoordinatorPeopleHistory(mockWriter(rpc), {
      listId: 'list-1',
      memberId: 'mem-1',
      before: '2026-12-12T00:00:00Z',
      beforeId: 'h-3',
    });
    expect(rpc).toHaveBeenCalledWith('get_coordinator_people_history', {
      p_list: 'list-1',
      p_member: 'mem-1',
      p_before: '2026-12-12T00:00:00Z',
      p_before_id: 'h-3',
    });
    expect(history.entries).toHaveLength(2);
    expect(history.nextCursor).toEqual({ before: '2026-12-10T14:00:00Z', id: 'h-1' });
  });

  it('classifies 42501/401/403 as denied, PT409 as conflict, 22023 as invalid, and other errors as failed', () => {
    expect(classifyCoordinatorPeopleError({ code: '42501', message: 'people access refused' }, 'fallback').reason).toBe('denied');
    expect(classifyCoordinatorPeopleError({ status: 403, message: 'Forbidden' }, 'fallback').reason).toBe('denied');
    expect(classifyCoordinatorPeopleError({ status: 401, message: 'Unauthorized' }, 'fallback').reason).toBe('denied');
    expect(isCoordinatorPeopleDenied(new CoordinatorPeopleError('denied', '42501'))).toBe(true);
    expect(isCoordinatorPeopleDenied({ code: '42501' })).toBe(true);
    expect(isCoordinatorPeopleDenied({ status: 403 })).toBe(true);
    expect(classifyCoordinatorPeopleError({ code: 'PT409', message: 'record changed' }, 'fallback').reason).toBe('conflict');
    const told = (details?: string, code = 'PT409') => classifyCoordinatorPeopleError({ code, message: 'record changed', details }, 'fallback').contactStored;
    expect([told('people_changed_contact_stored'), told('people_changed'), told(), told('people_changed_contact_stored', '22023')]).toEqual([true, false, false, false]);
    expect(classifyCoordinatorPeopleError({ code: '22023', message: 'invalid stage' }, 'fallback').reason).toBe('invalid');
    expect(classifyCoordinatorPeopleError({ code: '50000', message: 'boom' }, 'fallback').reason).toBe('failed');
    expect(isCoordinatorPeopleDenied(new CoordinatorPeopleError('failed'))).toBe(false);
  });

  it('propagates HTTP status on RPC error responses as denied when status is 403', async () => {
    const rpc = vi.fn<RpcFn>().mockResolvedValue({
      data: null,
      error: { message: 'Forbidden' },
      status: 403,
    });
    await expect(listCoordinatorPeopleLists(mockWriter(rpc))).rejects.toMatchObject({
      reason: 'denied',
      status: 403,
    });
  });

  it('invokes onDenied when a 403/42501 refusal arrives after the 20s read deadline and ignores late successes', async () => {
    vi.useFakeTimers();
    try {
      let resolveDenied: ((value: RpcResponse) => void) | null = null;
      const rpc = vi.fn<RpcFn>().mockImplementationOnce(
        () => new Promise<RpcResponse>((resolve) => { resolveDenied = resolve; }),
      );
      const onDenied = vi.fn<() => void>();
      const pending = loadCoordinatorPeopleHistory(
        mockWriter(rpc),
        { listId: 'list-1', memberId: 'mem-1' },
        { onDenied },
      );
      const settled = pending.catch((error: unknown) => error);
      await vi.advanceTimersByTimeAsync(20_050);
      const err = await settled;
      expect(err).toBeInstanceOf(Error);
      expect(onDenied).not.toHaveBeenCalled();

      resolveDenied!({ data: null, error: { code: '42501', message: 'people access refused' }, status: 403 });
      await Promise.resolve();
      await Promise.resolve();
      expect(onDenied).toHaveBeenCalledTimes(1);

      // A late non-denied response after timeout must NOT invoke onDenied.
      let resolveLateSuccess: ((value: RpcResponse) => void) | null = null;
      const rpc2 = vi.fn<RpcFn>().mockImplementationOnce(
        () => new Promise<RpcResponse>((resolve) => { resolveLateSuccess = resolve; }),
      );
      const onDenied2 = vi.fn<() => void>();
      const pending2 = loadCoordinatorPeopleHistory(
        mockWriter(rpc2),
        { listId: 'list-1', memberId: 'mem-1' },
        { onDenied: onDenied2 },
      );
      const settled2 = pending2.catch((error: unknown) => error);
      await vi.advanceTimersByTimeAsync(20_050);
      await settled2;
      resolveLateSuccess!({ data: { entries: [], nextCursor: null }, error: null });
      await Promise.resolve();
      await Promise.resolve();
      expect(onDenied2).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('coordinatorPeople copy and 2.5 zoned dates', () => {
  it('matches the shared website organizerPeople catalogue in English and Spanish', () => {
    const webSource = readFileSync(new URL('../../../../src/lib/i18n/organizerPeople.js', import.meta.url), 'utf8');
    const keys = Object.keys(coordinatorPeopleCopy.en) as CoordinatorPeopleCopyKey[];
    expect(Object.keys(coordinatorPeopleCopy.es).sort()).toEqual([...keys].sort());
    for (const key of keys) {
      expect(webSource, `en:${key}`).toContain(`${key}: ${JSON.stringify(coordinatorPeopleCopy.en[key])}`);
      expect(webSource, `es:${key}`).toContain(`${key}: ${JSON.stringify(coordinatorPeopleCopy.es[key])}`);
    }
    expect(coordinatorPeopleT('en', 'progress', { completed: 3, target: 5, percent: 60 })).toBe('3 of 5 · 60%');
    expect(coordinatorPeopleT('es', 'progress', { completed: 3, target: 5, percent: 60 })).toBe('3 de 5 · 60%');
  });

  it('formats timestamps in the owning group time zone in English and Spanish', () => {
    const en = formatCoordinatorPeopleMoment('2026-12-10T18:30:00Z', 'en', 'America/New_York');
    const es = formatCoordinatorPeopleMoment('2026-12-10T18:30:00Z', 'es', 'America/New_York');
    expect(en).toContain('Dec 10, 2026');
    expect(en).toContain('1:30 PM');
    expect(en).toContain('EST');
    expect(es).toContain('2026');
    expect(es).toContain('EST');
    expect(formatCoordinatorPeopleMoment(null, 'en', 'America/New_York')).toBeNull();
    expect(formatCoordinatorPeopleMoment('not-a-timestamp', 'en', 'America/New_York')).toBeNull();
  });
});
