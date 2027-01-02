// REQ-UG-TIME-ZONES-PER-GROUP-20261122 (#9446): the website forms that
// still read a typed time on the browser's clock. Each reads it on the clock of
// the group it is for, names that clock, reads it back on the same one, and
// sends nothing while the clock is not known. While group zones are held that
// clock is Eastern. Vitest runs with the browser in UTC.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReminderTimePicker } from "../src/components/ReminderTimePicker.jsx";
import { ConnectedAutomationPages } from "../src/features/automation/ConnectedAutomationPages.jsx";
import { LearningPublicationPanel } from "../src/features/learningContent/LearningPublicationPanel.jsx";
import { normalizeLearningItem } from "../src/features/learningContent/model.js";
import { GroupTimeZonesProvider } from "../src/lib/groupTimeZones.js";
import { t } from "../src/lib/i18n.js";
import { learningContentCopy } from "../src/lib/i18n/learningContent.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { ProductHubView } from "../src/views/ProductHubView.jsx";

const zones = {
  released: true, organization: { timeZone: "Europe/Berlin" }, units: [], personTimeZone: "Asia/Tokyo",
  chapters: [{ chapterId: "west", timeZone: "America/Los_Angeles" }],
};
const RELEASED = { zones, ready: true };
const HELD = { zones: { released: false }, ready: true };
const UNKNOWN = { zones, ready: false };
const inClock = (lang, clock, children) => <LanguageProvider lang={lang}><GroupTimeZonesProvider value={clock}>{children}</GroupTimeZonesProvider></LanguageProvider>;
const LANGUAGES = ["en", "es"];
const UNAVAILABLE = { en: /time zone is not available yet/, es: /todavía no está disponible/ };

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-03-10T17:00:00Z") }); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("a reminder on a message", () => {
  const when = (lang) => screen.getByLabelText(t(lang, "inbox.remindPicker.when"));
  const confirm = (lang) => fireEvent.click(screen.getByRole("button", { name: t(lang, "inbox.remindPicker.confirm") }));

  it.each(LANGUAGES.flatMap((lang) => [[lang, "held", HELD, "2027-03-12T14:00:00.000Z", /EST|GMT-5/], [lang, "released", RELEASED, "2027-03-12T00:00:00.000Z", /GMT\+9/]]))(
    "is typed on the person's clock (%s, %s)", (lang, _, clock, sent, label) => {
      const onConfirm = vi.fn();
      render(inClock(lang, clock, <ReminderTimePicker onConfirm={onConfirm} onCancel={vi.fn()} />));
      fireEvent.change(when(lang), { target: { value: "2027-03-12T09:00" } });
      expect(document.querySelector(".reminder-picker__summary")).toHaveTextContent(label);
      confirm(lang);
      expect(onConfirm).toHaveBeenCalledExactlyOnceWith(sent);
    });

  it("keeps the moment when the clock moves, and refuses an hour it skips", () => {
    const onConfirm = vi.fn();
    const page = (clock) => inClock("en", clock, <ReminderTimePicker onConfirm={onConfirm} onCancel={vi.fn()} />);
    const view = render(page(HELD));
    fireEvent.change(when("en"), { target: { value: "2027-03-12T09:00" } });
    view.rerender(page(RELEASED));
    expect(when("en")).toHaveValue("2027-03-12T23:00");
    view.rerender(page(HELD));
    fireEvent.change(when("en"), { target: { value: "2027-03-14T02:30" } });
    expect(screen.getByRole("alert")).toHaveTextContent("That time does not exist in this time zone");
    confirm("en");
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it.each(LANGUAGES)("says why nothing can be set while the clock is not known (%s)", (lang) => {
    const onConfirm = vi.fn();
    render(inClock(lang, UNKNOWN, <ReminderTimePicker onConfirm={onConfirm} onCancel={vi.fn()} />));
    fireEvent.click(screen.getByRole("button", { name: t(lang, "inbox.remindPicker.tomorrow") }));
    confirm(lang);
    expect(screen.getByRole("alert")).toHaveTextContent(UNAVAILABLE[lang]);
    expect(onConfirm).not.toHaveBeenCalled();
  });
});

