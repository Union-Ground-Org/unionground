// @vitest-environment jsdom
// REQ-UNIONGROUND-TIME-ZONES-PER-GROUP-20261122 (#9446), ledgers 796 and 797
// on the phone. A New York case deadline on Nov 26 against a Kiritimati
// (UTC+14) step due on Nov 26 there: until 10:00 AM UTC on Nov 25 the case's
// own deadline is shown; from that instant, midnight in Kiritimati, the step
// is, due today. A cached dashboard changes over without a reload.
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { caseDueLine, casesByDeadline, nextActiveCase, type MemberCase } from '../models/member';
import { caseDueDay } from './myWorkList';
import { useZoneCalendarDay } from './useZoneCalendarDay';
import { caseDeadlineZones, currentNextDeadline, withNextDeadlines } from './whatMattersShared';

const appState = vi.hoisted(() => ({ active: true }));
vi.mock('../state/useAppActive', () => ({ useAppActive: () => appState.active }));

const BEFORE = new Date('2026-11-25T09:59:00Z');
const MIDNIGHT = new Date('2026-11-25T10:00:00Z');
const step = { case_id: 'case-k', id: 'd-k', label: 'Step 2', due_at: '2026-11-26T09:00:00+00:00', status: 'active', time_zone: 'Pacific/Kiritimati' };
const base = {
  reference: 'GR-2026-30001', title: 'Overtime issue', caseType: 'Pay', status: 'Active', step: 'Intake',
  deadline: '2026-11-26', updatedAt: '2026-11-20T12:00:00Z', timeZone: 'America/New_York',
};

// As the offline copy stores and restores it.
function cached(id: string): MemberCase {
  const [shaped] = withNextDeadlines([{ ...base, id }], [step]);
  return JSON.parse(JSON.stringify(shaped)) as MemberCase;
}

let root: Root | null = null;
let container: HTMLDivElement;
function mount(item: MemberCase): void {
  function Line() {
    return createElement('p', null, caseDueLine(item, useZoneCalendarDay(caseDeadlineZones(item))));
  }
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() => root!.render(createElement(Line)));
}

beforeEach(() => {
  appState.active = true;
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  vi.setSystemTime(BEFORE);
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  container?.remove();
  vi.useRealTimers();
});

describe('a cached phone issue chooses its next deadline at the clock', () => {
  it('shows the issue deadline until midnight in Kiritimati, then the step', () => {
    const item = cached('case-k');
    expect(caseDueLine(item, BEFORE)).toBe('Due Nov 26, 2026');
    expect(caseDueLine(item, MIDNIGHT)).toBe('Step 2 deadline today (Nov 26)');
    expect(currentNextDeadline(item, MIDNIGHT)).toMatchObject({ kind: 'step', timeZone: 'Pacific/Kiritimati' });
    expect(caseDeadlineZones(item).sort()).toEqual(['America/New_York', 'Pacific/Kiritimati']);
  });

  it('orders the list and names the due day by the same choice', () => {
    const later = { ...cached('case-k'), deadline: '2026-11-28' };
    later.nextDeadline = null;
    const other = { ...cached('case-2'), nextDeadlineCandidates: undefined, nextDeadline: null, deadline: '2026-11-27' } as MemberCase;
    const item = cached('case-k');
    expect(casesByDeadline([other, item], MIDNIGHT).map(({ id }) => id)).toEqual(['case-k', 'case-2']);
    expect(nextActiveCase([other, item], MIDNIGHT)?.id).toBe('case-k');
    expect(caseDueDay(item, MIDNIGHT)).toBe('2026-11-26');
    // A caller that cleared the choice keeps it cleared.
    expect(caseDueDay(later, MIDNIGHT)).toBe('2026-11-28');
  });
});

describe('a phone screen left open', () => {
  it('redraws at the first midnight among its deadlines, with no other meeting', () => {
    mount(cached('case-k'));
    act(() => { vi.advanceTimersByTime(59_000); });
    expect(container.textContent).toBe('Due Nov 26, 2026');
    act(() => { vi.advanceTimersByTime(1_000); });
    expect(container.textContent).toBe('Step 2 deadline today (Nov 26)');
  });

  it('sets no timer in the background', () => {
    appState.active = false;
    mount(cached('case-k'));
    expect(vi.getTimerCount()).toBe(0);
  });
});
