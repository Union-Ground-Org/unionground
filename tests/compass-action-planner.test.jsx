import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { Assistant } from "../src/components/FloatingControls.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";

// The plan's card has its own Save, above the one under the answer.
const cardSave = () => screen.getAllByRole("button", { name: "Save private plan" })[0];
const button = name => screen.getByRole("button", { name });

it("saves only on request, sends only confirmed board fields and offers a debrief", async () => {
  const tasks = [{ id: "t", status: "done", title: "Invite the team" }];
  const plan = { id: "p", revision: 1, title: "Evening shifts", tasks: [] };
  const rpc = vi.fn(async (_, args) => {
    if (args.p_action === "list") return { data: { plans: [] } };
    if (args.p_action === "delete") return { data: { plans: [], id: null } };
    return { data: { plans: [args.p_action === "save" ? plan : { ...plan, revision: 2, tasks }], id: "p" } };
  });
  const send = vi.fn();
  const planAccess = { client: async () => ({ rpc }), chapter: "chap", organization: "org" };
  render(<Assistant hat="steward" staffScope="chapter-a" onSend={send} planAccess={planAccess} />);
  click("Open the full Guide page");
  click("Plan an action");
  click("Name and save this plan");
  const field = screen.getByRole("textbox", { name: "Private plan name" });
  fireEvent.change(field, { target: { value: "Evening shifts" } });
  fireEvent.change(screen.getAllByRole("textbox")[1], { target: { value: "A personal concern" } });
  await waitFor(() => expect(cardSave()).not.toHaveAttribute("aria-disabled"));
  fireEvent.click(cardSave());
  await screen.findByText("Plan saved");
  const plannerCalls = () => rpc.mock.calls.filter(([name]) => name === "steward_action_plans");
  expect(plannerCalls().map(call => call[1].p_action)).toEqual(["list", "save"]);
  expect(plannerCalls()[1][1].p_answers[0].value).toBe("A personal concern");
  fireEvent.click(screen.getByText("Create and link task", { selector: "summary" }));
  const title = screen.getByRole("textbox", { name: "Title for the board" });
  expect(title).toHaveValue("");
  fireEvent.change(title, { target: { value: "Invite the team" } });
  click("Create and link task");
  await screen.findByText("1/1 tasks done");
  expect(plannerCalls()[2][1]).toEqual({ p_action: "create_task", p_title: "Invite the team", p_plan_id: "p",
    p_revision: 1, p_chapter_id: "chap", p_organization_id: "org" });
  expect(screen.getByText(/Did you achieve the goal/)).toBeVisible();
  click("Delete plan");
  click("Confirm");
  await waitFor(() => expect(field).toHaveValue(""));
  expect(screen.queryByText("1/1 tasks done")).toBeNull();
  expect(send).not.toHaveBeenCalled();
});
const click = name => fireEvent.click(button(name));
const answer = value => fireEvent.change(screen.getByRole("textbox"), { target: { value } });