describe("the chapter hub", () => {
  const thread = { id: "thread-1", space_id: "space-1", title: "Overtime", kind: "topic", posts: [], created_at: "2027-03-01T12:00:00Z", updated_at: "2027-03-01T12:00:00Z" };
  const data = {
    member: { id: "user-1", initials: "SA", fullName: "Steward A", chapterId: "west" }, roles: ["steward"], conversations: [], broadcasts: [],
    product: {
      spaces: [{ id: "space-1", name: "Workplace issues", description: "", visibility: "chapter", threads: [thread] }],
      documents: [], intake: [], handshakes: [], governance: [], partnerOrgs: [],
      records: [{ id: "record-1", record_type: "minutes", title: "Minutes", body: "Votes.", occurred_at: "2027-03-02T18:30:42.123456+00:00" }],
    },
  };

  it.each(LANGUAGES.flatMap((lang) => [[lang, "held", HELD, "2027-03-02T13:30", "2027-03-02T21:00:00.000Z"], [lang, "released", RELEASED, "2027-03-02T10:30", "2027-03-03T00:00:00.000Z"]]))(
    "reads a record's time on the chapter's clock, and sends back an untouched one as stored (%s, %s)", async (lang, _, clock, shown, sent) => {
      const onUpdateRecord = vi.fn().mockResolvedValue({});
      const page = () => {
        render(inClock(lang, clock, <ProductHubView data={data} onUpdateRecord={onUpdateRecord} />));
        fireEvent.click(screen.getByRole("button", { name: t(lang, "hub.record.title") }));
        fireEvent.click(screen.getByRole("button", { name: t(lang, "hub.edit") }));
        return screen.getByLabelText(t(lang, "hub.date"));
      };
      const save = () => fireEvent.click(screen.getByRole("button", { name: t(lang, "hub.save") }));
      expect(page()).toHaveValue(shown);
      save();
      await waitFor(() => expect(onUpdateRecord).toHaveBeenCalledOnce());
      expect(onUpdateRecord.mock.lastCall[1].occurredAt).toBe("2027-03-02T18:30:42.123456+00:00");
      cleanup();
      fireEvent.change(page(), { target: { value: "2027-03-02T16:00" } });
      save();
      await waitFor(() => expect(onUpdateRecord).toHaveBeenCalledTimes(2));
      expect(onUpdateRecord.mock.lastCall[1].occurredAt).toBe(sent);
    });

  // Without a clock the form says why it waits. A time somebody typed holds the
  // save; a stored time nobody touched goes back as stored, so other words are saved.
  const KEPT = { en: "The saved time stays as it is. You can change it once your group's time zone has loaded.",
    es: "La hora guardada se queda como está. Podrás cambiarla cuando se cargue la zona horaria de tu grupo." };
  it.each(LANGUAGES.flatMap((lang) => [[lang, "not read", UNKNOWN], [lang, "not readable", { zones: { released: false }, ready: true, readFailed: true }]]))(
    "says why a record waits for the clock, and still saves other words (%s, %s)", async (lang, _, clock) => {
      const onUpdateRecord = vi.fn().mockResolvedValue({});
      const onCreateRecord = vi.fn().mockResolvedValue({});
      const page = (value) => inClock(lang, value, <ProductHubView data={data} onUpdateRecord={onUpdateRecord} onCreateRecord={onCreateRecord} />);
      const press = (key) => fireEvent.click(screen.getByRole("button", { name: t(lang, key) }));
      const write = (key, value) => fireEvent.change(screen.getByLabelText(t(lang, key)), { target: { value } });
      const time = () => screen.getByLabelText(t(lang, "hub.date"));
      const view = render(page(clock));
      press("hub.record.title");
      press("hub.edit");
      expect(time()).toBeDisabled();
      expect(time()).toHaveAccessibleDescription(KEPT[lang]);
      expect(screen.getByText(KEPT[lang])).toBeVisible();
      write("hub.titleField", "Corrected minutes");
      press("hub.save");
      await waitFor(() => expect(onUpdateRecord).toHaveBeenCalledOnce());
      expect(onUpdateRecord.mock.lastCall[1]).toMatchObject({ title: "Corrected minutes", occurredAt: "2027-03-02T18:30:42.123456+00:00" });
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

      // A new record needs a time, and a typed one needs a clock.
      press("hub.newRecord");
      write("hub.titleField", "New minutes");
      write("hub.body", "Votes.");
      write("hub.date", "2027-03-02T16:00");
      expect(screen.getByText(UNAVAILABLE[lang])).toBeVisible();
      expect(time()).toHaveAccessibleDescription(UNAVAILABLE[lang]);
      expect(time().validationMessage).toMatch(UNAVAILABLE[lang]);
      press("hub.save");
      await act(async () => {});
      expect(onCreateRecord).not.toHaveBeenCalled();
      expect(screen.getByRole("dialog")).toBeVisible();
      // The clock arrives: the words are still there, and the time is typed again on it.
      view.rerender(page(HELD));
      expect(screen.getByLabelText(t(lang, "hub.titleField"))).toHaveValue("New minutes");
      expect(time()).toHaveValue("2027-03-02T16:00");
      expect(screen.queryByText(UNAVAILABLE[lang])).toBeNull();
      write("hub.date", "2027-03-02T16:01");
      press("hub.save");
      await waitFor(() => expect(onCreateRecord).toHaveBeenCalledOnce());
      expect(onCreateRecord.mock.lastCall[0].occurredAt).toBe("2027-03-02T21:01:00.000Z");
    });

  it.each(LANGUAGES.flatMap((lang) => [[lang, "held", HELD, "2027-03-11T14:00:00.000Z", "EST"], [lang, "released", RELEASED, "2027-03-11T17:00:00.000Z", "PST"], [lang, "unknown", UNKNOWN, null, null]]))(
    "reads /remind here on the chapter's clock and answers on it (%s, %s)", async (lang, _, clock, sent, label) => {
      const remindHere = vi.fn().mockResolvedValue({ id: "r-1" });
      const onNotice = vi.fn();
      render(inClock(lang, clock, <ProductHubView data={data} onSendPost={vi.fn()} onNotice={onNotice} onCreateSpace={vi.fn()} onCreateThread={vi.fn()}
        messagingApi={{ channelPostingRules: async () => ({ "space-1": { mode: "staff_only", refusal: null } }), remindHere }} />));
      await act(async () => { fireEvent.click(screen.getByRole("button", { name: /Overtime/ })); });
      const box = screen.getByRole("textbox");
      // Asked for help, it names the clock before anything is sent.
      fireEvent.change(box, { target: { value: "/remind help" } });
      await act(async () => { fireEvent.submit(box.closest("form")); });
      expect(screen.getByText(/\/remind here in 20m/)).toHaveTextContent(clock === UNKNOWN ? UNAVAILABLE[lang] : clock === HELD ? /New York/ : /Los Angeles/);
      fireEvent.change(box, { target: { value: "/remind here tomorrow 9am agenda" } });
      await act(async () => { fireEvent.submit(box.closest("form")); });
      if (sent) {
        expect(remindHere).toHaveBeenCalledExactlyOnceWith("space-1", sent, "agenda");
        expect(onNotice.mock.lastCall[0]).toContain("9:00");
        if (lang === "en") expect(onNotice.mock.lastCall[0]).toContain(label);
      } else {
        expect(remindHere).not.toHaveBeenCalled();
        expect(screen.getByText(UNAVAILABLE[lang])).toBeVisible();
      }
    });
});

