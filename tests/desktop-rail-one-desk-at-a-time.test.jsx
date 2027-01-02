import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DesktopRail } from "../src/components/DesktopRail.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { STAFF_PLANES } from "../src/lib/staffPlanes.js";

// REQ-UNIONGROUND-RAIL-ONE-DESK-AT-A-TIME-20261205: on the live origin the line
// under the name switches desks and lists only the desks the account holds;
// a desk's rows sit in groups named for the job, and a group folds when its
// label is pressed.
const STEWARD = STAFF_PLANES.find((plane) => plane.key === "steward");
const ADMIN = STAFF_PLANES.find((plane) => plane.key === "admin");
const MEMBER_ID = "one-desk-at-a-time";
const FOLD_KEY = `sg:member:${MEMBER_ID}:desktop-main-rail:collapsed`;

beforeEach(() => {
  globalThis.ResizeObserver = class { observe() {} disconnect() {} };
});

afterEach(() => {
  delete globalThis.ResizeObserver;
  window.localStorage.removeItem(FOLD_KEY);
});

function rail(props = {}, lang = "en") {
  const onNavigate = props.onNavigate ?? vi.fn();
  const view = render(
    <LanguageProvider lang={lang}>
      <DesktopRail active="today" activeHat="member" memberId={MEMBER_ID} staffPlanes={[STEWARD, ADMIN]} deskEntrances={[STEWARD, ADMIN]} onAsk={vi.fn()} renderMode="desktop" {...props} onNavigate={onNavigate} />
    </LanguageProvider>,
  );
  return { ...view, onNavigate };
}

