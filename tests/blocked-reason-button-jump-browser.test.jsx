// #15410: a blocked button's reason comes and goes as the person types. The
// button, and the buttons beside it, must not slide under the pointer when it
// does. Measured in Chromium with the shipped stylesheets.
import { readFileSync } from "node:fs";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { chromium } from "@playwright/test";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";
import { BROWSER_HOOK_TIMEOUT } from "./helpers/browser-hook-timeout.js";
import { StaffEngagement } from "../src/features/engagement/StaffEngagement.jsx";
import { engagementApi } from "../src/features/engagement/api.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";
import { TasksView } from "../src/views/TasksView.jsx";

const css = ["sg-tokens.css", "components/busyControls.css", "styles.css", "features/engagement/engagement.css"]
  .map((path) => readFileSync(`src/${path}`, "utf8")).join("\n");
let browser;
beforeAll(async () => { browser = await chromium.launch(); }, BROWSER_HOOK_TIMEOUT);
afterAll(async () => { await browser?.close(); }, BROWSER_HOOK_TIMEOUT);
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

// Where each named button sits, as drawn by the real stylesheets.
async function boxes(html, width, names) {
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  try {
    await page.setContent(`<!doctype html><html><head><meta name="viewport" content="width=device-width"><style>${css}</style></head><body><div class="sg-app${width >= 1000 ? " sg-app--desktop" : ""}" data-workspace-theme="union-ground" style="display:block"><main style="padding:16px">${html}</main></div></body></html>`);
    const out = {};
    for (const name of names) out[name] = await page.getByRole("button", { name, exact: true }).first().boundingBox();
    return out;
  } finally { await page.close(); }
}
const near = (after, before, axis) => expect(Math.abs(after[axis] - before[axis])).toBeLessThanOrEqual(4);

it.each(["en", "es"])("keeps the poll's Create draft in place when a topic is typed (%s)", async (lang) => {
  vi.spyOn(engagementApi, "loadStaff").mockResolvedValue({ surveys: [], livePolls: [], pulsePrompts: [], channels: [], members: [] });
  const { container } = render(<LanguageProvider lang={lang}><StaffEngagement client={{ rpc: vi.fn(async () => ({ data: null, error: null })) }} session={{}} /></LanguageProvider>);
  fireEvent.click(await screen.findByRole("button", { name: t(lang, "engagement.livePolls") }));
  fireEvent.click(screen.getByRole("button", { name: t(lang, "engagement.newPoll") }));
  const name = t(lang, "engagement.createDraft");
  expect(screen.getByRole("button", { name })).toHaveAccessibleDescription(t(lang, "engagement.pollTopicFirst"));
  const blocked = container.innerHTML;
  fireEvent.change(screen.getByLabelText(t(lang, "engagement.draftCompass")), { target: { value: "Shifts" } });
  expect(screen.getByRole("button", { name })).not.toHaveAttribute("aria-disabled");
  for (const width of [1280, 320]) {
    const before = (await boxes(blocked, width, [name]))[name];
    const after = (await boxes(container.innerHTML, width, [name]))[name];
    near(after, before, "x");
    near(after, before, "y");
  }
}, 60_000);

it("keeps Save policy level when Run selection's reason goes away", async () => {
  vi.spyOn(engagementApi, "loadStaff").mockResolvedValue({ surveys: [], livePolls: [], pulsePrompts: [], channels: [], members: [] });
  vi.spyOn(engagementApi, "loadWeeklySelection").mockResolvedValue({ items: [], policy: { enabled: false, cadenceDays: 7, minimumPoolSize: 5, selectionCount: 3 } });
  const { container } = render(<LanguageProvider lang="en"><StaffEngagement client={{ rpc: vi.fn(async () => ({ data: null, error: null })) }} session={{}} /></LanguageProvider>);
  fireEvent.click(await screen.findByRole("button", { name: t("en", "engagement.weeklyPool") }));
  const run = await screen.findByRole("button", { name: t("en", "engagement.runNow") });
  expect(run).toHaveAttribute("aria-disabled", "true");
  const names = [t("en", "engagement.savePolicy"), t("en", "engagement.runNow")];
  const blocked = container.innerHTML;
  fireEvent.click(screen.getByLabelText(t("en", "engagement.enableSelection")));
  await waitFor(() => expect(run).not.toHaveAttribute("aria-disabled"));
  for (const width of [1280, 320]) {
    const before = await boxes(blocked, width, names);
    const after = await boxes(container.innerHTML, width, names);
    for (const name of names) near(after[name], before[name], "y");
  }
}, 60_000);

it.each(["en", "es"])("keeps the empty board's Save name from sliding sideways on the first letter (%s)", async (lang) => {
  const data = structuredClone(fallbackData);
  Object.assign(data, { roles: ["coordinator"], tasks: [], workstreams: [] });
  const none = vi.fn(async () => null);
  const { container } = render(<LanguageProvider lang={lang}><TasksView data={data} onProfile={none} onAssistant={none} onCreateTask={none}
    onUpdateTask={none} onDeleteTask={none} onSendTaskMessage={none} onAddWorkstream={none} onRenameWorkstream={none}
    onPreviewMergeWorkstreams={none} onMergeWorkstreams={none} /></LanguageProvider>);
  const card = container.querySelector(".tasks-empty");
  const name = t(lang, "tasks.workstreamSave");
  expect(within(card).getByRole("button", { name })).toHaveAccessibleDescription(t(lang, "tasks.workstreamNeedsName"));
  // Drawn from the left edge at its natural width, as on the board.
  const draw = () => `<div class="tasks-screen"><div style="position:absolute;left:0;top:0;width:max-content">${card.outerHTML}</div></div>`;
  const blocked = draw();
  fireEvent.change(within(card).getByLabelText(t(lang, "tasks.workstreamName")), { target: { value: "Shifts" } });
  const before = (await boxes(blocked, 1280, [name]))[name];
  const after = (await boxes(draw(), 1280, [name]))[name];
  near(after, before, "x");
}, 60_000);
