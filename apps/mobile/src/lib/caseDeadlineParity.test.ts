import { describe, expect, it, vi } from 'vitest';

vi.mock('react-native-url-polyfill/auto', () => ({}));
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ auth: {} }), processLock: vi.fn() }));
vi.mock('./config', () => ({
  mobileConfig: { backendConfigured: true, supabaseUrl: 'https://example.supabase.co', supabasePublishableKey: 'publishable-test-key' },
}));
vi.mock('./secureSessionStorage', () => ({ createBackendScopedSessionStorage: () => ({}) }));
import { caseDueLine, casesByDeadline, type MemberCase } from '../models/member';
import { whatMattersCopy } from './whatMattersCopy';
import { CASE_DEADLINE_COPY_EN, rankWhatMattersNow, withNextDeadlines, type StepDeadlineRow } from './whatMattersShared';
import { caseSignalsCatalogue } from '../../../../src/lib/i18n/caseSignals.js';
import { STEP_DEADLINE_PAGE, readStepDeadlinePages } from '../services/supabase';

// BUG-UNIONGROUND-CASE-DEADLINE-MEMBER-AND-STAFF-READ-DIFFERENT-DATES-20261110
// (#7979), the native half: a case due Nov 27 with a missed procedure step
// deadline on Nov 8 shows the step date, labeled in the words staff What to do
// next uses, on native Home and My cases; a case without one keeps today's
// output. Native copy is English only.
const NOW = new Date('2026-11-09T17:00:00Z');
const PHRASE = 'Step 1 deadline passed 1 day ago (Nov 8)';
const baseCase: MemberCase = {
  id: 'case-1', reference: 'GR-2026-14296', title: 'Schedule change issue', deadline: '2026-11-27', caseType: 'Scheduling',
  step: 'Intake', status: 'active', updatedAt: '2026-11-01T12:00:00Z',
};
const missed: StepDeadlineRow = { case_id: 'case-1', id: 'd-1', label: 'Step 1', due_at: '2026-11-09T04:59:59+00:00', status: 'missed' };
const later: StepDeadlineRow = { case_id: 'case-1', id: 'd-2', label: 'Step 2', due_at: '2026-11-20T04:59:59+00:00', status: 'active' };

it('picks the overdue mixed-zone step for native My issues and Home', () => {
  vi.useFakeTimers();
  const now = new Date('2026-11-27T19:00:00Z');
  vi.setSystemTime(now);
  try {
    const rows: StepDeadlineRow[] = [
      { ...missed, label: 'Step 1', due_at: '2026-11-27T06:00:00Z', time_zone: 'America/New_York' },
      { ...later, label: 'Step 2', due_at: '2026-11-27T08:00:00Z', time_zone: 'Pacific/Honolulu' },
    ];
    const item = shaped(baseCase, rows);
    expect(item.nextDeadline).toMatchObject({ kind: 'step', label: 'Step 2', dueOn: '2026-11-26' });
    expect(caseDueLine(item, now)).toBe('Step 2 deadline passed 1 day ago (Nov 26)');
    expect(rankWhatMattersNow({ cases: [item], ballots: [], events: [], now }))
      .toMatchObject({ deadlineKind: 'step', deadlineLabel: 'Step 2', days: -1 });
  } finally {
    vi.useRealTimers();
  }
});
const rank = (cases: MemberCase[]) => rankWhatMattersNow({ cases, ballots: [], events: [], now: NOW });
const shaped = (item: MemberCase, rows: StepDeadlineRow[]): MemberCase => {
  const [first] = withNextDeadlines([item], rows);
  if (!first) throw new Error('withNextDeadlines dropped the issue');
  return first;
};

