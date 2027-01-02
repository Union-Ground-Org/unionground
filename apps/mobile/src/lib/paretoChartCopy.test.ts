import { describe, expect, it } from 'vitest';
import { paretoSentence } from '../../../../src/features/charts/chartCopy.js';
import { buildPareto, type ParetoFigures, type ParetoUse } from './chartKindsShared';
import { paretoSentenceText, formatConjunctionList } from './paretoChartCopy';

// BUG-UNIONGROUND-PHONE-ANALYTICS-CRASH-WHERE-INTL-LISTFORMAT-IS-MISSING-20261214:
// Hermes in the iPhone and Android builds does not provide Intl.ListFormat.
// Verify Pareto sentence formatting works with Intl.ListFormat absent and
// matches the website formatter's output across English, Spanish and all uses.

type WebsiteParetoSentence = (
  figures: ParetoFigures,
  options: { lang: 'en' | 'es'; use: ParetoUse },
) => string;

const websiteParetoSentence: WebsiteParetoSentence = paretoSentence;

function withoutIntlListFormat<T>(run: () => T): T {
  const descriptor = Object.getOwnPropertyDescriptor(Intl, 'ListFormat');
  Reflect.deleteProperty(Intl, 'ListFormat');
  try {
    return run();
  } finally {
    if (descriptor) Object.defineProperty(Intl, 'ListFormat', descriptor);
  }
}

const USES: readonly ParetoUse[] = ['grievances', 'intake', 'survey'];
const LANGUAGES: readonly ('en' | 'es')[] = ['en', 'es'];

const SCENARIOS: ReadonlyArray<{ name: string; figures: ParetoFigures }> = [
  {
    name: 'single leader without hidden categories',
    figures: buildPareto([
      { key: 'discipline', label: 'Discipline', value: 80 },
      { key: 'pay', label: 'Pay', value: 20 },
    ], { floor: 10 }),
  },
  {
    name: 'two leaders with hidden category',
    figures: buildPareto([
      { key: 'discipline', label: 'Discipline', value: 120 },
      { key: 'scheduling', label: 'Scheduling', value: 50 },
      { key: 'pay', label: 'Pay', value: 30 },
      { key: 'safety', label: 'Safety', value: 8 },
    ], { floor: 25 }),
  },
  {
    name: 'three leaders (Oxford comma in English, no comma before y in Spanish)',
    figures: buildPareto([
      { key: 'discipline', label: 'Discipline', value: 35 },
      { key: 'scheduling', label: 'Scheduling', value: 30 },
      { key: 'pay', label: 'Pay', value: 25 },
      { key: 'safety', label: 'Safety', value: 10 },
    ], { floor: 10 }),
  },
  {
    name: 'four leaders',
    figures: buildPareto([
      { key: 'discipline', label: 'Discipline', value: 26 },
      { key: 'scheduling', label: 'Scheduling', value: 24 },
      { key: 'pay', label: 'Pay', value: 20 },
      { key: 'safety', label: 'Safety', value: 15 },
      { key: 'leave', label: 'Leave', value: 15 },
    ], { floor: 10 }),
  },
  {
    name: 'Spanish e before i- initial word',
    figures: buildPareto([
      { key: 'horario', label: 'Horario', value: 50 },
      { key: 'igualdad', label: 'Igualdad', value: 40 },
      { key: 'salario', label: 'Salario', value: 10 },
    ], { floor: 10 }),
  },
  {
    name: 'Spanish e before hi- non-diphthong word (Higiene) in a three-item list',
    figures: buildPareto([
      { key: 'horario', label: 'Horario', value: 35 },
      { key: 'salario', label: 'Salario', value: 30 },
      { key: 'higiene', label: 'Higiene', value: 25 },
      { key: 'otros', label: 'Otros', value: 10 },
    ], { floor: 10 }),
  },
  {
    name: 'Spanish y before hi- diphthong word (Hielo)',
    figures: buildPareto([
      { key: 'horario', label: 'Horario', value: 50 },
      { key: 'hielo', label: 'Hielo', value: 40 },
      { key: 'otros', label: 'Otros', value: 10 },
    ], { floor: 10 }),
  },
  {
    name: 'Spanish y before hi- diphthong word (Hiato) and e before accented Í (Índices)',
    figures: buildPareto([
      { key: 'horario', label: 'Horario', value: 35 },
      { key: 'hiato', label: 'Hiato', value: 30 },
      { key: 'indices', label: 'Índices', value: 25 },
      { key: 'otros', label: 'Otros', value: 10 },
    ], { floor: 10 }),
  },
  {
    name: 'Spanish e before accented hí (hígado)',
    figures: buildPareto([
      { key: 'horario', label: 'Horario', value: 50 },
      { key: 'higado', label: 'hígado', value: 40 },
      { key: 'otros', label: 'Otros', value: 10 },
    ], { floor: 10 }),
  },
  {
    name: 'Spanish e before Inspección',
    figures: buildPareto([
      { key: 'salario', label: 'Salario', value: 50 },
      { key: 'inspeccion', label: 'Inspección', value: 40 },
      { key: 'otros', label: 'Otros', value: 10 },
    ], { floor: 10 }),
  },
];

