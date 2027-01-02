// @vitest-environment node
// #14628: builds drop jsQR's Shift-JIS table (Kanji mode), which check-in codes
// never use. The trimmed decoder must still read a real check-in code, and a
// jsQR release that moves the table must fail the build, not ship it again.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import { makeCheckinQrMatrix } from "../src/lib/checkinQr.js";
import { jsqrWithoutKanjiTablePlugin, withoutKanjiTable } from "../scripts/lib/jsqr-without-kanji-table.mjs";

const bundlePath = createRequire(import.meta.url).resolve("jsqr/dist/jsQR.js");
const original = readFileSync(bundlePath, "utf8");

function load(code) {
  const module = { exports: {} };
  vm.runInNewContext(code, { module, exports: module.exports });
  return module.exports.default ?? module.exports;
}

function qrImage(token, scale = 8, quiet = 4) {
  const matrix = makeCheckinQrMatrix(token);
  const width = (matrix.length + quiet * 2) * scale;
  const data = new Uint8ClampedArray(width * width * 4);
  for (let y = 0; y < width; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const dark = matrix[Math.floor(y / scale) - quiet]?.[Math.floor(x / scale) - quiet] === true;
      const offset = (y * width + x) * 4;
      data[offset] = data[offset + 1] = data[offset + 2] = dark ? 0 : 255;
      data[offset + 3] = 255;
    }
  }
  return { data, width, height: width };
}

describe("jsQR without its Kanji table (#14628)", () => {
  it("drops the table and still reads a check-in code", () => {
    const trimmed = withoutKanjiTable(original);
    expect(trimmed).toContain("exports.shiftJISTable = {};");
    expect(original.length - trimmed.length).toBeGreaterThan(100_000);
    const image = qrImage("K7Q2M9X");
    const decode = load(trimmed);
    expect(decode(image.data, image.width, image.height, { inversionAttempts: "dontInvert" })?.data).toBe("K7Q2M9X");
  });

  it("fails loudly when the table is missing or appears twice", () => {
    expect(() => withoutKanjiTable("module.exports = {};")).toThrow(/found 0/);
    const table = original.match(/exports\.shiftJISTable = \{[\s\S]*?\n\};\n/)[0];
    expect(() => withoutKanjiTable(`${table}${table}`)).toThrow(/found 2/);
  });

  it("transforms only jsQR's bundle", () => {
    const plugin = jsqrWithoutKanjiTablePlugin();
    expect(plugin.transform("const a = 1;", "/repo/src/lib/checkinQrDecode.js")).toBeNull();
    expect(plugin.transform(original, `${bundlePath}?v=1`).code).toContain("exports.shiftJISTable = {};");
  });
});
