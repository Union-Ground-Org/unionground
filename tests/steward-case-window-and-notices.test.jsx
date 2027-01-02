import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { unsavedFields } from "../src/components/CaseworkWriteDisclosure.jsx";
import { StewardCaseFiles } from "../src/components/StewardCaseFiles.jsx";
import { StewardCaseNoteForm } from "../src/features/caseNotes/StewardCaseNotes.jsx";
import { MemberContactLog } from "../src/features/memberContacts/MemberContactLog.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { StewardView } from "../src/views/StewardView.jsx";

// #15903: small faults the Steward met in the case window, among the notices
// and in the outside email.

afterEach(() => { window.history.replaceState({}, "", "/"); });
const wrap = (node, lang = "en") => render(<LanguageProvider lang={lang}>{node}</LanguageProvider>);

describe("a case note whose answer was lost", () => {
  const save = async (onAdd, { onSaved = vi.fn(), onNotice = vi.fn(), lang = "en" } = {}) => {
    const view = wrap(<StewardCaseNoteForm caseId="c1" onAdd={onAdd} onSaved={onSaved} onNotice={onNotice} />, lang);
    const box = view.container.querySelector("textarea");
    fireEvent.change(box, { target: { value: "Spoke with HR" } });
    fireEvent.submit(view.container.querySelector("form"));
    return { alert: await screen.findByRole("alert"), box, onSaved, onNotice };
  };

  it.each([
    // Sent without a key, to a database that does not know it yet (#16004).
    ["a dropped connection", Object.assign(new TypeError("Failed to fetch"), { keyless: true })],
    ["a gateway without an answer", Object.assign(new Error("Bad gateway"), { code: "", keyless: true })],
    ["a failure that does not say whether a key went out", new TypeError("Failed to fetch")],
  ])("after %s it says the note is not confirmed, keeps it and reads the history", async (_name, error) => {
    const { alert, box, onSaved, onNotice } = await save(vi.fn().mockRejectedValue(error));
    expect(alert).toHaveTextContent("We could not confirm that this note was saved. Look for it in the issue history before you save it again");
    expect(box).toHaveValue("Spoke with HR");
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(onNotice).not.toHaveBeenCalled();
  });

  it("sends the same note again under its first key and day, and other words under a new key", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date(2026, 11, 24, 23, 59));
      const onAdd = vi.fn().mockRejectedValue(Object.assign(new TypeError("Failed to fetch"), { keyless: false }));
      const { alert, box, onSaved } = await save(onAdd);
      expect(alert).toHaveTextContent("We could not confirm that this note was saved. Your text is still here. You can save it again: the same note is stored only once.");
      expect(onSaved).toHaveBeenCalledTimes(1);
      const press = async (times) => { fireEvent.submit(box.form); await waitFor(() => expect(onAdd).toHaveBeenCalledTimes(times)); await screen.findByRole("alert"); };
      vi.setSystemTime(new Date(2026, 11, 25, 0, 1));
      await press(2);
      expect(onAdd.mock.calls[0]).toEqual(["c1", "Spoke with HR", "2026-12-24", expect.stringMatching(/^[\da-f-]{36}$/)]);
      expect(onAdd.mock.calls[1]).toEqual(onAdd.mock.calls[0]);
      fireEvent.change(box, { target: { value: "Spoke with HR twice" } });
      await press(3);
      expect(onAdd.mock.calls[2]).toEqual(["c1", "Spoke with HR twice", "2026-12-25", expect.any(String)]);
      expect(onAdd.mock.calls[2][3]).not.toBe(onAdd.mock.calls[0][3]);
      onAdd.mockResolvedValue({});
      await act(async () => { fireEvent.submit(box.form); });
      expect(onAdd.mock.calls[3]).toEqual(onAdd.mock.calls[2]);
      // Saved: the next note, even with the same words, is another note.
      fireEvent.change(box, { target: { value: "Spoke with HR twice" } });
      await act(async () => { fireEvent.submit(box.form); });
      expect(onAdd.mock.calls[4][3]).not.toBe(onAdd.mock.calls[3][3]);
    } finally { vi.useRealTimers(); }
  });

  it("an answer that refuses the note still says it was not saved", async () => {
    const { alert, onSaved } = await save(vi.fn().mockRejectedValue(Object.assign(new Error("no"), { code: "42501" })));
    expect(alert).toHaveTextContent("The note could not be saved. Try again.");
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("says it in Spanish", async () => {
    const { alert } = await save(vi.fn().mockRejectedValue(new TypeError("Failed to fetch")), { lang: "es" });
    expect(alert).toHaveTextContent("No pudimos confirmar que esta nota se guardó.");
  });
});

