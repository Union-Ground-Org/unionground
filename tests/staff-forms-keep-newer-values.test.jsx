// BUG-UG-STAFF-FORMS-PUT-OLDER-VALUES-BACK-20261223 (#15526): the
// Coordinator's case assignment form and the HR directory form never write an
// older value back over a colleague's newer one. Each test holds one stored
// record, changes it as a colleague while the form is open, and then saves.
import { readFileSync } from "node:fs";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LOST_ANSWERS, loseFirstSave } from "./helpers/ownLostSave.js";
import { caseListOpenerName } from "./helpers/case-list-opener.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { fencedChapterWrite } from "../src/lib/chapterWriteFence.js";
import { clearDeviceParityState } from "../src/lib/deviceParity.js";
import * as memberApi from "../src/lib/memberApi.js";
import { CoordinatorView } from "../src/views/CoordinatorView.jsx";
import { MemberSupportView } from "../src/views/MemberSupportView.jsx";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";

vi.mock("../src/lib/sensitiveContentApi.js", () => ({ sensitiveContentRpc: (client, name, args) => client.rpc(name, args) }));

afterEach(() => clearDeviceParityState());

const UNCHANGED = "00000000-0000-0000-0000-000000000000";
const PEOPLE = [
  { userId: "s1", fullName: "Ana Rivera", roles: ["steward"] },
  { userId: "s2", fullName: "Ben Ortiz", roles: ["steward"] },
  { userId: "s3", fullName: "Cleo Park", roles: ["steward"] },
  { userId: "c1", fullName: "Dana Wells", roles: ["coordinator"] },
  { userId: "c2", fullName: "Eli Stone", roles: ["coordinator"] },
];

// assign_member_case as the database defines it: the nil id leaves a role as
// it is, null clears it, and the four-argument form (migration 20261221016000)
// refuses a Steward other than the one named.
function caseDatabase({ steward = "s1", coordinator = "c1" } = {}) {
  const nameOf = (id) => PEOPLE.find((person) => person.userId === id)?.fullName ?? null;
  const db = { steward, coordinator, beforeWrite: null, readError: null, holdRead: null, gone: false, calls: [], answer: null };
  db.client = {
    rpc: vi.fn(async (name, args) => {
      if (name !== "assign_member_case") throw new Error(`unexpected ${name}`);
      db.calls.push(args);
      // Before migration 20261221067273 there is no form that takes both expected people.
      if (db.withoutBoth && "p_expected_coordinator_id" in args) {
        return { data: null, status: 404, error: { code: "PGRST202", message: "Could not find the function" } };
      }
      db.beforeWrite?.();
      // That migration's form: everything asked for stands already, or another coordinator does.
      if ("p_expected_coordinator_id" in args) {
        const asAsked = (asked, stored) => asked === UNCHANGED || asked === stored;
        const coordinatorAsAsked = asAsked(args.p_coordinator, db.coordinator);
        if (coordinatorAsAsked && asAsked(args.p_steward, db.steward) && args.p_expected_steward_id !== db.steward) return { data: {}, status: 200, error: null };
        if (!coordinatorAsAsked && args.p_expected_coordinator_id !== db.coordinator) {
          return { data: null, status: 409, error: { code: "PT409", message: "coordinator assignment changed", details: "case_coordinator_changed" } };
        }
      }
      if ("p_expected_steward_id" in args && args.p_expected_steward_id !== db.steward) {
        return { data: null, status: 409, error: { code: "PT409", message: "steward assignment changed", details: "case_steward_changed" } };
      }
      if (args.p_steward !== UNCHANGED) db.steward = args.p_steward;
      if (args.p_coordinator !== UNCHANGED) db.coordinator = args.p_coordinator;
      return { data: db.answer, status: 200, error: null };
    }),
    from: vi.fn(() => ({ select: () => ({ eq: () => ({ maybeSingle: async () => { await db.holdRead; return (db.readError || db.gone
      ? { data: null, error: db.readError }
      : { data: { steward_user_id: db.steward, steward_name: nameOf(db.steward), coordinator_user_id: db.coordinator, coordinator_name: nameOf(db.coordinator), updated_at: db.stamp }, error: null }); } }) }) })),
  };
  db.row = () => ({ stewardUserId: db.steward ?? "", stewardName: nameOf(db.steward) ?? "", coordinatorUserId: db.coordinator ?? "", coordinatorName: nameOf(db.coordinator) ?? "" });
  return db;
}

async function openAssignment(db, lang = "en", { onNotice } = {}) {
  const seed = structuredClone(fallbackData.coordinatorDesk);
  const [only, other] = seed.cases;
  const api = {
    loadDesk: vi.fn(async () => ({ ...structuredClone(seed), cases: [{ ...structuredClone(only), status: "active", ...db.row() }, { ...structuredClone(other), status: "active" }] })),
    loadCases: vi.fn(async () => ({ cases: [], nextCursor: null })),
    loadAssignmentCandidates: vi.fn(async () => structuredClone(PEOPLE)),
    addCaseNote: vi.fn(async () => ({})),
    updateCase: vi.fn(async () => ({})),
    assignCase: (caseId, assignment) => memberApi.assignMemberCase(db.client, caseId, assignment),
    readCaseAssignment: (caseId) => memberApi.readCaseAssignment(db.client, caseId),
  };
  const { container } = render(<LanguageProvider lang={lang}><CoordinatorView data={{ member: { initials: "TC" } }} api={api} onNotice={onNotice} /></LanguageProvider>);
  const name = (item) => caseListOpenerName(item, lang);
  await screen.findByRole("button", { name: caseListOpenerName(only, lang) });
  fireEvent.click(await screen.findByRole("button", { name: name(only) }));
  const form = await waitFor(() => { const found = container.querySelector("form.gq-assignment"); expect(found).toBeTruthy(); return found; });
  const open = (item) => fireEvent.click(screen.getByRole("button", { name: name(item) }));
  const view = {
    api, form, container, only, other, open,
    steward: form.elements.namedItem("steward"),
    coordinator: form.elements.namedItem("coordinator"),
    confirm: within(form).getByRole("checkbox"),
    choose: (field, value) => fireEvent.change(view[field], { target: { value } }),
    save: () => { if (!view.confirm.checked) fireEvent.click(view.confirm); fireEvent.submit(form); },
    // A read of the desk while the form is open, as any other write causes.
    readAgain: async () => {
      const reads = api.loadDesk.mock.calls.length;
      const note = container.querySelector('textarea[name="note"]');
      fireEvent.change(note, { target: { value: "Called the member" } });
      fireEvent.submit(note.form);
      await waitFor(() => expect(api.loadDesk.mock.calls.length).toBeGreaterThan(reads));
      await act(async () => {});
    },
  };
  return view;
}

