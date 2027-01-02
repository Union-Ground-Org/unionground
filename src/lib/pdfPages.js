export const pageLabels = {
  en: {
    typedCodes: "Characters this copy cannot draw are written as their Unicode code in brackets, such as [U+0915], never replaced by another character.",
    page: "Page",
  },
  es: {
    typedCodes: "Los caracteres que esta copia no puede dibujar se escriben con su código Unicode entre corchetes, como [U+0915]; nunca se sustituyen por otro carácter.",
    page: "Página",
  },
};

const PAGE_WIDTH = 612;
const PAGE_HEIGHT = 792;
export const MARGIN = 48;
export const TOP = PAGE_HEIGHT - MARGIN;
export const BOTTOM = 48;
export const TEXT_WIDTH = PAGE_WIDTH - (2 * MARGIN);
const winAnsiMap = new Map([
  // The printable Windows-1252 extensions in PDF WinAnsiEncoding. The
  // corresponding Unicode C1 controls remain unsupported, never aliases.
  [0x20ac, 0x80], [0x201a, 0x82], [0x0192, 0x83], [0x201e, 0x84],
  [0x2026, 0x85], [0x2020, 0x86], [0x2021, 0x87], [0x02c6, 0x88],
  [0x2030, 0x89], [0x0160, 0x8a], [0x2039, 0x8b], [0x0152, 0x8c],
  [0x017d, 0x8e], [0x2018, 0x91], [0x2019, 0x92], [0x201c, 0x93],
  [0x201d, 0x94], [0x2022, 0x95], [0x2013, 0x96], [0x2014, 0x97],
  [0x02dc, 0x98], [0x2122, 0x99], [0x0161, 0x9a], [0x203a, 0x9b],
  [0x0153, 0x9c], [0x017e, 0x9e], [0x0178, 0x9f],
]);

export function winAnsi(value) {
  let out = "";
  for (const char of String(value ?? "")) {
    const code = char.codePointAt(0);
    if (winAnsiMap.has(code)) out += String.fromCharCode(winAnsiMap.get(code));
    else if (winAnsiCovers(code)) out += char;
    else if (code === 10 || code === 13 || code === 9) out += " ";
    else out += unicodeCode(code);
  }
  return out.replace(/\s+/g, " ").trim();
}

// A character the copy cannot draw is written as its code, never as "?" or
// another character.
export function unicodeCode(code) {
  return `[U+${code.toString(16).toUpperCase().padStart(4, "0")}]`;
}

export function pdfString(value) {
  return pdfEscape(winAnsi(value));
}

