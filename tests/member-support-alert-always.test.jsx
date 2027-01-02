// A member in an emergency can always press "Alert a Steward now" on the website
// (#16060): while a save is open, when the page cannot be read again after a save
// or after Mark alert resolved, and when it never loaded. One press is one alert,
// "sent" is said only after an answer, and no words are lost on the way.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import axe from "axe-core";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { EMERGENCY_SCENARIOS } from "../src/features/memberSupport/contract.js";
import { loadLanguage, t } from "../src/lib/i18n.js";
import { KeptDraftsProvider, useKeeper } from "../src/lib/keptDrafts.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { MemberSupportView } from "../src/views/MemberSupportView.jsx";

vi.mock("../src/lib/sensitiveContentApi.js", () => ({ sensitiveContentRpc: (client, name, args) => client.rpc(name, args) }));

const [MEETING, , UNSAFE] = EMERGENCY_SCENARIOS.map((item) => item.id);
const say = (key, lang) => t(lang, key);
const LOST = { code: "", message: "TypeError: Failed to fetch" };
const OLD = "Stored before: my locker number is 12.";
const WORDS = {
  en: { alert: "Alert a committee member now", alerted: "Committee member alerted", sent: "Urgent committee member alert sent.", save: "Save progress", saved: "Checklist progress saved.", resolve: "Mark alert resolved", again: "Try again", check: "Check my alert", failed: "Worker support could not be loaded", over: "This emergency alert has already been resolved." },
  es: { alert: "Alertar a tu Delegado/a ahora", alerted: "Alerta enviada a tu Delegado/a", sent: "Alerta urgente enviada a un miembro del comité.", save: "Guardar progreso", saved: "Progreso de la lista guardado.", resolve: "Marcar alerta como resuelta", again: "Intentar de nuevo", check: "Comprobar mi alerta", failed: "No se pudo cargar el apoyo a", over: "Esta alerta de emergencia ya fue resuelta." },
};
const actor = { userId: "member-1", selectedOrganizationId: "org-1", membershipStatus: "active", selectedHat: "member", organizationRoles: [], mfaSatisfied: true };

// The live function's rules (migration 20261221067121): an alert stores what it
// carries, joins an open alert that told somebody, and is a new one otherwise.
let server;
function newServer() {
  const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const at = {
    rows: {}, alerts: [], calls: [], reading: "ok", saving: "ok", alerting: "ok", refusal: null, reach: 2, clock: 0, staff: false, gate: null,
    row: (scenario) => (at.rows[scenario] ??= { id: uuid(900 + Object.keys(at.rows).length), memberUserId: "member-1", scenario, status: "draft", completedSteps: [], notes: "", stewardsNotified: null, alertedAt: null }),
    now: () => new Date(Date.UTC(2026, 11, 24, 12, 0, at.clock += 1)).toISOString(),
    count: (name) => at.calls.filter((call) => call.name === name).length,
    last: (name) => at.calls.findLast((call) => call.name === name),
    async rpc(name, args) {
      at.calls.push({ name, ...args });
      const lost = { data: null, error: LOST };
      if (name === "get_member_support_workspace") {
        const { reading } = at;
        if (reading === "hangs") return new Promise(() => {});
        if (typeof reading === "object") await reading;
        if (at.refusal) return { data: null, error: at.refusal };
        if (reading === "fails") return lost;
        return { data: { state: "ready", organizationId: "org-1", viewerUserId: "member-1", staff: at.staff, supportAccess: { mode: "member", hasCoveringSteward: true },
          accommodationSummary: { total: 0, open: 0, approved: 0, denied: 0, withdrawn: 0 }, accommodations: [], emergencyChecklists: structuredClone(Object.values(at.rows)) }, error: null };
      }
      if (name === "save_member_emergency_checklist") {
        const { saving } = at;
        if (typeof saving === "object") await saving;
        if (saving !== "never arrives") Object.assign(at.row(args.p_scenario), { notes: args.p_notes, completedSteps: args.p_completed_steps });
        return saving === "ok" || saving?.answers ? { data: { id: at.row(args.p_scenario).id, status: "draft" }, error: null } : lost;
      }
      if (name === "alert_member_emergency_steward") {
        if (args.p_expected) return { data: null, error: { code: "PGRST202", message: "Could not find the function" }, status: 404 };
        const { alerting } = at;
        if (alerting === "never arrives") return lost;
        if (alerting?.code) return { data: null, error: alerting };
        if (at.gate) await at.gate;
        const row = at.row(args.p_scenario);
        const joins = row.status === "alerted" && row.stewardsNotified > 0;
        Object.assign(row, { status: "alerted", notes: args.p_notes, completedSteps: args.p_completed_steps });
        if (!joins) {
          Object.assign(row, { alertedAt: at.now(), stewardsNotified: at.reach });
          at.alerts.push({ scenario: args.p_scenario, notes: args.p_notes });
        }
        if (alerting === "answer lost") return lost;
        return { data: { id: row.id, status: "alerted", alertedAt: row.alertedAt, stewardsNotified: row.stewardsNotified }, error: null };
      }
      if (/resolve/.test(name)) {
        const row = Object.values(at.rows).find((item) => item.id === args.p_checklist_id);
        if (row.status !== "alerted") return { data: null, error: { code: "22023", details: row.status === "resolved" ? "emergency_alert_already_resolved" : "emergency_alert_not_open", message: "refused" } };
        Object.assign(row, { status: "resolved", resolvedAt: at.now() });
        return { data: { id: row.id, status: "resolved" }, error: null };
      }
      return { data: null, error: null };
    },
  };
  return at;
}

const settle = async () => { for (let i = 0; i < 8; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); }); };
const field = () => document.querySelector(".member-support-form textarea:not([name])");
const urgent = () => document.querySelector(".member-support-form .member-support-button--urgent");
const ready = () => Boolean(urgent()) && !urgent().disabled && urgent().getAttribute("aria-disabled") !== "true";
const page = () => document.body.textContent;
const type = (value) => fireEvent.change(field(), { target: { value } });
const press = async (name) => { fireEvent.click(screen.getByRole("button", { name })); await settle(); };
const alertNow = async () => { expect(ready()).toBe(true); fireEvent.click(urgent()); await settle(); };
const ALERT = "alert_member_emergency_steward";
// A database without p_expected answers the first try "unknown function".
const sentAlerts = () => server.calls.filter((call) => call.name === ALERT && !call.p_expected);

