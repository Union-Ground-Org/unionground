import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useActionPlanner } from "../src/features/compass/useActionPlanner.js";

// #15745: a save whose reply is lost. The plans are read again before anything
// more is saved: the same plan is not written twice, and the Steward's own
// save is not called a conflict with it.
function server(plans = []) {
  const db = { plans, answers: {}, lose: 0, down: false, saves: 0 };
  const rpc = vi.fn(async (name, args) => {
    if (db.down) throw new Error("offline");
    if (name === "steward_former_chapter_plans") return { data: { plans: [] } };
    let id = args.p_plan_id;
    if (args.p_action === "save") {
      const old = db.plans.find(plan => plan.id === id);
      if (old && old.revision !== args.p_revision) return { error: { code: "PT409" } };
      id ??= "plan-" + (db.plans.length + 1);
      db.saves += 1;
      db.plans = [{ id, title: args.p_title, revision: (old?.revision ?? 0) + 1, tasks: [] }, ...db.plans.filter(plan => plan.id !== id)];
      db.answers[id] = structuredClone(args.p_answers);
      if (db.lose) { db.lose -= 1; if (db.downAfter) db.down = true; throw new Error("reply lost"); }
    }
    return { data: { plans: db.plans, id: args.p_action === "list" ? null : id, answers: args.p_action === "open" ? db.answers[id] : null } };
  });
  return { db, rpc };
}
async function mount(rpc, extra = {}) {
  const access = { ...extra, organization: "org", chapter: "chap", temporary: false, client: async () => ({ rpc }), openTask: vi.fn() };
  const view = renderHook(() => useActionPlanner("en", "steward:chap", access));
  await waitFor(() => expect(rpc).toHaveBeenCalled());
  await waitFor(() => expect(view.result.current.work.busy).toBe(false));
  return () => view.result.current;
}
const write = (planner, name, value) => { act(() => planner().work.update({ name })); act(() => planner().change(value)); };
const save = planner => act(async () => { await planner().work.run("save"); });

describe("a lost reply to a save", () => {
  it("finds the first save that did arrive and says it is saved, once", async () => {
    const { db, rpc } = server();
    const planner = await mount(rpc);
    write(planner, "Nights", "Ask nights");
    db.lose = 1;
    await save(planner);
    expect(planner().work).toMatchObject({ message: "Plan saved", dirty: false, conflict: false });
    expect(planner().work.selected.id).toBe("plan-1");
    act(() => planner().change("Ask nights twice"));
    await save(planner);
    expect(db.plans).toHaveLength(1);
    expect(db.answers["plan-1"][0].value).toBe("Ask nights twice");
  });

  it("looks again before the next save when the plans could not be read, and writes no second copy", async () => {
    const { db, rpc } = server();
    const planner = await mount(rpc);
    write(planner, "Nights", "Ask nights");
    db.lose = 1; db.downAfter = true;
    await save(planner);
    expect(planner().work.message).toMatch(/Couldn’t confirm the save\. What you typed is still here/);
    expect(planner().work.dirty).toBe(true);
    await save(planner);
    expect(planner().work.message).toMatch(/Couldn’t confirm the save/);
    db.down = false;
    act(() => planner().change("Ask nights and days"));
    await save(planner);
    expect(db.plans).toHaveLength(1);
    expect(db.plans[0].revision).toBe(2);
    expect(db.answers["plan-1"][0].value).toBe("Ask nights and days");
    expect(planner().work.message).toBe("Plan saved");
  });

  it("does not call the Steward's own second save a conflict", async () => {
    const { db, rpc } = server();
    const planner = await mount(rpc);
    write(planner, "Nights", "Ask nights");
    await save(planner);
    act(() => planner().change("Ask days"));
    db.lose = 1; db.downAfter = true;
    await save(planner);
    db.down = false;
    await save(planner);
    expect(planner().work).toMatchObject({ message: "Plan saved", conflict: false, dirty: false });
    expect(db.plans).toHaveLength(1);
    expect(db.answers["plan-1"][0].value).toBe("Ask days");
  });

  it("offers Save again when nothing arrived, and still reports a real conflict", async () => {
    const { db, rpc } = server();
    const planner = await mount(rpc);
    write(planner, "Nights", "Ask nights");
    rpc.mockRejectedValueOnce(new Error("offline"));
    await save(planner);
    expect(planner().work.message).toBe("Not saved yet. What you typed is still here. Save again.");
    await save(planner);
    expect(db.saves).toBe(1);
    db.plans = [{ ...db.plans[0], revision: 9 }];
    db.answers["plan-1"] = db.answers["plan-1"].map((item, i) => i === 4 ? { value: "From another device", status: "done" } : item);
    act(() => planner().change("Ask days"));
    await save(planner);
    expect(planner().work.conflict).toBe(true);
    expect(planner().entry.value).toBe("Ask days");
  });

  it("does not call the Steward's own lost save a conflict when a task is linked next", async () => {
    const { db, rpc } = server();
    const base = rpc.getMockImplementation();
    rpc.mockImplementation(async (name, args) => {
      if (args.p_action !== "link" || db.down) return base(name, args);
      const plan = db.plans.find(row => row.id === args.p_plan_id);
      if (plan.revision !== args.p_revision) return { error: { code: "PT409" } };
      db.plans = [{ ...plan, revision: plan.revision + 1, tasks: [{ id: args.p_task_id, title: "Copy the roster", status: "open" }] }];
      return { data: { plans: db.plans, id: plan.id, answers: null } };
    });
    const planner = await mount(rpc);
    write(planner, "Nights", "Ask nights");
    await save(planner);
    act(() => planner().change("Ask days"));
    db.lose = 1; db.downAfter = true;
    await save(planner);
    db.down = false;
    await act(async () => { await planner().work.run("link", "task-1"); });
    expect(planner().work).toMatchObject({ conflict: false, unsaved: false });
    expect(planner().work.linked.map(task => task.id)).toEqual(["task-1"]);
    expect(db.answers["plan-1"][0].value).toBe("Ask days");
  });

  it("never takes an earlier lost plan for a new one started after it", async () => {
    const { db, rpc } = server();
    const planner = await mount(rpc);
    write(planner, "Nights", "Ask nights");
    db.lose = 1; db.downAfter = true;
    await save(planner);
    db.down = false;
    act(() => planner().work.choose("", true));
    write(planner, "Days", "Ask days");
    await save(planner);
    expect(db.plans.map(plan => plan.title).sort()).toEqual(["Days", "Nights"]);
    expect(db.answers["plan-1"][0].value).toBe("Ask nights");
  });
});