describe("the desk switch under the name", () => {
  it("lists Member and only the held desks, and opens the chosen desk", () => {
    const { onNavigate } = rail();
    expect([...document.querySelectorAll(".desktop-rail__grouplabel")].map((node) => node.textContent)).not.toContain("Desks");
    expect(screen.queryByRole("link", { name: "Committee" })).toBeNull();
    const trigger = screen.getByRole("button", { name: "Working as Worker" });
    expect(trigger).toHaveAttribute("aria-haspopup", "menu");
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    const menu = screen.getByRole("menu", { name: "Desks" });
    expect(within(menu).getAllByRole("menuitemradio").map((item) => [item.textContent, item.getAttribute("aria-checked")]))
      .toEqual([["Worker", "true"], ["Committee", "false"], ["Admin", "false"]]);
    fireEvent.click(within(menu).getByRole("menuitemradio", { name: "Committee" }));
    expect(onNavigate).toHaveBeenCalledWith("steward", "/m/steward", "");
    expect(screen.queryByRole("menu", { name: "Desks" })).toBeNull();
    expect(trigger).toHaveFocus();
  });

  it("works by keyboard and closes on Escape with focus back on the line", () => {
    const { onNavigate } = rail({ active: "steward", activeHat: "steward" });
    const trigger = screen.getByRole("button", { name: "Working as Committee" });
    trigger.focus();
    fireEvent.keyDown(trigger, { key: "ArrowDown" });
    const items = within(screen.getByRole("menu", { name: "Desks" })).getAllByRole("menuitemradio");
    expect(items[1]).toHaveFocus();
    fireEvent.keyDown(items[1], { key: "End" });
    expect(items[2]).toHaveFocus();
    fireEvent.keyDown(items[2], { key: "Escape" });
    expect(screen.queryByRole("menu", { name: "Desks" })).toBeNull();
    expect(trigger).toHaveFocus();
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it("choosing the desk already worn navigates nowhere", () => {
    const { onNavigate } = rail({ active: "steward", activeHat: "steward" });
    fireEvent.click(screen.getByRole("button", { name: "Working as Committee" }));
    fireEvent.click(within(screen.getByRole("menu", { name: "Desks" })).getByRole("menuitemradio", { name: "Committee" }));
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it("is plain text for a person with only Member, and on the SAMPLE origin's hat selector", () => {
    const { unmount } = rail({ staffPlanes: [], deskEntrances: [] });
    expect(screen.getByText("Working as Worker")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Working as/ })).toBeNull();
    unmount();
    rail({ demo: true, memberId: null, deskEntrances: [], staffPlanes: [STEWARD], onSwitchHat: vi.fn(() => true) });
    expect(screen.queryByRole("button", { name: /^Working as/ })).toBeNull();
  });

  it("says it in Spanish", () => {
    rail({}, "es");
    fireEvent.click(screen.getByRole("button", { name: "Trabajando como Trabajador" }));
    expect(screen.getByRole("menu", { name: "Escritorios" })).toBeInTheDocument();
  });

  it("becomes one icon control in the folded rail", () => {
    window.localStorage.setItem(FOLD_KEY, "true");
    const { onNavigate } = rail({ active: "steward", activeHat: "steward" });
    expect(document.querySelector(".desktop-rail")).toHaveAttribute("data-collapsed", "true");
    const trigger = screen.getByRole("button", { name: "Switch desk, working as Committee" });
    fireEvent.click(trigger);
    fireEvent.click(within(screen.getByRole("menu", { name: "Desks" })).getByRole("menuitemradio", { name: "Worker" }));
    expect(onNavigate).toHaveBeenCalledWith("today", "/m", "");
  });
});

describe("a desk's groups named for the job", () => {
  const labels = () => [...document.querySelectorAll(".desktop-rail__grouptoggle")].map((node) => node.textContent);

  // Folds live only in page memory (never browser storage, which would be an
  // undisclosed storage key), so each case uses its own person.
  const storedKeys = () => Object.keys(window.localStorage).concat(Object.keys(window.sessionStorage)).filter((key) => key.includes("folded"));

  it("draws the steward's groups as buttons that fold and remember it while the page is open", () => {
    const { unmount } = rail({ active: "steward", activeHat: "steward", memberId: "fold-remember" });
    expect(labels()).toEqual(["Today", "Issues", "Workers", "Campaign", "More"]);
    const cases = screen.getByRole("button", { name: "Issues" });
    expect(cases).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("link", { name: "Your issues" })).toBeInTheDocument();
    fireEvent.click(cases);
    expect(cases).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("link", { name: "Your issues" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Forms review" })).toBeNull();
    expect(storedKeys()).toEqual([]);
    unmount();
    rail({ active: "steward", activeHat: "steward", memberId: "fold-remember" });
    expect(screen.getByRole("button", { name: "Issues" })).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(screen.getByRole("button", { name: "Issues" }));
    expect(screen.getByRole("link", { name: "Your issues" })).toBeInTheDocument();
  });

  it("keeps one person's folds away from another person's rail", () => {
    const { unmount } = rail({ active: "steward", activeHat: "steward", memberId: "fold-person-a" });
    fireEvent.click(screen.getByRole("button", { name: "Issues" }));
    unmount();
    rail({ active: "steward", activeHat: "steward", memberId: "fold-person-b" });
    expect(screen.getByRole("button", { name: "Issues" })).toHaveAttribute("aria-expanded", "true");
  });

  it("keeps the open page's row inside a folded group", () => {
    rail({ active: "steward", activeHat: "steward", memberId: "fold-open-row" });
    fireEvent.click(screen.getByRole("button", { name: "Today" }));
    expect(screen.getByRole("button", { name: "Today" })).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("link", { name: /^Committee desk/ })).toHaveAttribute("aria-current", "page");
    expect(screen.queryByRole("link", { name: "One-on-ones" })).toBeNull();
  });

  it("shows every row's icon in the folded rail whatever groups are folded", () => {
    const { unmount } = rail({ active: "steward", activeHat: "steward", memberId: "fold-compact" });
    for (const name of ["Today", "Issues", "Workers", "Campaign", "More"]) fireEvent.click(screen.getByRole("button", { name }));
    unmount();
    window.localStorage.setItem("sg:member:fold-compact:desktop-main-rail:collapsed", "true");
    try {
      rail({ active: "steward", activeHat: "steward", memberId: "fold-compact" });
      expect(document.querySelector(".desktop-rail__grouptoggle")).toBeNull();
      expect(screen.getByRole("link", { name: "Your issues" })).toBeInTheDocument();
      expect(screen.getByRole("link", { name: "One-on-ones" })).toBeInTheDocument();
    } finally {
      window.localStorage.removeItem("sg:member:fold-compact:desktop-main-rail:collapsed");
    }
  });
});