let site;
function Site({ lang, alt, shown, who, refreshKey, client }) {
  const keeper = useKeeper("robin");
  return <LanguageProvider lang={lang}><KeptDraftsProvider keeper={keeper}>
    {shown ? <MemberSupportView actor={who} client={client} alt={alt} refreshKey={refreshKey} /> : <p>Another page</p>}
  </KeptDraftsProvider></LanguageProvider>;
}
async function open({ lang = "en", alt = false, who = actor, client = server } = {}) {
  const props = { lang, alt, who, client, shown: true, refreshKey: 0 };
  const view = render(<Site {...props} />);
  const draw = async (more) => { view.rerender(<Site {...Object.assign(props, more)} />); await settle(); };
  site = { leave: () => draw({ shown: false }), back: () => draw({ shown: true }), refresh: () => draw({ refreshKey: props.refreshKey + 1 }), as: (next) => draw({ who: next }) };
  await settle();
  return WORDS[lang];
}

beforeAll(() => loadLanguage("es"));
beforeEach(() => { server = newServer(); window.scrollTo = vi.fn(); });
afterEach(() => { cleanup(); localStorage.clear(); vi.useRealTimers(); });

describe.each([["en", false], ["es", false], ["en", true], ["es", true]])("the alert button is there and works (%s, new look %s)", (lang, alt) => {
  it("while a save has no answer", async () => {
    await open({ lang, alt });
    type("Room 4.");
    server.saving = Object.assign(new Promise(() => {}), { answers: true });
    await press(WORDS[lang].save);
    await alertNow();
    expect(server.alerts).toEqual([{ scenario: MEETING, notes: "Room 4." }]);
    expect(page()).toContain(WORDS[lang].sent);
  });

  it("after a stored save whose page cannot be read again", async () => {
    server.row(MEETING).notes = OLD;
    await open({ lang, alt });
    type("Room 4.");
    server.reading = "fails";
    await press(WORDS[lang].save);
    expect(server.row(MEETING).notes).toBe("Room 4.");
    expect(field()).toHaveValue("Room 4.");
    expect(page()).toContain(WORDS[lang].failed);
    expect(page()).not.toMatch(/No protected record was changed|Ningún registro protegido/);
    expect(page()).not.toContain(WORDS[lang].sent);
    await alertNow();
    expect(server.alerts).toEqual([{ scenario: MEETING, notes: "Room 4." }]);
    expect(page()).toContain(WORDS[lang].sent);
  });

  it("when the page never loaded, and shows nothing it did not read", async () => {
    server.reading = "fails";
    server.row(MEETING).notes = OLD;
    await open({ lang, alt });
    expect(page()).toContain(WORDS[lang].failed);
    expect(page()).not.toContain(OLD);
    expect(document.getElementById(urgent().getAttribute("aria-describedby"))).toHaveTextContent(say("altHelpPages.alertPageUnread", lang));
    expect(screen.queryByRole("button", { name: WORDS[lang].save })).toBeNull();
    type("They want me in the office now.");
    await alertNow();
    expect(server.alerts).toEqual([{ scenario: MEETING, notes: "They want me in the office now." }]);
    expect(Object.keys(sentAlerts()[0]).sort()).toEqual(["name", "p_completed_steps", "p_idempotency_key", "p_notes", "p_scenario"]);
    expect(page()).toContain(WORDS[lang].sent);
    expect(field()).toHaveValue("They want me in the office now.");
  });

  it("after Mark alert resolved whose page cannot be read again, for a later situation", async () => {
    await open({ lang, alt });
    type("First meeting.");
    await alertNow();
    expect(ready()).toBe(false);
    server.reading = "fails";
    await press(WORDS[lang].resolve);
    type("Second meeting.");
    await alertNow();
    expect(server.alerts.map((item) => item.notes)).toEqual(["First meeting.", "Second meeting."]);
    expect(page()).toContain(WORDS[lang].sent);
  });

  it.each(["can", "cannot"])("after Mark alert resolved for an alert that is over already, and no longer says that it was sent (the page %s be read)", async (readable) => {
    await open({ lang, alt });
    type("First meeting.");
    await alertNow();
    expect(page()).toContain(WORDS[lang].sent);
    // A Steward resolved it meanwhile.
    server.row(MEETING).status = "resolved";
    if (readable === "cannot") server.reading = "fails";
    await press(WORDS[lang].resolve);
    expect(page()).toContain(WORDS[lang].over);
    expect(page()).not.toContain(WORDS[lang].sent);
    expect(screen.queryByRole("button", { name: WORDS[lang].resolve })).toBeNull();
    await alertNow();
    expect(server.alerts).toHaveLength(2);
    expect(page()).toContain(WORDS[lang].sent);
  });
});

it("is there again on coming back to the page, while it still cannot be read", async () => {
  await open();
  server.reading = "fails";
  type("Room 4.");
  await site.leave();
  await site.back();
  expect(field()).toHaveValue("Room 4.");
  await alertNow();
  expect(server.alerts).toEqual([{ scenario: MEETING, notes: "Room 4." }]);
});

// The page had read saved notes, the member typed over them, left, and came back
// to a page that cannot be read: nothing here may look like a newer saved text.
describe.each(["en", "es"])("over saved notes that were read before the member left (%s)", (lang) => {
  async function back() {
    server.row(MEETING).notes = OLD;
    await open({ lang });
    type("Room 4.");
    await site.leave();
    server.reading = "fails";
    await site.back();
    expect(field()).toHaveValue("Room 4.");
    expect(document.querySelector(".newer-saved")).toBeNull();
  }

  it("the alert goes out with the typed words when the page still cannot be read", async () => {
    await back();
    await alertNow();
    expect(server.alerts).toEqual([{ scenario: MEETING, notes: "Room 4." }]);
    expect(page()).toContain(WORDS[lang].sent);
    expect(field()).toHaveValue("Room 4.");
  });

  // Once the reading worked, nothing that is stored is left out.
  it.each([["the typed words above the old notes", "Room 4.", `Room 4.\n\n${OLD}`], ["the old notes when the form was cleared", "", OLD]])("the alert carries %s when the press can read", async (_name, typed, sent) => {
    await back();
    type(typed);
    server.reading = "ok";
    await alertNow();
    expect(server.alerts).toEqual([{ scenario: MEETING, notes: sent }]);
    expect(server.row(MEETING).notes).toBe(sent);
    expect(field()).toHaveValue(sent);
    expect(page()).toContain(WORDS[lang].sent);
  });

  it("goes out below the typed words what somebody saved on a phone meanwhile", async () => {
    await back();
    server.row(MEETING).notes = "Badge taken at noon.";
    server.reading = "ok";
    await alertNow();
    expect(server.alerts).toEqual([{ scenario: MEETING, notes: "Room 4.\n\nBadge taken at noon." }]);
  });
});

