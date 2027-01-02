// What the public demo's build loads when a visitor opens the demo.
import { describe, expect, it, vi } from "vitest";
import { buildDemoDataset, keepBookingsUpcoming } from "../src/demo/dataset.js";

describe("the public demo's data", () => {
  it("loads once, for everyone who asks, and can be asked again after a failure", async () => {
    vi.resetModules();
    const load = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue({ member: { id: "demo" } });
    vi.doMock("../src/data/demoDataset.js", () => ({ loadDemoDataset: load }));
    const { demoData, loadDemoData } = await import("../src/data/demoData.js");
    await expect(loadDemoData()).rejects.toThrow("offline");
    expect(demoData()).toBeNull();
    const [one, two] = await Promise.all([loadDemoData(), loadDemoData()]);
    expect(one).toBe(two);
    expect(demoData()).toBe(one);
    expect(load).toHaveBeenCalledTimes(2);
    vi.doUnmock("../src/data/demoDataset.js");
  });

  it.each(["2027-01-02T18:00:00Z", "2027-03-14T18:00:00Z", "2028-07-04T12:00:00Z"])("always has a one-on-one still to come, on a weekday at 10 AM (%s)", (iso) => {
    const now = new Date(iso);
    const booked = buildDemoDataset(now).appointments.find((item) => item.status === "confirmed");
    const days = (Date.parse(booked.startsAt) - now.getTime()) / 86_400_000;
    expect(days).toBeGreaterThan(-1);
    expect(days).toBeLessThan(10);
    expect(Date.parse(booked.endsAt)).toBeGreaterThan(now.getTime());
    const shown = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", hour: "numeric", minute: "2-digit", timeZoneName: "short" }).format(new Date(booked.startsAt));
    expect(shown).toMatch(/^(Mon|Tue|Wed|Thu|Fri)/);
    expect(booked.timeLabel).toBe(shown.split(" ").slice(-3).join(" ").replace(/\u202f/g, " "));
  });

  it("leaves a past or a future booking alone", () => {
    const rows = [{ status: "completed", startsAt: "2026-01-01T15:00:00Z", endsAt: "2026-01-01T15:30:00Z" }, { status: "confirmed", startsAt: "2030-01-01T15:00:00Z", endsAt: "2030-01-01T15:30:00Z" }];
    expect(keepBookingsUpcoming(rows, new Date("2027-01-02T00:00:00Z"))).toEqual(rows);
  });

  it("fills the desks that read their own records", () => {
    const { demoWorkspaces, adminDesk, product, rewards } = buildDemoDataset();
    expect(rewards.actionsYtd).toBeGreaterThan(0);
    expect(Object.keys(demoWorkspaces).sort()).toEqual(expect.arrayContaining(["accessHistory", "caseworkHub", "coordination", "knowledge", "memberOperations", "memberSupport", "payScale", "qaQuestions"]));
    expect(adminDesk.onboardingStepCount).toBeGreaterThan(0);
    expect(product.compassKnowledge.length).toBeGreaterThan(0);
  });
});
