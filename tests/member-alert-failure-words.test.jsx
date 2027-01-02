// An alert to a Steward that failed says what became of the ALERT, beside its
// button, on the website as on the phones (#16295, #16179). A refusal says that nobody
// was told; an answer that never came says that a Steward may not have it, and
// "Check my alert" reads whether it arrived without ever sending another one.
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import spanish from "../apps/mobile/src/lib/nativeUiSpanish.json";
import {
  ALERT_EARLIER_RESOLVED,
  ALERT_NOT_ARRIVED,
  ALERT_NOT_CONFIRMED,
  settleMemberSupportCommit,
} from "../apps/mobile/src/features/memberSupportNotice.ts";
import { loadLanguage } from "../src/lib/i18n.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { MemberSupportView } from "../src/views/MemberSupportView.jsx";

vi.mock("../src/lib/sensitiveContentApi.js", () => ({ sensitiveContentRpc: (client, name, args) => client.rpc(name, args) }));

const ALERT = "alert_member_emergency_steward";
const SCENARIO = "disciplinary_meeting";
const LOST = { code: "", message: "TypeError: Failed to fetch" };
const actor = { userId: "member-1", selectedOrganizationId: "org-1", membershipStatus: "active", selectedHat: "member", organizationRoles: [], mfaSatisfied: true };
const checklist = (more) => ({ id: "list-1", attemptId: "a71bb910-319d-4a73-b528-086d5af6ec73", memberUserId: "member-1", scenario: SCENARIO, status: "alerted", completedSteps: [], notes: "", stewardsNotified: 1, alertedAt: "2026-12-24T12:00:00Z", ...more });
const workspace = (emergencyChecklists) => ({
  state: "ready", organizationId: "org-1", viewerUserId: "member-1", staff: false, supportAccess: { mode: "member", hasCoveringSteward: true },
  accommodationSummary: { total: 0, open: 0, approved: 0, denied: 0, withdrawn: 0 }, accommodations: [], emergencyChecklists,
});
const settle = async () => { for (let i = 0; i < 5; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); }); };
const button = () => document.querySelector(".member-support-form .member-support-button--urgent");
const field = () => document.querySelector(".member-support-form textarea:not([name])");
const say = (lang, english) => (lang === "es" ? spanish[english] : english);
const failure = () => document.querySelector(".composer-not-sent");
// The website and the phones name the committee a little differently ("A committee member",
// "the committee"; "miembro", "integrante"); everything else has to be the same sentence.
const plain = (text) => String(text ?? "").replace(/\b(?:a committee member|the committee)\b/giu, "the committee").replace(/\b(?:miembro|integrante) del comité/giu, "persona del comité")
  .replace(/\bnecesitas (?:al comité|a (?:tu|una?) persona del comité)/giu, "necesitas al comité").replace(/\s+/g, " ").trim();
const expectFailure = (text) => expect(plain(failure()?.textContent)).toContain(plain(text));

// `reads` answers each reading of the page in turn; the last one stays.
async function page(lang, error, reads = [workspace([])]) {
  const left = [...reads];
  let answered = error;
  const rpc = vi.fn(async (name) => {
    if (name === ALERT) return { data: null, error: await answered };
    if (name !== "get_member_support_workspace") return { data: null, error: null };
    const data = await (left.length > 1 ? left.shift() : left[0]);
    return data ? { data, error: null } : { data: null, error: LOST };
  });
  render(<LanguageProvider lang={lang}><MemberSupportView actor={actor} client={{ rpc }} /></LanguageProvider>);
  await waitFor(() => expect(button()).toBeTruthy());
  const sent = () => rpc.mock.calls.filter(([name]) => name === ALERT).length;
  const check = async () => { fireEvent.click(screen.getByRole("button", { name: say(lang, "Check my alert") })); await settle(); };
  return { rpc, sent, check, answer: (next) => { answered = next; }, press: async () => { fireEvent.click(button()); await settle(); } };
}

beforeAll(() => loadLanguage("es"));

