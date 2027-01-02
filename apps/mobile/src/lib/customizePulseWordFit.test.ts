// #14614: at the largest text on an iPhone, the Customize your Pulse sheet
// broke Spanish words in two ("Usar esta configuració/n", "Personaliz/a tu
// Pulso", "predetermina/dos"). Its headings, lines, notices and buttons take
// the app's word fit (#6929, #14316), which grows the text only while its
// longest word fits the line. This reads the syntax tree, so a reformat does
// not break it; a line added to the sheet without fitWords does. The fit
// itself is measured in src/components/useWordFit.test.ts.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as ts from 'typescript';
import { describe, expect, it } from 'vitest';

const TEXTS = new Set(['Heading', 'Body', 'Notice', 'Button']);
// The functions that draw the sheet, with the least number of texts each holds.
const SHEET: [string, number][] = [['CustomizeContent', 11], ['LayoutSharing', 11], ['LayoutNotices', 4]];

// Every shared text element inside the named function, and whether it fits its words.
// Without a name, the whole file.
function texts(file: string, name: string | null, wanted: ReadonlySet<string> = TEXTS): { at: string; fitWords: boolean }[] {
  const path = fileURLToPath(new URL(`../features/${file}`, import.meta.url));
  const source = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const owner = name === null ? source : source.statements.find((node): node is ts.FunctionDeclaration => ts.isFunctionDeclaration(node) && node.name?.text === name);
  if (!owner) throw new Error(`${file} has no function ${name}`);
  const found: { at: string; fitWords: boolean }[] = [];
  const visit = (node: ts.Node) => {
    if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && wanted.has(node.tagName.getText(source))) {
      found.push({
        at: `${file}:${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1}`,
        fitWords: node.attributes.properties.some((attribute) => ts.isJsxAttribute(attribute) && attribute.name.getText(source) === 'fitWords'),
      });
    }
    ts.forEachChild(node, visit);
  };
  visit(owner);
  return found;
}

describe('the Customize your Pulse sheet keeps its longest words whole at large text sizes', () => {
  it.each(SHEET)('fits every line and button of %s', (name, atLeast) => {
    const found = texts('LeadershipPulseScreen.tsx', name);
    expect(found.length).toBeGreaterThanOrEqual(atLeast);
    expect(found.filter((text) => !text.fitWords).map((text) => text.at)).toEqual([]);
  });

  it('fits the title of the sheet that holds it', () => {
    const titles = texts('SavedPulseCharts.tsx', 'SheetPage', new Set(['Heading']));
    expect(titles.map((title) => title.fitWords)).toEqual([true]);
    // It carries a chart's own name, so it takes the lines it needs and is never cut at a page title's two.
    expect(readFileSync(fileURLToPath(new URL('../features/SavedPulseCharts.tsx', import.meta.url)), 'utf8')).toContain('<Heading fitWords whole>{title}</Heading>');
    // The same for a card opened from Pulse: "Asistencia a reuniones p…" on an iPhone Pro Max (#14614).
    expect(readFileSync(fileURLToPath(new URL('../components/PulseCatalog.tsx', import.meta.url)), 'utf8')).toMatch(/function ExpandedCard[\s\S]*<Heading fitWords whole>\{card\.title\}<\/Heading>/);
  });
});

// #14614: the chart, inspect, compare, notes, edit and Share screens carry names people type (a chart, a meeting, a
// workplace, a conversation) and long Spanish words, in the same card and buttons.
describe('the saved chart screens keep their longest words whole at large text sizes', () => {
  it.each<[string, number]>([
    ['SavedPulseCharts.tsx', 70], ['ChartMonthDetail.tsx', 15], ['SavedChartRecovery.tsx', 2],
    ['../components/SavedChartGraphic.tsx', 5], ['../components/PulseMonthComparison.tsx', 12], ['../components/PulseChartSuggestion.tsx', 2],
  ])('fits every line and button of %s', (file, atLeast) => {
    const found = texts(file, null, new Set(['Heading', 'Body', 'Button', 'StateMessage']));
    expect(found.length).toBeGreaterThanOrEqual(atLeast);
    expect(found.filter((text) => !text.fitWords).map((text) => text.at)).toEqual([]);
  });

  it('draws the readout, the value rows and the choices as fitted text', () => {
    expect(texts('../components/SavedChartGraphic.tsx', null, new Set(['FittedText']))).toHaveLength(2);
    expect(texts('SavedPulseCharts.tsx', 'Choices', new Set(['FittedText']))).toHaveLength(1);
    expect(texts('SavedPulseCharts.tsx', null, new Set(['Text']))).toEqual([]);
  });
});