describe("the case assignment form", () => {
  it("keeps a colleague's newer Steward when only the Coordinator is changed", async () => {
    const db = caseDatabase();
    const view = await openAssignment(db);
    db.steward = "s2";
    view.choose("coordinator", "c2");
    view.save();
    await waitFor(() => expect(db.coordinator).toBe("c2"));
    expect(db.steward).toBe("s2");
    // The form then shows the Steward it kept, and says who changed it.
    expect(await within(view.form).findByRole("status")).toHaveTextContent("Someone else changed “Assigned committee member” to Ben Ortiz while you had this form open. That change was kept.");
    expect(view.steward).toHaveValue("s2");
  });

  // #16739: the desk's own reading, older than the one before the stopped save.
  it("names the colleague's Steward when an older reading of the desk brings the person's own choice", async () => {
    const db = caseDatabase();
    const desk = db.row();
    db.row = () => desk;
    const view = await openAssignment(db);
    view.choose("steward", "s2");
    view.save();
    await waitFor(() => expect(db.steward).toBe("s2"));
    await act(async () => {}); await act(async () => {});
    db.steward = "s3";
    view.choose("steward", "s1");
    view.save();
    const clash = () => view.form.querySelector("[id$='-steward'].gq-assignment__error");
    await waitFor(() => expect(clash()).toHaveTextContent("Cleo Park"));
    db.row = () => ({ ...desk, stewardUserId: "s2", stewardName: "Ben Ortiz" });
    await view.readAgain();
    expect(clash()).toHaveTextContent("Cleo Park");
    expect(clash()).not.toHaveTextContent("Ben Ortiz");
    expect(view.steward).toHaveValue("s1");
  });

  it("keeps a colleague's newer Coordinator when only the Steward is changed", async () => {
    const db = caseDatabase();
    const view = await openAssignment(db);
    db.coordinator = "c2";
    view.choose("steward", "s3");
    view.save();
    await waitFor(() => expect(db.steward).toBe("s3"));
    expect(db.coordinator).toBe("c2");
  });

  it("follows a later read in a field nobody touched, and saves nothing older", async () => {
    const db = caseDatabase();
    const view = await openAssignment(db);
    db.steward = "s2";
    await view.readAgain();
    await waitFor(() => expect(view.steward).toHaveValue("s2"));
    view.choose("coordinator", "c2");
    view.save();
    await waitFor(() => expect(db.coordinator).toBe("c2"));
    expect(db.steward).toBe("s2");
  });

  it("does not replace a Steward somebody else chose without saying so, then lets the person save again", async () => {
    const db = caseDatabase();
    const onNotice = vi.fn();
    const view = await openAssignment(db, "en", { onNotice });
    db.steward = "s2";
    view.choose("steward", "s3");
    view.save();
    const alert = await within(view.form).findByRole("alert");
    expect(alert).toHaveTextContent("Someone else changed “Assigned committee member” to Ben Ortiz while you had this form open. Your choice, Cleo Park, is still selected and is not saved. If you save it, it replaces theirs.");
    expect(db.steward).toBe("s2");
    expect(db.calls).toEqual([]);
    expect(view.steward).toHaveValue("s3");
    expect(view.steward).toHaveAccessibleDescription(expect.stringContaining("Ben Ortiz"));
    // The form says it, so the desk does not say it too.
    expect(onNotice).not.toHaveBeenCalled();
    // The confirmation is asked again, so a double press cannot replace it unseen.
    expect(view.confirm).not.toBeChecked();
    view.save();
    await waitFor(() => expect(db.steward).toBe("s3"));
    await waitFor(() => expect(within(view.form).queryByRole("alert")).toBeNull());
  });

  it("says it as soon as a later read brings the change", async () => {
    const db = caseDatabase();
    const view = await openAssignment(db);
    view.choose("coordinator", "");
    db.coordinator = "c2";
    await view.readAgain();
    expect(await within(view.form).findByRole("alert")).toHaveTextContent("Someone else changed “Assigned campaign lead” to Eli Stone while you had this form open. Your choice, Unassigned, is still selected and is not saved.");
    expect(view.coordinator).toHaveValue("");
    // Told already: the next save is the person's own decision.
    view.save();
    await waitFor(() => expect(db.coordinator).toBeNull());
  });

  // #15811: the page says who was told only from the server's answer.
  it.each([
    ["en", { steward: "told", formerSteward: "not_told", member: "told" }, "Told in Union Ground: the committee member and the worker. Not told: the committee member who had the issue. Tell them yourself."],
    ["en", null, "The people on this issue were not told automatically. Tell them, and the worker, yourself."],
    ["es", { steward: "told", member: "told" }, "Recibieron un aviso en Union Ground: miembro del comité y trabajador."],
  ])("says who was told after a save (%s, %j)", async (lang, answer, told) => {
    const db = caseDatabase();
    db.answer = answer;
    const view = await openAssignment(db, lang);
    view.choose("steward", "s3");
    view.save();
    const status = await within(view.form).findByRole("status");
    expect(status).toHaveTextContent(told);
    expect(status.querySelectorAll("p")).toHaveLength(2);
  });

  it("says nothing about notices when the save kept a colleague's choice and changed nothing", async () => {
    const db = caseDatabase();
    const view = await openAssignment(db);
    db.steward = "s2";
    view.save();
    const status = await within(view.form).findByRole("status");
    expect(status).toHaveTextContent("That change was kept.");
    expect(status).not.toHaveTextContent("not told automatically");
  });

  it("does not warn when the colleague chose the same person", async () => {
    const db = caseDatabase();
    const view = await openAssignment(db);
    db.steward = "s2";
    view.choose("steward", "s2");
    view.save();
    expect(await within(view.form).findByRole("status")).toHaveTextContent("Assignment saved and the desk was refreshed.");
    expect(within(view.form).queryByRole("alert")).toBeNull();
    expect(db.steward).toBe("s2");
  });

  it("lets the database refuse a Steward changed between the check and the write", async () => {
    const db = caseDatabase();
    const view = await openAssignment(db);
    db.beforeWrite = () => { db.steward = "s2"; db.beforeWrite = null; };
    view.choose("steward", "s3");
    view.save();
    expect(await within(view.form).findByRole("alert")).toHaveTextContent("to Ben Ortiz while you had this form open. Your choice, Cleo Park, is still selected");
    expect(db.calls).toEqual([expect.objectContaining({ p_steward: "s3", p_coordinator: UNCHANGED, p_expected_steward_id: "s1" })]);
    expect(db.steward).toBe("s2");
    view.save();
    await waitFor(() => expect(db.steward).toBe("s3"));
    expect(db.calls.at(-1)).toMatchObject({ p_expected_steward_id: "s2" });
  });

  // #17169: migration 20261221067273 compares the Steward also when only the Coordinator is chosen.
  describe("when a colleague changes the Steward while a change of Coordinator is saved", () => {
    const start = async (lang, options, fields = {}) => {
      const db = Object.assign(caseDatabase(), fields);
      const view = await openAssignment(db, lang, options);
      db.beforeWrite = () => { db.steward = "s2"; db.beforeWrite = null; };
      view.choose("coordinator", "c2");
      return { db, view };
    };

    it.each([
      ["en", "Someone else changed “Assigned committee member” to Ben Ortiz while you were saving, so your choice for “Assigned campaign lead”, Eli Stone, is still selected but not saved. To use it, confirm and save again."],
      ["es", "Otra persona cambió «Miembro del comité asignado/a» a Ben Ortiz mientras guardabas, así que tu elección para «Líder de campaña asignado», Eli Stone, sigue seleccionada pero no está guardada. Para usarla, confirma y guarda de nuevo."],
    ])("keeps the choice, says what changed, and sends it again only when the person does (%s)", async (lang, said) => {
      const { db, view } = await start(lang);
      view.save();
      const alert = await within(view.form).findByRole("alert");
      expect(alert.textContent).toBe(said);
      await act(async () => {});
      expect(db.calls).toHaveLength(1);
      expect(db).toMatchObject({ steward: "s2", coordinator: "c1" });
      expect(view.steward).toHaveValue("s2");
      expect(view.coordinator).toHaveValue("c2");
      // The confirmation covers both people, so it is given again.
      expect(view.confirm).not.toBeChecked();
      view.save();
      await waitFor(() => expect(db.coordinator).toBe("c2"));
      expect(db.steward).toBe("s2");
      expect(db.calls).toHaveLength(2);
      expect(db.calls[1]).toMatchObject({ p_steward: UNCHANGED, p_coordinator: "c2", p_expected_steward_id: "s2", p_expected_coordinator_id: "c1" });
      await waitFor(() => expect(within(view.form).queryByRole("alert")).toBeNull());
    });

    it.each(["en", "es"])("saves at once, and keeps the colleague's Steward, on a database without that migration (%s)", async (lang) => {
      const { db, view } = await start(lang, {}, { withoutBoth: true });
      view.save();
      await within(view.form).findByRole("status");
      expect(db).toMatchObject({ steward: "s2", coordinator: "c2" });
      expect(within(view.form).queryByRole("alert")).toBeNull();
      // The unknown form wrote nothing; the known one was sent once.
      expect(db.calls.map((args) => "p_expected_coordinator_id" in args)).toEqual([true, false]);
    });

    it("keeps the choice when the case cannot be read after the refusal", async () => {
      const { db, view } = await start("en");
      const change = db.beforeWrite;
      db.beforeWrite = () => { change(); db.readError = { code: "57014", message: "statement timeout" }; };
      view.save();
      expect(await within(view.form).findByRole("alert")).toHaveTextContent("Someone else changed who is assigned to this issue while you were saving. The assignment wasn't saved. Save again to use your choice.");
      expect(db.calls).toHaveLength(1);
      expect(view.coordinator).toHaveValue("c2");
      db.readError = null;
      view.save();
      await waitFor(() => expect(db.coordinator).toBe("c2"));
      expect(db.steward).toBe("s2");
    });

    it("names the newer Coordinator instead when a colleague changed both", async () => {
      const { db, view } = await start("en");
      db.beforeWrite = () => { db.steward = "s2"; db.coordinator = null; db.beforeWrite = null; };
      view.save();
      const alert = await within(view.form).findByRole("alert");
      expect(alert).toHaveTextContent("Someone else changed “Assigned campaign lead” to Unassigned while you had this form open. Your choice, Eli Stone, is still selected and is not saved. If you save it, it replaces theirs.");
      expect(db.calls).toHaveLength(1);
      expect(view.steward).toHaveValue("s2");
    });

    it("says it on the desk when the person has opened another case", async () => {
      const onNotice = vi.fn();
      const { db, view } = await start("en", { onNotice });
      let release;
      db.holdRead = new Promise((resolve) => { release = resolve; });
      view.save();
      view.open(view.other);
      await waitFor(() => expect(view.form.isConnected).toBe(false));
      await act(async () => { release(); });
      await waitFor(() => expect(onNotice).toHaveBeenCalledExactlyOnceWith(`${view.only.reference}: Someone else changed who is assigned to this issue, so your assignment wasn't saved. Check the issue and choose again.`, null, { failure: true }));
      expect(db.calls).toHaveLength(1);
      expect(db.coordinator).toBe("c1");
    });
  });

  it("saves nothing when it cannot check who is assigned now, and keeps the choice", async () => {
    const db = caseDatabase();
    const onNotice = vi.fn();
    const view = await openAssignment(db, "en", { onNotice });
    db.readError = { code: "57014", message: "statement timeout" };
    view.choose("steward", "s3");
    view.save();
    expect(await within(view.form).findByRole("alert")).toHaveTextContent("We couldn't check who is assigned to this issue now, so the assignment wasn't saved. Try again.");
    // Said on the form, so not on the desk too.
    expect(onNotice).not.toHaveBeenCalled();
    expect(db.calls).toEqual([]);
    expect(view.steward).toHaveValue("s3");
    db.readError = null;
    view.save();
    await waitFor(() => expect(db.steward).toBe("s3"));
  });

  it("saves nothing when the case can no longer be read", async () => {
    const db = caseDatabase();
    const view = await openAssignment(db);
    db.gone = true;
    view.choose("steward", "s3");
    view.save();
    expect(await within(view.form).findByRole("alert")).toHaveTextContent("This issue is no longer available. The assignment wasn't saved.");
    expect(db.calls).toEqual([]);
  });

  it.each([
    ["another case is open in the queue", (view) => view.open(view.other)],
    ["the case is closed", (view) => view.open(view.only)],
  ])("says a save was stopped when %s", async (_when, leave) => {
    const db = caseDatabase();
    const onNotice = vi.fn();
    const view = await openAssignment(db, "en", { onNotice });
    let release;
    db.holdRead = new Promise((resolve) => { release = resolve; });
    db.steward = "s2";
    view.choose("steward", "s3");
    view.save();
    leave(view);
    await waitFor(() => expect(view.form.isConnected).toBe(false));
    await act(async () => { release(); });
    const said = "Someone else changed who is assigned to this issue, so your assignment wasn't saved. Check the issue and choose again.";
    await waitFor(() => expect(onNotice).toHaveBeenCalledExactlyOnceWith(`${view.only.reference}: ${said}`, null, { failure: true }));
    expect(db.calls).toEqual([]);
  });

  it("shows a holder who is no longer on the list instead of Unassigned, and leaves them in place", async () => {
    const db = caseDatabase({ steward: "gone" });
    const view = await openAssignment(db);
    expect(view.steward).toHaveValue("gone");
    expect(view.steward).toHaveDisplayValue("Someone who is not on this list");
    view.choose("coordinator", "c2");
    view.save();
    await waitFor(() => expect(db.coordinator).toBe("c2"));
    expect(db.steward).toBe("gone");
  });

  it("says it in Spanish", async () => {
    const db = caseDatabase();
    const view = await openAssignment(db, "es");
    db.steward = null;
    view.choose("steward", "s3");
    view.save();
    expect(await within(view.form).findByRole("alert")).toHaveTextContent("Otra persona cambió «Miembro del comité asignado/a» a Sin asignar mientras tenías abierto este formulario. Tu elección, Cleo Park, sigue seleccionada y no está guardada. Si la guardas, reemplaza la suya.");
    expect(db.steward).toBeNull();
  });
});

