import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { InstitutionalRecordsPanel } from "../src/features/institutionalRecords/InstitutionalRecordsPanel.jsx";
import { expectHeldWriteFocus, expectOneWriteFromOneTick } from "./helpers/busyWriteFocus.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { loadInstitutionalArchive } from "../src/lib/institutionalRecordsApi.js";

// Tooling ledger 400: the shared rpc mock carries reads too (a reload that
// lands inside the tick); only writes count toward the one-write rule.
const isRpcWrite = (name) => !/^(get|list|load|search)_/.test(String(name));

const workspace = {
  canManage: true,
  canExport: true,
  records: [
    {
      id: "minutes-1",
      record_type: "minutes",
      lifecycle_status: "published",
      title: "April membership meeting",
      body: "Members approved the training calendar.",
      occurred_at: "2026-04-10T18:00:00.000Z",
      version: 2,
      attendance: [{ userId: "member-1", status: "present" }],
      versions: [{ version: 1, lifecycle_status: "draft" }, { version: 2, lifecycle_status: "published" }],
      dispatch: { delivered: 14 },
    },
    {
      id: "milestone-1",
      record_type: "milestone",
      lifecycle_status: "published",
      title: "Safety committee established",
      body: "The first committee charter was adopted.",
      occurred_at: "2024-01-10T18:00:00.000Z",
      version: 1,
      pinned_at: "2024-01-10T18:00:00.000Z",
    },
    {
      id: "decision-1",
      record_type: "decision",
      lifecycle_status: "published",
      title: "Training calendar approved",
      body: "Delegates approved quarterly steward training.",
      occurred_at: "2025-01-20T18:00:00.000Z",
      version: 1,
      gap_note: "No formal votes were scheduled during the summer recess.",
    },
    {
      id: "legacy-contact-1",
      record_type: "management_contact",
      lifecycle_status: "published",
      title: "Earlier management contact",
      body: "Recorded before the standalone contact ledger launched.",
      occurred_at: "2024-02-15T18:00:00.000Z",
      version: 1,
    },
  ],
  contacts: [{
    id: "contact-1",
    contact_kind: "member",
    channel: "phone",
    purpose: "Scheduling follow-up",
    summary: "Confirmed the next check-in.",
    case_id: "case-1",
    task_id: "task-1",
    subjectName: "Jordan Lee",
    occurred_at: "2026-08-25T16:00:00.000Z",
  }],
  roster: [{ userId: "member-1", name: "Jordan Lee" }],
  exportRuns: [{ id: "export-1", format: "csv", row_count: 12, created_at: "2026-08-29T12:00:00.000Z" }],
};
const timelineWorkspace = { ...workspace, chapterId: "chapter-1", organizationId: "org-1", timeZone: "America/Chicago" };
const contactsWorkspace = { ...timelineWorkspace, canContacts: true };

function renderSurface({ rpcOverride, archiveRead, onNotice = vi.fn(), data = workspace, lang = "en", canStaff = true } = {}) {
  const archiveQuery = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    in: vi.fn().mockReturnThis(),
    not: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    range: vi.fn(archiveRead),
  };
  const client = {
    from: vi.fn(() => archiveQuery),
    rpc: vi.fn(async (name, args) => {
      const overridden = await rpcOverride?.(name, args);
      if (overridden) return overridden;
      if (name === "get_institutional_records_workspace") return { data, error: null };
      // #12290: archived minutes come from the server read that uses the
      // archive write's own authority; decisions and milestones stay a table read.
      if (name === "list_archived_chapter_minutes" && archiveRead) return archiveRead(args);
      if (["save_institutional_record", "save_scoped_institutional_record"].includes(name)) return { data: { saved: true }, error: null };
      if (name === "save_chapter_contact_log") return { data: { saved: true }, error: null };
      if (name === "request_filtered_organization_export") return { data: { receiptId: "receipt-2", format: "csv", domains: ["members"], rowCount: 1, expiresAt: "2026-08-30T12:15:00.000Z", rows: [] }, error: null };
      throw new Error(`Unexpected RPC: ${name}`);
    }),
  };
  const rendered = render(
    <LanguageProvider lang={lang}>
      <InstitutionalRecordsPanel timeZone="America/New_York" client={client} canStaff={canStaff} onNotice={onNotice} />
    </LanguageProvider>,
  );
  return { ...rendered, client, onNotice, archiveQuery };
}