// A Steward appointed for one unit is refused by the database (42501). The
// refusal must not cost them what they typed.
describe("a refused save", () => {
  const refusal = { error: { code: "42501", message: "active steward access required" } };
  const refuse = (rpc, action) => { const base = rpc.getMockImplementation(); rpc.mockImplementation(async (name, args) => args.p_action === action ? refusal : base(name, args)); };
  const kept = (planner, name, value) => {
    expect(planner().entry.value).toBe(value);
    expect(planner().work).toMatchObject({ name, unsaved: true, busy: false });
    expect(planner().work.message).toMatch(/^Not saved\. We couldn’t confirm that you can save plans as a committee member in this campaign/);
  };

  it("keeps the answers and the name of a new plan, and has the sign-in checked", async () => {
    const { db, rpc } = server();
    const refused = vi.fn();
    const planner = await mount(rpc, { refused });
    act(() => planner().enter());
    write(planner, "Nights", "Ask nights");
    refuse(rpc, "save");
    await save(planner);
    kept(planner, "Nights", "Ask nights");
    expect(planner().open).toBe(true);
    expect(refused).toHaveBeenCalledTimes(1);
    expect(db.plans).toHaveLength(0);
    expect(planner().text()).toBe("Nights\n\nWhat’s happening at work?\nAsk nights");
  });

  it("keeps the edits to an existing plan, and saves them once it is allowed again", async () => {
    const { db, rpc } = server();
    const planner = await mount(rpc);
    act(() => planner().enter());
    write(planner, "Nights", "Ask nights");
    await save(planner);
    act(() => planner().change("Ask days"));
    const allowed = rpc.getMockImplementation();
    refuse(rpc, "save");
    await save(planner);
    kept(planner, "Nights", "Ask days");
    expect(planner().open).toBe(true);
    expect(planner().work.selected.id).toBe("plan-1");
    rpc.mockImplementation(allowed);
    await save(planner);
    expect(planner().work.message).toBe("Plan saved");
    expect(db.answers["plan-1"][0].value).toBe("Ask days");
  });

  it("keeps the text and says the task is gone, not that saving was refused", async () => {
    const { rpc } = server();
    const planner = await mount(rpc);
    write(planner, "Nights", "Ask nights");
    await save(planner);
    act(() => planner().change("Ask days"));
    rpc.mockResolvedValueOnce({ error: { code: "42501", message: "task unavailable" } });
    await act(async () => { await planner().work.run("link", "task-1"); });
    expect(planner().work.message).toMatch(/^Plan or task unavailable/);
    expect(planner().entry.value).toBe("Ask days");
    expect(planner().work).toMatchObject({ name: "Nights", unsaved: true });
  });

  it("offers the text as a new plan when the saved one is gone", async () => {
    const { rpc } = server();
    const planner = await mount(rpc);
    write(planner, "Nights", "Ask nights");
    await save(planner);
    act(() => planner().change("Ask days"));
    rpc.mockResolvedValueOnce({ error: { code: "42501", message: "plan unavailable" } });
    await save(planner);
    expect(planner().work).toMatchObject({ selected: null, name: "Nights", unsaved: true });
    expect(planner().work.message).toMatch(/^The saved plan is no longer available\. Your edits are here/);
    expect(planner().entry.value).toBe("Ask days");
  });

  it.each(["list", "open"])("keeps typed answers when the %s read of a catch-up is refused", async action => {
    const { db, rpc } = server();
    const access = active => ({ organization: "org", chapter: "chap", temporary: false, client: async () => ({ rpc }), openTask: vi.fn(), active });
    const view = renderHook(({ active }) => useActionPlanner("en", "steward:chap", access(active)), { initialProps: { active: true } });
    const planner = () => view.result.current;
    await waitFor(() => expect(planner().work.busy).toBe(false));
    act(() => planner().enter());
    write(planner, "Nights", "Ask nights");
    await save(planner);
    act(() => planner().change("Ask days"));
    db.plans = [{ ...db.plans[0], revision: 5 }];
    refuse(rpc, action);
    view.rerender({ active: false });
    view.rerender({ active: true });
    await waitFor(() => expect(planner().work.message).not.toBe("Plan saved"));
    await waitFor(() => expect(planner().work.busy).toBe(false));
    kept(planner, "Nights", "Ask days");
    expect(planner().open).toBe(true);
  });
});
