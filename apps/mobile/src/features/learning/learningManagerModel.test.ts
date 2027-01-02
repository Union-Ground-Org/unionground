import { describe, expect, it } from 'vitest';

import {
  defaultLearningWindowInput,
  formatLearningMoment,
  learningPolicyDraft,
  learningPolicyDraftChanged,
  learningProvenanceEntries,
  learningSelectionForSave,
  learningSelectionOutside,
  learningSelectionOverLimit,
  learningSnapshotTitle,
  learningStatusState,
  parseLearningWindowInput,
  toggleLearningSelection,
  type LearningPolicyDraft,
} from './learningManagerModel';
import { normalizeLearningItem, type LearningItem, type LearningScopePolicy } from '../../lib/learningContentModel';

const A = 'a1b2c3d4-0000-4000-8000-00000000000a';
const B = 'a1b2c3d4-0000-4000-8000-00000000000b';
const scopePolicy = (selectedIds: string[] | null, patch: Partial<LearningScopePolicy> = {}): LearningScopePolicy => ({ quotesEnabled: true, lessonsEnabled: true, selectedIds, revision: 1, ...patch });

function item(id: string): LearningItem {
  const normalized = normalizeLearningItem({ id, scope: 'organization', organization_id: 'org-a', chapter_id: null, kind: 'quote', locale: 'en', locale_state: 'reviewed', title: 'T', body: 'B', audience: 'all', status: 'published', starts_at: '2026-09-01T00:00:00Z', priority: 0, revision: 1 });
  if (!normalized) throw new Error('fixture did not normalize');
  return normalized;
}

describe('switch and selection drafts', () => {
  it('reads null as inherit-all, [] as none and a list as only-selected', () => {
    expect(learningPolicyDraft(scopePolicy(null))).toMatchObject({ mode: 'all', selected: [] });
    expect(learningPolicyDraft(scopePolicy([]))).toMatchObject({ mode: 'none', selected: [] });
    expect(learningPolicyDraft(scopePolicy([A]))).toMatchObject({ mode: 'some', selected: [A] });
  });

  it('sends null, [] or the de-duplicated ids, and never a platform selection', () => {
    const draft: LearningPolicyDraft = { quotes: true, lessons: false, mode: 'some', selected: [A, A, B] };
    expect(learningSelectionForSave('chapter', draft)).toEqual([A, B]);
    expect(learningSelectionForSave('organization', { ...draft, mode: 'none' })).toEqual([]);
    expect(learningSelectionForSave('organization', { ...draft, mode: 'all' })).toBeNull();
    expect(learningSelectionForSave('platform', draft)).toBeNull();
  });

  it('knows when the draft differs from what the server saved', () => {
    const saved = scopePolicy([A, B]);
    expect(learningPolicyDraftChanged('chapter', learningPolicyDraft(saved), saved)).toBe(false);
    expect(learningPolicyDraftChanged('chapter', { ...learningPolicyDraft(saved), selected: [B, A] }, saved)).toBe(false);
    expect(learningPolicyDraftChanged('chapter', { ...learningPolicyDraft(saved), quotes: false }, saved)).toBe(true);
    expect(learningPolicyDraftChanged('chapter', { ...learningPolicyDraft(saved), mode: 'all' }, saved)).toBe(true);
    expect(learningPolicyDraftChanged('platform', { quotes: true, lessons: true, mode: 'some', selected: [A] }, scopePolicy(null))).toBe(false);
  });

  it('bounds the selection at 500 and counts selected items not listed', () => {
    const many = Array.from({ length: 501 }, (_, index) => `id-${index}`);
    expect(learningSelectionOverLimit({ quotes: true, lessons: true, mode: 'some', selected: many })).toBe(true);
    expect(learningSelectionOverLimit({ quotes: true, lessons: true, mode: 'some', selected: many.slice(1) })).toBe(false);
    expect(toggleLearningSelection([A], B)).toEqual([A, B]);
    expect(toggleLearningSelection([A, B], A)).toEqual([B]);
    expect(learningSelectionOutside([A, B, B], [item(A)])).toBe(1);
  });
});