describe("institutional records staff workspace", () => {
  it.each([
    ["en", "Read the meeting minutes, decisions, and milestones your campaign has published."],
    ["es", "Lee las actas, decisiones e hitos que ha publicado tu campaña."],
  ])("describes the published records a member can read (%s)", (lang, publishedRecords) => {
    renderSurface({ lang, canStaff: false, data: { ...workspace, canManage: false, canExport: false } });
    expect(screen.getByText(publishedRecords, { exact: false })).toBeVisible();
  });

  it("hides record authoring when Member is selected even if the server confirms an account-level office", async () => {
    const {client}=renderSurface({canStaff:false});
    await screen.findByText("April membership meeting");
    expect(screen.queryByRole("button",{name:"New minutes"})).toBeNull();
    expect(screen.queryByRole("button",{name:"Edit"})).toBeNull();
    expect(client.rpc.mock.calls.some(([name])=>name==="get_minutes_pre_event_notices")).toBe(false);
  });
  it("keeps an existing chapter record unscoped when an officer edits it", async () => {
    const data = { ...workspace, chapterId: "chapter", organizationId: "org", canManageUnscoped: true, recordScopes: [], records: [workspace.records[0]] };
    const { client } = renderSurface({ data, rpcOverride: async (name) => name === "save_scoped_institutional_record" ? { data: { saved: true } } : null });
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(client.rpc).toHaveBeenCalledWith("save_scoped_institutional_record", expect.objectContaining({ p_access_unit_id: null, p_access_committee_id: null })));
  });

  it("requires an explicit scope when the workspace supplies no active scoped choices", async () => {
    const { client } = renderSurface({ data: { ...workspace, canManageUnscoped: false, recordScopes: [] } });
    fireEvent.click(await screen.findByRole("button", { name: "New minutes" }));
    const dialog = within(screen.getByRole("dialog"));
    const scope = dialog.getByLabelText("Access scope");
    expect(scope).toBeRequired();
    expect(scope.selectedIndex).toBe(-1);
    expect(scope.checkValidity()).toBe(false);
    fireEvent.change(dialog.getByLabelText("Title"), { target: { value: "April minutes" } });
    fireEvent.change(dialog.getByLabelText("Record"), { target: { value: "The members voted." } });
    fireEvent.click(dialog.getByRole("button", { name: "Publish" }));
    await act(async () => {});
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(client.rpc.mock.calls.filter(([name]) => isRpcWrite(name))).toEqual([]);
  });

  it.each([
    ["unit:u", true], ["committee:c", true], ["unit:retained", true],
    ["unit:u", false], ["committee:c", false],
  ])("preserves a saved %s scope when editing, with scope choices %s", async (scope, choices) => {
    const [kind, id] = scope.split(":");
    const row = { ...workspace.records[0], access_unit_id: kind === "unit" ? id : null, access_committee_id: kind === "committee" ? id : null };
    const data = { ...workspace, chapterId: "chapter", organizationId: "org", canManageUnscoped: true, records: [row],
      recordScopes: choices ? [{ role: "secretary", unitId: "u", name: "Garage", records: true }, { role: "records", committeeId: "c", name: "Safety", records: true }, { role: "secretary", unitId: "disabled", name: "No records permission", records: false }] : [] };
    const { client } = renderSurface({ data, rpcOverride: async (name) => name === "save_scoped_institutional_record" ? { data: { saved: true } } : null });
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    const dialog = screen.getByRole("dialog");
    if (choices) {
      expect(within(dialog).getByLabelText("Access scope")).toHaveValue(scope);
      if (id === "retained") expect(within(dialog).getByRole("option", { name: "Current scope" })).toBeInTheDocument();
    } else expect(within(dialog).queryByLabelText("Access scope")).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(client.rpc).toHaveBeenCalledWith("save_scoped_institutional_record", expect.objectContaining({
      p_access_unit_id: row.access_unit_id, p_access_committee_id: row.access_committee_id,
      p_expected_chapter: "chapter", p_expected_organization: "org", p_expected_version: 2,
    })));
  });

  it("keeps a records office out of contacts and binds scoped publishing to its loaded campaign", async () => {
    const data = { ...workspace, chapterId: "chapter", organizationId: "org", canContacts: false, canManageUnscoped: false,
      recordScopes: [{ role: "secretary", unitId: "u", name: "Garage", records: true }, { role: "records", committeeId: "c", name: "Safety", records: true }],
      records: workspace.records.filter((record) => record.record_type === "minutes").map((record) => ({ ...record, canManage: false })), contacts: [] };
    const { client } = renderSurface({ data, rpcOverride: async (name) => name === "save_scoped_institutional_record" ? { data: { saved: true } } : null });
    await screen.findByText("April membership meeting"); expect(screen.queryByRole("button", { name: "Contact log" })).not.toBeInTheDocument(); expect(screen.queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "New minutes" }));
    const dialog = screen.getByRole("dialog"); expect(within(dialog).getByLabelText("Access scope")).toHaveValue("unit:u");
    fireEvent.change(within(dialog).getByLabelText("Access scope"), { target: { value: "committee:c" } });
    fireEvent.change(within(dialog).getByLabelText("Title"), { target: { value: "Safety minutes" } }); fireEvent.change(within(dialog).getByLabelText("Record"), { target: { value: "Meeting record" } }); fireEvent.change(within(dialog).getByLabelText("Date and time"), { target: { value: "2026-10-31T12:00" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Publish" }));
    await waitFor(() => expect(client.rpc).toHaveBeenCalledWith("save_scoped_institutional_record", expect.objectContaining({ p_access_committee_id: "c", p_access_unit_id: null, p_expected_chapter: "chapter", p_expected_organization: "org" })));
  });
  // save_chapter_minutes saves through save_institutional_record, which keeps
  // the record's stored scope, so a location change carries the stored scope.
  it("saves a changed minutes location through the minutes save when the scope is unchanged", async () => {
    const row = { ...workspace.records[0], access_unit_id: "u", access_committee_id: null };
    const data = { ...workspace, chapterId: "chapter", organizationId: "org", canManageUnscoped: true, records: [row],
      recordScopes: [{ role: "secretary", unitId: "u", name: "Garage", records: true }, { role: "records", committeeId: "c", name: "Safety", records: true }] };
    const { client } = renderSurface({ data, rpcOverride: async (name) => name === "save_chapter_minutes" ? { data: { saved: true } } : null });
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Location"), { target: { value: "Union hall" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(client.rpc).toHaveBeenCalledWith("save_chapter_minutes", expect.objectContaining({ p_record_id: "minutes-1", p_location: "Union hall", p_expected_version: 2 })));
    expect(client.rpc.mock.calls.map(([name]) => name)).not.toContain("save_scoped_institutional_record");
  });

  it("creates new scoped minutes with a location in their scope, then saves the location and action there", async () => {
    const data = { ...workspace, chapterId: "chapter", organizationId: "org", canManageUnscoped: false, records: [],
      recordScopes: [{ role: "secretary", unitId: "u", name: "Garage", records: true }] };
    const { client } = renderSurface({ data, rpcOverride: async (name) => (
      name === "save_scoped_institutional_record" ? { data: { id: "minutes-new", version: 1, access_unit_id: "u" } }
        : name === "save_chapter_minutes" ? { data: { id: "minutes-new", version: 2 } } : null) });
    fireEvent.click(await screen.findByRole("button", { name: "New minutes" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByLabelText("Access scope")).toHaveValue("unit:u");
    fireEvent.change(within(dialog).getByLabelText("Title"), { target: { value: "Garage minutes" } });
    fireEvent.change(within(dialog).getByLabelText("Record"), { target: { value: "Meeting record" } });
    fireEvent.change(within(dialog).getByLabelText("Date and time"), { target: { value: "2026-10-31T12:00" } });
    fireEvent.change(within(dialog).getByLabelText("Location"), { target: { value: "Union hall" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Publish" }));
    await waitFor(() => expect(client.rpc).toHaveBeenCalledWith("save_chapter_minutes", expect.objectContaining({
      p_record_id: "minutes-new", p_expected_version: 1, p_location: "Union hall", p_action: "publish" })));
    expect(client.rpc).toHaveBeenCalledWith("save_scoped_institutional_record", expect.objectContaining({
      p_record_id: null, p_action: "save", p_access_unit_id: "u", p_access_committee_id: null, p_expected_chapter: "chapter" }));
    const names = client.rpc.mock.calls.map(([name]) => name);
    expect(names.indexOf("save_scoped_institutional_record")).toBeLessThan(names.indexOf("save_chapter_minutes"));
  });

  // A database from before #16468 refuses the call with a key before any write.
  const unknownRpc = (name, args) => {
    const signature = Object.keys(args).sort().join(", ");
    return { data: null, status: 404, error: { code: "PGRST202", message: `Could not find the function public.${name}(${signature}) in the schema cache`,
      details: `Searched for the function public.${name} with parameters ${signature} or with a single unnamed json/jsonb parameter, but no matches were found in the schema cache.` } };
  };

  it("exposes the complete staff workflow without mixing member-only controls", async () => {
    renderSurface();
    expect(await screen.findByText("April membership meeting")).toBeInTheDocument();
    expect(screen.getByText("Delivered to 14")).toBeInTheDocument();
    expect(screen.getByText("1 attendance entries")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Timeline" }));
    expect(screen.getByText("History gaps")).toBeInTheDocument();
    expect(screen.getByText(/days without a recorded milestone or decision/)).toBeInTheDocument();
    expect(screen.getByText("No formal votes were scheduled during the summer recess.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Contact log" }));
    expect(screen.getByText("Scheduling follow-up")).toBeInTheDocument();
    expect(screen.getByText("Jordan Lee")).toBeInTheDocument();
    expect(screen.getByText("Earlier management contact")).toBeInTheDocument();
    expect(screen.getByText("Earlier contact record")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Exports" }));
    expect(screen.getByRole("button", { name: "Build and download" })).toBeInTheDocument();
    expect(screen.getByText("Recent export receipts")).toBeInTheDocument();
  });

  it("tracks the selected record type and only gathers attendance for minutes", async () => {
    const { client } = renderSurface();
    await screen.findByText("April membership meeting");
    fireEvent.click(screen.getByRole("button", { name: "New minutes" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Attendance")).toBeInTheDocument();

    fireEvent.change(within(dialog).getByRole("combobox", { name: "Record type" }), { target: { value: "milestone" } });
    expect(within(dialog).queryByText("Attendance")).not.toBeInTheDocument();
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Title" }), { target: { value: "New chapter office" } });
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Record" }), { target: { value: "Members opened a permanent meeting space." } });
    fireEvent.change(within(dialog).getByLabelText("Date and time"), { target: { value: "2026-08-29T13:00" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Publish" }));

    await waitFor(() => expect(client.rpc).toHaveBeenCalledWith("save_scoped_institutional_record", expect.objectContaining({
      p_operation_id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      p_record_type: "milestone",
      p_action: "publish",
      p_attendance: [],
    })));
  });

  it("preserves authorized case and task links when a contact is edited", async () => {
    const { client } = renderSurface();
    await screen.findByText("April membership meeting");
    fireEvent.click(screen.getByRole("button", { name: "Contact log" }));
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Save" }));

    await waitFor(() => expect(client.rpc).toHaveBeenCalledWith("save_chapter_contact_log", expect.objectContaining({
      p_contact_id: "contact-1",
      p_case_id: "case-1",
      p_task_id: "task-1",
    })));
  });

  it("hides staff-only attendance and delivery chips from members, whose payload always carries zero placeholders", async () => {
    const memberRecord = { ...workspace.records[0], attendance: [], versions: [], dispatch: { delivered: 0, failed: 0 } };
    renderSurface({ data: { canManage: false, canExport: false, records: [memberRecord], contacts: [], roster: [], exportRuns: [] } });
    expect(await screen.findByText("April membership meeting")).toBeInTheDocument();
    expect(screen.queryByText(/attendance entries/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Delivered to/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
  });

  it("renders a no-client member fallback without staff controls", () => {
    render(<LanguageProvider lang="en"><InstitutionalRecordsPanel
      fallbackRecords={[{ id: "fallback-1", record_type: "meeting", title: "Fallback meeting", body: "Published fallback.", occurred_at: "2026-08-01T12:00:00.000Z" }]}
    /></LanguageProvider>);
    expect(screen.getByText("Fallback meeting")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Refresh" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Contact log" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Exports" })).not.toBeInTheDocument();
  });

  it("shows a workspace load failure and can retry", async () => {
    let calls = 0;
    const { client } = renderSurface({ rpcOverride: async (name) => {
      if (name !== "get_institutional_records_workspace") return null;
      calls += 1;
      return calls === 1 ? { data: null, error: { message: "Workspace unavailable", code: "503" } } : { data: workspace, error: null };
    } });
    expect(await screen.findByRole("alert")).toHaveTextContent("The campaign record could not be loaded.");
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(await screen.findByText("April membership meeting")).toBeInTheDocument();
    expect(client.rpc.mock.calls.filter(([name]) => name === "get_institutional_records_workspace")).toHaveLength(2);
  });
});

// MINUTES-NOTIFICATION-REFRESH-OPEN-CHAPTER-RECORD (#3998): activating a minutes
// notice while the records page is already open must reload the workspace and
// show Minutes. The notice's source-chapter match and the backend's
// authorization are decided before the intent reaches the panel.
describe("minutes notification opened on an already-open chapter record", () => {
  const RECORD_PATH = "/m/organize/record";
  const newMinutes = {
    id: "minutes-2",
    record_type: "minutes",
    lifecycle_status: "published",
    title: "May membership meeting",
    body: "Members approved the summer schedule.",
    occurred_at: "2026-05-14T18:00:00.000Z",
    version: 1,
  };
  const refreshedWorkspace = { ...workspace, records: [newMinutes, ...workspace.records] };

  function mountedPanel() {
    let current = workspace;
    const client = {
      rpc: vi.fn(async (name) => {
        if (name === "get_institutional_records_workspace") return { data: current, error: null };
        throw new Error(`Unexpected RPC: ${name}`);
      }),
    };
    const view = (openIntent) => (
      <LanguageProvider lang="en">
        <InstitutionalRecordsPanel timeZone="America/New_York" client={client} openIntent={openIntent} />
      </LanguageProvider>
    );
    const rendered = render(view(null));
    return { ...rendered, client, view, publish: () => { current = refreshedWorkspace; } };
  }
  const loads = (client) => client.rpc.mock.calls.filter(([name]) => name === "get_institutional_records_workspace").length;

  it("reloads the workspace and returns to Minutes when a notice is opened with the panel mounted", async () => {
    const { client, rerender, view, publish } = mountedPanel();
    await screen.findByText("April membership meeting");
    fireEvent.click(screen.getByRole("button", { name: "Timeline" }));
    expect(screen.getByRole("button", { name: "Timeline" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByText("May membership meeting")).not.toBeInTheDocument();
    expect(loads(client)).toBe(1);

    publish();
    rerender(view({ id: 1, path: RECORD_PATH }));
    expect(await screen.findByText("May membership meeting")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Minutes" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Timeline" })).toHaveAttribute("aria-pressed", "false");
    expect(loads(client)).toBe(2);
  });

  it("refreshes again for a repeated notice, but not for the same intent re-rendered", async () => {
    const { client, rerender, view } = mountedPanel();
    await screen.findByText("April membership meeting");
    rerender(view({ id: 1, path: RECORD_PATH }));
    await waitFor(() => expect(loads(client)).toBe(2));
    rerender(view({ id: 1, path: RECORD_PATH }));
    expect(loads(client)).toBe(2);
    rerender(view({ id: 2, path: RECORD_PATH }));
    await waitFor(() => expect(loads(client)).toBe(3));
  });

  it("mounts normally from another page: the intent already present at mount adds no second load", async () => {
    let current = workspace;
    const client = { rpc: vi.fn(async () => ({ data: current, error: null })) };
    render(<LanguageProvider lang="en"><InstitutionalRecordsPanel timeZone="America/New_York" client={client} openIntent={{ id: 7, path: RECORD_PATH }} /></LanguageProvider>);
    await screen.findByText("April membership meeting");
    expect(loads(client)).toBe(1);
    expect(screen.getByRole("button", { name: "Minutes" })).toHaveAttribute("aria-pressed", "true");
  });

  it("ignores an intent for another destination", async () => {
    const { client, rerender, view } = mountedPanel();
    await screen.findByText("April membership meeting");
    fireEvent.click(screen.getByRole("button", { name: "Timeline" }));
    rerender(view({ id: 1, path: "/m/somewhere/else" }));
    expect(loads(client)).toBe(1);
    expect(screen.getByRole("button", { name: "Timeline" })).toHaveAttribute("aria-pressed", "true");
  });

  it("is wired from the notification dialog through App and the hub, in memory only", () => {
    const app = readFileSync("src/App.jsx", "utf8");
    const hub = readFileSync("src/views/ProductHubView.jsx", "utf8");
    expect(app).toContain("setNotificationOpenIntent({ id: opening, path: target.path })");
    expect(app).toContain("notificationOpenIntent={notificationOpenIntent}");
    expect(app).toContain("const [notificationOpenIntent, setNotificationOpenIntent] = useState(null);");
    expect(hub).toContain("openIntent={notificationOpenIntent}");
  });
});

// An editor's Save stays focusable while its write runs.
describe("institutional record editors keep focus while they save", () => {
  it("keeps the contact editor's Save focused while the contact is saved, and saves it once", async () => {
    const { client } = renderSurface();
    await screen.findByText("April membership meeting");
    fireEvent.click(screen.getByRole("button", { name: "Contact log" }));
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const saves = () => client.rpc.mock.calls.filter(([name]) => name === "save_chapter_contact_log").length;
    await expectHeldWriteFocus(client.rpc, within(screen.getByRole("dialog")).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(saves()).toBe(1));
  });
});

// Each records lock refuses a second write started in the same
// tick, before busy commits (Main's `if (busy) return` reads a stale busy).
describe("institutional record writes started twice in one tick", () => {
  it("saves a record once when Save draft and Publish are activated in one tick", async () => {
    const row = { ...workspace.records[0], access_unit_id: "u", access_committee_id: null };
    const data = { ...workspace, chapterId: "chapter", organizationId: "org", canManageUnscoped: true, records: [row],
      recordScopes: [{ role: "secretary", unitId: "u", name: "Garage", records: true }] };
    const { client } = renderSurface({ data, rpcOverride: async (name) => name === "save_chapter_minutes" ? { data: { saved: true } } : null });
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    const dialog = screen.getByRole("dialog");
    const save = within(dialog).getByRole("button", { name: "Save draft" });
    const publish = within(dialog).getByRole("button", { name: /^Publish/ });
    await expectOneWriteFromOneTick(client.rpc, [() => fireEvent.click(save), () => fireEvent.click(publish)], { isWrite: isRpcWrite });
  });

  it("saves a contact once when its Save is activated twice in one tick", async () => {
    const { client } = renderSurface();
    await screen.findByText("April membership meeting");
    fireEvent.click(screen.getByRole("button", { name: "Contact log" }));
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const save = within(screen.getByRole("dialog")).getByRole("button", { name: "Save" });
    await expectOneWriteFromOneTick(client.rpc, [() => fireEvent.click(save), () => fireEvent.click(save)], { isWrite: isRpcWrite });
    await waitFor(() => expect(client.rpc.mock.calls.filter(([name]) => name === "save_chapter_contact_log")).toHaveLength(1));
  });

  it("builds one export when Build and download is activated twice in one tick", async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    vi.stubGlobal("URL", { ...URL, createObjectURL: vi.fn(() => "blob:institutional-export"), revokeObjectURL: vi.fn() });
    try {
      const { client } = renderSurface();
      await screen.findByText("April membership meeting");
      fireEvent.click(screen.getByRole("button", { name: "Exports" }));
      fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-08-01" } });
      fireEvent.change(screen.getByLabelText("Through"), { target: { value: "2026-08-30" } });
      const build = screen.getByRole("button", { name: "Build and download" });
      await expectOneWriteFromOneTick(client.rpc, [() => fireEvent.click(build), () => fireEvent.click(build)], { isWrite: isRpcWrite });
      expect(client.rpc.mock.calls.filter(([name]) => name === "request_filtered_organization_export")).toHaveLength(1);
    } finally {
      click.mockRestore();
      vi.unstubAllGlobals();
    }
  });
});

describe("archived decisions and milestones", () => {
  it.each([
    [false, true],
    [true, false],
  ])("does not expose the archive without the staff hat and workspace permission (%s, %s)", async (canStaff, canManage) => {
    const { client } = renderSurface({ data: { ...timelineWorkspace, canManage }, canStaff });
    fireEvent.click(screen.getByRole("button", { name: "Timeline" }));
    await screen.findByRole("heading", { name: "Organization timeline" });
    expect(screen.queryByRole("button", { name: "Archived decisions and milestones" })).toBeNull();
    expect(client.from).not.toHaveBeenCalled();
  });
});

describe("archived contacts", () => {
  it("does not offer the contacts archive to someone who may not read the contact log", async () => {
    const { client } = renderSurface({ data: { ...contactsWorkspace, canContacts: false } });
    await screen.findByRole("button", { name: "Minutes" });
    expect(screen.queryByRole("button", { name: "Contact log" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Archived contacts" })).toBeNull();
    expect(client.rpc.mock.calls.some(([name]) => name === "list_archived_chapter_contacts")).toBe(false);
  });
});

describe("archived minutes read", () => {
const rpcClient = (reply) => ({ rpc: vi.fn(async () => reply), from: vi.fn() });
  it("asks the server for one page past the window and reports whether more remain", async () => {
    const rows = Array.from({ length: 26 }, (_, index) => ({ id: `m-${index}`, record_type: "minutes" }));
    const client = rpcClient({ data: rows, error: null });
    const page = await loadInstitutionalArchive(client, "chapter-1", 1, "minutes", "org-1");
    expect(client.rpc).toHaveBeenCalledWith("list_archived_chapter_minutes", {
      p_expected_chapter: "chapter-1", p_expected_organization: "org-1", p_offset: 25, p_limit: 26,
    });
    expect(client.from).not.toHaveBeenCalled();
    expect(page.records).toHaveLength(25);
    expect(page.hasNext).toBe(true);
  });

  it("refuses to read without the chapter and organization it was opened in", async () => {
    const client = rpcClient({ data: [], error: null });
    await expect(loadInstitutionalArchive(client, "chapter-1", 0, "minutes", null)).rejects.toThrow("Minutes are missing their archive context");
    await expect(loadInstitutionalArchive(client, null, 0, "minutes", "org-1")).rejects.toThrow("Minutes are missing their archive context");
    expect(client.rpc).not.toHaveBeenCalled();
  });

  it("does not mistake a malformed reply for an empty list", async () => {
    await expect(loadInstitutionalArchive(rpcClient({ data: { records: [] }, error: null }), "chapter-1", 0, "minutes", "org-1"))
      .rejects.toThrow("Record archive did not return a list");
  });

  it("keeps decisions and milestones on their table read, and refuses a malformed reply there too", async () => {
    const query = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), in: vi.fn().mockReturnThis(),
      not: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(), range: vi.fn(async () => ({ data: { records: [] }, error: null })) };
    const client = { rpc: vi.fn(), from: vi.fn(() => query) };
    await expect(loadInstitutionalArchive(client, "chapter-1", 0, "timeline", "org-1")).rejects.toThrow("Record archive did not return a list");
    expect(query.in).toHaveBeenCalledWith("record_type", ["decision", "milestone"]);
    expect(client.rpc).not.toHaveBeenCalled();
  });
});

// A date in these editors is on the campaign's clock, like the list beside
// them, whatever the device says; the form names that clock.
describe("the editors' dates are on the campaign's clock", () => {
  const show = ({ timeZone = "Pacific/Honolulu", data = contactsWorkspace, lang = "en", reply = { data: { saved: true }, error: null } } = {}) => {
    const rpc = vi.fn(async (name) => (name === "get_institutional_records_workspace" ? { data, error: null } : reply));
    const view = render(<LanguageProvider lang={lang}><InstitutionalRecordsPanel client={{ from: vi.fn(), rpc }} canStaff onNotice={vi.fn()} timeZone={timeZone ?? "America/New_York"} entryZone={timeZone} /></LanguageProvider>);
    return { ...view, saved: (name) => rpc.mock.calls.filter(([called]) => called === name).map(([, args]) => args) };
  };
  const open = async (title) => {
    fireEvent.click(within((await screen.findByText(title)).closest("article, li")).getByRole("button", { name: /Edit/ }));
    return within(screen.getByRole("dialog"));
  };

  it.each([
    ["Pacific/Honolulu", "2026-04-10T08:00", "2026-04-10T19:30:00.000Z"],
    ["America/New_York", "2026-04-10T14:00", "2026-04-10T13:30:00.000Z"],
    ["Asia/Tokyo", "2026-04-11T03:00", "2026-04-10T00:30:00.000Z"],
  ])("shows and saves a record's time as %s reads it", async (timeZone, shown, sent) => {
    const { saved } = show({ timeZone });
    const dialog = await open("April membership meeting");
    const field = dialog.getByLabelText("Date and time");
    expect(field).toHaveValue(shown);
    expect(document.getElementById(field.getAttribute("aria-describedby"))).toHaveTextContent(/^Times here are in /);
    fireEvent.change(field, { target: { value: "2026-04-10T09:30" } });
    fireEvent.submit(field.form);
    await waitFor(() => expect(saved("save_scoped_institutional_record")).toHaveLength(1));
    expect(saved("save_scoped_institutional_record")[0].p_occurred_at).toBe(sent);
  });

  it("sends a date nobody changed back as the moment that is stored, seconds included", async () => {
    const stored = { ...contactsWorkspace, records: [{ ...contactsWorkspace.records[0], occurred_at: "2026-04-10T18:00:42.000Z" }] };
    const { saved } = show({ data: stored });
    const dialog = await open("April membership meeting");
    fireEvent.change(dialog.getByLabelText("Title"), { target: { value: "April meeting" } });
    fireEvent.submit(dialog.getByLabelText("Title").form);
    await waitFor(() => expect(saved("save_scoped_institutional_record")).toHaveLength(1));
    expect(saved("save_scoped_institutional_record")[0].p_occurred_at).toBe("2026-04-10T18:00:42.000Z");
  });

  it("sends no time the campaign's clock skips", async () => {
    const { saved } = show({ timeZone: "America/New_York" });
    const dialog = await open("April membership meeting");
    const field = dialog.getByLabelText("Date and time");
    fireEvent.input(field, { target: { value: "2026-03-08T02:30" } });
    expect(field.validity.valid).toBe(false);
    fireEvent.submit(field.form);
    expect(saved("save_scoped_institutional_record")).toEqual([]);
  });

  it.each([["en", /stays as it is/], ["es", /se queda como está/]])("keeps a stored date while the campaign's clock is unknown, and says so (%s)", async (lang, words) => {
    const { saved, container } = show({ timeZone: null, lang });
    await screen.findByText("April membership meeting");
    fireEvent.click(within(screen.getByText("April membership meeting").closest("article, li")).getByRole("button", { name: /Edit/ }));
    const form = screen.getByRole("dialog").querySelector("form");
    expect(form).toHaveTextContent(words);
    fireEvent.submit(form);
    await waitFor(() => expect(saved("save_scoped_institutional_record")).toHaveLength(1));
    expect(saved("save_scoped_institutional_record")[0].p_occurred_at).toBe("2026-04-10T18:00:00.000Z");
    expect(container).toBeTruthy();
  });

  it("lists a record under the campaign's day, not the device's", async () => {
    const late = { ...contactsWorkspace, records: [{ ...contactsWorkspace.records[0], occurred_at: "2026-04-11T05:00:00.000Z" }] };
    show({ data: late });
    expect((await screen.findByText("April membership meeting")).closest("article, li")).toHaveTextContent("Apr 10, 2026");
  });
});
