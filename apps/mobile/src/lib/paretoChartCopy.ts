import { nativeUiText, type NativeLanguage } from './nativeUiCopy';
import type { ParetoFigures, ParetoUse } from './chartKindsShared';

// The Pareto chart's words on the phone (#13175). They are app-owned native
// copy (English source text, Spanish in nativeUiSpanish), so the phone reaches
// none of the website's catalogue bytes; the website's words for the same
// chart live in src/lib/i18n/paretoChart.js. The phone draws grievances by
// issue, survey reasons and, on the chapter desk's Be heard, reports by type
// (#13433).

export type ParetoCopy = {
  title: string; kind: string; showTable: string; showChart: string; count: string; share: string; cumulative: string; empty: string;
  loading: string; error: string; retry: string;
  whole: string; wholeShown: string; scale: string; scaleShown: string;
  shareOf: (share: number) => string;
  soFar: (share: string) => string;
  hiddenReason: (floor: number) => string;
  allHidden: (floor: number) => string;
  withheld: (floor: number) => string;
  categories: (count: number) => string;
};

export function paretoChartCopy(language: NativeLanguage, use: ParetoUse): ParetoCopy {
  const t = nativeUiText(language);
  const survey = use === 'survey';
  const intake = use === 'intake';
  return {
    title: survey ? t('Answers, most chosen first') : intake ? t('Reports by type') : t('Issues by topic'),
    kind: t('Pareto chart'),
    showTable: t('Show as a table'),
    showChart: t('Show as a chart'),
    count: t('Count'),
    share: t('Share of total'),
    cumulative: t('Running share'),
    empty: t('Nothing to count yet.'),
    loading: t('Loading the chart'),
    error: t('This chart could not be loaded.'),
    retry: t('Try again'),
    whole: survey ? t('answers') : intake ? t('reports') : t('issues'),
    wholeShown: survey ? t('the answers shown') : intake ? t('the reports shown') : t('the issues shown'),
    soFar: (share) => t('{share} so far', { share }),
    scale: t('Bars show each category’s share. The line adds them up.'),
    scaleShown: t('Bars show each category’s share of the ones shown. The line adds them up.'),
    // A real count never reads 0%.
    shareOf: (share) => (share === 0 ? t('under {share}', { share: formatShareText(1, language) }) : formatShareText(share, language)),
    hiddenReason: (floor) => t('Hidden: fewer than {floor}, to protect a small group.', { floor }),
    allHidden: (floor) => t('Every category has fewer than {floor}, so each is hidden to protect a small group.', { floor }),
    withheld: (floor) => t('This chart is hidden: a group has fewer than {floor}, and showing the others would let its number be worked out from the totals.', { floor }),
    categories: (count) => (count === 1 ? t('1 category') : t('{count} categories', { count })),
  };
}

/** A whole percent in the reader's language ("85%", "85 %"). */
export function formatShareText(share: number, language: NativeLanguage): string {
  return new Intl.NumberFormat(language, { style: 'percent', maximumFractionDigits: 0 }).format(share / 100);
}

// Spanish conjunction: "e" before the /i/ sound (i-, í-, hi-, hí-, NFC or NFD),
// except the rising diphthongs hia-/hiá-/hie-/hié- (e.g. "hiato", "hielo",
// "hierro", "hiático"). ICU's Intl.ListFormat('es') misses stressed Í/í and
// hí/Hí, so both the website (src/features/charts/chartCopy.js) and phone
// formatters apply this rule directly.
const SPANISH_E_BEFORE = /^(?:[ií]|h(?:í|i(?![aáeé])))/iu;

// Hermes ships Intl.NumberFormat, Intl.DateTimeFormat and Intl.Collator, not
// Intl.ListFormat. Match src/features/charts/chartCopy.js when the constructor
// is absent on a phone, and keep Spanish stressed Í/hí parity on both platforms.
function formatConjunctionListFallback(labels: readonly string[], language: NativeLanguage): string {
  if (labels.length === 0) return '';
  if (labels.length === 1) return labels[0]!;
  const last = labels[labels.length - 1]!;
  if (language === 'es') {
    const conjunction = SPANISH_E_BEFORE.test(last.trimStart().normalize('NFC')) ? ' e ' : ' y ';
    if (labels.length === 2) return `${labels[0]!}${conjunction}${last}`;
    return `${labels.slice(0, -1).join(', ')}${conjunction}${last}`;
  }
  if (labels.length === 2) return `${labels[0]!} and ${last}`;
  return `${labels.slice(0, -1).join(', ')}, and ${last}`;
}

export function formatConjunctionList(labels: readonly string[], language: NativeLanguage): string {
  if (language === 'es') return formatConjunctionListFallback(labels, language);
  const ListFormat = typeof Intl !== 'undefined' ? Intl.ListFormat : undefined;
  if (typeof ListFormat === 'function') {
    return new ListFormat(language, { style: 'long', type: 'conjunction' }).format(labels);
  }
  return formatConjunctionListFallback(labels, language);
}

/** The one plain sentence under the chart naming the few categories that make up most of the total. */
export function paretoSentenceText(figures: ParetoFigures, language: NativeLanguage, use: ParetoUse): string {
  if (!figures.leaders) return '';
  const t = nativeUiText(language);
  const copy = paretoChartCopy(language, use);
  const names = formatConjunctionList(figures.leaders.labels, language);
  const values = { names, share: formatShareText(figures.leaders.share, language), whole: figures.hidden.length ? copy.wholeShown : copy.whole };
  return figures.leaders.count === 1 ? t('{names} makes up {share} of {whole}.', values) : t('{names} make up {share} of {whole}.', values);
}
