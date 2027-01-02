import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useKeeper, KeptDraftsProvider } from "../src/lib/keptDrafts.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { MemberSupportView } from "../src/views/MemberSupportView.jsx";
import { absent, checkAttempt, denied, first, second, offline, fixture, mfa, missing, organization, reader, receipt, wire } from "./helpers/emergencyResolveFixture";
import { scenarios } from "./helpers/emergencyResolveScenarios";

vi.mock("../src/lib/sensitiveContentApi.js", async (original) => ({
  ...await original(), sensitiveContentRpc: (client, name, args) => client.rpc(name, args),
}));

function Drafts({ children }) {
  return <KeptDraftsProvider keeper={useKeeper(reader)}>{children}</KeptDraftsProvider>;
}

async function open(_entry, client) {
  const page = () => <LanguageProvider lang={client.spanish ? "es" : "en"}><Drafts><MemberSupportView refreshKey={client.refreshKey} client={client} actor={{
    userId: reader, selectedOrganizationId: organization, chapterId: "chapter-1", membershipStatus: "active",
    selectedHat: client.memberOnly ? "member" : "steward", chapterRoles: ["steward"], mfaSatisfied: true,
  }} /></Drafts></LanguageProvider>;
  const view = render(page());
  await act(async () => {});
  const button = (name) => screen.queryByRole("button", { name: name });
  return {
    text: () => document.body.textContent ?? "",
    shown: (words) => Boolean(screen.queryAllByText(words).length || screen.queryAllByDisplayValue(words).length),
    holds: (words) => [...document.querySelectorAll("textarea")].some((field) => field.value === words),
    edit: async (text) => { await act(async () => {
      fireEvent.change(screen.getByDisplayValue("Meeting in the front office"), { target: { value: text } });
    }); },
    enabled: (name) => Boolean(button(name)?.matches(":enabled") && button(name).getAttribute("aria-disabled") !== "true"),
    press: async (name) => { await act(async () => { fireEvent.click(screen.getByRole("button", { name: name })); }); },
    changeHat: async () => { await act(async () => { view.rerender(page()); }); },
    reread: async () => { client.refreshKey = (client.refreshKey ?? 0) + 1; await act(async () => { view.rerender(page()); }); },
    settle: async (release) => { await act(async () => { release(); }); },
  };
}

describe.each(["own", "leading", "short"])("Resolve the alert on screen: web %s", (entry) => {
  const check = scenarios(open, entry);
  it("a stale refresh after a changed refusal cannot re-arm A", check.staleRead);
  if (entry === "own") describe.each(["en", "es"])("newerKept %s", (lang) => {
    it("shows both texts when the server stored both", () => check.bothStored(lang));
    it("says the same after Check my alert when that answer was lost (#16718)", () => check.bothStored(lang, true));
    it("keeps the draft and reports who was notified", () => check.kept(lang, 1));
    it("never calls a zero-reach draft saved", () => check.kept(lang, 0));
    it("never confirms a replay or loses the later edit", () => check.kept(lang, 0, true));
  });
  if (entry === "own") it("newerKept replay waits for an explicit send and only B can resolve", check.deliberateRetry);
  if (entry === "own") it("does not accept a replayed send as a save of later edits", check.sendReplay);
  it("refuses a receipt for a different attempt and leaves B for review", check.mismatched);
  it("announces a changed alert in Spanish", async () => {
    await check.spanish();
    expect(screen.getByText(/^La alerta cambió/).closest('[role="alert"],[role="status"]')).toBeTruthy();
  });
  if (entry === "short") {
    it("a late answer about A says that the alert changed and keeps B open", () => check.overtaken());
    it("so does an A that got no answer", () => check.overtaken(offline));
    it("and an A answered after the page with B could not be read again", () => check.overtaken(undefined, true));
    it("a press on A that closed B on today's database does not leave B open on the page", check.overtakenClosed);
    it("the first slow workspace cannot put A back after the changed-alert refresh", check.lateWorkspace);
  }
  it("sends the displayed revision even if the checklist was reused before pressing", check.transport);
  it("refreshes a changed attempt without closing B until a fresh press", check.changed);
  it("retries A with one key but gives same-time B a new key", check.retry);
  it("sends the checklist-only Resolve when the database names no alerts", check.legacy);
  it("never downgrades after PGRST202", () => check.unknown(missing));
  it("never downgrades after a bare 404", () => check.unknown(absent));
  if (entry !== "own") it("ignores a late Steward refusal after switching to Member", check.scope);
  it("never auto-resolves B on the existing already-resolved refresh", check.control);
  it("rejects a replay of confirmed A despite later edits", check.replay);
  if (entry === "short") {
    it("ignores delayed B after denial until authorized recovery", () => check.late(denied));
    it("ignores delayed B after MFA until authorized recovery", () => check.late(mfa));
    it("hides same-ID words after access refusal", () => check.refused(denied));
    it("hides same-ID words when MFA is required", () => check.refused(mfa));
  }
  it("recovers same-time B after confirmed A and a failed workspace read", check.recovery);
});