it("stays when a notice reads the page again and that fails", async () => {
  await open();
  type("Room 4.");
  server.reading = "fails";
  await site.refresh();
  expect(field()).toHaveValue("Room 4.");
  await alertNow();
  expect(server.alerts).toHaveLength(1);
});

it("comes while the page is still loading, once that takes more than three seconds", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], shouldAdvanceTime: true });
  server.reading = "hangs";
  await open();
  expect(urgent()).toBeNull();
  await act(async () => { vi.advanceTimersByTime(3_100); });
  expect(ready()).toBe(true);
});

it("shows the words of this page's own save, not older ones, after another situation was opened", async () => {
  server.row(MEETING).notes = OLD;
  await open();
  type("Room 4.");
  server.reading = "fails";
  await press("Save progress");
  await press(/^Unsafe work/);
  await press(/^Disciplinary meeting/);
  expect(field()).toHaveValue("Room 4.");
  await alertNow();
  expect(server.row(MEETING).notes).toBe("Room 4.");
});

describe("one press is one alert", () => {
  it("sends one for a double press", async () => {
    server.reading = "fails";
    await open();
    const button = urgent();
    act(() => { button.click(); button.click(); });
    await settle();
    expect(sentAlerts()).toHaveLength(1);
    expect(server.alerts).toHaveLength(1);
  });

  it("uses one key for both forms of the same call", async () => {
    await open();
    await alertNow();
    const calls = server.calls.filter((call) => call.name === ALERT);
    expect(calls).toHaveLength(2);
    expect(new Set(calls.map((call) => call.p_idempotency_key)).size).toBe(1);
  });

  it.each([["the page is read again", "ok"], ["the page never loaded", "fails"]])("makes no second one after a lost answer (%s)", async (_name, reading) => {
    server.reading = reading;
    await open();
    server.alerting = "answer lost";
    type("Room 4.");
    await alertNow();
    if (reading === "fails") {
      expect(page()).not.toContain(WORDS.en.sent);
      expect(page()).toContain(say("altHelpPages.alertNotConfirmed", "en"));
      server.alerting = "ok";
      await alertNow();
    } else {
      await press(WORDS.en.check);
    }
    expect(server.alerts).toHaveLength(1);
    expect(page()).toContain(WORDS.en.sent);
  });

  it("alerts for another situation as well", async () => {
    server.reading = "fails";
    await open();
    await alertNow();
    expect(urgent()).toBeDisabled();
    await press(/^Unsafe work/);
    await alertNow();
    expect(server.alerts.map((item) => item.scenario)).toEqual([MEETING, UNSAFE]);
  });
});

describe("the page says what is true", () => {
  it("never says sent while offline, keeps the words, and sends them on the next press", async () => {
    server.reading = "fails";
    server.alerting = "never arrives";
    await open();
    type("Room 4.");
    await alertNow();
    expect(page()).not.toContain(WORDS.en.sent);
    expect(page()).toContain(say("altHelpPages.alertNotConfirmed", "en"));
    expect(field()).toHaveValue("Room 4.");
    Object.assign(server, { reading: "ok", alerting: "ok" });
    await press(WORDS.en.check);
    expect(page()).toContain(say("altHelpPages.alertNotArrived", "en"));
    expect(field()).toHaveValue("Room 4.");
    await alertNow();
    expect(server.alerts).toEqual([{ scenario: MEETING, notes: "Room 4." }]);
  });

  it("does not take an old resolved alert for the one without an answer", async () => {
    Object.assign(server.row(MEETING), { status: "resolved", alertedAt: "2026-12-01T12:00:00Z", resolvedAt: "2026-12-01T13:00:00Z", stewardsNotified: 1, notes: OLD });
    server.reading = "fails";
    server.alerting = "never arrives";
    await open();
    await alertNow();
    server.reading = "ok";
    await press(WORDS.en.check);
    expect(page()).not.toContain(WORDS.en.sent);
    expect(page()).toContain(say("altHelpPages.alertEarlierResolved", "en"));
    expect(ready()).toBe(true);
  });

  it("says that nobody could be told, on a page that never loaded", async () => {
    server.reading = "fails";
    server.reach = 0;
    await open();
    await alertNow();
    expect(page()).toContain("No committee member could be notified.");
    expect(page()).not.toContain(WORDS.en.sent);
    expect(ready()).toBe(true);
  });

  it("says practice only in the shared demo", async () => {
    server.reading = "fails";
    server.alerting = { code: "42501", message: "Practice only", hint: "shared-demo-practice-only" };
    await open();
    await alertNow();
    expect(page()).not.toContain(WORDS.en.sent);
    expect(document.querySelector(".composer-not-sent")).toHaveTextContent(say("rpcError.sharedDemoPracticeOnly", "en"));
    expect(server.alerts).toEqual([]);
  });
});

