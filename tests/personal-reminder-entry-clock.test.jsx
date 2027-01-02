import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PersonalReminders } from "../src/features/personalReminders/PersonalReminders.jsx";
import { inNoOrganization } from "../src/lib/actionTrail.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { GroupTimeZonesProvider, useGroupTimeZonesState, zonePlaceLabel } from "../src/lib/groupTimeZones.js";
import { announceChapterSetupChanged } from "../src/lib/onboardingGuide.js";
import { t } from "../src/lib/i18n.js";
import { createSessionBoundWriter } from "../src/lib/sessionBoundWriter.js";
import { createSessionBoundDataClient } from "../src/lib/sessionBoundDataClient.js";
import { MessagesView } from "../src/views/MessagesView.jsx";
import { SettingsView } from "../src/views/SettingsView.jsx";
import { WorkloadView } from "../src/views/WorkloadView.jsx";

const tokyo = "Asia/Tokyo";
const west = "America/Los_Angeles";
const table = (personTimeZone) => ({
  released: true, personTimeZone, organization: { timeZone: "Europe/Berlin" },
  chapters: [{ chapterId: "open", timeZone: "America/Chicago" }],
  memberClock: { chapterId: "open", timeZone: "Pacific/Honolulu" },
});
const ok = (data) => ({ data, error: null });
function client(zones = table(tokyo)) {
  const api = {
    zones,
    check: vi.fn(async () => ok(api.zones)),
    save: vi.fn(async () => ok({ id: "saved" })),
    list: vi.fn(async () => ok({ items: [] })),
    rpc(name, args) {
      if (name === "get_group_time_zones") return api.check();
      if (name === "save_personal_reminder") return api.save(args);
      return api.list();
    },
  };
  return api;
}

function Shell({ api, lang = "en", userId = "a", organizationId = "org", chapterId = "open", surface, placed = true, clockActive = !placed || Boolean(organizationId) }) {
  const value = useGroupTimeZonesState({ reader: api, writer: api, userId, organizationId, chapterId });
  const personalReminders = <PersonalReminders key={userId} clockActive={clockActive} placed={placed} client={api} />;
  const data = { member: { id: userId, chapterId }, conversations: [], broadcasts: [], product: { spaces: [], documents: [] },
    workload: { entries: [], reminders: {} } };
  return <LanguageProvider lang={lang}><GroupTimeZonesProvider value={value}>
    {surface === "messages" ? <MessagesView desktop data={data} personalReminders={personalReminders} />
      : surface === "settings" ? <SettingsView data={data} lang={lang} onCalendarRotate={vi.fn()} loadCalendarFeedStatus={async () => false} personalReminders={personalReminders} />
      : surface === "workload" ? <WorkloadView data={data} personalReminders={personalReminders} />
      : personalReminders}
  </GroupTimeZonesProvider></LanguageProvider>;
}

const change = (node, value) => fireEvent.change(node, { target: { value } });
const fields = (lang = "en") => ({
  title: screen.getByLabelText(t(lang, "personalReminders.what")),
  note: screen.getByLabelText(t(lang, "personalReminders.note")),
  when: screen.getByLabelText(/^(When|Cuándo)/),
  repeat: screen.getByLabelText(t(lang, "personalReminders.repeat")),
  add: screen.getByRole("button", { name: t(lang, "personalReminders.add") }),
});
const refresh = async () => act(async () => { announceChapterSetupChanged(window); });
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2027-01-01T14:30Z")); });
afterEach(() => { cleanup(); vi.useRealTimers(); window.history.replaceState({}, "", "/"); });

