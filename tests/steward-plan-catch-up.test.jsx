import { act, renderHook, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { useActionPlanner } from "../src/features/compass/useActionPlanner.js";

// #14473: another planner view (Tasks, task detail, Compass)
// saves or relinks the same plan. When this view lists plans again it must
// catch up to the new revision, but never overwrite the steward's own
// unsaved answers; only a real competing answer edit may end in PT409.
const blank = () => Array.from({ length: 13 }, () => ({ value: "", status: "" }));

function server() {
  const db = { title: "Shifts", revision: 1, answers: blank(), tasks: [] };
  db.answers[0] = { value: "Ask nights", status: "done" };
  const row = () => ({ id: "p", title: db.title, revision: db.revision, tasks: db.tasks });
  const rpc = vi.fn(async (name, args) => {
    if (name === "steward_former_chapter_plans") return { data: { plans: [] } };
    const action = args.p_action;
    if (action !== "list" && action !== "open" && args.p_revision !== db.revision) return { error: { code: "PT409" } };
    if (action === "save") { db.title = args.p_title; db.answers = args.p_answers; db.revision += 1; }
    return { data: { plans: [row()], id: action === "list" ? null : "p", answers: action === "open" ? db.answers : null } };
  });
  return { db, rpc };
}

function mount(rpc) {
  const access = active => ({ organization: "org", chapter: "chap", temporary: false,
    client: async () => ({ rpc }), openTask: vi.fn(), active });
  const view = renderHook(({ active }) => useActionPlanner("en", "steward:chap", access(active)), { initialProps: { active: true } });
  return { view, planner: () => view.result.current };
}

async function openPlan({ planner }) {
  await waitFor(() => expect(planner().work.plans).toHaveLength(1));
  await act(async () => { await planner().work.run("open", "p"); });
  expect(planner().work.selected.revision).toBe(1);
}

async function relist({ view, planner }) {
  view.rerender({ active: false });
  view.rerender({ active: true });
  await waitFor(() => expect(planner().work.busy).toBe(false));
  await act(async () => { await Promise.resolve(); });
  await waitFor(() => expect(planner().work.busy).toBe(false));
}

it("catches a clean plan up to another view's save without moving the steward", async () => {
  const { db, rpc } = server();
  const hook = mount(rpc);
  await openPlan(hook);
  act(() => hook.planner().go(3));
  db.answers = db.answers.map((item, i) => i === 1 ? { value: "Saved in Tasks", status: "done" } : item);
  db.revision = 2;
  await relist(hook);
  expect(hook.planner().work.selected.revision).toBe(2);
  expect(hook.planner().stages.flatMap(stage => stage.rows).find(row => row.index === 1).value).toBe("Saved in Tasks");
  expect(hook.planner().index).toBe(3);
  expect(hook.planner().work.dirty).toBe(false);
  act(() => hook.planner().change("Trainer on nights"));
  await act(async () => { await hook.planner().work.run("save"); });
  expect(rpc.mock.calls.at(-1)[1]).toMatchObject({ p_action: "save", p_revision: 2 });
  expect(hook.planner().work.conflict).toBe(false);
});

it("keeps unsaved answers and takes the new revision when only the plan's task links changed", async () => {
  const { db, rpc } = server();
  const hook = mount(rpc);
  await openPlan(hook);
  act(() => hook.planner().go(3));
  act(() => hook.planner().change("Typed here, not saved"));
  db.tasks = [{ id: "t", title: "Speak with team", status: "to_do" }];
  db.revision = 2;
  await relist(hook);
  expect(hook.planner().work.selected.revision).toBe(2);
  expect(hook.planner().entry.value).toBe("Typed here, not saved");
  await act(async () => { await hook.planner().work.run("save"); });
  expect(hook.planner().work.conflict).toBe(false);
  expect(db.answers[3].value).toBe("Typed here, not saved");
});

it("still reports a conflict when another view changed the answers under unsaved edits", async () => {
  const { db, rpc } = server();
  const hook = mount(rpc);
  await openPlan(hook);
  act(() => hook.planner().go(3));
  act(() => hook.planner().change("Typed here, not saved"));
  db.answers = db.answers.map((item, i) => i === 1 ? { value: "Saved in Tasks", status: "done" } : item);
  db.revision = 2;
  await relist(hook);
  expect(hook.planner().work.selected.revision).toBe(1);
  expect(hook.planner().entry.value).toBe("Typed here, not saved");
  await act(async () => { await hook.planner().work.run("save"); });
  expect(hook.planner().work.conflict).toBe(true);
  expect(db.answers[1].value).toBe("Saved in Tasks");
  expect(hook.planner().entry.value).toBe("Typed here, not saved");
});

// #14720: a kept older revision is read once, not on every list.
it("reads a newer revision once while unsaved answers are kept, not on every later list", async () => {
  const { db, rpc } = server();
  const hook = mount(rpc);
  await openPlan(hook);
  act(() => hook.planner().go(3));
  act(() => hook.planner().change("Typed here, not saved"));
  db.answers = db.answers.map((item, i) => i === 1 ? { value: "Saved in Tasks", status: "done" } : item);
  db.revision = 2;
  await relist(hook);
  const opens = () => rpc.mock.calls.filter(([, args]) => args?.p_action === "open").length;
  const after = opens();
  await relist(hook);
  expect(opens()).toBe(after);
  expect(hook.planner().work.selected.revision).toBe(1);
  expect(hook.planner().entry.value).toBe("Typed here, not saved");
});

// #14720: lost steward access during a catch-up closes the
// planner, as it does on any other read.
it("closes the planner when steward access is lost during a catch-up read", async () => {
  const { db, rpc } = server();
  const hook = mount(rpc);
  await openPlan(hook);
  db.revision = 2;
  const base = rpc.getMockImplementation();
  rpc.mockImplementation(async (name, args) => args?.p_action === "open"
    ? { error: { code: "42501", message: "active steward access required" } }
    : base(name, args));
  await relist(hook);
  expect(hook.planner().work.selected).toBeNull();
  expect(hook.planner().work.message).toBe("Plan or task unavailable. Check your committee access and campaign.");
});

// #14722: catching a clean plan up settles an earlier conflict notice.
it("clears an earlier conflict notice when a clean plan catches up", async () => {
  const { db, rpc } = server();
  const hook = mount(rpc);
  await openPlan(hook);
  db.revision = 2;
  await act(async () => { await hook.planner().work.run("delete"); });
  expect(hook.planner().work.conflict).toBe(true);
  await relist(hook);
  expect(hook.planner().work.selected.revision).toBe(2);
  expect(hook.planner().work.conflict).toBe(false);
  expect(hook.planner().work.message).toBe("");
});

// #14726: once the steward's own edits are undone, a later list
// catches the view up to the revision it had held back.
it("catches up a held-back revision once the steward's edits are undone", async () => {
  const { db, rpc } = server();
  const hook = mount(rpc);
  await openPlan(hook);
  act(() => hook.planner().work.update({ name: "Shifts, renamed" }));
  db.answers = db.answers.map((item, i) => i === 1 ? { value: "Saved in Tasks", status: "done" } : item);
  db.revision = 2;
  await relist(hook);
  expect(hook.planner().work.selected.revision).toBe(1);
  act(() => hook.planner().work.update({ name: "Shifts" }));
  expect(hook.planner().work.dirty).toBe(false);
  await relist(hook);
  expect(hook.planner().work.selected.revision).toBe(2);
  expect(hook.planner().stages.flatMap(stage => stage.rows).find(row => row.index === 1).value).toBe("Saved in Tasks");
});