describe("the case document form", () => {
  const files = (allowed) => ({ loadCaseFiles: vi.fn().mockResolvedValue([]), canWriteCaseFiles: vi.fn(allowed), addCaseFile: vi.fn() });
  const show = (api) => <LanguageProvider lang="en"><StewardCaseFiles caseId="c1" actorId="s1" api={api} onChanged={vi.fn()} /></LanguageProvider>;

  it("keeps the chosen file while the permission is read again, and when that read fails", async () => {
    const view = render(show(files(async () => true)));
    await screen.findByLabelText("Add a document");
    const picker = view.container.querySelector("input[type=file]");
    fireEvent.change(picker, { target: { files: [new File(["%PDF-1.4"], "schedule.pdf", { type: "application/pdf" })] } });
    const name = await screen.findByDisplayValue("schedule");
    let refuse;
    view.rerender(show(files(() => new Promise((_done, failed) => { refuse = failed; }))));
    expect(name).toBeInTheDocument();
    await act(async () => { refuse(new Error("offline")); });
    expect(await screen.findByText("Could not check who can add issue files. Try again.")).toBeVisible();
    expect(name).toBeInTheDocument();
  });

  it("takes the form away once the permission is refused", async () => {
    const view = render(show(files(async () => true)));
    await waitFor(() => expect(view.container.querySelector("input[type=file]")).toBeInTheDocument());
    view.rerender(show(files(async () => false)));
    expect(await screen.findByText(/Adding or archiving is not available with your current access/)).toBeVisible();
    expect(view.container.querySelector("input[type=file]")).toBeNull();
  });
});

describe("what the contact log counts as unsaved", () => {
  it("nothing while untouched or after a save, and every typed field before it", async () => {
    const api = { loadMemberContacts: vi.fn(async () => ({ canLog: true, contacts: [] })), logMemberContact: vi.fn(async () => ({ id: "c2" })) };
    const { container } = wrap(<MemberContactLog api={api} memberId="m1" caseId="c1" caseReference="GR-7" now={() => new Date("2026-12-19T14:30:00Z")} />);
    const purpose = await screen.findByLabelText("What it was about");
    const note = screen.getByLabelText("Note");
    expect(unsavedFields(container)).toEqual([]);
    fireEvent.change(purpose, { target: { value: "Overtime" } });
    fireEvent.change(note, { target: { value: "Agreed to call Monday" } });
    expect(unsavedFields(container)).toEqual([purpose, note]);
    fireEvent.click(screen.getByRole("button", { name: "Log contact" }));
    await waitFor(() => expect(note).toHaveValue(""));
    expect(unsavedFields(container)).toEqual([]);
    const when = container.querySelector("input[type=datetime-local]");
    fireEvent.change(when, { target: { value: "2026-12-18T09:00" } });
    expect(unsavedFields(container)).toEqual([when]);
  });
});

const notice = (id, title, day) => ({ id, title, body: "Text", locale: "en", sender: "Sam", publishedAt: `2026-12-${day}T12:00:00Z`, retracted: false, readCount: 1 });
function desk({ broadcasts = [], ...extra } = {}) {
  return {
    loadDesk: vi.fn().mockResolvedValue({ caseload: [], queue: [], threads: [], broadcasts, formsInbox: [], formTemplateVersions: [], kpis: { openRequests: 0, membersCovered: 12, awaitingReply: 0, broadcasts30d: 0 } }),
    retract: vi.fn(), triage: vi.fn(), ...extra,
  };
}
const openDesk = (api) => wrap(<StewardView data={{ member: {} }} api={api} onNotice={vi.fn()} />);

describe("Archive among the notices", () => {
  const broadcasts = [notice("own", "Mine", 23), notice("other", "From the President", 22)];
  it("stands only on a notice the Steward may archive, found on any page of their list", async () => {
    const listMine = vi.fn()
      .mockResolvedValueOnce({ notices: [notice("newer", "Newer", 24)], hasMore: true })
      .mockResolvedValueOnce({ notices: [broadcasts[0], notice("old", "Old", "01")], hasMore: true });
    openDesk(desk({ broadcasts, listMine }));
    
    expect(await screen.findByRole("button", { name: "Archive “Mine”" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Archive “From the President”" })).toBeNull();
    expect(listMine).toHaveBeenCalledTimes(2);
  });

  it("says when it could not check, offers no Archive, and tries again", async () => {
    const listMine = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue({ notices: [broadcasts[0]], hasMore: false });
    openDesk(desk({ broadcasts, listMine }));
    const said = await screen.findByText("Could not check which of these notices you can archive.");
    expect(screen.queryByRole("button", { name: /^Archive “/ })).toBeNull();
    fireEvent.click(within(said.parentElement).getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("button", { name: "Archive “Mine”" })).toBeVisible();
    expect(said).not.toBeInTheDocument();
  });
});

describe("an accepted outside email", () => {
  const email = (extra) => ({ id: "e1", subject: "Heat in the laundry", from: "a@example.invalid", text: "It was 95 degrees.", status: "accepted", receivedAt: "2026-12-20T12:00:00Z", ...extra });
  const intake = { openCaseForMember: vi.fn(), searchCaseMembers: vi.fn().mockResolvedValue([]) };
  const accepted = async (rows) => {
    const view = openDesk(desk({ ...intake, listEmailIntakes: vi.fn().mockResolvedValue(rows), reviewEmailIntake: vi.fn() }));
    fireEvent.click(await screen.findByRole("button", { name: "Accepted" }));
    await screen.findByText("Heat in the laundry");
    return view;
  };

  it("opens the case form with the email's words", async () => {
    await accepted([email()]);
    fireEvent.click(await screen.findByRole("button", { name: "Open an issue from this email" }));
    expect(await screen.findByDisplayValue("Heat in the laundry")).toBeInTheDocument();
    expect(screen.getByDisplayValue("It was 95 degrees.")).toBeInTheDocument();
  });

  it("offers no second case for an email already on one", async () => {
    await accepted([email({ routedCase: { reference: "GR-9" } })]);
    expect(screen.queryByRole("button", { name: "Open an issue from this email" })).toBeNull();
  });
});