describe("saved words on a page that never loaded", () => {
  it("are read first where that works, and stay stored when nothing was typed", async () => {
    server.reading = "fails";
    server.row(MEETING).notes = OLD;
    await open();
    server.reading = "ok";
    await alertNow();
    expect(server.alerts).toEqual([{ scenario: MEETING, notes: OLD }]);
    expect(server.row(MEETING).notes).toBe(OLD);
    expect(field()).toHaveValue(OLD);
  });

  const both = (typed) => `${typed}\n\n${OLD}`;
  const slowRead = () => { let go; server.reading = new Promise((resolve) => { go = resolve; }); return async () => { server.reading = "ok"; go(); await settle(); }; };

  it.each(["en", "es"])("go below the typed ones: the Steward gets both, and the form holds both (%s)", async (lang) => {
    server.reading = "fails";
    Object.assign(server.row(MEETING), { notes: OLD, completedSteps: [1] });
    await open({ lang });
    type("Room 4. Come now.");
    fireEvent.click(screen.getAllByRole("checkbox")[0]);
    server.reading = "ok";
    await alertNow();
    expect(server.alerts).toEqual([{ scenario: MEETING, notes: both("Room 4. Come now.") }]);
    expect(server.row(MEETING)).toMatchObject({ notes: both("Room 4. Come now."), completedSteps: [0, 1] });
    expect(field()).toHaveValue(both("Room 4. Come now."));
    expect(document.querySelector(".newer-saved")).toBeNull();
    expect(page()).toContain(WORDS[lang].sent);
  });

  it.each([["en", "Saved with this alert"], ["es", "Lo que se guardó con esta alerta"]])("stand with the typed ones in what went with the alert, once the member types on (%s)", async (lang, title) => {
    server.reading = "fails";
    server.row(MEETING).notes = OLD;
    await open({ lang });
    type("Room 4.");
    server.reading = "ok";
    await alertNow();
    expect(screen.queryByText(title)).toBeNull();
    type(`${both("Room 4.")}\nCome now.`);
    const went = screen.getByText(title).parentElement;
    expect(went).toHaveTextContent("Room 4.");
    expect(went).toHaveTextContent(OLD);
    expect(went).not.toHaveTextContent("Come now.");
  });

  it("are not doubled where the typed ones hold them already", async () => {
    server.reading = "fails";
    server.row(MEETING).notes = OLD;
    await open();
    type(`${OLD}\nRoom 4.`);
    server.reading = "ok";
    await alertNow();
    expect(server.row(MEETING).notes).toBe(`${OLD}\nRoom 4.`);
  });

  it.each([["over typed ones", "Room 4."], ["where nothing was typed at the press", ""]])("do not hold back words typed while they are read (%s)", async (_name, first) => {
    server.reading = "fails";
    server.row(MEETING).notes = OLD;
    await open();
    if (first) type(first);
    const read = slowRead();
    await alertNow();
    const editor = field();
    type("Room 4. Come now.");
    await read();
    expect(server.alerts).toEqual([{ scenario: MEETING, notes: both("Room 4. Come now.") }]);
    expect(field()).toBe(editor);
    expect(field()).toHaveValue(both("Room 4. Come now."));
  });

  it.each(["en", "es"])("are cut, with a sign, where both do not fit: the typed ones stay whole and the page shows the rest (%s)", async (lang) => {
    server.reading = "fails";
    const long = `${"old words ".repeat(398)}THE END`;
    server.row(MEETING).notes = long;
    await open({ lang });
    type("Room 4. Come now.");
    server.reading = "ok";
    await alertNow();
    const [{ notes }] = server.alerts;
    const sign = say("altHelpPages.alertOldCut", lang);
    expect(notes.length).toBeLessThanOrEqual(4_000);
    expect(notes.startsWith("Room 4. Come now.\n\nold words old words")).toBe(true);
    expect(notes.endsWith(`old words\n${sign}`) || notes.endsWith(`old\n${sign}`)).toBe(true);
    expect(notes).not.toContain("THE END");
    expect(field()).toHaveValue(notes);
    const rest = screen.getByText(say("altHelpPages.alertOldRest", lang)).parentElement;
    expect(rest).toHaveTextContent("THE END");
    // Nothing between the two is missing.
    const carried = notes.slice("Room 4. Come now.\n\n".length, -sign.length - 1);
    expect(`${carried} ${rest.querySelector(".member-support-note__scroll").textContent}`).toBe(long);
    expect(page()).toContain(WORDS[lang].sent);
  });

  it("leave typed ones of full length whole, and are shown whole on the page", async () => {
    server.reading = "fails";
    server.row(MEETING).notes = OLD;
    await open();
    const full = "x".repeat(4_000);
    type(full);
    server.reading = "ok";
    await alertNow();
    expect(server.alerts).toEqual([{ scenario: MEETING, notes: full }]);
    expect(screen.getByText(say("altHelpPages.alertOldRest", "en")).parentElement).toHaveTextContent(OLD);
  });

  it("are still there on coming back from another situation opened meanwhile", async () => {
    server.reading = "fails";
    server.row(MEETING).notes = OLD;
    await open();
    type("Room 4.");
    const read = slowRead();
    await alertNow();
    await press(/^Unsafe work/);
    await read();
    expect(field()).toHaveValue("");
    await press(/^Disciplinary meeting/);
    expect(server.row(MEETING).notes).toBe(both("Room 4."));
    expect(field()).toHaveValue(both("Room 4."));
  });

  it("stay with typed ones after a lost answer, and a check finds the alert", async () => {
    server.reading = "fails";
    server.row(MEETING).notes = OLD;
    await open();
    type("Room 4.");
    Object.assign(server, { reading: "ok", alerting: "answer lost" });
    await alertNow();
    expect(page()).not.toContain(WORDS.en.sent);
    await press(WORDS.en.check);
    expect(page()).toContain(WORDS.en.sent);
    expect(page()).not.toContain(say("altHelpPages.alertKeptNewer", "en"));
    expect(field()).toHaveValue(both("Room 4."));
    expect(server.alerts).toHaveLength(1);
  });

  it.each([["arrived", "answer lost"], ["did not arrive", "never arrives"]])("are not lost by Save progress after a lost answer (the alert %s)", async (_name, alerting) => {
    server.reading = "fails";
    server.row(MEETING).notes = OLD;
    await open();
    type("Room 4.");
    Object.assign(server, { reading: "ok", alerting });
    await alertNow();
    expect(field()).toHaveValue(both("Room 4."));
    type(`${both("Room 4.")}\nCome now.`);
    // Until the alert has its answer or was looked for, a save has to wait.
    await press(WORDS.en.check);
    await press(WORDS.en.save);
    expect(server.row(MEETING).notes).toBe(`${both("Room 4.")}\nCome now.`);
    expect(field()).toHaveValue(`${both("Room 4.")}\nCome now.`);
  });

  it("stand beside words typed here once Try again works, and neither is lost", async () => {
    server.reading = "fails";
    server.row(MEETING).notes = OLD;
    await open();
    type("Room 4.");
    server.reading = "ok";
    await press("Try again");
    const choice = within(document.querySelector(".newer-saved"));
    expect(choice.getByText(OLD)).toBeInTheDocument();
    expect(choice.getByText("Room 4.")).toBeInTheDocument();
    expect(ready()).toBe(true);
    expect(server.alerts).toEqual([]);
  });

  // The reading that loads the page counts as well as the new one.
  describe.each(["en", "es"])("on a slow page (%s)", (lang) => {
    const gate = () => { let go; const wait = new Promise((resolve) => { go = resolve; }); return { wait, land: async () => { go(); await act(async () => { vi.advanceTimersByTime(20); }); await act(async () => {}); await act(async () => { vi.advanceTimersByTime(20); }); } }; };
    async function slowPage() {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], shouldAdvanceTime: true });
      server.row(MEETING).notes = OLD;
      const first = gate();
      server.reading = first.wait;
      await open({ lang });
      await act(async () => { vi.advanceTimersByTime(3_100); });
      expect(ready()).toBe(true);
      return first;
    }
    const pressUrgent = async () => { fireEvent.click(urgent()); await act(async () => { vi.advanceTimersByTime(20); }); };

    it.each([["typed words", "Room 4."], ["nothing typed", ""]])("are taken from the page's own reading when it lands first (%s)", async (_name, typed) => {
      const first = await slowPage();
      if (typed) type(typed);
      server.reading = "hangs";
      await pressUrgent();
      await first.land();
      const text = typed ? both(typed) : OLD;
      expect(server.alerts).toEqual([{ scenario: MEETING, notes: text }]);
      expect(server.row(MEETING).notes).toBe(text);
      expect(field()).toHaveValue(text);
      expect(document.querySelector(".newer-saved")).toBeNull();
    });

    it("are taken from the new reading when that lands first, and an older or failed one changes nothing after it", async () => {
      const first = await slowPage();
      type("Room 4.");
      server.reading = "ok";
      await pressUrgent();
      await act(async () => { vi.advanceTimersByTime(50); });
      expect(server.alerts).toEqual([{ scenario: MEETING, notes: both("Room 4.") }]);
      server.refusal = { code: "", message: "TypeError: Failed to fetch" };
      await first.land();
      expect(document.querySelector('.member-support-state[data-state="error"]')).toBeNull();
      expect(field()).toHaveValue(both("Room 4."));
      expect(page()).toContain(WORDS[lang].sent);
    });

    it.each([["older", true], ["newer", false]])("an %s refusal closes the page only when it is the newer answer", async (_name, older) => {
      const first = await slowPage();
      type("Room 4.");
      server.alerting = "never arrives";
      const second = gate();
      server.reading = second.wait;
      await pressUrgent();
      await (older ? second : first).land();
      expect(field()).not.toBeNull();
      server.refusal = { code: "42501", message: "mfa required" };
      await (older ? first : second).land();
      if (older) expect(field()).toHaveValue(both("Room 4."));
      else expect(field()).toBeNull();
    });

    it.each([["the page's own", true], ["the new", false]])("go along when the member leaves after the press (%s reading)", async (_name, own) => {
      const first = await slowPage();
      type("Room 4.");
      const second = gate();
      server.reading = own ? "hangs" : second.wait;
      await pressUrgent();
      await site.leave();
      await (own ? first : second).land();
      expect(server.alerts).toEqual([{ scenario: MEETING, notes: both("Room 4.") }]);
    });

    it("do not hold the alert up when neither reading lands in three seconds", async () => {
      await slowPage();
      type("Room 4.");
      server.reading = "hangs";
      await pressUrgent();
      expect(server.alerts).toEqual([]);
      await act(async () => { vi.advanceTimersByTime(3_000); });
      await act(async () => { vi.advanceTimersByTime(50); });
      expect(server.alerts).toEqual([{ scenario: MEETING, notes: "Room 4." }]);
    });
  });

  it.each(["en", "es"])("go along when the member leaves a page that never loaded, right after the press (%s)", async (lang) => {
    server.reading = "fails";
    server.row(MEETING).notes = OLD;
    await open({ lang });
    const read = slowRead();
    await alertNow();
    await site.leave();
    await read();
    expect(server.alerts).toEqual([{ scenario: MEETING, notes: OLD }]);
    await site.back();
    expect(field()).toHaveValue(OLD);
  });

  it("hold the alert up for three seconds at most", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], shouldAdvanceTime: true });
    server.reading = "fails";
    await open();
    type("Room 4.");
    server.reading = "hangs";
    fireEvent.click(urgent());
    await act(async () => { vi.advanceTimersByTime(2_000); });
    expect(server.alerts).toHaveLength(0);
    expect(page()).toContain(say("altHelpPages.alertOnItsWay", "en"));
    await act(async () => { vi.advanceTimersByTime(1_100); });
    await act(async () => { vi.advanceTimersByTime(100); });
    expect(server.alerts).toEqual([{ scenario: MEETING, notes: "Room 4." }]);
  });
});