describe('publication input', () => {
  it('opens a schedule on tomorrow at 9:00 on the group clock, whatever day the phone is on', () => {
    const now = new Date('2027-01-01T03:00:00Z');
    expect(defaultLearningWindowInput(now, 'America/New_York')).toEqual({ startDate: '2027-01-01', startTime: '09:00', endDate: '', endTime: '' });
    expect(defaultLearningWindowInput(now, 'Asia/Tokyo').startDate).toBe('2027-01-02');
  });

  it('needs a start only for a schedule and both halves of any end', () => {
    const zone = 'America/New_York';
    const input = { startDate: '2026-10-01', startTime: '09:00', endDate: '', endTime: '' };
    expect(parseLearningWindowInput('schedule', input, zone)).toMatchObject({ ok: true, endsAt: null });
    expect(parseLearningWindowInput('schedule', { ...input, startTime: '' }, zone)).toEqual({ ok: false, field: 'starts_at' });
    expect(parseLearningWindowInput('publish', { ...input, startDate: 'never' }, zone)).toEqual({ ok: true, startsAt: null, endsAt: null });
    expect(parseLearningWindowInput('publish', { ...input, endDate: '2026-10-02' }, zone)).toEqual({ ok: false, field: 'ends_at' });
    expect(parseLearningWindowInput('withdraw', { ...input, endDate: 'x', endTime: 'y' }, zone)).toEqual({ ok: true, startsAt: null, endsAt: null });
  });

  it.each<[string, string, string, string]>([
    ['2026-10-01', '09:30', 'America/New_York', '2026-10-01T13:30:00.000Z'],
    [' 2026-10-01 ', '9:05', 'Asia/Tokyo', '2026-10-01T00:05:00.000Z'],
    // 1:30 comes twice this night: the second one, as the database reads it.
    ['2026-11-01', '01:30', 'America/New_York', '2026-11-01T06:30:00.000Z'],
    // No such day, hour or form, and an hour that only this clock skips.
    ['2026-02-31', '09:00', 'America/New_York', 'starts_at'],
    ['2026-13-01', '09:00', 'America/New_York', 'starts_at'],
    ['2026-10-01', '24:00', 'America/New_York', 'starts_at'],
    ['10/01/2026', '09:00', 'America/New_York', 'starts_at'],
    ['2026-10-01', '9am', 'America/New_York', 'starts_at'],
    ['2026-10-01', ':30', 'America/New_York', 'starts_at'],
    ['2027-03-14', '02:30', 'America/New_York', 'starts_at'],
    ['2027-03-14', '02:30', 'America/Phoenix', '2027-03-14T09:30:00.000Z'],
  ])('reads %s %s on the clock of %s as %s', (startDate, startTime, zone, expected) => {
    const parsed = parseLearningWindowInput('schedule', { startDate, startTime, endDate: '', endTime: '' }, zone);
    expect(parsed.ok ? parsed.startsAt?.toISOString() : parsed.field).toBe(expected);
  });

});

describe('presentation', () => {
  it('maps every status onto the shared status ramp', () => {
    expect(['draft', 'published', 'scheduled', 'withdrawn'].map((status) => learningStatusState(status as LearningItem['status']))).toEqual(['queued', 'done', 'queued', 'done']);
  });

  it('formats server microsecond timestamps in the worker language', () => {
    expect(formatLearningMoment('2026-09-28T23:30:00.123456+00:00', 'en', 'America/Los_Angeles')).toBe('Sep 28, 2026, 4:30 PM PDT');
    expect(formatLearningMoment('2026-09-28T23:30:00.123456+00:00', 'es', 'America/Los_Angeles')).toBe('28 sept 2026, 4:30 p. m. PDT');
    expect(formatLearningMoment('not a time', 'es')).toBe('not a time');
  });

  it('reads a history snapshot title only when it is text', () => {
    expect(learningSnapshotTitle({ title: 'Showing up' })).toBe('Showing up');
    expect(learningSnapshotTitle({ title: 7 })).toBe('');
    expect(learningSnapshotTitle(null)).toBe('');
  });
});

describe('provenance for reviewers', () => {
  it('lists plain values only, bounded in count and length', () => {
    const long = 'é'.repeat(400);
    const entries = learningProvenanceEntries({ donor_path: 'lib/knowledge/seed.ts', recovery_note: long, donor_sha: null, nested: { a: 1 }, revision: 1, verified: false });
    expect(entries.map(([key]) => key)).toEqual(['donor_path', 'recovery_note', 'revision', 'verified']);
    expect(Array.from(entries[1]?.[1] ?? '').length).toBe(300);
    expect(learningProvenanceEntries(Object.fromEntries(Array.from({ length: 20 }, (_, index) => [`k${index}`, 'v'])))).toHaveLength(12);
    expect(learningProvenanceEntries(null)).toEqual([]);
  });
});
