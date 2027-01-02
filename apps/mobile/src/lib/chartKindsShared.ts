// Typed seam over the shared chart kinds (#13175): the website and the phone
// apps draw the Pareto chart from the same figures. The phone's words are its
// own (paretoChartCopy.ts), so it reaches none of the website's catalogue bytes.
import * as pareto from '../../../../src/features/charts/pareto.js';

export type ParetoBar = { key: string; label: string; value: number; share: number; cumulative: number };
export type ParetoFigures = {
  floor: number;
  /** #13710: the whole chart is held back so no small group can be worked out. */
  withheld?: boolean;
  total: number;
  bars: ParetoBar[];
  hidden: { key: string; label: string }[];
  leaders: { count: number; share: number; labels: string[] } | null;
};
export type ParetoUse = 'grievances' | 'intake' | 'survey';
export type ParetoRow = { key?: string; label: string; value: number | null };

export const PARETO_FLOOR: number = pareto.PARETO_FLOOR;
export const PARETO_MEMBER_FLOOR: number = pareto.PARETO_MEMBER_FLOOR;
export const buildPareto: (rows: ParetoRow[], options?: { floor?: number; withholdSmallGroups?: boolean }) => ParetoFigures = pareto.buildPareto;
export const paretoHeights: (figures: Pick<ParetoFigures, 'total' | 'bars'>) => { bar: number; line: number }[] = pareto.paretoHeights;
export const paretoFloor: (options?: { audience?: string; floor?: number | null }) => number = pareto.paretoFloor;
