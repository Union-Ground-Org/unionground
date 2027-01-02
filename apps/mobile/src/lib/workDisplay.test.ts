// REQ-UNIONGROUND-PHONE-SHARED-BOTTOM-SHEET-AND-DISPLAY-SHEET-20261209 (#13570):
// the Display model and what My work's Display sheet offers on the one list.
import { describe, expect, it } from 'vitest';

import { normalizeDisplaySettings, sameDisplaySettings, toggleDisplayProperty } from './displaySettings';
import { workDisplaySpec } from './workDisplay';

describe('normalizeDisplaySettings', () => {
  it('starts My work on the page as it is: the list, Done shown, every row detail shown', () => {
    expect(normalizeDisplaySettings(workDisplaySpec, null)).toEqual(workDisplaySpec.defaults);
    expect(workDisplaySpec.defaults).toEqual({ view: 'list', grouping: 'due', ordering: 'due', showDone: true, properties: ['place', 'due', 'priority'] });
  });

  it('keeps a saved choice and drops a value the list no longer offers', () => {
    // A choice saved before the one list (grouping by status, order by update, the step detail) falls back.
    expect(normalizeDisplaySettings(workDisplaySpec, { view: 'board', grouping: 'status', ordering: 'updated-oldest', showDone: false, properties: ['step', 'priority', 'place'] }))
      .toEqual({ view: 'board', grouping: 'due', ordering: 'due', showDone: false, properties: ['place', 'priority'] });
  });

  it('shows done items on a list that has none to hide', () => {
    expect(normalizeDisplaySettings({ ...workDisplaySpec, hasDone: false }, { showDone: false }).showDone).toBe(true);
  });

  it('turns one row detail on or off and keeps the order rows show them in', () => {
    const off = toggleDisplayProperty(workDisplaySpec, workDisplaySpec.defaults, 'due');
    expect(off.properties).toEqual(['place', 'priority']);
    expect(toggleDisplayProperty(workDisplaySpec, off, 'due').properties).toEqual(['place', 'due', 'priority']);
    expect(sameDisplaySettings(off, workDisplaySpec.defaults)).toBe(false);
    expect(sameDisplaySettings(toggleDisplayProperty(workDisplaySpec, off, 'due'), workDisplaySpec.defaults)).toBe(true);
  });
});

describe('My work under each Display choice', () => {
  it('offers no grouping or order of its own: the one list rules them', () => {
    expect(workDisplaySpec.groupings).toHaveLength(1);
    expect(workDisplaySpec.orderings).toHaveLength(1);
  });
});