// Escapes text that is already WinAnsi-encoded (wrap() output); encoding it
// twice would turn a mapped character such as the em dash into a code.
export function pdfEscape(encoded) {
  return encoded.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

export function winAnsiCovers(code) {
  return winAnsiMap.has(code) || (code >= 32 && code <= 126) || (code >= 160 && code <= 255);
}

// PDF Info uses PDFDocEncoding, not the page font's WinAnsiEncoding.
// Only their common ASCII/Latin-1 subset is literal; other text is UTF-16BE.
export function infoString(value) {
  const clean = String(value ?? "").replace(/\s+/g, " ").trim();
  const literal = /^[\u0020-\u007e\u00a1-\u00ac\u00ae-\u00ff]*$/u.test(clean);
  return literal ? `(${pdfEscape(clean)})` : `<FEFF${utf16Hex(clean)}>`;
}

// Fonts a shaper (api/_lib/filingShaper.js) draws with, by PDF resource name.
export const SHAPED_FONTS = ["latin", "arabic", "hebrew", "devanagari", "cjk"];

function binaryString(bytes) {
  let text = "";
  for (let at = 0; at < bytes.length; at += 8192) {
    text += String.fromCharCode(...bytes.subarray(at, at + 8192));
  }
  return text;
}

export function utf16Hex(text) {
  let hex = "";
  for (let index = 0; index < text.length; index += 1) hex += text.charCodeAt(index).toString(16).toUpperCase().padStart(4, "0");
  return hex;
}

// The embedded font as a Type0/Identity-H font: glyph widths for the glyphs
// drawn, and a ToUnicode map so the copy's text reads back exactly.
function embeddedFontObjects(font, usedGlyphs, firstId) {
  const [type0, cidFont, descriptor, file, toUnicode] = [0, 1, 2, 3, 4].map((offset) => firstId + offset);
  const glyphs = [...usedGlyphs.keys()].sort((a, b) => a - b);
  const widths = glyphs.map((glyph) => `${glyph} [${font.advance(glyph)}]`).join(" ");
  // A font read with `deflate` carries its FlateDecode stream (api/_lib/filingFont.js).
  const fontBytes = binaryString(font.deflated || font.bytes);
  const filter = font.deflated ? " /Filter /FlateDecode" : "";
  // A glyph with no text of its own (part of a cluster whose letters sit on
  // another glyph) maps to a zero-width space, so a reader neither repeats
  // the cluster nor guesses a letter for it.
  const pairs = glyphs.map((glyph) => `<${glyph.toString(16).toUpperCase().padStart(4, "0")}> <${utf16Hex(usedGlyphs.get(glyph) || "\u200b")}>`);
  const chunks = [];
  for (let at = 0; at < pairs.length; at += 100) chunks.push(`${pairs.slice(at, at + 100).length} beginbfchar\n${pairs.slice(at, at + 100).join("\n")}\nendbfchar`);
  const cmap = "/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n"
    + "/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n"
    + "1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n"
    + `${chunks.join("\n")}\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend\n`;
  // A CFF font (the CJK font) is a CIDFontType0 whose program is its bare
  // CFF table; its codes are CIDs, which for it equal the glyph ids drawn.
  const cff = Boolean(font.cff);
  return new Map([
    [type0, `<< /Type /Font /Subtype /Type0 /BaseFont /${font.postScriptName} /Encoding /Identity-H /DescendantFonts [${cidFont} 0 R] /ToUnicode ${toUnicode} 0 R >>`],
    [cidFont, `<< /Type /Font /Subtype /CIDFontType${cff ? "0" : "2"} /BaseFont /${font.postScriptName} /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor ${descriptor} 0 R${cff ? "" : " /CIDToGIDMap /Identity"} /DW 1000 /W [${widths}] >>`],
    [descriptor, `<< /Type /FontDescriptor /FontName /${font.postScriptName} /Flags 32 /FontBBox [${font.bbox.join(" ")}] /ItalicAngle 0 /Ascent ${font.ascent} /Descent ${font.descent} /CapHeight ${font.capHeight} /StemV 80 /FontFile${cff ? "3" : "2"} ${file} 0 R >>`],
    [file, `<< /Length ${fontBytes.length}${cff ? " /Subtype /CIDFontType0C" : ` /Length1 ${font.bytes.length}`}${filter} >>\nstream\n${fontBytes}\nendstream`],
    [toUnicode, `<< /Length ${cmap.length} >>\nstream\n${cmap}endstream`],
  ]);
}

function object(id, body) {
  return `${id} 0 obj\n${body}\nendobj\n`;
}

// A plain document uses only the filing renderer's fonts and byte writer.
// Keep line breaks and repeated spaces. Use a conservative Helvetica width
// bound for each character, including unbroken strings of wide capitals.
export function plainLines(value, size, widthLimit = TEXT_WIDTH) {
  const lines = [];
  for (const paragraph of value.split(/\r\n?|\n/u)) {
    const chars = [...paragraph];
    let start = 0;
    do {
      let width = 0;
      let end = start;
      let space = start;
      while (end < chars.length) {
        const char = chars[end];
        const code = char.codePointAt(0);
        const units = char === " " ? 0.28 : /[a-ln-vx-z0-9]/u.test(char) ? 0.62
          : winAnsiCovers(code) ? 1.02 : unicodeCode(code).length;
        if (end > start && width + units * size > widthLimit) break;
        width += units * size;
        end += 1;
        if (char === " ") space = end;
      }
      if (end < chars.length && space > start) end = space;
      lines.push(chars.slice(start, end).join(""));
      start = end;
    } while (start < chars.length);
  }
  return lines;
}

export function renderTextPdf({ title, heading, byline, entries, lang, pageBreakBefore, checkSize = (_bytes) => {} }) {
  const labels = pageLabels[lang];
  const pages = [];
  let actualText = false;
  let copyableText = false;
  function draw(text, size, bold, y) {
    let encoded = "";
    let uncovered = false;
    for (const char of text) {
      const code = char.codePointAt(0);
      if (winAnsiMap.has(code)) encoded += String.fromCharCode(winAnsiMap.get(code));
      else if (winAnsiCovers(code)) encoded += char;
      else {
        uncovered = true;
        encoded += unicodeCode(code);
      }
    }
    // fixed-zone: ET ends a PDF text object.
    const line = `BT /${bold ? "F2" : "F1"} ${size} Tf ${MARGIN} ${y} Td (${pdfEscape(encoded)}) Tj ET`;
    // Spell out unavailable glyphs in print, but keep the original characters
    // for selection, extraction and assistive technology.
    actualText ||= uncovered;
    return uncovered ? `/Span << /ActualText <FEFF${utf16Hex(text)}> >> BDC ${line} EMC` : line;
  }
  const header = [];
  let top = TOP;
  for (const [value, size] of [[heading, 11], [title, 17], [byline, 10]]) {
    for (const line of plainLines(value, size)) {
      header.push(draw(line, size, size > 10, top));
      top -= size + 6;
    }
  }
  if (top < BOTTOM + 100) throw new Error("Document heading too long");
  header.push(`${MARGIN} ${top} m ${PAGE_WIDTH - MARGIN} ${top} l S`);
  const headerSize = header.reduce((sum, line) => sum + line.length + 1, 0);
  let commandBytes = 0;
  function addPage() {
    commandBytes += headerSize;
    checkSize(commandBytes);
    pages.push([...header]);
  }
  function append(page, line) {
    commandBytes += line.length + 1;
    checkSize(commandBytes);
    page.push(line);
  }
  let y = 0;
  for (const [entryIndex, [label, ...body]] of entries.entries()) {
    y -= 10;
    if (entryIndex === pageBreakBefore) y = 0;
    for (const [index, value] of [label, ...body].entries()) {
      const size = index === 0 ? 12 : 11;
      // Wrap archive paths visually, but expose one uninterrupted string to
      // PDF readers. The whole span must stay on the same page.
      if (value?.copyable) {
        copyableText = true;
        const lines = plainLines(value.copyable, size);
        if (y < BOTTOM + (lines.length - 1) * 16) {
          addPage();
          y = top - 24;
        }
        const page = pages[pages.length - 1];
        append(page, `/Span << /ActualText <FEFF${utf16Hex(value.copyable)}> >> BDC`);
        for (const line of lines) {
          append(page, draw(line, size, false, y));
          y -= 16;
        }
        append(page, "EMC");
        continue;
      }
      for (const line of plainLines(value, size)) {
        if (y < BOTTOM + (index === 0 ? 20 : 0)) {
          addPage();
          y = top - 24;
        }
        append(pages[pages.length - 1], draw(line, size, index === 0, y));
        y -= 16;
      }
    }
  }
  if (actualText) {
    for (const page of pages) {
      plainLines(labels.typedCodes, 7).forEach((line, index) => append(page, draw(line, 7, false, 34 - index * 9)));
    }
  }
  return writePages(pages, labels, `<< /Title ${infoString(title)} >>`, {
    actualText: actualText || copyableText, checkSize,
  });
}

export function writePages(pages, labels, info, { font = null, usedGlyphs = new Map(), shaper = null, shapedGlyphs = new Map(), actualText = false, checkSize = (_bytes) => {} } = {}) {
  const embedded = font && usedGlyphs.size > 0;
  const fontId = 5 + (pages.length * 2);
  // Shaped fonts follow the unshaped one, five objects each, in a fixed order.
  const shapedIds = new Map();
  let nextId = fontId + (embedded ? 5 : 0);
  for (const key of SHAPED_FONTS) {
    if (shapedGlyphs.has(key)) { shapedIds.set(key, nextId); nextId += 5; }
  }
  const objects = new Map();
  const pageIds = pages.map((_, index) => 5 + (index * 2));
  objects.set(1, "<< /Type /Catalog /Pages 2 0 R >>");
  objects.set(2, `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pages.length} >>`);
  objects.set(3, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  objects.set(4, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
  pages.forEach((commands, index) => {
    const pageId = pageIds[index];
    const contentId = pageId + 1;
    // fixed-zone: ET here is the PDF end-text operator, not a time zone
    const footer = `BT /F1 8 Tf ${PAGE_WIDTH - 100} 24 Td (${pdfString(`${labels.page} ${index + 1}/${pages.length}`)}) Tj ET`;
    const stream = `${commands.join("\n")}\n${footer}\n`;
    const shapedResources = [...shapedIds].map(([key, id]) => ` /S${SHAPED_FONTS.indexOf(key) + 1} ${id} 0 R`).join("");
    const fonts = `/F1 3 0 R /F2 4 0 R${embedded ? ` /F3 ${fontId} 0 R` : ""}${shapedResources}`;
    objects.set(pageId, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] /Resources << /Font << ${fonts} >> >> /Contents ${contentId} 0 R >>`);
    objects.set(contentId, `<< /Length ${stream.length} >>\nstream\n${stream}endstream`);
  });

  if (embedded) for (const [id, body] of embeddedFontObjects(font, usedGlyphs, fontId)) objects.set(id, body);
  for (const [key, id] of shapedIds) {
    const used = shapedGlyphs.get(key);
    for (const [objectId, body] of embeddedFontObjects(shaper.embed(key, [...used.keys()]), used, id)) objects.set(objectId, body);
  }

  const infoId = Math.max(...objects.keys()) + 1;
  objects.set(infoId, info);

  const maxId = Math.max(...objects.keys());
  // ActualText (shaped lines) is PDF 1.5; every other copy stays 1.4.
  let binary = `%PDF-${shapedIds.size || actualText ? "1.5" : "1.4"}\n%\xE2\xE3\xCF\xD3\n`;
  const offsets = [0];
  for (let id = 1; id <= maxId; id += 1) {
    offsets[id] = binary.length;
    binary += object(id, objects.get(id));
  }
  const xref = binary.length;
  binary += `xref\n0 ${maxId + 1}\n0000000000 65535 f \n`;
  for (let id = 1; id <= maxId; id += 1) binary += `${String(offsets[id]).padStart(10, "0")} 00000 n \n`;
  binary += `trailer\n<< /Size ${maxId + 1} /Root 1 0 R /Info ${infoId} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  checkSize(binary.length);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0) & 0xff);
}