it("resumes an unfinished thought and preserves both drafts across a failed save and a conflicting edit", async () => {
  const answers = Array.from({ length: 13 }, () => ({ value: "", status: "" }));
  answers[0] = { value: "Ask nights", status: "deferred" };
  answers[3] = { value: "Trainer on nights", status: "draft" };
  const plan = { id: "p", title: "Shifts", revision: 2, tasks: [{ id: "t", title: "Speak with team", status: "to_do" }] };
  const openTask = vi.fn();
  const rpc = vi.fn(async (_, args) => ({ data: { plans: [plan], id: "p", answers: args.p_action === "open" ? answers : null } }));
  render(<Assistant hat="steward" staffScope="chapter" planAccess={{ client: async () => ({ rpc }), openTask }} />);
  click("Open the full Guide page");
  click("Plan an action");
  fireEvent.click(await screen.findByRole("button", { name: "Resume my plan" }));
  fireEvent.change(screen.getByRole("combobox", { name: "Resume my plan" }), { target: { value: "p" } });
  fireEvent.click(await screen.findByRole("button", { name: "Continue with: Informal influence" }));
  const note = screen.getByRole("textbox", { name: /Who do coworkers/ });
  expect(note).toHaveValue("Trainer on nights");
  fireEvent.change(note, { target: { value: "Ask the trainer privately" } });
  click("View plan");
  click(/^Speak with team/);
  expect(openTask).not.toHaveBeenCalled();
  click("Cancel");
  fireEvent.click(screen.getByText("Create and link task", { selector: "summary" }));
  const title = screen.getByRole("textbox", { name: "Title for the board" });
  fireEvent.change(title, { target: { value: "Call about schedules" } });
  rpc.mockRejectedValueOnce(new Error("offline"));
  fireEvent.click(cardSave());
  await screen.findByText(/Not saved yet/);
  expect(title).toHaveValue("Call about schedules");
  // The plans are read once more before the save after an unconfirmed one.
  rpc.mockResolvedValueOnce({ data: { plans: [plan] } }).mockResolvedValueOnce({ error: { code: "PT409" } });
  fireEvent.click(cardSave());
  await screen.findByText(/This plan has changed\. Reopen it or save a private copy/);
  rpc.mockResolvedValueOnce({ data: { plans: [plan, { ...plan, id: "copy", tasks: [] }], id: "copy" } });
  click("Save as a new plan");
  await screen.findByText("Plan saved");
  expect(rpc.mock.calls.at(-1)[1]).toMatchObject({ p_plan_id: null, p_title: "Shifts",
    p_answers: expect.arrayContaining([{ status: "draft", value: "Ask the trainer privately" }]) });
  expect(title).toHaveValue("Call about schedules");
  expect(screen.queryByText(/Speak with team/)).toBeNull();
  expect(openTask).not.toHaveBeenCalled();
});

it("keeps the notes on screen when the server refuses a save, and clears them with the steward's scope", async () => {
  const plan = { id: "p", title: "Private plan", revision: 1, tasks: [] };
  const answers = Array.from({ length: 13 }, () => ({ value: "Private observation", status: "done" }));
  const rpc = vi.fn(async (_, args) => args.p_action === "save"
    ? { error: { code: "42501", message: "active steward access required" } }
    : { data: { plans: [plan], id: "p", answers: args.p_action === "open" ? answers : null } });
  const view = scope => <Assistant hat="steward" staffScope={scope} planAccess={{ client: async () => ({ rpc }) }} />;
  const { rerender } = render(view("chapter"));
  click("Open the full Guide page");
  click("Plan an action");
  fireEvent.click(await screen.findByRole("button", { name: "Resume my plan" }));
  fireEvent.change(screen.getByRole("combobox", { name: "Resume my plan" }), { target: { value: "p" } });
  await screen.findAllByText("Private observation");
  fireEvent.click(cardSave());
  expect(await screen.findByRole("alert")).toHaveTextContent(/^Not saved\. We couldn’t confirm/);
  expect(screen.getAllByText("Private observation")).toHaveLength(13);
  rerender(view("another campaign"));
  click("Plan an action");
  expect(screen.queryByDisplayValue("Private observation")).toBeNull();
  expect(screen.queryByText("Private observation")).toBeNull();
  expect(screen.queryByText("Private plan")).toBeNull();
});

