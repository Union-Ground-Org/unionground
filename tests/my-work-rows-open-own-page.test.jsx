// BUG-UG-MY-WORK-STAFF-ROWS-DO-NOT-OPEN-20261228: a row in My work's
// "Also needs you" opens the person's own page under the staff role they wear
// (standards 4.1, My work). The whole app is drawn and real rows are clicked;
// `demo` stays false, which is the live product after sign-in.
import { act, cleanup, configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App, explicitHatAllowsView } from "../src/App.jsx";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";
import { primeDemoData } from "../src/data/demoData.js";
import { readActingHat, writeActingHat } from "../src/lib/actingHat.js";
import { applyDeviceParityState, clearDeviceParityState } from "../src/lib/deviceParity.js";

// A reminder is read from the server, which this fixture has not got: hand the
// real row builder one, and leave the row, its link and its handler as they are.
vi.mock("../src/lib/myWorkOtherWork.js", async (original) => {
  const real = await original();
  const reminders = [{ id: "own-reminder", status: "scheduled", available: true, title: "Reply to Ana", note: "", remindAt: "2099-01-05T15:00:00Z" }];
  return { ...real, myWorkOtherRows: (data, options) => real.myWorkOtherRows({ ...data, reminders }, options) };
});

// The offline case API has no outcome reader. Supply just the recorded denial
// that makes the guide appear in a closed case, leaving navigation to App.
vi.mock("../src/views/CasesView.jsx", async (original) => {
  const { CasesView } = await original();
  const loadCaseOutcome = async () => ({ outcome: "denied", summary: "Schedule change denied" });
  return { CasesView: (props) => <CasesView {...props} caseworkApi={{ ...props.caseworkApi, loadCaseOutcome }} /> };
});

// The whole app is drawn here: a busy machine needs more than a second.
configure({ asyncUtilTimeout: 5000 });

const OWN_ID = fallbackData.member.id;
const HATS = ["steward", "coordinator", "advisor", "admin", "vp"];
const DESKS = { steward: "/m/steward", admin: "/m/admin" };
const KINDS = [
  ["/m/cases", { en: "My issues", es: "Mis asuntos" }],
  ["/m/forms", { en: "Forms", es: "Formularios" }],
  ["/m/voting", { en: "Voting", es: "Votaciones" }],
];
const at = (days) => new Date(Date.now() + days * 864e5).toISOString();
const ownWork = () => ({
  cases: [{ ...fallbackData.cases[0], id: "own-case", status: "active" }],
  forms: [{ ...fallbackData.forms[0], id: "own-form", status: "draft" }],
  planItems: [{ id: "own-vote", kind: "ballot", title: "Own vote", closesAt: at(5), closed: false, participated: false }],
  appointments: [{ ...fallbackData.appointments[0], id: "own-appt", status: "confirmed", startsAt: at(5), endsAt: at(6) }],
});

const row = (href) => document.querySelector(`.mywork-also__row[href="${href}"]`);
const title = (name) => screen.findByRole("heading", { level: 1, name });
const worn = () => readActingHat()?.hat;
const unavailable = () => screen.queryByText(/unavailable for the selected identity|no está disponible con la identidad/);

// The page load this tab makes: signed in as `member`, last wearing `hat`.
function load({ hat, roles = [hat], lang = "en", member = {}, extra = {} }) {
  const person = { ...fallbackData.member, language: lang, ...member };
  localStorage.setItem("unionground-lang", lang);
  writeActingHat(person.id, hat);
  primeDemoData({ ...fallbackData, ...ownWork(), ...extra, member: person, roles });
  render(<App />);
}

// The page and its memory go away; the tab's session and history stay.
function leavePage() {
  cleanup();
  clearDeviceParityState();
}

async function openWork(options) {
  window.history.pushState({}, "", "/m/tasks");
  load(options);
  await waitFor(() => expect(row("/m/cases")).not.toBeNull());
}

async function openRow(href, name, options) {
  await openWork(options);
  fireEvent.click(row(href));
  await title(name);
  expect(window.location.pathname).toBe(href);
}

async function traverse(direction) {
  await act(async () => {
    const traversed = new Promise((resolve) => window.addEventListener("popstate", resolve, { once: true }));
    window.history[direction]();
    await traversed;
  });
}

beforeEach(() => {
  window.scrollTo = vi.fn();
  global.fetch = vi.fn().mockRejectedValue(new Error("offline test"));
});
afterEach(() => {
  leavePage();
  primeDemoData(fallbackData);
  localStorage.clear();
  sessionStorage.clear();
});

describe.each([
  ...KINDS,
  ["/m/appointments", { en: "One-on-ones", es: "Reuniones individuales" }],
  ["/m/messages", { en: "Messages", es: "Mensajes" }],
])("an Also needs you row for %s", (href, name) => {
  it.each(HATS.flatMap((hat) => [[hat, "en"], [hat, "es"]]))("opens under %s in %s and keeps the role", async (hat, lang) => {
    await openRow(href, name[lang], { hat, lang });
    expect(readActingHat()).toEqual({ userId: OWN_ID, hat });
    expect(unavailable()).toBeNull();
  });
});