describe.each(["en", "es"])("a failed alert to a Steward (%s)", (lang) => {
  it.each([
    ["sign-in is over", { code: "PGRST301", message: "JWT expired" }],
    ["sign-in token expired (PGRST303)", { code: "PGRST303", message: "JWT expired" }],
    ["nobody is signed in", { code: "42501", message: "authentication required" }],
    ["a PIN session needs the password", { code: "42501", message: "step-up required" }],
    ["two-step verification is missing", { code: "42501", message: "mfa required" }],
    ["there is no access", { code: "42501", message: "active membership required" }],
    ["the details are refused", { code: "22023", message: "invalid emergency alert" }],
    ["the server refuses it", { code: "23505", message: "duplicate key" }],
    ["the answer is lost", LOST],
    ["the database connection breaks", { code: "08006", message: "connection failure" }],
  ])("says beside the button what the phones say when %s", async (_case, error) => {
    const phone = await settleMemberSupportCommit(() => Promise.reject(error), "", undefined, true);
    const at = await page(lang, error);
    await at.press();
    expectFailure(say(lang, phone.notice.message));
    expect(failure()).toHaveAttribute("role", "alert");
    expect(button().closest(".member-support-actions").parentElement).toContainElement(failure());
    expect(Boolean(screen.queryByRole("button", { name: say(lang, "Check my alert") }))).toBe(phone.notice.message === ALERT_NOT_CONFIRMED);
    expect(button()).not.toBeDisabled();
    expect(at.sent()).toBe(1);
  });

  it("starts the hourly limit with what became of the alert", async () => {
    const at = await page(lang, { code: "22023", message: "emergency committee member alert rate limited" });
    await at.press();
    expect(failure().textContent.startsWith(`${say(lang, "Your alert was not sent.")} `)).toBe(true);
    expect(screen.queryByRole("button", { name: say(lang, "Check my alert") })).toBeNull();
  });

  it("reads that it did not arrive, keeps the typed notes and sends none itself", async () => {
    const at = await page(lang, LOST);
    fireEvent.change(field(), { target: { value: "They want to see me at three" } });
    await at.press();
    await at.check();
    expectFailure(say(lang, ALERT_NOT_ARRIVED));
    expect(screen.queryByRole("button", { name: say(lang, "Check my alert") })).toBeNull();
    expect(field()).toHaveValue("They want to see me at three");
    expect(at.sent()).toBe(1);
  });

  it("reads that it arrived although its answer was lost", async () => {
    const at = await page(lang, LOST, [workspace([]), workspace([checklist()])]);
    await at.press();
    await at.check();
    expect(failure()).toBeNull();
    expect(button()).toBeDisabled();
    expect(button()).toHaveTextContent(lang === "es" ? "Alerta enviada a un miembro del comité" : "Committee member alerted");
    expect(at.sent()).toBe(1);
  });

  it("keeps the page and its words when the reading fails too", async () => {
    const at = await page(lang, LOST, [workspace([]), null]);
    fireEvent.change(field(), { target: { value: "They want to see me at three" } });
    await at.press();
    const first = failure();
    await at.check();
    expectFailure(say(lang, ALERT_NOT_CONFIRMED));
    // A new element, so that a screen reader says it again.
    expect(failure()).not.toBe(first);
    expect(field()).toHaveValue("They want to see me at three");
    expect(screen.getByRole("button", { name: say(lang, "Check my alert") })).toBeEnabled();
  });
});

// The review gate's findings on the phones (#16199), held here too.
describe.each(["en", "es"])("several alerts without an answer (%s)", (lang) => {
  const earlierOpen = { en: "This alert was not sent. An earlier one may have arrived. Press Check my alert.", es: "Esta alerta no se envió. Es posible que una anterior sí haya llegado. Toca Comprobar mi alerta." }[lang];
  it("does not say that no Steward was told when only the second one was refused", async () => {
    const at = await page(lang, LOST);
    await at.press();
    at.answer({ code: "42501", message: "active membership required" });
    await at.press();
    expect(failure()).toHaveTextContent(earlierOpen);
    await at.check();
    expectFailure(say(lang, ALERT_NOT_ARRIVED));
  });
  it("does not call the refused one sent when the earlier one is resolved by now", async () => {
    const at = await page(lang, LOST, [workspace([]), workspace([checklist({ status: "resolved", resolvedAt: "2026-12-24T12:10:00Z" })])]);
    await at.press();
    at.answer({ code: "42501", message: "active membership required" });
    await at.press();
    await at.check();
    expectFailure(say(lang, ALERT_EARLIER_RESOLVED));
  });
  it("does not take an earlier resolved one for the last", async () => {
    const at = await page(lang, LOST, [workspace([]), workspace([checklist({ status: "resolved", resolvedAt: "2026-12-24T12:10:00Z" })])]);
    await at.press();
    await at.press();
    await at.check();
    expectFailure(say(lang, ALERT_EARLIER_RESOLVED));
  });
});

