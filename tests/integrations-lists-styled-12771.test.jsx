// BUG-UNIONGROUND-AUDIT-WEB-UNSTYLED-HTML-MODULES-20261207 (#12771), the
// integrations area (U09-63, U09-69, U09-71, U09-76, U09-102, U09-104,
// U09-107): browser discs before every service and endpoint row, the webhook
// delivery history as a raw numbered list, and the platform failover status as
// an indented definition list. These checks fail on that version.
import { readFileSync, readdirSync } from "node:fs";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { createActor } from "../src/features/integrations/authorization.js";
import { IntegrationControlPlane } from "../src/features/integrations/IntegrationControlPlane.jsx";
import { createIntegrationControlStore } from "../src/features/integrations/store.js";
import { t } from "../src/lib/i18n.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";

const DIR = "src/features/integrations";
const source = (name) => readFileSync(`${DIR}/${name}`, "utf8");
const ORG = "11111111-1111-4111-8111-111111111111";
const admin = () => createActor({ userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", selectedOrganizationId: ORG, roles: ["admin"], membershipStatus: "active", mfaSatisfied: true });

describe("the integrations pages draw no browser list markers (#12771)", () => {
  it("gives every list a class and takes the markers off every row list", () => {
    const css = source("integrations.css");
    expect(css).toMatch(/:where\(\.integration-rows\)\s*\{[^}]*list-style:\s*none/u);
    for (const file of readdirSync(DIR).filter((name) => name.endsWith(".jsx"))) {
      const jsx = source(file);
      // #12910: every list, with or without other attributes, carries
      // the row reset or the numbered steps class; none keeps the browser's.
      const unclassed = (jsx.match(/<(?:ul|ol)\b[^>]*>/gu) ?? []).filter((tag) => !/className="[^"]*\b(?:integration-rows|xus-steps)\b/u.test(tag));
      expect(unclassed, file).toEqual([]);
      if (/className="integration-/u.test(jsx)) expect(jsx, file).toContain('import "./integrations.css";');
    }
  });

  it.each(["en", "es"])("draws the delivery history as a table with a time, a status chip and attempts (%s)", async (lang) => {
    const base = createIntegrationControlStore();
    const data = base.getSnapshot(admin()).data;
    const store = { ...base, getSnapshot: () => ({ ok: true, data: {
      ...data,
      webhooks: [{ id: "hook", url: "https://hooks.example.com/union", events: ["case.opened"], active: true }],
      deliveries: [
        { id: "d1", eventName: "case.opened", status: "ok", attemptCount: 1, destinationHost: "hooks.example.com", createdAt: "2026-12-06T15:00:00Z" },
        { id: "d2", eventName: "case.updated", status: "dead", attemptCount: 5, destinationHost: "hooks.example.com", createdAt: null },
        { id: "d3", eventName: "case.opened", status: "queued", destinationHost: "hooks.example.com", createdAt: "2026-12-06T16:00:00Z" },
      ],
    } }) };
    render(<LanguageProvider lang={lang}><IntegrationControlPlane store={store} actor={admin()} /></LanguageProvider>);
    const region = await screen.findByRole("region", { name: t(lang, "integrations.history") });
    expect(region).toHaveClass("integration-history");
    expect(region).toHaveAttribute("tabindex", "0");
    const headers = within(region).getAllByRole("columnheader").map((cell) => cell.textContent);
    expect(headers).toEqual(["historyWhen", "historyEvent", "historyResult", "historyAttempts", "historyDestination"].map((key) => t(lang, `integrations.${key}`)));
    const [delivered, stopped] = within(region).getAllByRole("row").slice(1);
    expect(delivered.cells[2].querySelector(".cwk-chip")).toHaveClass("cwk-chip--live");
    expect(stopped.cells[2].querySelector(".cwk-chip")).toHaveClass("cwk-chip--new");
    expect(stopped.cells[0]).toHaveTextContent(t(lang, "integrations.historyNoTime"));
    expect(stopped.cells[3]).toHaveTextContent("5");
    // #12910: a missing attempt count is said in words, not a bare dash.
    const queued = within(region).getAllByRole("row")[3];
    expect(queued.cells[3]).toHaveTextContent(t(lang, "integrations.historyNoAttempts"));
    expect(queued.cells[3].textContent).not.toContain("—");
    // The endpoint row above it sits in a list with no markers.
    const endpoint = screen.getByText("https://hooks.example.com/union").closest("li");
    expect(endpoint.parentElement).toHaveClass("integration-rows");
  });
});