describe("moving around a page a row opened", () => {
  const extra = {
    rights: { ...fallbackData.rights, lessonRecords: [{ id: "retaliation", label: "Retaliation" }] },
    cases: [...ownWork().cases, { ...fallbackData.cases[0], id: "closed", title: "Closed schedule", status: "resolved" }],
    organizationSurveys: [{ id: "open", title: "Schedule survey" }, { id: "done", title: "Safety survey", answered: true }],
  };

  it.each(["en", "es"])("explains unavailable guide and survey links on Voting in %s", async (lang) => {
    await openRow("/m/voting", KINDS[2][1][lang], { hat: "admin", lang, extra });
    await screen.findByText("Schedule survey");
    expect.soft(document.querySelector('a[href="/m/rights"]')).toBeNull();
    expect(document.querySelector('a[href^="/m/voice?survey="]')).toBeNull();
    expect(document.querySelector("[data-ballot-retaliation-note]")).toHaveTextContent(lang === "es" ? "guía sobre represalias con este rol" : "retaliation guide in this role");
    for (const id of ["open", "done"]) {
      expect(document.getElementById(`org-survey-${id}`)).toHaveTextContent(lang === "es" ? "encuesta con este rol" : "survey in this role");
    }
    expect(worn()).toBe("admin");
  });

  it.each(KINDS)("Back returns to Work and Forward opens %s again, in the same role", async (href, name) => {
    await openRow(href, name.en, { hat: "steward" });
    await traverse("back");
    await waitFor(() => expect(row(href)).not.toBeNull());
    expect(window.location.pathname).toBe("/m/tasks");
    await traverse("forward");
    await title(name.en);
    expect(window.location.pathname).toBe(href);
    expect(worn()).toBe("steward");
  });

  it("stays on Voting, in the same role, when the person opens its Past tab and goes back", async () => {
    await openRow("/m/voting", "Voting", { hat: "steward" });
    fireEvent.click(document.querySelector('a[href^="/m/voting/past"]'));
    await waitFor(() => expect(window.location.pathname).toBe("/m/voting/past"));
    await title("Voting");
    await traverse("back");
    await title("Voting");
    expect(window.location.pathname).toBe("/m/voting");
    await traverse("forward");
    await title("Voting");
    expect(window.location.pathname).toBe("/m/voting/past");
    expect(worn()).toBe("steward");
  });

  it("opens again on Forward after Work itself was reloaded", async () => {
    await openRow("/m/cases", "My issues", { hat: "steward" });
    await traverse("back");
    leavePage();
    load({ hat: "steward" });
    await waitFor(() => expect(row("/m/cases")).not.toBeNull());
    await traverse("forward");
    await title("My issues");
    expect(window.location.pathname).toBe("/m/cases");
    expect(worn()).toBe("steward");
  });

  it("keeps its place in history when Compass was opened and closed on the page", async () => {
    await openRow("/m/cases", "My issues", { hat: "steward" });
    act(() => applyDeviceParityState("app.assistantOpen", true));
    const compass = await screen.findByRole("dialog", { name: "Union Ground Guide" });
    fireEvent.click(within(compass).getByRole("button", { name: "Close and discard this draft" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Union Ground Guide" })).toBeNull());
    await traverse("back");
    await title("My issues");
    await traverse("forward");
    await title("My issues");
    expect(window.location.pathname).toBe("/m/cases");
    expect(worn()).toBe("steward");
  });

  it("keeps its place in history when the person stays for unsaved words", async () => {
    await openRow("/m/forms", "Forms", { hat: "steward" });
    const stay = (event) => event.preventDefault();
    window.addEventListener("sg:before-navigate", stay);
    await traverse("back");
    window.removeEventListener("sg:before-navigate", stay);
    expect(window.location.pathname).toBe("/m/forms");
    await traverse("back");
    await waitFor(() => expect(row("/m/forms")).not.toBeNull());
    await traverse("forward");
    await title("Forms");
    expect(window.location.pathname).toBe("/m/forms");
    expect(worn()).toBe("steward");
  });

  // The direct-address rule is unchanged: a reloaded member page that the worn
  // desk does not list opens as Member.
  it("reloads as the same page under the direct-address rule", async () => {
    await openRow("/m/cases", "My issues", { hat: "steward" });
    leavePage();
    load({ hat: "steward" });
    await title("My issues");
    expect(window.location.pathname).toBe("/m/cases");
    await waitFor(() => expect(worn()).toBe("member"));
  });
});

describe("a page a row opened belongs to that person, organization and role", () => {
  it.each([
    ["another role", { hat: "admin", roles: ["steward", "admin"] }],
    ["another person", { hat: "steward", member: { id: "someone-else" } }],
    ["another organization", { hat: "steward", member: { organizationId: "another-organization" } }],
  ])("Forward follows the desk rules for %s", async (_who, next) => {
    await openRow("/m/cases", "My issues", { hat: "steward", roles: ["steward", "admin"] });
    await traverse("back");
    leavePage();
    load(next);
    await waitFor(() => expect(row("/m/cases")).not.toBeNull());
    await traverse("forward");
    await waitFor(() => expect(window.location.pathname).toBe(DESKS[next.hat]));
    expect(screen.queryByRole("heading", { level: 1, name: "My issues" })).toBeNull();
    expect(worn()).toBe(next.hat);
  });

  it("does not open for an entry no row made, and adds the pages to no desk", async () => {
    await openWork({ hat: "steward" });
    act(() => {
      window.history.pushState({}, "", "/m/cases");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    await waitFor(() => expect(window.location.pathname).toBe("/m/steward"));
    for (const hat of HATS) for (const view of ["cases", "forms", "voting", "rights", "voice"]) {
      expect(explicitHatAllowsView(hat, view, false, [hat], true, `/m/${view}`), `${hat} ${view}`).toBe(false);
    }
  });
});