describe('paretoSentenceText when Intl.ListFormat is missing (Hermes)', () => {
  it.each(LANGUAGES)('formats leaders without throwing when Intl.ListFormat is absent in %s', (language) => {
    const figures = SCENARIOS[1]!.figures;
    const expected = websiteParetoSentence(figures, { lang: language, use: 'grievances' });
    const actual = withoutIntlListFormat(() => paretoSentenceText(figures, language, 'grievances'));
    expect(actual).toBe(expected);
  });

  it('matches the website formatter for every Pareto use, language and leader shape without Intl.ListFormat', () => {
    const expectedEntries: Array<{ label: string; figures: ParetoFigures; language: 'en' | 'es'; use: ParetoUse; expected: string }> = [];
    for (const scenario of SCENARIOS) {
      for (const language of LANGUAGES) {
        for (const use of USES) {
          expectedEntries.push({
            label: `${scenario.name} (${language}, ${use})`,
            figures: scenario.figures,
            language,
            use,
            expected: websiteParetoSentence(scenario.figures, { lang: language, use }),
          });
        }
      }
    }

    withoutIntlListFormat(() => {
      for (const entry of expectedEntries) {
        expect(paretoSentenceText(entry.figures, entry.language, entry.use), entry.label).toBe(entry.expected);
      }
    });
  });

  it('returns an empty string when there are no leaders', () => {
    const empty = buildPareto([], { floor: 10 });
    withoutIntlListFormat(() => {
      for (const language of LANGUAGES) {
        expect(formatConjunctionList([], language)).toBe('');
        for (const use of USES) {
          expect(paretoSentenceText(empty, language, use)).toBe('');
        }
      }
    });
  });

  it('uses Intl.ListFormat when available and matches fallback output identically', () => {
    const samples: readonly (readonly string[])[] = [
      [],
      ['Discipline'],
      ['Discipline', 'Scheduling'],
      ['Discipline', 'Scheduling', 'Pay'],
      ['Horario', 'Igualdad'],
      ['Horario', 'Higiene'],
      ['Horario', 'Hielo'],
      ['Horario', 'Salario', 'Higiene'],
    ];
    for (const language of LANGUAGES) {
      for (const labels of samples) {
        const nativeOut = formatConjunctionList(labels, language);
        const fallbackOut = withoutIntlListFormat(() => formatConjunctionList(labels, language));
        expect(fallbackOut).toBe(nativeOut);
      }
    }
  });

  it('uses Spanish "e" before stressed Í and hí (NFC and NFD) and "y" before hia-/hie- in both formatters', () => {
    const cases: ReadonlyArray<[readonly string[], string]> = [
      [['Horario', 'Índices'], 'Horario e Índices'],
      [['Horario', 'I\u0301ndices'], 'Horario e I\u0301ndices'],
      [['Horario', 'índice'], 'Horario e índice'],
      [['Horario', 'hígado'], 'Horario e hígado'],
      [['Horario', 'Hígado'], 'Horario e Hígado'],
      [['Horario', 'hi\u0301gado'], 'Horario e hi\u0301gado'],
      [['Horario', 'Hiato', 'Índices'], 'Horario, Hiato e Índices'],
      [['Horario', 'Hiato'], 'Horario y Hiato'],
      [['Horario', 'Hielo'], 'Horario y Hielo'],
      [['Horario', 'Hierro'], 'Horario y Hierro'],
      [['Horario', 'hiático'], 'Horario y hiático'],
    ];
    for (const [labels, expected] of cases) {
      expect(formatConjunctionList(labels, 'es'), labels.join('/')).toBe(expected);
      expect(withoutIntlListFormat(() => formatConjunctionList(labels, 'es')), labels.join('/')).toBe(expected);
      const figures = buildPareto([
        ...labels.map((label, idx) => ({ key: `k${idx}`, label, value: 40 - idx })),
        { key: 'otros', label: 'Otros', value: 10 },
      ], { floor: 10 });
      const web = websiteParetoSentence(figures, { lang: 'es', use: 'grievances' });
      expect(web, `web ${labels.join('/')}`).toContain(expected);
      expect(paretoSentenceText(figures, 'es', 'grievances'), `mobile ${labels.join('/')}`).toBe(web);
      expect(withoutIntlListFormat(() => paretoSentenceText(figures, 'es', 'grievances')), `hermes ${labels.join('/')}`).toBe(web);
    }
  });
});
