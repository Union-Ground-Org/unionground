import { render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { PulseExplorer } from "../src/features/pulse/ui/PulseExplorer.jsx";
import { pulseCopy } from "../src/features/pulse/pulseCopy.js";
import { AccessHistory } from "../src/features/accessHistory/ui/AccessHistory.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";
import { routePageName } from "../src/lib/routePageName.js";

// Ledger 1360, member page group (owner's visual audit, Dec 7, 2026): a member
// page that is loading names itself and holds the room its content takes, so
// nothing on the page jumps when the content arrives.

const en = (key, vars) => t("en", key, vars);

describe("member page waits (ledger 1360)", () => {
  it("names Pulse in the in-shell wait (U02-224), in English and Spanish", () => {
    expect(routePageName(en, "/m/pulse", "pulse", "member")).toBe("Pulse");
    expect(routePageName((key, vars) => t("es", key, vars), "/m/pulse", "pulse", "member")).toBe(t("es", "nav.pulse"));
  });

  it("draws Pulse's waiting cards with the filters, each holding its figure's room (U02-224)", async () => {
    const api = {
      isPreview: false,
      options: vi.fn(async () => ({ measures: ["my_actions", "published_actions", "meeting_turnout"], levels: ["chapter"], units: [] })),
      preview: vi.fn(() => new Promise(() => {})),
      history: null,
    };
    const view = render(<LanguageProvider lang="en"><PulseExplorer api={api} hat="member" now={() => new Date("2026-11-02T17:40:00Z")} /></LanguageProvider>);
    await screen.findByRole("group", { name: pulseCopy(en).filters });
    const cards = view.container.querySelectorAll(".pulse-grid > .pulse-card");
    expect(cards).toHaveLength(3);
    for (const card of cards) {
      expect(card).toHaveClass("pulse-card--loading");
      expect(card.querySelector(":scope > .pulse-note")).toHaveTextContent(pulseCopy(en).cardLoading);
    }
    const css = readFileSync("src/features/pulse/pulse.css", "utf8");
    expect(css).toMatch(/\.pulse-grid > \.pulse-card--loading > \.pulse-note \{ min-height: 159px; \}/);
  });

  it("puts access history's loading line in the header's message slot (U07-R2-35)", () => {
    const view = render(<AccessHistory lang="en" presentation={{ state: "loading", events: [] }} rangeDays={90} onRangeChange={() => {}} onRetry={() => {}} />);
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent(en("accessHistory.loadingBody"));
    expect(status.closest(".access-history__heading")).not.toBeNull();
    expect(view.container.querySelectorAll(".access-history__message")).toHaveLength(1);
  });

});