it("keeps coaching, lessons and plan edits separate from a steward’s conversation", () => {
  const send = vi.fn();
  const { rerender } = render(<Assistant hat="steward" staffScope="chapter-a" onSend={send} />);
  expect(screen.queryByText("Plan an action")).toBeNull();
  answer("Unsent chat question");
  click("Open the full Guide page");
  click("Plan an action");
  click("Continue");
  expect(screen.getByRole("alert")).toBeVisible();
  click("Come back later");
  answer("Predictable schedules");
  click("Continue");
  answer("Scheduling manager");
  click("Continue");
  expect(screen.getByText(/You wrote:.*Scheduling manager/)).toBeVisible();
  answer("Night trainer");
  click("Explore");
  expect(screen.getByText(/pressure to stay silent/)).toBeVisible();
  click("Practice a conversation");
  click(/Everyone else/);
  expect(screen.getByText(/create pressure/)).toBeVisible();
  click("Try another response");
  click(/keep flexible/);
  expect(screen.getByText(/childcare/)).toBeVisible();
  click("Back to my question");
  expect(screen.getByRole("textbox")).toHaveValue("Night trainer");
  click("Continue");
  click("View plan");
  click(/Issue.*For later/);
  answer("Late notice");
  click("Update plan");
  expect(screen.getByText("Late notice")).toBeVisible();
  click("Back to Guide");
  expect(screen.getByRole("textbox")).toHaveValue("Unsent chat question");
  click("Plan an action");
  expect(screen.getByText("Night trainer")).toBeVisible();
  rerender(<Assistant hat="steward" staffScope="chapter-b" onSend={send} />);
  click("Plan an action");
  expect(screen.getByRole("textbox")).toHaveValue("");
  click("View plan");
  expect(screen.queryByText("Night trainer")).toBeNull();
  rerender(<Assistant hat="member" staffScope="chapter-b" onSend={send} />);
  expect(screen.queryByText("Plan an action")).toBeNull();
  expect(send).not.toHaveBeenCalled();
});

it("rehearses counterpressure and a low-turnout conversation using the actual goal and target in the debrief", () => {
  render(<Assistant hat="steward" />);
  click("Open the full Guide page");
  click("Plan an action");
  const complete = value => { answer(value); click("Continue"); };
  ["Short notice", "Protect swaps", "Manager", "Trainer"].forEach(complete);
  answer("People fear being the first to object");
  click("Practice a conversation");
  click(/Who do people listen to/);
  click(/get everyone to sign/);
  expect(screen.getByText(/reverses the pressure/)).toBeVisible();
  click("Try another response");
  click(/Who do people listen to/);
  click(/helping out and asking/);
  expect(screen.getByText(/without putting anyone on the spot/)).toBeVisible();
  click("Back to my question");
  expect(screen.getByRole("textbox")).toHaveValue("People fear being the first to object");
  click("Continue");
  complete("Petition for a meeting");
  complete("30 signatures by Friday");
  click("Practice a conversation");
  click(/keep flexible/);
  click(/I promise/);
  expect(screen.getByText(/not the outcome/)).toBeVisible();
  click("Back to my question");
  complete("Explain what remains undecided");
  complete("If refused, regroup on both shifts");
  complete("Night trainer agreed to check in Monday");
  complete("Only day shift signed");
  for (const value of ["Protect swaps", "30 signatures by Friday", "Only day shift signed"]) {
    expect(screen.getByText(value)).toBeVisible();
  }
  click("Practice a conversation");
  click(/nights isn’t interested/);
  expect(screen.getByText(/cannot tell you who cares/)).toBeVisible();
  click("Try another response");
  click(/when the invitation came/);
  click(/What would feel safer/);
  expect(screen.getByText(/leave my name out/)).toBeVisible();
  click("Back to my question");
  complete("One worker requested privacy. Ask others separately.");
  expect(screen.getByText("If refused, regroup on both shifts")).toBeVisible();
  expect(screen.getByText(/who will check that the change lasts/)).toBeVisible();
});

it("walks all five phases in Spanish without inserting example text automatically", () => {
  render(<LanguageProvider lang="es"><Assistant hat="steward" /></LanguageProvider>);
  fireEvent.click(document.querySelector(".assistant__tools button"));
  click("Planear una acción");
  for (let i = 0; i < 13; i++) {
    click("Ejemplo");
    expect(screen.getByRole("textbox")).toHaveValue("");
    click("Probar esta respuesta");
    if (i === 12) fireEvent.click(document.querySelector(".ap-next"));
    else click("Continuar");
  }
  expect(screen.getByText("13/13 con respuesta")).toBeVisible();
  expect(screen.getByText(/Dos personas del turno/)).toBeVisible();
});

