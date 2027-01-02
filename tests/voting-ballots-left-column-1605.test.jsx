// Ledger 1605: on a wide
// screen the ballot cards sit at the top of the left column, so the side panel
// starts at the same height on Ballots and Past votes and switching tabs (by
// the tab, Back, Forward or a link) moves nothing.
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { clearDeviceParityState } from "../src/lib/deviceParity.js";
import { VotingView } from "../src/views/VotingView.jsx";

afterEach(() => { cleanup(); clearDeviceParityState(); window.history.replaceState(null, "", "/"); });

function renderVoting(path) {
  window.history.replaceState(null, "", path);
  return render(<LanguageProvider lang="en"><VotingView data={fallbackData} desktop demo onPlanAction={vi.fn()} /></LanguageProvider>);
}

describe("the Voting page holds still between Ballots and Past votes (ledger 1605)", () => {
  it("puts the ballot cards at the top of the left column, not above the columns", () => {
    const { container } = renderVoting("/m/voting");
    const grid = container.querySelector(".fern-voting__grid");
    expect(grid).not.toBeNull();
    const main = container.querySelector(".voting-columns > .voting-main");
    expect(main.contains(grid)).toBe(true);
    expect(container.querySelector(".voting-columns > .voting-rail, .voting-columns > aside")).not.toBeNull();
  });

  it("starts the columns right under the header on both tabs", () => {
    for (const path of ["/m/voting", "/m/voting/past"]) {
      const { container } = renderVoting(path);
      expect(container.querySelector(".voting-ph").nextElementSibling, path).toBe(container.querySelector(".voting-columns"));
      cleanup();
    }
  });
});
