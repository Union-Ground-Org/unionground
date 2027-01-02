// #16551: two alerts, one after the other, on a database that names no alerts yet.
// It knows neither the call that names the alert nor the five-argument send.
import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { useKeeper, KeptDraftsProvider } from "../src/lib/keptDrafts.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { MemberSupportView } from "../src/views/MemberSupportView.jsx";
import { checklist, first, second, offline, fixture, missing, ok, organization, reader } from "./helpers/emergencyResolveFixture";
vi.mock("../src/lib/sensitiveContentApi.js", async (o) => ({ ...await o(), sensitiveContentRpc: (c, n, a) => c.rpc(n, a) }));
const T1 = "2026-12-24T07:33:13.123456+00:00", T2 = "2026-12-24T09:10:00.654321+00:00";
// Today's Production: no attempt anywhere, five-argument send unknown, two alerts differ in time.
function today(entry) {
  const t = fixture(entry); t.revision = undefined; t.clock = T1; t.status = "alerted"; t.told = 1; t.log = [];
  const inner = t.rpc;
  t.rpc = async (name, args) => {
    t.log.push(name);
    if (name === "alert_member_emergency_steward") { t.sends.push({ ...args }); return "p_expected" in args ? missing : t.onSend(args); }
    const r = await inner(name, args);
    if (name === "get_member_support_workspace" && r.data) for (const row of r.data.emergencyChecklists) Object.assign(row, { alertedAt: t.clock, status: t.status, stewardsNotified: t.told, resolvedAt: t.status === "resolved" ? T1 : null });
    return r;
  };
  t.closeOk = async () => { t.status = "resolved"; if (!t.memberOnly) t.open = false; return ok({ id: checklist, status: "resolved", resolvedAt: T1 }); };
  t.nextAlert = () => { t.open = true; t.status = "alerted"; t.clock = T2; t.notes = second; };
  return t;
}
function Drafts({ children }) { return <KeptDraftsProvider keeper={useKeeper(reader)}>{children}</KeptDraftsProvider>; }
async function open(client) {
  const page = () => <LanguageProvider lang="en"><Drafts><MemberSupportView refreshKey={client.refreshKey} client={client} actor={{ userId: reader, selectedOrganizationId: organization, chapterId: "chapter-1", membershipStatus: "active", selectedHat: client.memberOnly ? "member" : "steward", chapterRoles: ["steward"], mfaSatisfied: true }} /></Drafts></LanguageProvider>;
  const view = render(page()); await act(async () => {});
  return { refresh: async () => { client.refreshKey = (client.refreshKey ?? 0) + 1; await act(async () => { view.rerender(page()); }); },
    press: async (name) => { await act(async () => { fireEvent.click(screen.getByRole("button", { name })); }); },
    on: (name) => { const b = screen.queryByRole("button", { name }); return Boolean(b?.matches(":enabled") && b.getAttribute("aria-disabled") !== "true"); },
    text: () => document.body.textContent };
}
it.each(["leading", "own"])("%s: A resolved, a stale read of A stays resolved, B shows open and closes by its own press", async (entry) => {
  const t = today(entry), action = entry === "own" ? "Mark alert resolved" : "Resolve alert"; t.answer = async () => { const r = await t.closeOk(); t.open = true; t.status = "alerted"; return r; };
  const v = await open(t); await v.press(action);
  expect(v.on(action)).toBe(false);
  t.nextAlert(); await v.refresh();
  expect(v.on(action)).toBe(true);
  expect(screen.queryAllByText(second).length + screen.queryAllByDisplayValue(second).length).toBeGreaterThan(0);
  t.answer = t.closeOk; await v.press(action);
  expect(t.calls.map((c) => c.rpc)).toEqual(["resolve_member_emergency_checklist", "resolve_member_emergency_checklist"]);
  expect(t.calls[0].p_idempotency_key).not.toBe(t.calls[1].p_idempotency_key);
});
it("own: a send runs once, by the four arguments, and reads as sent", async () => {
  const t = today("own"); t.status = "resolved"; let ran = 0;
  t.onSend = async () => { ran += 1; t.nextAlert(); return ok({ id: checklist, status: "alerted", alertedAt: T2, stewardsNotified: 1 }); };
  const v = await open(t); await v.press("Alert a committee member now");
  expect(ran).toBe(1); expect(t.sends).toHaveLength(2); expect(t.sends[1]).not.toHaveProperty("p_expected");
  expect(t.sends[0].p_idempotency_key).toBe(t.sends[1].p_idempotency_key);
  expect(v.text()).toMatch(/Urgent committee member alert sent/); expect(v.on("Committee member alerted")).toBe(false);
});
it.each([[false, /did not arrive/], [true, /Urgent committee member alert sent/]])("own: a lost answer, landed %s", async (landed, words) => {
  const t = today("own"); t.status = "resolved";
  t.onSend = async () => { if (landed) t.nextAlert(); return offline; };
  const v = await open(t); await v.press("Alert a committee member now");
  expect(v.text()).toMatch(/could not be confirmed/);
  await v.press("Check my alert"); expect(v.text()).toMatch(words);
  expect(t.sends).toHaveLength(2);
  if (!landed) expect(v.on("Alert a committee member now")).toBe(true);
});
it("own: reached nobody, sent again at once, reaches a Steward", async () => {
  const t = today("own"); t.status = "resolved"; let n = 0;
  t.onSend = async () => { n += 1; t.nextAlert(); t.told = n - 1; if (n === 2) t.clock = "2026-12-24T09:11:00.000001+00:00"; return ok({ id: checklist, status: "alerted", alertedAt: t.clock, stewardsNotified: n - 1 }); };
  const v = await open(t); await v.press("Alert a committee member now"); expect(v.text()).toMatch(/No committee member could be notified/); expect(v.on("Alert a committee member now")).toBe(true);
  await v.press("Alert a committee member now"); expect(n).toBe(2); expect(v.text()).toMatch(/Urgent committee member alert sent/);
});
it("short read alone: two alerts by time", async () => {
  const t = today("short"); const from = t.from.bind(t);
  t.from = (table) => { const q = from(table), then = q.then.bind(q); q.then = (d) => then((r) => d(r.data?.[0]?.alerted_at ? { ...r, data: r.data.map((x) => ({ ...x, alerted_at: t.clock })) } : r)); return q; };
  t.answer = async () => ok({ id: checklist, status: "resolved", resolvedAt: T1 });
  const v = await open(t); expect(v.on("Resolve alert")).toBe(true); await v.press("Resolve alert");
  expect(v.on("Resolve alert")).toBe(false); expect(screen.queryByText("No open alerts")).toBeNull();
  t.nextAlert(); await v.refresh(); expect(v.on("Resolve alert")).toBe(true); expect(screen.queryByText(second)).toBeTruthy(); expect(first).toBeTruthy();
});
it("own: a second send that reaches a Steward is believed before the page is read again (#16718)", async () => {
  const t = today("own"); t.status = "draft"; t.told = null; t.clock = null;
  t.onSend = async () => { t.nextAlert(); t.clock = T1; t.told = 0; return offline; };
  const v = await open(t); await v.press("Alert a committee member now");
  expect(v.text()).toMatch(/could not be confirmed/);
  await v.press("Save progress"); // the page now shows the first alert, which told nobody
  expect(v.on("Alert a committee member now")).toBe(true);
  let release; t.fullGate = new Promise((done) => { release = done; });
  t.onSend = async () => { t.clock = T2; t.told = 1; return ok({ id: checklist, status: "alerted", alertedAt: T2, stewardsNotified: 1 }); };
  await v.press("Alert a committee member now");
  expect(v.text()).toMatch(/Urgent committee member alert sent/);
  expect(v.text()).not.toMatch(/No committee member could be notified/);
  expect(v.on("Committee member alerted") || v.on("Alert a committee member now")).toBe(false);
  await act(async () => { release(); });
  expect(v.text()).not.toMatch(/No committee member could be notified/);
});
