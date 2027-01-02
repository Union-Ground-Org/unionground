// Ledger 1314: someone who can read the Leadership & payroll timeline but not
// add to it saw the long timeline beside a column holding only the read-only note. The read-only timeline is now
// one column, with the note above it; an editor keeps the timeline beside the form.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { OrganizationIntelligenceView } from "../src/views/OrganizationIntelligenceView.jsx";
import { ORGANIZATION_INTELLIGENCE_PREVIEW_ORGANIZATION } from "./fixtures/retired-pre-bot/src/features/organizationIntelligence/preview.js";

const actor = (overrides = {}) => ({
  userId: "staff-1", organizationId: ORGANIZATION_INTELLIGENCE_PREVIEW_ORGANIZATION, selectedHat: "admin",
  organizationRoles: ["admin"], membershipStatus: "active", organizationStatus: "active", mfaSatisfied: true, ...overrides,
});

afterEach(() => cleanup());

async function openTimeline(who) {
  render(<OrganizationIntelligenceView actor={who} preview />);
  await screen.findAllByText("Statewide organization");
  fireEvent.click(screen.getByRole("button", { name: "Leadership & payroll" }));
  return document.querySelector(".oi-timeline").parentElement;
}

describe("the read-only timeline reads in one column", () => {
  it("puts the note above the timeline when the person cannot add entries", async () => {
    const wrap = await openTimeline(actor({ mfaSatisfied: false }));
    expect(wrap).toHaveClass("oi-stack");
    expect(wrap).not.toHaveClass("oi-split");
    expect(wrap.firstElementChild).toHaveClass("oi-callout");
    expect(wrap.children[1]).toHaveClass("oi-timeline");
    expect(wrap.querySelector("form")).toBeNull();
  });

  it("keeps the timeline beside the form for an editor", async () => {
    const wrap = await openTimeline(actor());
    expect(wrap).toHaveClass("oi-split");
    expect(wrap.querySelector(".oi-callout")).toBeNull();
    expect(screen.getByRole("heading", { name: "Add timeline event" })).toBeInTheDocument();
  });

  it("styles the one-column stack in the view's own sheet", () => {
    const css = readFileSync(resolve(process.cwd(), "src/features/organizationIntelligence/organization-intelligence.css"), "utf8");
    expect(css).toMatch(/\.oi-stack \{ display: grid; gap: 20px; \}/u);
  });
});