describe("a failure after the worker went on", () => {
  const late = async (reads) => {
    const answer = Promise.withResolvers();
    const at = await page("en", answer.promise, reads);
    await at.press();
    return { ...at, fail: async () => { await act(async () => { answer.resolve(LOST); }); await settle(); } };
  };
  it("names its situation when another is open and can be checked there", async () => {
    const at = await late();
    fireEvent.click(document.querySelectorAll(".member-support-choice")[1]);
    await at.fail();
    expect(document.querySelectorAll(".composer-not-sent")).toHaveLength(1);
    expectFailure(`Disciplinary meeting ${ALERT_NOT_CONFIRMED}`);
    await at.check();
    expectFailure(`Disciplinary meeting ${ALERT_NOT_ARRIVED}`);
    fireEvent.click(document.querySelectorAll(".member-support-choice")[0]);
    expect(failure().textContent).toBe(ALERT_NOT_ARRIVED);
    expect(failure().closest(".member-support-form")).toBeTruthy();
  });
  const tab = async (index) => { fireEvent.click(document.querySelector(`.member-support-tabs > :nth-child(${index})`)); await settle(); };
  const notice = () => document.querySelector(".member-support-notice").textContent;
  it.each([[1, "Urgent committee member alert sent."], [0, "No committee member could be notified."]])("answers a check from another situation when %s was notified", async (count, words) => {
    const at = await late([workspace([]), workspace([checklist({ stewardsNotified: count })])]);
    fireEvent.click(document.querySelectorAll(".member-support-choice")[1]);
    await at.fail();
    await at.check();
    expect(failure()).toBeNull();
    expect(document.querySelectorAll(".member-support-choice")[1]).toHaveAttribute("aria-pressed", "true");
    expect(document.querySelector(".member-support-form").textContent).toContain("Disciplinary meeting");
    expect(document.querySelector(".member-support-form").textContent).toContain(words);
  });
  it.each([
    ["arrived", workspace([checklist()]), "Disciplinary meeting: Urgent committee member alert sent."],
    ["told nobody", workspace([checklist({ stewardsNotified: 0 })]), "Disciplinary meeting: No committee member could be notified. Your checklist and notes are saved, but nobody was told about this alert."],
    ["did not arrive", workspace([]), `Disciplinary meeting: ${ALERT_NOT_ARRIVED}`],
  ])("stands above another tab, can be checked there, and does not come back when it %s", async (_case, read, words) => {
    const at = await late([workspace([]), read]);
    await tab(3);
    await at.fail();
    expectFailure(`Disciplinary meeting ${ALERT_NOT_CONFIRMED}`);
    expect(notice()).toBe("");
    await at.check();
    expect(failure()).toBeNull();
    expect(notice()).toBe(words);
    // The late answer is read once more on return; the check has settled it.
    await tab(1);
    expect(screen.queryByText(ALERT_NOT_CONFIRMED)).toBeNull();
    expect(screen.queryByRole("button", { name: "Check my alert" })).toBeNull();
  });
  it("leaves no older notice above the answer when it is checked back at its place", async () => {
    const at = await late([workspace([]), workspace([checklist()])]);
    await tab(3);
    await at.fail();
    await tab(1);
    expect(document.querySelectorAll(".composer-not-sent")).toHaveLength(1);
    await at.check();
    expect(notice()).toBe("");
    expect(failure()).toBeNull();
    expect(button()).toBeDisabled();
  });
  it("is still there after another tab, and a refused second one does not say that nobody was told", async () => {
    const at = await page("en", LOST);
    await at.press();
    await tab(3);
    expectFailure(ALERT_NOT_CONFIRMED);
    await tab(1);
    expect(plain(failure().textContent)).toBe(plain(ALERT_NOT_CONFIRMED));
    at.answer({ code: "42501", message: "active membership required" });
    await at.press();
    expectFailure("This alert was not sent. An earlier one may have arrived.");
  });
  it("stays while something else is saved for another situation", async () => {
    const at = await page("en", LOST);
    await at.press();
    fireEvent.click(document.querySelectorAll(".member-support-choice")[2]);
    fireEvent.change(field(), { target: { value: "The guard is off" } });
    fireEvent.click(screen.getByRole("button", { name: "Save progress" }));
    await settle();
    expect(screen.getByText("Checklist progress saved.")).toBeInTheDocument();
    expectFailure(`Disciplinary meeting ${ALERT_NOT_CONFIRMED}`);
    expect(screen.getByRole("button", { name: "Check my alert" })).toBeEnabled();
  });
  it("ends with any reading that shows the alert open", async () => {
    const at = await page("en", LOST, [workspace([]), workspace([checklist()])]);
    await at.press();
    fireEvent.click(document.querySelectorAll(".member-support-choice")[2]);
    fireEvent.change(field(), { target: { value: "The guard is off" } });
    fireEvent.click(screen.getByRole("button", { name: "Save progress" }));
    await settle();
    expect(failure()).toBeNull();
    fireEvent.click(document.querySelectorAll(".member-support-choice")[0]);
    expect(button()).toHaveTextContent("Committee member alerted");
  });
  it("keeps the warning when another save reloads an alert that notified nobody", async () => {
    const at = await page("en", LOST, [workspace([]), workspace([checklist({ stewardsNotified: 0 })])]);
    await at.press();
    fireEvent.click(document.querySelectorAll(".member-support-choice")[2]);
    fireEvent.change(field(), { target: { value: "The guard is off" } });
    fireEvent.click(screen.getByRole("button", { name: "Save progress" }));
    await settle();
    expect(screen.getByText("Checklist progress saved.")).toBeInTheDocument();
    expectFailure(`Disciplinary meeting ${ALERT_NOT_CONFIRMED}`);
    expect(screen.getByRole("button", { name: "Check my alert" })).toBeEnabled();
    await at.check();
    expect(failure()).toBeNull();
    expect(document.querySelectorAll(".member-support-choice")[2]).toHaveAttribute("aria-pressed", "true");
    expect(document.querySelector('[data-alert-reach="unreached"]')).toHaveAttribute("role", "alert");
    expect(document.querySelector('[data-alert-reach="unreached"]')).toHaveTextContent("Disciplinary meeting");
  });
  it.each([
    ["did not arrive", workspace([]), `Disciplinary meeting: ${ALERT_NOT_ARRIVED}`],
    ["arrived", workspace([checklist()]), "Disciplinary meeting: Urgent committee member alert sent."],
    ["told nobody", workspace([checklist({ stewardsNotified: 0 })]), "Disciplinary meeting: No committee member could be notified. Your checklist and notes are saved, but nobody was told about this alert."],
  ])("tells the answer on the desk when the member leaves the tab during a check and it %s", async (_case, read, words) => {
    const pending = Promise.withResolvers();
    const at = await page("en", LOST, [workspace([]), pending.promise]);
    await at.press();
    fireEvent.click(screen.getByRole("button", { name: "Check my alert" }));
    await tab(3);
    await act(async () => { pending.resolve(read); });
    await settle();
    expect(failure()).toBeNull();
    expect(notice()).toBe(words);
  });
  it.each([
    ["on the panel", false],
    ["on another tab", true],
  ])("keeps the check answer when the stalled alert later fails (%s)", async (_place, leaveTab) => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], shouldAdvanceTime: true });
    try {
      const at = await late([workspace([]), workspace([])]);
      await act(async () => { vi.advanceTimersByTime(15_500); });
      await settle();
      if (leaveTab) await tab(3);
      await at.check();
      if (leaveTab) expect(notice()).toBe(`Disciplinary meeting: ${ALERT_NOT_ARRIVED}`);
      else expectFailure(ALERT_NOT_ARRIVED);
      await at.fail();
      if (leaveTab) expect(notice()).toBe(`Disciplinary meeting: ${ALERT_NOT_ARRIVED}`);
      else expectFailure(ALERT_NOT_ARRIVED);
      expect(notice()).not.toContain("That change could not be saved.");
    } finally {
      vi.useRealTimers();
    }
  });
  it("replaces the unconfirmed warning when a definite refusal arrives after the 15-second clock", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], shouldAdvanceTime: true });
    try {
      const answer = Promise.withResolvers();
      const at = await page("en", answer.promise);
      await at.press();
      await act(async () => { vi.advanceTimersByTime(15_500); });
      await settle();
      expectFailure(ALERT_NOT_CONFIRMED);
      await act(async () => { answer.resolve({ code: "42501", message: "active membership required" }); });
      await settle();
      expectFailure("Your alert was not sent. No committee member has been told. You don’t have access to send it here.");
      expect(screen.queryByRole("button", { name: "Check my alert" })).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
  it("sends a member whose session ended to the sign-in", async () => {
    const at = await page("en", { code: "PGRST303", message: "JWT expired" });
    await at.press();
    expectFailure("Sign in again, then send it.");
  });
});

