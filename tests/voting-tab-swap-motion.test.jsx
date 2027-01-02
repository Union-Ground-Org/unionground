// UX-UG-AUDIT-WEB-MOTION-TRANSITIONS-HOVER-20261207 (#12831), voting
// area, finding U02-R2-79 (Union green, member hat): Ballots and Past votes
// swapped the whole list in one frame. The list column (desktop) and stack
// (phone) now fade in on each switch; the header, tab strip and rail do not.
import { readFileSync } from "node:fs";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { clearDeviceParityState } from "../src/lib/deviceParity.js";
import { WorkspaceThemeContext } from "../src/lib/workspaceTheme.js";
import { VotingView } from "../src/views/VotingView.jsx";

const open = {
  id: "ballot-coverage",
  kind: "ballot",
  title: "Coverage proposal",
  closesAt: "2090-07-20T02:30:00Z",
  timeZone: "America/Los_Angeles",
  options: [{ id: "adopt", label: "Adopt" }, { id: "defer", label: "Defer" }],
  quorum: { totalVotes: 9, quorumTarget: 20 },
};
const past = { ...open, id: "ballot-budget", title: "Closed budget proposal", closed: true, results: [{ optionId: "adopt", label: "Adopt", votes: 3 }] };

function setup(desktop) {
  return render(
    <LanguageProvider lang="en">
      <WorkspaceThemeContext.Provider value="union-ground">
        <VotingView desktop={desktop} onPlanAction={() => {}} data={{ planItems: [open, past] }} />
      </WorkspaceThemeContext.Provider>
    </LanguageProvider>,
  );
}

afterEach(() => clearDeviceParityState());

describe("voting: Ballots and Past votes switch", () => {
  it.each([[true, ".voting-main"], [false, ".voting-stack"]])("restarts the list fade on each switch and stays still on first load (desktop %s)", (desktop, selector) => {
    const { container } = setup(desktop);
    const list = () => container.querySelector(selector);
    expect(list()).not.toHaveAttribute("data-tab-swap");
    fireEvent.click(screen.getByRole("button", { name: "Past votes" }));
    expect(list()).toHaveAttribute("data-tab-swap", "a");
    expect(screen.getByRole("button", { name: /Closed budget proposal/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Ballots" }));
    expect(list()).toHaveAttribute("data-tab-swap", "b");
    fireEvent.click(screen.getByRole("button", { name: "Ballots" }));
    expect(list()).toHaveAttribute("data-tab-swap", "b");
  });

  it("fades only the list in Union green, behind no-preference, and leaves the phone's help cards still", () => {
    const css = readFileSync("src/views/votingTabMotion.css", "utf8");
    const motion = css.slice(css.indexOf("@media (prefers-reduced-motion: no-preference)"));
    const scope = '.sg-app:not([data-fern-layout]) :is(.voting-main, .voting-stack)';
    expect(motion).toContain(`${scope}[data-tab-swap="a"] > :not(.voting-phone-info) { animation-name: voting-tab-swap-a; }`);
    expect(motion).toContain(`${scope}[data-tab-swap="b"] > :not(.voting-phone-info) { animation-name: voting-tab-swap-b; }`);
    expect(css).toMatch(/@keyframes voting-tab-swap-a \{ from \{ opacity: 0; \} \}/);
    expect(css).toMatch(/@keyframes voting-tab-swap-b \{ from \{ opacity: 0; \} \}/);
    expect(readFileSync("src/views/VotingView.jsx", "utf8")).toContain('import "./votingTabMotion.css";');
  });
});
