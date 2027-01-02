import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemberContactLog, contactRefusalKey, zoneInputInstant, zoneLocalInput } from "../src/features/memberContacts/MemberContactLog.jsx";
import { loadMemberContacts, loadMemberWorkplaceIssues, logMemberContact } from "../src/features/memberContacts/api.js";
import { caseDeskPracticeApi, caseDeskPracticeWrites } from "../src/lib/caseDeskApi.js";
import { memberContactsCatalogue } from "../src/lib/i18n/memberContacts.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";

// The group clock, which a case below delivers late (#14787 follow-up).
const groupZone = vi.hoisted(() => ({ value: null }));
vi.mock("../src/lib/groupTimeZones.js", async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, usePersonTimeZone: () => groupZone.value ?? actual.usePersonTimeZone() };
});

// REQ-UG-STEWARD-MEMBER-CONTACT-LOG-20261218 (#14668).
const NOW = new Date("2026-12-19T14:30:00Z"); // 9:30 AM Eastern
const now = () => NOW;
const row = (overrides = {}) => ({
  id: "c1", chapterId: "ch-1", occurredAt: "2026-12-18T20:00:00Z", channel: "phone", purpose: "Schedule change",
  summary: "Called about the new rota", outcome: null, followUpAt: null, caseId: "case-1", caseReference: "GR-7",
  byYou: true, authorName: "Sam Steward", ...overrides,
});
function fakeApi(overrides = {}) {
  return {
    loadMemberContacts: vi.fn(async () => ({ canLog: true, contacts: [row()] })),
    logMemberContact: vi.fn(async () => ({ id: "c2" })),
    ...overrides,
  };
}
const renderLog = (api, lang = "en", props = {}) => render(
  <LanguageProvider lang={lang}><MemberContactLog api={api} memberId="member-1" caseId="case-1" caseReference="GR-7" now={now} {...props} /></LanguageProvider>,
);
const tr = (lang, key, vars) => t(lang, key, vars);
async function fill(lang = "en", { purpose = "Break room talk", note = "Talked about the overtime list" } = {}) {
  fireEvent.change(await screen.findByLabelText(tr(lang, "memberContacts.purpose")), { target: { value: purpose } });
  fireEvent.change(screen.getByLabelText(tr(lang, "memberContacts.note")), { target: { value: note } });
}
const press = (lang = "en") => fireEvent.click(screen.getByRole("button", { name: tr(lang, "memberContacts.save") }));

afterEach(() => { cleanup(); groupZone.value = null; });

describe("the contact log's time helpers", () => {
  it("starts in Eastern Time and reads a typed time in its zone", () => {
    expect(zoneLocalInput(NOW, "America/New_York")).toBe("2026-12-19T09:30");
    expect(zoneInputInstant("2026-12-19T09:30", "America/New_York").toISOString()).toBe("2026-12-19T14:30:00.000Z");
    expect(zoneInputInstant("2026-07-01T09:30", "America/New_York").toISOString()).toBe("2026-07-01T13:30:00.000Z");
    expect(zoneInputInstant("2026-12-19T09:30", "America/Los_Angeles").toISOString()).toBe("2026-12-19T17:30:00.000Z");
    expect(zoneInputInstant("", "America/New_York")).toBeNull();
  });

  it("names every server refusal in the steward's words", () => {
    expect(contactRefusalKey({ code: "42501", message: "Log member contact: contact subject is outside this chapter" })).toBe("memberContacts.refusedChapter");
    expect(contactRefusalKey({ code: "42501", message: "Log member contact: case is outside this chapter" })).toBe("memberContacts.refusedCase");
    expect(contactRefusalKey({ code: "42501", message: "Log member contact: contact access required" })).toBe("memberContacts.refusedScope");
    expect(contactRefusalKey({ code: "22023", message: "Log member contact: invalid contact log" })).toBe("memberContacts.refusedFields");
    expect(contactRefusalKey({ code: "42501", message: "Log member contact: workplace issue is outside this contact" })).toBe("memberContacts.refusedIssue");
    expect(contactRefusalKey({ code: "42501", hint: "shared-demo-practice-only" })).toBe("rpcError.sharedDemoPracticeOnly");
    expect(contactRefusalKey(new TypeError("Failed to fetch"))).toBeNull();
  });

  it("has every English key in Spanish", () => {
    expect(Object.keys(memberContactsCatalogue.es).sort()).toEqual(Object.keys(memberContactsCatalogue.en).sort());
  });
});

describe("the API", () => {
  it("reads one member's history and logs a member contact in the chapter Contact Log", async () => {
    const rpc = vi.fn(async (name) => ({ data: name === "list_member_contact_log" ? { canLog: true, contacts: [row()] } : { id: "c2" }, error: null }));
    expect(await loadMemberContacts({ rpc }, "member-1")).toEqual({ canLog: true, contacts: [row()] });
    expect(rpc).toHaveBeenLastCalledWith("list_member_contact_log", { p_member_id: "member-1" });
    await logMemberContact({ rpc }, { memberId: "member-1", occurredAt: "2026-12-19T14:00:00.000Z", channel: "phone", purpose: " Rota ", note: " Called ", caseId: "case-1" });
    expect(rpc).toHaveBeenLastCalledWith("save_chapter_contact_log", {
      p_contact_id: null, p_contact_kind: "member", p_channel: "phone", p_purpose: "Rota", p_summary: "Called", p_outcome: null,
      p_occurred_at: "2026-12-19T14:00:00.000Z", p_follow_up_at: null, p_subject_user_id: "member-1", p_case_id: "case-1", p_task_id: null, p_archive: false,
    });
    await logMemberContact({ rpc }, { memberId: "member-1", occurredAt: "2026-12-19T14:00:00.000Z", channel: "phone", purpose: "Rota", note: "Called", workplaceIssueId: "issue-1" });
    expect(rpc).toHaveBeenLastCalledWith("save_chapter_contact_log", expect.objectContaining({ p_workplace_issue_id: "issue-1", p_case_id: null }));
  });
});

