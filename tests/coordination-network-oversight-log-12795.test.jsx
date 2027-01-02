// UX-UNIONGROUND-AUDIT-WEB-LONG-LISTS-NO-PAGING-20261207 (#12795, U05-8,
// U05-17): the network oversight log drew every event as its own card, so
// ~150 identical "Directory viewed / Access allowed" rows made the network
// page ~14,000 px tall. Back-to-back repeats now fold into one row with a
// count and a date range, ten rows a page.
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { buildCoordinationActor } from "../src/lib/mi1CoordinationWiring.js";
import { EMPTY_COORDINATION_EXTENSIONS } from "../src/features/coordination/contract.js";
import { CoordinationWorkflowPanels } from "../src/features/coordination/ui/CoordinationWorkflowPanels.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";

afterEach(cleanup);

const staff = buildCoordinationActor({
  userId: "user-1",
  organizationId: "org-1",
  membershipStatus: "active",
  selectedHat: "coordinator",
  organizationRoles: ["coordinator"],
  mfaSatisfied: true,
  sessionScope: "resolved",
});

const ready = { ...EMPTY_COORDINATION_EXTENSIONS, state: "ready", directory: [] };

function at(day, hour = 12) {
  return `2026-11-${String(day).padStart(2, "0")}T${String(hour).padStart(2, "0")}:00:00Z`;
}

// Newest first, as the read returns them: 42 directory views on Nov 9 back
// to Oct 30 (one block), then alternating single events to make 14 groups.
function events() {
  const rows = [];
  for (let index = 0; index < 42; index += 1) rows.push({ id: `view-${index}`, action: "directory_viewed", outcome: "allowed", actorOrganizationId: "org-1", createdAt: at(9 - Math.floor(index / 5), 20 - (index % 5)) });
  for (let index = 0; index < 13; index += 1) {
    rows.push({ id: `other-${index}`, action: index % 2 ? "message_sent" : "contact_requested", outcome: index % 3 ? "allowed" : "denied", actorOrganizationId: index % 2 ? "org-1" : "org-2", createdAt: "2026-10-01T12:00:00Z" });
  }
  return rows;
}

function renderLog(lang = "en", networkAccessEvents = events()) {
  const model = { state: "ready", organizationId: "org-1", staff: true, records: [], messages: [], resources: [], exportRuns: [], outreach: [], networkAccessEvents };
  render(<LanguageProvider lang={lang}><CoordinationWorkflowPanels tab="network" actor={staff} model={model} extensions={ready} busy={false} actions={{}} /></LanguageProvider>);
  return within(screen.getByRole("heading", { name: lang === "es" ? "Actividad de supervisión de la red" : "Network oversight activity" }).closest("section"));
}

describe("the network oversight log (#12795)", () => {
  it("folds back-to-back repeats into one row with a count and the dates they span", () => {
    const panel = renderLog();
    const rows = panel.getAllByRole("article");
    expect(rows).toHaveLength(10);
    const first = within(rows[0]);
    expect(first.getByText("Directory viewed")).toBeVisible();
    expect(rows[0]).toHaveTextContent("Access allowed · Initiated here · 42 times");
    expect(rows[0].querySelector("small").textContent).toMatch(/^Nov 1, 2026.* to Nov 9, 2026/u);
    expect(within(rows[1]).queryByText(/times/u)).toBeNull();
  });

  it("pages the rest of the groups", () => {
    const panel = renderLog();
    const pager = panel.getByRole("navigation", { name: "Network oversight activity pages" });
    expect(within(pager).getByText("Showing 1–10 of 14")).toBeInTheDocument();
    fireEvent.click(within(pager).getByRole("button", { name: "Next" }));
    expect(panel.getAllByRole("article")).toHaveLength(4);
  });

  it("shows a short log whole, with no pager, in Spanish too", () => {
    const panel = renderLog("es", events().slice(0, 45));
    expect(panel.queryByRole("navigation")).toBeNull();
    expect(panel.getAllByRole("article")[0]).toHaveTextContent("42 veces");
  });

  it("gives repeats that share one moment a single stamp, and keeps an unreadable date as it came", () => {
    const same = [0, 1, 2].map((index) => ({ id: `same-${index}`, action: "message_sent", outcome: "allowed", actorOrganizationId: "org-2", createdAt: at(3) }));
    const unreadable = [0, 1].map((index) => ({ id: `bad-${index}`, action: "contact_requested", outcome: "denied", actorOrganizationId: "org-1", createdAt: "not a date" }));
    const panel = renderLog("en", [...same, ...unreadable]);
    const rows = panel.getAllByRole("article");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("Received here · 3 times");
    expect(rows[0].querySelector("small").textContent).not.toMatch(/ to /u);
    expect(rows[1]).toHaveTextContent("2 times");
    expect(rows[1].querySelector("small").textContent).not.toMatch(/ to /u);
  });
});