// #14473: plans the planner can no longer
// reach show title and last-saved time only, the zone named once, and delete
// after a confirmation beside the row. A failed read is named with a refresh.
it("lists plans from other chapters by title only and deletes one after a confirmation", async () => {
  let former = [{ id: "old", title: "Night shift notes", updatedAt: "2026-12-01T20:15:00.123456+00:00" }];
  const rpc = vi.fn(async (name, args) => {
    if (name === "steward_former_chapter_plans") {
      if (args.p_action === "delete") former = [];
      return { data: { plans: former } };
    }
    return { data: { plans: [], id: null } };
  });
  render(<Assistant hat="steward" staffScope="chapter" planAccess={{ client: async () => ({ rpc }), chapter: "chap", organization: "org" }} />);
  click("Open the full Guide page");
  click("Plan an action");
  fireEvent.click(await screen.findByRole("button", { name: "Name and save this plan" }));
  fireEvent.click(screen.getByText("From other campaigns (1)", { selector: "summary" }));
  const header = screen.getByText(/^Last saved \(/);
  const zone = header.textContent.match(/\((.+)\)/)[1];
  const time = screen.getByText((_, node) => node?.tagName === "TIME");
  expect(time.textContent.endsWith(zone)).toBe(false);
  expect(screen.queryByRole("button", { name: "Night shift notes" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Delete: Night shift notes" }));
  expect(screen.getByText("Delete this plan for good? Tasks it was linked to stay.")).toBeVisible();
  expect(rpc.mock.calls.some(([, args]) => args.p_action === "delete")).toBe(false);
  click("Confirm");
  await screen.findByText("Plan deleted");
  expect(rpc).toHaveBeenCalledWith("steward_former_chapter_plans", { p_action: "delete", p_plan_id: "old" });
  expect(screen.queryByText("Night shift notes")).toBeNull();
  expect(rpc.mock.calls.filter(([name]) => name === "steward_action_plans").every(([, args]) => args.p_action === "list")).toBe(true);
});

it("names a failed read of plans from other chapters and offers a refresh", async () => {
  const rpc = vi.fn(async name => name === "steward_former_chapter_plans"
    ? { error: { code: "08006", message: "offline" } } : { data: { plans: [], id: null } });
  render(<Assistant hat="steward" staffScope="chapter" planAccess={{ client: async () => ({ rpc }), chapter: "chap", organization: "org" }} />);
  click("Open the full Guide page");
  click("Plan an action");
  fireEvent.click(await screen.findByRole("button", { name: "Name and save this plan" }));
  expect(await screen.findByText("Couldn’t load plans from other campaigns.")).toBeVisible();
  expect(screen.getAllByRole("button", { name: "Refresh plans" }).length).toBeGreaterThan(0);
});

// #14720: Delete plan and every confirm in its tile are
// removals (System B destructive), and Delete is held with its reason while a
// change is in flight.
it("marks Delete plan and its confirm as removals and holds Delete while a save runs", async () => {
  const plan = { id: "p", revision: 1, title: "Evening shifts", tasks: [] };
  let release = () => {};
  const rpc = vi.fn(async (name, args) => {
    if (name !== "steward_action_plans" || args.p_action === "list") return { data: { plans: [] } };
    if (args.p_action === "save" && args.p_revision) await new Promise(resolve => { release = resolve; });
    return { data: { plans: [{ ...plan, revision: (args.p_revision ?? 0) + 1 }], id: "p" } };
  });
  render(<Assistant hat="steward" staffScope="chapter-a" planAccess={{ client: async () => ({ rpc }), chapter: "chap", organization: "org" }} />);
  click("Open the full Guide page");
  click("Plan an action");
  click("Name and save this plan");
  const field = screen.getByRole("textbox", { name: "Private plan name" });
  fireEvent.change(field, { target: { value: "Evening shifts" } });
  await waitFor(() => expect(cardSave()).not.toHaveAttribute("aria-disabled"));
  fireEvent.click(cardSave());
  await screen.findByText("Plan saved");
  expect(button("Delete plan")).toHaveClass("sg-button--destructive");
  fireEvent.change(field, { target: { value: "Evening shifts, nights" } });
  fireEvent.click(cardSave());
  await waitFor(() => expect(button("Delete plan")).toHaveAttribute("aria-disabled", "true"));
  expect(button("Delete plan")).toHaveAccessibleDescription("Waiting for the current change to finish.");
  release();
  await waitFor(() => expect(button("Delete plan")).not.toHaveAttribute("aria-disabled"));
  click("Delete plan");
  expect(button("Confirm")).toHaveClass("sg-button--destructive");
});

// #14473 quality round (December 22, 2026): a linked task's due date is a day
// in the reader's language, and overdue is judged on the task chapter's day,
// never the browser's; a plan with no linked task says so instead of "0/0".
it("reads linked due dates as days on the chapter clock and names an empty plan", async () => {
  const { GroupTimeZonesProvider } = await import("../src/lib/groupTimeZones.js");
  vi.useFakeTimers({ toFake: ["Date"] });
  // 3:00 AM December 2 in New York is still 10:00 PM December 1 in Honolulu.
  vi.setSystemTime(new Date("2026-12-02T08:00:00Z"));
  try {
    const answers = Array.from({ length: 13 }, () => ({ value: "", status: "" }));
    const shifts = { id: "p", title: "Shifts", revision: 1, tasks: [
      { id: "a", title: "Collect signatures", status: "to_do", dueDate: "2026-12-01" },
      { id: "b", title: "Book the room", status: "to_do", dueDate: "2026-11-30" },
    ] };
    const nights = { id: "q", title: "Nights", revision: 1, tasks: [] };
    const rpc = vi.fn(async (name, args) => name === "steward_former_chapter_plans" ? { data: { plans: [] } }
      : { data: { plans: [shifts, nights], id: args.p_plan_id ?? null, answers } });
    const zones = { released: true, units: [], organization: { timeZone: "America/New_York" },
      chapters: [{ chapterId: "chap", timeZone: "Pacific/Honolulu" }] };
    const view = lang => <LanguageProvider lang={lang}><GroupTimeZonesProvider value={{ zones, ready: true }}>
      <Assistant hat="steward" staffScope="chapter" planAccess={{ client: async () => ({ rpc }), chapter: "chap", organization: "org" }} />
    </GroupTimeZonesProvider></LanguageProvider>;
    const { rerender } = render(view("en"));
    click("Open the full Guide page");
    click("Plan an action");
    fireEvent.click(await screen.findByRole("button", { name: "Resume my plan" }));
    fireEvent.change(screen.getByRole("combobox", { name: "Resume my plan" }), { target: { value: "p" } });
    expect(await screen.findByRole("button", { name: "Collect signatures · To do · Due Dec 1, 2026" })).toBeVisible();
    expect(button("Book the room · To do · Overdue: due Nov 30, 2026")).toBeVisible();
    expect(button("Unlink: Collect signatures")).toBeVisible();
    expect(screen.queryByText(/2026-12-01/)).toBeNull();
    rerender(view("es"));
    expect(await screen.findByRole("button", { name: "Book the room · Por hacer · Atrasada: vencía el 30 nov 2026" })).toBeVisible();
    fireEvent.change(screen.getByRole("combobox", { name: "Retomar mi plan" }), { target: { value: "q" } });
    expect(await screen.findByText("Aún no hay tareas vinculadas. Vincula una del tablero o crea una aquí.")).toBeVisible();
    expect(screen.queryByText(/0\/0/)).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});