it("own press starts on A and cannot finish on B; the draft stays in its editor", async () => {
  const transport = fixture("own");
  const view = await open("own", transport);
  const editor = screen.getByDisplayValue(first);
  const draft = "Call my other number";
  await view.edit(draft);
  let release;
  transport.fullGate = new Promise((done) => { release = done; });
  transport.refreshKey = 1;
  await view.changeHat(); // rerender with the notification refresh, same actor
  const action = "Mark alert resolved";
  const held = screen.getByRole("button", { name: action });
  fireEvent.pointerDown(held);
  fireEvent.mouseDown(held);
  transport.revision = wire.b; // same checklist, clock and saved text
  transport.answer = async () => receipt(wire.b);
  await view.settle(release);
  expect(screen.getByDisplayValue(draft)).toBe(editor);
  fireEvent.pointerUp(held);
  fireEvent.mouseUp(held);
  await act(async () => { fireEvent.click(held); });
  expect(transport.calls).toEqual([]);
  expect(held.isConnected).toBe(false);
  await view.press(action);
  expect(transport.calls).toHaveLength(1);
  checkAttempt(transport.calls[0], wire.b);
  expect(transport.sends).toHaveLength(0);
  expect(screen.getByDisplayValue(draft)).toBe(editor);
});

it.each([false, true])("keeps a draft and announces the changed alert even if the first refresh fails (%s)", async (offlineFirst) => {
  const t = fixture("own");
  const view = await open("own", t);
  const draft = "Ask for the afternoon shift";
  await view.edit(draft);
  fireEvent.click(screen.getAllByRole("checkbox")[1]);
  t.reopen();
  if (offlineFirst) t.unavailable = offline;
  await view.press("Mark alert resolved");
  const notice = screen.getByText("The alert changed. Review the latest alert before resolving it.");
  expect(notice.closest('[role="alert"],[role="status"]')).toBeTruthy();
  if (offlineFirst) {
    expect(view.enabled("Mark alert resolved")).toBe(false);
    t.unavailable = null;
    await view.press("Try again");
  }
  expect(view.shown(second)).toBe(true);
  expect(view.shown(draft)).toBe(true);
  await view.press("Go on with what I typed");
  expect(screen.getByDisplayValue(draft)).toBeInTheDocument();
  expect(screen.getAllByRole("checkbox")[1]).toBeChecked();
  expect(t.calls).toHaveLength(1);
  expect(t.sends).toHaveLength(0);
  t.answer = async () => receipt(wire.b);
  await view.press("Mark alert resolved");
  checkAttempt(t.calls[1], wire.b);
});

it.each(["own", "leading"])("%s: an answer about A that comes after B took its place is told, and the page is read again", async (entry) => {
  const t = fixture(entry);
  const view = await open(entry, t);
  let answer;
  t.answer = () => new Promise((done) => { answer = () => done(receipt(wire.a, true)); });
  const action = entry === "own" ? "Mark alert resolved" : "Resolve alert";
  await view.press(action);
  t.reopen();
  t.refreshKey = 1;
  await view.changeHat(); // the notice of B refreshes the page
  expect(view.shown(second)).toBe(true);
  const reads = t.hats.length;
  await view.settle(answer);
  const told = screen.getByText("The alert changed. Review the latest alert before resolving it.");
  expect(told.closest('[role="alert"],[role="status"]')).toBeTruthy();
  expect(t.hats.length).toBeGreaterThan(reads);
  expect(screen.queryByText(/^Emergency alert resolved|^Alert for Alex Member resolved/)).toBeNull();
  expect(view.enabled(action)).toBe(true);
  expect(t.calls).toHaveLength(1);
});