describe("the API's failures", () => {
  it("keeps a refusal's code, hint and the server's words, and reads an odd answer as nothing", async () => {
    const refused = { rpc: vi.fn(async () => ({ data: null, error: { code: "42501", message: "contact subject is outside this chapter", hint: "h", details: "d" } })) };
    await expect(loadMemberContacts(refused, "member-1")).rejects.toMatchObject({ code: "42501", hint: "h", details: "d", message: "Member contacts: contact subject is outside this chapter" });
    await expect(logMemberContact(refused, { memberId: "m", occurredAt: "x", channel: "phone", purpose: "p", note: "n" }))
      .rejects.toMatchObject({ code: "42501", message: "Log member contact: contact subject is outside this chapter" });
    const bare = { rpc: vi.fn(async () => ({ data: null, error: {} })) };
    await expect(loadMemberContacts(bare, "member-1")).rejects.toMatchObject({ code: null, hint: null, details: null, message: "Member contacts: failed" });
    const odd = { rpc: vi.fn(async () => ({ data: { canLog: "yes", contacts: "none" }, error: null })) };
    expect(await loadMemberContacts(odd, "member-1")).toEqual({ canLog: false, contacts: [] });
    expect(await loadMemberContacts({ rpc: vi.fn(async () => ({ data: null, error: null })) }, "member-1")).toEqual({ canLog: false, contacts: [] });
  });
});