// As on the phones, for the website.
describe("an older save that arrives after the alert", () => {
  const NEWEST = "Room 4. Come now.";
  const older = () => say("altHelpPages.alertOlderSave", "en");
  async function overtaken({ answers }) {
    await open();
    let land;
    server.saving = Object.assign(new Promise((resolve) => { land = resolve; }), { answers });
    type("Room 4.");
    await press("Save progress");
    type(NEWEST);
    await alertNow();
    expect(server.row(MEETING).notes).toBe(NEWEST);
    return async () => { land(); await settle(); };
  }

  it.each([["with an answer", true], ["whose answer is lost", false]])("does not take the newer words from the page (%s)", async (_name, answers) => {
    const land = await overtaken({ answers });
    expect(page()).not.toContain(older());
    await land();
    await site.refresh();
    expect(server.row(MEETING).notes).toBe("Room 4.");
    expect(field()).toHaveValue(NEWEST);
    expect(page()).toContain(older());
    server.saving = "ok";
    await press("Save progress");
    expect(server.row(MEETING)).toMatchObject({ notes: NEWEST, status: "alerted" });
    expect(page()).not.toContain(older());
    expect(server.alerts).toHaveLength(1);
  });

  it("does not take them when the page was left meanwhile", async () => {
    const land = await overtaken({ answers: true });
    await site.leave();
    await land();
    await site.back();
    expect(server.row(MEETING).notes).toBe("Room 4.");
    expect(field()).toHaveValue(NEWEST);
    expect(page()).toContain(older());
  });

  it("says nothing of it when the newer words are the stored ones", async () => {
    await overtaken({ answers: true });
    await site.refresh();
    expect(field()).toHaveValue(NEWEST);
    expect(page()).not.toContain(older());
  });
});

