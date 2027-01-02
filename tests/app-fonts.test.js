import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BROWSER_HOOK_TIMEOUT } from "./helpers/browser-hook-timeout.js";

// A @font-face whose woff2 is missing fails silently: every test passes and
// the browser falls back per-family (Spline Sans Mono spent a month rendering
// as Consolas this way — declared in sg-tokens.css and 26 call sites, shipped
// nowhere). The design package pins its ds/fonts files one by one in
// tests/design-package.test.js; this is the same guard for the app's own
// faces, derived from the sheet instead of a list so a new face is covered
// the day it is declared.

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const stylesCss = readFileSync(join(root, "src", "styles.css"), "utf8");

describe("app @font-face assets", () => {
  // Tooling ledger 1572: one small file of Archivo's arrows is shared by the
  // three families (checked below); every other face has a file of its own.
  const ARROWS = "/assets/archivo-arrows.woff2";
  const allUrls = [...stylesCss.matchAll(/@font-face\s*{[^}]*?src:\s*url\("(\/[^"]+\.woff2)"\)/g)].map((m) => m[1]);
  const urls = allUrls.filter((url) => url !== ARROWS);

  it("still declares the three Union Base faces, latin and latin-ext each", () => {
    const families = [...stylesCss.matchAll(/@font-face\s*{[^}]*?font-family:\s*"([^"]+)"/g)].map((m) => m[1]);
    expect([...new Set(families)].sort()).toEqual(["Archivo", "Public Sans", "Spline Sans Mono"]);
    expect(urls).toHaveLength(6);
    expect(urls.filter((url) => url.endsWith("-latin-ext.woff2"))).toHaveLength(3);
  });

  it("ships a real woff2 for every face it declares", () => {
    // Magic bytes alone would pass a truncated file or three copies of the
    // same font (sol-review finding 4), so also: every face points at a
    // DISTINCT file, and none is implausibly small for a latin subset.
    expect(new Set(urls).size, "faces must not share a file").toBe(urls.length);
    for (const url of urls) {
      const file = join(root, "public", ...url.split("/").filter(Boolean));
      expect(existsSync(file), `${url} has no file under public/`).toBe(true);
      const bytes = readFileSync(file);
      expect(bytes.subarray(0, 4).toString("ascii"), `${url} is not woff2`).toBe("wOF2");
      // The latin-ext subsets are smaller (Public Sans's is about 18 KB).
      const floor = url.endsWith("-latin-ext.woff2") ? 15000 : 20000;
      expect(bytes.length, `${url} is too small to be a real latin subset`).toBeGreaterThan(floor);
    }
  });

  it("keeps every face byte-identical to the design package's known-good copy", () => {
    // All six files were vendored from the design package's ds/fonts, which
    // this edition does not ship; their SHA-256 values below are that
    // package's copies, so a re-subset still fails here and a human decides.
    const known = {
      "archivo-latin.woff2": "8f704806dbedeaaeca334b11ec348bc3ac3a439d6431544b3afb54f534ee4967",
      "archivo-latin-ext.woff2": "ff4f17d21930e36d6d93baba663e624cb767afc3feebf7adaebd82242638de05",
      "public-sans-latin.woff2": "5ed4d31c988e73b258894244f209069ebe77dc7e564861954b21198b6de90d68",
      "public-sans-latin-ext.woff2": "3a00a32f0242b723dcea79935747d6d27dd93675d03ef23f470dfe274e79586a",
      "spline-sans-mono-latin.woff2": "46b7dcafe3e51dbe87be1bafaac3fed7646db1fe0a146647a6ffce3699f2752d",
      "spline-sans-mono-latin-ext.woff2": "0ca9a3989044d1f9b4da1f303cea3c3091f5cb02fe54da04fd51fceaf676ecf9",
    };
    expect(urls.map((url) => url.split("/").pop()).sort()).toEqual(Object.keys(known).sort());
    for (const url of urls) {
      const name = url.split("/").pop();
      const app = readFileSync(join(root, "public", "assets", name));
      expect(createHash("sha256").update(app).digest("hex"), `${name} differs from the design package copy`).toBe(known[name]);
    }
  });

  it("gives every family Archivo's own arrows, so no arrow draws in a fallback font", () => {
    const faces = [...stylesCss.matchAll(/@font-face\s*{([^}]*)}/g)].map((m) => m[1]).filter((body) => body.includes(ARROWS));
    const family = (body) => body.match(/font-family:\s*"([^"]+)"/)[1];
    expect(faces.map(family).sort()).toEqual(["Archivo", "Public Sans", "Spline Sans Mono"]);
    for (const body of faces) {
      // Only the three arrows, so the face never replaces a letter; each
      // family keeps its own weight range.
      expect(body).toContain("unicode-range: U+2190, U+2192, U+2194;");
      expect(body).toContain(family(body) === "Spline Sans Mono" ? "font-weight: 300 700;" : "font-weight: 100 900;");
    }
    // No latin or latin-ext face claims these code points first.
    for (const range of stylesCss.matchAll(/unicode-range:\s*([^;]+);/g)) {
      if (range[1].trim() === "U+2190, U+2192, U+2194") continue;
      expect(range[1]).not.toMatch(/U\+219[024]\b|U\+21[0-9A-F]{2}-/i);
    }
    const bytes = readFileSync(join(root, "public", ...ARROWS.split("/").filter(Boolean)));
    expect(bytes.subarray(0, 4).toString("ascii")).toBe("wOF2");
    expect(bytes.length).toBeGreaterThan(1000);
    expect(bytes.length).toBeLessThan(4000);
  });

  it("keeps the mono face byte-identical to the design package's known-good copy", () => {
    // The app face was vendored FROM public/design/ds/fonts (same gstatic
    // artifact the prototype renders). Byte-equality pins content, weight
    // axis and cmap in one assertion — if either copy is ever re-subset,
    // this fails and a human decides which is canonical.
    const app = readFileSync(join(root, "public", "assets", "spline-sans-mono-latin.woff2"));
    expect(createHash("sha256").update(app).digest("hex")).toBe(
      "46b7dcafe3e51dbe87be1bafaac3fed7646db1fe0a146647a6ffce3699f2752d",
    );
  });
});

