import { render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DesktopRail } from "../src/components/DesktopRail.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { STAFF_PLANES } from "../src/lib/staffPlanes.js";
import { SETTINGS_PAGES, isCurrentRailRow } from "../src/lib/workspacePages.js";

// BUG-UNIONGROUND-AUDIT-WEB-RAIL-CURRENT-ROW-20261207 (#12769): the owner's
// audit of Dec 7, 2026 found the admin and president rail marking Requests on
// every Settings page (U05-102 and 23 more), because the Requests row was
// matched by its view (Settings) alone. One rule now: each address marks at
// most one row, and Requests is current only on Settings > Requests.
const PLANE = (key) => STAFF_PLANES.find((plane) => plane.key === key);
const SETTINGS_ADDRESSES = SETTINGS_PAGES.map((page) => page.path).filter((path) => path !== "/m/settings/requests");

beforeEach(() => {
  globalThis.ResizeObserver = class { observe() {} disconnect() {} };
});

afterEach(() => {
  delete globalThis.ResizeObserver;
  window.history.replaceState(null, "", "/");
});

function railAt(pathname, { hat, active = "settings" }) {
  window.history.replaceState(null, "", pathname);
  const planes = hat === "member" ? [] : [PLANE(hat)];
  const view = render(
    <LanguageProvider lang="en">
      <DesktopRail active={active} activeHat={hat} memberId={`current-row-${hat}`} staffPlanes={planes} deskEntrances={planes} onAsk={vi.fn()} renderMode="desktop" onNavigate={vi.fn()} />
    </LanguageProvider>,
  );
  const nav = view.container.querySelector("nav.desktop-rail") ?? view.container;
  const current = [...nav.querySelectorAll('[aria-current="page"]')].map((row) => row.querySelector(".desktop-rail__label")?.textContent ?? row.textContent);
  view.unmount();
  return current;
}

describe("the rail marks the open page and nothing else", () => {
  for (const hat of ["admin", "vp"]) {
    it(`${hat}: no Settings page but Requests marks the Requests row`, () => {
      for (const path of ["/m/settings", ...SETTINGS_ADDRESSES]) {
        expect(railAt(path, { hat }), path).not.toContain("Requests");
      }
      expect(railAt("/m/settings/requests", { hat })).toEqual(["Requests"]);
    });
  }

  it("member: every Settings page marks the one Settings row", () => {
    for (const path of ["/m/settings", "/m/settings/requests", ...SETTINGS_ADDRESSES]) {
      expect(railAt(path, { hat: "member" }), path).toEqual(["Settings"]);
    }
  });
});

describe("isCurrentRailRow", () => {
  const requests = { key: "requests", viewKey: "settings", path: "/m/settings/requests" };
  const workloadLog = { key: "workload-history", viewKey: "workload", path: "/m/workload/history" };
  const settings = { key: "settings", path: "/m/settings" };
  const stewardRequests = { key: "steward-requests", viewKey: "steward", path: "/m/steward", sectionId: "steward-requests" };

  it("a row for one page of a view is current on that page only", () => {
    expect(isCurrentRailRow(requests, "settings", "", "/m/settings/requests")).toBe(true);
    expect(isCurrentRailRow(requests, "settings", "", "/m/settings/notifications")).toBe(false);
    expect(isCurrentRailRow(requests, "settings", "", "/m/settings")).toBe(false);
    expect(isCurrentRailRow(requests, "settings", "settings-requests", "/m/settings")).toBe(true);
  });

  it("a tab row still marks every tab of its view, and a view row its whole view", () => {
    expect(isCurrentRailRow(workloadLog, "workload", "", "/m/workload/stats")).toBe(true);
    expect(isCurrentRailRow(settings, "settings", "", "/m/settings/language")).toBe(true);
    expect(isCurrentRailRow(settings, "today", "", "/m")).toBe(false);
  });

  it("a desk section row keeps its section rule", () => {
    expect(isCurrentRailRow(stewardRequests, "steward", "steward-requests", "/m/steward/requests")).toBe(true);
    expect(isCurrentRailRow(stewardRequests, "steward", "", "/m/steward")).toBe(false);
  });
});

it("one row at most is current on every Settings address, for every hat", () => {
  for (const hat of ["member", "admin", "vp"]) {
    for (const path of ["/m/settings", ...SETTINGS_PAGES.map((page) => page.path)]) {
      expect(railAt(path, { hat }).length, `${hat} ${path}`).toBeLessThanOrEqual(1);
    }
  }
});