// What the Steward has stays readable once the member types on.
describe.each([["en", "Saved with this alert"], ["es", "Lo que se guardó con esta alerta"]])("the words that went with the alert (%s)", (lang, title) => {
  const went = () => screen.queryByText(title)?.parentElement ?? null;

  it.each([["the page is read again", "ok"], ["it cannot be read again", "fails"], ["it is still being read", "hangs"]])("stand beside newer ones while %s", async (_name, reading) => {
    await open({ lang });
    type("Room 4.");
    server.reading = reading;
    await alertNow();
    expect(went()).toBeNull();
    type("Room 5.");
    expect(went()).toHaveTextContent("Room 4.");
    expect(went()).not.toHaveTextContent("Room 5.");
    type("Room 4.");
    expect(went()).toBeNull();
  });

  it("stand there on a page that never loaded, and give way to a later save", async () => {
    server.reading = "fails";
    await open({ lang });
    type("Room 4.");
    await alertNow();
    type("Room 5.");
    expect(went()).toHaveTextContent("Room 4.");
    await press(WORDS[lang].save);
    expect(went()).toBeNull();
    type("Room 6.");
    expect(went()).toHaveTextContent("Room 5.");
  });
});

it("shows the older notes a Steward may see after an older save arrived, also when nothing can be read", async () => {
  await open();
  let land;
  server.saving = Object.assign(new Promise((resolve) => { land = resolve; }), { answers: true });
  type("Room 4.");
  await press("Save progress");
  type("Room 4. Come now.");
  await alertNow();
  server.reading = "fails";
  land();
  await settle();
  expect(page()).toContain(say("altHelpPages.alertOlderSave", "en"));
  const box = screen.getByText("Saved with this alert").parentElement;
  expect(box).toHaveTextContent("Room 4.");
  expect(box).not.toHaveTextContent("Come now.");
  expect(field()).toHaveValue("Room 4. Come now.");
});

it("shows no such words when nobody could be told", async () => {
  server.reach = 0;
  await open();
  type("Room 4.");
  await alertNow();
  type("Room 5.");
  expect(screen.queryByText("Saved with this alert")).toBeNull();
});

it("shows them after the page was left while the alert was on its way", async () => {
  await open();
  type("Room 4.");
  let go;
  server.gate = new Promise((resolve) => { go = resolve; });
  await alertNow();
  await site.leave();
  server.reading = "fails";
  await site.back();
  go();
  await settle();
  expect(urgent()).toHaveTextContent("Committee member alerted");
  type("Room 5.");
  expect(screen.getByText("Saved with this alert").parentElement).toHaveTextContent("Room 4.");
});

describe("a page that refuses", () => {
  it.each([
    ["two-step verification", { code: "42501", message: "mfa required" }],
    ["no access", { code: "42501", message: "active organization membership required" }],
    ["signed out", { code: "sign-in" }],
  ])("shows neither the form nor words read before (%s)", async (_name, refusal) => {
    server.row(MEETING).notes = OLD;
    await open();
    expect(field()).toHaveValue(OLD);
    server.refusal = refusal;
    await site.refresh();
    expect(field()).toBeNull();
    expect(page()).not.toContain(OLD);
    // A read that only fails afterwards brings nothing back.
    Object.assign(server, { refusal: null, reading: "fails" });
    await press("Try again");
    expect(page()).not.toContain(OLD);
    expect(ready()).toBe(true);
  });

  it("shows another account nothing of the first one", async () => {
    server.row(MEETING).notes = OLD;
    await open();
    server.reading = "fails";
    await site.as({ ...actor, userId: "member-2" });
    expect(page()).not.toContain(OLD);
    expect(field()).toHaveValue("");
  });
});

it("gives no button to a role that sees totals only, nor to a page without a server", async () => {
  server.reading = "fails";
  await open({ who: { ...actor, selectedHat: "admin", organizationRoles: ["admin"] } });
  expect(urgent()).toBeNull();
  cleanup();
  await open({ client: null });
  expect(urgent()).toBeNull();
});

it("keeps the keyboard where it is, and passes the accessibility check", async () => {
  server.row(MEETING).notes = OLD;
  await open();
  type("Room 4.");
  server.reading = "fails";
  const save = screen.getByRole("button", { name: "Save progress" });
  save.focus();
  fireEvent.click(save);
  await settle();
  expect(document.activeElement).toBe(save);
  expect(urgent().tabIndex).toBe(0);
  const { violations } = await axe.run(document.body, { rules: { "color-contrast": { enabled: false }, region: { enabled: false } } });
  expect(violations.map((item) => item.id)).toEqual([]);
});

// Rule (#16695): an older note is never erased by a save the member did not see it in.
describe.each(["en", "es"])("an alert whose answer was lost while the member was away (%s)", (lang) => {
  const both = (typed) => `${typed}\n\n${OLD}`;
  // Pressed on a page that had read nothing; the reading and the alert go on after leaving.
  async function away(typed, more = {}) {
    server.reading = "fails";
    server.row(MEETING).notes = OLD;
    await open({ lang });
    type(typed);
    let go;
    server.reading = new Promise((resolve) => { go = resolve; });
    server.alerting = "answer lost";
    await alertNow();
    await site.leave();
    Object.assign(server, { reading: "ok" }, more);
    go();
    await settle();
    expect(server.row(MEETING).notes).toBe(both(typed));
  }

  it("shows the saved notes with the typed ones on coming back, and a save keeps both", async () => {
    await away("Room 4.");
    server.alerting = "ok";
    await site.back();
    expect(field()).toHaveValue(both("Room 4."));
    type(`${both("Room 4.")}\nCome now.`);
    await press(WORDS[lang].save);
    expect(server.row(MEETING).notes).toBe(`${both("Room 4.")}\nCome now.`);
  });

  it("puts them below what was typed on since, on a page that comes back only later", async () => {
    await away("Room 4.", { reading: "fails" });
    server.alerting = "ok";
    await site.back();
    type("Room 4. Come now.");
    server.reading = "ok";
    await press(WORDS[lang].again);
    // The member's own first line stands there too: only the very same line is left out.
    expect(field()).toHaveValue(`Room 4. Come now.\n\nRoom 4.\n\n${OLD}`);
    await press(WORDS[lang].save);
    expect(server.row(MEETING).notes).toBe(`Room 4. Come now.\n\nRoom 4.\n\n${OLD}`);
  });

  it("sends them along again, with the own first line below the longer one, on a second press that can read", async () => {
    await away("Room 4.", { reading: "fails" });
    await site.back();
    type("Room 4. Come now.");
    Object.assign(server, { reading: "ok", alerting: "ok" });
    await alertNow();
    expect(server.row(MEETING).notes).toBe(`Room 4. Come now.\n\nRoom 4.\n\n${OLD}`);
    expect(field()).toHaveValue(`Room 4. Come now.\n\nRoom 4.\n\n${OLD}`);
    expect(server.alerts).toHaveLength(1);
  });

  it("does not bring back a saved line that was seen in the form and taken out", async () => {
    server.reading = "fails";
    server.row(MEETING).notes = OLD;
    await open({ lang });
    type("Room 4.");
    Object.assign(server, { reading: "ok", alerting: "answer lost" });
    await alertNow();
    expect(field()).toHaveValue(both("Room 4."));
    type("Room 5.");
    await site.leave();
    await site.back();
    expect(field()).toHaveValue("Room 5.");
  });
});

