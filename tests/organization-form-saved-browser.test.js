// #15951: jsdom lays nothing out and keeps attributes otherwise than a browser,
// so only a real one shows that measuring an answer leaves no trace in the file.
import { chromium } from "@playwright/test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildOrganizationFormFrameDocument, matchSavedOrganizationForm, prepareBlankOrganizationForm, readSavedOrganizationForm } from "../src/lib/organizationHtmlForms.js";
import { BROWSER_HOOK_TIMEOUT } from "./helpers/browser-hook-timeout.js";

describe("an organization's own form after a long answer, in Chromium", () => {
  let browser;
  beforeAll(async () => { browser = await chromium.launch({ headless: true }); }, BROWSER_HOOK_TIMEOUT);
  afterAll(async () => browser?.close());

  for (const [name, attribute, described] of [
    ["no style of its own on the page", "", ""],
    ["a style of its own on the page", ' style="color: rgb(20, 32, 28)"', ' aria-describedby="hint"'],
    ["an empty description on the box", "", ' aria-describedby=""'],
    ["a description with blanks of its own", "", ' aria-describedby="  hint  more "'],
  ]) {
    it(`warns, saves, and opens again for editing: ${name}`, async () => {
      const template = prepareBlankOrganizationForm(`<!doctype html><html lang="en"${attribute}><head><title>Example report</title></head><body><label for="what">What happened</label><input type="text" id="what" name="what" style="width:200px"${described}><p id="hint">Hint</p><p id="more">More</p></body></html>`).html;
      const page = await browser.newPage();
      try {
        await page.setContent(buildOrganizationFormFrameDocument(template, { embedded: false, documentSha256: "abc" }));
        await page.locator("#what").pressSequentially("The supervisor changed my schedule without notice.");
        await expect.poll(() => page.locator("#ug-org-form-cut").textContent()).toContain("What happened");
        expect(await page.locator("#what").getAttribute("aria-describedby")).toMatch(/(^| )ug-answer-cut-\d+$/);
        const saved = await page.evaluate(() => window.ugOrgFormSnapshot());
        const match = await matchSavedOrganizationForm(readSavedOrganizationForm(saved), {
          listOrganizationFormDocuments: async () => [{ id: 1, documentSha256: "abc" }],
          getOrganizationFormDocument: async () => ({ html: template, title: "Example report", documentSha256: "abc" }),
        });
        expect(match).toBeTruthy();
        await page.locator("#what").fill("Short");
        expect(await page.locator("#what").getAttribute("aria-describedby")).toBe(described ? described.slice(19, -1) : null);
        expect(await page.evaluate(() => document.documentElement.getAttribute("style"))).toBe(attribute ? "color: rgb(20, 32, 28)" : null);
      } finally { await page.close(); }
    });
  }
});