describe('native issue deadline parity with staff What to do next', () => {
  it('builds Home on the missed step date, labeled, never "nothing is due"', () => {
    const cases = withNextDeadlines([baseCase], [later, missed]);
    const item = rank(cases);
    expect(item).toMatchObject({ kind: 'filing_deadline', urgency: 'critical', days: -1, deadline: '2026-11-08', deadlineKind: 'step', deadlineLabel: 'Step 1' });
    const copy = whatMattersCopy(item);
    expect(copy.reason).toBe('Step deadline passed');
    expect(copy.line).toBe(`GR-2026-14296: ${PHRASE}.`);
    expect(copy.meta).toBe('Step 1 deadline Nov 8');
    expect(copy.line).not.toMatch(/nothing is due/);
  });

  // The deadline of a procedure step carries the step's stored English name. An
  // app-known or seeded one reads in the member's language; a name the
  // organization wrote itself stays as written.
  it.each([
    ['Step 1', 'Paso 1'],
    ['Step 1 — Site director', 'Paso 1 — Dirección del centro'],
    ['Answer from the depot', 'Answer from the depot'],
  ])('names %s in Spanish on My issues and on Home', (stored, shown) => {
    const row = shaped(baseCase, [{ ...missed, label: stored }]);
    expect(caseDueLine(row, NOW, 'es')?.toLowerCase()).toBe(`el plazo de ${shown} venció hace 1 día (8 nov)`.toLowerCase());
    expect(caseDueLine(row, NOW)).toContain(`${stored} deadline passed 1 day ago`);
    const copy = whatMattersCopy(rank([row]), 'es');
    expect(copy.line).toBe(`GR-2026-14296: el plazo de ${shown} venció hace 1 día (8 nov).`);
    expect(copy.meta).toContain(`de ${shown}`);
  });

  // BUG-UNIONGROUND-NATIVE-OVERDUE-FILING-DEADLINE-READS-COMING-UP-20261120
  // (#9318): #7398 fixed the web eyebrow only; the native case (non-step)
  // filing deadline still read "coming up" over an overdue line.
  it('titles an overdue issue filing deadline as passed in English and Spanish, and keeps today and tomorrow as coming up', () => {
    const overdue = rank([shaped({ ...baseCase, deadline: '2026-11-02' }, [])]);
    expect(overdue).toMatchObject({ kind: 'filing_deadline', days: -7, deadline: '2026-11-02' });
    expect(overdue).not.toMatchObject({ deadlineKind: 'step' });
    const copy = whatMattersCopy(overdue);
    expect(copy.reason).toBe('Issue follow-up passed');
    expect(copy.line).toBe('A follow-up is 7 days overdue on GR-2026-14296.');
    expect(copy).toMatchObject({ meta: 'Follow up Nov 2', action: 'Review issue', href: '/issue/case-1' });
    expect(whatMattersCopy(overdue, 'es').reason).toBe('Venció un seguimiento del asunto');
    const oneDay = rank([shaped({ ...baseCase, deadline: '2026-11-08' }, [])]);
    expect(whatMattersCopy(oneDay)).toMatchObject({ reason: 'Issue follow-up passed', line: 'A follow-up is 1 day overdue on GR-2026-14296.' });
    for (const deadline of ['2026-11-09', '2026-11-10']) {
      const item = rank([shaped({ ...baseCase, deadline }, [])]);
      expect(item).toMatchObject({ kind: 'filing_deadline' });
      expect(whatMattersCopy(item).reason).toBe('Issue follow-up coming up');
      expect(whatMattersCopy(item, 'es').reason).toBe('Se acerca un seguimiento del asunto');
    }
  });

  it('shows the same labeled date on My issues and sorts the issue by it', () => {
    const stepCase = shaped(baseCase, [missed]);
    expect(caseDueLine(stepCase, NOW)).toBe(PHRASE);
    const other: MemberCase = { ...baseCase, id: 'case-2', reference: 'GR-2', deadline: '2026-11-15' };
    expect(casesByDeadline([shaped(other, []), stepCase]).map((item) => item.id)).toEqual(['case-1', 'case-2']);
  });

  it('leads with the issue title and keeps the next deadline and reference secondary', () => {
    const plain = shaped(baseCase, []);
    expect(caseDueLine(plain, NOW)).toBe('Due Nov 27, 2026');
    // #14158: in the organization's own date order where a screen has it.
    const day = (dateOrder: 'DMY' | 'YMD') => caseDueLine(plain, NOW, 'en', { country: 'GB', dateOrder, clock: 'h23', weekStart: 1, weekendDays: [6, 7] });
    expect(day('DMY')).toBe('Due 27 Nov 2026');
    expect(day('YMD')).toMatch(/^Due 2026.*27$/);
    const item = rank([plain]);
    expect(item).toEqual({
      kind: 'case_in_progress', urgency: 'info', case: { id: 'case-1', reference: 'GR-2026-14296', title: 'Schedule change issue' },
      deadline: '2026-11-27', action: { kind: 'open_case', caseId: 'case-1' },
    });
    expect(whatMattersCopy(item, 'en', { caseTitleFirst: true })).toMatchObject({
      line: 'Schedule change issue',
      detail: 'No issue deadline in the next three days.',
      meta: 'Follow up Nov 27 · GR-2026-14296',
      href: '/issue/case-1',
    });
    expect(whatMattersCopy(item, 'es', { caseTitleFirst: true })).toMatchObject({
      line: 'Schedule change issue',
      detail: 'Ningún plazo del asunto vence en los próximos tres días.',
      meta: expect.stringContaining('GR-2026-14296'),
    });
    expect(whatMattersCopy(item).line).toBe('GR-2026-14296 is in progress. No issue deadline in the next three days.');
  });

  it('uses the web catalogue\'s English deadline wording word for word', () => {
    for (const [key, value] of Object.entries(CASE_DEADLINE_COPY_EN)) {
      expect((caseSignalsCatalogue.en as Record<string, string>)[key], key).toBe(value);
    }
  });

  it('breaks an identical due time by id, as the server does', () => {
    const at = '2026-11-09T04:59:59+00:00';
    const tied = shaped(baseCase, [
      { case_id: 'case-1', id: '00000000-0000-4000-8000-000000000002', label: 'Step 1', due_at: at, status: 'missed' },
      { case_id: 'case-1', id: '00000000-0000-4000-8000-000000000001', label: 'Step 9', due_at: at, status: 'missed' },
    ]);
    expect(tied.nextDeadline).toMatchObject({ kind: 'step', label: 'Step 9', dueOn: '2026-11-08' });
  });

  it('pages the step deadline read past one capped response and drops a partial read', async () => {
    const stored: StepDeadlineRow[] = [
      missed,
      ...Array.from({ length: STEP_DEADLINE_PAGE }, (_, index) => ({ case_id: 'case-1', id: `f-${String(index).padStart(4, '0')}`, label: 'Follow-up', due_at: '2026-11-20T04:59:59+00:00', status: 'active' })),
    ];
    const ranges: Array<[number, number]> = [];
    const rows = await readStepDeadlinePages((from, to) => {
      ranges.push([from, to]);
      return Promise.resolve({ data: stored.slice(from, to + 1), error: null });
    });
    expect(rows).toHaveLength(STEP_DEADLINE_PAGE + 1);
    expect(rows?.[0]?.id).toBe('d-1');
    expect(ranges).toEqual([[0, STEP_DEADLINE_PAGE - 1], [STEP_DEADLINE_PAGE, 2 * STEP_DEADLINE_PAGE - 1]]);
    const partial = await readStepDeadlinePages((from) => Promise.resolve(from === 0
      ? { data: stored.slice(0, STEP_DEADLINE_PAGE), error: null }
      : { data: null, error: { message: 'offline' } }));
    expect(partial).toBeNull();
    expect(await readStepDeadlinePages(() => Promise.resolve({ data: [], error: null }))).toEqual([]);
  });
});

// REQ-UNIONGROUND-TIME-ZONES-PER-GROUP-20261122 (#9446), final of #9617
// (stage 568B): native My cases counts a step deadline's days on the zone it
// was set in, as Home and the staff queues do.
describe('native My issues on the zone a deadline was set in', () => {
  it('reads a step deadline due today in Kiritimati as today, while New York is still on the day before', () => {
    const stepCase: MemberCase = {
      ...baseCase, deadline: null,
      nextDeadline: { kind: 'step', label: 'Step 1', dueOn: '2026-12-02', missed: false, timeZone: 'Pacific/Kiritimati' },
    };
    expect(caseDueLine(stepCase, new Date('2026-12-01T12:00:00Z'))).toBe('Step 1 deadline today (Dec 2)');
  });
});