it.each([["the notes can be read", "ok", OLD], ["they cannot", "fails", ""]])("does not send words that were taken out of the field while the notes were being read (%s)", async (_name, reading, sent) => {
  server.reading = "fails";
  server.row(MEETING).notes = OLD;
  await open();
  type("Room 4.");
  let go;
  server.reading = new Promise((resolve) => { go = resolve; });
  await alertNow();
  type("");
  if (reading === "fails") server.refusal = LOST;
  go();
  await settle();
  expect(server.alerts).toEqual([{ scenario: MEETING, notes: sent }]);
});

it("keeps a saved number that the typed one only looks like", async () => {
  server.reading = "fails";
  server.row(MEETING).notes = "Room 4\nCall at 3";
  await open();
  type("Room 42\nCall at 3:30");
  server.reading = "ok";
  await alertNow();
  expect(server.row(MEETING).notes).toBe("Room 42\nCall at 3:30\n\nRoom 4\nCall at 3");
});

// A saved line that a typed one begins with can be a newer, shorter correction from another
// device. Only the very same line is there already.
it.each([
  ["Called John", "Called John Smith at 5"],
  ["Loading dock closed", "Loading dock closed until noon"],
  ["Room 4.", "Room 4. Come now."],
])("keeps the saved line %j below the typed %j", async (saved, typed) => {
  server.reading = "fails";
  server.row(MEETING).notes = `${saved}\nMy locker is 12.`;
  await open();
  type(typed);
  server.reading = "ok";
  await alertNow();
  expect(server.alerts).toEqual([{ scenario: MEETING, notes: `${typed}\n\n${saved}\nMy locker is 12.` }]);
  expect(server.row(MEETING).notes).toBe(`${typed}\n\n${saved}\nMy locker is 12.`);
  expect(field()).toHaveValue(`${typed}\n\n${saved}\nMy locker is 12.`);
});

// "Closed" under the South gate says nothing about the North gate: the saved words are left
// out only where all of them stand in the typed ones, together and in the same order.
const GATES = "North gate\nClosed until noon\nSouth gate\nClosed";
const CORRECTED = "North gate\nClosed\nSouth gate\nClosed";
it.each([
  ["a correction whose line also stands elsewhere", CORRECTED, GATES, true],
  ["the same lines in another order", "Dock closed\nGate open", "Gate open\nDock closed", true],
  ["saved words that share one line", "Room 4.\nMy locker is 12.", "Room 4.\nCome now.", true],
  ["saved words with an empty line", "Badge taken.\n\nMy locker is 12.", "Room 4.", true],
  ["saved words that stand in the typed ones as they are", "South gate\nClosed", GATES, false],
  ["saved words that the member wrote on", CORRECTED, `They took my badge.\n${CORRECTED}\nCome now.`, false],
])("puts %s below the typed ones only when they are not there already", async (_name, saved, typed, below) => {
  server.reading = "fails";
  server.row(MEETING).notes = saved;
  await open();
  type(typed);
  server.reading = "ok";
  await alertNow();
  const both = below ? `${typed}\n\n${saved}` : typed;
  expect(server.alerts).toEqual([{ scenario: MEETING, notes: both }]);
  expect(field()).toHaveValue(both);
});

it.each([
  ["adds only what follows where the saved words begin with the typed ones", "Room 4.\nCome now.", "Room 4.\nCome now.\n\nMy locker is 12.", "Room 4.\nCome now.\n\nMy locker is 12."],
  ["leaves the typed words on top where they stand further down in the saved ones", "Closed", GATES, `Closed\n\n${GATES}`],
  ["keeps the saved line break there", "Room 4.", "Room 4.\nMy locker is 12.", "Room 4.\nMy locker is 12."],
])("%s, also when the alert goes out a second time", async (_name, typed, saved, both) => {
  server.reading = "fails";
  server.row(MEETING).notes = saved;
  await open();
  type(typed);
  Object.assign(server, { reading: "ok", alerting: "never arrives" });
  await alertNow();
  expect(field()).toHaveValue(both);
  server.alerting = "ok";
  await alertNow();
  expect(server.alerts.at(-1)).toEqual({ scenario: MEETING, notes: both });
  expect(field()).toHaveValue(both);
});

it("keeps the member's own first words below the longer ones when the first press could not read", async () => {
  server.reading = "fails";
  await open();
  type("Room 4.");
  server.alerting = "answer lost";
  await alertNow();
  expect(server.row(MEETING).notes).toBe("Room 4.");
  type("Room 4. Come now.");
  Object.assign(server, { reading: "ok", alerting: "ok" });
  await alertNow();
  expect(server.row(MEETING).notes).toBe("Room 4. Come now.\n\nRoom 4.");
  expect(field()).toHaveValue("Room 4. Come now.\n\nRoom 4.");
});

