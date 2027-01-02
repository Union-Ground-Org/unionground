import { describe, expect, it } from 'vitest';
import { configuredWorkloadCategories, normalizeStewardWorkload, type WorkloadConfiguration } from './stewardWorkload';

// Record #14665, area 1: the phone reads get_steward_workload_intelligence the
// way the website's WorkloadIntelligencePanel does (src/views/StewardView.jsx).
const reply = {
  available: true, reason: null, eligibleWeeks: 6,
  categories: [
    { key: 'pending', latest: 3.5, forecast4Weeks: 4, slope: 0.25 },
    { key: 'priority', latest: 2, forecast4Weeks: 1, slope: -0.5 },
    { key: 'todos', latest: 5, forecast4Weeks: 5, slope: 0 },
    { key: 'aged_cases', latest: 'many', forecast4Weeks: 1, slope: 0 },
  ],
  rebalancing: {
    stewards: [
      { userId: 'steward-a', name: 'Jasmine Coleman', activeCases: 9, dueSoon: 2, overdue: 1 },
      { userId: 'steward-b', name: 'Emeka Nwosu', activeCases: 3, dueSoon: 0, overdue: 0 },
      { userId: 'steward-c', name: '', activeCases: 1, dueSoon: 0, overdue: 0 },
    ],
    suggestions: [{ fromUserId: 'steward-a', toUserId: 'steward-b', fromName: 'Jasmine Coleman', toName: 'Emeka Nwosu', reviewCount: 3 }],
  },
};
const field = (key: string, label: string, extra: Partial<{ visible: boolean; retired: boolean; kind: string }> = {}) =>
  ({ key, label, kind: 'category', visible: true, retired: false, ...extra });

describe('committee member workload intelligence on the phone', () => {
  it('keeps the website\'s trend rows, counts and suggestions, and drops a row it cannot read', () => {
    const workload = normalizeStewardWorkload(reply, null, 'en');
    expect(workload).toMatchObject({ available: true, eligibleWeeks: 6 });
    expect(workload.trends).toEqual([
      { key: 'pending', name: 'Pending', latest: 3.5, forecast: 4, slope: 0.25 },
      { key: 'priority', name: 'Priority', latest: 2, forecast: 1, slope: -0.5 },
      { key: 'todos', name: 'To-dos', latest: 5, forecast: 5, slope: 0 },
    ]);
    expect(workload.stewards).toEqual([
      { key: 'steward-a', name: 'Jasmine Coleman', active: 9, dueSoon: 2, overdue: 1 },
      { key: 'steward-b', name: 'Emeka Nwosu', active: 3, dueSoon: 0, overdue: 0 },
    ]);
    expect(workload.suggestions).toEqual([{ key: 'steward-a-steward-b', fromName: 'Jasmine Coleman', toName: 'Emeka Nwosu', count: 3 }]);
  });

  it('names the categories in Spanish as the website does', () => {
    expect(normalizeStewardWorkload(reply, null, 'es').trends.map((trend) => trend.name)).toEqual(['Pendientes', 'Prioridad', 'Tareas']);
  });

  it('lets an applied workload form name, order and hide the categories', () => {
    const configuration: WorkloadConfiguration = { version: 3, definition: { fields: [
      field('todos', 'Open follow-ups'), field('pending', 'Waiting on management'),
      field('priority', 'Urgent', { visible: false }), field('otHours', 'Overtime hours', { kind: 'field' }),
    ] } };
    expect(configuredWorkloadCategories(configuration, 'en')).toEqual([
      { key: 'todos', name: 'Open follow-ups' }, { key: 'pending', name: 'Waiting on management' },
    ]);
    expect(normalizeStewardWorkload(reply, configuration, 'en').trends.map((trend) => [trend.key, trend.name]))
      .toEqual([['todos', 'Open follow-ups'], ['pending', 'Waiting on management']]);
    // A form that keeps the stock catalogue key reads the website's name (#14818).
    const stock: WorkloadConfiguration = { version: 2, definition: { fields: [field('ce_activities', 'workload.cat.ce_activities')] } };
    expect(configuredWorkloadCategories(stock, 'en')).toEqual([{ key: 'ce_activities', name: 'CE activities' }]);
    expect(configuredWorkloadCategories(stock, 'es')).toEqual([{ key: 'ce_activities', name: 'Actividades CE' }]);
    // The default form (version 0) changes nothing, as on the website.
    expect(configuredWorkloadCategories({ ...configuration, version: 0 }, 'en')).toBeNull();
  });

  it('passes an unavailable reason through and treats an unreadable reply as a failed read', () => {
    expect(normalizeStewardWorkload({ available: false, reason: 'anonymity_floor', eligibleWeeks: 0, categories: [] }, null, 'en'))
      .toMatchObject({ available: false, reason: 'anonymity_floor', trends: [], stewards: [], suggestions: [] });
    expect(normalizeStewardWorkload({ available: false, reason: 'something new' }, null, 'en').reason).toBe('read_error');
    for (const bad of [null, [], 'text', { reason: 'anonymity_floor' }]) {
      expect(normalizeStewardWorkload(bad, null, 'en')).toMatchObject({ available: false, reason: 'read_error' });
    }
  });
});