describe("the steward's contact log", () => {
  // #15752: the server sends no words for a case this reader cannot open.
  it.each([
    ["en", "Contact about an issue", "The text of this entry is not shown, because you cannot open the issue it is about."],
    ["es", "Contacto sobre un asunto", "El texto de esta entrada no se muestra, porque no puedes abrir el asunto al que se refiere."],
  ])("says why the words of a contact about a closed-off case are missing, beside an entry that has its words (%s)", async (lang, title, why) => {
    renderLog(fakeApi({ loadMemberContacts: async () => ({ canLog: false, contacts: [row(),
      row({ id: "c9", purpose: null, summary: null, textWithheld: true, caseId: null, caseReference: null })] }) }), lang);
    const [open, withheld] = await screen.findAllByRole("listitem");
    expect(within(open).getByText("Schedule change")).toBeInTheDocument();
    expect(within(open).getByText("Called about the new rota")).toBeInTheDocument();
    expect(within(open).queryByText(why)).toBeNull();
    expect(within(withheld).getByText(title)).toBeInTheDocument();
    expect(within(withheld).getByText(why)).toBeInTheDocument();
    expect(withheld).not.toHaveTextContent("GR-7");
  });

  it.each(["en", "es"])("lists the member's contacts in Eastern Time and logs a new one linked to the case (%s)", async (lang) => {
    const api = fakeApi();
    renderLog(api, lang);
    expect(await screen.findByText("Called about the new rota")).toBeInTheDocument();
    expect(within(screen.getByRole("list")).getByText(tr(lang, "memberContacts.linkedCase", { reference: "GR-7" }), { exact: false })).toBeInTheDocument();
    expect(screen.getByText(tr(lang, "memberContacts.audience"))).toBeInTheDocument();
    expect(screen.getByLabelText(tr(lang, "memberContacts.when"))).toHaveValue("2026-12-19T09:30");
    expect(screen.getByLabelText(tr(lang, "memberContacts.zone"))).toHaveValue("America/New_York");
    expect(screen.getByLabelText(tr(lang, "memberContacts.linkCase", { reference: "GR-7" }))).toBeChecked();
    await fill(lang);
    press(lang);
    await waitFor(() => expect(api.logMemberContact).toHaveBeenCalledWith({
      memberId: "member-1", occurredAt: "2026-12-19T14:30:00.000Z", channel: "phone", purpose: "Break room talk",
      note: "Talked about the overtime list", caseId: "case-1", workplaceIssueId: null,
    }));
    expect(await screen.findByText(tr(lang, "memberContacts.saved"))).toBeInTheDocument();
    expect(api.loadMemberContacts).toHaveBeenCalledTimes(2);
    expect(screen.getByLabelText(tr(lang, "memberContacts.note"))).toHaveValue("");
  });

  it("logs a contact without the case when the link is cleared, in another zone that keeps the moment", async () => {
    const api = fakeApi();
    renderLog(api);
    await fill();
    fireEvent.click(screen.getByLabelText("Link this log to issue GR-7"));
    // A new zone keeps the moment entered and shows it on that zone's clock.
    fireEvent.change(screen.getByLabelText("Time zone"), { target: { value: "America/Chicago" } });
    expect(screen.getByLabelText("Date and time")).toHaveValue("2026-12-19T08:30");
    fireEvent.change(screen.getByLabelText("Date and time"), { target: { value: "2026-12-19T07:00" } });
    press();
    await waitFor(() => expect(api.logMemberContact).toHaveBeenCalledWith(expect.objectContaining({ caseId: null, occurredAt: "2026-12-19T13:00:00.000Z" })));
  });

  it("says what is missing before sending, and refuses a future time", async () => {
    const api = fakeApi();
    renderLog(api);
    await screen.findByLabelText("What it was about");
    press();
    expect(await screen.findByText("Say in a few words what the contact was about.")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("What it was about"), { target: { value: "Rota" } });
    press();
    expect(await screen.findByText("Write a short note about the contact.")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Note"), { target: { value: "Called" } });
    fireEvent.change(screen.getByLabelText("Date and time"), { target: { value: "2026-12-20T09:30" } });
    press();
    expect(await screen.findByText("A contact cannot be dated in the future.")).toBeInTheDocument();
    expect(api.logMemberContact).not.toHaveBeenCalled();
  });

  it("keeps the note with Try again when a save is unconfirmed, and does not log it twice", async () => {
    const api = fakeApi({ logMemberContact: vi.fn().mockRejectedValueOnce(new TypeError("Failed to fetch")).mockResolvedValue({ id: "c2" }) });
    renderLog(api);
    await fill();
    press();
    expect(await screen.findByText(/We could not confirm the contact was logged/)).toBeInTheDocument();
    expect(screen.getByLabelText("Note")).toHaveValue("Talked about the overtime list");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Contact logged.")).toBeInTheDocument();
    expect(api.logMemberContact).toHaveBeenCalledTimes(2);
  });

  it.each(["en", "es"])("does not take an email of the same minute and words for a phone call that was not stored (%s)", async (lang) => {
    const email = row({ id: "c2", channel: "email", occurredAt: "2026-12-19T14:30:00Z", purpose: "Break room talk", summary: "Talked about the overtime list" });
    const api = fakeApi({ logMemberContact: vi.fn().mockRejectedValue(new TypeError("Failed to fetch")), loadMemberContacts: vi.fn(async () => ({ canLog: true, contacts: [email] })) });
    renderLog(api, lang);
    await fill(lang);
    press(lang);
    expect(await screen.findByText(tr(lang, "memberContacts.unconfirmed"))).toBeInTheDocument();
    expect(api.logMemberContact.mock.calls[0][0].channel).toBe("phone");
    expect(screen.getByLabelText(tr(lang, "memberContacts.note"))).toHaveValue("Talked about the overtime list");
  });

  // Follow-up list #16739: the database takes no key for this contact.
  describe.each(["en", "es"])("a contact that arrives after the page looked for it (%s)", (lang) => {
    const landed = row({ id: "c2", occurredAt: "2026-12-19T14:30:00Z", purpose: "Break room talk", summary: "Talked about the overtime list" });
    const lost = async () => {
      const contacts = [row()];
      const api = fakeApi({ logMemberContact: vi.fn().mockRejectedValue(new TypeError("Failed to fetch")), loadMemberContacts: vi.fn(async () => ({ canLog: true, contacts: [...contacts] })) });
      renderLog(api, lang);
      await fill(lang);
      press(lang);
      const again = await screen.findByRole("button", { name: tr(lang, "memberContacts.retrySave") });
      return { api, contacts, again };
    };

    it.each(["retrySave", "save"])("is found and not sent again by %s", async (button) => {
      const { api, contacts } = await lost();
      contacts.push(landed);
      fireEvent.click(screen.getByRole("button", { name: tr(lang, `memberContacts.${button}`) }));
      expect(await screen.findByText(tr(lang, "memberContacts.saved"))).toBeInTheDocument();
      expect(screen.getByLabelText(tr(lang, "memberContacts.note"))).toHaveValue("");
      expect(api.logMemberContact).toHaveBeenCalledTimes(1);
    });

    it("is not sent again while the list cannot be read", async () => {
      const { api, again } = await lost();
      api.loadMemberContacts.mockRejectedValue(new TypeError("Failed to fetch"));
      fireEvent.click(again);
      expect(await screen.findByText(tr(lang, "memberContacts.uncheckable"))).toBeInTheDocument();
      expect(api.logMemberContact).toHaveBeenCalledTimes(1);
    });

    it("does not stand in for another contact", async () => {
      const { api, contacts } = await lost();
      contacts.push(landed);
      fireEvent.change(screen.getByLabelText(tr(lang, "memberContacts.method")), { target: { value: "email" } });
      press(lang);
      await waitFor(() => expect(api.logMemberContact).toHaveBeenCalledTimes(2));
      expect(api.logMemberContact.mock.calls[1][0].channel).toBe("email");
    });
  });

  it("offers Check again, never Try again, when the confirming read also fails, and finds the logged contact", async () => {
    const landed = row({ id: "c2", occurredAt: "2026-12-19T14:30:00Z", purpose: "Break room talk", summary: "Talked about the overtime list", byYou: true });
    const api = fakeApi({
      logMemberContact: vi.fn().mockRejectedValue(new TypeError("Failed to fetch")),
      loadMemberContacts: vi.fn()
        .mockResolvedValueOnce({ canLog: true, contacts: [row()] })
        .mockRejectedValueOnce(new TypeError("Failed to fetch"))
        .mockResolvedValue({ canLog: true, contacts: [landed, row()] }),
    });
    renderLog(api);
    await fill();
    press();
    expect(await screen.findByText(/the list could not be checked/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(screen.getByLabelText("Note")).toHaveValue("Talked about the overtime list");
    fireEvent.click(screen.getByRole("button", { name: "Check again" }));
    expect(await screen.findByText("Contact logged.")).toBeInTheDocument();
    expect(screen.getByLabelText("Note")).toHaveValue("");
    expect(api.logMemberContact).toHaveBeenCalledTimes(1);
  });

  it("says Check again in Spanish and then offers Try again when the contact is not there", async () => {
    const api = fakeApi({
      logMemberContact: vi.fn().mockRejectedValue(new TypeError("Failed to fetch")),
      loadMemberContacts: vi.fn()
        .mockResolvedValueOnce({ canLog: true, contacts: [row()] })
        .mockRejectedValueOnce(new TypeError("Failed to fetch"))
        .mockResolvedValue({ canLog: true, contacts: [row()] }),
    });
    renderLog(api, "es");
    await fill("es");
    press("es");
    expect(await screen.findByText(tr("es", "memberContacts.uncheckable"))).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: tr("es", "memberContacts.checkAgain") }));
    expect(await screen.findByText(tr("es", "memberContacts.unconfirmed"))).toBeInTheDocument();
    expect(screen.getByRole("button", { name: tr("es", "memberContacts.retrySave") })).toBeInTheDocument();
    expect(api.logMemberContact).toHaveBeenCalledTimes(1);
  });

  // #14894: a save that may have been logged holds Save, even after an edit,
  // until Check again finds the entry or finds it absent.
  it("holds Save while a save may have been logged, even after an edit, until Check again settles it", async () => {
    const api = fakeApi({
      logMemberContact: vi.fn().mockRejectedValue(new TypeError("Failed to fetch")),
      loadMemberContacts: vi.fn()
        .mockResolvedValueOnce({ canLog: true, contacts: [row()] })
        .mockRejectedValueOnce(new TypeError("Failed to fetch"))
        .mockResolvedValue({ canLog: true, contacts: [row()] }),
    });
    renderLog(api);
    await fill();
    press();
    expect(await screen.findByText(/the list could not be checked/)).toBeInTheDocument();
    // An edit used to clear the notice and leave Save sending a second copy.
    fireEvent.change(screen.getByLabelText("Note"), { target: { value: "Talked about the overtime list today" } });
    expect(screen.getByText(/the list could not be checked/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Check again" })).toBeInTheDocument();
    press();
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(/the list could not be checked/));
    expect(api.logMemberContact).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Check again" }));
    expect(await screen.findByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Check again" })).toBeNull();
    press();
    await waitFor(() => expect(api.logMemberContact).toHaveBeenCalledTimes(2));
  });

  it("keeps a new contact typed while Save was held when Check again finds the first one", async () => {
    const landed = row({ id: "c2", occurredAt: "2026-12-19T14:30:00Z", purpose: "Break room talk", summary: "Talked about the overtime list", byYou: true });
    const api = fakeApi({
      logMemberContact: vi.fn().mockRejectedValue(new TypeError("Failed to fetch")),
      loadMemberContacts: vi.fn()
        .mockResolvedValueOnce({ canLog: true, contacts: [row()] })
        .mockRejectedValueOnce(new TypeError("Failed to fetch"))
        .mockResolvedValue({ canLog: true, contacts: [landed, row()] }),
    });
    renderLog(api);
    await fill();
    press();
    expect(await screen.findByText(/the list could not be checked/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Note"), { target: { value: "A second, different contact" } });
    fireEvent.click(screen.getByRole("button", { name: "Check again" }));
    expect(await screen.findByText("Contact logged.")).toBeInTheDocument();
    expect(screen.getByLabelText("Note")).toHaveValue("A second, different contact");
    expect(screen.getByLabelText("What it was about")).toHaveValue("");
  });

  it("keeps a zone the steward picked after a save, and resets the time on the zone the form shows", async () => {
    const api = fakeApi();
    const view = renderLog(api);
    const draw = () => view.rerender(<LanguageProvider lang="en"><MemberContactLog api={api} memberId="member-1" caseId="case-1" caseReference="GR-7" now={now} /></LanguageProvider>);
    fireEvent.change(await screen.findByLabelText("Time zone"), { target: { value: "America/Chicago" } });
    await fill();
    press();
    expect(await screen.findByText("Contact logged.")).toBeInTheDocument();
    expect(screen.getByLabelText("Time zone")).toHaveValue("America/Chicago");
    expect(screen.getByLabelText("Date and time")).toHaveValue("2026-12-19T08:30");
    groupZone.value = "America/Denver";
    draw();
    expect(screen.getByLabelText("Time zone")).toHaveValue("America/Chicago");
    expect(screen.getByLabelText("Date and time")).toHaveValue("2026-12-19T08:30");
  });

  it("resets the time on the new group zone when it arrives while a save is in flight", async () => {
    let finish;
    const api = fakeApi({ logMemberContact: vi.fn(() => new Promise((resolve) => { finish = resolve; })) });
    const view = renderLog(api);
    await fill();
    press();
    await waitFor(() => expect(api.logMemberContact).toHaveBeenCalledTimes(1));
    groupZone.value = "America/Denver";
    view.rerender(<LanguageProvider lang="en"><MemberContactLog api={api} memberId="member-1" caseId="case-1" caseReference="GR-7" now={now} /></LanguageProvider>);
    await waitFor(() => expect(screen.getByLabelText("Time zone")).toHaveValue("America/Denver"));
    finish({ id: "c2" });
    expect(await screen.findByText("Contact logged.")).toBeInTheDocument();
    expect(screen.getByLabelText("Date and time")).toHaveValue("2026-12-19T07:30");
  });

  it("follows the group's zone when it arrives after the form draws, until the steward edits the time", async () => {
    const api = fakeApi();
    const view = renderLog(api);
    expect(await screen.findByLabelText("Time zone")).toHaveValue("America/New_York");
    groupZone.value = "America/Chicago";
    view.rerender(<LanguageProvider lang="en"><MemberContactLog api={api} memberId="member-1" caseId="case-1" caseReference="GR-7" now={now} /></LanguageProvider>);
    await waitFor(() => expect(screen.getByLabelText("Time zone")).toHaveValue("America/Chicago"));
    expect(screen.getByLabelText("Date and time")).toHaveValue("2026-12-19T08:30");
    fireEvent.change(screen.getByLabelText("Date and time"), { target: { value: "2026-12-19T07:00" } });
    groupZone.value = "America/Denver";
    view.rerender(<LanguageProvider lang="en"><MemberContactLog api={api} memberId="member-1" caseId="case-1" caseReference="GR-7" now={now} /></LanguageProvider>);
    expect(screen.getByLabelText("Time zone")).toHaveValue("America/Chicago");
    expect(screen.getByLabelText("Date and time")).toHaveValue("2026-12-19T07:00");
  });

  it("treats an unconfirmed save that landed as saved, without Try again", async () => {
    const landed = row({ id: "c2", occurredAt: "2026-12-19T14:30:00Z", purpose: "Break room talk", summary: "Talked about the overtime list", byYou: true });
    const api = fakeApi({
      logMemberContact: vi.fn().mockRejectedValue(new TypeError("Failed to fetch")),
      loadMemberContacts: vi.fn().mockResolvedValueOnce({ canLog: true, contacts: [row()] }).mockResolvedValue({ canLog: true, contacts: [landed, row()] }),
    });
    renderLog(api);
    await fill();
    press();
    expect(await screen.findByText("Contact logged.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(api.logMemberContact).toHaveBeenCalledTimes(1);
  });

  it.each(["en", "es"])("says why a log was refused and keeps what was typed (%s)", async (lang) => {
    const refusal = Object.assign(new Error("Log member contact: contact subject is outside this chapter"), { code: "42501" });
    const api = fakeApi({ logMemberContact: vi.fn().mockRejectedValue(refusal) });
    renderLog(api, lang);
    await fill(lang);
    press(lang);
    expect(await screen.findByRole("alert")).toHaveTextContent(tr(lang, "memberContacts.refusedChapter"));
    expect(screen.queryByRole("button", { name: tr(lang, "memberContacts.retrySave") })).toBeNull();
    expect(screen.getByLabelText(tr(lang, "memberContacts.note"))).toHaveValue("Talked about the overtime list");
  });

  it("offers no form to a reader who may not log, and says why", async () => {
    renderLog(fakeApi({ loadMemberContacts: vi.fn(async () => ({ canLog: false, contacts: [row({ byYou: false })] })) }));
    expect(await screen.findByText(/only staff who cover this worker/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Log contact" })).toBeNull();
    expect(screen.getByText(/Sam Steward/)).toBeInTheDocument();
  });

  it("says a failed read failed, with Try again, and names a former author", async () => {
    const api = fakeApi({ loadMemberContacts: vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue({ canLog: true, contacts: [row({ byYou: false, authorName: null })] }) });
    renderLog(api);
    expect(await screen.findByText("The contact log could not be loaded.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText(/A former staff member/)).toBeInTheDocument();
  });

  it("shows nothing on a desk without the read", () => {
    const { container } = renderLog({});
    expect(container).toBeEmptyDOMElement();
  });

  it.each(["en", "es"])("answers a shared demo persona's log with Practice only and sends nothing (%s)", async (lang) => {
    const live = fakeApi();
    renderLog(caseDeskPracticeWrites(live), lang);
    await fill(lang);
    press(lang);
    const outcome = await screen.findByRole("alert");
    expect(outcome).toHaveTextContent(tr(lang, "rpcError.sharedDemoPracticeOnly"));
    expect(live.logMemberContact).not.toHaveBeenCalled();
    expect(live.loadMemberContacts).toHaveBeenCalled();
    expect(within(outcome.parentElement).queryByRole("button")).toBeNull();
  });

  it("reads the contact log on the alternate shell's shared demo case desk and keeps the log practice only", async () => {
    const live = fakeApi();
    renderLog(caseDeskPracticeApi(live));
    expect(await screen.findByText("Called about the new rota")).toBeInTheDocument();
    expect(screen.queryByText("The contact log could not be loaded.")).toBeNull();
    await fill();
    press();
    expect(await screen.findByRole("alert")).toHaveTextContent(tr("en", "rpcError.sharedDemoPracticeOnly"));
    expect(live.loadMemberContacts).toHaveBeenCalled();
    expect(live.logMemberContact).not.toHaveBeenCalled();
  });
});

describe("the steward's case dialog", () => {
  it("shows the case member's contact log and logs a contact linked to that case", async () => {
    const { StewardView } = await import("../src/views/StewardView.jsx");
    const item = { id: "case-9", subjectUserId: "member-9", reference: "GR-9", title: "Schedule review", memberName: "Test member", memberInitials: "TM", caseType: "other", articles: "", status: "active", step: "Intake", deadline: null, updates: [] };
    const desk = { caseload: [item], queue: [], threads: [], broadcasts: [], formsInbox: [], formTemplateVersions: [], kpis: {} };
    const api = { loadDesk: vi.fn(async () => desk), ...fakeApi({ loadMemberContacts: vi.fn(async () => ({ canLog: true, contacts: [] })) }) };
    window.history.replaceState({}, "", "/m/steward");
    render(<LanguageProvider lang="en"><StewardView data={{ member: { initials: "TS" } }} api={api} /></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: /GR-9/ }));
    const dialog = within(await screen.findByRole("dialog"));
    expect(await dialog.findByRole("heading", { name: "Contact log" })).toBeInTheDocument();
    expect(api.loadMemberContacts).toHaveBeenCalledWith("member-9");
    expect(dialog.getByText("No contacts logged with this worker yet.")).toBeInTheDocument();
    expect(dialog.getByLabelText("Link this log to issue GR-9")).toBeChecked();
  }, 30_000);

  // #14793: a contact can name one of the member's open workplace issues.
  it.each(["en", "es"])("offers the member's open workplace issues and logs the chosen one, and shows a linked issue (%s)", async (lang) => {
    const api = fakeApi({
      loadMemberContacts: vi.fn(async () => ({ canLog: true, contacts: [row({ workplaceIssueId: "issue-1", workplaceIssueTitle: "Unsafe ladder" })] })),
      loadMemberWorkplaceIssues: vi.fn(async () => [{ id: "issue-1", title: "Unsafe ladder" }, { id: "issue-2", title: "Missed breaks" }]),
    });
    renderLog(api, lang);
    expect(await screen.findByText(tr(lang, "memberContacts.linkedIssue", { title: "Unsafe ladder" }), { exact: false })).toBeInTheDocument();
    const picker = await screen.findByLabelText(tr(lang, "memberContacts.linkIssue"));
    expect(api.loadMemberWorkplaceIssues).toHaveBeenCalledWith("member-1");
    expect(picker).toHaveValue("");
    expect(within(picker).getByRole("option", { name: tr(lang, "memberContacts.linkIssueNone") })).toBeInTheDocument();
    fireEvent.change(picker, { target: { value: "issue-2" } });
    await fill(lang);
    press(lang);
    await waitFor(() => expect(api.logMemberContact).toHaveBeenCalledWith(expect.objectContaining({ workplaceIssueId: "issue-2", caseId: "case-1" })));
    expect(await screen.findByText(tr(lang, "memberContacts.saved"))).toBeInTheDocument();
    expect(screen.getByLabelText(tr(lang, "memberContacts.linkIssue"))).toHaveValue("");
  });

  it("keeps the note and names the refusal when the issue may not be linked", async () => {
    const api = fakeApi({
      loadMemberWorkplaceIssues: vi.fn(async () => [{ id: "issue-1", title: "Unsafe ladder" }]),
      logMemberContact: vi.fn(async () => { throw Object.assign(new Error("Log member contact: workplace issue is outside this contact"), { code: "42501" }); }),
    });
    renderLog(api);
    fireEvent.change(await screen.findByLabelText("Workplace issue this contact is about (optional)"), { target: { value: "issue-1" } });
    await fill();
    press();
    expect(await screen.findByText(tr("en", "memberContacts.refusedIssue"))).toBeInTheDocument();
    expect(screen.getByLabelText(tr("en", "memberContacts.note"))).toHaveValue("Talked about the overtime list");
  });

  it("logs without an issue when the member's issues do not load, and says so", async () => {
    const api = fakeApi({ loadMemberWorkplaceIssues: vi.fn(async () => { throw new Error("offline"); }) });
    renderLog(api);
    expect(await screen.findByText(tr("en", "memberContacts.issuesUnavailable"))).toBeInTheDocument();
    expect(screen.queryByLabelText(tr("en", "memberContacts.linkIssue"))).toBeNull();
    await fill();
    press();
    await waitFor(() => expect(api.logMemberContact).toHaveBeenCalledWith(expect.objectContaining({ workplaceIssueId: null })));
  });

  it("reads only the member's open workplace issues for the picker", async () => {
    const calls = [];
    const chain = new Proxy({}, { get: (_target, name) => name === "then"
      ? (resolve) => resolve({ data: [{ id: "issue-1", title: "Unsafe ladder" }], error: null })
      : (...args) => { calls.push([name, ...args]); return chain; } });
    const client = { from: vi.fn(() => chain) };
    expect(await loadMemberWorkplaceIssues(client, "member-1")).toEqual([{ id: "issue-1", title: "Unsafe ladder" }]);
    expect(client.from).toHaveBeenCalledWith("member_intake_reports");
    expect(calls).toEqual(expect.arrayContaining([["eq", "reporter_id", "member-1"], ["eq", "category", "workplace_issue"], ["neq", "status", "closed"]]));
  });
});

// #14980 line 2 (UX-UG-CONTACT-LOG-STALE-ISSUE-CHOICE-20261220): only
// an issue the picker lists right now is sent. A reload that drops the chosen
// issue clears it, a reload still in flight sends none, and a reload that still
// lists it keeps it.
describe("the chosen workplace issue across an issue-list reload", () => {
  const issue = (id, title) => ({ id, title });
  const withIssues = (rows) => fakeApi({ loadMemberWorkplaceIssues: vi.fn(() => (typeof rows === "function" ? rows() : rows instanceof Promise ? rows : Promise.resolve(rows))) });
  const rerenderWith = (view, api) => view.rerender(
    <LanguageProvider lang="en"><MemberContactLog api={api} memberId="member-1" caseId="case-1" caseReference="GR-7" now={now} /></LanguageProvider>,
  );
  async function choose(api, value = "issue-1") {
    const view = renderLog(api);
    fireEvent.change(await screen.findByLabelText(tr("en", "memberContacts.linkIssue")), { target: { value } });
    return view;
  }

  it("drops a choice the reloaded list no longer has, and saves without it", async () => {
    const view = await choose(withIssues([issue("issue-1", "Overtime list"), issue("issue-2", "Heat in the vans")]));
    const next = withIssues([issue("issue-2", "Heat in the vans")]);
    rerenderWith(view, next);
    await waitFor(() => expect(screen.getByLabelText(tr("en", "memberContacts.linkIssue"))).toHaveValue(""));
    await fill();
    press();
    await waitFor(() => expect(next.logMemberContact).toHaveBeenCalledWith(expect.objectContaining({ workplaceIssueId: null })));
  });

  // #15040: the steward is told before Save, and at Save, that the chosen issue is left off.
  it("sends no issue while the list reloads, says so before Save and in the saved message", async () => {
    const view = await choose(withIssues([issue("issue-1", "Overtime list")]));
    const next = withIssues(new Promise(() => {}));
    rerenderWith(view, next);
    await waitFor(() => expect(screen.queryByLabelText(tr("en", "memberContacts.linkIssue"))).toBeNull());
    expect(screen.getByText(tr("en", "memberContacts.issueReloading"))).toBeInTheDocument();
    await fill();
    press();
    await waitFor(() => expect(next.logMemberContact).toHaveBeenCalledWith(expect.objectContaining({ workplaceIssueId: null })));
    expect(await screen.findByText(tr("en", "memberContacts.savedWithoutIssue"))).toBeInTheDocument();
    expect(next.logMemberContact).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(tr("en", "memberContacts.issueReloading"))).toBeNull();
  });

  // #16739: the first try went out without the issue, which the list named again
  // afterwards. It is the same contact all the same.
  it.each([["is found and not sent again", true], ["is sent with the issue when it has not arrived", false]])("a contact whose issue came back after its answer was lost %s", async (_what, arrives) => {
    const issues = Promise.withResolvers();
    const contacts = [];
    const view = await choose(withIssues([issue("issue-1", "Overtime list")]));
    const api = withIssues(issues.promise);
    api.loadMemberContacts = vi.fn(async () => ({ canLog: true, contacts: [...contacts] }));
    api.logMemberContact = vi.fn(async () => ({ id: "c3" })).mockRejectedValueOnce(new TypeError("Failed to fetch"));
    rerenderWith(view, api);
    await screen.findByText(tr("en", "memberContacts.issueReloading"));
    await fill();
    press();
    const again = await screen.findByRole("button", { name: tr("en", "memberContacts.retrySave") });
    expect(api.logMemberContact).toHaveBeenLastCalledWith(expect.objectContaining({ workplaceIssueId: null }));
    await act(async () => issues.resolve([issue("issue-1", "Overtime list")]));
    await waitFor(() => expect(screen.getByLabelText(tr("en", "memberContacts.linkIssue"))).toHaveValue("issue-1"));
    if (arrives) contacts.push(row({ id: "c2", occurredAt: "2026-12-19T14:30:00Z", purpose: "Break room talk", summary: "Talked about the overtime list" }));
    fireEvent.click(again);
    // Stored by the first try, so without the issue.
    expect(await screen.findByText(tr("en", arrives ? "memberContacts.savedWithoutIssue" : "memberContacts.saved"))).toBeInTheDocument();
    expect(api.logMemberContact).toHaveBeenCalledTimes(arrives ? 1 : 2);
    if (!arrives) expect(api.logMemberContact).toHaveBeenLastCalledWith(expect.objectContaining({ workplaceIssueId: "issue-1" }));
  });

  // The look before the second send fails, and the read after it finds the first try.
  it.each([["the read after it", false], ["Check again", true]])("says that a contact went without its issue when %s finds the first try", async (_what, later) => {
    const issues = Promise.withResolvers();
    const view = await choose(withIssues([issue("issue-1", "Overtime list")]));
    const api = withIssues(issues.promise);
    let unread = 0;
    const contacts = [];
    api.loadMemberContacts = vi.fn(async () => { if (unread > 0) { unread -= 1; throw new TypeError("Failed to fetch"); } return { canLog: true, contacts: [...contacts] }; });
    api.logMemberContact = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
    rerenderWith(view, api);
    await screen.findByText(tr("en", "memberContacts.issueReloading"));
    await fill();
    press();
    const again = await screen.findByRole("button", { name: tr("en", "memberContacts.retrySave") });
    await act(async () => issues.resolve([issue("issue-1", "Overtime list")]));
    await waitFor(() => expect(screen.getByLabelText(tr("en", "memberContacts.linkIssue"))).toHaveValue("issue-1"));
    contacts.push(row({ id: "c2", occurredAt: "2026-12-19T14:30:00Z", purpose: "Break room talk", summary: "Talked about the overtime list" }));
    unread = later ? 2 : 1;
    fireEvent.click(again);
    if (later) fireEvent.click(await screen.findByRole("button", { name: tr("en", "memberContacts.checkAgain") }));
    expect(await screen.findByText(tr("en", "memberContacts.savedWithoutIssue"))).toBeInTheDocument();
    expect(api.logMemberContact).toHaveBeenCalledTimes(1);
  });

  // The list is back, without the issue that the first try named: the choice is gone.
  it.each([["is found and not sent again", true], ["is sent without it when it has not arrived", false]])("a contact whose issue has left the list since %s", async (_what, arrives) => {
    const view = await choose(withIssues([issue("issue-1", "Overtime list")]));
    const contacts = [];
    const read = vi.fn(async () => ({ canLog: true, contacts: [...contacts] }));
    const log = vi.fn(async () => ({ id: "c3" })).mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const having = (rows) => Object.assign(withIssues(rows), { loadMemberContacts: read, logMemberContact: log });
    rerenderWith(view, having([issue("issue-1", "Overtime list")]));
    await waitFor(() => expect(screen.getByLabelText(tr("en", "memberContacts.linkIssue"))).toHaveValue("issue-1"));
    await fill();
    press();
    await screen.findByRole("button", { name: tr("en", "memberContacts.retrySave") });
    expect(log).toHaveBeenLastCalledWith(expect.objectContaining({ workplaceIssueId: "issue-1" }));
    rerenderWith(view, having([issue("issue-2", "Heat in the vans")]));
    await waitFor(() => expect(screen.getByLabelText(tr("en", "memberContacts.linkIssue"))).toHaveValue(""));
    if (arrives) contacts.push(row({ id: "c2", occurredAt: "2026-12-19T14:30:00Z", purpose: "Break room talk", summary: "Talked about the overtime list", workplaceIssueId: "issue-1" }));
    read.mockClear();
    press();
    expect(await screen.findByText(tr("en", "memberContacts.saved"))).toBeInTheDocument();
    expect(log).toHaveBeenCalledTimes(arrives ? 1 : 2);
    if (!arrives) expect(read.mock.invocationCallOrder[0]).toBeLessThan(log.mock.invocationCallOrder[1]);
  });

  // The mirror: the first try named the issue, and the list does not name it just now.
  it.each([["is found and not sent again", true], ["is sent without it, and that is said, when it has not arrived", false]])("a contact whose issue is missing from the list at the second press %s", async (_what, arrives) => {
    const view = await choose(withIssues([issue("issue-1", "Overtime list")]));
    const contacts = [];
    const read = vi.fn(async () => ({ canLog: true, contacts: [...contacts] }));
    const log = vi.fn(async () => ({ id: "c3" })).mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const first = Object.assign(withIssues([issue("issue-1", "Overtime list")]), { loadMemberContacts: read, logMemberContact: log });
    rerenderWith(view, first);
    await waitFor(() => expect(screen.getByLabelText(tr("en", "memberContacts.linkIssue"))).toHaveValue("issue-1"));
    await fill();
    press();
    await screen.findByRole("button", { name: tr("en", "memberContacts.retrySave") });
    expect(log).toHaveBeenLastCalledWith(expect.objectContaining({ workplaceIssueId: "issue-1" }));
    rerenderWith(view, Object.assign(withIssues(new Promise(() => {})), { loadMemberContacts: read, logMemberContact: log }));
    await screen.findByText(tr("en", "memberContacts.issueReloading"));
    if (arrives) contacts.push(row({ id: "c2", occurredAt: "2026-12-19T14:30:00Z", purpose: "Break room talk", summary: "Talked about the overtime list", workplaceIssueId: "issue-1" }));
    press();
    // Stored by the first try, so with the issue.
    expect(await screen.findByText(tr("en", arrives ? "memberContacts.saved" : "memberContacts.savedWithoutIssue"))).toBeInTheDocument();
    expect(log).toHaveBeenCalledTimes(arrives ? 1 : 2);
  });

  it("names a chosen issue the failed list cannot link before Save", async () => {
    const view = await choose(withIssues([issue("issue-1", "Overtime list")]));
    const next = withIssues(() => Promise.reject(new Error("down")));
    rerenderWith(view, next);
    expect(await screen.findByText(tr("en", "memberContacts.issueNotLinked"))).toBeInTheDocument();
    await fill();
    press();
    expect(await screen.findByText(tr("en", "memberContacts.savedWithoutIssue"))).toBeInTheDocument();
  });

  it("says nothing about a left-off issue when none was chosen", async () => {
    const view = await choose(withIssues([issue("issue-1", "Overtime list")]), "");
    rerenderWith(view, withIssues(new Promise(() => {})));
    await fill();
    press();
    expect(await screen.findByText(tr("en", "memberContacts.saved"))).toBeInTheDocument();
    expect(screen.queryByText(tr("en", "memberContacts.issueReloading"))).toBeNull();
  });

  it("keeps the picker at none when a reload drops the issue and a later reload lists it again", async () => {
    const view = await choose(withIssues([issue("issue-1", "Overtime list"), issue("issue-2", "Heat in the vans")]));
    rerenderWith(view, withIssues([issue("issue-2", "Heat in the vans")]));
    await waitFor(() => expect(screen.getByLabelText(tr("en", "memberContacts.linkIssue"))).toHaveValue(""));
    const again = withIssues([issue("issue-1", "Overtime list"), issue("issue-2", "Heat in the vans")]);
    rerenderWith(view, again);
    await waitFor(() => expect(again.loadMemberWorkplaceIssues).toHaveBeenCalled());
    expect(await screen.findByLabelText(tr("en", "memberContacts.linkIssue"))).toHaveValue("");
    await fill();
    press();
    await waitFor(() => expect(again.logMemberContact).toHaveBeenCalledWith(expect.objectContaining({ workplaceIssueId: null })));
  });

  // #15051: a save whose answer is lost and is then found in the list.
  // `failReads` is how many reads after the save fail before the list answers.
  function lostReply(failReads) {
    const landed = row({ id: "c2", occurredAt: "2026-12-19T14:30:00Z", purpose: "Break room talk", summary: "Talked about the overtime list", byYou: true });
    let logged = false;
    let failures = failReads;
    return fakeApi({
      loadMemberWorkplaceIssues: vi.fn(() => new Promise(() => {})),
      logMemberContact: vi.fn(async () => { logged = true; throw new TypeError("Failed to fetch"); }),
      loadMemberContacts: vi.fn(async () => {
        if (!logged) return { canLog: true, contacts: [row()] };
        if (failures > 0) { failures -= 1; throw new TypeError("Failed to fetch"); }
        return { canLog: true, contacts: [landed, row()] };
      }),
    });
  }
  async function leftOffThenSaved(view, api) {
    expect(await screen.findByText(tr("en", "memberContacts.savedWithoutIssue"))).toBeInTheDocument();
    expect(screen.queryByText(tr("en", "memberContacts.issueReloading"))).toBeNull();
    expect(api.logMemberContact).toHaveBeenCalledTimes(1);
    expect(api.logMemberContact).toHaveBeenCalledWith(expect.objectContaining({ workplaceIssueId: null }));
    const again = withIssues([issue("issue-1", "Overtime list")]);
    rerenderWith(view, again);
    await waitFor(() => expect(again.loadMemberWorkplaceIssues).toHaveBeenCalled());
    expect(await screen.findByLabelText(tr("en", "memberContacts.linkIssue"))).toHaveValue("");
  }

  it("clears a left-off issue and says so when the re-read finds a contact whose answer was lost", async () => {
    const view = await choose(withIssues([issue("issue-1", "Overtime list")]));
    const next = lostReply(0);
    rerenderWith(view, next);
    expect(await screen.findByText(tr("en", "memberContacts.issueReloading"))).toBeInTheDocument();
    await fill();
    press();
    await leftOffThenSaved(view, next);
  });

  it("clears a left-off issue and says so when Check again finds the contact", async () => {
    const view = await choose(withIssues([issue("issue-1", "Overtime list")]));
    const next = lostReply(1);
    rerenderWith(view, next);
    expect(await screen.findByText(tr("en", "memberContacts.issueReloading"))).toBeInTheDocument();
    await fill();
    press();
    expect(await screen.findByText(/the list could not be checked/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: tr("en", "memberContacts.checkAgain") }));
    await leftOffThenSaved(view, next);
  });

  it("keeps a choice the reloaded list still has", async () => {
    const view = await choose(withIssues([issue("issue-1", "Overtime list")]));
    const next = withIssues([issue("issue-1", "Overtime list"), issue("issue-3", "Parking")]);
    rerenderWith(view, next);
    await waitFor(() => expect(next.loadMemberWorkplaceIssues).toHaveBeenCalled());
    expect(await screen.findByLabelText(tr("en", "memberContacts.linkIssue"))).toHaveValue("issue-1");
    await fill();
    press();
    await waitFor(() => expect(next.logMemberContact).toHaveBeenCalledWith(expect.objectContaining({ workplaceIssueId: "issue-1" })));
  });
});

// #16747: the list is refused while a save is out. The words are gone with the
// page, but how the save ended is said there too.
describe.each(["en", "es"])("a save on its way when the list is refused (%s)", (lang) => {
  const refusal = () => Object.assign(new Error("Member contacts: permission denied"), { code: "42501" });
  const refusedList = () => vi.fn(async () => { throw refusal(); });
  const page = (api) => <LanguageProvider lang={lang}><MemberContactLog api={api} memberId="member-1" caseId="case-1" caseReference="GR-7" now={now} /></LanguageProvider>;
  const ENDS = [
    ["was refused", (save) => save.reject(refusal()), "toast.saveFailed"],
    ["got no answer", (save) => save.reject(new TypeError("Failed to fetch")), "offline.unconfirmed"],
    ["was stored", (save) => save.resolve({ id: "c2" }), "memberContacts.saved"],
  ];
  async function sendOne() {
    const save = Promise.withResolvers();
    const api = fakeApi({ logMemberContact: vi.fn(() => save.promise) });
    const view = render(page(api));
    await fill(lang);
    press(lang);
    await waitFor(() => expect(api.logMemberContact).toHaveBeenCalledTimes(1));
    api.loadMemberContacts.mockImplementation(refusedList());
    return { api, save, view };
  }
  const closed = () => waitFor(() => expect(screen.queryByLabelText(tr(lang, "memberContacts.note"))).toBeNull());

  it.each(ENDS)("says so when it %s after the refusal", async (_what, end, key) => {
    const { api, save, view } = await sendOne();
    view.rerender(page({ ...api }));
    await closed();
    end(save);
    expect(await screen.findByText(tr(lang, key))).toBeInTheDocument();
    expect(screen.getByRole("button", { name: tr(lang, "memberContacts.retryLoad") })).toBeInTheDocument();
    expect(api.logMemberContact).toHaveBeenCalledTimes(1);
  });

  // Try again looks for the lost contact first, and that look is refused: the
  // first try may still be stored.
  it("does not say that a contact was not saved when only the look for it was refused", async () => {
    const api = fakeApi({ logMemberContact: vi.fn().mockRejectedValue(new TypeError("Failed to fetch")) });
    render(page(api));
    await fill(lang);
    press(lang);
    const again = await screen.findByRole("button", { name: tr(lang, "memberContacts.retrySave") });
    api.loadMemberContacts.mockImplementation(refusedList());
    fireEvent.click(again);
    await closed();
    expect(await screen.findByText(tr(lang, "offline.unconfirmed"))).toBeInTheDocument();
    expect(screen.queryByText(tr(lang, "toast.saveFailed"))).toBeNull();
    expect(api.logMemberContact).toHaveBeenCalledTimes(1);
  });

  // The first try may be stored: the refusal of the second says nothing about it.
  it.each([["after a lost first try", true], ["at the first try", false]])("names the refusal %s, and doubts only a lost first try", async (_what, lost) => {
    const outside = Object.assign(new Error("Log member contact: case is outside this chapter"), { code: "42501" });
    const api = fakeApi({ logMemberContact: vi.fn().mockRejectedValue(outside) });
    if (lost) api.logMemberContact.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    render(page(api));
    await fill(lang);
    press(lang);
    if (lost) fireEvent.click(await screen.findByRole("button", { name: tr(lang, "memberContacts.retrySave") }));
    expect(await screen.findByText(tr(lang, "memberContacts.refusedCase"))).toBeInTheDocument();
    expect(Boolean(screen.queryByText(tr(lang, "offline.unconfirmed")))).toBe(lost);
    expect(screen.getByLabelText(tr(lang, "memberContacts.note"))).toHaveValue("Talked about the overtime list");
  });

  // The look says that this person may not log any more: the form leaves, the doubt stays.
  it("keeps the doubt about a lost first try when the form is gone", async () => {
    const outside = Object.assign(new Error("Log member contact: contact access required"), { code: "42501" });
    const api = fakeApi({ logMemberContact: vi.fn().mockRejectedValue(outside).mockRejectedValueOnce(new TypeError("Failed to fetch")) });
    render(page(api));
    await fill(lang);
    press(lang);
    const again = await screen.findByRole("button", { name: tr(lang, "memberContacts.retrySave") });
    api.loadMemberContacts.mockResolvedValue({ canLog: false, contacts: [] });
    fireEvent.click(again);
    await closed();
    expect(await screen.findByText(tr(lang, "memberContacts.refusedScope"))).toBeInTheDocument();
    expect(screen.getByText(tr(lang, "offline.unconfirmed"))).toBeInTheDocument();
  });

  // The read that follows the save is the one that is refused.
  it.each(ENDS.slice(1))("says so when it %s and the list read after it is refused", async (_what, end, key) => {
    const { save } = await sendOne();
    end(save);
    await closed();
    expect(await screen.findByText(tr(lang, key))).toBeInTheDocument();
  });
});