describe.each(["en", "es"])("older notes that did not fit in the alert (%s)", (lang) => {
  const long = `${"old words ".repeat(398)}THE END`;
  const rest = () => screen.queryByText(say("altHelpPages.alertOldRest", lang))?.parentElement ?? null;
  const tab = async (index) => { fireEvent.click(document.querySelectorAll(".member-support-tab")[index]); await settle(); };
  async function cut() {
    server.reading = "fails";
    server.row(MEETING).notes = long;
    await open({ lang });
    type("Room 4. Come now.");
    server.reading = "ok";
  }

  it("stay on the page after another tab, another situation and another page, until they are closed", async () => {
    await cut();
    await alertNow();
    expect(rest()).toHaveTextContent("THE END");
    await tab(1);
    expect(rest()).toBeNull();
    await tab(0);
    expect(rest()).toHaveTextContent("THE END");
    await site.leave();
    await site.back();
    expect(rest()).toHaveTextContent("THE END");
    fireEvent.click(within(rest()).getByRole("button"));
    expect(rest()).toBeNull();
    await site.leave();
    await site.back();
    expect(rest()).toBeNull();
  });

  it.each([["answered", "ok"], ["without an answer", "answer lost"]])("are there on coming back when the member left before the reading was done (alert %s)", async (_name, alerting) => {
    await cut();
    let go;
    server.reading = new Promise((resolve) => { go = resolve; });
    server.alerting = alerting;
    await alertNow();
    await site.leave();
    server.reading = "ok";
    go();
    await settle();
    await site.back();
    expect(rest()).toHaveTextContent("THE END");
  });

  it("are not shown on a page that was refused since", async () => {
    await cut();
    await alertNow();
    server.refusal = { code: "42501", message: "mfa required" };
    await site.refresh();
    expect(rest()).toBeNull();
    Object.assign(server, { refusal: null, reading: "fails" });
    await press(WORDS[lang].again);
    expect(rest()).toBeNull();
    server.reading = "ok";
    await press(WORDS[lang].again);
    expect(rest()).toHaveTextContent("THE END");
  });

  it("stay beside those of a later alert of the same situation", async () => {
    await cut();
    server.alerting = "never arrives";
    await alertNow();
    expect(rest()).toHaveTextContent("THE END");
    await site.leave();
    // Meanwhile another long text was saved on a phone.
    server.row(MEETING).notes = `${"newer words ".repeat(330)}SECOND END`;
    server.reading = "fails";
    await site.back();
    Object.assign(server, { reading: "ok", alerting: "ok" });
    await alertNow();
    expect(rest()).toHaveTextContent("THE END");
    expect(rest()).toHaveTextContent("SECOND END");
  });

  // Two parts that did not fit: the second is left out only where it stands in the first as it is.
  it.each([
    ["Loading dock closed until noon", "Loading dock closed", true],
    ["Called John", "Called John Smith at 5", true],
    [GATES, CORRECTED, true],
    [GATES, "South gate\nClosed", false],
  ])("keep %j and the later %j", async (first, second, both) => {
    server.reading = "fails";
    server.row(MEETING).notes = first;
    await open({ lang });
    type("x".repeat(3_998));
    Object.assign(server, { reading: "ok", alerting: "never arrives" });
    await alertNow();
    const box = () => rest().querySelector(".member-support-note__scroll").textContent;
    expect(box()).toBe(first);
    await site.leave();
    server.row(MEETING).notes = second;
    server.reading = "fails";
    await site.back();
    Object.assign(server, { reading: "ok", alerting: "ok" });
    await alertNow();
    expect(box()).toBe(both ? `${first}\n\n${second}` : first);
  });

  it("stand there once when the member left before the same ones were read again", async () => {
    server.reading = "fails";
    server.row(MEETING).notes = GATES;
    await open({ lang });
    type("x".repeat(3_998));
    Object.assign(server, { reading: "ok", alerting: "never arrives" });
    await alertNow();
    await site.leave();
    server.reading = "fails";
    await site.back();
    let go;
    Object.assign(server, { reading: new Promise((resolve) => { go = resolve; }), alerting: "ok" });
    await alertNow();
    await site.leave();
    server.reading = "ok";
    go();
    await settle();
    await site.back();
    expect(rest().querySelector(".member-support-note__scroll").textContent).toBe(GATES);
  });

  it("and the words that went stand in boxes of their own that the keyboard can scroll", async () => {
    await cut();
    await alertNow();
    type("Room 5.");
    const boxes = [rest(), screen.getByText(say("altHelpPages.savedWithAlert", lang)).parentElement].map((box) => box.querySelector(".member-support-note__scroll"));
    for (const box of boxes) {
      expect(box.tabIndex).toBe(0);
      expect(box).toHaveAccessibleName();
      expect(box).toHaveAttribute("role", "region");
    }
  });
});

it("shows an alert that arrived late as open, not as the one that was resolved", async () => {
  await open();
  const { rpc } = server;
  let first;
  // The first call hangs on its way; the second is answered and resolved; then the first arrives.
  const hang = new Promise((resolve) => { first = resolve; });
  let calls = 0;
  server.rpc = async (name, args) => {
    if (name === ALERT && !args.p_expected && (calls += 1) === 1) await hang;
    return rpc(name, args);
  };
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], shouldAdvanceTime: true });
  type("Room 4.");
  fireEvent.click(urgent());
  await act(async () => { vi.advanceTimersByTime(15_500); });
  fireEvent.click(urgent());
  await act(async () => { vi.advanceTimersByTime(200); });
  expect(urgent()).toHaveTextContent(WORDS.en.alerted);
  server.reading = "fails";
  fireEvent.click(screen.getByRole("button", { name: WORDS.en.resolve }));
  await act(async () => { vi.advanceTimersByTime(200); });
  expect(urgent()).toHaveTextContent(WORDS.en.alert);
  first();
  await act(async () => { vi.advanceTimersByTime(200); });
  await act(async () => { vi.advanceTimersByTime(200); });
  expect(server.alerts).toHaveLength(2);
  expect(server.row(MEETING).status).toBe("alerted");
  expect(urgent()).toHaveTextContent(WORDS.en.alerted);
});

it.each(["en", "es"])("says on every refused page how to reach a Steward meanwhile (%s)", async (lang) => {
  for (const refusal of [{ code: "42501", message: "mfa required" }, { code: "42501", message: "active organization membership required" }, { code: "sign-in" }, { code: "step-up-required" }]) {
    server.refusal = refusal;
    await open({ lang });
    expect(urgent()).toBeNull();
    expect(document.querySelector(".member-support-state")).toHaveTextContent(say("altHelpPages.alertRefusedMeanwhile", lang));
    cleanup();
  }
  Object.assign(server, { refusal: null, reading: "fails" });
  await open({ lang });
  expect(page()).not.toContain(say("altHelpPages.alertRefusedMeanwhile", lang));
});
