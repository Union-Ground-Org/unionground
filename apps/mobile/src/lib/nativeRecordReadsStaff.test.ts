// REQ-UNIONGROUND-LANGUAGES-ARE-A-PAIR-NOT-A-LIST-20261122, phone reads of
// localized records, slice 2: steward desk form names and reward cosmetics
// take the reader's language from the shared list (src/lib/languages.js)
// through the website's rule (src/lib/bilingualContent.js). English and
// Spanish read as before; blank or spaces-only Spanish falls back. The stub
// third language exists only inside this test.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { stewardFormName } from '../features/stewardRowActionNames';
import { loadMobileChapterSurveys } from '../services/chapterSurveys';
import { liveBallotSearchRowsFrom } from '../services/memberSearch';
import { stubSessionWriter } from '../testing/stubSessionWriter';

// The survey and search readers are tested without the phone's Supabase
// client, which loads React Native.
vi.mock('../services/supabase', () => ({ getSupabaseClient: () => ({}), createCapturedSessionRpcClient: () => ({}) }));
vi.mock('../services/privateFileAccess', () => ({ privateFileApiOrigin: () => '' }));
import * as realLanguages from '../../../../src/lib/languages.js';

afterEach(() => {
  vi.doUnmock('../../../../src/lib/languages.js');
  vi.resetModules();
});


describe('committee member desk form names', () => {
  it('keep English and Spanish as before', () => {
    expect(stewardFormName('Overtime request', 'Solicitud de horas extra', 'en', false)).toBe('Overtime request');
    expect(stewardFormName('Overtime request', 'Solicitud de horas extra', 'es', false)).toBe('Solicitud de horas extra');
    expect(stewardFormName('Overtime request', undefined, 'es', false)).toBe('Overtime request');
  });

  it('do not show a Spanish name of only spaces', () => {
    expect(stewardFormName('Overtime request', '   ', 'es', false)).toBe('Overtime request');
  });

  it('never give a further shipped language the Spanish name', async () => {
    vi.resetModules();
    // A plain namespace import keeps Semgrep's TypeScript parser able to read this file.
    vi.doMock('../../../../src/lib/languages.js', () => {
      const languages = Object.freeze([...realLanguages.SHIPPED_LANGUAGES, 'xx']);
      return { ...realLanguages, SHIPPED_LANGUAGES: languages, isShippedLanguage: (code: unknown) => realLanguages.isShippedLanguage(code, languages) };
    });
    const names = await import('../features/stewardRowActionNames');
    expect(names.stewardFormName('Overtime request', 'Solicitud de horas extra', 'xx' as never, false)).toBe('Overtime request');
  });
});

describe('campaign surveys', () => {
  const survey = {
    id: 'meeting-time', title: 'Which meeting time works?', title_es: '   ', body: 'Choose a time.', body_es: '',
    closes_at: '2099-04-15T00:00:00Z', active: true, campaign_state: 'open', closed_at: null, chapter_id: null,
    member_survey_options: [{ id: 'morning', label: 'Morning', label_es: ' ', order_index: 1 }, { id: 'evening', label: 'Evening', label_es: 'Por la tarde', order_index: 2 }],
    member_survey_responses: [],
  };
  type Query = { select: () => Query; eq: () => Query; order: () => Query; range: () => Query; returns: () => Promise<{ data: unknown[]; error: null }> };
  const query: Query = { select: () => query, eq: () => query, order: () => query, range: () => query, returns: async () => ({ data: [survey], error: null }) };
  const writer = stubSessionWriter(() => ({ from: () => query }), 'member');

  it('show a Spanish reader the English where the Spanish is blank or only spaces, and keep each choice id', async () => {
    const [loaded] = await loadMobileChapterSurveys(writer, 'es');
    expect([loaded?.title, loaded?.description]).toEqual(['Which meeting time works?', 'Choose a time.']);
    const options = (loaded?.questions[0]?.options ?? []) as { value: string; label: string }[];
    expect(options.map((option) => [option.value, option.label])).toEqual([['morning', 'Morning'], ['evening', 'Por la tarde']]);
  });
});

describe('Search vote rows', () => {
  it('keep no Spanish search title made only of spaces', () => {
    const [row] = liveBallotSearchRowsFrom([{ id: 'b1', title: 'Ratify the contract', titleEs: '   ', closesAt: '2099-04-15T00:00:00Z', closed: false }]);
    expect(row?.ballot).toEqual({ closesAtMs: Date.parse('2099-04-15T00:00:00Z'), closed: false });
  });
});

