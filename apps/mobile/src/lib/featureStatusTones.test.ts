import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import {
  AGREEMENT_STATUS_TONES,
  COACHING_ATTENTION_TONES,
  CONNECTION_STATUS_TONES,
  JOB_HEALTH_TONES,
  STEWARD_DESK_STATUS_TONES,
  ballotStatusTone,
  caseStageTone,
  jobsNeedingAttentionFirst,
  toneFrom,
} from './featureStatusTones';

// Record #12808: open, closed and voted ballots; working and broken
// connections; draft, requested and active agreements each look different.
describe('feature status tones', () => {
  it('tells open, closed and voted votes apart', () => {
    expect(ballotStatusTone({ voted: true, closed: false, canVote: true })).toBe('ok');
    expect(ballotStatusTone({ voted: false, closed: true, canVote: false })).toBe('neutral');
    expect(ballotStatusTone({ voted: false, closed: false, canVote: true })).toBe('info');
    expect(ballotStatusTone({ voted: false, closed: false, canVote: false })).toBe('neutral');
  });

  it('tells a broken connection from a working or unset one', () => {
    expect(['unset', 'configuring', 'active', 'error', 'disabled'].map((key) => toneFrom(CONNECTION_STATUS_TONES, key)))
      // Needs attention is owed, amber, never red.
      .toEqual(['neutral', 'info', 'ok', 'due', 'neutral']);
  });

  it('tells draft, requested and active agreements apart', () => {
    expect(['draft', 'requested', 'accepted', 'active', 'declined', 'closed', 'other'].map((key) => toneFrom(AGREEMENT_STATUS_TONES, key)))
      .toEqual(['neutral', 'due', 'info', 'ok', 'neutral', 'neutral', 'neutral']);
  });

  it('flags a stale or failed background job and lists it first', () => {
    expect(['healthy', 'running', 'skipped', 'stale', 'failing', 'acknowledged', 'other'].map((key) => toneFrom(JOB_HEALTH_TONES, key)))
      .toEqual(['ok', 'info', 'neutral', 'due', 'danger', 'neutral', 'neutral']);
    const jobs = [{ name: 'a', health: 'healthy' }, { name: 'b', health: 'stale' }, { name: 'c', health: 'running' }, { name: 'd', health: 'failing' }];
    expect(jobsNeedingAttentionFirst(jobs).map((job) => job.name)).toEqual(['b', 'd', 'a', 'c']);
  });

  it('tells a waiting committee member ask from one in hand or closed', () => {
    expect(['requested', 'acknowledged', 'closed', 'submitted', 'in_review', 'active', 'resolved', 'other'].map((key) => toneFrom(STEWARD_DESK_STATUS_TONES, key)))
      // In review is the steward's to finish: amber.
      .toEqual(['due', 'info', 'neutral', 'due', 'due', 'info', 'ok', 'neutral']);
  });

  it('tells coaching attention levels apart without turning urgent red', () => {
    expect(['watch', 'support', 'urgent', 'resolved', 'other'].map((key) => toneFrom(COACHING_ATTENTION_TONES, key)))
      .toEqual(['neutral', 'info', 'due', 'ok', 'neutral']);
  });

  it('shows a resolved issue green, an otherwise ended issue grey and a live stage as info', () => {
    expect(caseStageTone({ status: 'resolved', step: 'Step 2' })).toBe('ok');
    expect(caseStageTone({ status: 'closed', step: 'Step 2' })).toBe('neutral');
    expect(caseStageTone({ status: 'open', step: 'Closed' })).toBe('neutral');
    expect(caseStageTone({ status: 'open', step: 'Intake and investigation' })).toBe('info');
  });
});

// Standards 2.8: one state-to-tone table. Two screens name
// their pill's tone inline; read them from their source.
describe('the state-to-tone table on screens that name a tone inline', () => {
  const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8');

  it('draws Taking bookings green and Paused amber on One-on-one hours', () => {
    expect(read('../features/AppointmentHoursCard.tsx')).toContain("tone={saved.accepting === false ? 'due' : 'ok'}");
  });

  it('draws the Operations audit panel Ready green', () => {
    expect(read('../features/mi1/OperationsHealthScreen.tsx')).toContain("tone={panel === 'ready' ? 'ok' : undefined}");
  });
});
