import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { BROWSER_HOOK_TIMEOUT } from "./helpers/browser-hook-timeout.js";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { TasksView } from "../src/views/TasksView.jsx";

let browser;
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const css = (await Promise.all(["sg-tokens.css", "styles.css"]
  .map(path => readFile(join(root, "src", path), "utf8")))).join("\n");
beforeAll(async () => { browser = await chromium.launch({ headless: true }); }, BROWSER_HOOK_TIMEOUT);
afterAll(async () => { await browser?.close(); });
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-08-15T12:00:00-04:00"));
});
afterEach(() => { vi.useRealTimers(); });

it.each([375, 390, 768, 1440])("keeps first, middle and last-day timeline targets inside the track at %i px", async width => {
  const data = structuredClone(fallbackData);
  const original = data.tasks[0];
  data.tasks = [
    ["First day", "2026-08-10", "2026-08-10"],
    ["Middle day", "2026-08-23", "2026-08-23"],
    ["Last day", "2026-09-06", "2026-09-06"],
    ["Full window", "2026-08-10", "2026-09-06"],
  ].map(([title, startDate, dueDate], index) => ({ ...original, id: `boundary-${index}`, title, startDate, dueDate, milestone: false }));
  const { container } = render(<LanguageProvider lang="en"><TasksView data={data} /></LanguageProvider>);
  fireEvent.click(screen.getByRole("button", { name: "Timeline", exact: true }));
  expect(container.querySelectorAll(".timeline-bar")).toHaveLength(4);

  const page = await browser.newPage({ viewport: { width, height: 900 } });
  try {
    // Rendered React markup and shipped CSS, not a duplicate bar calculation.
    await page.setContent(container.innerHTML);
    await page.addStyleTag({ content: css });
    for (const colorScheme of ["light", "dark"]) {
      await page.emulateMedia({ colorScheme });
      for (const bar of await page.locator(".timeline-bar").all()) {
        const bounds = await bar.evaluate(node => {
          const target = node.getBoundingClientRect(), track = node.parentElement.getBoundingClientRect();
          return { left: target.left - track.left, right: target.right - track.right,
            top: target.top - track.top, bottom: target.bottom - track.bottom, width: target.width, height: target.height,
            trackWidth: track.width, name: node.getAttribute("aria-label") };
        });
        // Fractional scrolling can subtract about 0.00003px from DOMRect.
        expect(bounds.width).toBeGreaterThanOrEqual(44 - 0.0001);
        expect(bounds.height).toBeGreaterThanOrEqual(44);
        expect(bounds.left).toBeGreaterThanOrEqual(-0.1);
        expect(bounds.right).toBeLessThanOrEqual(0.1);
        expect(bounds.top).toBeGreaterThanOrEqual(-0.1);
        expect(bounds.bottom).toBeLessThanOrEqual(0.1);
        if (bounds.name.startsWith("First day") || bounds.name.startsWith("Full window")) expect(Math.abs(bounds.left)).toBeLessThanOrEqual(0.1);
        if (bounds.name.startsWith("Last day") || bounds.name.startsWith("Full window")) expect(Math.abs(bounds.right)).toBeLessThanOrEqual(0.1);
        if (bounds.name.startsWith("Middle day")) {
          expect(bounds.left / bounds.trackWidth).toBeGreaterThan(0.4);
          expect(bounds.left / bounds.trackWidth).toBeLessThan(0.5);
        }
        await bar.focus();
        expect(await bar.evaluate(node => document.activeElement === node)).toBe(true);
      }
    }
  } finally { await page.close(); }
  fireEvent.click(screen.getByRole("button", { name: /^Last day, / }));
  expect(await screen.findByLabelText("Task title")).toHaveValue("Last day");
});