describe("the bundled arrow glyphs", () => {
  let browser;
  beforeAll(async () => { browser = await chromium.launch({ headless: true }); }, BROWSER_HOOK_TIMEOUT);
  afterAll(async () => { await browser?.close(); });

  it.each(["light", "dark"])("uses Archivo arrows and Public Sans letters under a %s OS preference", async (colorScheme) => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, colorScheme, reducedMotion: "reduce" });
    try {
      await page.route("**/*", async (route) => {
        const path = new URL(route.request().url()).pathname;
        if (/^\/assets\/(?:public-sans-latin(?:-ext)?|archivo-arrows)\.woff2$/.test(path)) {
          await route.fulfill({ contentType: "font/woff2", body: readFileSync(join(root, "public", path.slice(1))) });
        } else await route.abort();
      });
      const weights = [200, 400, 600, 800];
      const rows = weights.map((weight) => `<p style="font-weight:${weight}"><span id="letters-${weight}">Member · Miembro · José</span> ${["←", "→", "↔"].map((arrow, index) => `<span id="arrow-${weight}-${index}">${arrow}</span>`).join(" ")}</p>`).join("");
      await page.setContent(`<base href="https://fixture.invalid"><main class="sg-app" data-workspace-theme="union-ground">${rows}</main>`);
      await page.addStyleTag({ content: [readFileSync(join(root, "src/sg-tokens.css"), "utf8"), stylesCss, readFileSync(join(root, "src/fern-theme.css"), "utf8")].join("\n") });
      await page.evaluate(() => document.fonts.ready);
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("DOM.enable");
      await cdp.send("CSS.enable");
      const { root: documentNode } = await cdp.send("DOM.getDocument");
      // Computed font-family only names the requested stack. Chromium's actual
      // glyph source distinguishes the bundled face from a system fallback.
      for (const weight of weights) {
        // The shared arrows subset's internal family name is Archivo SemiBold.
        for (const [selector, family] of [[`#letters-${weight}`, "Public Sans"], ...[0, 1, 2].map((index) => [`#arrow-${weight}-${index}`, "Archivo SemiBold"])]) {
          const { nodeId } = await cdp.send("DOM.querySelector", { nodeId: documentNode.nodeId, selector });
          const { fonts } = await cdp.send("CSS.getPlatformFontsForNode", { nodeId });
          expect(fonts.length, selector).toBeGreaterThan(0);
          for (const font of fonts) {
            // A variable face is named after its lightest weight at that weight.
            expect(font.familyName.replace(/ Thin$/, ""), selector).toBe(family);
            expect(font.isCustomFont, selector).toBe(true);
          }
        }
      }
      for (const width of [1440, 768, 320]) {
        await page.setViewportSize({ width, height: 900 });
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        if (process.env.FERN_PROOF_DIR) {
          mkdirSync(process.env.FERN_PROOF_DIR, { recursive: true });
          await page.screenshot({ path: join(process.env.FERN_PROOF_DIR, `fern-arrows-${colorScheme}-${width}.png`) });
        }
      }
    } finally { await page.close(); }
  }, BROWSER_HOOK_TIMEOUT);
});
