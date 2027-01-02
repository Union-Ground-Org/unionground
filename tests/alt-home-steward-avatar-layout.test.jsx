import { readFileSync } from "node:fs";
import { chromium } from "@playwright/test";
import { render } from "@testing-library/react";
import { afterAll, beforeAll, expect, it } from "vitest";
import AltNowPage from "../src/alt/AltNowPage.jsx";
import { AltShellContext } from "../src/alt/altShellContext.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { browserMarkup } from "./helpers/browserMarkup.js";
import { BROWSER_HOOK_TIMEOUT } from "./helpers/browser-hook-timeout.js";

const css = ["src/sg-tokens.css", "src/styles.css", "src/fern-theme.css",
  "src/alt/styles/design.css", "src/features/memberHome/fernHome.css"]
  .map((path) => readFileSync(path, "utf8")).join("\n");
let browser;
beforeAll(async () => { browser = await chromium.launch({ headless: true }); }, BROWSER_HOOK_TIMEOUT);
afterAll(async () => { await browser?.close(); });

// Standards 2.13 names the 320px functional minimum; the desktop checklist
// names the 1600px shell. Include tablet and ordinary desktop widths too.
it.each([320, 768, 1440, 1600].flatMap((width) => ["en", "es"].map((lang) => [width, lang])))("keeps the alternate Home avatar inside its column and away from the name at %ipx (%s)", async (width, lang) => {
    const data = {
      member: { id: "member", fullName: "Alex Member", chapterId: "chapter" },
      chapterStewards: [{ id: "steward", name: "Alexandra Rivera Martínez", contact: { email: "alexandra@example.org" } }],
      events: [], planItems: [], broadcasts: [], tasks: [], notifications: [], conversations: [], cases: [],
      metrics: { openCases: 0 }, rights: { lessons: [] }, rewards: null,
    };
    const view = render(<LanguageProvider lang={lang}><AltShellContext.Provider value={{}}>
      <AltNowPage data={data} fern onContactSteward={() => {}} />
    </AltShellContext.Provider></LanguageProvider>);
    const markup = browserMarkup(view.container);
    view.unmount();
    const page = await browser.newPage({ viewport: { width, height: 900 }, reducedMotion: "reduce" });
    try {
      await page.route("**/*", (route) => route.abort());
      await page.setContent(markup);
      await page.addStyleTag({ content: css });
      const row = page.locator("#find-steward .ug-checks li");
      const boxes = await row.evaluate((node) => {
        const avatar = node.querySelector(".fern-home-avatar").getBoundingClientRect();
        const name = node.querySelector("b").getBoundingClientRect();
        return { avatarWidth: avatar.width, columnWidth: parseFloat(getComputedStyle(node).gridTemplateColumns), nameGap: name.left - avatar.right };
      });
      expect(boxes.avatarWidth).toBeGreaterThan(0);
      expect(boxes.columnWidth).toBeGreaterThanOrEqual(boxes.avatarWidth);
      expect(boxes.nameGap).toBeGreaterThanOrEqual(0);
      expect(await row.getByRole("button").count()).toBe(1);
    } finally { await page.close(); }
  });
