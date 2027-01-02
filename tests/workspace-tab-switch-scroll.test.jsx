// UX-UG-AUDIT-WEB-MOTION-TRANSITIONS-HOVER-20261207 (#12831),
// coordination area, finding U01-203 (Union green, steward hat): a tab switch
// replaced the panel in one frame and reset the page to its top. A switch
// between two tabs of one page now keeps the reader's place, or brings the tab
// strip back into view when it had scrolled away above (the same jump as
// U04-R2-10 on the engagement sub-tabs); the Coordination panel fades in.
import { readFileSync } from "node:fs";
import { useEffect, useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RoutedTabLink, WorkspacePages, useRoutedTab, useWorkspace } from "../src/components/WorkspacePages.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { buildCoordinationActor } from "../src/lib/mi1CoordinationWiring.js";
import { OrganizationCoordinationDesk } from "../src/features/coordination/ui/OrganizationCoordinationDesk.jsx";

let scrollY = 0;
let scrollTo;

beforeEach(() => {
  scrollY = 0;
  Object.defineProperty(window, "scrollY", { configurable: true, get: () => scrollY });
  scrollTo = vi.fn((options) => { scrollY = typeof options === "object" ? options.top : options; });
  vi.stubGlobal("scrollTo", scrollTo);
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete window.scrollY;
  window.history.replaceState({}, "", "/m");
});

// The shell's navigate(): push the address, then scroll to the top, as App does.
function Router({ view, children, refuse = () => false }) {
  const [location, setLocation] = useState(() => window.location.href);
  useEffect(() => {
    const changed = () => setLocation(window.location.href);
    window.addEventListener("popstate", changed);
    return () => window.removeEventListener("popstate", changed);
  }, []);
  function navigate(_view, path, _focus, options = {}) {
    if (refuse(path)) return;
    window.history[options.replace ? "replaceState" : "pushState"]({}, "", path);
    setLocation(window.location.href);
    window.scrollTo({ top: 0, behavior: "instant" });
  }
  return <LanguageProvider lang="en"><WorkspacePages view={view} hat="steward" location={location} navigate={navigate}>{children}</WorkspacePages></LanguageProvider>;
}

function VotingTabs() {
  return <div role="group" aria-label="Votes" data-testid="strip">
    <RoutedTabLink group="voting" value="ballots" type="button">Ballots</RoutedTabLink>
    <RoutedTabLink group="voting" value="past" type="button">Past votes</RoutedTabLink>
  </div>;
}

function placeStrip(top) {
  screen.getByTestId("strip").getBoundingClientRect = () => ({ top, bottom: top + 48, left: 0, right: 600, width: 600, height: 48 });
}

function switchTo(name) {
  const tab = screen.getByRole("link", { name });
  tab.focus();
  fireEvent.click(tab);
}

describe("tab switch keeps the reader's place", () => {
  it("puts the reader back where they were when the strip is still in view", () => {
    window.history.replaceState({}, "", "/m/voting/ballots");
    render(<Router view="voting"><VotingTabs /></Router>);
    scrollY = 300;
    placeStrip(40);
    switchTo("Past votes");
    expect(window.location.pathname).toBe("/m/voting/past");
    expect(scrollTo).toHaveBeenLastCalledWith({ top: 300, behavior: "instant" });
    expect(scrollY).toBe(300);
  });

  it("brings the strip back to the top of the window when it had scrolled away above", () => {
    window.history.replaceState({}, "", "/m/voting/ballots");
    render(<Router view="voting"><VotingTabs /></Router>);
    scrollY = 8000;
    placeStrip(-7500);
    switchTo("Past votes");
    expect(scrollY).toBe(8000 - 7500 - 16);
  });

  it("leaves the shell's jump to the top alone when nothing was scrolled, and on the same tab", () => {
    window.history.replaceState({}, "", "/m/voting/ballots");
    render(<Router view="voting"><VotingTabs /></Router>);
    placeStrip(200);
    switchTo("Past votes");
    expect(scrollTo).toHaveBeenCalledTimes(1);
    expect(scrollTo).toHaveBeenLastCalledWith({ top: 0, behavior: "instant" });
  });
});

