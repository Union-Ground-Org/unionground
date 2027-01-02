import { confirmChange } from "./helpers/confirmChange.js";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApprovalProvider } from "../src/features/adminApprovals/ApprovalProvider.jsx";
import { ApprovalsCard } from "../src/features/adminApprovals/ApprovalsCard.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";
import { GroupTimeZonesProvider } from "../src/lib/groupTimeZones.js";
import { AdminView } from "../src/views/AdminView.jsx";
import { DirectoryCard } from "../src/components/AdminCommandCenter.jsx";
import { ChapterMembershipCard } from "../src/components/ChapterLifecycleAdmin.jsx";
import { ChapterAccessPanel } from "../src/features/chapterAccess/ChapterAccessPanel.jsx";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";

const rule = "features.admin_desk.two_person_rule";
function request(fields = {}) {
  return {
    id: "request", kind: "grant_organization_admin", status: "pending", targetName: "Taylor", targetUserId: "target",
    requestedBy: "other", requestedByName: "Morgan", canDecide: true, canCancel: false, approvers: [{ name: "Sam" }],
    requestedAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 86400000).toISOString(), ...fields,
  };
}

const refusal = { code: "42501", hint: "admin-approval-required" };
const member = { userId: "target", fullName: "Fictional Lee", initials: "FL", chapterId: "north", chapterName: "North", roles: [] };
function show(rows, { enabled = true, admins = 2, api = {}, actor = "me", answer, desk = false, children, list, lang = "en" } = {}) {
  const data = { member: { id: actor, chapterId: "north", chapterName: "North", organizationId: "org", organizationRoles: ["admin"] },
    organizationConfiguration: { switches: { [rule]: enabled } } };
  const rpc = vi.fn(async (name, args) => {
    if (name === "list_admin_approval_requests") return list ? list() : { data: { requests: rows, admins, enabled } };
    return answer ? answer(name, args) : { error: { hint: "no-approver" } };
  });
  const result = render(<LanguageProvider lang={lang}>
    <GroupTimeZonesProvider value={{ zones: { released: true, organization: { timeZone: "America/Denver" }, personTimeZone: "America/Chicago", units: [], chapters: [] } }}>
      <ApprovalProvider data={data} client={{ rpc }}>
        {children ?? (desk ? <AdminView data={data} api={api} onNotice={vi.fn()} /> : <ApprovalsCard api={api} />)}
      </ApprovalProvider>
    </GroupTimeZonesProvider>
  </LanguageProvider>);
  return { rpc, ...result };
}

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

async function checkOffer(rpc, subject, expected) {
  const dialog = await screen.findByRole("dialog", { name: "Approvals" });
  expect(dialog).toHaveTextContent(subject);
  expect(rpc).not.toHaveBeenCalledWith("request_admin_approval", expect.anything());
  fireEvent.click(within(dialog).getByRole("button", { name: "Ask another Admin to approve" }));
  expect(rpc).toHaveBeenCalledWith("request_admin_approval", {
    p_request_key: expect.any(String), p_target_user: null, p_chapter_id: null, p_details: {}, ...expected,
  });
  expect(await within(dialog).findByRole("alert")).toHaveTextContent("No other Admin");
}

