// @vitest-environment node
// #14628 (#14780): the palette's notice presenters
// load on demand. A success is kept; a failed load is dropped so the next
// palette opening asks again instead of replaying the stored rejection.
import { beforeEach, describe, expect, it, vi } from "vitest";

const presenters = { notificationBody: () => "body", notificationPresentation: () => ({ title: "t", body: "b" }), other: 1 };

let loadPaletteNotices;
beforeEach(async () => {
  vi.resetModules();
  ({ loadPaletteNotices } = await import("../src/lib/paletteNotices.js"));
});

describe("palette notice presenters", () => {
  it("keeps a successful load and hands back only the two presenters", async () => {
    const load = vi.fn(async () => presenters);
    const first = await loadPaletteNotices(load, 0);
    expect(first).toEqual({ notificationBody: presenters.notificationBody, notificationPresentation: presenters.notificationPresentation });
    expect(await loadPaletteNotices(load, 0)).toBe(first);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("retries once inside a load before giving up", async () => {
    const load = vi.fn().mockRejectedValueOnce(new Error("flaky")).mockResolvedValueOnce(presenters);
    expect((await loadPaletteNotices(load, 0)).notificationBody).toBe(presenters.notificationBody);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("drops a failed load so the next opening asks again", async () => {
    const load = vi.fn()
      .mockRejectedValueOnce(new Error("offline"))
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(presenters);
    await expect(loadPaletteNotices(load, 0)).rejects.toThrow("offline");
    expect(load).toHaveBeenCalledTimes(2);
    expect((await loadPaletteNotices(load, 0)).notificationPresentation).toBe(presenters.notificationPresentation);
    expect(load).toHaveBeenCalledTimes(3);
  });

  it("loads the real notice module by default", async () => {
    const real = await loadPaletteNotices();
    expect(typeof real.notificationBody).toBe("function");
    expect(typeof real.notificationPresentation).toBe("function");
  });
});
