import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { clearDeviceParityState } from "../src/lib/deviceParity.js";
import { CasesView } from "../src/views/CasesView.jsx";
import { CoordinatorView } from "../src/views/CoordinatorView.jsx";
import { TodayView } from "../src/views/TodayView.jsx";
import { NumbersView } from "../src/views/NumbersView.jsx";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";
import { seedDemoData } from "./fixtures/retired-pre-bot/src/data/demoSeed.js";

afterEach(() => clearDeviceParityState());

it("renders Member date-only deadlines from raw values and switches language on the mounted view", () => {
  const data = structuredClone(fallbackData);
  data.cases = [{ ...data.cases[0], deadlineValue: "2026-06-21", deadline: "STALE ENGLISH", overdue: true }];
  const view = (lang) => <LanguageProvider lang={lang}><CasesView data={data} /></LanguageProvider>;
  const { container, rerender } = render(view("en"));
  // #12758 area 2: both looks show the Fern case cards.
  const row = container.querySelector(".fern-case");
  expect(container.querySelector(".fern-case__deadline")).toHaveTextContent("Overdue — Jun 21");
  rerender(view("es"));
  expect(container.querySelector(".fern-case")).toBe(row);
  expect(container.querySelector(".fern-case__deadline")).toHaveTextContent("Vencido — 21 jun");
  expect(container.textContent).not.toContain("STALE ENGLISH");
  expect(data.cases[0].deadline).toBe("STALE ENGLISH");
});

it.each([
  ["case date", null, "Jul 22", "22 jul"],
  ["selected step", { kind: "step", dueOn: "2026-07-20", timeZone: "Pacific/Honolulu" }, "Jul 20", "20 jul"],
])("localizes Coordinator docket, queue and deadline chips on the mounted desk (%s)", async (_, nextDeadline, englishChip, spanishChip) => {
  const desk = structuredClone(fallbackData.coordinatorDesk);
  desk.cases = [{ ...desk.cases[0], deadline: "2026-07-22", deadlineLabel: "STALE ENGLISH", nextDeadline }];
  const api = { loadDesk: vi.fn().mockResolvedValue(desk) };
  const view = (lang) => <LanguageProvider lang={lang}><CoordinatorView data={{ member: { initials: "CC" } }} api={api} /></LanguageProvider>;
  const { container, rerender } = render(view("en"));
  await waitFor(() => expect(container.querySelector(".gq-docket__due")).toHaveTextContent(englishChip));
  const caption = container.querySelector(".gq-docket__due");
  expect(container.querySelector(".gq-duechip")).toHaveTextContent("Jul 22");
  rerender(view("es"));
  await waitFor(() => expect(container.querySelector(".gq-docket__due")).toHaveTextContent(spanishChip));
  expect(container.querySelector(".gq-duechip")).toHaveTextContent("22 jul");
  expect(container.textContent).not.toContain("STALE ENGLISH");
  expect(container.querySelector(".gq-due")).toHaveTextContent(spanishChip);
  rerender(view("en"));
  expect(container.querySelector(".gq-due")).toHaveTextContent(englishChip);
  expect(container.querySelector(".gq-docket__due")).toBe(caption);
});

it("localizes Home ballot closing instants in the starting zone with Spanish clock grammar", () => {
  const data = structuredClone(fallbackData);
  data.planItems = [{ ...data.planItems.find((item) => item.kind === "ballot"), closesAt: "2026-09-01T00:30:00Z", meta: "STALE ENGLISH", closed: false, receiptCode: null }];
  const view = (lang) => <LanguageProvider lang={lang}><TodayView data={data} desktop /></LanguageProvider>;
  const { container, rerender } = render(view("en"));
  expect(container.textContent).toContain("Closes Aug 31, 2026, 8:30 PM EDT");
  rerender(view("es"));
  expect(container.textContent).toMatch(/Cierra 31 ago 2026, 8:30 p\.\s*m\. EDT/);
  expect(container.textContent).not.toContain("STALE ENGLISH");
  expect(data.planItems[0].meta).toBe("STALE ENGLISH");
});

it("localizes stored workload instants in Eastern and never parses a preformatted label", () => {
  const data = structuredClone(fallbackData);
  data.workload.entries = [{ ...data.workload.entries[0], createdAt: "2026-06-30T00:30:00Z", dateLabel: "STALE ENGLISH" }];
  const view = (lang) => <LanguageProvider lang={lang}><NumbersView data={data} /></LanguageProvider>;
  const { container, rerender } = render(view("en"));
  expect(screen.getByText("Logged workplace conditions").closest(".reports-card").textContent).toContain("Jun 29");
  rerender(view("es"));
  expect(screen.getByText("Condiciones registradas en el centro de trabajo").closest(".reports-card").textContent).toContain("29 jun");
  expect(container.textContent).not.toContain("STALE ENGLISH");
});

it("supplies raw workload timestamps in the existing and expanded fixture shapes", () => {
  for (const data of [fallbackData, seedDemoData(fallbackData)]) {
    expect(data.workload.entries.length).toBeGreaterThan(0);
    for (const entry of data.workload.entries) expect(Number.isFinite(Date.parse(entry.createdAt))).toBe(true);
  }
});
