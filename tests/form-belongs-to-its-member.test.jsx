// A form about one member starts empty for the next one
// (BUG-UNIONGROUND-DUES-AMOUNT-STAYS-FOR-THE-NEXT-MEMBER-20261224): what was
// typed for Rae must never be recorded for Sam. Each case uses two members.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { InstitutionalRecordsPanel } from "../src/features/institutionalRecords/InstitutionalRecordsPanel.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";
import { TaskCheckoffPanel } from "../src/views/TaskCheckoffPanel.jsx";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const en = (key, values) => t("en", key, values);
const show = node => render(<LanguageProvider lang="en">{node}</LanguageProvider>);
const type = (node, value) => fireEvent.change(node, { target: { value } });
const press = (name, index = 0) => fireEvent.click(screen.getAllByRole("button", { name })[index]);

describe("the contact log and attendance", () => {
  const contact = (id, member, summary) => ({ id, member_id: id, member_name: member, contact_kind: "contact", channel: "phone", purpose: "Check in", summary, occurred_at: "2026-12-01T15:00:00Z", version: 1 });
  const minutes = (id, title) => ({ id, record_type: "minutes", lifecycle_status: "draft", title, body: "Notes", occurred_at: "2026-04-10T18:00:00.000Z", version: 1, attendance: [], versions: [] });
  const panel = () => {
    const data = { canManage: true, canExport: true, canContacts: true, records: [minutes("one", "April meeting"), minutes("two", "May meeting")], contacts: [contact("c1", "Rae Lin", "Called Rae"), contact("c2", "Sam Ortiz", "Called Sam")], roster: [{ userId: "rae", name: "Rae Lin" }, { userId: "sam", name: "Sam Ortiz" }], exportRuns: [] };
    show(<InstitutionalRecordsPanel timeZone="America/New_York" client={{ rpc: vi.fn(async name => (name === "get_institutional_records_workspace" ? { data, error: null } : { data: null, error: { code: "42501" } })) }} canStaff />);
  };
  const close = async () => { fireEvent.click(within(screen.getByRole("dialog")).getAllByRole("button", { name: /^(Close|Cancel)/ })[0]); await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull()); };

  it("a contact note opened for another member shows that member's own words", async () => {
    panel();
    fireEvent.click(await screen.findByRole("button", { name: en("records.section.contacts") }));
    const edit = await screen.findAllByRole("button", { name: /Edit/ });
    fireEvent.click(edit[0]);
    type(await screen.findByLabelText(en("records.summary")), "Rae is on leave");
    await close();
    fireEvent.click(screen.getAllByRole("button", { name: /Edit/ })[1]);
    const other = await screen.findByLabelText(en("records.summary"));
    expect(["Called Rae", "Called Sam"]).toContain(other.value);
    expect(other.value).not.toBe("Rae is on leave");
  });
  it("attendance marked in one meeting is not marked in the next, for either member", async () => {
    panel();
    fireEvent.click((await screen.findAllByRole("button", { name: /Edit/ }))[0]);
    type(await screen.findByLabelText("Rae Lin"), "present");
    await close();
    fireEvent.click(screen.getAllByRole("button", { name: /Edit/ })[1]);
    const rae = await screen.findByLabelText("Rae Lin");
    expect(rae).not.toHaveValue("present");
    expect(screen.getByLabelText("Sam Ortiz")).not.toHaveValue("present");
  });
});

it("a check-off note typed for one member is not in the next one's", async () => {
  const entry = (id, memberName) => ({ id, memberUserId: id, memberName, assignedStewardId: "me", assignedStewardName: "Me", status: "follow_up", note: "", actionedBy: "me", actionedByName: "Me" });
  const list = { enabled: true, list: { taskId: "t", mode: "split_even", status: "open", createdBy: "x", canManage: false, entries: [entry("rae", "Rae Lin"), entry("sam", "Sam Ortiz")] } };
  show(<TaskCheckoffPanel client={{ rpc: vi.fn(async () => ({ data: list, error: null })) }} taskId="t" memberId="me" />);
  await screen.findAllByRole("button", { name: en("taskCheckoff.addNote") });
  press(en("taskCheckoff.addNote"), 0);
  type(await screen.findByLabelText(en("taskCheckoff.note")), "Call Rae after six");
  press(en("taskCheckoff.addNote"), 0); // Sam's: Rae's is open
  expect(screen.getAllByLabelText(en("taskCheckoff.note")).map(node => node.value)).toEqual(["Call Rae after six", ""]);
});
