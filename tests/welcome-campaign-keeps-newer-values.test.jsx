// BUG-UG-WHOLE-ROW-STAFF-FORMS-PUT-OLDER-VALUES-BACK-20261224 (#15730):
// the welcome campaigns on Member operations, where an older copy sends email.
// The save functions here do what the database's do: a campaign's name and
// state, a whole message, and any enrollment state. A colleague changes one
// while the page is open, and then the page saves. All values are fictional.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemberOperations } from "../src/features/memberOperations/MemberOperations.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";
import { allowWorkspaceNavigation } from "../src/lib/navigationGuard.js";
import { refuseStaleSave } from "./helpers/expectedSaves.js";
import { LOST_ANSWERS, loseFirstSave } from "./helpers/ownLostSave.js";

const ORG = "22222222-2222-4222-8222-222222222222";
const actor = { userId: "11111111-1111-4111-8111-111111111111", selectedOrganizationId: ORG, membershipStatus: "active", selectedHat: "admin", organizationRoles: ["admin"], mfaSatisfied: true };
const ARCHIVED = { en: "Someone else archived this campaign while you had this open, so nothing was changed. It stays archived.", es: "Otra persona archivó esta campaña mientras tenías esto abierto, así que no se cambió nada. Sigue archivada." };
const MESSAGES = { en: "Someone else changed these messages while you had this open, so nothing was turned on. The newer ones are under “Manage campaign” now. Check them and try again.", es: "Otra persona cambió estos mensajes mientras tenías esto abierto, así que no se activó nada. Los más recientes ya están en «Administrar campaña». Revísalos e inténtalo de nuevo." };
const CHANGED_MESSAGE = { en: "Someone else changed this message while you had it open, so nothing was saved. What you left alone shows their version now. Check the whole message and save again.", es: "Otra persona cambió este mensaje mientras lo tenías abierto, así que no se guardó nada. Lo que no cambiaste muestra ahora su versión. Revisa todo el mensaje y guarda de nuevo." };
const ENDED = { en: "Someone else cancelled this enrollment, or it is already complete, so nothing was changed.", es: "Otra persona canceló esta inscripción, o ya está completa, así que no se cambió nada." };
const UNCHECKED = "We couldn't check what is saved now, so nothing was saved. Try again.";
const settle = () => act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
// A save reads, sends and reads again: each step takes a turn of its own.
const rest = async () => { for (let turn = 0; turn < 8; turn += 1) await settle(); };
// A press in the first second after a stop does not count, so a test that
// answers one moves the clock past it.
let ahead = 0;
const realNow = performance.now.bind(performance);
const afterReading = async () => { await settle(); ahead += 1001; };
beforeEach(() => { vi.spyOn(performance, "now").mockImplementation(() => realNow() + ahead); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

function database({ campaign = {}, step = {}, enrollment = {} } = {}) {
  const db = { org: ORG, readError: null, holdRead: null, writes: [], listed: [], pages: [] };
  db.step = { id: "s1", position: 0, delayDays: 0, locale: "en", subject: "Welcome", body: "Tuesday at 6", active: true, ...step };
  db.enrollment = { id: "e1", memberUserId: "m1", memberName: "Avery Brooks", state: "active", nextStepPosition: 0, enrolledAt: "2026-12-01T17:00:42.123456+00:00", deliveries: [], ...enrollment };
  db.campaign = { id: "c1", name: "First week", state: "active", ...campaign };
  db.inFirstPage = true;
  const writes = {
    save_welcome_campaign: (a) => Object.assign(db.campaign, { name: a.p_name, state: a.p_state }),
    save_welcome_campaign_step: (a) => a.p_step_id && Object.assign(db.step, { position: a.p_position, delayDays: a.p_delay_days, locale: a.p_locale, subject: a.p_subject, body: a.p_body, active: a.p_active }),
    transition_member_welcome_enrollment: (a) => Object.assign(db.enrollment, { state: a.p_state }),
  };
  db.client = { rpc: vi.fn(async (name, args) => {
    if (writes[name]) {
      const refused = refuseStaleSave(db, name, args, () => ({ save_welcome_campaign: db.campaign, transition_member_welcome_enrollment: db.enrollment })[name] ?? { ...db.step, delay_days: db.step.delayDays });
      if (refused) return { data: null, error: refused };
      db.writes.push(name); writes[name](args); return { data: {}, error: null }; }
    if (name === "list_welcome_campaign_enrollments") { db.listed.push(args); return { data: structuredClone(db.pages.shift() ?? { items: [db.enrollment], nextCursor: null }), error: null }; }
    if (name !== "get_member_operations_workspace") return { data: {}, error: null };
    await db.holdRead;
    return db.readError ? { data: null, error: db.readError } : { data: structuredClone({ state: "ready", organizationId: db.org, directory: { items: [], nextCursor: null }, imports: [],
      campaigns: db.gone ? [] : [{ ...db.campaign, steps: [db.step], enrollments: db.inFirstPage ? [db.enrollment] : [], enrollmentNextCursor: db.inFirstPage ? null : { enrolledAt: "2026-12-02T00:00:00Z", id: "e0" } }] }), error: null };
  }) };
  return db;
}

async function open(db, { lang = "en", manage = true } = {}) {
  vi.stubGlobal("confirm", () => true);
  const say = { onNotice: vi.fn(), onLastingNotice: vi.fn() };
  const view = render(<LanguageProvider lang={lang}><MemberOperations actor={actor} client={db.client} {...say} /></LanguageProvider>);
  const press = (key, exact = t(lang, `memberOperations.welcome.${key}`)) => fireEvent.click(screen.getByRole("button", { name: exact }));
  fireEvent.click(await screen.findByRole("button", { name: t(lang, "memberOperations.tab.welcome") }));
  if (manage) press("manage");
  return { ...say, ...view, press };
}
async function openEdit(db, options) {
  const page = await open(db, options);
  page.press("edit");
  const form = screen.getByRole("heading", { name: t(options?.lang ?? "en", "memberOperations.welcome.step.editTitle") }).closest("form");
  return { ...page, form, field: (name) => form.elements.namedItem(name), type: (name, value) => fireEvent.change(form.elements.namedItem(name), { target: { value } }) };
}
const SAVED = "Welcome step saved.";

describe("editing a welcome message", () => {
  it("one a colleague switched off stays off, and their words stay", async () => {
    const db = database();
    const page = await openEdit(db);
    Object.assign(db.step, { active: false, body: "Thursday at 7" });
    page.type("delayDays", "3");
    fireEvent.submit(page.form);
    await waitFor(() => expect(db.step.delayDays).toBe(3));
    expect(db.step).toMatchObject({ active: false, body: "Thursday at 7", subject: "Welcome", position: 0, locale: "en" });
    await waitFor(() => expect(page.onLastingNotice).toHaveBeenCalledWith(`${SAVED} Someone else changed “Message” and “Active” while you had this open. Those changes were kept.`, null, { stay: true }));
    expect(page.onNotice).not.toHaveBeenCalled();
  });

  it("saves plainly when nobody else changed it, and can switch it off", async () => {
    const db = database();
    const page = await openEdit(db);
    fireEvent.click(page.field("active"));
    fireEvent.submit(page.form);
    await waitFor(() => expect(page.onNotice).toHaveBeenCalledWith(SAVED));
    expect(db.step).toEqual({ id: "s1", position: 0, delayDays: 0, locale: "en", subject: "Welcome", body: "Tuesday at 6", active: false });
    await waitFor(() => expect(screen.getByRole("heading", { name: "Add an ordered step" })).toBeInTheDocument());
    expect(page.onLastingNotice).not.toHaveBeenCalled();
  });

  it("stops on words both changed, shows theirs, and saves on the second try", async () => {
    const db = database();
    const page = await openEdit(db);
    db.step.body = "Thursday at 7";
    page.type("body", "Friday at 5");
    fireEvent.submit(page.form);
    expect(await screen.findByText(/It is now “Thursday at 7”/)).toBeInTheDocument();
    expect(screen.getByText("Nothing was saved, because someone else changed this first. Check it and save again.")).toHaveAttribute("role", "alert");
    expect(page.field("body")).toHaveValue("Friday at 5");
    expect(page.field("body")).toHaveAccessibleDescription(/It is now “Thursday at 7”/);
    expect(db.writes).toEqual([]);
    await afterReading();
    fireEvent.submit(page.form);
    await waitFor(() => expect(db.step.body).toBe("Friday at 5"));
  });

  it.each([["en", CHANGED_MESSAGE.en],
    ["es", CHANGED_MESSAGE.es]])("turning it on stops once on words the person has not seen (%s)", async (lang, said) => {
    const db = database({ step: { active: false } });
    const page = await openEdit(db, { lang });
    db.step.body = "Thursday at 7";
    fireEvent.click(page.field("active"));
    fireEvent.submit(page.form);
    expect(await screen.findByText(said)).toHaveAttribute("role", "alert");
    expect(db.writes).toEqual([]);
    expect(page.field("body")).toHaveValue("Thursday at 7");
    await afterReading();
    fireEvent.submit(page.form);
    await waitFor(() => expect(db.step).toMatchObject({ active: true, body: "Thursday at 7" }));
  });

  it("one that is on never goes out as a mix nobody has read", async () => {
    const db = database();
    const page = await openEdit(db);
    db.step.subject = "Their subject";
    page.type("body", "My words");
    fireEvent.submit(page.form);
    expect(await screen.findByText(CHANGED_MESSAGE.en)).toHaveAttribute("role", "alert");
    expect(db.writes).toEqual([]);
    expect(page.field("subject")).toHaveValue("Their subject");
    expect(page.field("body")).toHaveValue("My words");
    await afterReading();
    fireEvent.submit(page.form);
    await waitFor(() => expect(db.step).toMatchObject({ subject: "Their subject", body: "My words", active: true }));
  });

  const TURNED_ON = { en: "Someone else turned this message on while you had it open, so nothing was saved. What you left alone shows their version now, and workers get what you save. Check the whole message and save again.", es: "Otra persona activó este mensaje mientras lo tenías abierto, así que no se guardó nada. Lo que no cambiaste muestra ahora su versión, y los trabajadores reciben lo que guardes. Revisa todo el mensaje y guarda de nuevo." };
  it.each([["en", {}], ["es", {}], ["en", { subject: "Their subject" }]])("words for one that was off do not go out because a colleague turned it on (%s, %o)", async (lang, also) => {
    const db = database({ step: { active: false } });
    const page = await openEdit(db, { lang });
    Object.assign(db.step, { active: true, ...also });
    page.type("body", "Half a sen");
    fireEvent.submit(page.form);
    expect(await screen.findByText(TURNED_ON[lang])).toHaveAttribute("role", "alert");
    expect(db.writes).toEqual([]);
    expect(page.field("active")).toBeChecked();
    // The person turns it off again and keeps writing.
    fireEvent.click(page.field("active"));
    await afterReading();
    fireEvent.submit(page.form);
    await waitFor(() => expect(db.step).toMatchObject({ body: "Half a sen", active: false }));
  });

  it("only the day of one a colleague turned on may be saved as before", async () => {
    const db = database({ step: { active: false } });
    const page = await openEdit(db);
    db.step.active = true;
    page.type("delayDays", "3");
    fireEvent.submit(page.form);
    await waitFor(() => expect(db.step).toMatchObject({ delayDays: 3, active: true, body: "Tuesday at 6" }));
  });

  it("a press in the first second after a stop does not count, however the browser counts it", async () => {
    const db = database();
    const page = await openEdit(db);
    db.step.subject = "Their subject";
    page.type("body", "My words");
    fireEvent.submit(page.form);
    const said = await screen.findByText(CHANGED_MESSAGE.en);
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Save step" }), { detail: 1 });
    fireEvent.submit(page.form);
    await settle();
    expect(db.writes).toEqual([]);
    expect(said).toBeInTheDocument();
    await afterReading();
    fireEvent.click(screen.getByRole("button", { name: "Save step" }), { detail: 0 });
    await waitFor(() => expect(db.step).toMatchObject({ body: "My words", subject: "Their subject" }));
  });

  it("one that is off may be saved with a colleague's other words", async () => {
    const db = database({ step: { active: false } });
    const page = await openEdit(db);
    db.step.subject = "Their subject";
    page.type("body", "My words");
    fireEvent.submit(page.form);
    await waitFor(() => expect(db.step).toMatchObject({ subject: "Their subject", body: "My words", active: false }));
  });

  it("moves the focus to the next form after a save, and only then", async () => {
    const db = database();
    const page = await open(db);
    const position = () => screen.getByLabelText("Position");
    expect(position()).not.toHaveFocus();
    for (const [name, value] of [["Position", "3"], ["Delay in days", "14"], ["Subject", "Follow up"], ["Message", "How is it going?"]]) fireEvent.change(screen.getByLabelText(name), { target: { value } });
    const add = screen.getByRole("button", { name: "Add step" });
    add.focus();
    fireEvent.click(add);
    await waitFor(() => expect(page.onNotice).toHaveBeenCalledWith(SAVED));
    await waitFor(() => expect(position()).toHaveFocus());
    expect(position()).toHaveValue(null);
  });

  it("does not take the second half of a double click, or Enter held down, as Save", async () => {
    const db = database();
    const page = await openEdit(db);
    const save = screen.getByRole("button", { name: "Save step" });
    fireEvent.click(save, { detail: 2 });
    expect(fireEvent.keyDown(page.field("subject"), { key: "Enter", repeat: true })).toBe(false);
    expect(fireEvent.keyDown(page.field("subject"), { key: "Enter" })).toBe(true);
    expect(fireEvent.keyDown(page.field("body"), { key: "Enter", repeat: true })).toBe(true);
    await afterReading();
    expect(db.writes).toEqual([]);
    fireEvent.click(save, { detail: 1 });
    await waitFor(() => expect(db.writes).toHaveLength(1));
  });

  it("saves nothing when the stored message cannot be read, is gone, or belongs to another organization", async () => {
    const db = database();
    const page = await openEdit(db);
    page.type("subject", "Hello");
    db.readError = { code: "57014", message: "statement timeout" };
    fireEvent.submit(page.form);
    expect(await screen.findByText(UNCHECKED)).toHaveAttribute("role", "alert");
    Object.assign(db, { readError: null, org: "99999999-9999-4999-8999-999999999999" });
    await afterReading(); fireEvent.submit(page.form); await afterReading();
    expect(screen.getByText(UNCHECKED)).toBeInTheDocument();
    Object.assign(db, { org: ORG, gone: true });
    fireEvent.submit(page.form);
    expect(await screen.findByText("This is no longer available to you, so nothing was saved.")).toBeInTheDocument();
    expect(db.writes).toEqual([]);
    expect(page.field("subject")).toHaveValue("Hello");
  });

  // Leaving waits for the save (#15804), so only a page that ends by itself gets here.
  it("tells a person whose page ended that it was not saved", async () => {
    for (const leave of [(page) => page.unmount()]) {
      const db = database();
      const page = await openEdit(db);
      db.step.body = "Thursday at 7";
      page.type("body", "Friday at 5");
      let read; db.holdRead = new Promise((resolve) => { read = resolve; });
      fireEvent.submit(page.form);
      leave(page);
      await act(async () => { read(); await db.holdRead; });
      await waitFor(() => expect(page.onLastingNotice).toHaveBeenCalledWith("First week, Welcome: Nothing was saved, because someone else changed this first. Check it and save again.", null, { failure: true }));
      expect(db.writes).toEqual([]);
      cleanup();
    }
  });
});

describe("switching a welcome message on and off in the list", () => {
  it("is done in the form while that message is being edited", async () => {
    const db = database();
    const page = await openEdit(db);
    expect(screen.queryByRole("button", { name: "Deactivate" })).toBeNull();
    page.press("step.cancelEdit");
    expect(screen.getByRole("button", { name: "Deactivate" })).toBeInTheDocument();
  });

  it.each(["en", "es"])("does not turn on words the person has not seen, and does on the next press (%s)", async (lang) => {
    const db = database({ step: { active: false } });
    const page = await open(db, { lang });
    db.step.body = "Thursday at 7";
    page.press("activateStep");
    expect(await screen.findByText(MESSAGES[lang])).toHaveAttribute("role", "alert");
    expect(db.writes).toEqual([]);
    await afterReading();
    page.press("activateStep");
    await waitFor(() => expect(db.step).toMatchObject({ active: true, body: "Thursday at 7" }));
    await waitFor(() => expect(screen.queryByText(MESSAGES[lang])).toBeNull());
  });

  it("turns one off with its newer words, and leaves one already off alone", async () => {
    const db = database();
    const page = await open(db);
    Object.assign(db.step, { body: "Thursday at 7", delayDays: 4 });
    page.press("deactivate");
    await waitFor(() => expect(db.step).toMatchObject({ active: false, body: "Thursday at 7", delayDays: 4 }));
    await screen.findByRole("button", { name: "Activate" });
    db.step.active = true;
    page.press("activateStep");
    await waitFor(() => expect(page.onNotice).toHaveBeenCalledWith("Welcome step activated."));
    expect(db.writes).toHaveLength(1);
  });
});

// The first half stops and loads the newer words; the second must not send them.
it.each([
  ["Activate campaign", { campaign: { state: "paused" } }, "campaign", false],
  ["Activate", { step: { active: false } }, "step", true],
  ["Resume", { enrollment: { state: "paused" } }, "enrollment", true],
])("does not take the second half of a double press, or Enter held down, on %s", async (name, start, what, manage) => {
  const db = database(start);
  await open(db, { manage });
  const button = () => screen.getByRole("button", { name });
  const before = structuredClone(db[what]);
  fireEvent.click(button(), { detail: 2 });
  expect(fireEvent.keyDown(button(), { key: "Enter", repeat: true })).toBe(false);
  expect(fireEvent.keyDown(button(), { key: "Enter" })).toBe(true);
  await afterReading();
  expect(db.writes).toEqual([]);
  expect(db[what]).toEqual(before);
  fireEvent.click(button(), { detail: 1 });
  await waitFor(() => expect(db.writes).toHaveLength(1));
});

// Two taps in Safari's engine both count as a first click, and two presses of
// Enter count as none.
it.each([
  ["Activate campaign", { campaign: { state: "paused" } }, "campaign", false],
  ["Activate", { step: { active: false } }, "step", true],
])("does not take a press in the first second after the stop on %s, until the newer list has been there a second", async (name, start, what, manage) => {
  const db = database(start);
  await open(db, { manage });
  const press = (detail) => fireEvent.click(screen.getByRole("button", { name }), { detail });
  db.step.body = "Thursday at 7";
  press(1);
  const said = await screen.findByText(MESSAGES.en);
  await settle();
  press(1); press(0);
  await settle();
  expect(db.writes).toEqual([]);
  expect(said).toBeInTheDocument();
  await afterReading();
  // A screen reader's press counts as no click at all.
  press(0);
  await waitFor(() => expect(db.writes).toHaveLength(1));
  expect(what === "step" ? db.step.active : db.campaign.state).toBe(what === "step" ? true : "active");
});

it("starts that second again when the newer list comes in late", async () => {
  const db = database({ campaign: { state: "paused" } });
  await open(db, { manage: false });
  const press = () => fireEvent.click(screen.getByRole("button", { name: "Activate campaign" }), { detail: 1 });
  db.step.body = "Thursday at 7";
  let show;
  const reads = { count: 0 };
  const rpc = db.client.rpc.getMockImplementation();
  db.client.rpc.mockImplementation(async (name, args) => {
    if (name === "get_member_operations_workspace" && (reads.count += 1) === 2) await new Promise((resolve) => { show = resolve; });
    return rpc(name, args);
  });
  press();
  await screen.findByText(MESSAGES.en);
  await afterReading();
  await act(async () => { show(); });
  await settle();
  press();
  await settle();
  expect(db.writes).toEqual([]);
  await afterReading();
  press();
  await waitFor(() => expect(db.campaign.state).toBe("active"));
});

describe("a welcome campaign's state", () => {
  it.each([["activate", "paused", "en"], ["activate", "paused", "es"], ["pause", "active", "en"]])("%s does not bring back one a colleague archived (%s, %s)", async (key, state, lang) => {
    const db = database({ campaign: { state } });
    const page = await open(db, { lang, manage: false });
    db.campaign.state = "archived";
    page.press(key);
    expect(await screen.findByText(ARCHIVED[lang])).toHaveAttribute("role", "alert");
    expect(db.campaign.state).toBe("archived");
    expect(db.writes).toEqual([]);
    await waitFor(() => expect(screen.queryByRole("button", { name: t(lang, `memberOperations.welcome.${key}`) })).toBeNull());
  });

  it("does not start sending messages the person has not seen, and does on the next press", async () => {
    const db = database({ campaign: { state: "paused" } });
    const page = await open(db, { manage: false });
    db.step.body = "Thursday at 7";
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    page.press("activate");
    expect(await screen.findByText(MESSAGES.en)).toBeInTheDocument();
    expect(db.writes).toEqual([]);
    // The messages to check are on screen.
    expect(await screen.findByRole("button", { name: "Edit" })).toBeInTheDocument();
    await afterReading();
    page.press("activate");
    await waitFor(() => expect(db.campaign.state).toBe("active"));
  });

  it("pauses and archives with the stored name, whatever the messages are now", async () => {
    const db = database();
    const page = await open(db, { manage: false });
    db.campaign.name = "First month"; db.step.body = "Thursday at 7";
    page.press("pause");
    await waitFor(() => expect(db.campaign).toMatchObject({ name: "First month", state: "paused" }));
    db.campaign.name = "First quarter";
    await waitFor(() => expect(screen.getByRole("button", { name: "Activate campaign" })).toBeEnabled());
    page.press("archive");
    await waitFor(() => expect(db.campaign).toMatchObject({ name: "First quarter", state: "archived" }));
  });

  it("changes nothing when the stored campaign cannot be read, and tells a person who has left", async () => {
    const db = database();
    const page = await open(db, { manage: false });
    db.readError = { code: "57014", message: "statement timeout" };
    page.press("pause");
    expect(await screen.findByText(UNCHECKED)).toHaveAttribute("role", "alert");
    await afterReading();
    let read; db.holdRead = new Promise((resolve) => { read = resolve; });
    page.press("pause");
    page.unmount();
    await act(async () => { read(); await db.holdRead; });
    await waitFor(() => expect(page.onLastingNotice).toHaveBeenCalledWith(`First week: ${UNCHECKED}`, null, { failure: true }));
    expect(db.writes).toEqual([]);
  });
});

describe("a member's enrollment", () => {
  it.each([["resumeEnrollment", "paused", "en"], ["resumeEnrollment", "paused", "es"], ["pauseEnrollment", "active", "en"]])("%s does not bring back one a colleague cancelled (%s, %s)", async (key, state, lang) => {
    const db = database({ enrollment: { state } });
    const page = await open(db, { lang });
    db.enrollment.state = "cancelled";
    page.press(key);
    expect(await screen.findByText(ENDED[lang])).toHaveAttribute("role", "alert");
    expect(db.enrollment.state).toBe("cancelled");
    expect(db.writes).toEqual([]);
    await waitFor(() => expect(screen.getByText(t(lang, "memberOperations.welcome.enrollmentState.cancelled"))).toBeInTheDocument());
  });

  it("still pauses, resumes and cancels, whichever of the two states a colleague left", async () => {
    const db = database();
    const page = await open(db);
    page.press("pauseEnrollment");
    await waitFor(() => expect(db.enrollment.state).toBe("paused"));
    await screen.findByRole("button", { name: "Resume" });
    db.enrollment.state = "active";
    page.press("cancelEnrollment");
    await waitFor(() => expect(db.enrollment.state).toBe("cancelled"));
  });

  // Newer enrollments have pushed it down since the page was read.
  it("finds one from the first list on a page that follows", async () => {
    const db = database({ enrollment: { state: "paused" } });
    const page = await open(db);
    Object.assign(db, { inFirstPage: false, pages: [{ items: [{ id: "e5", state: "active" }], nextCursor: { enrolledAt: "2026-12-01T20:00:00Z", id: "e5" } }] });
    db.enrollment.state = "cancelled";
    page.press("resumeEnrollment");
    expect(await screen.findByText(ENDED.en)).toBeInTheDocument();
    expect(db.listed.map((args) => [args.p_campaign_id, args.p_before_enrolled_at, args.p_before_id])).toEqual([["c1", "2026-12-02T00:00:00Z", "e0"], ["c1", "2026-12-01T20:00:00Z", "e5"]]);
    expect(db.writes).toEqual([]);
  });

  it("reads one loaded further down the page by its own place", async () => {
    const db = database({ enrollment: { state: "paused" } });
    db.inFirstPage = false;
    const page = await open(db);
    page.press("loadOlder");
    await screen.findByRole("button", { name: "Resume" });
    db.listed = []; db.enrollment.state = "cancelled";
    page.press("resumeEnrollment");
    expect(await screen.findByText(ENDED.en)).toBeInTheDocument();
    expect(db.listed).toHaveLength(1);
    expect(db.listed[0]).toMatchObject({ p_campaign_id: "c1", p_before_enrolled_at: "2026-12-01T17:00:42.123456+00:00", p_before_id: "ffffffff-ffff-ffff-ffff-ffffffffffff" });
    expect(db.writes).toEqual([]);
  });

  it("stops asking a list that does not move on", async () => {
    const db = database({ enrollment: { state: "paused" } });
    const page = await open(db);
    const stuck = { items: [], nextCursor: { enrolledAt: "2026-12-02T00:00:00Z", id: "e0" } };
    Object.assign(db, { inFirstPage: false, pages: [stuck, stuck, stuck] });
    page.press("resumeEnrollment");
    expect(await screen.findByText(UNCHECKED)).toHaveAttribute("role", "alert");
    expect(db.listed).toHaveLength(1);
    expect(db.writes).toEqual([]);
  });

  it("gives the whole walk one time limit, not each page its own", async () => {
    const db = database({ enrollment: { state: "paused" } });
    const page = await open(db);
    db.inFirstPage = false;
    vi.useFakeTimers();
    try {
      const rpc = db.client.rpc.getMockImplementation();
      let asked = 0;
      db.client.rpc.mockImplementation(async (name, args) => {
        if (name !== "list_welcome_campaign_enrollments") return rpc(name, args);
        asked += 1;
        await new Promise((resolve) => { setTimeout(resolve, 4000); });
        return { data: { items: [], nextCursor: { enrolledAt: `2026-11-${30 - asked}T00:00:00Z`, id: `e${asked}` } }, error: null };
      });
      page.press("resumeEnrollment");
      await act(async () => { await vi.advanceTimersByTimeAsync(9900); });
      expect(screen.queryByText(UNCHECKED)).toBeNull();
      await act(async () => { await vi.advanceTimersByTimeAsync(200); });
      expect(screen.getByText(UNCHECKED)).toHaveAttribute("role", "alert");
      expect(asked).toBe(3);
      expect(db.writes).toEqual([]);
    } finally { vi.useRealTimers(); }
  });

  it("says so when it is nowhere any more", async () => {
    const db = database({ enrollment: { state: "paused" } });
    const page = await open(db);
    Object.assign(db, { inFirstPage: false, pages: [{ items: [], nextCursor: null }] });
    page.press("resumeEnrollment");
    expect(await screen.findByText("This is no longer available to you, so nothing was saved.")).toBeInTheDocument();
    expect(db.writes).toEqual([]);
  });
});

// The page has read the stored campaign, and a colleague changes it before the save arrives.
describe("a change that lands between the read and the save", () => {
  const STOPPED = "Nothing was saved, because someone else changed this first. Check it and save again.";
  it("editing a message: one switched off stays off", async () => {
    const db = database();
    const page = await openEdit(db);
    page.type("delayDays", "3");
    db.inGap = () => { db.step.active = false; };
    fireEvent.submit(page.form);
    expect(await screen.findByText(STOPPED)).toHaveAttribute("role", "alert");
    expect(db.writes).toEqual([]);
    await afterReading();
    fireEvent.submit(page.form);
    await waitFor(() => expect(db.step).toMatchObject({ delayDays: 3, active: false }));
  });

  it.each([
    ["an archived campaign stays archived", "pause", (db) => { db.campaign.state = "archived"; }, (db) => db.campaign.state, "archived"],
    ["a message with other words is not switched off with the older ones", "deactivate", (db) => { db.step.body = "Thursday at 7"; }, (db) => db.step.body, "Thursday at 7"],
    ["a cancelled enrollment stays cancelled", "pauseEnrollment", (db) => { db.enrollment.state = "cancelled"; }, (db) => db.enrollment.state, "cancelled"],
  ])("%s", async (_name, button, colleague, stored, kept) => {
    const db = database();
    const page = await open(db);
    db.inGap = () => colleague(db);
    page.press(button);
    expect(await screen.findByText(STOPPED)).toHaveAttribute("role", "alert");
    expect(db.writes).toEqual([]);
    expect(stored(db)).toBe(kept);
  });

  it("still saves on a database without the new check", async () => {
    const db = database();
    db.beforeMigration = true;
    const page = await open(db);
    page.press("pause");
    await waitFor(() => expect(db.campaign.state).toBe("paused"));
  });
});

describe("the person's own save whose answer was lost", () => {
  const type = (form, name, value) => fireEvent.change(form.elements.namedItem(name), { target: { value } });
  const forms = [
    ["welcome message", async (db) => (await openEdit(db)).form, "body", "Friday at 5", "Friday at 6", ["save_welcome_campaign_step"], (db) => db.step.body],
  ];
  const cases = forms.flatMap((form) => LOST_ANSWERS.flatMap((how) => [[form[0], how, "the same text", form], [form[0], how, "one more edit", form]]));
  it.each(cases)("%s, %s answer, %s: is theirs, not somebody else's", async (_name, how, what, [, open, field, value, more, functions, stored]) => {
    const db = database();
    const edit = await open(db);
    loseFirstSave(db, functions, how);
    type(edit, field, value);
    fireEvent.submit(edit);
    await waitFor(() => expect(db.client.rpc.mock.calls.filter(([name]) => functions.includes(name))).toHaveLength(1));
    await rest();
    if (what === "one more edit") type(edit, field, more);
    fireEvent.submit(edit);
    await waitFor(() => expect(db.client.rpc.mock.calls.filter(([name]) => functions.includes(name)).length).toBeGreaterThan(1)).catch(() => {});
    await rest();
    // Refused in the gap: said without naming anybody, and the next press saves.
    if (how === "late" && document.body.textContent.includes("This changed after your last save")) { await afterReading(); fireEvent.submit(edit); await rest(); }
    expect(document.body.textContent).not.toMatch(/[Ss]omeone else/);
    expect(stored(db)).toBe(what === "one more edit" ? more : value);
  });

  it.each(forms.filter(([name]) => name !== "steward settings").flatMap((form) => [[...form, "Their words"], [...form, form[3].replace(/./g, "x")]]))("%s: a colleague's change between the two presses is still told", async (name, open, field, value, _more, functions, stored, theirs) => {
    const db = database();
    const edit = await open(db);
    loseFirstSave(db, functions, "lost");
    type(edit, field, value);
    fireEvent.submit(edit);
    await waitFor(() => expect(stored(db)).toBe(value));
    await rest();
    const row = (db) => db.step;
    Object.assign(row(db, name), { [field]: theirs, ...("version" in row(db, name) ? { version: 9 } : {}) });
    fireEvent.submit(edit);
    await rest();
    expect(document.body.textContent).toMatch(/[Ss]omeone else/);
    expect(stored(db)).toBe(theirs);
  });

  it.each(LOST_ANSWERS.flatMap((how) => [["pause", how, "save_welcome_campaign", (db) => db.campaign.state, "paused"], ["deactivate", how, "save_welcome_campaign_step", (db) => db.step.active, false],
    ["pauseEnrollment", how, "transition_member_welcome_enrollment", (db) => db.enrollment.state, "paused"]]))("button %s, %s answer, pressed again: is theirs", async (button, how, name, stored, after) => {
    const db = database();
    const page = await open(db);
    loseFirstSave(db, [name], how);
    page.press(button); await rest();
    const again = screen.queryByRole("button", { name: t("en", `memberOperations.welcome.${button}`) });
    if (again) { await afterReading(); fireEvent.click(again); await rest(); }
    expect(document.body.textContent).not.toMatch(/[Ss]omeone else/);
    expect(stored(db)).toBe(after);
  });

  it.each(forms)("%s: one that arrived and was changed back is not repeated without saying so", async (name, open, field, value, _more, functions, stored) => {
    const db = database();
    const row = (db) => db.step;
    const before = stored(db);
    if (!("version" in row(db, name))) row(db, name).updated_at = "2026-12-24T10:00:00.000001Z";
    const edit = await open(db);
    loseFirstSave(db, functions, "lost");
    type(edit, field, value);
    fireEvent.submit(edit);
    await waitFor(() => expect(stored(db)).toBe(value));
    await rest();
    // A colleague puts it back; only the time or the version of the item tells.
    const back = Object.keys(row(db, name)).find((key) => row(db, name)[key] === value);
    Object.assign(row(db, name), { [back]: before }, "version" in row(db, name) ? { version: 9 } : { updated_at: "2026-12-24T10:05:00.000001Z" });
    fireEvent.submit(edit);
    await rest();
    expect(document.body.textContent).toMatch(/This changed after your last save/);
    expect(document.body.textContent).not.toMatch(/[Ss]omeone else/);
    expect(stored(db)).toBe(before);
    // Told once, the person decides.
    await afterReading();
    fireEvent.submit(edit);
    await waitFor(() => expect(stored(db)).toBe(value));
  });

  // The list still shows the copy from before the lost save, so another button
  // finds the person's own change there.
  const again = async () => { await afterReading(); await settle(); };
  it("their own Archive is not somebody else's when they press Pause after it", async () => {
    const db = database();
    const page = await open(db);
    loseFirstSave(db, ["save_welcome_campaign"], "lost");
    page.press("archive"); await settle(); await again();
    expect(db.campaign.state).toBe("archived");
    page.press("pause"); await settle(); await again();
    expect(document.body.textContent).toMatch(/This changed after your last save/);
    expect(document.body.textContent).not.toMatch(/[Ss]omeone else/);
    expect(db.campaign.state).toBe("archived");
  });

  it.each([["pause", "archive", "save_welcome_campaign", (db) => db.campaign.state, "archived"], ["pauseEnrollment", "cancelEnrollment", "transition_member_welcome_enrollment", (db) => db.enrollment.state, "cancelled"]])("%s, then %s after a lost answer goes through at once", async (first, second, name, stored, after) => {
    const db = database();
    const page = await open(db);
    loseFirstSave(db, [name], "lost");
    page.press(first); await settle(); await again();
    page.press(second); await settle(); await again();
    expect(stored(db)).toBe(after);
    expect(document.body.textContent).not.toMatch(/[Ss]omeone else|This changed after your last save/);
  });

  it("their own Cancel of an enrollment is not somebody else's when they press Pause after it", async () => {
    const db = database();
    const page = await open(db);
    loseFirstSave(db, ["transition_member_welcome_enrollment"], "lost");
    page.press("cancelEnrollment"); await settle(); await again();
    expect(db.enrollment.state).toBe("cancelled");
    page.press("pauseEnrollment"); await settle(); await again();
    expect(document.body.textContent).toMatch(/This changed after your last save/);
    expect(document.body.textContent).not.toMatch(/[Ss]omeone else/);
    expect(db.enrollment.state).toBe("cancelled");
  });

  it.each([["their own", null], ["a colleague's", "Their words"]])("turning the campaign on after a lost edit of a message: %s words", async (_whose, theirs) => {
    const db = database({ campaign: { state: "paused" } });
    const page = await openEdit(db);
    loseFirstSave(db, ["save_welcome_campaign_step"], "lost");
    page.type("body", "Friday at 5 "); fireEvent.submit(page.form); await settle(); await again();
    db.step.body = theirs ?? "Friday at 5";
    page.press("activate"); await settle(); await again();
    if (theirs) {
      expect(document.body.textContent).toMatch(/[Ss]omeone else/);
      expect(db.campaign.state).toBe("paused");
    } else {
      expect(document.body.textContent).not.toMatch(/[Ss]omeone else/);
      expect(db.campaign.state).toBe("active");
    }
  });

  it("a colleague's words kept by a lost save of the day are not sent out unseen", async () => {
    const db = database({ campaign: { state: "paused" } });
    const page = await openEdit(db);
    db.step.body = "Their words";
    loseFirstSave(db, ["save_welcome_campaign_step"], "lost");
    page.type("delayDays", "3"); fireEvent.submit(page.form); await settle(); await again();
    expect(db.step).toMatchObject({ delayDays: 3, body: "Their words" });
    page.press("activate"); await settle(); await again();
    expect(document.body).toHaveTextContent(MESSAGES.en);
    expect(db.campaign.state).toBe("paused");
    page.press("activate"); await settle(); await again();
    expect(db.campaign.state).toBe("active");
  });

  it.each([["deactivate", true, "delayDays", "3"], ["stepActivate", false, "body", "Friday at 5"]])("the form knows the list's own %s whose answer was lost", async (button, active, field, value) => {
    const db = database({ step: { active } });
    const page = await open(db);
    loseFirstSave(db, ["save_welcome_campaign_step"], "lost");
    fireEvent.click(document.querySelectorAll(".member-operations-step-list button")[1]); await settle(); await again();
    expect(db.step.active).toBe(!active);
    page.press("edit");
    const edit = document.querySelector(".member-operations-gridform [name=body]").form;
    type(edit, field, value); fireEvent.submit(edit); await settle(); await again();
    expect(`${document.body.textContent} ${JSON.stringify(page.onLastingNotice.mock.calls)}`).not.toMatch(/[Ss]omeone else|This changed after/);
    expect(String(db.step[field])).toBe(value);
    expect(db.step.active).toBe(!active);
  });

  it("a colleague's words that a lost switch carried along are told in the form, and before the campaign is turned on", async () => {
    const db = database({ campaign: { state: "paused" } });
    const page = await open(db);
    db.step.body = "Their words";
    loseFirstSave(db, ["save_welcome_campaign_step"], "lost");
    page.press("deactivate"); await settle(); await again();
    expect(db.step).toMatchObject({ active: false, body: "Their words" });
    page.press("activate"); await settle(); await again();
    expect(document.body).toHaveTextContent(MESSAGES.en);
    expect(db.campaign.state).toBe("paused");
  });

  it("a colleague's words that a lost switch carried along are not replaced unseen by the form", async () => {
    const db = database();
    const page = await open(db);
    db.step.body = "Their words";
    loseFirstSave(db, ["save_welcome_campaign_step"], "lost");
    page.press("deactivate"); await settle(); await again();
    page.press("edit");
    const edit = document.querySelector(".member-operations-gridform [name=body]").form;
    type(edit, "body", "Mine"); fireEvent.submit(edit); await settle(); await again();
    expect(edit).toHaveTextContent("It is now “Their words”.");
    expect(db.step.body).toBe("Their words");
  });

  it("a late edit that lands between the read and the save of a switch names nobody", async () => {
    const db = database();
    const page = await openEdit(db);
    loseFirstSave(db, ["save_welcome_campaign_step"], "late");
    page.type("body", "Friday at 5"); fireEvent.submit(page.form); await settle(); await again();
    page.press("step.cancelEdit"); await settle();
    fireEvent.click(document.querySelectorAll(".member-operations-step-list button")[1]); await settle(); await again();
    expect(document.body.textContent).toMatch(/This changed after your last save/);
    expect(document.body.textContent).not.toMatch(/[Ss]omeone else/);
    expect(db.step.active).toBe(true);
  });

  it("a press the server refused is not theirs: a colleague's archive is told as such", async () => {
    const db = database();
    const page = await open(db);
    const real = db.client.rpc.getMockImplementation();
    db.client.rpc.mockImplementation(async (name, args) => (name === "save_welcome_campaign" ? { data: null, error: { code: "42501", message: "not allowed" } } : real(name, args)));
    page.press("archive"); await settle(); await again();
    db.client.rpc.mockImplementation(real);
    db.campaign.state = "archived";
    page.press("pause"); await settle(); await again();
    expect(document.body).toHaveTextContent(ARCHIVED.en);
  });
});

// #15804: a typed message or campaign is not lost without a question.
describe("leaving a typed welcome message or campaign", () => {
  const move = () => { let allowed; act(() => { allowed = allowWorkspaceNavigation("/m/admin", { retry: () => {} }); }); return allowed; };
  const question = () => screen.queryByRole("dialog");
  const answer = (key, lang) => fireEvent.click([...question().querySelectorAll("button")].find((button) => button.textContent === t(lang, key)));

  it.each(["en", "es"])("asks at a move, at Manage campaign and at another message, and keeps the text after Cancel (%s)", async (lang) => {
    const { press, form, field, type } = await openEdit(database(), { lang });
    expect(move()).toBe(true);
    type("body", "Mine");
    expect(move()).toBe(false);
    expect(question()).toHaveTextContent("First week, Welcome");
    answer("confirmAction.cancel", lang);
    expect(field("body")).toHaveValue("Mine");
    press("manage");
    expect(form).toBeInTheDocument();
    answer("confirmAction.cancel", lang);
    expect(field("body")).toHaveValue("Mine");
    press("manage");
    answer("leave.discard", lang);
    expect(form).not.toBeInTheDocument();
    expect(move()).toBe(true);
  });

  it("asks nothing for a message typed back, a second press of its own Edit, or a saved one", async () => {
    const { press, form, type, onNotice } = await openEdit(database());
    type("body", "Mine");
    press("edit");
    expect(question()).toBeNull();
    expect(form).toBeInTheDocument();
    type("body", "Tuesday at 6");
    expect(move()).toBe(true);
    type("body", "Mine");
    fireEvent.submit(form);
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith(SAVED));
    await rest();
    expect(move()).toBe(true);
  });

  it.each(["en", "es"])("waits for a running save instead of offering to discard it (%s)", async (lang) => {
    const db = database();
    const { press, form, field, type, onNotice } = await openEdit(db, { lang });
    type("body", "Mine");
    let read; db.holdRead = new Promise((resolve) => { read = resolve; });
    fireEvent.submit(form);
    const waiting = lang === "en" ? "“First week, Welcome” is still being saved. It stays open until there is an answer." : "«First week, Welcome» todavía se está guardando. Sigue abierto hasta que haya una respuesta.";
    for (const leave of [move, () => { press("manage"); }]) {
      onNotice.mockClear();
      expect(leave()).not.toBe(true);
      expect(question()).toBeNull();
      expect(onNotice).toHaveBeenCalledExactlyOnceWith(waiting);
    }
    expect(form).toBeInTheDocument();
    // The answer is a refusal: the text is still there, and now the page asks.
    db.readError = { code: "42501", message: "not authorized" };
    await act(async () => { read(); await db.holdRead; });
    await rest();
    expect(field("body")).toHaveValue("Mine");
    expect(move()).toBe(false);
    expect(question()).not.toBeNull();
  });

  it("asks before a typed new message is dropped for another one", async () => {
    const { press } = await open(database());
    const form = screen.getByRole("heading", { name: t("en", "memberOperations.welcome.step.addTitle") }).closest("form");
    fireEvent.change(form.elements.namedItem("subject"), { target: { value: "Second week" } });
    press("edit");
    expect(question()).toHaveTextContent("First week");
    answer("leave.discard", "en");
    expect(screen.getByRole("heading", { name: t("en", "memberOperations.welcome.step.editTitle") })).toBeInTheDocument();
  });

  it("never calls a typed campaign \"being saved\" while something else on the page runs", async () => {
    const db = database();
    const { press, onNotice } = await open(db, { manage: false });
    fireEvent.change(screen.getByLabelText(t("en", "memberOperations.welcome.campaignName")), { target: { value: "Spring" } });
    let answer; db.client.rpc.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    press("queueDue");
    expect(move()).toBe(false);
    expect(question()).toHaveTextContent("Spring");
    expect(onNotice).not.toHaveBeenCalled();
    await act(async () => { answer({ data: {}, error: null }); });
  });

  it("asks before a typed campaign is lost, by its name or the page's", async () => {
    await open(database(), { manage: false });
    fireEvent.change(screen.getByLabelText(t("en", "memberOperations.welcome.message")), { target: { value: "Hello" } });
    expect(move()).toBe(false);
    expect(question()).toHaveTextContent("Welcome campaigns");
    answer("confirmAction.cancel", "en");
    fireEvent.change(screen.getByLabelText(t("en", "memberOperations.welcome.campaignName")), { target: { value: "Spring" } });
    expect(move()).toBe(false);
    expect(question()).toHaveTextContent("Spring");
  });
});
