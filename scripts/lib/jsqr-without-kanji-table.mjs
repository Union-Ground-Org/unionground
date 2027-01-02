// #14628: the tablet check-in scanner (src/lib/checkinQrDecode.js) falls back
// to the bundled jsQR decoder where the browser has no BarcodeDetector. jsQR
// ships a Shift-JIS to Unicode table for QR codes written in Kanji mode: about
// 140 KB raw and 36 KB gzip of its 57 KB. Check-in codes are 7 ASCII
// characters, so the scanner never reads Kanji mode. The build drops the table;
// a Kanji segment then decodes to NUL characters, and the scanner's token check
// rejects the result. Nothing else in jsQR reads the table.
//
// The replacement must match exactly once. A jsQR release that moves or renames
// the table fails the build here instead of shipping it again unnoticed.
const JSQR_BUNDLE = /\/node_modules\/jsqr\/dist\/jsQR\.js$/;
const KANJI_TABLE = /exports\.shiftJISTable = \{[\s\S]*?\n\};\n/g;

/** @param {string} code */
export function withoutKanjiTable(code) {
  const matches = code.match(KANJI_TABLE) ?? [];
  if (matches.length !== 1) {
    throw new Error(`jsqr-without-kanji-table: expected one shiftJISTable in jsQR, found ${matches.length}`);
  }
  return code.replace(KANJI_TABLE, "exports.shiftJISTable = {};\n");
}

export function jsqrWithoutKanjiTablePlugin() {
  return {
    name: "jsqr-without-kanji-table",
    enforce: /** @type {"pre"} */ ("pre"),
    /** @param {string} code @param {string} id */
    transform(code, id) {
      if (!JSQR_BUNDLE.test(id.split("?", 1)[0].replaceAll("\\", "/"))) return null;
      return { code: withoutKanjiTable(code), map: null };
    },
  };
}