describe("a learning item's dates", () => {
  const item = (fields) => ({ ...normalizeLearningItem({ id: "lesson", kind: "quote", locale: "en", locale_state: "reviewed", audience: "all", priority: 0, revision: 2,
    title: "Quote", body: "A quote.", rights_note: "Ours.", review_note: "Reviewed.", scope: "organization", organization_id: "org", starts_at: null, ends_at: null, status: "draft" }), ...fields });
  // 1 PM on November 18 in each place.
  it.each(LANGUAGES.flatMap((lang) => [
    [lang, "an organization's item, on the organization's clock", RELEASED, { scope: "organization" }, "2027-11-18T12:00:00.000Z", /Berlin/],
    [lang, "a chapter's item, on the chapter's", RELEASED, { scope: "chapter", chapter_id: "west" }, "2027-11-18T21:00:00.000Z", /Los Angeles/],
    [lang, "a platform item, on Eastern", RELEASED, { scope: "platform" }, "2027-11-18T18:00:00.000Z", /New York/],
    [lang, "any item while held, on Eastern", HELD, { scope: "chapter", chapter_id: "west" }, "2027-11-18T18:00:00.000Z", /New York/],
  ]))("are typed for %s: %s", async (lang, _, clock, fields, sent, place) => {
    const tr = learningContentCopy(lang);
    const api = { transition: vi.fn().mockResolvedValue({}) };
    render(inClock(lang, clock, <LearningPublicationPanel api={api} scope={{ locale: lang, chapterId: "west" }} item={item(fields)} dirty={false} tr={tr} onChanged={vi.fn()} />));
    const starts = screen.getByLabelText(tr("publish.startsAt"));
    expect(starts).toHaveAccessibleDescription(place);
    fireEvent.change(starts, { target: { value: "2027-11-18T13:00" } });
    fireEvent.click(screen.getByRole("button", { name: tr("publish.schedule") }));
    await waitFor(() => expect(api.transition).toHaveBeenCalledWith(expect.objectContaining({ startsAt: sent })));
  });

  it.each(LANGUAGES)("are read back on the clock they were typed on (%s)", (lang) => {
    const tr = learningContentCopy(lang);
    const shown = item({ scope: "chapter", chapter_id: "west", status: "scheduled", starts_at: "2027-11-18T21:00:00Z" });
    render(inClock(lang, RELEASED, <LearningPublicationPanel api={{}} scope={{ locale: lang, chapterId: "west" }} item={shown} dirty={false} tr={tr} />));
    expect(document.querySelector(".lc-publication__state")).toHaveTextContent(/1:00.*PST/);
  });

  it.each([["an hour the clock skips", RELEASED, "2027-03-14T02:30"], ["a clock that is not known", UNKNOWN, "2027-11-18T13:00"]])("are refused for %s", (_, clock, value) => {
    const tr = learningContentCopy("en");
    const api = { transition: vi.fn() };
    render(inClock("en", clock, <LearningPublicationPanel api={api} scope={{ locale: "en", chapterId: "west" }} item={item({ scope: "chapter", chapter_id: "west" })} dirty={false} tr={tr} />));
    fireEvent.change(screen.getByLabelText(tr("publish.startsAt")), { target: { value } });
    fireEvent.click(screen.getByRole("button", { name: tr("publish.schedule") }));
    // It says which of the two it is, not only that the time is wrong.
    expect(screen.getByLabelText(tr("publish.startsAt"))).toHaveAccessibleDescription(clock === UNKNOWN ? UNAVAILABLE.en : /does not exist in this time zone/);
    expect(api.transition).not.toHaveBeenCalled();
  });
});

