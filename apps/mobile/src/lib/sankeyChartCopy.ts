import { nativeUiText, type NativeLanguage } from './nativeUiCopy';
import type { SankeyModel } from './sankeyShared';

// The Sankey chart's words on the phone (#13244). They are app-owned native
// copy (English source text, Spanish in nativeUiSpanish), so the phone reaches
// none of the website's catalogue bytes; the website's words for the same
// chart live in src/lib/i18n/sankeyChart.js.

export type SankeyCopy = {
  title: string; kind: string; chartType: string; kinds: { table: string; sankey: string }; empty: string;
  hiddenReason: (floor: number) => string;
  allHidden: (floor: number) => string;
  /** Tooling ledger 1573: the whole chart is held back so no flow can be worked out. */
  withheld: (floor: number) => string;
  flow: (from: string, to: string) => string;
};

export function sankeyChartCopy(language: NativeLanguage): SankeyCopy {
  const t = nativeUiText(language);
  return {
    title: t('Where the issues under each topic stand'),
    kind: t('Sankey chart'),
    chartType: t('Chart type'),
    kinds: { table: t('Table'), sankey: t('Sankey') },
    empty: t('Nothing to show yet.'),
    hiddenReason: (floor) => t('Hidden: this flow has fewer than {floor}, to protect a small group.', { floor }),
    allHidden: (floor) => t('Every flow has fewer than {floor}, so each is hidden to protect a small group.', { floor }),
    withheld: (floor) => t('This chart is hidden: a group has fewer than {floor}, and showing the others would let its number be worked out from the totals.', { floor }),
    flow: (from, to) => t('{from} to {to}', { from, to }),
  };
}

/** The chart's spoken summary: how many flows between how many groups, and the largest. */
export function sankeySummaryText(model: SankeyModel, language: NativeLanguage): string {
  const t = nativeUiText(language);
  const number = new Intl.NumberFormat(language);
  const groups = (count: number) => (count === 1 ? t('1 group') : t('{count} groups', { count }));
  const summary = t('{flows} from {from} to {to}.', {
    flows: model.links.length === 1 ? t('1 flow') : t('{count} flows', { count: model.links.length }),
    from: groups(model.sources.length),
    to: groups(model.targets.length),
  });
  const largest = [...model.links].sort((a, b) => b.value - a.value)[0];
  return largest
    ? `${summary} ${t('Largest: {from} to {to}, {value}.', { from: largest.from, to: largest.to, value: number.format(largest.value) })}`
    : summary;
}

/** A case status token (member_cases allows these two) in the reader's language, or the token as stored. */
export function caseStatusText(token: string, language: NativeLanguage): string {
  const t = nativeUiText(language);
  return token === 'active' ? t('Active') : token === 'resolved' ? t('Resolved') : token;
}
