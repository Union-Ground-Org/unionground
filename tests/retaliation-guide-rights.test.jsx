import { readFileSync } from "node:fs";
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { createMemberSessionLoader, memberResourcesForRoute } from "../src/lib/memberSessionLoader.js";
import { RETALIATION_GUIDE_VIEWS, readGuideRights, useRetaliationGuideRights } from "../src/features/qa/useRetaliationGuideRights.js";

// #14158 (A5): a page opened directly (a link, a notice, a reload) never read
// the rights guides, so its retaliation link was missing until the member had
// been on Home or Know your rights.
const EMPTY = { lessonRecords: [] };
const GUIDES = { lessonRecords: [{ id: "retaliation", label: "Retaliation" }] };
const settle = () => act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
const start = (props) => renderHook((next) => useRetaliationGuideRights(next), { initialProps: { rights: EMPTY, view: "cases", scope: "member-a:1:org-a", ...props } });

describe("the rights guides for pages that link to the one on retaliation", () => {
  it.each(RETALIATION_GUIDE_VIEWS)("reads them once beside %s and keeps them for the next page", async (view) => {
    const load = vi.fn().mockResolvedValue(GUIDES);
    const hook = start({ view, load });
    expect(hook.result.current).toBe(EMPTY);
    await settle();
    expect(hook.result.current).toBe(GUIDES);
    hook.rerender({ rights: EMPTY, view: view === "qa" ? "voting" : "qa", scope: "member-a:1:org-a", load });
    await settle();
    expect(hook.result.current).toBe(GUIDES);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("asks for nothing on another page, without a member in the United States, or when the page has them", async () => {
    const load = vi.fn().mockResolvedValue(GUIDES);
    start({ view: "today", load });
    start({ scope: null, load });
    const hook = start({ rights: GUIDES, load });
    await settle();
    expect(load).not.toHaveBeenCalled();
    expect(hook.result.current).toBe(GUIDES);
  });

  it("leaves the page as it is when the read fails or finds none, and asks again on the next page", async () => {
    const load = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(EMPTY).mockResolvedValue(GUIDES);
    const hook = start({ load });
    await settle();
    expect(hook.result.current).toBe(EMPTY);
    hook.rerender({ rights: EMPTY, view: "voting", scope: "member-a:1:org-a", load });
    await settle();
    expect(hook.result.current).toBe(EMPTY);
    hook.rerender({ rights: EMPTY, view: "qa", scope: "member-a:1:org-a", load });
    await settle();
    expect(hook.result.current).toBe(GUIDES);
  });

  // The member's real loader keeps a failed read until it is told to retry.
  it("sends a new request on the next page after a failed read, through the real loader", async () => {
    const lessons = "table:member_rights_lessons";
    const sent = [];
    let down = true;
    const answer = (resource) => {
      sent.push(resource);
      if (resource === lessons) return down ? { data: null, error: { message: "unavailable" } }
        : { data: [{ id: "retaliation", label: "Retaliation", title: "If you are punished for speaking up", description: "", steps: [], script: "" }], error: null };
      if (resource === "table:member_profiles") return { data: { id: "member-a", first_name: "Marcus", full_name: "Marcus Greene", language: "en", chapter_id: "chapter-1" }, error: null };
      if (resource === "rpc:get_member_organization_configuration") return { data: { regionalFormats: { country: "US" } }, error: null };
      return { data: resource.startsWith("rpc:") ? null : [], error: null };
    };
    const query = (resource) => {
      const proxy = new Proxy(() => {}, { get: (_target, key) => {
        if (key !== "then") return () => proxy;
        const reply = Promise.resolve(answer(resource));
        return reply.then.bind(reply);
      } });
      return proxy;
    };
    const client = { from: (table) => query(`table:${table}`), rpc: (name) => Promise.resolve(answer(`rpc:${name}`)) };
    const loader = createMemberSessionLoader(client, { id: "member-a", email: "member@example.test" }, { nowMs: Date.UTC(2026, 11, 23) });
    const read = () => readGuideRights(loader, memberResourcesForRoute("rights"));
    const guides = (rights) => (rights?.lessonRecords ?? []).map((item) => item.id);
    const asked = () => sent.filter((resource) => resource === lessons).length;
    expect(guides(await read().catch(() => null))).toEqual([]);
    const failed = asked();
    expect(failed).toBeGreaterThan(0);
    down = false;
    expect(guides(await read())).toEqual(["retaliation"]);
    expect(asked()).toBe(failed + 1);
    // A read that worked is not sent again.
    await read();
    expect(asked()).toBe(failed + 1);
    loader.dispose();
  });

  it("never shows one member's guides to another, nor a read that lands after the member changed", async () => {
    let land;
    const load = vi.fn(() => new Promise((resolve) => { land = resolve; }));
    const hook = start({ load });
    await settle();
    const late = land;
    hook.rerender({ rights: EMPTY, view: "cases", scope: "member-b:2:org-b", load });
    await settle();
    late(GUIDES);
    await settle();
    expect(hook.result.current).toBe(EMPTY);
    land(GUIDES);
    await settle();
    expect(hook.result.current).toBe(GUIDES);
    hook.rerender({ rights: EMPTY, view: "cases", scope: null, load });
    expect(hook.result.current).toBe(EMPTY);
  });

  it("feeds every page that offers the link", () => {
    const app = readFileSync("src/App.jsx", "utf8");
    expect(app.match(/qaRetaliationGuideOpener\(guideRights,/g)).toHaveLength(RETALIATION_GUIDE_VIEWS.length - 2);
    expect(app).not.toContain("qaRetaliationGuideOpener(data");
    expect(app).toContain("<CasesView {...shared} retaliationGuide={qaRetaliationGuide(guideRights)}");
    // The Steward desk shows the words in place, so it needs no link.
    expect(app).toContain("<StewardView retaliationGuide={qaRetaliationGuide(guideRights)}");
    expect(app).toContain('readGuideRights(loader, memberResourcesForRoute("rights"))');
  });
});
