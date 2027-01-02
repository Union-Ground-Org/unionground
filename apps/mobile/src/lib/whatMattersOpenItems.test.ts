// BUG-UG-PULSE-THIS-WEEK-CAUGHT-UP-WITH-OPEN-ITEMS-20261103: native
// Home and Pulse rank open surveys and unread notices through the shared web
// module, so neither says caught up while one is waiting.
import { describe, expect, it, vi } from 'vitest';

import { whatMattersCopy } from './whatMattersCopy';
import { rankWhatMattersNow, surveysToAnswer, whatMattersSurveys } from './whatMattersShared';
import { writeSpanishDatesAsAnIphone } from '../testing/iphoneSpanishDates';

const now = new Date(2026, 10, 3, 2, 12);
const at = (offsetDays: number) => new Date(now.getTime() + offsetDays * 86_400_000).toISOString();
const base = { cases: [], ballots: [], events: [], now };
const survey = { id: 's1', title: 'Seasonal check-in', closesAt: at(4), answered: false };
const notice = { id: 'n1', title: 'Crew meeting moved', unread: true };
const caughtUp = 'Nothing needs your attention right now.';

describe('native caught-up decision', () => {
  it.each<{ language: 'en' | 'es'; expected: RegExp }>([
    { language: 'en', expected: /^Closes Nov 13$/u },
    { language: 'es', expected: /^Cierra el 13 nov$/u },
  ])('puts the vote close day on the group calendar in $language', ({ language, expected }) => {
    vi.stubEnv('TZ', 'America/Los_Angeles');
    writeSpanishDatesAsAnIphone(); // Record 15653
    try {
      const item = rankWhatMattersNow({
        ...base, ballots: [{ id: 'b1', title: 'Shift vote', closesAt: '2026-11-13T05:30:00Z', closed: false, voted: false }],
      });
      expect(whatMattersCopy(item, language).meta).toMatch(expected);
    } finally {
      vi.restoreAllMocks();
      vi.unstubAllEnvs();
    }
  });

  it('names an open survey and routes it to the surveys', () => {
    const item = rankWhatMattersNow({ ...base, surveys: [survey] });
    expect(item.kind).toBe('open_survey');
    const copy = whatMattersCopy(item);
    expect(copy).toMatchObject({ reason: 'A survey is waiting for your answer', line: 'Seasonal check-in', action: 'Answer the survey', href: '/feature/voting' });
    expect(copy.meta).toMatch(/^Closes Nov \d+$/);
    expect(whatMattersCopy(rankWhatMattersNow({ ...base, surveys: [{ ...survey, closesAt: null }] })).meta).toBeNull();
  });

  it('names unread notices and routes them to Messages', () => {
    expect(whatMattersCopy(rankWhatMattersNow({ ...base, notices: [notice] }))).toEqual({
      reason: 'You have an unread notice among your latest twenty', line: 'Crew meeting moved', meta: null, action: 'Open notices', href: '/messages',
    });
    expect(whatMattersCopy(rankWhatMattersNow({ ...base, notices: [notice, { id: 'n2', title: 'Older', unread: true }] })).reason).toBe('You have 2 unread notices among your latest twenty');
  });

  it('puts the survey first when both wait, and is caught up only when neither does', () => {
    expect(rankWhatMattersNow({ ...base, surveys: [survey], notices: [notice] }).kind).toBe('open_survey');
    expect(whatMattersCopy(rankWhatMattersNow(base)).line).toBe(caughtUp);
    const neither = rankWhatMattersNow({ ...base, surveys: [{ ...survey, answered: true }, { ...survey, id: 's2', closesAt: at(-3) }], notices: [{ ...notice, unread: false }] });
    expect(whatMattersCopy(neither).line).toBe(caughtUp);
  });

  it('never lists a survey past its answer deadline as one to answer', () => {
    const past = { id: 'past', title: 'Seasonal check-in before October 31', closesAt: '2026-10-31T23:59:00-04:00', answered: false };
    expect(surveysToAnswer([past, survey], now)).toEqual([survey]);
  });

  // #11607: the case step in the meta line is loaded content; an app-known
  // stage follows the language on screen, an organization-authored step name
  // stays exactly as written, and switching back restores the stored text.
  it.each([
    ['Step 2', 'Paso 2'],
    ['Arbitration', 'Arbitraje'],
    ['Regional review', 'Regional review'],
  ])('names the stored issue step %s in the language on screen', (step, spanishStep) => {
    const item = { kind: 'case_in_progress', urgency: 'info', case: { id: 'c1', reference: 'C-101', title: 'Pay dispute', step }, deadline: null, action: { kind: 'open_case', caseId: 'c1' } } satisfies Parameters<typeof whatMattersCopy>[0];
    expect(whatMattersCopy(item, 'en').meta).toBe(step);
    expect(whatMattersCopy(item, 'es').meta).toBe(spanishStep);
    expect(whatMattersCopy(item, 'en').meta).toBe(step);
    expect(item.case.step).toBe(step);
  });

  // #14724: with the case title first and no title or reference, Home names
  // the case to the member in tú ("Tu caso"), never usted ("Su caso").
  it('names an untitled issue "Your issue" / "Tu caso" when the title leads', () => {
    const item = { kind: 'case_in_progress', urgency: 'info', case: { id: 'c1', reference: null, title: '  ', step: null }, deadline: null, action: { kind: 'open_case', caseId: 'c1' } } satisfies Parameters<typeof whatMattersCopy>[0];
    expect(whatMattersCopy(item, 'en', { caseTitleFirst: true }).line).toBe('Your issue');
    expect(whatMattersCopy(item, 'es', { caseTitleFirst: true }).line).toBe('Tu asunto');
  });

  it('reads surveys from the engagement snapshot, a submitted session as answered', () => {
    expect(whatMattersSurveys({ surveys: [
      { id: 's1', title: 'Open', closesAt: '2026-11-07T00:00:00Z', session: null },
      { id: 's2', title: 'Draft', session: { id: 'x', status: 'in_progress' } },
      { id: 's3', title: 'Sent', session: { id: 'y', status: 'submitted' } },
    ] })).toEqual([
      { id: 's1', title: 'Open', closesAt: '2026-11-07T00:00:00Z', answered: false },
      { id: 's2', title: 'Draft', closesAt: null, answered: false },
      { id: 's3', title: 'Sent', closesAt: null, answered: true },
    ]);
    expect(whatMattersSurveys(null)).toEqual([]);
  });
});