it("keeps the desktop Timeline recovery action visible while its date grid scrolls", async () => {
  const data = structuredClone(fallbackData);
  const { container } = render(
    <LanguageProvider lang="es">
      <div className="sg-app sg-app--desktop sg-app--tasks" data-workspace-theme="union-ground">
        <div className="sg-shell-body">
          <main className="app-column"><TasksView data={data} desktopShell /></main>
        </div>
      </div>
    </LanguageProvider>,
  );
  fireEvent.click(screen.getByRole("tab", { name: "Cronograma" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Buscar tareas" }), { target: { value: "no matching title" } });

  const page = await browser.newPage({ viewport: { width: 1024, height: 900 }, reducedMotion: "reduce" });
  try {
    await page.setContent(container.innerHTML);
    await page.addStyleTag({ content: css });
    const reset = page.getByRole("button", { name: "Mostrar todas las tareas de la campaña" });
    const initial = await reset.boundingBox();
    expect(initial.x).toBeGreaterThanOrEqual(0);
    expect(initial.x + initial.width).toBeLessThanOrEqual(1024);
    expect(initial.height).toBeGreaterThanOrEqual(44);
    const scrollLeft = await page.locator(".kan-timeline__scroll").evaluate(node => {
      node.scrollLeft = node.scrollWidth;
      return node.scrollLeft;
    });
    expect(scrollLeft).toBeGreaterThan(0);
    const afterScroll = await reset.boundingBox();
    expect(afterScroll.x).toBeCloseTo(initial.x);
    expect(afterScroll.y).toBeCloseTo(initial.y);
  } finally { await page.close(); }
});

// #12790 (U07-R2-24, U07-R2-26, U07-152, U07-157, U07-155): each row's day
// cells sit under the header's days (auto-placed cells used to skip the bar's
// columns and shift by its length), the whole month fits the desk without
// clipping a day, and a bar that began before the month says so at its edge.
it("lines every row's days up with the header and fits the month on the desk", async () => {
  const data = structuredClone(fallbackData);
  const original = data.tasks[0];
  data.tasks = [
    ["Member spotlight running since July", "2026-07-18", "2026-08-10"],
    ["Mid-month leaflet drop", "2026-08-12", "2026-08-16"],
    ["Late-month survey that runs on", "2026-08-27", "2026-09-04"],
  ].map(([title, startDate, dueDate], index) => ({ ...original, id: `align-${index}`, title, startDate, dueDate, milestone: false, archived: false }));
  const { container } = render(
    <LanguageProvider lang="en">
      <div className="sg-app sg-app--desktop sg-app--tasks" data-workspace-theme="union-ground">
        <div className="sg-shell-body">
          <main className="app-column"><TasksView data={data} desktopShell /></main>
        </div>
      </div>
    </LanguageProvider>,
  );
  fireEvent.click(screen.getByRole("tab", { name: "Timeline" }));
  const reset = screen.queryByRole("button", { name: "Show all chapter tasks" });
  if (reset) fireEvent.click(reset);
  expect(container.querySelectorAll(".kan-timeline__row")).toHaveLength(3);
  expect(container.querySelector(".kan-timeline__bar--from-before .kan-timeline__bar-edge")).not.toBeNull();
  expect(container.querySelector(".kan-timeline__bar--past-end .kan-timeline__bar-edge")).not.toBeNull();

  // The desk's content column at 1440 px beside the 302 px rail.
  const page = await browser.newPage({ viewport: { width: 1140, height: 900 }, reducedMotion: "reduce" });
  try {
    await page.setContent(container.innerHTML);
    await page.addStyleTag({ content: css });
    const result = await page.evaluate(() => {
      const head = [...document.querySelectorAll(".kan-timeline__day")];
      const scroll = document.querySelector(".kan-timeline__scroll");
      const rows = [...document.querySelectorAll(".kan-timeline__row")].map((row) => {
        const track = row.querySelector(".kan-timeline__track");
        const cells = [...track.querySelectorAll(":scope > i")];
        return {
          columns: getComputedStyle(track).gridTemplateColumns.split(" ").length,
          offsets: cells.map((cell, index) => Math.abs(cell.getBoundingClientRect().left - head[index].getBoundingClientRect().left)),
          weekendsMatch: cells.every((cell, index) => cell.classList.contains("kan-timeline__cell--weekend") === head[index].classList.contains("kan-timeline__day--weekend")),
        };
      });
      const clippedDays = head.filter((day) => [...day.children].some((child) => child.scrollWidth > day.clientWidth + 0.5)).length;
      return { days: head.length, rows, clippedDays, scrolls: scroll.scrollWidth > scroll.clientWidth + 0.5 };
    });
    expect(result.days).toBe(31);
    for (const row of result.rows) {
      expect(row.columns).toBe(31);
      expect(Math.max(...row.offsets)).toBeLessThan(0.5);
      expect(row.weekendsMatch).toBe(true);
    }
    expect(result.clippedDays).toBe(0);
    expect(result.scrolls).toBe(false);
  } finally { await page.close(); }
});

// #12790 (U07-141, U07-148, U07-151, U07-142, U07-149): in the desktop List a
// demo chapter's long key ("TV-TRANSPORT-FACILITIES-204") wrapped to four lines
// and ran under the title, and every title sat in a grey box cut at about 400
// px. The key keeps one line with its number showing, and the title has no box.
it("keeps a long task key on one line beside an unboxed title in the desktop List", async () => {
  const data = structuredClone(fallbackData);
  data.member = { ...data.member, chapterId: "tv-transport-facilities" };
  const original = data.tasks[0];
  data.tasks = [{ ...original, id: "key-1", taskNumber: 204, title: "Sign-up table at County Garage – Depot Road on Dec 12 for the overtime survey", archived: false }];
  const { container } = render(
    <LanguageProvider lang="en">
      <div className="sg-app sg-app--desktop sg-app--tasks" data-workspace-theme="union-ground">
        <div className="sg-shell-body">
          <main className="app-column"><TasksView data={data} desktopShell /></main>
        </div>
      </div>
    </LanguageProvider>,
  );
  fireEvent.click(screen.getByRole("tab", { name: "List" }));
  const reset = screen.queryByRole("button", { name: "Show all chapter tasks" });
  if (reset) fireEvent.click(reset);
  expect(screen.getByText("TV-TRANSPORT-FACILITIES-204")).toBeInTheDocument();

  const page = await browser.newPage({ viewport: { width: 1140, height: 900 }, reducedMotion: "reduce" });
  try {
    await page.setContent(container.innerHTML);
    await page.addStyleTag({ content: css });
    const result = await page.evaluate(() => {
      const row = document.querySelector(".kan-listrow");
      const key = row.querySelector(":scope > .kan-card__key");
      const number = key.querySelector(".kan-card__key-number");
      const title = row.querySelector(".kan-listrow__title");
      const k = key.getBoundingClientRect(), n = number.getBoundingClientRect(), tt = title.getBoundingClientRect();
      return {
        keyHeight: k.height, lineHeight: parseFloat(getComputedStyle(key).lineHeight) || parseFloat(getComputedStyle(key).fontSize) * 1.4,
        numberText: number.textContent, numberInside: n.right <= k.right + 0.5 && n.left >= k.left - 0.5,
        keyBeforeTitle: k.right <= tt.left + 0.5, titleBackground: getComputedStyle(title).backgroundColor,
        tooltip: key.getAttribute("title"),
      };
    });
    expect(result.keyHeight).toBeLessThan(result.lineHeight * 1.6);
    expect(result.numberText).toBe("204");
    expect(result.numberInside).toBe(true);
    expect(result.keyBeforeTitle).toBe(true);
    expect(result.titleBackground).toBe("rgba(0, 0, 0, 0)");
    expect(result.tooltip).toBe("TV-TRANSPORT-FACILITIES-204");
  } finally { await page.close(); }
});
