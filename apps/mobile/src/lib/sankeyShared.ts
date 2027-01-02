// Typed seam over the shared Sankey chart (#13244): the website and the phone
// apps draw it from the same figures and layout. The phone's words are its own
// (sankeyChartCopy.ts), so it reaches none of the website's catalogue bytes.
import * as sankey from '../../../../src/features/charts/sankey.js';

export type SankeyFlow = { from: string; to: string; value: number | null };
export type SankeyNode = { label: string; value: number };
export type SankeyLink = { from: string; to: string; value: number; source: number; target: number };
export type SankeyModel = { floor: number; /** Tooling ledger 1573: the whole chart is held back so no flow can be worked out. */ withheld: boolean; total: number; sources: SankeyNode[]; targets: SankeyNode[]; links: SankeyLink[]; hidden: { from: string; to: string }[] };
export type PlacedNode = SankeyNode & { y0: number; y1: number };
export type PlacedLink = SankeyLink & { sy0: number; sy1: number; ty0: number; ty1: number };
export type SankeyLayout = { height: number; sources: PlacedNode[]; targets: PlacedNode[]; links: PlacedLink[] };

export const buildSankey: (flows: SankeyFlow[], options?: { floor?: number; withholdSmallFlows?: boolean }) => SankeyModel = sankey.buildSankey;
export const sankeyFits: (flows: { from?: string; to?: string }[] | null | undefined) => boolean = sankey.sankeyFits;
export const sankeyFloor: (options?: { audience?: string; floor?: number | null }) => number = sankey.sankeyFloor;
export const layoutSankey: (model: SankeyModel, options?: { height?: number; gap?: number }) => SankeyLayout = sankey.layoutSankey;
export const sankeyRibbon: (link: PlacedLink, x0: number, x1: number) => string = sankey.sankeyRibbon;