describe.each(["en", "es"])("new personal reminders (%s)", (lang) => {
  it.each(["messages", "settings", "workload"])("saves the home clock through %s", async (surface) => {
    const api = client();
    window.history.replaceState({}, "", "/m/" + surface + (surface === "messages" ? "?filter=reminder" : "?tab=reminders"));
    render(<Shell api={api} lang={lang} surface={surface} />);
    await screen.findByText(zonePlaceLabel(tokyo, lang), { selector: ".prm__field small" });
    const f = fields(lang);
    expect(f.when).toHaveValue("2027-01-02T00:30");
    change(f.title, "Test");
    change(f.when, "2027-03-15T09:00");
    change(f.repeat, "weekly");
    fireEvent.click(f.add);
    expect(await screen.findByText(t(lang, "personalReminders.saved"))).toBeVisible();
    expect(api.save).toHaveBeenCalledExactlyOnceWith({
      p_id: null, p_title: "Test", p_note: "", p_remind_at: "2027-03-15T00:00:00.000Z",
      p_repeat: "weekly", p_time_zone: tokyo,
    });
  });

  it("keeps all edits during a late read, a failed refresh and a changed home clock", async () => {
    const api = client();
    const first = Promise.withResolvers();
    api.check.mockReturnValueOnce(first.promise);
    render(<Shell api={api} lang={lang} />);
    const f = fields(lang);
    change(f.title, "Test"); change(f.note, "Note"); change(f.repeat, "monthly");
    expect(f.when).toBeDisabled();
    fireEvent.click(f.add);
    expect(screen.getByRole("alert")).toHaveTextContent(lang === "en" ? "Your group's time zone" : "La zona horaria de tu grupo");
    await act(async () => first.resolve(ok(api.zones)));
    expect(f.when).toHaveValue("2027-01-02T00:30");
    change(f.when, "2027-03-15T09:00");
    api.check.mockRejectedValueOnce(new Error("offline"));
    await refresh();
    expect(f.when).toBeDisabled();
    expect(f.add).toHaveAttribute("aria-disabled", "true");
    api.zones = table(west);
    await refresh();
    expect(f.when).toHaveValue("2027-03-15T09:00");
    fireEvent.click(f.add);
    expect(screen.getByRole("alert")).toHaveTextContent(lang === "en" ? "time zone changed" : "Cambió la zona horaria");
    expect(api.save).not.toHaveBeenCalled();
    fireEvent.click(f.add);
    await waitFor(() => expect(api.save).toHaveBeenCalledExactlyOnceWith({
      p_id: null, p_title: "Test", p_note: "Note", p_remind_at: "2027-03-15T16:00:00.000Z",
      p_repeat: "monthly", p_time_zone: west,
    }));
  });

  it("refuses a typed gap and takes the second fold in the confirmed held clock", async () => {
    const api = client({ released: false });
    render(<Shell api={api} lang={lang} />);
    await screen.findByText(/New York/);
    const f = fields(lang);
    change(f.title, "Test"); change(f.when, "2027-03-14T02:30");
    fireEvent.click(f.add);
    expect(screen.getByRole("alert")).toHaveTextContent(lang === "en" ? "That time does not exist" : "Esa hora no existe");
    expect(api.save).not.toHaveBeenCalled();
    change(f.when, "2027-11-07T01:30"); fireEvent.click(f.add);
    await waitFor(() => expect(api.save).toHaveBeenCalledWith(expect.objectContaining({
      p_remind_at: "2027-11-07T06:30:00.000Z", p_time_zone: "America/New_York",
    })));
  });
});

it.each([
  ["inactive", { released: false }, null],
  ["missing", table(undefined), "org"],
  ["invalid", table("Invalid/Region"), "org"],
  ["offset", table("Etc/GMT+5"), "org"],
  ["malformed", { released: true }, "org"],
])("never saves the provider display fallback when %s", async (_label, zones, organizationId) => {
  const api = client(zones);
  render(<Shell api={api} organizationId={organizationId} />);
  await screen.findByText("No reminders yet.");
  const f = fields();
  change(f.title, "Test");
  expect(f.when).toBeDisabled();
  expect(f.add).toHaveAccessibleDescription("Your group's time zone is not available yet.");
  fireEvent.submit(f.title.form);
  expect(api.save).not.toHaveBeenCalled();
});

it("lets a person in no organization add a reminder on the starting zone, with no group read", async () => {
  const api = client();
  render(<Shell api={api} organizationId={null} placed={false} />);
  await screen.findByText(/New York/);
  const f = fields();
  change(f.title, "Test"); change(f.when, "2027-01-15T09:00");
  fireEvent.click(f.add);
  await waitFor(() => expect(api.save).toHaveBeenCalledWith(expect.objectContaining({
    p_remind_at: "2027-01-15T14:00:00.000Z", p_time_zone: "America/New_York",
  })));
  expect(api.check).not.toHaveBeenCalled();
});

// App.jsx passes `placed` from the membership read: still true after that read
// failed, when the shell has no organization and its clock is only a fallback.
it.each(["en", "es"])("never saves the starting zone after a failed membership read, and takes the group's once it is read (%s)", async (lang) => {
  const api = client();
  const page = (data) => <Shell api={api} lang={lang} organizationId={data.member.organizationId} clockActive placed={!inNoOrganization(data)} />;
  const view = render(page({ member: { organizationId: null }, membershipUnknown: true }));
  const f = fields(lang);
  change(f.title, "Test");
  expect(f.when).toBeDisabled();
  expect(f.when).toHaveValue("");
  expect(f.add).toHaveAccessibleDescription(t(lang, "workload.clockUnavailable"));
  expect(document.body).not.toHaveTextContent(/New York|Nueva York/);
  fireEvent.submit(f.title.form);
  expect(api.save).not.toHaveBeenCalled();
  view.rerender(page({ member: { organizationId: "org" }, membershipUnknown: false }));
  await screen.findByText(zonePlaceLabel(tokyo, lang), { selector: ".prm__field small" });
  expect(f.title).toHaveValue("Test");
  change(f.when, "2027-03-15T09:00");
  fireEvent.click(f.add);
  await waitFor(() => expect(api.save).toHaveBeenCalledWith(expect.objectContaining({ p_remind_at: "2027-03-15T00:00:00.000Z", p_time_zone: tokyo })));
});

