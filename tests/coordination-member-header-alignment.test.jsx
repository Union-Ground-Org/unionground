// Tooling ledger 914: on the member Organization network page (classic Union
// Ground look) the page header text sat 28px (16px on a phone) to the right of
// the tab row below it, because the shared PageHeader's .phead padding applied
// inside .coord-desk, which already has its own gutter. The header now starts
// on the same line as the tabs. Proxy and Fern draw the header as a filled
// card: its own padding, rather than a second PageHeader gutter, sets the inset.
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "@playwright/test";
import { render } from "@testing-library/react";
import { afterAll, beforeAll, expect, it } from "vitest";
import { BROWSER_HOOK_TIMEOUT } from "./helpers/browser-hook-timeout.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { buildCoordinationActor } from "../src/lib/mi1CoordinationWiring.js";
import { OrganizationCoordinationDesk } from "../src/features/coordination/ui/OrganizationCoordinationDesk.jsx";

const css = (await Promise.all([
  "sg-tokens.css", "styles.css", "components/pageHeader.css", "coordinator-theme.css", "motion.css",
  "features/coordination/ui/organizationCoordination.css", "features/coordination/ui/fern-organization-coordination.css",
].map((path) => readFile(resolve("src", path), "utf8")))).join("\n");

const actor = buildCoordinationActor({
  userId: "user-1", organizationId: "org-1", chapterId: "wor",
  membershipStatus: "active", selectedHat: "member",
  organizationRoles: [], mfaSatisfied: true, sessionScope: "resolved",
});
const model = {
  state: "ready", organizationId: "org-1", staff: false,
  records: [
    { id: "link-1", kind: "network_link", title: "Network link", status: "active", visibility: "participants", organizationId: "org-1" },
  ],
  leaderboards: [], messages: [], resources: [], exportRuns: [], outreach: [],
};

let browser;
beforeAll(async () => { browser = await chromium.launch({ headless: true }); }, BROWSER_HOOK_TIMEOUT);
afterAll(async () => { await browser?.close(); });

it.each([
  [1680, "sg-app sg-app--desktop"],
  [320, "sg-app"],
])("lines the member Organization network header up with its tab row at %i px", async (width, appClass) => {
  const view = render(<LanguageProvider lang="en"><OrganizationCoordinationDesk actor={actor} model={model} status="ready" /></LanguageProvider>);
  expect(view.container.querySelector(".coord-desk > .phead.coord-header")).not.toBeNull();
  const page = await browser.newPage({ viewport: { width, height: 900 }, reducedMotion: "reduce" });
  await page.route("**/*", (route) => route.abort());
  try {
    // #12758 area 3: the shell marks Proxy's Fern layout, as App does.
    await page.setContent(`<div class="${appClass}" data-workspace-theme="union-ground" data-fern-layout><main class="app-column">${view.container.innerHTML}</main></div>`);
    await page.addStyleTag({ content: css });
    const edges = await page.evaluate(() => {
      const left = (selector) => document.querySelector(selector).getBoundingClientRect().left;
      const headerStyle = getComputedStyle(document.querySelector(".coord-header"));
      return { header: left(".coord-header"), title: left(".coord-header .phead__title"), tabs: left(".coord-tabs"),
        titleInset: parseFloat(headerStyle.paddingLeft) + parseFloat(headerStyle.borderLeftWidth) };
    });
    expect(edges.header).toBe(edges.tabs);
    // #12758 area 3: Proxy now draws Fern's header card, whose own padding
    // sets the title inside it; the card itself lines up with the tabs.
    expect(edges.title - edges.header).toBeCloseTo(edges.titleInset, 1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  } finally { await page.close(); }
});
