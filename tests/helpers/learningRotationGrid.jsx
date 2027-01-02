// #9446. Registered by ten-zone-grid.test.jsx with its fake clock and cleanup.
import { createElement } from "react";
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { createLearningHomeController, createMemoryLearningNextStore } from "../../apps/mobile/src/features/learning/learningControllers.ts";
import { useLearningHome } from "../../src/features/learningContent/hooks.js";
import { learningRotationStorageKey } from "../../src/features/learningContent/model.js";
import { GroupTimeZonesProvider } from "../../src/lib/groupTimeZones.js";
import { addDays } from "../../src/lib/zoneTime.js";
import { ZONE_MIDNIGHTS } from "./tenZoneGrid.js";

const scope = { userId: "member", organizationId: "org", chapterId: "open", locale: "en" };
const key = learningRotationStorageKey(scope);
const policy = { ...scope, version: "v1", quotesEnabled: true, lessonsEnabled: false, homeHidden: false };
function batch(locale = "en", endsAt = null) {
  const items = ["a", "b", "c"].map((id) => ({
    id, locale, kind: "quote", title: id, body: id, priority: 0, status: "published", locale_state: "reviewed",
    scope: "platform", starts_at: "2026-01-01T00:00:00Z", ends_at: id === "c" ? endsAt : null,
  }));
  return { getPolicy: async () => policy, listContent: vi.fn(async () => ({ items })) };
}

async function web(api, zones, locale = "en") {
  const member = { ...scope, locale };
  localStorage.removeItem(learningRotationStorageKey(member));
  const hook = renderHook(() => useLearningHome(api, member, { status: "ready", policy }), {
    wrapper: ({ children }) => createElement(GroupTimeZonesProvider, { value: { zones } }, children),
  });
  await act(async () => {});
  return hook;
}
async function phone(api, locale = "en") {
  const home = createLearningHomeController({
    ...scope, locale, api, nextStore: createMemoryLearningNextStore(), captureGuard: () => () => true,
  });
  await home.refreshPolicy();
  return home;
}
const clocks = (zone) => ({
  released: true, organization: { timeZone: "Asia/Tokyo" }, units: [],
  chapters: [{ chapterId: "open", timeZone: "Europe/Berlin" }],
  memberClock: { chapterId: "open", timeZone: zone },
});

describe("Home learning rotation", () => {
  it.each(["en", "es"])("resets Next at each member midnight on both clients (%s)", async (locale) => {
    for (const { zone, day, before } of ZONE_MIDNIGHTS) {
      vi.setSystemTime(before);
      const api = batch(locale);
      const hook = await web(api, clocks(zone), locale);
      const home = await phone(api, locale);
      try {
        const storageKey = learningRotationStorageKey({ ...scope, locale });
        act(() => hook.result.current.next());
        expect(JSON.parse(localStorage.getItem(storageKey)).day, zone).toBe(addDays(day, -1));
        home.setViewerZone(zone);
        home.next();
        expect([hook.result.current.position, home.view().position]).toEqual([2, 2]);
        const tick = home.getSnapshot().tick;
        await act(() => vi.advanceTimersByTimeAsync(1_000));
        expect(home.getSnapshot().tick).toBe(tick + 1);
        expect([hook.result.current.position, home.view().position], zone).toEqual([1, 1]);
        act(() => hook.result.current.next());
        home.next();
        expect(JSON.parse(localStorage.getItem(storageKey))).toEqual({ day, index: 1 });
        expect(JSON.parse(home.getSnapshot().storedRotation)).toEqual({ day, index: 1 });
        expect(home.view().current.id).toBe(hook.result.current.item.id);
      } finally {
        hook.unmount();
        home.dispose();
      }
    }
  });

  it("uses the held clock on the web and ignores a different chapter’s member clock after a switch", async () => {
    vi.setSystemTime(new Date("2027-03-15T02:00:00Z"));
    const zones = { released: false };
    const api = batch();
    const hook = await web(api, zones);
    act(() => hook.result.current.next());
    expect(JSON.parse(localStorage.getItem(key)).day).toBe("2027-03-14");
    Object.assign(zones, clocks("America/Los_Angeles"));
    zones.memberClock.chapterId = "other";
    hook.rerender();
    expect(hook.result.current.position).toBe(1);
    act(() => hook.result.current.next());
    expect(JSON.parse(localStorage.getItem(key)).day).toBe("2027-03-15");
    Object.assign(zones, clocks("Mars/Olympus"));
    hook.rerender();
    act(() => hook.result.current.next());
    expect(JSON.parse(localStorage.getItem(key))).toEqual({ day: "2027-03-15", index: 2 });
    expect(api.listContent).toHaveBeenCalledTimes(1);
  });

  it("rearms the phone after expiry, held midnight and a group switch without fetching again", async () => {
    vi.setSystemTime(new Date("2027-03-15T03:59:58Z"));
    const api = batch("en", "2027-03-15T03:59:59Z");
    const home = await phone(api);
    try {
      home.next();
      expect(JSON.parse(home.getSnapshot().storedRotation).day).toBe("2027-03-14");
      await vi.advanceTimersByTimeAsync(2_000);
      expect(home.getSnapshot().tick).toBe(2);
      expect(home.view().position).toBe(1);
      home.setViewerZone("America/Los_Angeles");
      home.next();
      expect(JSON.parse(home.getSnapshot().storedRotation).day).toBe("2027-03-14");
      const tick = home.getSnapshot().tick;
      await vi.advanceTimersByTimeAsync(3 * 3_600_000);
      expect(home.getSnapshot().tick).toBe(tick + 1);
      expect(home.view().position).toBe(1);
      expect(api.listContent).toHaveBeenCalledTimes(1);
    } finally {
      home.dispose();
    }
  });
});