it("gives the live pages the assignment read and the write fence", () => {
  const app = readFileSync("src/App.jsx", "utf8");
  expect(app).toContain("readCaseAssignment: (caseId) => readCaseAssignment(sessionDataClient, caseId),");
  // A case just filed has no Steward, so the intake screen says it saw none: a
  // colleague's quicker choice is refused, never overwritten.
  expect(app).toMatch(/assignIntakeSteward: \(caseId, stewardId\) => assignMemberCase\(sessionDataClient, caseId, \{\s+stewardId, coordinatorId: ASSIGN_LEAVE_UNCHANGED, expectedStewardId: null,\s+\}\),/u);
  expect(app).toContain("const chapterWrite = useCallback((start) => fencedChapterWrite(chapterTransitionRef, pendingEventCreatesRef, start), []);");
  expect(app).toMatch(/<MemberSupportView [^\n]*chapterWrite=\{chapterWrite\} onNotice=\{pageNotice\}/u);
  expect(app).toMatch(/<CoordinatorView [^\n]*onNotice=\{pageNotice\}/u);
});

describe("assignMemberCase with the Steward the person saw", () => {
  const ok = { data: null, error: null, status: 204 };
  const args = { p_case_id: "case-1", p_steward: "s2", p_coordinator: null };

  it("never repeats the write without the check, whatever the refusal, and after a lost answer", async () => {
    for (const error of [{ code: "PT409", message: "steward assignment changed" }, { code: "", message: "Failed to fetch" }, { code: "P0002", message: "case not found" }, { code: "PGRST202", message: "Could not find the function" }]) {
      const rpc = vi.fn().mockResolvedValue({ data: null, status: error.code ? 400 : 0, error });
      await expect(memberApi.assignMemberCase({ rpc }, "case-1", { stewardId: "s2", expectedStewardId: "" })).rejects.toThrow(error.message);
      expect(rpc).toHaveBeenCalledExactlyOnceWith("assign_member_case", { ...args, p_expected_steward_id: null });
    }
  });

  it("asks for no check when the Steward is not being written, or none was named", async () => {
    const rpc = vi.fn().mockResolvedValue(ok);
    await memberApi.assignMemberCase({ rpc }, "case-1", { stewardId: UNCHANGED, coordinatorId: "c1", expectedStewardId: "s1" });
    await memberApi.assignMemberCase({ rpc }, "case-1", { stewardId: "s2" });
    for (const [, sent] of rpc.mock.calls) expect(sent).not.toHaveProperty("p_expected_steward_id");
  });
});

const ORGANIZATION = "22222222-2222-4222-8222-222222222222";
const staff = { userId: "11111111-1111-4111-8111-111111111111", selectedOrganizationId: ORGANIZATION, membershipStatus: "active", selectedHat: "steward", organizationRoles: ["steward"], mfaSatisfied: true };
const DIRECTORY = { name: "People Support", title: "HR partner", department: "People", email: "hr@example.test", phone: "555 0100", hours: "Weekdays", notes: "Call first", enabled: true };

function hrDatabase(row = DIRECTORY) {
  // The save goes to whichever organization is selected as it runs, as the
  // database does it; the read names its organization.
  const db = { row: row && { ...row }, otherRow: { ...DIRECTORY, name: "Other local" }, selected: "row", pageRow: null, readError: null, holdRead: null, saves: [],
    // What happens between the page's read and a save that compares what was seen;
    // null for a database that has no such save yet.
    beforeSave: () => {},
    // Whether the person still has the role and the second step.
    staff: true, secondStep: true };
  // The table gives no row, and no error, without the role, the second step or the selected union.
  const readable = () => db.staff && db.secondStep && db.selected === "row";
  db.client = {
    rpc: vi.fn(async (name, args) => {
      if (name === "get_member_support_workspace") {
        const row = db.pageRow ?? db.row;
        const shown = row?.enabled ? { id: ORGANIZATION, ...row } : null;
        return { error: null, data: {
          state: "ready", organizationId: ORGANIZATION, staff: true, emergencyChecklists: [], accommodations: [],
          accommodationSummary: { total: 0, open: 0, approved: 0, denied: 0, withdrawn: 0 },
          hrDirectory: shown, hrDirectoryHidden: Boolean(row && !row.enabled),
          hrContacts: [], onboardingPlan: null, onboardingRoster: [], onboardingProgram: [], mentorshipPairs: [], mentorshipDirectory: [],
        } };
      }
      if (name === "save_organization_hr_directory") {
        if ("p_expected_updated_at" in args) {
          if (!db.beforeSave) return { data: null, error: { code: "PGRST202", message: "Could not find the function" } };
          db.beforeSave(args);
          const refused = (message, details) => ({ data: null, error: { code: "PT409", message, details } });
          if (args.p_expected_organization_id !== ORGANIZATION || db.selected !== "row") return refused("another organization is selected", "hr_directory_other_organization");
          if ((db.row ? db.stamp ?? null : null) !== args.p_expected_updated_at) return refused("HR directory changed", "hr_directory_changed");
          if (db.stamp) db.stamp = `${db.stamp}+`;
        }
        db.saves.push(args);
        db[db.selected] = Object.fromEntries(Object.keys(DIRECTORY).map((field) => [field, args[`p_${field}`]]));
      }
      return { data: { saved: true }, error: null };
    }),
    from: vi.fn((table) => {
      expect(table).toBe("organization_hr_directory");
      return { select: () => ({ eq: (column, value) => {
        expect([column, value]).toEqual(["organization_id", ORGANIZATION]);
        return { maybeSingle: async () => { await db.holdRead; return db.readError ? { data: null, error: db.readError } : { data: db.row && readable() ? { ...db.row, updated_at: db.stamp } : null, error: null }; } };
      } }) };
    }),
  };
  return db;
}

