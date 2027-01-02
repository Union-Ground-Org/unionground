// BUG-UG-AUDIT-WEB-UNSTYLED-HTML-MODULES-20261207 (#12771, U09-17):
// the pay-scale table had rules only in Fern, so in Proxy it drew as bare
// browser HTML. These checks fail on that version: the table has rules that
// hold in every look, rates line up on the right, and a long scale scrolls
// inside a named region.
import { readFileSync } from "node:fs";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { createMemoryPayCatalog } from "../src/features/pay/index.js";
import { t } from "../src/lib/i18n.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { buildPayActor } from "../src/lib/mi1PayWiring.js";
import { PayToolsView } from "../src/views/PayToolsView.jsx";

const ORG = "11111111-1111-4111-8111-111111111111";
const source = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("the pay-scale table is styled in every look (#12771)", () => {
  it("has table rules outside any theme scope, imported by the pay view", () => {
    const css = source("../src/views/payTools.css");
    expect(source("../src/views/PayToolsView.jsx")).toContain('import "./payTools.css";');
    expect(css).not.toMatch(/data-workspace-theme/u);
    expect(css).toMatch(/\n\.mi1-pay__table td\s*\{[^}]*padding:[^}]*border-bottom:\s*1px solid var\(--divider\)/u);
    expect(css).toMatch(/\n\.mi1-pay__table th\s*\{[^}]*position:\s*sticky/u);
    expect(css).toMatch(/\n\.mi1-pay__table\s*\{[^}]*width:\s*100%/u);
    expect(css).toMatch(/\n\.mi1-pay__table-scroll\s*\{[^}]*max-block-size:[^}]*overflow:\s*auto/u);
  });

  it.each(["en", "es"])("draws the scale in a named scrolling region with rates aligned as numbers (%s)", async (lang) => {
    const catalog = createMemoryPayCatalog([
      { kind: "grade", organizationId: ORG, grade: "A", title: "Grade A", stepCount: 2 },
      { kind: "step", organizationId: ORG, grade: "A", effectiveOn: "2026-07-01", stepNumber: 1, hourlyRateCents: 3000 },
      { kind: "step", organizationId: ORG, grade: "A", effectiveOn: "2026-07-01", stepNumber: 2, hourlyRateCents: 3200 },
    ]);
    render(<LanguageProvider lang={lang}><PayToolsView
      actor={buildPayActor({ userId: "user-a", organizationId: ORG, membershipStatus: "active" })}
      api={{ loadCatalog: async () => ({ ok: true, catalog }) }}
    /></LanguageProvider>);
    fireEvent.click(screen.getByRole("button", { name: t(lang, "pay.tablesTab") }));
    const region = await screen.findByRole("region", { name: t(lang, "pay.tablesTab") });
    expect(region).toHaveClass("mi1-pay__table-scroll");
    expect(region).toHaveAttribute("tabindex", "0");
    const table = within(region).getByRole("table");
    expect(table).toHaveClass("mi1-pay__table");
    expect(within(table).getByRole("columnheader", { name: t(lang, "pay.hourlyRate") })).toHaveClass("mi1-pay__num");
    for (const header of within(table).getAllByRole("columnheader")) expect(header).toHaveAttribute("scope", "col");
    const rate = await within(table).findByText(/30[.,]00/u);
    expect(rate.closest("td")).toHaveClass("mi1-pay__num");
  });
});
