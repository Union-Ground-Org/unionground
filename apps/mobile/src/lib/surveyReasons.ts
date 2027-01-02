import { buildPareto, paretoFloor, type ParetoFigures } from './chartKindsShared';

// #13175: a survey's reasons (a "select all that apply" or "select up to 3"
// question) as Pareto figures. The floor applies to the whole survey.
// Keep the legacy treatment for servers that still withhold counts.
export function surveyReasonsPareto(question: { type: string; withheld: boolean; options: { value: string | number | boolean; count: number | null }[] }, minimum: number): ParetoFigures | null {
  if (question.type !== 'checkbox' || question.withheld || question.options.length < 2) return null;
  const floor = question.options.some(({ count }) => count === null) ? paretoFloor({ floor: minimum }) : 1;
  return buildPareto(question.options.map(({ value, count }) => ({ key: String(value), label: String(value), value: count })), { floor });
}