async function openDirectoryPage(db, lang = "en", chapterWrite = undefined, onNotice = undefined) {
  const view = (refreshKey) => <LanguageProvider lang={lang}><MemberSupportView actor={staff} client={db.client} chapterWrite={chapterWrite} onNotice={onNotice} refreshKey={refreshKey} /></LanguageProvider>;
  const page = render(view(0));
  fireEvent.click(await screen.findByRole("button", { name: lang === "es" ? "Contacto de RR. HH." : "HR contact" }));
  return { ...page, view };
}

async function openDirectory(db, lang = "en", chapterWrite = undefined, onNotice = undefined) {
  const { container, rerender, view } = await openDirectoryPage(db, lang, chapterWrite, onNotice);
  let reads = 0;
  const form = await waitFor(() => { const found = container.querySelector('input[name="department"]')?.form; expect(found).toBeTruthy(); return found; });
  const field = (name) => form.elements.namedItem(name);
  return {
    form, field,
    type: (name, value) => fireEvent.change(field(name), { target: { value } }),
    save: () => fireEvent.submit(form),
    readAgain: async () => { reads += 1; rerender(view(reads)); await act(async () => {}); },
  };
}

describe("the HR directory form", () => {
  it("keeps every field a colleague changed when another field is saved", async () => {
    const db = hrDatabase();
    const view = await openDirectory(db);
    Object.assign(db.row, { phone: "555 0199", notes: "Ask for Lee", enabled: false });
    view.type("hours", "Mornings");
    view.save();
    await waitFor(() => expect(db.row.hours).toBe("Mornings"));
    expect(db.row).toEqual({ ...DIRECTORY, hours: "Mornings", phone: "555 0199", notes: "Ask for Lee", enabled: false });
    expect(await within(view.form).findByText(/^HR directory saved\. Someone else changed .*Phone.*Notes.*Show this HR directory to workers.* while you had this form open\. Those changes were kept\.$/)).toBeInTheDocument();
    await waitFor(() => expect(view.field("phone")).toHaveValue("555 0199"));
    expect(view.field("enabled")).not.toBeChecked();
  });

  it("follows a later read in the fields nobody touched", async () => {
    const db = hrDatabase();
    const view = await openDirectory(db);
    view.type("hours", "Mornings");
    db.row.phone = "555 0199";
    await view.readAgain();
    await waitFor(() => expect(view.field("phone")).toHaveValue("555 0199"));
    expect(view.field("hours")).toHaveValue("Mornings");
  });

  it("does not replace a field somebody else changed without saying so, then lets the person save again", async () => {
    const db = hrDatabase();
    const view = await openDirectory(db);
    db.row.email = "people@example.test";
    view.type("email", "mine@example.test");
    view.type("title", "HR lead");
    view.save();
    expect(await within(view.form).findByText("Someone else changed “Email” while you had this form open. It is now “people@example.test”. What you entered is still here and is not saved. If you save it, it replaces theirs.")).toBeInTheDocument();
    expect(within(view.form).getByText("The HR directory was not saved, because someone else changed it first. Check the form and save again.")).toHaveAttribute("role", "alert");
    expect(db.saves).toEqual([]);
    expect(view.field("email")).toHaveValue("mine@example.test");
    expect(view.field("title")).toHaveValue("HR lead");
    expect(view.field("email")).toHaveAccessibleDescription(expect.stringContaining("people@example.test"));
    await waitFor(() => expect(within(view.form).getByRole("button", { name: "Save directory" })).not.toHaveAttribute("aria-disabled"));
    view.save();
    await waitFor(() => expect(db.row.email).toBe("mine@example.test"));
    expect(db.row.title).toBe("HR lead");
    await waitFor(() => expect(within(view.form).queryByText(/Someone else changed “Email”/)).toBeNull());
  });

  it("saves nothing when it cannot read the stored details, and keeps what was typed", async () => {
    const db = hrDatabase();
    const view = await openDirectory(db);
    db.readError = { code: "57014", message: "statement timeout" };
    view.type("hours", "Mornings");
    view.save();
    expect(await within(view.form).findByRole("alert")).toHaveTextContent("We couldn't check the details saved now, so the HR directory wasn't saved. Try again.");
    expect(db.saves).toEqual([]);
    expect(view.field("hours")).toHaveValue("Mornings");
  });

  it("opens a hidden directory with its stored details, and a save does not wipe them", async () => {
    const db = hrDatabase({ ...DIRECTORY, enabled: false });
    const view = await openDirectory(db);
    await waitFor(() => expect(view.field("email")).toHaveValue("hr@example.test"));
    expect(view.field("enabled")).not.toBeChecked();
    fireEvent.click(view.field("enabled"));
    view.save();
    await waitFor(() => expect(db.row).toEqual(DIRECTORY));
  });

  it("keeps what is typed while a save is still running", async () => {
    const db = hrDatabase();
    const view = await openDirectory(db);
    let finish;
    const send = db.client.rpc.getMockImplementation();
    db.client.rpc.mockImplementation(async (name, args) => {
      if (name === "save_organization_hr_directory") await new Promise((resolve) => { finish = resolve; });
      return send(name, args);
    });
    view.type("hours", "Mornings");
    view.save();
    await waitFor(() => expect(finish).toBeTypeOf("function"));
    view.type("notes", "Ask for Lee");
    await act(async () => { finish(); });
    await waitFor(() => expect(db.row.hours).toBe("Mornings"));
    expect(db.row.notes).toBe("Call first");
    expect(await within(view.form).findByText("HR directory saved.")).toBeInTheDocument();
    expect(view.field("notes")).toHaveValue("Ask for Lee");
  });

  it.each([["en", "Someone else changed", "555 0199"], ["es", "Otra persona cambió", "555 0199"]])("still warns of a colleague's value when the save of another field ends, and replaces it only after that (%s)", async (lang, warning, theirs) => {
    const db = hrDatabase();
    const view = await openDirectory(db, lang);
    let read, finish;
    db.holdRead = new Promise((resolve) => { read = resolve; });
    const send = db.client.rpc.getMockImplementation();
    db.client.rpc.mockImplementation(async (name, args) => {
      if (name === "save_organization_hr_directory" && !finish) await new Promise((resolve) => { finish = resolve; });
      return send(name, args);
    });
    const told = (value) => within(view.form).queryAllByRole("alert").some((line) => line.textContent.includes(warning) && line.textContent.includes(value));
    view.type("hours", "Mornings");
    view.save();
    await act(async () => {});
    // While that save reads: their own phone number, over one a colleague has just stored.
    view.type("phone", "555 0111");
    db.row.phone = theirs;
    await act(async () => { read(); });
    await waitFor(() => expect(finish).toBeTypeOf("function"));
    expect(told(theirs)).toBe(true);
    await act(async () => { finish(); });
    await waitFor(() => expect(db.row).toMatchObject({ hours: "Mornings", phone: theirs }));
    await act(async () => {});
    expect(view.field("phone")).toHaveValue("555 0111");
    expect(told(theirs)).toBe(true);
    // Another newer value stops the next save as well: nothing is replaced unseen.
    db.row.phone = "555 0222";
    view.save();
    await waitFor(() => expect(told("555 0222")).toBe(true));
    expect(db.row.phone).toBe("555 0222");
    await act(async () => {});
    view.save();
    await waitFor(() => expect(db.row.phone).toBe("555 0111"));
    await waitFor(() => expect(told("555")).toBe(false));
  });

  it("knows the person's own save when it is stored while another part was open", async () => {
    const db = hrDatabase();
    const page = await openDirectoryPage(db);
    const fields = () => page.container.querySelector('input[name="department"]')?.form;
    await waitFor(() => expect(fields()).toBeTruthy());
    let finish;
    const send = db.client.rpc.getMockImplementation();
    db.client.rpc.mockImplementation(async (name, args) => {
      if (name === "save_organization_hr_directory") await new Promise((resolve) => { finish = resolve; });
      return send(name, args);
    });
    fireEvent.change(fields().elements.namedItem("hours"), { target: { value: "Mornings" } });
    fireEvent.submit(fields());
    await waitFor(() => expect(finish).toBeTypeOf("function"));
    fireEvent.click(screen.getByRole("button", { name: "Emergency rights" }));
    await waitFor(() => expect(fields()).toBeFalsy());
    fireEvent.click(screen.getByRole("button", { name: "HR contact" }));
    await waitFor(() => expect(fields()).toBeTruthy());
    fireEvent.change(fields().elements.namedItem("hours"), { target: { value: "Evenings" } });
    await act(async () => { finish(); });
    await waitFor(() => expect(db.row.hours).toBe("Mornings"));
    await act(async () => {}); await act(async () => {});
    expect(fields().elements.namedItem("hours")).toHaveValue("Evenings");
    expect(fields()).not.toHaveTextContent("Someone else");
  });

  it("does not take the second half of a double click as a save", async () => {
    const db = hrDatabase();
    const view = await openDirectory(db);
    const button = within(view.form).getByRole("button", { name: "Save directory" });
    view.type("hours", "Mornings");
    fireEvent.click(button, { detail: 2 });
    await act(async () => {});
    expect(db.client.from).not.toHaveBeenCalledWith("organization_hr_directory");
    fireEvent.click(button, { detail: 1 });
    await waitFor(() => expect(db.row.hours).toBe("Mornings"));
  });

  it("opens a hidden directory's form only once its details are known, and offers another try", async () => {
    const db = hrDatabase({ ...DIRECTORY, enabled: false });
    db.readError = { code: "57014", message: "statement timeout" };
    const { container } = await openDirectoryPage(db);
    expect(await screen.findByText(/The HR directory is hidden, and its details couldn't be loaded/)).toHaveAttribute("role", "alert");
    expect(container.querySelector('input[name="department"]')).toBeNull();
    db.readError = null;
    // The button stays, busy, with the focus while it reads again.
    const again = screen.getByRole("button", { name: "Try again" });
    let release;
    db.holdRead = new Promise((resolve) => { release = resolve; });
    again.focus();
    fireEvent.click(again);
    await waitFor(() => expect(again).toHaveAttribute("aria-disabled", "true"));
    expect(again).toHaveFocus();
    await act(async () => { release(); });
    await waitFor(() => expect(container.querySelector('input[name="email"]')).toHaveValue("hr@example.test"));
    expect(container.querySelector('input[name="name"]')).toHaveFocus();
    const form = container.querySelector('input[name="email"]').form;
    fireEvent.change(form.elements.namedItem("email"), { target: { value: "mine@example.test" } });
    fireEvent.submit(form);
    await waitFor(() => expect(db.row.email).toBe("mine@example.test"));
    expect(within(form).queryByText(/Someone else changed/)).toBeNull();
  });

  it.each([
    ["the sign-in", "en", { code: "42501", message: "mfa required" }, "Sign in and complete the second verification step to continue."],
    ["the sign-in", "es", { code: "42501", message: "mfa required" }, "Inicia sesión y completa el segundo paso de verificación para continuar."],
    ["the access", "en", { code: "42501", message: "permission denied for table organization_hr_directory" }, "Your role does not allow this change, so nothing was changed."],
    ["the access", "es", { code: "42501", message: "permission denied for table organization_hr_directory" }, "Tu rol no permite este cambio, así que no se cambió nada."],
  ])("names %s when a hidden directory cannot be opened (%s), and offers no try that cannot help", async (_what, lang, refusal, said) => {
    const db = hrDatabase({ ...DIRECTORY, enabled: false });
    db.readError = refusal;
    const { container } = await openDirectoryPage(db, lang);
    expect(await screen.findByText(said)).toHaveAttribute("role", "alert");
    expect(screen.queryByRole("button", { name: lang === "en" ? "Try again" : "Intentar de nuevo" })).toBeNull();
    expect(container.querySelector('input[name="department"]')).toBeNull();
  });

  const NO_ROW = [["another union is open", { selected: "otherRow" }, { selected: "row" }], ["the second step is missing", { secondStep: false }, { secondStep: true }], ["the role ended", { staff: false }, { staff: true }]];
  it.each(NO_ROW.flatMap(([when, then, settled]) => [
    [when, "en", then, settled, "We couldn't read the hidden HR directory. Your sign-in, your role or the union open on your account may have changed. Check them, then try again.", "Try again"],
    [when, "es", then, settled, "No pudimos leer el directorio de RR. HH. oculto. Puede que haya cambiado tu inicio de sesión, tu rol o el sindicato abierto en tu cuenta. Compruébalo e inténtalo de nuevo.", "Intentar de nuevo"],
  ]))("says what may have changed when a hidden directory gives no row because %s, and opens it once that is settled (%s)", async (_when, lang, then, settled, said, retry) => {
    const db = Object.assign(hrDatabase({ ...DIRECTORY, enabled: false }), then);
    const { container } = await openDirectoryPage(db, lang);
    expect(await screen.findByText(said)).toHaveAttribute("role", "alert");
    expect(container.querySelector('input[name="department"]')).toBeNull();
    Object.assign(db, settled);
    fireEvent.click(screen.getByRole("button", { name: retry }));
    await waitFor(() => expect(container.querySelector('input[name="email"]')).toHaveValue("hr@example.test"));
  });

  it.each(NO_ROW.flatMap(([when, then, settled]) => [
    [when, "en", then, settled, "We couldn't read the saved HR directory, so nothing was saved. Your sign-in, your role or the union open on your account may have changed. Check them, then save again."],
    [when, "es", then, settled, "No pudimos leer el directorio de RR. HH. guardado, así que no se guardó nada. Puede que haya cambiado tu inicio de sesión, tu rol o el sindicato abierto en tu cuenta. Compruébalo y guarda de nuevo."],
  ]))("says it also when a save finds no row because %s, and saves once that is settled (%s)", async (_when, lang, then, settled, said) => {
    const db = hrDatabase();
    const view = await openDirectory(db, lang);
    view.type("hours", "Mornings");
    Object.assign(db, then);
    view.save();
    expect(await within(view.form).findByRole("alert")).toHaveTextContent(said);
    expect(db.saves).toEqual([]);
    expect(view.field("hours")).toHaveValue("Mornings");
    Object.assign(db, settled);
    await waitFor(() => expect(view.form.querySelector('button[type="submit"]')).not.toHaveAttribute("aria-disabled"));
    view.save();
    await waitFor(() => expect(db.row.hours).toBe("Mornings"));
  });

  it("keeps the focus on the reason when a second try finds the access ended", async () => {
    const db = hrDatabase({ ...DIRECTORY, enabled: false });
    db.readError = { code: "57014", message: "statement timeout" };
    await openDirectoryPage(db);
    const again = await screen.findByRole("button", { name: "Try again" });
    db.readError = { code: "42501", message: "permission denied for table organization_hr_directory" };
    again.focus();
    fireEvent.click(again);
    await waitFor(() => expect(screen.getByText("Your role does not allow this change, so nothing was changed.")).toHaveFocus());
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it.each(["PGRST301", "PGRST303"].flatMap((code) => [["en", "Sign in and complete the second verification step to continue.", "Try again", code], ["es", "Inicia sesión y completa el segundo paso de verificación para continuar.", "Intentar de nuevo", code]]))("opens with Try again once an expired sign-in has renewed itself (%s, %s, %s, %s)", async (lang, said, retry, code) => {
    const db = hrDatabase({ ...DIRECTORY, enabled: false });
    db.readError = { code, message: "JWT expired" };
    const { container } = await openDirectoryPage(db, lang);
    expect(await screen.findByText(said)).toHaveAttribute("role", "alert");
    // The same person's session renews: the page is not read again for it.
    db.readError = null;
    fireEvent.click(screen.getByRole("button", { name: retry }));
    await waitFor(() => expect(container.querySelector('input[name="email"]')).toHaveValue("hr@example.test"));
    expect(container.querySelector('input[name="name"]')).toHaveFocus();
    expect(screen.queryByText(said)).toBeNull();
  });

  it("never lets an older copy of the page undo a save", async () => {
    const db = hrDatabase();
    const view = await openDirectory(db);
    db.pageRow = { ...DIRECTORY };
    view.type("hours", "Mornings");
    view.save();
    await waitFor(() => expect(db.row.hours).toBe("Mornings"));
    await view.readAgain();
    expect(view.field("hours")).toHaveValue("Mornings");
  });

  // #16739. `readAgain` with `pageRow`: the page's own reading, older than the last one before a save.
  it("names the colleague's hours when an older reading of the page brings the person's own", async () => {
    const db = hrDatabase();
    const view = await openDirectory(db);
    const saves = async (hours) => { view.type("hours", hours); view.save(); await waitFor(() => expect(db.row.hours).toBe(hours)); await act(async () => {}); await act(async () => {}); };
    // The page has not read that save yet.
    db.pageRow = { ...DIRECTORY };
    await saves("Mornings");
    const older = { ...db.row };
    db.row = { ...db.row, hours: "Afternoons" };
    view.type("hours", "Evenings");
    view.save();
    await waitFor(() => expect(view.form).toHaveTextContent(/Hours.*Afternoons/));
    db.pageRow = older;
    await view.readAgain();
    expect(view.form).toHaveTextContent(/Hours.*Afternoons/);
    expect(view.form).not.toHaveTextContent("Mornings");
    expect(view.field("hours")).toHaveValue("Evenings");
  });

  it.each([["the phone alone", "phone", "555 0122"], ["other hours", "hours", "Nights"]])("never puts a late page's hours over a colleague's, saving %s", async (_what, name, value) => {
    const db = hrDatabase();
    const view = await openDirectory(db);
    const settled = async () => { await act(async () => {}); await act(async () => {}); };
    const change = async (hours) => { db.row = { ...db.row, hours }; await view.readAgain(); };
    view.type("hours", "Mornings"); view.save();
    await waitFor(() => expect(db.row.hours).toBe("Mornings")); await settled();
    await change("Afternoons");
    // Read by the page right after the save: a colleague has put the first hours back.
    db.pageRow = { ...db.row, hours: "Mornings" };
    view.type("hours", "Evenings"); view.save();
    await waitFor(() => expect(db.row.hours).toBe("Evenings")); await settled();
    await view.readAgain();
    db.saves.length = 0;
    view.type(name, value); view.save();
    if (name === "phone") await waitFor(() => expect(db.saves).toHaveLength(1));
    else expect(await within(view.form).findByText(/was not saved, because someone else changed it first/)).toBeInTheDocument();
    expect(db.row).toEqual({ ...DIRECTORY, hours: "Evenings", ...(name === "phone" ? { phone: value } : {}) });
  });

  it.each([["shown", true], ["hidden", false]])("saves nothing when a %s directory's row can no longer be read", async (_state, enabled) => {
    const db = hrDatabase({ ...DIRECTORY, enabled });
    const view = await openDirectory(db);
    view.type("hours", "Mornings");
    db.row = null;
    view.save();
    // Nobody removes a directory: the person may not read it now.
    expect(await within(view.form).findByRole("alert")).toHaveTextContent("We couldn't read the saved HR directory, so nothing was saved.");
    expect(db.saves).toEqual([]);
  });

  it("shows the box as a colleague left it after the directory was hidden and shown again", async () => {
    const db = hrDatabase();
    const view = await openDirectory(db);
    fireEvent.click(view.field("enabled"));
    view.save();
    await waitFor(() => expect(db.row.enabled).toBe(false));
    await waitFor(() => expect(within(view.form).getByRole("button", { name: "Save directory" })).not.toHaveAttribute("aria-disabled"));
    await act(async () => {});
    db.row.enabled = true;
    await view.readAgain();
    await waitFor(() => expect(view.field("enabled")).toBeChecked());
  });

  it.each([
    ["en", false, "Someone else checked “Show this HR directory to workers” while you had this form open. Your choice is still here and is not saved. If you save it, it replaces theirs."],
    ["es", true, "Otra persona desmarcó «Mostrar este directorio de RR. HH. a los trabajadores» mientras tenías abierto este formulario. Tu elección sigue aquí y no está guardada. Si la guardas, reemplaza la suya."],
  ])("says in %s which way a colleague left the box", async (lang, first, sentence) => {
    const db = hrDatabase({ ...DIRECTORY, enabled: first });
    const view = await openDirectory(db, lang);
    // Both people change the box the same way; then this person changes it back.
    fireEvent.click(view.field("enabled"));
    db.row.enabled = !first;
    await view.readAgain();
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
    fireEvent.click(view.field("enabled"));
    expect(within(view.form).getByText(sentence)).toHaveAttribute("role", "alert");
    expect(view.field("enabled")).toHaveAccessibleDescription(sentence);
  });

  it("never writes one organization's details over another's when the person switches during the save", async () => {
    const db = hrDatabase();
    const transition = { current: null };
    const pending = { current: new Set() };
    const view = await openDirectory(db, "en", (start) => fencedChapterWrite(transition, pending, start));
    let release;
    db.holdRead = new Promise((resolve) => { release = resolve; });
    view.type("hours", "Mornings");
    view.save();
    await waitFor(() => expect(pending.current.size).toBe(1));
    // switchChapterScope in src/App.jsx: a switch waits for every write under way.
    const switched = Promise.allSettled([...pending.current]).then(() => { db.selected = "otherRow"; });
    await act(async () => { release(); await switched; });
    expect(db.row.hours).toBe("Mornings");
    expect(db.otherRow).toEqual({ ...DIRECTORY, name: "Other local" });
    // And none starts while a switch is under way.
    transition.current = { operation: { isCurrent: () => true } };
    await waitFor(() => expect(within(view.form).getByRole("button", { name: "Save directory" })).not.toHaveAttribute("aria-disabled"));
    view.type("notes", "Ask for Lee");
    view.save();
    expect(await within(view.form).findByRole("alert")).toHaveTextContent("You're switching campaigns, so the HR directory wasn't saved. Save again when the switch is done. If it doesn't finish, reload the page.");
    expect(db.saves).toHaveLength(1);
    expect(view.field("notes")).toHaveValue("Ask for Lee");
  });

  it.each([
    ["changed by a colleague", (db) => { db.row.email = "people@example.test"; }, "The HR directory was not saved, because someone else changed it first. Open it again to make your change."],
    ["not readable", (db) => { db.readError = { code: "57014", message: "statement timeout" }; }, "We couldn't check the details saved now, so the HR directory wasn't saved. Try again."],
  ])("tells the app when a save of details %s is stopped after the page was left", async (_what, change, said) => {
    const db = hrDatabase();
    const onNotice = vi.fn();
    const view = await openDirectory(db, "en", undefined, onNotice);
    let release;
    db.holdRead = new Promise((resolve) => { release = resolve; });
    change(db);
    view.type("email", "mine@example.test");
    view.save();
    cleanup();
    await act(async () => { release(); });
    await waitFor(() => expect(onNotice).toHaveBeenCalledExactlyOnceWith(said, null, { failure: true }));
    expect(db.saves).toEqual([]);
  });

  it("tells the app nothing while the form is open to say it", async () => {
    const db = hrDatabase();
    const onNotice = vi.fn();
    const view = await openDirectory(db, "en", undefined, onNotice);
    db.row.email = "people@example.test";
    view.type("email", "mine@example.test");
    view.save();
    await within(view.form).findByText(/The HR directory was not saved/);
    expect(onNotice).not.toHaveBeenCalled();
  });

  it("sends nothing when nothing was changed, and says so", async () => {
    const db = hrDatabase();
    const view = await openDirectory(db);
    view.save();
    expect(await within(view.form).findByText("There was nothing to save. The HR directory already has these details.")).toBeInTheDocument();
    expect(db.saves).toEqual([]);
  });

  it("sets up a directory that does not exist yet", async () => {
    const db = hrDatabase(null);
    const view = await openDirectory(db);
    expect(view.field("enabled")).toBeChecked();
    view.type("name", "People Support");
    view.save();
    await waitFor(() => expect(db.row).toMatchObject({ name: "People Support", email: "", enabled: true }));
  });

  it("says it in Spanish, and names a value that was cleared", async () => {
    const db = hrDatabase();
    const view = await openDirectory(db, "es");
    db.row.phone = "";
    view.type("phone", "555 0111");
    view.save();
    expect(await within(view.form).findByText("Otra persona cambió «Teléfono» mientras tenías abierto este formulario. Ahora está en blanco. Lo que escribiste sigue aquí y no está guardado. Si lo guardas, reemplaza lo suyo.")).toBeInTheDocument();
    expect(db.saves).toEqual([]);
  });
});

// #15526: the database compares what the page read just before the save.
describe("the HR directory save that compares what was seen", () => {
  const SAY = {
    en: { phone: "“Phone”", rights: "Emergency rights", hr: "HR contact", saved: "HR directory saved.", changed: "The HR directory was not saved, because someone else changed it first. Check the form and save again.",
      kept: (fields) => `Someone else changed ${fields} while you had this form open. Those changes were kept.`,
      union: "Your account has another union open now, so the HR directory was not saved. Open this union again, then save again.",
      signIn: "Sign in and complete the second verification step to continue.", role: "Your role does not allow this change, so nothing was changed." },
    es: { phone: "«Teléfono»", rights: "Derechos de emergencia", hr: "Contacto de RR. HH.", saved: "Directorio de RR. HH. guardado.", changed: "No se guardó el directorio de RR. HH., porque otra persona lo cambió antes. Revisa el formulario y guarda de nuevo.",
      kept: (fields) => `Otra persona cambió ${fields} mientras tenías abierto este formulario. Esos cambios se conservaron.`,
      union: "Tu cuenta tiene ahora abierto otro sindicato, así que no se guardó el directorio de RR. HH. Abre de nuevo este sindicato y guarda otra vez.",
      signIn: "Inicia sesión y completa el segundo paso de verificación para continuar.", role: "Tu rol no permite este cambio, así que no se cambió nada." },
  };
  const languages = [["en"], ["es"]];
  const T1 = "2026-12-30T10:00:00.123456+00:00";
  const comparing = (row) => Object.assign(hrDatabase(row), { stamp: T1 });
  // One change of a colleague that lands after the page has read and before its save.
  const lands = (db, change) => { let done = false; db.beforeSave = () => { if (!done) { done = true; db.row = { ...db.row, ...change }; db.stamp = "2026-12-30T10:01:00.5+00:00"; } }; };
  const alerts = (view) => within(view.form).queryAllByRole("alert").map((line) => line.textContent);
  const free = (view) => waitFor(() => expect(view.form.querySelector('button[type="submit"]')).not.toHaveAttribute("aria-disabled"));

  it("sends the union and the time of what it read, and null when there is no directory yet", async () => {
    const db = comparing();
    const view = await openDirectory(db);
    view.type("hours", "Mornings");
    view.save();
    await waitFor(() => expect(db.saves).toHaveLength(1));
    expect(db.saves[0]).toMatchObject({ p_hours: "Mornings", p_expected_organization_id: ORGANIZATION, p_expected_updated_at: T1 });
    cleanup();
    const none = comparing(null);
    const empty = await openDirectory(none);
    empty.type("name", "People Support");
    empty.save();
    await waitFor(() => expect(none.saves).toHaveLength(1));
    expect(none.saves[0]).toMatchObject({ p_name: "People Support", p_expected_updated_at: null });
  });

  it.each(languages)("replaces no value that lands between the read and the save (%s)", async (lang) => {
    const db = comparing();
    const view = await openDirectory(db, lang);
    lands(db, { phone: "555 0199" });
    view.type("phone", "555 0111");
    view.save();
    await waitFor(() => expect(alerts(view)).toContain(SAY[lang].changed));
    expect(alerts(view).some((line) => line.includes(SAY[lang].phone) && line.includes("555 0199"))).toBe(true);
    expect(db.row.phone).toBe("555 0199");
    expect(db.saves).toEqual([]);
    expect(view.field("phone")).toHaveValue("555 0111");
    await free(view);
    view.save();
    await waitFor(() => expect(db.row.phone).toBe("555 0111"));
  });

  it.each(languages)("saves beside a colleague's change to another field that lands there, and names it (%s)", async (lang) => {
    const db = comparing();
    const view = await openDirectory(db, lang);
    lands(db, { phone: "555 0199" });
    view.type("hours", "Mornings");
    view.save();
    expect(await within(view.form).findByText(`${SAY[lang].saved} ${SAY[lang].kept(SAY[lang].phone)}`)).toBeInTheDocument();
    expect(db.row).toEqual({ ...DIRECTORY, hours: "Mornings", phone: "555 0199" });
    expect(db.saves).toHaveLength(1);
  });

  it("stops and says so when the directory keeps changing", async () => {
    const db = comparing();
    const view = await openDirectory(db);
    let turn = 0;
    db.beforeSave = () => { turn += 1; db.row = { ...db.row, notes: `Note ${turn}` }; db.stamp = `turn ${turn}`; };
    view.type("hours", "Mornings");
    view.save();
    await waitFor(() => expect(alerts(view)).toEqual([SAY.en.changed]));
    expect(turn).toBe(3);
    expect(db.saves).toEqual([]);
    expect(view.field("hours")).toHaveValue("Mornings");
  });

  it.each(languages)("writes to no other union that was opened elsewhere meanwhile (%s)", async (lang) => {
    const db = comparing();
    const view = await openDirectory(db, lang);
    db.beforeSave = () => { db.selected = "otherRow"; };
    view.type("hours", "Mornings");
    view.save();
    await waitFor(() => expect(alerts(view)).toEqual([SAY[lang].union]));
    expect(db.saves).toEqual([]);
    expect(db.otherRow).toEqual({ ...DIRECTORY, name: "Other local" });
    expect(view.field("hours")).toHaveValue("Mornings");
  });

  it("saves as before on a database that does not compare yet", async () => {
    const db = Object.assign(hrDatabase(), { beforeSave: null });
    const view = await openDirectory(db);
    view.type("hours", "Mornings");
    view.save();
    expect(await within(view.form).findByText("HR directory saved.")).toBeInTheDocument();
    expect(db.saves).toHaveLength(1);
    expect(Object.keys(db.saves[0]).sort()).toEqual([...Object.keys(DIRECTORY).map((name) => `p_${name}`), "p_idempotency_key"].sort());
  });

  it.each(languages)("names once what a stopped save left as a colleague had changed it (%s)", async (lang) => {
    const db = comparing();
    const view = await openDirectory(db, lang);
    Object.assign(db.row, { email: "people@example.test", phone: "555 0199" });
    db.stamp = "2026-12-30T10:01:00.5+00:00";
    view.type("email", "mine@example.test");
    view.save();
    await waitFor(() => expect(alerts(view)).toContain(SAY[lang].changed));
    await free(view);
    view.save();
    // The e-mail address is the person's own now, so only the phone number is named.
    expect(await within(view.form).findByText(`${SAY[lang].saved} ${SAY[lang].kept(SAY[lang].phone)}`)).toBeInTheDocument();
    expect(db.row).toEqual({ ...DIRECTORY, email: "mine@example.test", phone: "555 0199" });
    await free(view);
    view.type("hours", "Mornings");
    view.save();
    expect(await within(view.form).findByText(SAY[lang].saved)).toBeInTheDocument();
  });

  // Another part of Member support closes the form for good; the next one starts from
  // what the page has read since, which shows the colleague's value already.
  describe("what a stopped save left, after HR was left and opened again", () => {
    const rest = () => act(async () => { await new Promise((resolve) => { setTimeout(resolve, 5); }); });
    async function openPage(db, lang) {
      const page = await openDirectoryPage(db, lang);
      const form = () => page.container.querySelector('input[name="department"]')?.form;
      let reads = 0;
      const shown = () => waitFor(() => expect(form()).toBeTruthy());
      await shown();
      return {
        form, text: () => form().textContent,
        type: (name, value) => fireEvent.change(form().elements.namedItem(name), { target: { value } }),
        save: () => fireEvent.submit(form()),
        free: () => waitFor(() => expect(form().querySelector('button[type="submit"]')).not.toHaveAttribute("aria-disabled")),
        async closeAndOpen(meanwhile = async () => {}, { stale = false } = {}) {
          const old = form();
          fireEvent.click(screen.getByRole("button", { name: SAY[lang].rights }));
          await waitFor(() => expect(form()).toBeFalsy());
          await meanwhile();
          if (!stale) { reads += 1; page.rerender(page.view(reads)); }
          await rest();
          fireEvent.click(screen.getByRole("button", { name: SAY[lang].hr }));
          await shown();
          expect(old.isConnected).toBe(false);
          expect(form()).not.toBe(old);
          if (!stale) expect(form().elements.namedItem("phone")).toHaveValue("555 0199");
        },
        reread() { reads += 1; page.rerender(page.view(reads)); },
      };
    }
    // Both changed Hours, the colleague alone Phone: the save stops on Hours.
    const colleague = (db) => { db.row = { ...db.row, hours: "Evenings", phone: "555 0199" }; db.stamp = "second"; };
    const named = (lang) => `${SAY[lang].saved} ${SAY[lang].kept(SAY[lang].phone)}`;

    it.each(languages)("is named with the next save, once (%s)", async (lang) => {
      const db = comparing();
      const page = await openPage(db, lang);
      page.type("hours", "Mornings");
      colleague(db);
      page.save();
      await waitFor(() => expect(page.text()).toContain(SAY[lang].changed));
      await page.free();
      await page.closeAndOpen();
      page.type("title", "HR lead");
      page.save();
      await waitFor(() => expect(page.text()).toContain(SAY[lang].saved));
      expect(page.text()).toContain(named(lang));
      expect(db.row).toMatchObject({ title: "HR lead", phone: "555 0199" });
      await rest(); await page.free();
      await page.closeAndOpen();
      page.type("title", "HR partner");
      page.save();
      await waitFor(() => expect(db.row.title).toBe("HR partner"));
      await waitFor(() => expect(page.text()).toContain(SAY[lang].saved));
      expect(page.text()).not.toContain(SAY[lang].kept(SAY[lang].phone));
    });

    it("is named also when the save stopped only after HR was left", async () => {
      const db = comparing();
      const page = await openPage(db, "en");
      let read;
      db.holdRead = new Promise((resolve) => { read = resolve; });
      page.type("hours", "Mornings");
      colleague(db);
      page.save();
      await rest();
      await page.closeAndOpen(async () => { await act(async () => { read(); }); await rest(); });
      expect(db.saves).toEqual([]);
      page.type("title", "HR lead");
      page.save();
      await waitFor(() => expect(page.text()).toContain(named("en")));
    });

    it.each([["the answer was lost", { message: "Failed to fetch" }, true], ["the save was refused", { code: "57014", message: "statement timeout" }, false]])("names no value of the person's own as a colleague's when %s", async (_when, error, stored) => {
      const db = comparing();
      const page = await openPage(db, "en");
      page.type("hours", "Mornings");
      colleague(db);
      page.save();
      await waitFor(() => expect(page.text()).toContain(SAY.en.changed));
      await page.free();
      page.type("phone", "555 0111");
      const send = db.client.rpc.getMockImplementation();
      let sent = 0;
      db.client.rpc.mockImplementation(async (name, args) => {
        if (name !== "save_organization_hr_directory" || sent > 0) return send(name, args);
        sent += 1;
        if (stored) await send(name, args);
        return { data: null, error };
      });
      page.save();
      await waitFor(() => expect(sent).toBe(1));
      await rest(); await page.free();
      // Refused: the person takes their own number back, so the colleague's is left and named.
      if (!stored) page.type("phone", "555 0199");
      page.save();
      await waitFor(() => expect(page.text()).toContain(stored ? "There was nothing to save" : named("en")));
      expect(page.text().includes("Someone else changed")).toBe(!stored);
      expect(db.row).toMatchObject({ hours: "Mornings", phone: stored ? "555 0111" : "555 0199" });
    });

    // #17080: the form was opened again while the save that names the change was still running.
    const nameWhileLeft = async (lang, db, page) => {
      const send = db.client.rpc.getMockImplementation();
      let answer;
      const held = new Promise((resolve) => { answer = resolve; });
      db.client.rpc.mockImplementationOnce(async (name, args) => { const result = await send(name, args); await held; return result; });
      page.type("title", "HR lead");
      db.row = { ...db.row, phone: "555 0199" }; db.stamp = "second";
      page.save();
      await waitFor(() => expect(db.row.title).toBe("HR lead"));
      await page.closeAndOpen(undefined, { stale: true });
      await act(async () => { answer(); }); await rest();
      page.reread(); await rest(); await page.free();
      expect(page.form().elements.namedItem("phone")).toHaveValue("555 0199");
    };

    it.each(languages)("is not named a second time by a form opened while the save that named it ran (%s)", async (lang) => {
      const db = comparing();
      const page = await openPage(db, lang);
      await nameWhileLeft(lang, db, page);
      page.type("title", "HR partner");
      page.save();
      await waitFor(() => expect(db.row.title).toBe("HR partner"));
      await waitFor(() => expect(page.text()).toContain(SAY[lang].saved));
      expect(page.text()).not.toContain(SAY[lang].kept(SAY[lang].phone));
    });

    it.each(["a newer value", "the same value over the person's own"])("is named again when a colleague has stored %s since", async (what) => {
      const db = comparing();
      const page = await openPage(db, "en");
      await nameWhileLeft("en", db, page);
      if (what !== "a newer value") {
        page.type("phone", "555 0111");
        page.save();
        await waitFor(() => expect(db.row.phone).toBe("555 0111"));
        await rest(); await page.free();
      }
      db.row = { ...db.row, phone: what === "a newer value" ? "555 0222" : "555 0199" }; db.stamp = "later";
      page.type("title", "HR partner");
      page.save();
      await waitFor(() => expect(db.row.title).toBe("HR partner"));
      await waitFor(() => expect(page.text()).toContain(named("en")));
    });

    it("is not named when the person has set that field since", async () => {
      const db = comparing();
      const page = await openPage(db, "en");
      page.type("hours", "Mornings");
      colleague(db);
      page.save();
      await waitFor(() => expect(page.text()).toContain(SAY.en.changed));
      await page.free();
      await page.closeAndOpen();
      page.type("phone", "555 0111");
      page.save();
      await waitFor(() => expect(db.row.phone).toBe("555 0111"));
      await waitFor(() => expect(page.text()).toContain(SAY.en.saved));
      expect(page.text()).not.toContain("Someone else");
    });
  });

  it.each(languages.flatMap(([lang]) => [
    [lang, "signIn", { code: "PGRST301", message: "JWT expired" }], [lang, "signIn", { code: "42501", message: "authentication required" }],
    [lang, "signIn", { code: "42501", message: "mfa required" }],
    [lang, "role", { code: "42501", message: "permission denied for table organization_hr_directory" }],
  ]))("names why it could not read or save when the sign-in or the access ended (%s, %s, %o)", async (lang, reason, error) => {
    const db = comparing();
    const view = await openDirectory(db, lang);
    view.type("hours", "Mornings");
    db.readError = error;
    view.save();
    await waitFor(() => expect(alerts(view)).toEqual([SAY[lang][reason]]));
    await free(view);
    // The read passes, the save itself is refused.
    db.readError = null;
    const send = db.client.rpc.getMockImplementation();
    db.client.rpc.mockImplementation(async (name, args) => (name === "save_organization_hr_directory" ? { data: null, error } : send(name, args)));
    view.save();
    await waitFor(() => expect(db.client.rpc).toHaveBeenCalledWith("save_organization_hr_directory", expect.anything()));
    await waitFor(() => expect(alerts(view)).toEqual([SAY[lang][reason]]));
    expect(db.saves).toEqual([]);
    expect(view.field("hours")).toHaveValue("Mornings");
  });
});

// A person's own save whose answer was lost, or that is stored only after the
// next press has read, is never called somebody else's change (#15730).
describe("the person's own save whose answer was lost", () => {
  const rest = () => act(async () => { await new Promise((resolve) => { setTimeout(resolve, 5); }); });
  const assignment = {
    functions: ["assign_member_case"],
    async open() {
      const db = caseDatabase();
      const view = await openAssignment(db);
      return { db, text: () => view.form.textContent, press: view.save, choose: (value) => view.choose("steward", value), stored: () => db.steward, set: (value) => { db.steward = value; } };
    },
    before: "s1", first: "s3", more: "s2",
  };
  const coordinatorRole = { ...assignment, before: "c1", first: "c2", more: "", async open() {
    const db = caseDatabase();
    const view = await openAssignment(db);
    return { db, text: () => view.form.textContent, press: view.save, choose: (value) => view.choose("coordinator", value), stored: () => db.coordinator ?? "", set: (value) => { db.coordinator = value; } };
  } };
  const directory = {
    functions: ["save_organization_hr_directory"],
    async open() {
      const db = hrDatabase();
      const view = await openDirectory(db);
      return { db, text: () => view.form.textContent, press: view.save, choose: (value) => view.type("email", value), stored: () => db.row.email, set: (value) => { db.row.email = value; } };
    },
    before: DIRECTORY.email, first: "mine@example.test", more: "ours@example.test",
  };
  const forms = [["case assignment, Steward", assignment], ["case assignment, Coordinator", coordinatorRole], ["HR directory", directory]];
  const cases = forms.flatMap(([name, form]) => LOST_ANSWERS.flatMap((how) => [[name, how, "the same choice", form], [name, how, "one more edit", form]]));

  it.each(cases)("%s, %s answer, %s: is theirs", async (_name, how, what, form) => {
    const page = await form.open();
    loseFirstSave(page.db, form.functions, how);
    page.choose(form.first); page.press(); await rest(); await rest();
    if (what === "one more edit") page.choose(form.more);
    page.press(); await rest(); await rest();
    expect(page.text()).not.toMatch(/[Ss]omeone else/);
    expect(page.stored()).toBe(what === "one more edit" ? form.more : form.first);
  });

  it.each(forms)("%s: a colleague's change between the two presses is still told", async (_name, form) => {
    const page = await form.open();
    loseFirstSave(page.db, form.functions, "lost");
    page.choose(form.first); page.press(); await rest(); await rest();
    const theirs = form.more || null;
    page.set(theirs);
    page.press(); await rest(); await rest();
    expect(page.text()).toMatch(/[Ss]omeone else/);
    expect(page.stored()).toBe(theirs ?? "");
  });

  it.each(forms)("%s: after a stop and then a lost answer, the person's own choice is not called somebody else's", async (_name, form) => {
    const page = await form.open();
    page.choose(form.first);
    page.set(form.more || null);
    page.press(); await rest(); await rest();
    expect(page.text()).toMatch(/[Ss]omeone else/);
    loseFirstSave(page.db, form.functions, "lost");
    page.press(); await rest(); await rest();
    expect(page.stored()).toBe(form.first);
    // Another choice, and a page that reads what is stored now.
    page.choose(form.before);
    const real = page.db.client.rpc.getMockImplementation();
    page.db.client.rpc.mockImplementation((name, args) => (form.functions.includes(name) ? new Promise(() => {}) : real(name, args)));
    page.press(); await rest(); await rest();
    expect(page.text()).not.toMatch(/[Ss]omeone else/);
  });

  it.each(forms)("%s: one that arrived and was changed back is not repeated without saying so", async (_name, form) => {
    const page = await form.open();
    page.db.stamp = "2026-12-24T10:00:00.000001Z";
    loseFirstSave(page.db, form.functions, "lost");
    page.choose(form.first); page.press(); await rest(); await rest();
    page.set(form.before);
    page.db.stamp = "2026-12-24T10:05:00.000001Z";
    page.press(); await rest(); await rest();
    expect(page.text()).toMatch(/This changed after your last save/);
    expect(page.text()).not.toMatch(/[Ss]omeone else/);
    expect(page.stored()).toBe(form.before);
    page.press(); await rest(); await rest();
    expect(page.stored()).toBe(form.first);
  });
});