// Ledger 1551: a group's base address (/m/organize, /m/voting) shows its first
// tab without being a tab page, so the first switch from it landed at the top.
describe("a tab switch from the group's own address (ledger 1551)", () => {
  // My union's strip, as ProductHubView draws it: the caller's handler moves.
  function HubTabs() {
    const [tab, setTab] = useRoutedTab("hub", "organize");
    return <div role="group" aria-label="Organizing sections" data-testid="strip">
      {["organize", "voice", "library"].map((id) => <RoutedTabLink key={id} group="hub" value={id} type="button" aria-pressed={tab === id} onClick={() => setTab(id)}>{id}</RoutedTabLink>)}
    </div>;
  }

  it.each([
    ["My union", "/m/organize", "hub", HubTabs, "library", "/m/organize/library"],
    ["Voting", "/m/voting", "voting", VotingTabs, "Past votes", "/m/voting/past"],
  ])("keeps the reader's place on %s", (_name, base, view, Tabs, target, landed) => {
    window.history.replaceState({}, "", base);
    render(<Router view={view}><Tabs /></Router>);
    scrollY = 400;
    placeStrip(60);
    switchTo(target);
    expect(window.location.pathname).toBe(landed);
    expect(scrollTo).toHaveBeenLastCalledWith({ top: 400, behavior: "instant" });
    expect(scrollY).toBe(400);
  });

  it("keeps it too when the tab chosen is the one the address already shows", () => {
    window.history.replaceState({}, "", "/m/organize");
    render(<Router view="hub"><HubTabs /></Router>);
    scrollY = 400;
    placeStrip(60);
    switchTo("organize");
    expect(window.location.pathname).toBe("/m/organize/organize");
    expect(scrollY).toBe(400);
  });
});

describe("a refused tab switch (ledger 1362)", () => {
  function ShellNav() {
    const workspace = useWorkspace();
    return <button type="button" onClick={() => workspace.open("/m/settings", "settings")}>Settings</button>;
  }

  it("drops the saved place, so the next navigation keeps the shell's jump to the top", () => {
    window.history.replaceState({}, "", "/m/voting/ballots");
    render(<Router view="voting" refuse={(path) => path.startsWith("/m/voting/past")}><VotingTabs /><ShellNav /></Router>);
    scrollY = 300;
    placeStrip(40);
    switchTo("Past votes");
    expect(window.location.pathname).toBe("/m/voting/ballots");
    expect(scrollTo).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    expect(window.location.pathname).toBe("/m/settings");
    expect(scrollTo).toHaveBeenCalledTimes(1);
    expect(scrollTo).toHaveBeenLastCalledWith({ top: 0, behavior: "instant" });
    expect(scrollY).toBe(0);
  });
});

describe("coordination tab panel", () => {
  const actor = buildCoordinationActor({
    userId: "user-1", organizationId: "org-1", chapterId: "wor",
    membershipStatus: "active", selectedHat: "admin",
    organizationRoles: ["admin"], mfaSatisfied: true, sessionScope: "resolved",
  });
  const model = { state: "ready", organizationId: "org-1", staff: true, records: [], leaderboards: [], messages: [], resources: [], exportRuns: [], outreach: [] };

  it("restarts the panel fade on each tab switch and stays still on the first draw", () => {
    window.history.replaceState({}, "", "/m/coordination/missions");
    const { container } = render(<Router view="coordination"><OrganizationCoordinationDesk actor={actor} model={model} status="ready" /></Router>);
    const panel = () => container.querySelector(".coord-main");
    expect(panel()).not.toHaveAttribute("data-tab-swap");
    const tabs = screen.getAllByRole("tab");
    fireEvent.click(tabs[1]);
    expect(panel()).toHaveAttribute("data-tab-swap", "a");
    fireEvent.click(screen.getAllByRole("tab")[0]);
    expect(panel()).toHaveAttribute("data-tab-swap", "b");
  });

  // #12758 area 3: Proxy takes the Fern coordination layout and its own motion,
  // so the plain fade is left to a shell with no Fern layout.
  it("fades the panel only outside the Fern layout, behind no-preference", () => {
    const css = readFileSync("src/features/coordination/ui/organizationCoordination.css", "utf8");
    const motion = css.slice(css.lastIndexOf("@media (prefers-reduced-motion: no-preference)"));
    expect(motion).toContain('.sg-app:not([data-fern-layout]) .coord-main[data-tab-swap="a"] { animation-name: coord-tab-swap-a; }');
    expect(motion).toContain('.sg-app:not([data-fern-layout]) .coord-main[data-tab-swap="b"] { animation-name: coord-tab-swap-b; }');
    expect(css).toMatch(/@keyframes coord-tab-swap-a \{ from \{ opacity: 0; \} \}/);
  });
});
