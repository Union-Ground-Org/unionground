import {
  BOTTOM, infoString, MARGIN, pageLabels, pdfString, plainLines, TOP, utf16Hex, winAnsiCovers, writePages,
} from "../../lib/pdfPages.js";

// Letter pages with repeating provenance and column headers. Keep counts as
// selectable text even when an authored meeting name needs a glyph fallback.
export function pulseHandoutBytes(report) {
  const labels = pageLabels[report.lang];
  const pages = [];
  let actualText = false;
  function text(value, size, bold, x, y) {
    // fixed-zone: ET is the PDF end-text operator.
    const command = `BT /${bold ? "F2" : "F1"} ${size} Tf ${x} ${y} Td (${pdfString(value)}) Tj ET`;
    if ([...value].every((char) => winAnsiCovers(char.codePointAt(0)))) return command;
    actualText = true;
    return `/Span << /ActualText <FEFF${utf16Hex(value)}> >> BDC ${command} EMC`;
  }

  const header = [];
  let top = TOP;
  for (const [value, size, bold] of [
    [report.heading, 11, true], [report.title, 19, true], [report.detail, 12, true],
    [report.scope, 11], [report.source, 11],
  ]) {
    for (const line of plainLines(value, size)) {
      header.push(text(line, size, bold, MARGIN, top));
      top -= size + 4;
    }
    top -= 5;
  }
  top -= 10;
  if (top < BOTTOM + 60) throw new Error("Chart heading too long.");
  const countX = 440;
  header.push(text(report.labelHeader, 11, true, MARGIN, top), text(report.valueHeader, 11, true, countX, top),
    `48 ${top - 8} m 564 ${top - 8} l S`);
  let y = 0;
  for (const row of report.rows) {
    const lines = plainLines(row.label, 11, countX - MARGIN - 16);
    if (y - (lines.length - 1) * 15 < BOTTOM) y = 0;
    for (const [index, line] of lines.entries()) {
      if (y < BOTTOM) {
        pages.push([...header]);
        y = top - 28;
      }
      const page = pages.at(-1);
      page.push(text(line, 11, false, MARGIN, y));
      if (!index) page.push(text(String(row.value), 12, true, countX, y));
      y -= 15;
    }
    y -= 9;
  }
  if (actualText) {
    for (const page of pages) {
      plainLines(labels.typedCodes, 8, 450).forEach((line, i) => page.push(text(line, 8, false, MARGIN, 35 - i * 9)));
    }
  }
  return writePages(pages, labels, `<< /Title ${infoString(report.title)} >>`, { actualText });
}

export function pulseHandout(report) {
  return new Blob([pulseHandoutBytes(report)], { type: "application/pdf" });
}