describe("second Admin approvals", () => {
  it("does not claim that a reset failed when the connection drops after approval", async () => {
    const row = request({ kind: "reset_admin_mfa" });
    const api = { resetMfa: vi.fn().mockRejectedValue(new TypeError("Failed to fetch")) };
    show([row], { api, answer: () => ({ data: { request: { ...row, status: "approved", decidedBy: "me" } } }) });
    fireEvent.click(await screen.findByText("Approve"));
    expect(await screen.findByRole("alert")).toHaveTextContent("We couldn’t confirm the change. Refresh approvals");
    expect(api.resetMfa).toHaveBeenCalledOnce();
  });

  it("saves a slow one-use download even after leaving the card", async () => {
    const row = request({ requestedBy: "me", kind: "full_export", exportKind: "member_directory_csv", status: "used",
      downloadExpiresAt: new Date(Date.now() + 900000).toISOString() });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    vi.stubGlobal("URL", class extends URL { static createObjectURL() { return "blob:demo"; } static revokeObjectURL() {} });
    let deliver;
    const pending = new Promise(resolve => { deliver = resolve; });
    const { unmount } = show([row], { answer: () => pending });
    const download = await screen.findByText("Download");
    vi.useFakeTimers();
    fireEvent.click(download);
    await act(() => vi.advanceTimersByTimeAsync(11000));
    expect(download).toHaveAttribute("aria-busy", "true");
    unmount();
    await act(async () => deliver({ data: { csv: "A,B" } }));
    expect(click).toHaveBeenCalledOnce();
  });

  it("waits for both the decision and the reset response, even when each takes over ten seconds", async () => {
    const row = request({ kind: "reset_admin_mfa" });
    let decide, finish;
    const result = new Promise(resolve => { decide = resolve; });
    const api = { resetMfa: vi.fn(() => new Promise(resolve => { finish = resolve; })) };
    show([row], { api, answer: () => result });
    const approve = await screen.findByText("Approve");
    vi.useFakeTimers();
    fireEvent.click(approve);
    await act(() => vi.advanceTimersByTimeAsync(11000));
    await act(async () => decide({ data: { request: { ...row, status: "approved", decidedBy: "me" } } }));
    expect(api.resetMfa).toHaveBeenCalledOnce();
    await act(() => vi.advanceTimersByTimeAsync(11000));
    expect(approve).toHaveAttribute("aria-busy", "true");
    await act(async () => finish({ notified: true, removed: 1 }));
    expect(screen.getByText(/Two-step sign-in was removed/)).toBeVisible();
  });

  it("keeps the list during a focus refresh and never substitutes raw IDs for missing labels", async () => {
    const id = "11111111-2222-4333-8444-555555555555";
    const rows = [
      request({ kind: "invite_admin", chapterId: id, unitId: id, targetUserId: null, targetName: null, inviteName: "Lee" }),
      request({ id: "schedule", kind: "full_export", exportKind: "coordination_schedule", scheduleId: id }),
      request({ id: "target", targetName: null, targetUserId: id }),
    ];
    let finish;
    const list = vi.fn().mockResolvedValueOnce({ data: { requests: rows, enabled: true } })
      .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const { container } = show([], { list });
    expect(screen.getByText("Loading approvals…")).toBeVisible();
    await screen.findByText(/Unit name unavailable/);
    fireEvent.focus(window);
    expect(list).toHaveBeenCalledTimes(2);
    expect(screen.getByText(/the selected campaign/)).toBeVisible();
    expect(container).not.toHaveTextContent(id);
    expect(screen.queryByText("Loading approvals…")).toBeNull();
    await act(async () => finish({ data: { enabled: true, requests: [] } }));
    expect(screen.getByText("No requests to show.")).toBeVisible();
  });

  it.each(["grant_organization_admin", "reset_admin_mfa"])("offers %s for the selected member on the desk", async kind => {
    const api = {
      loadDesk: async () => fallbackData.adminDesk,
      loadAdministrativeEvidence: async () => ({ fieldNoteBlocks: [], packets: [], actions: [], history: [] }),
      loadFormTemplates: async () => [], searchMembers: async () => [member],
      grantRole: vi.fn().mockRejectedValue(refusal), resetMfa: vi.fn().mockRejectedValue({ code: refusal.hint }),
    };
    const { rpc } = show([], { desk: true, api });
    await screen.findAllByText("Alex Rivera");
    const access = within(document.getElementById("admin-access"));
    fireEvent.change(access.getByRole("searchbox"), { target: { value: "Lee" } });
    fireEvent.click(access.getByRole("button", { name: "Search" }));
    await access.findByRole("button", { name: /Reset two-step sign-in for Fictional Lee/ });
    if (kind === "grant_organization_admin") {
      fireEvent.change(access.getByLabelText("Access role to grant"), { target: { value: "admin" } });
      fireEvent.click(access.getByRole("button", { name: /Grant organization-wide Admin to Fictional Lee/ }));
      confirmChange();
    } else {
      fireEvent.click(access.getByRole("button", { name: /Reset two-step sign-in for Fictional Lee/ }));
      fireEvent.click(screen.getByRole("button", { name: /Confirm two-step sign-in reset for Fictional Lee/ }));
    }
    await checkOffer(rpc, member.fullName, { p_kind: kind, p_target_user: member.userId });
  });

  it("offers the chapter grant from chapter membership with the chosen chapter name", async () => {
    const api = { setChapterRole: vi.fn().mockRejectedValue(refusal) };
    const organization = { scope: "organization", chapters: [{ id: "south", name: "South Harbor" }] };
    const { rpc } = show([], { children: <ChapterMembershipCard directory={{ items: [member] }} organization={organization} api={api} /> });
    for (const [label, value] of [["Worker", member.userId], ["Campaign", "south"], ["Campaign role", "admin"]]) {
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    }
    fireEvent.click(screen.getByRole("button", { name: "Grant role" }));
    await checkOffer(rpc, "Make Fictional Lee an Admin of South Harbor", {
      p_kind: "grant_chapter_admin", p_target_user: member.userId, p_chapter_id: "south",
    });
  });

  it("offers the chapter grant from access settings", async () => {
    const workspace = {
      policy: { steward_breadth: "chapter" }, members: [{ id: member.userId, name: member.fullName }],
      units: [], committees: [], grants: [], roles: [], settings: [], grantableRoles: ["admin"],
    };
    const client = { rpc: async name => name === "get_chapter_access_workspace" ? { data: workspace } : { error: refusal } };
    const { rpc } = show([], { children: <ChapterAccessPanel client={client} chapterId="north" /> });
    const form = (await screen.findByLabelText("Access role")).closest("form");
    fireEvent.change(form.elements.member, { target: { value: member.userId } });
    fireEvent.change(form.elements.role, { target: { value: "admin" } });
    fireEvent.click(screen.getByRole("button", { name: "Give access" }));
    confirmChange();
    await checkOffer(rpc, "Make Fictional Lee an Admin of North", {
      p_kind: "grant_chapter_admin", p_target_user: member.userId, p_chapter_id: "north",
    });
  });

  it.each(["en", "es"])("reports an unsupported directory download and a successful retry with approvals off (%s)", async lang => {
    const api = { loadMemberDirectory: vi.fn(), exportMemberDirectory: vi.fn().mockResolvedValue({ csv: "A,B", rowCount: 1 }) };
    const initial = { items: [member], context: { organizationId: "org", chapterId: "north" } };
    const { rpc } = show([], { enabled: false, lang, children: <DirectoryCard initial={initial} api={api} /> });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    vi.stubGlobal("URL", class extends URL { static createObjectURL = undefined; });
    const button = screen.getByRole("button", { name: t(lang, "admin.command.directoryExport") });
    fireEvent.click(button);
    expect(await screen.findByRole("alert")).toHaveTextContent(t(lang, "pulse.downloadError"));
    const success = t(lang, "admin.command.directoryExported", { count: 1 });
    expect(screen.queryByText(success)).toBeNull();
    expect(click).not.toHaveBeenCalled();
    vi.stubGlobal("URL", class extends URL { static createObjectURL() { return "blob:demo"; } static revokeObjectURL() {} });
    fireEvent.click(button);
    expect(await screen.findByText(success)).toBeVisible();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(click).toHaveBeenCalledOnce();
    expect(api.exportMemberDirectory).toHaveBeenCalledWith(initial.context, lang);
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each(["en", "es"])("does not consume a one-use CSV without download support or report a failed save as success (%s)", async lang => {
    const row = request({ requestedBy: "me", kind: "full_export", exportKind: "member_directory_csv", status: "used",
      downloadExpiresAt: new Date(Date.now() + 900000).toISOString() });
    const disableDownloads = () => vi.stubGlobal("URL", class extends URL { static createObjectURL = undefined; });
    disableDownloads();
    const { rpc } = show([row], { lang, answer() {
      disableDownloads();
      row.downloadExpiresAt = null;
      return { data: { csv: "A,B" } };
    } });
    const download = await screen.findByText(t(lang, "admin.approval.download"));
    fireEvent.click(download);
    expect(await screen.findByRole("alert")).toHaveTextContent(t(lang, "pulse.downloadError"));
    expect(rpc.mock.calls.every(([name]) => name === "list_admin_approval_requests")).toBe(true);
    vi.unstubAllGlobals();
    await waitFor(() => expect(download).toBeEnabled());
    fireEvent.click(download);
    await waitFor(() => expect(download).not.toBeInTheDocument());
    expect(screen.getByRole("alert")).toHaveTextContent(t(lang, "pulse.downloadError"));
    expect(screen.queryByText(t(lang, "admin.approval.downloaded"))).toBeNull();
    expect(rpc.mock.calls.filter(([name]) => name === "download_admin_approval_export")).toHaveLength(1);
  });

  it("offers the directory CSV in the reader's language", async () => {
    const api = { loadMemberDirectory: vi.fn(), exportMemberDirectory: vi.fn().mockRejectedValue(refusal) };
    const initial = { items: [member], context: { organizationId: "org", chapterId: "north" } };
    const { rpc } = show([], { children: <DirectoryCard initial={initial} api={api} /> });
    fireEvent.click(screen.getByRole("button", { name: "Export as CSV" }));
    await checkOffer(rpc, "Export the whole worker directory as CSV", {
      p_kind: "full_export", p_details: { exportKind: "member_directory_csv", locale: "en" },
    });
  });

  it("does not read the list or show the card while held", () => {
    const { rpc, container } = show([], { enabled: false });
    expect(container).toBeEmptyDOMElement();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("asks only on press with the submitted invitation choices, names approvers and lets the requester cancel", async () => {
    const rows = [];
    const unitId = "11111111-2222-4333-8444-555555555555";
    const chapter = { id: "north", name: "North", grantsAccess: true };
    const api = {
      loadDesk: async () => ({ ...fallbackData.adminDesk, invitations: { chapter, chapters: [chapter], items: [] } }),
      loadAdministrativeEvidence: async () => ({ fieldNoteBlocks: [], packets: [], actions: [], history: [] }),
      loadFormTemplates: async () => [], listChapterUnits: async () => [{ id: unitId, chapterId: "north", name: "Unit A" }],
      inviteMember: vi.fn().mockRejectedValue({ code: "admin-approval-required" }),
    };
    const { rpc } = show(rows, { api, desk: true, answer(name) {
      if (name === "request_admin_approval") rows.push(request({ kind: "invite_admin", requestedBy: "me", canCancel: true, canDecide: false }));
      if (name === "cancel_admin_approval") rows[0].status = "cancelled";
      return { data: { request: rows[0] } };
    } });
    const form = within((await screen.findByRole("heading", { name: "Invite a worker" })).closest("article"));
    await form.findByRole("option", { name: /Unit A/ });
    for (const [label, value] of [["Full name", "Fictional Lee"], ["Email address", "lee@example.org"], ["Starting access", "admin"], ["Unit or worksite (optional)", unitId], ["Invitation language", "es"]]) {
      fireEvent.change(form.getByLabelText(label), { target: { value } });
    }
    fireEvent.click(form.getByRole("button", { name: "Send invitation" }));
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.getByText(/Invite Fictional Lee/)).toHaveTextContent("North · lee@example.org · Unit: Unit A");
    expect(rpc).not.toHaveBeenCalledWith("request_admin_approval", expect.anything());
    fireEvent.click(dialog.getByText("Ask another Admin to approve"));
    expect(await dialog.findByText(/Waiting for approval/)).toHaveTextContent("Can approve: Sam");
    expect(rpc).toHaveBeenCalledWith("request_admin_approval", expect.objectContaining({
      p_kind: "invite_admin", p_chapter_id: "north", p_details: { fullName: "Fictional Lee", email: "lee@example.org", locale: "es", unitId },
    }));
    fireEvent.click(dialog.getByRole("button", { name: /Close/ }));
    const card = within(await screen.findByRole("article", { name: "Approvals" }));
    expect(card.queryByText("Approve")).toBeNull();
    fireEvent.click(card.getByText("Cancel"));
    expect(rpc).toHaveBeenCalledWith("cancel_admin_approval", { p_request_id: "request" });
    await waitFor(() => expect(card.queryByText("Cancel")).toBeNull());
  });

  it.each(["invite_admin", "reset_admin_mfa"])("finishes %s only as the approving Admin", async kind => {
    const row = request({ kind, chapterId: "north", inviteName: "Lee", inviteEmail: "lee@example.org", locale: "es", unitId: "unit" });
    const api = { inviteMember: vi.fn(), resetMfa: vi.fn() };
    const { rpc } = show([row], { api, answer: () => ({ data: { request: { ...row, status: "approved", decidedBy: "me" } } }) });
    fireEvent.click(await screen.findByText("Approve"));
    expect(rpc).toHaveBeenCalledWith("decide_admin_approval", { p_request_id: row.id, p_approve: true });
    if (kind === "invite_admin") await waitFor(() => expect(api.inviteMember).toHaveBeenCalledWith({
      email: "lee@example.org", fullName: "Lee", chapterId: "north", initialRole: "admin", locale: "es", unitId: "unit",
    }));
    else await waitFor(() => expect(api.resetMfa).toHaveBeenCalledWith("target"));
  });

  it("does not run a reset won by a different approver", async () => {
    const row = request({ kind: "reset_admin_mfa" });
    const api = { resetMfa: vi.fn() };
    show([row], { api, answer: () => ({ data: { request: { ...row, status: "approved", decidedBy: "someone-else" } } }) });
    fireEvent.click(await screen.findByText("Approve"));
    await screen.findByText(/still needs to complete/);
    expect(api.resetMfa).not.toHaveBeenCalled();
  });

  it.each([["export-hourly-limit", /hourly export limit/], ["export-row-limit", /exceeds the row limit/]])(
    "explains %s without offering a decision, keeping cancellation available", async (decisionHint, message) => {
      const row = request({ kind: "full_export", exportKind: "filtered", canDecide: false, decisionHint });
      show([row, { ...row, id: "mine", requestedBy: "me", canCancel: true }]);
      expect(await screen.findAllByText(message)).toHaveLength(2);
      expect(screen.queryByText("Approve")).toBeNull();
      expect(screen.queryByText("Refuse")).toBeNull();
      expect(screen.getByText("Cancel")).toBeVisible();
    });

  it("follows the list after a session ends between reading and approving", async () => {
    const row = request({ kind: "full_export", exportKind: "filtered" });
    show([row], { answer: () => {
      row.canDecide = false;
      row.decisionHint = "requester-session-ended";
      return { error: { code: "42501", hint: row.decisionHint } };
    } });
    fireEvent.click(await screen.findByText("Approve"));
    await waitFor(() => expect(screen.getAllByText(/session ended/)).toHaveLength(2));
    expect(screen.queryByText("Approve")).toBeNull();
    expect(screen.queryByText("Refuse")).toBeNull();
  });

  it("shows the solo rule and explains when the file is no longer available", async () => {
    show([request({ requestedBy: "me", kind: "full_export", exportKind: "filtered", status: "used", downloadExpiresAt: null })], { admins: 1 });
    expect(await screen.findByText(/Full exports must wait/)).toHaveTextContent("Union Ground support");
    expect(screen.getByText(/download has expired/)).toBeVisible();
    expect(screen.queryByText("Download")).toBeNull();
  });

  it.each(["filtered", "member_directory_csv"])("downloads the requester's %s snapshot once without rebuilding it", async exportKind => {
    const row = request({ requestedBy: "me", kind: "full_export", exportKind, status: "used", downloadExpiresAt: new Date(Date.now() + 900000).toISOString() });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    vi.stubGlobal("URL", class extends URL { static createObjectURL() { return "blob:demo"; } static revokeObjectURL() {} });
    const { rpc } = show([row, { ...row, id: "foreign", requestedBy: "other" }], { answer() {
      row.downloadExpiresAt = null;
      return { data: { csv: "A,B", format: "json", receiptId: "receipt", rows: [] } };
    } });
    fireEvent.click(await screen.findByText("Download"));
    await screen.findByText("Download started.");
    expect(click).toHaveBeenCalledOnce();
    expect(rpc.mock.calls.filter(([name]) => !name.startsWith("list_"))).toEqual([["download_admin_approval_export", { p_request_id: row.id }]]);
    expect(screen.queryByText("Download")).toBeNull();
  });
});