it.each([["en", "Jan 16, 2027, 9:00 AM GMT+9"], ["es", "16 ene 2027, 9:00 a. m. GMT+9"]])("lists each reminder on the home clock (%s)", async (lang, shown) => {
  const api = client();
  api.list.mockResolvedValue(ok({ items: [{ id: "r", title: "Call", note: "", remindAt: "2027-01-16T00:00:00Z", repeat: "none" }] }));
  render(<Shell api={api} lang={lang} />);
  const plain = (value) => value.replace(/[\u202f\u00a0]/gu, " ");
  await waitFor(() => expect(plain(document.querySelector(".prm__when").textContent)).toBe(shown));
});

it("does not submit the retained table while setup refreshes or replace a typed time on chapter change", async () => {
  const api = client();
  const view = render(<Shell api={api} />);
  await screen.findByText(/Tokyo/);
  const f = fields();
  change(f.title, "Test"); change(f.when, "2027-03-15T09:00");
  const stale = Promise.withResolvers();
  api.check.mockReturnValueOnce(stale.promise);
  await refresh();
  api.zones = table(west);
  fireEvent.click(f.add);
  expect(await screen.findByRole("alert")).toHaveTextContent("couldn’t confirm your group");
  expect(api.save).not.toHaveBeenCalled();
  api.zones = table(tokyo);
  view.rerender(<Shell api={api} chapterId="elsewhere" />);
  await screen.findByText(/Tokyo/);
  await act(async () => stale.resolve(ok(table(west))));
  expect(f.when).toHaveValue("2027-03-15T09:00");
  fireEvent.click(f.add);
  await waitFor(() => expect(api.save).toHaveBeenCalledWith(expect.objectContaining({ p_time_zone: tokyo })));
});

it.each(["check", "save"])("retires a late %s on an A to B to A account change", async (step) => {
  const api = client();
  const view = render(<Shell api={api} />);
  await screen.findByText(/Tokyo/);
  const old = Promise.withResolvers();
  api[step].mockReturnValueOnce(old.promise);
  const f = fields();
  change(f.title, "Previous draft"); fireEvent.click(f.add);
  await waitFor(() => expect(api[step]).toHaveBeenCalledTimes(step === "check" ? 2 : 1));
  const other = client(table(west));
  view.rerender(<Shell api={other} userId="b" />);
  await screen.findByText(/Los Angeles/);
  expect(fields().title).toHaveValue("");
  view.rerender(<Shell api={api} />);
  await screen.findByText(/Tokyo/);
  change(fields().title, "Fresh draft");
  await act(async () => old.resolve(ok(step === "check" ? api.zones : { id: "old" })));
  expect(api.save).toHaveBeenCalledTimes(step === "check" ? 0 : 1);
  expect(api.list).toHaveBeenCalledTimes(2);
  expect(other.save).not.toHaveBeenCalled();
  expect(fields().title).toHaveValue("Fresh draft");
  expect(screen.queryByText("Reminder saved.")).toBeNull();
  expect(fields().add).not.toHaveAttribute("aria-disabled");
});

it.each(["check", "save"])("does not lose an edit made during the %s", async (step) => {
  const api = client();
  render(<Shell api={api} />);
  await screen.findByText(/Tokyo/);
  const pending = Promise.withResolvers();
  api[step].mockReturnValueOnce(pending.promise);
  const f = fields();
  change(f.title, "Before"); fireEvent.click(f.add);
  await waitFor(() => expect(api[step]).toHaveBeenCalledTimes(step === "check" ? 2 : 1));
  change(f.note, "After");
  await act(async () => pending.resolve(ok(step === "check" ? api.zones : { id: "old" })));
  expect(api.save).toHaveBeenCalledTimes(step === "check" ? 0 : 1);
  expect(f.note).toHaveValue("After");
  expect(f.title).toHaveValue("Before");
  if (step === "check") expect(screen.getByRole("alert")).toHaveTextContent("changed before it was saved");
});

it.each([true, false])("rechecks the composing account between zone confirmation and save (same person: %s)", async (same) => {
  let session = { user: { id: "a" }, access_token: "first" };
  const sharedClient = { auth: { getSession: async () => ok({ session }) } };
  const rpc = client();
  const captured = [];
  const writer = createSessionBoundWriter({ session, sharedClient, createSessionClient: (current) => ({
    rpc(name, args) {
      if (name === "save_personal_reminder") captured.push(current.user.id);
      return rpc.rpc(name, args);
    },
  }) });
  const bound = createSessionBoundDataClient(writer, sharedClient);
  render(<Shell api={bound} />);
  await screen.findByText(/Tokyo/);
  const f = fields();
  change(f.title, "Test");
  const pending = Promise.withResolvers();
  rpc.check.mockReturnValueOnce(pending.promise);
  fireEvent.click(f.add);
  await waitFor(() => expect(rpc.check).toHaveBeenCalledTimes(2));
  session = { user: { id: same ? "a" : "b" }, access_token: "second" };
  await act(async () => pending.resolve(ok(rpc.zones)));
  expect(captured).toEqual(same ? ["a"] : []);
  if (same) expect(screen.getByText("Reminder saved.")).toBeVisible();
  else {
    expect(f.title).toHaveValue("Test");
    expect(screen.getByRole("alert")).toHaveTextContent("Verify your sign-in");
  }
});