describe("the automation run history", () => {
  const run = { id: "5090aaaa-0000-4000-8000-000000000001", definitionName: "Overdue tasks", status: "succeeded", startedAt: "2027-03-09T23:30:00Z", completedAt: "2027-03-09T23:30:00Z" };
  it.each(LANGUAGES.flatMap((lang) => [[lang, "held", HELD, "2027-03-09T14:00:00.000Z", /6:30.*EST/], [lang, "released", RELEASED, "2027-03-09T00:00:00.000Z", /8:30.*GMT\+9/]]))(
    "is filtered on the clock its runs are shown on (%s, %s)", async (lang, _, clock, from, label) => {
      const getRuns = vi.fn().mockResolvedValue({ ok: true, data: { rows: [run], total: 1, page: 1, pageSize: 6 } });
      const control = { organizationId: "org", capabilities: { schemaVersion: 2, triggers: [], actions: [], cadences: [] }, settings: { enabled: false, maxEffectsPerRun: 20 }, schedulerConfigured: true, definitions: [], runs: [] };
      window.history.replaceState({}, "", "/m/automations/history");
      const { WorkspacePages } = await import("../src/components/WorkspacePages.jsx");
      render(inClock(lang, clock, <WorkspacePages view="automations" hat="admin" location={window.location.href} menu={false} explainer={false}>
        <ConnectedAutomationPages session={{ userId: "admin", organizationId: "org", role: "admin", selectedHat: "admin", organizationRoles: ["admin"], mfaSatisfied: true }}
          api={{ load: vi.fn().mockResolvedValue({ state: "ready", control }), getRuns }} onNotice={vi.fn()} />
      </WorkspacePages>));
      const field = await screen.findByLabelText(t(lang, "automation.run.from"));
      expect(screen.getByRole("listitem")).toHaveTextContent(label);
      fireEvent.change(field, { target: { value: "2027-03-09T09:00" } });
      await waitFor(() => expect(getRuns).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ from })));
      expect(field).toHaveValue("2027-03-09T09:00");
      // An hour New York skips: the list says why and is not read as if the end were open.
      if (clock !== HELD) return;
      const asked = getRuns.mock.calls.length;
      fireEvent.change(field, { target: { value: "2027-03-14T02:30" } });
      expect(screen.getByRole("alert")).toHaveTextContent(t(lang, "inbox.scheduleTimeInvalid"));
      expect(screen.queryByRole("listitem")).toBeNull();
      expect(getRuns).toHaveBeenCalledTimes(asked);
      fireEvent.change(field, { target: { value: "2027-03-14T03:30" } });
      await waitFor(() => expect(getRuns).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ from: "2027-03-14T07:30:00.000Z" })));
      expect(screen.queryByRole("alert")).toBeNull();
    });
});
