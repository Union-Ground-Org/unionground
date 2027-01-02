// #16060: a line or a tick the member took out stays out. The older saved text holds the rest of
// their words too, but it is not newer (#16718, follow-up).
import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { useKeeper, KeptDraftsProvider } from "../src/lib/keptDrafts.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { MemberSupportView } from "../src/views/MemberSupportView.jsx";
import { fixture, offline, ok, organization, reader, wire } from "./helpers/emergencyResolveFixture";
vi.mock("../src/lib/sensitiveContentApi.js", async (o) => ({ ...await o(), sensitiveContentRpc: (c, n, a) => c.rpc(n, a) }));
const OLD = "Room 4.\nMy witness is Rosa Example.", KEEP = "Room 4.";
function Shell({ client, shown = true }) { return <LanguageProvider lang="en"><KeptDraftsProvider keeper={useKeeper(reader)}>{shown ? <MemberSupportView client={client} actor={{ userId: reader, selectedOrganizationId: organization, chapterId: "chapter-1", membershipStatus: "active", selectedHat: "member", chapterRoles: [], mfaSatisfied: true }} /> : <p>Home</p>}</KeptDraftsProvider></LanguageProvider>; }
async function start({ alertLost = false, saveLost = false } = {}) {
  const t = fixture("own"); t.notes = OLD; let steps = [0, 1], status = "resolved", at; const alerts = [], saves = []; const inner = t.rpc;
  t.rpc = async (name, args) => {
    if (name === "alert_member_emergency_steward") { alerts.push(args.p_notes); if (alertLost) return offline;
      status = "alerted"; t.notes = args.p_notes; steps = args.p_completed_steps; t.revision = wire.b; at = "2026-12-24T09:10:00.654321+00:00";
      return ok({ id: "44444444-4444-4444-8444-444444444444", attemptId: wire.b, status: "alerted", alertedAt: at, stewardsNotified: 1, replayed: false, newerKept: false }); }
    if (name === "save_member_emergency_checklist") { saves.push([args.p_notes, args.p_completed_steps]); if (saveLost) return offline; t.notes = args.p_notes; steps = args.p_completed_steps; return ok({ id: "x" }); }
    const r = await inner(name, args);
    if (name === "get_member_support_workspace" && r.data) for (const row of r.data.emergencyChecklists) Object.assign(row, { status, stewardsNotified: 1, completedSteps: steps, ...(at ? { alertedAt: at } : {}) });
    return r;
  };
  const view = render(<Shell client={t} />); await act(async () => {});
  return { alerts, saves, t, field: () => document.querySelector("textarea")?.value, ticks: () => screen.getAllByRole("checkbox").map((b) => b.checked || b.getAttribute("aria-checked") === "true"),
    type: async (v) => { await act(async () => { fireEvent.change(document.querySelector("textarea"), { target: { value: v } }); }); }, tick: async (i) => { await act(async () => { fireEvent.click(screen.getAllByRole("checkbox")[i]); }); },
    press: async (name) => { await act(async () => { fireEvent.click(screen.getAllByRole("button", { name })[0]); }); await act(async () => {}); }, show: async (s) => { await act(async () => { view.rerender(<Shell client={t} shown={s} />); }); await act(async () => {}); } };
}
it("a removed line, saved, stays removed in the form", async () => { const v = await start(); await v.type(KEEP); await v.press("Save progress"); expect(v.saves[0][0]).toBe(KEEP); expect(v.field()).toBe(KEEP); });
it("an unticked step, saved, stays unticked", async () => { const v = await start(); await v.tick(1); await v.press("Save progress"); expect(v.saves[0][1]).toEqual([0]); expect(v.ticks().slice(0, 2)).toEqual([true, false]); });
it("a removed line, alert sent, stays removed", async () => { const v = await start(); await v.type(KEEP); await v.press("Alert a committee member now"); expect(v.field()).toBe(KEEP); });
it("a removed line, alert lost and sent again: the second alert does not carry it", async () => { const v = await start({ alertLost: true }); await v.type(KEEP); await v.press("Alert a committee member now"); await v.press("Alert a committee member now"); expect(v.alerts).toEqual([KEEP, KEEP]); });
it("a removed line, alert never landed, checked: stays removed", async () => { const v = await start({ alertLost: true }); await v.type(KEEP); await v.press("Alert a committee member now"); await v.press("Check my alert"); expect(v.field()).toBe(KEEP); });
