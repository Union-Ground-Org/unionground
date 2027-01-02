import { chartComparison, pulseGoalMeasure, pulseGoals, pulseRowName, type PulseCard } from './pulseCatalog';
import type { NativeLanguage, NativeUiText } from './nativeUiCopy';
import type { OrganizationRegionalFormats } from './organizationRegionalFormats';
import { pulseActivityWords } from './pulseWeeklyActivity';

// REQ-UNIONGROUND-PULSE-CHARTING-REMAINING-20261218 (#14614): what a screen
// reader says for Pulse charts, checked with TalkBack itself.

/** Joins sentences for a screen reader, whether or not each ends in a full stop. */
export function spokenSentences(...parts: (string | null | undefined | false)[]): string {
  const said = parts.flatMap((part) => (part && part.trim() ? [part.trim()] : []));
  return said.map((part, index) => (index < said.length - 1 ? part.replace(/\.+$/u, '') : part)).join('. ');
}

const CARD_ROWS = 4;

// A card is one button. On an iPhone nothing inside a button is reached on its
// own, so its value says the figures it draws, or that they did not load. A long
// list says its first rows and how many more the opened chart holds.
export function spokenCardFigures(card: PulseCard, language: NativeLanguage, t: NativeUiText, catalogLabel: (label: string) => string, formats?: OrganizationRegionalFormats | null): string {
  if (card.unavailable) return card.message ?? t('These figures could not be loaded. Refresh to try again.');
  if (card.activityWeek) {
    const { total, busiest } = pulseActivityWords(card.activityWeek, language, formats);
    return spokenSentences(total, busiest, card.message);
  }
  const compared = chartComparison(card.rows, card.trend, card.comparison);
  const marks = card.trend && card.trend.marks.length === card.rows.length ? card.trend.marks : null;
  const goals = card.goals ? pulseGoals(card.rows) : null;
  const lines = goals ? goals.map((goal) => {
    const detail = t('{value} {measure} · {targetMeasure} {target}', { value: goal.value, measure: pulseGoalMeasure(goal.measure, language), targetMeasure: pulseGoalMeasure(goal.targetMeasure, language), target: goal.target });
    return goal.subject ? `${goal.subject}: ${detail}` : detail;
  }) : card.rows.map((row, index) => `${marks ? marks[index]!.spoken : pulseRowName(row, catalogLabel)}: ${row.hidden ? t('Hidden') : row.words !== undefined ? row.words : compared ? `${compared.series} ${row.value}, ${compared.label} ${compared.values[index]}` : row.value}`);
  // A run of periods is read from its newest one, as its headline is.
  const said = marks ? lines.slice(-1) : lines.slice(0, CARD_ROWS), more = marks ? 0 : lines.length - said.length;
  return spokenSentences(...said, more > 0 && t('{count} more in the chart', { count: more }),
    card.waiting && card.rows.length > 0 && `${card.waiting.value} ${catalogLabel(card.waiting.words)}, ${t('Waiting on you')}`, card.message);
}