it("does not call a lost alert sent that told nobody and was resolved elsewhere", async () => {
  const at = await page("en", LOST, [workspace([]), workspace([checklist({ status: "resolved", resolvedAt: "2026-12-24T12:10:00Z", stewardsNotified: 0 })])]);
  await at.press();
  await at.check();
  expectFailure("No committee member could be notified.");
  expect(screen.queryByText("Urgent committee member alert sent.")).toBeNull();
});

describe("an earlier alert that reached nobody", () => {
  const unreached = checklist({ stewardsNotified: 0 });

  it("is not taken for the one whose answer was lost", async () => {
    const at = await page("en", LOST, [workspace([unreached])]);
    await at.press();
    await at.check();
    expectFailure(ALERT_NOT_ARRIVED);
  });

  it("gives way to a new one that arrived and reached nobody either", async () => {
    const at = await page("en", LOST, [workspace([unreached]), workspace([{ ...unreached, attemptId: "d354fc9c-2bba-403e-9e48-4b61b7909fd3", alertedAt: "2026-12-24T12:05:00Z" }])]);
    await at.press();
    await at.check();
    expect(failure()).toBeNull();
    expect(document.querySelector('[data-alert-reach="unreached"]')).toHaveAttribute("role", "alert");
    expect(screen.queryByText("Urgent committee member alert sent.")).toBeNull();
  });
});
