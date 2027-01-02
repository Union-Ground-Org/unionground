// UX-UG-AUDIT-WEB-LONG-LISTS-NO-PAGING-20261207 (#12795, U09-13,
// U09-16, U09-18): the pay-scale tab listed every grade, step and year in one
// table with no way to narrow it, and the estimate note came only after the
// whole scale. A long scale now has Grade and Year choices, Year starts on the
// current year, and the note sits above the table.
import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryPayCatalog } from "../src/features/pay/index.js";
import { t } from "../src/lib/i18n.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { buildPayActor } from "../src/lib/mi1PayWiring.js";
import { PayToolsView } from "../src/views/PayToolsView.jsx";

const ORG = "11111111-1111-4111-8111-111111111111";

// Three grades, four steps, three years: 36 fictional rates.
function scale(grades = ["A", "B", "C"], years = [2025, 2026, 2027]) {
  const rows = [];
  for (const grade of grades) {
    rows.push({ kind: "grade", organizationId: ORG, grade, title: `Grade ${grade}`, stepCount: 4 });
    for (const year of years) {
      for (let step = 1; step <= 4; step += 1) {
        rows.push({ kind: "step", organizationId: ORG, grade, effectiveOn: `${year}-07-01`, stepNumber: step, hourlyRateCents: 2500 + step * 100 + (year - 2025) * 50 });
      }
    }
  }
  return createMemoryPayCatalog(rows);
}

function renderTables(catalog, lang = "en") {
  render(<LanguageProvider lang={lang}><PayToolsView
    actor={buildPayActor({ userId: "user-a", organizationId: ORG, membershipStatus: "active" })}
    api={{ loadCatalog: async () => ({ ok: true, catalog }) }}
  /></LanguageProvider>);
  fireEvent.click(screen.getByRole("button", { name: t(lang, "pay.tablesTab") }));
}

const bodyRows = async (lang = "en") => within(await screen.findByRole("region", { name: t(lang, "pay.tablesTab") })).getAllByRole("row").slice(1);

describe("the pay-scale tab narrows a long scale (#12795)", () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-12-09T12:00:00-05:00")); });
  afterEach(() => { vi.useRealTimers(); });

  it("starts on the current year's rates, and Grade and Year narrow or widen the table", async () => {
    renderTables(scale());
    expect(await bodyRows()).toHaveLength(12);
    const filters = screen.getByRole("group", { name: "Narrow the pay scale" });
    const year = within(filters).getByLabelText("Year");
    expect(year).toHaveValue("2026");
    expect(within(year).getAllByRole("option").map((node) => node.textContent)).toEqual(["All years", "2027", "2026", "2025"]);
    expect(within(filters).getByText("Showing 12 of 36 rates")).toBeInTheDocument();
    fireEvent.change(within(filters).getByLabelText("Grade"), { target: { value: "B" } });
    const rows = await bodyRows();
    expect(rows).toHaveLength(4);
    for (const row of rows) expect(within(row).getAllByRole("cell")[0]).toHaveTextContent("B");
    fireEvent.change(year, { target: { value: "" } });
    expect(await bodyRows()).toHaveLength(12);
    expect(within(filters).getByText("Showing 12 of 36 rates")).toBeInTheDocument();
  });

  it("puts the estimate note above the table", async () => {
    renderTables(scale());
    const region = await screen.findByRole("region", { name: "Pay-scale tables" });
    const note = screen.getByText(t("en", "pay.disclaimer"));
    expect(note.compareDocumentPosition(region) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getAllByText(t("en", "pay.disclaimer"))).toHaveLength(1);
  });

  it("falls back to the latest year before today when the current year has no rates", async () => {
    renderTables(scale(["A", "B", "C", "D"], [2023, 2024]));
    expect(await screen.findByLabelText("Year")).toHaveValue("2024");
    expect(await bodyRows()).toHaveLength(16);
  });

  // Ledger 1557 (#13776 read): early in a year, a scale holding rates that
  // take effect later that year opens on the rates in force, last year's.
  it("starts on the rates in force, not on a later date in the same year", async () => {
    vi.setSystemTime(new Date("2026-03-02T12:00:00-05:00"));
    renderTables(scale());
    expect(await screen.findByLabelText("Year")).toHaveValue("2025");
    expect(await bodyRows()).toHaveLength(12);
  });

  it("starts on All years when no rate is in force yet", async () => {
    vi.setSystemTime(new Date("2026-03-02T12:00:00-05:00"));
    renderTables(scale(["A", "B", "C", "D"], [2026, 2027]));
    expect(await screen.findByLabelText("Year")).toHaveValue("");
    expect(await bodyRows()).toHaveLength(32);
  });

  it("shows a short scale whole, with no choices, in Spanish too", async () => {
    renderTables(scale(["A"], [2026]), "es");
    expect(await bodyRows("es")).toHaveLength(4);
    expect(screen.queryByRole("group", { name: "Acotar la escala salarial" })).toBeNull();
  });
});
