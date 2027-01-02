import { confirmChange } from "./helpers/confirmChange.js";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { catalogue } from "../src/lib/i18n.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AdminView } from "../src/views/AdminView.jsx";
import { WorkspacePages } from "../src/components/WorkspacePages.jsx";
import { demoDeskTrends } from "../src/components/staffDesk/demoDeskTrends.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { GroupTimeZonesProvider, normalizeGroupTimeZones } from "../src/lib/groupTimeZones.js";
import { t } from "../src/lib/i18n.js";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";
import { expectOneWriteFromOneTick, expectReadyRetryAfterThrowAtOnce, expectHeldWriteFocus } from "./helpers/busyWriteFocus.js";
import { expectRefusedEveryWay } from "./helpers/blockedPress.js";
import { zonedDateTimeInputToIso } from "../src/lib/localDateTime.js";
import { readFileSync } from "node:fs";

function makeApi(overrides = {}) {
  return {
    loadDesk: vi.fn().mockResolvedValue(JSON.parse(JSON.stringify(fallbackData.adminDesk))),
    loadTrends: vi.fn(async (unit) => demoDeskTrends("admin", unit)),
    grantRole: vi.fn().mockResolvedValue({ granted: true }),
    revokeRole: vi.fn().mockResolvedValue({ revoked: true }),
    searchMembers: vi.fn().mockResolvedValue([]),
    createEvent: vi.fn().mockResolvedValue({ created: true }),
    updateEvent: vi.fn().mockResolvedValue({ updated: true }),
    closeGovernance: vi.fn().mockResolvedValue({ updated: true }),
    loadFormTemplates: vi.fn().mockResolvedValue([]),
    upsertFormTemplate: vi.fn().mockResolvedValue({ key: "demo", version: 1, active: true }),
    deactivateFormTemplate: vi.fn().mockResolvedValue({ key: "demo", active: false }),
    reactivateFormTemplate: vi.fn().mockResolvedValue({ key: "demo", active: true }),
    updateOrganizationSetting: vi.fn().mockResolvedValue({ updated: true }),
    updateOrganizationLabel: vi.fn().mockResolvedValue({ updated: true }),
    loadFailedLoginInbox: vi.fn().mockResolvedValue({ items: [], openLast24Hours: 0, attentionThreshold: 5 }),
    dispositionFailedLoginAttempt: vi.fn().mockResolvedValue({ updated: true }),
    loadAdministrativeEvidence: vi.fn().mockResolvedValue({
      fieldNoteBlocks: [], packets: [], actions: [], history: [],
    }),
    addFieldNoteEvidence: vi.fn().mockResolvedValue({ created: true }),
    draftFieldNotePacket: vi.fn().mockResolvedValue({ created: true }),
    executeAdministrativeObjectAction: vi.fn().mockResolvedValue({ created: true }),
    ...overrides,
  };
}

function renderAdmin(lang = "en", overrides = {}) {
  const api = overrides.api || makeApi();
  const onNotice = overrides.onNotice || vi.fn();
  const data = overrides.data || {
    member: { initials: "AR", chapterName: "Harborview Care United", organizationRoles: ["admin"] },
  };
  render(
    <LanguageProvider lang={lang}><GroupTimeZonesProvider value={{ ready: true, zones: overrides.zones ?? { released: false } }}>
      <AdminView data={data} api={api} onNotice={onNotice} demo={overrides.demo} sampleLive={overrides.sampleLive} securityOffered={overrides.securityOffered} />
    </GroupTimeZonesProvider></LanguageProvider>,
  );
  return { api, onNotice };
}

describe("admin view", () => {
  it.each(["chapter", "organization", null])("gates directory role tools on the current server scope (%s) despite cached Admin roles", async scope => {
    const desk = { ...fallbackData.adminDesk, organization: scope && { scope, chapters: [] },
      memberDirectory: { items: [{ userId: "bo", fullName: "Bo Park", roles: [] }] } };
    renderAdmin("en", { api: makeApi({ loadDesk: async () => desk, directoryRoles: {} }) });
    const directory = within((await screen.findByRole("heading", { name: "Worker directory" })).closest("article"));
    expect(directory.getByText("Bo Park")).toBeVisible();
    const actions = directory.queryAllByRole("button", { name: /Change roles|Offboard Bo/ });
    expect(actions).toHaveLength(scope === "organization" ? 2 : 0);
  });

  // Record #13252: the Admin figures count events
  // held, staff roles granted and admin actions recorded in each period, from
  // the desk's period read, in place of counts of capped lists.
  it.each([
    ["en", ["Meetings held", "Staff roles granted", "Admin actions recorded"], "Show by"],
    ["es", ["Reuniones realizadas", "Roles de personal asignados", "Acciones de administración registradas"], "Mostrar por"],
  ])("names the Admin period figures in %s", async (lang, labels, unitLegend) => {
    renderAdmin(lang, { data: { member: { initials: "AR", chapterName: "Fixture campaign", organizationId: "fixture-org", organizationRoles: ["admin"], chapterRoles: ["admin"] } } });
    const region = await screen.findByRole("region", { name: lang === "es" ? "Cifras del escritorio" : "Desk figures" });
    for (const label of labels) expect(await within(region).findByRole("article", { name: label })).toBeVisible();
    expect(screen.getByRole("group", { name: unitLegend })).toBeVisible();
    expect(screen.queryByText(lang === "es" ? "Puestos de personal" : "Staff seats")).toBeNull();
  });

  it.each([
    ["en", "Enter at least 2 characters to search."],
    ["es", "Ingresa al menos 2 caracteres para buscar."],
  ])("explains the minimum in each admin member search (%s)", async (lang, reason) => {
    const searchRecoveryMembers = vi.fn().mockResolvedValue([]);
    const { api } = renderAdmin(lang, { api: makeApi({ searchRecoveryMembers }), sampleLive: true });
    await screen.findAllByText("Alex Rivera");
    const searches = [
      ["#admin-access .xus-searchrow", api.searchMembers],
      ["#admin-signin-recovery .xus-recovery-search", searchRecoveryMembers],
    ];
    for (const [selector, lookup] of searches) {
      const form = document.querySelector(selector);
      const field = form.querySelector("input");
      const button = form.querySelector('button[type="submit"]');
      fireEvent.change(field, { target: { value: " A " } });
      expectRefusedEveryWay(button, reason, () => lookup.mock.calls.length > 0);
      const previousAlert = within(form).getByRole("alert");
      fireEvent.submit(form);
      expect(within(form).getByRole("alert")).not.toBe(previousAlert);
      fireEvent.change(field, { target: { value: "Al" } });
      expect(button).not.toHaveAttribute("aria-disabled");
      fireEvent.click(button);
      await waitFor(() => expect(lookup).toHaveBeenCalledExactlyOnceWith("Al"));
      lookup.mockClear();
    }
  });

  it.each([["en", "Campaign chair of the campaign or of the organization"], ["es", "Presidencia de una campaña o de la organización"]])("describes the unscoped MFA roster access without guessing the grant scope (%s)", async (lang, label) => {
    const seed = JSON.parse(JSON.stringify(fallbackData.adminDesk));
    seed.mfa.staff = [{ userId: "fictional-lead", fullName: "Fictional Access Member", initials: "FM", roles: ["vp"], totpVerified: true }];
    renderAdmin(lang, { api: makeApi({ loadDesk: vi.fn().mockResolvedValue(seed) }) });
    expect(await screen.findByText(label)).toBeInTheDocument();
  });

  it("keeps the Events desk on the same current SAMPLE event list as workers", () => {
    const memberUpcoming = fallbackData.events.filter((event) => !event.isPast);
    expect(fallbackData.adminDesk.events.map((event) => event.id)).toEqual(memberUpcoming.map((event) => event.id));
    expect(fallbackData.adminDesk.events.every((event) => new Date(event.startsAt).getTime() > Date.now())).toBe(true);
  });

  it("renders the roster, events with their check-in codes, and the audit trail", async () => {
    renderAdmin();
    // Roster and the MFA status card both list staff, so names appear twice.
    expect((await screen.findAllByText("Alex Rivera")).length).toBeGreaterThan(0);
    expect(screen.getByText("SG-MEET7")).toBeInTheDocument();
    expect(screen.getByText(/42 going/)).toBeInTheDocument();
    expect(screen.getAllByText(/0 checked in/)).toHaveLength(3);
    // Audit sentences use the same translated role labels as the chips.
    expect(screen.getByText("Alex Rivera granted Campaign lead to Jordan Patel")).toBeInTheDocument();
    expect(screen.getByText("Alex Rivera created meeting “Caseload-relief rally”")).toBeInTheDocument();
    expect(screen.getByText("Campaign chair reviews")).toBeInTheDocument();
    // Reviews name the issue by its reference only; a title, type or step the
    // row still carries is not shown.
    expect(screen.getByText(/^Issue reference ISS-2291 — Issue reviewed by Taylor Morgan/)).toBeInTheDocument();
    expect(screen.queryByText(/ISS-2291 ·/)).toBeNull();
  });

  it.each([
    ["en", "No Campaign chair issue reviews in this campaign yet."],
    ["es", "La Presidencia de campaña aún no ha revisado ningún asunto."],
  ])("names the chapter scope when the President review list is empty (%s)", async (lang, copy) => {
    const seed = { ...fallbackData.adminDesk, leadershipReviews: [] };
    renderAdmin(lang, { api: makeApi({ loadDesk: vi.fn().mockResolvedValue(seed) }) });
    expect(await screen.findByText(copy)).toBeInTheDocument();
  });

  // #16232: every review of a case is listed, and a failed read can be tried again.
  it.each(["en", "es"])("reads Campaign chair reviews again after a failed read, and lists a case once for each review (%s)", async (lang) => {
    const row = (reviewerName, reviewedAt) => ({ caseId: "case-9", caseReference: "GR-9", caseStep: "Step 2", reviewerName, reviewedAt });
    const loadDesk = vi.fn()
      .mockResolvedValueOnce({ ...fallbackData.adminDesk, leadershipReviews: null })
      .mockResolvedValue({ ...fallbackData.adminDesk, leadershipReviews: [row("Newer Reviewer", "2026-12-20T15:00:00Z"), row("Earlier Reviewer", "2026-12-01T15:00:00Z")] });
    renderAdmin(lang, { api: makeApi({ loadDesk }) });
    const note = await screen.findByText(catalogue[lang]["admin.leadershipReviewsUnavailable"]);
    fireEvent.click(within(note.parentElement).getByRole("button", { name: catalogue[lang]["app.tryAgain"] }));
    expect(await screen.findByText(/GR-9 .* Newer Reviewer/)).toBeInTheDocument();
    expect(screen.getByText(/GR-9 .* Earlier Reviewer/)).toBeInTheDocument();
  });

  it.each(["en", "es"])("names no step in a campaign chair review (%s)", async (lang) => {
    const row = (caseReference, caseStep) => ({ caseId: caseReference, caseReference, caseStep, reviewerName: "Fictional Reviewer", reviewedAt: "2026-12-20T15:00:00Z" });
    renderAdmin(lang, { api: makeApi({ loadDesk: vi.fn().mockResolvedValue({ ...fallbackData.adminDesk, leadershipReviews: [row("GR-9", null), row("GR-10", "Loudermill")] }) }) });
    expect(await screen.findByText(/GR-9 — .*Fictional Reviewer/)).toBeInTheDocument();
    expect(screen.getByText(/GR-10 — .*Fictional Reviewer/)).toBeInTheDocument();
    expect(document.getElementById("admin-leadership-reviews")).not.toHaveTextContent(/Loudermill/);
    expect(document.getElementById("admin-leadership-reviews")).not.toHaveTextContent(catalogue[lang]["coordinator.stepUnnamed"]);
  });

  // #16420: a review whose reviewer name is missing shows the name unavailable label.
  it.each(["en", "es"])("shows the name unavailable label when a President review has no reviewer name (%s)", async (lang) => {
    const seed = {
      ...fallbackData.adminDesk,
      leadershipReviews: [{ caseId: "case-9", caseReference: "GR-9", caseStep: "Step 2", reviewedBy: null, reviewerName: null, reviewedAt: "2026-12-20T15:00:00Z" }],
    };
    renderAdmin(lang, { api: makeApi({ loadDesk: vi.fn().mockResolvedValue(seed) }) });
    expect(await screen.findByText(new RegExp(`GR-9 .* ${catalogue[lang]["admin.leadershipReviewNameUnavailable"]}`))).toBeInTheDocument();
  });

  it.each([
    ["en", ["Alex Rivera cancelled meeting “Member meeting”", "Alex Rivera restored meeting “Member meeting”", "Alex Rivera deleted meeting “Member meeting”"]],
    ["es", ["Alex Rivera canceló la reunión “Member meeting”", "Alex Rivera restauró la reunión “Member meeting”", "Alex Rivera eliminó la reunión “Member meeting”"]],
  ])("renders EVT-06 event lifecycle audit verbs in %s without raw action slugs", async (lang, expected) => {
    const seed = JSON.parse(JSON.stringify(fallbackData.adminDesk));
    seed.audit = ["cancel_event", "restore_event", "delete_event"].map((action, index) => ({
      id: `audit-event-${index}`,
      action,
      actorName: "Alex Rivera",
      detail: { title: "Member meeting" },
      createdLabel: "Aug 12",
    }));
    renderAdmin(lang, { api: makeApi({ loadDesk: vi.fn().mockResolvedValue(seed) }) });
    for (const sentence of expected) expect(await screen.findByText(sentence)).toBeInTheDocument();
    for (const slug of ["cancel_event", "restore_event", "delete_event"]) expect(screen.queryByText(slug)).not.toBeInTheDocument();
  });

  // Union Ground has no reward economy, so the reward verbs have no audit
  // sentence any more; a legacy reward row still never prints its raw slug.
  it("renders the remaining security, Compass, and chapter audit vocabulary and hides legacy reward slugs", async () => {
    const seed = JSON.parse(JSON.stringify(fallbackData.adminDesk));
    const actions = [
      ["reset_mfa", { factorsRemoved: 2 }],
      ["recover_signin_address", {}],
      ["recover_signin_address_failed", {}],
      ["claim_reward", { item: "Chapter mug" }],
      ["grant_reward", { item: "Chapter mug" }],
      ["revoke_reward", { item: "Chapter mug" }],
      ["fulfill_reward", { item: "Chapter mug", to: "Jordan Bell" }],
      ["set_staff_mfa_policy", { requireStaffMfa: true }],
      ["set_compass_ai_enabled", { enabled: true }],
      ["set_compass_ai_role_limit", { role: "steward", hourlyLimit: 12 }],
      ["attest_compass_ai_provider", { status: "revoked" }],
      ["create_chapter", { chapterId: "chapter-new" }],
      ["update_chapter", { chapterId: "chapter-new" }],
    ];
    seed.audit = actions.map(([action, detail], index) => ({
      id: `audit-extra-${index}`,
      action,
      actorName: "Alex Rivera",
      targetName: "Jordan Bell",
      detail,
      createdLabel: "Aug 13",
    }));
    renderAdmin("en", { api: makeApi({ loadDesk: vi.fn().mockResolvedValue(seed) }) });
    const auditHeading = await screen.findByRole("heading", { name: "Recent admin activity" });
    const auditCard = auditHeading.closest("article");
    for (const [action] of actions) expect(screen.queryByText(action)).not.toBeInTheDocument();
    expect(auditCard.querySelectorAll(".xus-arow")).toHaveLength(6);
    fireEvent.click(within(auditCard).getByRole("button", { name: "Show more (7 remaining)" }));
    expect(auditCard.querySelectorAll(".xus-arow")).toHaveLength(12);
    fireEvent.click(within(auditCard).getByRole("button", { name: "Show more (1 remaining)" }));
    expect(auditCard.querySelectorAll(".xus-arow")).toHaveLength(actions.length);
  });

  it("lets an admin set status only with a written data-rights response", async () => {
    const { api, onNotice } = renderAdmin();
    expect(await screen.findByText("Darnell Brooks · Export")).toBeInTheDocument();
    const save = screen.getByRole("button", { name: "Save response" });
    expect(save).toHaveAttribute("aria-disabled", "true");
    expect(save).toHaveAccessibleDescription("Choose the outcome.");
    fireEvent.change(within(document.getElementById("admin-governance")).getByLabelText("Status"), { target: { value: "fulfilled" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Written response" }), { target: { value: "Your export is ready in the secure portal." } });
    fireEvent.click(save);
    await vi.waitFor(() => expect(api.closeGovernance).toHaveBeenCalledWith("governance-demo-1", "fulfilled", "Your export is ready in the secure portal."));
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith("Data-rights request updated"));
  });

  // Tooling ledger 813: the desk read after a save is not awaited. Until it
  // brings the new status the row shows the outcome the server just
  // confirmed, never the status from before the save.
  it("shows a saved outcome on its row while the desk read is still running", async () => {
    const seed = JSON.parse(JSON.stringify(fallbackData.adminDesk));
    const loadDesk = vi.fn().mockResolvedValueOnce(seed).mockImplementation(() => new Promise(() => {}));
    renderAdmin("en", { api: makeApi({ loadDesk }) });
    expect(await screen.findByText("Darnell Brooks · Export")).toBeInTheDocument();
    const governance = within(document.getElementById("admin-governance"));
    fireEvent.change(governance.getByLabelText("Status"), { target: { value: "fulfilled" } });
    fireEvent.change(governance.getByLabelText("Written response"), { target: { value: "Your export is ready in the secure portal." } });
    fireEvent.click(governance.getByRole("button", { name: "Save response" }));
    expect(await governance.findByText("Your export is ready in the secure portal.", { selector: "blockquote" })).toBeInTheDocument();
    expect(governance.getByText("Jul 25, 2026, 12:00 PM EDT")).toBeInTheDocument();
    expect(governance.getByText("Fulfilled", { selector: ".sg-chip" })).toBeInTheDocument();
    expect(governance.queryByLabelText("Status")).not.toBeInTheDocument();
    expect(governance.queryByLabelText("Written response")).not.toBeInTheDocument();
    expect(governance.getByRole("button", { name: "Reopen to change the outcome" })).toBeInTheDocument();
  });

  it("lets the desk read take over a saved outcome once it carries the new status", async () => {
    const seed = JSON.parse(JSON.stringify(fallbackData.adminDesk));
    const newer = JSON.parse(JSON.stringify(seed));
    newer.governance[0].status = "denied";
    newer.governance[0].response = "Denied by another administrator.";
    const loadDesk = vi.fn().mockResolvedValueOnce(seed).mockImplementation(async () => JSON.parse(JSON.stringify(newer)));
    renderAdmin("en", { api: makeApi({ loadDesk }) });
    expect(await screen.findByText("Darnell Brooks · Export")).toBeInTheDocument();
    const governance = within(document.getElementById("admin-governance"));
    fireEvent.change(governance.getByLabelText("Status"), { target: { value: "reviewing" } });
    fireEvent.change(governance.getByLabelText("Written response"), { target: { value: "We are on it." } });
    fireEvent.click(governance.getByRole("button", { name: "Save response" }));
    expect(await governance.findByText("Denied by another administrator.")).toBeInTheDocument();
    expect(governance.getByText("Jul 25, 2026, 12:00 PM EDT")).toBeInTheDocument();
    expect(governance.getByText("Denied", { selector: ".sg-chip" })).toBeInTheDocument();
    expect(governance.queryByText("We are on it.")).not.toBeInTheDocument();
  });

  it("starts an open request's Status select on the status it already has", async () => {
    const seed = JSON.parse(JSON.stringify(fallbackData.adminDesk));
    seed.governance[0].status = "reviewing";
    seed.governance[0].response = "We are gathering your forms.";
    renderAdmin("en", { api: makeApi({ loadDesk: vi.fn().mockResolvedValue(seed) }) });
    expect(await screen.findByText("We are gathering your forms.")).toBeInTheDocument();
    const governance = within(document.getElementById("admin-governance"));
    expect(governance.getByLabelText("Status")).toHaveValue("reviewing");
    expect(governance.queryByRole("button", { name: "Reopen to change the outcome" })).not.toBeInTheDocument();
  });

  it.each([["fulfilled", "Fulfilled"], ["denied", "Denied"], ["cancelled", "Cancelled"]])("shows a %s request's outcome and sent response read-only until an admin reopens it", async (status, label) => {
    const seed = JSON.parse(JSON.stringify(fallbackData.adminDesk));
    seed.governance[0].response = "We sent the export on Monday.";
    seed.governance[0].status = status;
    const api = makeApi({ loadDesk: vi.fn().mockResolvedValue(seed) });
    renderAdmin("en", { api });
    expect(await screen.findByText("We sent the export on Monday.")).toBeInTheDocument();
    const governance = within(document.getElementById("admin-governance"));
    expect(governance.getByText("Jul 25, 2026, 12:00 PM EDT")).toBeInTheDocument();
    // #12826 (U01-63): the status is a chip beside the request's name.
    expect(governance.getByText(label, { selector: ".sg-chip" })).toBeInTheDocument();
    // Closed: no outcome select, no empty response box, no save under the
    // answer that was already sent.
    expect(governance.queryByLabelText("Status")).not.toBeInTheDocument();
    expect(governance.queryByLabelText("Written response")).not.toBeInTheDocument();
    expect(governance.queryByRole("button", { name: "Save response" })).not.toBeInTheDocument();
    expect(api.closeGovernance).not.toHaveBeenCalled();

    // Reopening is the deliberate step; Cancel puts the request back.
    fireEvent.click(governance.getByRole("button", { name: "Reopen to change the outcome" }));
    expect(governance.getByLabelText("Status")).toHaveValue(status);
    expect(governance.getByLabelText("Written response")).toHaveValue("");
    // "Cancelled" is the member's own step, never an outcome an Admin can set, so that reopened request still needs one.
    expect(governance.getByRole("button", { name: "Save response" })).toHaveAccessibleDescription(status === "cancelled" ? "Choose the outcome." : "Write the response.");
    fireEvent.click(governance.getByRole("button", { name: "Cancel" }));
    expect(governance.queryByLabelText("Status")).not.toBeInTheDocument();
    expect(governance.getByText("We sent the export on Monday.")).toBeInTheDocument();
  });

  it("shows a prior written response and resaves with an admin-chosen status", async () => {
    const seed = JSON.parse(JSON.stringify(fallbackData.adminDesk));
    seed.governance[0].response = "We sent the export on Monday.";
    seed.governance[0].status = "fulfilled";
    const api = makeApi({ loadDesk: vi.fn().mockResolvedValue(seed) });
    renderAdmin("en", { api });
    expect(await screen.findByText("We sent the export on Monday.")).toBeInTheDocument();
    // Draft starts blank even though a response already exists — resaving
    // requires writing a fresh one, not silently repeating the old text.
    const governance = within(document.getElementById("admin-governance"));
    fireEvent.click(governance.getByRole("button", { name: "Reopen to change the outcome" }));
    expect(governance.getByLabelText("Written response")).toHaveValue("");
    fireEvent.change(governance.getByLabelText("Status"), { target: { value: "denied" } });
    fireEvent.change(governance.getByLabelText("Written response"), { target: { value: "Denied: retention window expired." } });
    fireEvent.click(governance.getByRole("button", { name: "Save response" }));
    await vi.waitFor(() => expect(api.closeGovernance).toHaveBeenCalledWith("governance-demo-1", "denied", "Denied: retention window expired."));
  });

  it("renders data-rights requests as unavailable — not empty — when their reader fails", async () => {
    const seed = JSON.parse(JSON.stringify(fallbackData.adminDesk));
    seed.governance = null;
    const api = makeApi({ loadDesk: vi.fn().mockResolvedValue(seed) });
    renderAdmin("en", { api });
    await screen.findAllByText("Alex Rivera");
    expect(screen.getByText("Data-rights requests could not be loaded.")).toBeInTheDocument();
    expect(screen.queryByText("No data-rights requests.")).not.toBeInTheDocument();
  });

  it("shows the empty state when there are no data-rights requests", async () => {
    const seed = JSON.parse(JSON.stringify(fallbackData.adminDesk));
    seed.governance = [];
    const api = makeApi({ loadDesk: vi.fn().mockResolvedValue(seed) });
    renderAdmin("en", { api });
    await screen.findAllByText("Alex Rivera");
    expect(screen.getByText("No data-rights requests.")).toBeInTheDocument();
  });

  // BUG-UG-PAGES-FAIL-HARD-ON-MISSING-OR-SLOW-FUNCTION-20261003: an
  // admin write that timed out used to toast the driver's sentence.
  it.each([
    ["57014", "canceling statement due to statement timeout", "error.serviceBusy"],
    ["23514", "new row violates a database constraint", "rpcError.checkViolation"],
  ])("explains role-grant refusal %s without the database text", async (code, raw, reasonKey) => {
    const { MemberApiError } = await import("../src/lib/memberApiError.js");
    const api = makeApi({
      searchMembers: vi.fn().mockResolvedValue([{ userId: "member-jb", fullName: "Jordan Bell", initials: "JB", memberSince: 2023, roles: [] }]),
      grantRole: vi.fn().mockRejectedValue(new MemberApiError("Grant role", { code, message: raw })),
    });
    const { onNotice } = renderAdmin("en", { api });
    await screen.findAllByText("Alex Rivera");
    const access = within(document.getElementById("admin-access"));
    fireEvent.change(access.getByRole("searchbox", { name: "Search workers by name (min 2 characters)" }), { target: { value: "Jor" } });
    fireEvent.click(access.getByRole("button", { name: "Search" }));
    await access.findByRole("button", { name: "Grant a role to Jordan Bell — With the campaign since 2023 — Worker ID ending JB" });
    fireEvent.change(screen.getByLabelText("Access role to grant"), { target: { value: "coordinator" } });
    fireEvent.click(access.getByRole("button", { name: "Grant organization-wide Campaign lead to Jordan Bell — With the campaign since 2023 — Worker ID ending JB" }));
    confirmChange();
    await vi.waitFor(() => expect(onNotice).toHaveBeenCalledWith(t("en", reasonKey)));
    expect(onNotice.mock.calls.flat().join(" ")).not.toContain(raw);
  });

  it.each([
    ["en", "Require for all workers", "Turn on two-step sign-in for your own account before requiring it for workers."],
    ["es", "Exigir para todos los trabajadores", "Activa el inicio de sesión en dos pasos en tu cuenta antes de exigirlo a los trabajadores."],
  ])("names the missing admin two-step requirement in %s", async (lang, button, notice) => {
    const api = makeApi({
      setMemberMfaPolicy: vi.fn().mockRejectedValue(Object.assign(new Error("admin with two-step required"), { code: "42501" })),
    });
    const { onNotice } = renderAdmin(lang, { api });
    await screen.findAllByText("Alex Rivera");
    fireEvent.click(screen.getByRole("button", { name: button }));
    await vi.waitFor(() => expect(onNotice).toHaveBeenCalledWith(notice));
    expect(onNotice.mock.calls.flat().join(" ")).not.toContain("admin with two-step required");
  });

  it("searches members and grants the selected role", async () => {
    const api = makeApi({
      searchMembers: vi.fn().mockResolvedValue([{ userId: "member-jb", fullName: "Jordan Bell", initials: "JB", memberSince: 2023, roles: [] }]),
    });
    const { onNotice } = renderAdmin("en", { api });
    await screen.findAllByText("Alex Rivera");
    const access = within(document.getElementById("admin-access"));
    fireEvent.change(access.getByRole("searchbox", { name: "Search workers by name (min 2 characters)" }), { target: { value: "Jor" } });
    fireEvent.click(access.getByRole("button", { name: "Search" }));
    expect(await access.findByText("Jordan Bell")).toBeInTheDocument();
    expect(api.searchMembers).toHaveBeenCalledWith("Jor");
    // Human-readable tenure disambiguates same-named members pre-grant.
    expect(access.getByText("With the campaign since 2023")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Access role to grant"), { target: { value: "coordinator" } });
    fireEvent.click(access.getByRole("button", { name: "Grant organization-wide Campaign lead to Jordan Bell — With the campaign since 2023 — Worker ID ending JB" }));
    confirmChange();
    // A steward grant needs a unit (#7663), so this generic grant uses
    // Grievance coordinator; the desk reloads after the write.
    await vi.waitFor(() => expect(api.grantRole).toHaveBeenCalledWith("member-jb", "coordinator"));
    await vi.waitFor(() => expect(onNotice).toHaveBeenCalledWith("Role granted"));
    expect(api.loadDesk).toHaveBeenCalledTimes(2);
  });

  it("toasts an honest no-change notice when the grant was a conflict no-op", async () => {
    const api = makeApi({
      searchMembers: vi.fn().mockResolvedValue([{ userId: "member-jb", fullName: "Jordan Bell", initials: "JB", memberSince: 2023, roles: [] }]),
      grantRole: vi.fn().mockResolvedValue({ granted: false }),
    });
    const { onNotice } = renderAdmin("en", { api });
    await screen.findAllByText("Alex Rivera");
    const access = within(document.getElementById("admin-access"));
    fireEvent.change(access.getByRole("searchbox", { name: "Search workers by name (min 2 characters)" }), { target: { value: "Jor" } });
    fireEvent.click(access.getByRole("button", { name: "Search" }));
    await access.findByText("Jordan Bell");
    fireEvent.change(screen.getByLabelText("Access role to grant"), { target: { value: "coordinator" } });
    fireEvent.click(access.getByRole("button", { name: "Grant organization-wide Campaign lead to Jordan Bell — With the campaign since 2023 — Worker ID ending JB" }));
    confirmChange();
    await vi.waitFor(() => expect(onNotice).toHaveBeenCalledWith("No change — they already hold that role."));
    expect(onNotice).not.toHaveBeenCalledWith("Role granted");
  });

  it("blocks the search submit while a write is in flight", async () => {
    let resolveGrant;
    const api = makeApi({
      searchMembers: vi.fn().mockResolvedValue([{ userId: "member-jb", fullName: "Jordan Bell", initials: "JB", memberSince: 2023, roles: [] }]),
      grantRole: vi.fn(() => new Promise((resolve) => { resolveGrant = resolve; })),
    });
    renderAdmin("en", { api });
    await screen.findAllByText("Alex Rivera");
    const access = within(document.getElementById("admin-access"));
    fireEvent.change(access.getByRole("searchbox", { name: "Search workers by name (min 2 characters)" }), { target: { value: "Jor" } });
    fireEvent.click(access.getByRole("button", { name: "Search" }));
    await access.findByText("Jordan Bell");
    fireEvent.change(screen.getByLabelText("Access role to grant"), { target: { value: "coordinator" } });
    fireEvent.click(access.getByRole("button", { name: "Grant organization-wide Campaign lead to Jordan Bell — With the campaign since 2023 — Worker ID ending JB" }));
    confirmChange();
    // Mid-flight: a new search could otherwise race the results patch. The
    // control stays focusable (#8435) and refuses activation instead.
    const searchButton = access.getByRole("button", { name: "Search" });
    expect(searchButton).toHaveAttribute("aria-disabled", "true");
    expect(searchButton).toBeEnabled();
    fireEvent.click(searchButton);
    expect(api.searchMembers).toHaveBeenCalledTimes(1);
    resolveGrant({ granted: true });
    await vi.waitFor(() => expect(access.getByRole("button", { name: "Search" })).not.toHaveAttribute("aria-disabled"));
  });

  it("keeps the role grant button focused while the grant runs, and sends one grant", async () => {
    const api = makeApi({
      searchMembers: vi.fn().mockResolvedValue([{ userId: "member-jb", fullName: "Jordan Bell", initials: "JB", memberSince: 2023, roles: [] }]),
    });
    renderAdmin("en", { api });
    await screen.findAllByText("Alex Rivera");
    const access = within(document.getElementById("admin-access"));
    fireEvent.change(access.getByRole("searchbox", { name: "Search workers by name (min 2 characters)" }), { target: { value: "Jor" } });
    fireEvent.click(access.getByRole("button", { name: "Search" }));
    await access.findByText("Jordan Bell");
    fireEvent.change(screen.getByLabelText("Access role to grant"), { target: { value: "coordinator" } });
    const grantButton = access.getByRole("button", { name: "Grant organization-wide Campaign lead to Jordan Bell — With the campaign since 2023 — Worker ID ending JB" });
    await expectHeldWriteFocus(api.grantRole, grantButton, () => { fireEvent.click(grantButton); if (screen.queryByTestId("confirm-action")) confirmChange(); });
    await waitFor(() => expect(api.grantRole).toHaveBeenCalledWith("member-jb", "coordinator"));
    expect(api.grantRole).toHaveBeenCalledTimes(1);
  });

  it("targets the intended duplicate-name member for role grants and MFA reset", async () => {
    const first = { userId: "10000000-0000-4000-8000-000000000001", fullName: "Maria Fonseca", initials: "MF", memberSince: 2024, chapterName: "Harborview Care United", roles: [] };
    const second = { ...first, userId: "20000000-0000-4000-8000-000000000002", chapterName: "Boston Legal Aid Workers" };
    const api = makeApi({ searchMembers: vi.fn().mockResolvedValue([first, second]), resetMfa: vi.fn().mockResolvedValue({ removed: 1 }) });
    renderAdmin("en", { api });
    await screen.findAllByText("Alex Rivera");
    fireEvent.change(screen.getByRole("searchbox", { name: "Search workers by name (min 2 characters)" }), { target: { value: "Maria" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));

    expect(await screen.findByText("Worker ID ending 000001")).toBeInTheDocument();
    expect(screen.getByText("Worker ID ending 000002")).toBeInTheDocument();
    expect(screen.getByText("With the campaign since 2024 · Harborview Care United")).toBeInTheDocument();
    expect(screen.getByText("With the campaign since 2024 · Boston Legal Aid Workers")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Access role to grant"), { target: { value: "coordinator" } });
    fireEvent.click(screen.getByRole("button", { name: "Grant organization-wide Campaign lead to Maria Fonseca — With the campaign since 2024 · Boston Legal Aid Workers — Worker ID ending 000002" }));
    confirmChange();
    await vi.waitFor(() => expect(api.grantRole).toHaveBeenCalledWith(second.userId, "coordinator"));

    const reset = screen.getByRole("button", { name: "Reset two-step sign-in for Maria Fonseca — With the campaign since 2024 · Boston Legal Aid Workers — Worker ID ending 000002" });
    await vi.waitFor(() => expect(reset).not.toHaveAttribute("aria-disabled"));
    fireEvent.click(reset);
    const confirmation = screen.getByRole("dialog", { name: "Reset two-step sign-in" });
    fireEvent.click(within(confirmation).getByRole("button", { name: "Confirm two-step sign-in reset for Maria Fonseca — With the campaign since 2024 · Boston Legal Aid Workers — Worker ID ending 000002" }));
    await vi.waitFor(() => expect(api.resetMfa).toHaveBeenCalledWith(second.userId));
  });

  // UX-UG-NAME-EXACT-MEMBER-ACCESS-PAGE-S-ROLE-GRANT-20261013: the
  // durable note outlives the search rows it came from, so it names the member
  // the way the grant button did.
  it("revokes a role from a roster chip", async () => {
    const api = makeApi();
    const { onNotice } = renderAdmin("en", { api });
    await screen.findAllByText("Alex Rivera");
    fireEvent.click(screen.getByRole("button", { name: "Remove organization-wide Admin from Alex Rivera" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Remove organization-wide Admin" }));
    await vi.waitFor(() => expect(api.revokeRole).toHaveBeenCalledWith("staff-ar", "admin"));
    await vi.waitFor(() => expect(onNotice).toHaveBeenCalledWith("Role removed"));
  });

  it("names the last-admin refusal in the toast instead of repeating server text", async () => {
    const api = makeApi({
      revokeRole: vi.fn().mockRejectedValue(Object.assign(new Error("cannot remove the last organization admin"), { code: "22023" })),
    });
    const { onNotice } = renderAdmin("en", { api });
    await screen.findAllByText("Alex Rivera");
    fireEvent.click(screen.getByRole("button", { name: "Remove organization-wide Admin from Alex Rivera" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Remove organization-wide Admin" }));
    await vi.waitFor(() => expect(onNotice).toHaveBeenCalledWith("Union Ground always keeps at least one Admin, so another worker must hold Admin first."));
    expect(onNotice.mock.calls.flat().join(" ")).not.toContain("cannot remove the last organization admin");
  });

  it("names the account setup needed before requiring staff two-step sign-in", async () => {
    const api = makeApi({
      setStaffMfaPolicy: vi.fn().mockRejectedValue(Object.assign(new Error("turn on your own two-step sign-in before requiring it of staff"), { code: "42501" })),
    });
    const { onNotice } = renderAdmin("en", { api });
    await screen.findAllByText("Alex Rivera");
    fireEvent.click(screen.getByRole("button", { name: "Require for staff" }));
    await vi.waitFor(() => expect(onNotice).toHaveBeenCalledWith("Set up your own authenticator app before requiring it for staff."));
    expect(onNotice.mock.calls.flat().join(" ")).not.toContain("turn on your own two-step sign-in");
  });

  // E1 card layer — see the matching guard in vp-view.test.jsx. Anchored on the
  // revoke control because it exists only inside the roster, so a sibling plane
  // card cannot satisfy the assertion if the roster loses its class.
  it("keeps the .plane-card surface on the roster and the plane sections", async () => {
    renderAdmin();
    const revoke = await screen.findByRole("button", { name: "Remove organization-wide Admin from Alex Rivera" });
    expect(revoke.closest(".plane-card")).not.toBeNull();
    // Promote, MFA, events and audit are plane surfaces too.
    expect(document.querySelectorAll(".plane-card").length).toBeGreaterThan(1);
  });

  // Wave 2e pixel-parity layer. The .plane-card pin above says the surface
  // still exists; this says the prototype's card anatomy is the thing wearing
  // it. Both are needed: the four cards could keep .plane-card and lose every
  // measurement the restyle transcribed, and nothing above would notice.
  it("wears the prototype's plane anatomy — header strip, KPI tiles, and backed cards", async () => {
    renderAdmin();
    await screen.findAllByText("Alex Rivera");
    // The .ph strip replaced ScreenHeader: title in the h1, the old eyebrow
    // demoted to the subline rather than deleted.
    expect(screen.getByRole("heading", { level: 1, name: "Campaign admin" })).toBeInTheDocument();
    // An organization-wide Admin (organizationRoles admin) reads the organization subline.
    expect(screen.getByText("Organization Admin tools")).toBeInTheDocument();
    // Record #13252: three period figures from the desk's period read.
    expect(await screen.findByRole("region", { name: "Desk figures" })).toBeInTheDocument();
    expect(document.querySelectorAll(".ug-desk-tiles .ug-desk-tile").length).toBe(3);
    // Directory, organization, lifecycle, operational retention, invitations,
    // sign-in recovery, promote, MFA, Compass governance, organization
    // settings, navigation labels, failed sign-ins, evidence operations,
    // events, data rights, audit, leadership reviews, chapter binding and
    // connections, handshake documents, multi-chapter membership. The form
    // editor is its own section, and so is the organization setup review.
    // The automation page now shows its link card to /m/automations (inventory A5).
    // Union Ground has no reward economy editor or rewards queue, and no
    // union-catalog verification request, vouch, verifier, or research-draft
    // pages: those six cards are gone. The Getting started checklist adds one
    // while any step (here the unread welcome-checklist step) is not done.
    // The Labels page also carries the workload-categories card, and the
    // roster import is its own card while invitations are available.
    expect(document.querySelectorAll(".plane-card.xus-card").length).toBe(27);
    expect(document.getElementById("admin-roster-import")).not.toBeNull();
    expect(document.getElementById("admin-workload-categories")).not.toBeNull();
    // Every card carries the prototype's tinted head strip with a title in it.
    expect(document.querySelectorAll(".xus-card > .xus-cardhead .xus-cardttl").length).toBe(26);
    expect(document.getElementById("admin-rewards")).toBeNull();
    expect(document.getElementById("admin-reward-economy")).toBeNull();
    // Paint lives in classes, not inline: an inline background cannot be
    // contrast-audited, which is why the restyle moved them out at all. The
    // roster's own rows are excluded — StaffRoster is a shared component.
    const inlinePainted = [...document.querySelectorAll(".xus-card [style]")]
      .filter((node) => /background|(^|;)\s*color\s*:/.test(node.getAttribute("style")));
    expect(inlinePainted).toEqual([]);
  });

  it("loads and writes the administrative evidence workspace through the backed API", async () => {
    const api = makeApi({
      loadAdministrativeEvidence: vi.fn().mockResolvedValue({
        fieldNoteBlocks: [{ id: "block-1", issueKey: "staffing", sourceTitle: "Listening session", sourceType: "interview", provenance: "Recorded with consent", annotation: "", packetState: "draft", body: "Overnight vacancies remain open." }],
        packets: [],
        actions: [{ targetKind: "field_note_block", actionKey: "include", label: "Include evidence in packet" }],
        history: [], page: 0, pageSize: 25, hasNext: { notes: true, actions: false },
      }),
    });
    renderAdmin("en", { api });
    expect(await screen.findByRole("heading", { name: "Evidence operations" })).toBeInTheDocument();
    expect((await screen.findAllByText("staffing · Listening session")).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => expect(api.loadAdministrativeEvidence).toHaveBeenCalledWith(1));
    const noteForm = screen.getByRole("button", { name: "Add Field Notes evidence" }).closest("form");
    fireEvent.change(within(noteForm).getByLabelText("Source title"), { target: { value: "Claims handbook" } });
    fireEvent.change(within(noteForm).getByLabelText("Source provenance"), { target: { value: "Member-provided copy" } });
    fireEvent.change(within(noteForm).getByLabelText("Topic"), { target: { value: "staffing" } });
    fireEvent.change(within(noteForm).getByLabelText("Evidence text"), { target: { value: "Two vacancies observed." } });
    fireEvent.submit(noteForm);
    await waitFor(() => expect(api.addFieldNoteEvidence).toHaveBeenCalledWith(expect.objectContaining({ sourceTitle: "Claims handbook" })));
  });

  it("explains instead of offering invitation and password-reissue controls on the SAMPLE origin", async () => {
    const person = { userId: "u-1", fullName: "Jordan Lee", initials: "JL", chapterName: "Harborview Care United" };
    const api = makeApi({
      inviteMember: vi.fn(),
      reissuePassword: vi.fn(),
      searchRecoveryMembers: vi.fn().mockResolvedValue([person]),
    });
    renderAdmin("en", { api, demo: false, sampleLive: true });
    await screen.findAllByText("Alex Rivera");
    expect(screen.getByRole("heading", { name: "Invite a worker" })).toBeInTheDocument();
    expect(screen.getByText("The demo doesn’t send invitations. The form shows what an invitation asks for, and the history is below.")).toBeVisible();
    // #9568 A-17: the demo never names its internal environment.
    expect(document.body.textContent).not.toMatch(/\bSAMPLE\b/);
    // #12775 (U02-56, U02-60): the page shows the form it is named for, every
    // field off, and Send stays reachable to say why it does nothing.
    const send = screen.getByRole("button", { name: "Send invitation" });
    expect(send).toHaveAttribute("aria-disabled", "true");
    expect(send).toHaveAccessibleDescription("The demo doesn’t send invitations.");
    const form = send.closest("form");
    for (const field of within(form).getAllByRole("textbox")) expect(field).toBeDisabled();
    for (const field of within(form).getAllByRole("combobox")) expect(field).toBeDisabled();
    fireEvent.click(send);
    fireEvent.submit(form);
    expect(screen.queryByRole("button", { name: /^Resend/ })).toBeNull();

    const recoverySearch = screen.getByRole("heading", { name: "Sign-in help: new password or address" }).closest("article").querySelector(".xus-recovery-search");
    fireEvent.change(within(recoverySearch).getByLabelText("Search campaign workers by name"), { target: { value: "Jordan" } });
    fireEvent.click(within(recoverySearch).getByRole("button", { name: "Search workers" }));
    fireEvent.click(await screen.findByRole("button", { name: /^Choose Jordan Lee/ }));
    expect(screen.getByText(/The demo does not reissue passwords/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /password/i })).toBeNull();
    expect(api.inviteMember).not.toHaveBeenCalled();
    expect(api.reissuePassword).not.toHaveBeenCalled();
  });

  it.each([
    ["en", "The demo doesn’t send invitations. The form shows what an invitation asks for, and the history is below.", "Invitations could not be loaded.", "Try again"],
    ["es", "La demostración no envía invitaciones. El formulario muestra lo que pide una invitación, y el historial está abajo.", "No se pudieron cargar las invitaciones.", "Reintentar"],
  ])("explains the demo invitation limit while the history read can be retried (%s)", async (lang, reason, readError, retryLabel) => {
    const loadDesk = vi.fn().mockResolvedValueOnce({ ...fallbackData.adminDesk, invitations: null })
      .mockResolvedValue(fallbackData.adminDesk);
    const api = makeApi({ loadDesk, inviteMember: vi.fn() });
    renderAdmin(lang, { api, sampleLive: true });
    const error = await screen.findByText(readError);
    const card = within(error.closest("article"));
    expect(card.getByText(reason)).toBeVisible();
    fireEvent.click(card.getByRole("button", { name: retryLabel }));
    await waitFor(() => expect(screen.queryByText(readError)).not.toBeInTheDocument());
    const history = await screen.findByText(reason);
    expect(history).toBeVisible();
    const recoveredCard = history.closest("article");
    expect(within(recoveredCard).getByText(fallbackData.adminDesk.invitations.items[0].fullName)).toBeVisible();
    expect(within(recoveredCard).getByRole("button", { name: lang === "es" ? "Enviar invitación" : "Send invitation" })).toHaveAttribute("aria-disabled", "true");
    expect(loadDesk).toHaveBeenCalledTimes(2);
    expect(api.inviteMember).not.toHaveBeenCalled();
  });

  // #15601: a year after it ended, an invitation nobody accepted has no name and no address.
  it.each([["en", "Name removed", "NR"], ["es", "Nombre eliminado", "NE"]])("offers nothing on an old invitation whose name is removed (%s)", async (lang, name, initials) => {
    const invitations = { ...fallbackData.adminDesk.invitations, items: [{ ...fallbackData.adminDesk.invitations.items[0], id: "old", status: "expired", fullName: "Name removed", normalizedEmail: "" }] };
    renderAdmin(lang, { api: makeApi({ loadDesk: vi.fn().mockResolvedValue({ ...fallbackData.adminDesk, invitations }) }) });
    const row = (await screen.findByText(name)).closest(".xus-row");
    expect(row.querySelector(".xus-av").textContent).toBe(initials);
    expect(row.querySelectorAll("button")).toHaveLength(0);
    expect(row.textContent).not.toContain("@");
  });

  // #15592: an invitation with an empty address is a deleted account.
  it.each([["en", "Deleted account", "DA"], ["es", "Cuenta eliminada", "CE"]])("names an invitation whose person deleted their account, with no address (%s)", async (lang, name, initials) => {
    const invitations = { ...fallbackData.adminDesk.invitations, items: [{ ...fallbackData.adminDesk.invitations.items[0], id: "deleted", status: "accepted", fullName: "Deleted account", normalizedEmail: "" }] };
    renderAdmin(lang, { api: makeApi({ loadDesk: vi.fn().mockResolvedValue({ ...fallbackData.adminDesk, invitations }) }) });
    const row = (await screen.findByText(name)).closest(".xus-row");
    expect(row.querySelector(".xus-av").textContent).toBe(initials);
    expect(row.textContent).not.toContain("@");
  });

  it.each([
    ["en", { items: [] }, "The demo never sends roster invitations, so the import is off here. It works for a real organization.", "Back to Campaign admin"],
    ["es", null, "La demostración nunca envía invitaciones de listas, así que aquí la importación está apagada. Funciona en una organización real.", "Volver a Administración de la campaña"],
  ])("explains roster import limits in the hosted demo (%s)", async (lang, invitations, reason, back) => {
    const api = makeApi({ loadDesk: vi.fn().mockResolvedValue({ ...fallbackData.adminDesk, invitations }) });
    renderAdmin(lang, { api, sampleLive: true });
    const notice = await screen.findByText(reason);
    expect(notice).toHaveAttribute("role", "status");
    const roster = within(notice.closest("article"));
    expect(new URL(roster.getByRole("link", { name: back }).href).pathname).toBe("/m/admin");
    expect(roster.queryByRole("button")).not.toBeInTheDocument();
    expect(api.loadDesk).toHaveBeenCalledTimes(1);
  });

  // #12775 (U02-R2-29, U02-R2-30): with a chapter to import into, the demo
  // keeps the import flow on the page, its controls off, and says why.
  it.each([
    ["en", "The demo never sends roster invitations, so the import is off here. It works for a real organization.", "Campaign for CSV invitations", "Roster CSV (up to 500 rows, 2 MB)"],
    ["es", "La demostración nunca envía invitaciones de listas, así que aquí la importación está apagada. Funciona en una organización real.", null, null],
  ])("shows the roster import flow switched off in the hosted demo (%s)", async (lang, reason, chapterLabel, fileLabel) => {
    const api = makeApi();
    renderAdmin(lang, { api, sampleLive: true });
    const notice = await screen.findByText(reason);
    expect(notice).toHaveAttribute("role", "status");
    const flow = notice.closest(".roster-invitations");
    expect(flow).not.toBeNull();
    expect(flow.querySelector("select")).toBeDisabled();
    expect(flow.querySelector('input[type="file"]')).toBeDisabled();
    if (chapterLabel) expect(within(flow).getByLabelText(chapterLabel)).toBeDisabled();
    if (fileLabel) expect(within(flow).getByLabelText(fileLabel)).toBeDisabled();
    expect(api.loadDesk).toHaveBeenCalledTimes(1);
  });

  // #12775 (U02-64): the way back names the page as the rail does, even when
  // the organization has renamed it.
  it("names the way back with the organization's own name for Campaign admin", async () => {
    const api = makeApi({ loadDesk: vi.fn().mockResolvedValue({ ...fallbackData.adminDesk, invitations: { items: [] } }) });
    render(
      <LanguageProvider lang="en" labelOverrides={{ "admin.title": "Union office" }}><GroupTimeZonesProvider value={{ zones: undefined }}>
        <AdminView data={{ member: { initials: "AR", chapterName: "Harborview Care United", organizationRoles: ["admin"] } }} api={api} onNotice={vi.fn()} sampleLive />
      </GroupTimeZonesProvider></LanguageProvider>,
    );
    const backs = await screen.findAllByRole("link", { name: "Back to Union office" });
    expect(backs.some((link) => link.classList.contains("xus-btn"))).toBe(true);
    expect(screen.queryByRole("link", { name: "Back to Campaign admin" })).toBeNull();
  });

  it("still lets a live admin retry when roster invitations could not be read", async () => {
    const api = makeApi({ loadDesk: vi.fn().mockResolvedValue({ ...fallbackData.adminDesk, invitations: null }) });
    renderAdmin("en", { api });
    const heading = await screen.findByRole("heading", { name: "Invite a roster from CSV" });
    fireEvent.click(within(heading.closest("article")).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(api.loadDesk).toHaveBeenCalledTimes(2));
  });

  it("omits the prototype's still-unbacked dues and bulk-member controls", async () => {
    renderAdmin();
    await screen.findAllByText("Alex Rivera");
    // The prototype's Users & dues screen ships a dues column, dues KPIs, a
    // CSV import and per-row Manage menus. Provisioning is now backed by the
    // invitation state machine, but the other controls remain unsupported.
    expect(screen.getByRole("heading", { name: "Invite a worker" })).toBeInTheDocument();
    for (const dead of [/dues/i, /bulk import/i]) {
      expect(screen.queryByText(dead)).toBeNull();
    }
    // Anchored: a per-row "Manage" menu, not a setting such as "Save Management behavior categories".
    expect(screen.queryByRole("button", { name: /^manage\b/i })).toBeNull();
  });

  it("creates an event through the form", async () => {
    const api = makeApi();
    renderAdmin("en", { api });
    await screen.findAllByText("Alex Rivera");
    const events = within(document.getElementById("admin-events"));
    fireEvent.click(events.getByRole("button", { name: "New meeting" }));
    fireEvent.change(events.getByLabelText("Web name"), { target: { value: "evt-2026-town-hall" } });
    fireEvent.change(events.getByLabelText("Title"), { target: { value: "Member town hall" } });
    fireEvent.change(events.getByLabelText("Starts"), { target: { value: "2026-08-20T18:00" } });
    fireEvent.change(events.getByLabelText("Location"), { target: { value: "Chapter Hall" } });
    fireEvent.change(events.getByLabelText("Summary"), { target: { value: "Open Q&A with the bargaining team." } });
    fireEvent.change(events.getByLabelText("Check-in code (SG-…)"), { target: { value: "SG-TOWN26" } });
    expect(events.getByText("Publishes to Harborview Care United")).toBeInTheDocument();
    fireEvent.click(events.getByLabelText("Share with every campaign in this agency"));
    fireEvent.click(events.getByLabelText("Share with the whole organization"));
    fireEvent.click(events.getByRole("button", { name: "Yes, share with the whole organization" }));
    fireEvent.click(events.getByRole("button", { name: "Save" }));
    await vi.waitFor(() => expect(api.createEvent).toHaveBeenCalled());
    const payload = api.createEvent.mock.calls[0][0];
    expect(payload.id).toBe("evt-2026-town-hall");
    expect(payload.checkInCode).toBe("SG-TOWN26");
    expect(payload.startsAt).toBe("2026-08-20T22:00:00.000Z");
    expect(payload.isPublic).toBe(true);
    expect(payload.isPublicAcrossAgencies).toBe(true);
  });

  it("names each event's server scope instead of presenting one org-wide calendar", async () => {
    // Union Ground's demo has no public events: every SAMPLE meeting is its
    // own campaign's. A stored row that is still flagged organization-wide
    // must still say so, so the seed adds one.
    expect(fallbackData.adminDesk.events.every((event) => !event.isPublic && !event.isPublicAcrossAgencies)).toBe(true);
    const seed = JSON.parse(JSON.stringify(fallbackData.adminDesk));
    seed.events[2] = { ...seed.events[2], isPublic: true, isPublicAcrossAgencies: true };
    renderAdmin("en", { api: makeApi({ loadDesk: vi.fn().mockResolvedValue(seed) }) });
    await screen.findAllByText("Alex Rivera");
    const events = within(document.getElementById("admin-events"));
    expect(events.getAllByText("Harborview Care United campaign")).toHaveLength(2);
    expect(events.getByText("Whole organization")).toBeInTheDocument();
  });

  it("toasts an honest notice when an edit changed nothing server-side", async () => {
    const api = makeApi({ updateEvent: vi.fn().mockResolvedValue({ updated: false }) });
    const { onNotice } = renderAdmin("en", { api });
    await screen.findAllByText("Alex Rivera");
    const events = within(document.getElementById("admin-events"));
    fireEvent.click(events.getAllByRole("button", { name: "Edit" })[0]);
    fireEvent.click(events.getByRole("button", { name: "Save" }));
    await vi.waitFor(() => expect(onNotice).toHaveBeenCalledWith("No changes to save."));
    expect(onNotice).not.toHaveBeenCalledWith("Meeting updated");
  });

  it("renders the audit trail as unavailable — not empty — when its reader fails", async () => {
    const seed = JSON.parse(JSON.stringify(fallbackData.adminDesk));
    seed.audit = null;
    const api = makeApi({ loadDesk: vi.fn().mockResolvedValue(seed) });
    renderAdmin("en", { api });
    await screen.findAllByText("Alex Rivera");
    expect(screen.getByText("The audit trail couldn't be loaded.")).toBeInTheDocument();
    expect(screen.queryByText("No admin actions logged yet.")).not.toBeInTheDocument();
  });

  it("prefills the edit form with the event's own start time and preserves it", async () => {
    const api = makeApi();
    renderAdmin("en", { api });
    await screen.findAllByText("Alex Rivera");
    const event = fallbackData.adminDesk.events[0];
    const events = within(document.getElementById("admin-events"));
    fireEvent.click(events.getAllByRole("button", { name: "Edit" })[0]);

    // The form must open with the event's own start time, so the admin can see
    // and adjust it instead of facing a blank field.
    const startsInput = events.getByLabelText("Starts");
    expect(startsInput.value).not.toBe("");
    // The field reads in the campaign's own time zone, not the browser's.
    expect(zonedDateTimeInputToIso(startsInput.value, "America/New_York")).toBe(new Date(event.startsAt).toISOString());

    fireEvent.change(events.getByLabelText("Location"), { target: { value: "Union Hall, Floor 2" } });
    fireEvent.click(events.getByRole("button", { name: "Save" }));
    await vi.waitFor(() => expect(api.updateEvent).toHaveBeenCalled());
    const [eventId, fields] = api.updateEvent.mock.calls[0];
    expect(eventId).toBe("evt-2026-chapter-meeting");
    expect(fields.location).toBe("Union Hall, Floor 2");
    // The start time was shown but not edited, so it is sent as null and the
    // server keeps the stored value rather than a re-serialized copy of it.
    expect(fields.startsAt).toBeNull();
  });

  it("renders fully in Spanish", async () => {
    renderAdmin("es");
    expect(await screen.findByText("Administración de la campaña")).toBeInTheDocument();
    expect(screen.getByText("Roles y acceso de la organización")).toBeInTheDocument();
    // The events title renders in the section header and the card header.
    expect(screen.getAllByText("Reuniones y códigos de registro").length).toBeGreaterThan(0);
    // Role labels localize inside audit sentences too — no EN/ES mixing.
    expect(screen.getByText("Alex Rivera otorgó Líder de campaña a Jordan Patel")).toBeInTheDocument();
  });

  it("keeps organization role mutation controls away from chapter-only admins", async () => {
    const api = makeApi({
      searchMembers: vi.fn().mockResolvedValue([{ userId: "member-jb", fullName: "Jordan Bell", initials: "JB", roles: [] }]),
    });
    renderAdmin("en", {
      api,
      data: { member: { initials: "AR", chapterName: "Harborview Care United", organizationRoles: [], chapterRoles: ["admin"] } },
    });
    await screen.findAllByText("Alex Rivera");
    const access = within(document.getElementById("admin-access"));
    expect(access.getByText(/Only an organization Admin can grant or remove/)).toBeInTheDocument();
    expect(access.queryByLabelText("Organization-wide role to grant")).not.toBeInTheDocument();
    expect(access.queryByRole("button", { name: /Remove organization-wide/ })).not.toBeInTheDocument();
    fireEvent.change(access.getByRole("searchbox", { name: "Search workers by name (min 2 characters)" }), { target: { value: "Jor" } });
    fireEvent.click(access.getByRole("button", { name: "Search" }));
    expect(await access.findByText("Jordan Bell")).toBeInTheDocument();
    expect(access.queryByRole("button", { name: /Grant organization-wide/ })).not.toBeInTheDocument();
    expect(access.getByRole("button", { name: /Reset two-step sign-in for Jordan Bell/ })).toBeInTheDocument();
  });

  it("does not show the organization-only retention card or its shortcut to a campaign-only admin", async () => {
    renderAdmin("en", {
      data: { member: { initials: "AR", chapterName: "Harborview Care United", organizationRoles: [], chapterRoles: ["admin"] } },
    });
    await screen.findAllByText("Alex Rivera");
    expect(document.getElementById("admin-retention-engine")).toBeNull();
    expect(document.querySelector('a[href="#admin-retention-engine"]')).toBeNull();
  });

  it("keeps the retention card and its shortcut for an organization admin", async () => {
    renderAdmin("en");
    await screen.findAllByText("Alex Rivera");
    expect(document.getElementById("admin-retention-engine")).not.toBeNull();
    expect(document.querySelector('a[href="#admin-retention-engine"]')).not.toBeNull();
  });

  it("never offers the signed-in admin a reset of their own second factor", async () => {
    // Presentation pin for the acceptance line "never for the caller's own
    // account": the endpoint and both DB authorities refuse a self-target on
    // their own; this keeps the control from being offered in the first place.
    renderAdmin("en", {
      data: { member: { id: "staff-ar", initials: "AR", chapterName: "Harborview Care United", organizationRoles: ["admin"] } },
    });
    await screen.findAllByText("Alex Rivera");
    expect(screen.getByText("You can't reset your own two-step sign-in, and no other Admin is listed here who could.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Reset two-step sign-in for Alex Rivera/ })).not.toBeInTheDocument();
    // A colleague's row still carries the control.
    expect(screen.getByRole("button", { name: /Reset two-step sign-in for Priya Chandran/ })).toBeInTheDocument();
  });

  it("mounts the registry editor in the admin plane and identifies demo-only writes", async () => {
    const api = makeApi();
    renderAdmin("en", { api, demo: true });
    expect(await screen.findByRole("heading", { name: "Form templates" })).toBeInTheDocument();
    await waitFor(() => expect(api.loadFormTemplates).toHaveBeenCalledTimes(1));
    expect(screen.getByText("Preview only — template changes reset when you leave the demo.")).toBeInTheDocument();
    expect(document.getElementById("admin-form-templates")).toHaveAttribute("tabindex", "-1");
  });

  it("shows an inline error card with retry instead of blanking on load failure", async () => {
    const api = makeApi({
      loadDesk: vi.fn().mockRejectedValueOnce(new Error("Staff roster: denied")).mockResolvedValue(JSON.parse(JSON.stringify(fallbackData.adminDesk))),
    });
    renderAdmin("en", { api });
    expect(await screen.findByText("Load failed")).toBeInTheDocument();
    expect(screen.queryByText("Staff roster: denied")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect((await screen.findAllByText("Alex Rivera")).length).toBeGreaterThan(0);
  });

  it("renders the remaining security, reward, Compass, and chapter audit vocabulary", async () => {
    const seed = JSON.parse(JSON.stringify(fallbackData.adminDesk));
    const actions = [
      ["reset_mfa", { factorsRemoved: 2 }],
      ["recover_signin_address", {}],
      ["recover_signin_address_failed", {}],
      ["claim_reward", { item: "Campaign mug" }],
      ["grant_reward", { item: "Campaign mug" }],
      ["revoke_reward", { item: "Campaign mug" }],
      ["fulfill_reward", { item: "Campaign mug", to: "Jordan Bell" }],
      ["set_staff_mfa_policy", { requireStaffMfa: true }],
      ["set_compass_ai_enabled", { enabled: true }],
      ["set_compass_ai_role_limit", { role: "steward", hourlyLimit: 12 }],
      ["attest_compass_ai_provider", { status: "revoked" }],
      ["create_chapter", { chapterId: "chapter-new" }],
      ["update_chapter", { chapterId: "chapter-new" }],
    ];
    seed.audit = actions.map(([action, detail], index) => ({
      id: `audit-extra-${index}`,
      action,
      actorName: "Alex Rivera",
      targetName: "Jordan Bell",
      detail,
      createdLabel: "Aug 13",
    }));
    renderAdmin("en", { api: makeApi({ loadDesk: vi.fn().mockResolvedValue(seed) }) });
    const auditHeading = await screen.findByRole("heading", { name: "Recent admin activity" });
    const auditCard = auditHeading.closest("article");
    for (const [action] of actions) expect(screen.queryByText(action)).not.toBeInTheDocument();
    expect(auditCard.querySelectorAll(".xus-arow")).toHaveLength(6);
    fireEvent.click(within(auditCard).getByRole("button", { name: "Show more (7 remaining)" }));
    expect(auditCard.querySelectorAll(".xus-arow")).toHaveLength(12);
    fireEvent.click(within(auditCard).getByRole("button", { name: "Show more (1 remaining)" }));
    expect(auditCard.querySelectorAll(".xus-arow")).toHaveLength(actions.length);
  });

  it("resaves a reopened closed request through the same audited close call", async () => {
    const seed = JSON.parse(JSON.stringify(fallbackData.adminDesk));
    seed.governance[0].response = "We sent the export on Monday.";
    seed.governance[0].status = "fulfilled";
    const api = makeApi({ loadDesk: vi.fn().mockResolvedValue(seed) });
    renderAdmin("en", { api });
    expect(await screen.findByText("We sent the export on Monday.")).toBeInTheDocument();
    const governance = within(document.getElementById("admin-governance"));
    fireEvent.click(governance.getByRole("button", { name: "Reopen to change the outcome" }));
    fireEvent.change(governance.getByLabelText("Status"), { target: { value: "denied" } });
    fireEvent.change(governance.getByLabelText("Written response"), { target: { value: "Denied: retention window expired." } });
    fireEvent.click(governance.getByRole("button", { name: "Save response" }));
    await vi.waitFor(() => expect(api.closeGovernance).toHaveBeenCalledWith("governance-demo-1", "denied", "Denied: retention window expired."));
  });

  it("names the reopen step in Spanish", async () => {
    const seed = JSON.parse(JSON.stringify(fallbackData.adminDesk));
    seed.governance[0].response = "Enviamos la exportación el lunes.";
    seed.governance[0].status = "fulfilled";
    renderAdmin("es", { api: makeApi({ loadDesk: vi.fn().mockResolvedValue(seed) }) });
    expect(await screen.findByText("Enviamos la exportación el lunes.")).toBeInTheDocument();
    const governance = within(document.getElementById("admin-governance"));
    expect(governance.getByRole("button", { name: "Reabrir para cambiar el resultado" })).toBeInTheDocument();
  });

  it.each([[undefined], ["archived"]])("shows a translated, disabled placeholder for a request whose status is %s", async (status) => {
    const seed = JSON.parse(JSON.stringify(fallbackData.adminDesk));
    seed.governance[0].status = status;
    renderAdmin("en", { api: makeApi({ loadDesk: vi.fn().mockResolvedValue(seed) }) });
    expect(await screen.findByText("Darnell Brooks · Export")).toBeInTheDocument();
    const governance = within(document.getElementById("admin-governance"));
    expect(governance.getByLabelText("Status")).toHaveValue("");
    const placeholder = governance.getByRole("option", { name: "Choose the outcome" });
    expect(placeholder.selected).toBe(true);
    expect(placeholder).toBeDisabled();
    expect(governance.getByText("Jul 25, 2026, 12:00 PM EDT")).toBeInTheDocument();
    expect(document.getElementById("admin-governance").textContent).not.toMatch(/admin\.governanceStatus|undefined|archived/);
    expect(governance.getByRole("button", { name: "Save response" })).toHaveAccessibleDescription("Choose the outcome.");
  });

  it("drops a reopened draft when another administrator answers the request first", async () => {
    const answered = JSON.parse(JSON.stringify(fallbackData.adminDesk));
    answered.governance = [
      { ...answered.governance[0], status: "fulfilled", response: "We sent the export on Monday." },
      { ...answered.governance[0], id: "governance-demo-2", requesterName: "Rosa Ibarra", status: "submitted" },
    ];
    const newer = JSON.parse(JSON.stringify(answered));
    newer.governance[0].status = "denied";
    newer.governance[0].response = "Denied by another administrator.";
    let refreshed = false;
    const api = makeApi({ loadDesk: vi.fn(async () => JSON.parse(JSON.stringify(refreshed ? newer : answered))) });
    renderAdmin("en", { api });
    expect(await screen.findByText("We sent the export on Monday.")).toBeInTheDocument();
    const governance = within(document.getElementById("admin-governance"));
    fireEvent.click(governance.getByRole("button", { name: "Reopen to change the outcome" }));
    const [staleStatus, otherStatus] = governance.getAllByLabelText("Status");
    fireEvent.change(staleStatus, { target: { value: "reviewing" } });
    fireEvent.change(governance.getAllByLabelText("Written response")[0], { target: { value: "Stale draft text." } });
    // Saving the other request refreshes the desk, which now carries the
    // newer outcome on the first one.
    fireEvent.change(otherStatus, { target: { value: "reviewing" } });
    fireEvent.change(governance.getAllByLabelText("Written response")[1], { target: { value: "We are on it." } });
    refreshed = true;
    fireEvent.click(governance.getAllByRole("button", { name: "Save response" })[1]);
    expect(await governance.findByText("Denied by another administrator.")).toBeInTheDocument();
    expect(governance.getByText("Denied", { selector: ".sg-chip" })).toBeInTheDocument();
    // The stale draft is gone: the first request is read-only again and only
    // the second (still submitted in the refresh) keeps a form.
    expect(governance.getAllByLabelText("Status")).toHaveLength(1);
    expect(governance.queryByDisplayValue("Stale draft text.")).not.toBeInTheDocument();
    expect(governance.getByRole("button", { name: "Reopen to change the outcome" })).toBeInTheDocument();
    expect(api.closeGovernance).toHaveBeenCalledTimes(1);
    expect(api.closeGovernance).toHaveBeenCalledWith("governance-demo-2", "reviewing", "We are on it.");
  });

  it.each([
    ["en", "No connection. Reconnect to load the latest information."],
    ["es", "Sin conexión. Vuelve a conectarte para cargar la información más reciente."],
  ])("names a lost connection beside member search (%s)", async (lang, message) => {
    const api = makeApi({ searchMembers: vi.fn().mockRejectedValue(new TypeError("Failed to fetch")) });
    renderAdmin(lang, { api });
    await screen.findAllByText("Alex Rivera");
    const input = screen.getByRole("searchbox", { name: t(lang, "admin.searchPlaceholder") });
    fireEvent.change(input, { target: { value: "Jordan" } });
    const form = input.closest("form");
    fireEvent.submit(form);
    await waitFor(() => expect(form.nextElementSibling).toHaveAttribute("role", "alert"));
    expect(form.nextElementSibling).toHaveTextContent(message);
    expect(input).toHaveValue("Jordan");
  });

  it.each([
    ["en", "Promote a worker", "Search", "Invite a worker", "Invite a roster from CSV",
      "If the person you want to promote hasn’t joined yet, invite them first.", "No workers match that name."],
    ["es", "Promover a un trabajador", "Buscar", "Invitar a un trabajador", "Invitar una lista desde CSV",
      "Si la persona a la que quieres promover aún no se ha unido, invítala primero.", "Ningún trabajador coincide con ese nombre."],
  ])("offers invitations for no promotion matches other than the caller (%s)",
    async (lang, title, searchLabel, inviteLabel, rosterLabel, guidance, emptyCopy) => {
      const self = { userId: "staff-ar", fullName: "Alex Rivera", initials: "AR", roles: ["admin"] };
      const colleague = { userId: "member-jb", fullName: "Jordan Bell", initials: "JB", roles: [] };
      const searchMembers = vi.fn().mockResolvedValueOnce([self]).mockResolvedValueOnce([]).mockResolvedValueOnce([colleague]);
      renderAdmin(lang, { api: makeApi({ searchMembers }), sampleLive: true,
        data: { member: { id: self.userId, organizationRoles: ["admin"] } } });
      const card = (await screen.findByRole("heading", { name: title })).closest("article");
      const promotion = within(card);
      const search = (query) => {
        fireEvent.change(promotion.getByRole("searchbox"), { target: { value: query } });
        fireEvent.click(promotion.getByRole("button", { name: searchLabel }));
      };
      expect(promotion.queryByRole("link", { name: inviteLabel })).not.toBeInTheDocument();

      search("Alex");
      expect(await promotion.findByText("Alex Rivera")).toBeVisible();
      expect(card.querySelector("[data-self-mfa-chip], [data-self-mfa-recovery]")).toBeNull();
      expect(promotion.getByText(guidance)).toHaveAttribute("aria-live", "polite");
      expect(promotion.getByRole("link", { name: inviteLabel })).toHaveAttribute("href", "/m/admin/invitations");
      expect(promotion.getByRole("link", { name: rosterLabel })).toHaveAttribute("href", "/m/admin/roster-import");

      search("Nobody");
      expect(await promotion.findByText(emptyCopy)).toBeVisible();
      expect(promotion.getByRole("link", { name: inviteLabel })).toBeVisible();

      search("Jordan");
      expect(await promotion.findByText("Jordan Bell")).toBeVisible();
      expect(promotion.queryByRole("link", { name: inviteLabel })).not.toBeInTheDocument();
    });

  it("edits an event sending only the supplied fields", async () => {
    const api = makeApi();
    renderAdmin("en", { api });
    await screen.findAllByText("Alex Rivera");
    const events = within(document.getElementById("admin-events"));
    fireEvent.click(events.getAllByRole("button", { name: "Edit" })[0]);
    fireEvent.change(events.getByLabelText("Location"), { target: { value: "Union Hall, Floor 2" } });
    fireEvent.click(events.getByRole("button", { name: "Save" }));
    await vi.waitFor(() => expect(api.updateEvent).toHaveBeenCalled());
    const [eventId, fields] = api.updateEvent.mock.calls[0];
    expect(eventId).toBe("evt-2026-chapter-meeting");
    expect(fields.location).toBe("Union Hall, Floor 2");
    // Untouched startsAt stays null so the server keeps the existing value.
    expect(fields.startsAt).toBeNull();
  });

const SELF = { member: { id: "staff-ar", initials: "AR", chapterName: "Harborview Care United", organizationRoles: ["admin"] } };
function deskWith(mutate = () => {}) {
      const desk = JSON.parse(JSON.stringify(fallbackData.adminDesk));
      mutate(desk);
      return vi.fn().mockResolvedValue(desk);
    }
const ownRow = () => document.querySelector("#admin-mfa [data-self-mfa-recovery]");
    it("names the unused code count, and says another admin can reset it only when one is listed", async () => {
      const loadDesk = deskWith((desk) => desk.mfa.staff.push({ userId: "staff-kb", fullName: "Kai Brooks", initials: "KB", roles: ["admin"], totpVerified: true, verifiedLabel: "Aug 2", otherFactors: 0 }));
      renderAdmin("en", { data: SELF, api: makeApi({ loadDesk, loadMfaRecoveryStatus: vi.fn().mockResolvedValue({ generation: 1, unusedCount: 7 }) }) });
      await waitFor(() => expect(ownRow()).toHaveTextContent("sign in with one of your 7 unused recovery codes. If you lose your authenticator and cannot use a recovery code, another Admin of this organization can reset your two-step sign-in."));
      expect(ownRow()).not.toHaveTextContent("No other Admin is listed here.");
      const card = document.getElementById("admin-mfa");
      expect(within(card).getByText("You can't reset your own two-step sign-in — another Admin has to do it.")).toBeInTheDocument();
      expect(within(card).queryByRole("link", { name: "Add a second Admin" })).toBeNull();
      expect(ownRow()).not.toHaveAttribute("role");
      expect(within(ownRow()).queryByRole("link")).toBeNull();
    });

    // Ledger 1278: the shared demo persona's Settings has no Security page, so
    // the link would land on the Settings overview; it is not offered there.
    it("offers no Generate recovery codes link where Settings has no Security", async () => {
      renderAdmin("en", { data: SELF, securityOffered: false, api: makeApi({ loadMfaRecoveryStatus: vi.fn().mockResolvedValue({ generation: 0, unusedCount: 0 }) }) });
      await waitFor(() => expect(ownRow()).toHaveTextContent("You have no unused recovery codes."));
      expect(within(ownRow()).queryByRole("link", { name: "Generate recovery codes" })).toBeNull();
    });

    it("lets the own-row chip wrap so its full sentence is never cut off", async () => {
      // jsdom has no layout, so this pins the wrapping rule and the whole text;
      // the 320 px and 1280 px captures are the visual proof.
      renderAdmin("en", { data: SELF, api: makeApi({ loadMfaRecoveryStatus: vi.fn().mockResolvedValue({ generation: 0, unusedCount: 0 }) }) });
      await waitFor(() => expect(ownRow()).not.toBeNull());
      const chip = document.querySelector("#admin-mfa [data-self-mfa-chip]");
      expect(chip).toHaveClass("xus-chip", "xus-chip--note", "xus-chip--wrap");
      expect(chip.textContent).toBe("You can't reset your own two-step sign-in, and no other Admin is listed here who could.");
      const css = readFileSync("src/styles.css", "utf8");
      const rule = css.match(/\.xus-chip--wrap \{([^}]*)\}/)?.[1] ?? "";
      expect(rule).toMatch(/white-space: normal/);
      expect(rule).toMatch(/max-width: 100%/);
      // It comes after the base chip rule, so it wins over its nowrap.
      expect(css.indexOf(".xus-chip--wrap {")).toBeGreaterThan(css.indexOf(".xus-chip {"));
      // Its action area and the generate link shrink with the row too.
      expect(chip.closest(".xus-rowact")).toHaveClass("xus-rowact--wrap");
      expect(css.match(/\.xus-rowact--wrap \{([^}]*)\}/)?.[1]).toMatch(/max-width: 100%/);
      expect(within(ownRow()).getByRole("link", { name: "Generate recovery codes" })).toHaveClass("xus-btn--wrap");
      expect(css.match(/\.xus-btn\.xus-btn--wrap \{([^}]*)\}/)?.[1]).toMatch(/white-space: normal/);
    });

    it("follows the recovery-codes setting when it is toggled, without a remount or a second status read", async () => {
      // The setting was copied once with the status.
      let enabled = true;
      const loadMfaRecoveryStatus = vi.fn().mockResolvedValue({ generation: 0, unusedCount: 0 });
      const api = makeApi({ loadMfaRecoveryStatus, recoveryCodeEnrollmentEnabled: () => enabled });
      const view = (data) => <LanguageProvider lang="en"><AdminView data={data} api={api} onNotice={vi.fn()} /></LanguageProvider>;
      const { rerender } = render(view({ ...SELF }));
      await waitFor(() => expect(within(ownRow()).getByRole("link", { name: "Generate recovery codes" })).toBeInTheDocument());
      const row = ownRow();

      // The admin turns recovery codes off; App hands AdminView its new data.
      enabled = false;
      rerender(view({ ...SELF, organizationConfiguration: { recoveryCodeEnrollmentEnabled: false } }));
      await waitFor(() => expect(ownRow()).toHaveTextContent("this organization has recovery codes turned off"));
      expect(within(ownRow()).queryByRole("link")).toBeNull();

      enabled = true;
      rerender(view({ ...SELF, organizationConfiguration: { recoveryCodeEnrollmentEnabled: true } }));
      await waitFor(() => expect(within(ownRow()).getByRole("link", { name: "Generate recovery codes" })).toBeInTheDocument());
      expect(ownRow()).toBe(row);
      expect(loadMfaRecoveryStatus).toHaveBeenCalledTimes(1);
    });

    it("adds no recovery note while the admin's own two-step sign-in is off", async () => {
      const loadDesk = deskWith((desk) => { desk.mfa.staff.find((row) => row.userId === "staff-ar").totpVerified = false; });
      renderAdmin("en", { data: SELF, api: makeApi({ loadDesk, loadMfaRecoveryStatus: vi.fn().mockResolvedValue({ generation: 0, unusedCount: 0 }) }) });
      expect(await screen.findByText("You can't reset your own two-step sign-in, and no other Admin is listed here who could.")).toBeInTheDocument();
      expect(ownRow()).toBeNull();
    });

    it("speaks Spanish for the sole-admin prompt", async () => {
      renderAdmin("es", { data: SELF, api: makeApi({ loadMfaRecoveryStatus: vi.fn().mockResolvedValue({ generation: 0, unusedCount: 0 }) }) });
      await waitFor(() => expect(ownRow()).toHaveTextContent("No tienes códigos de recuperación sin usar."));
      expect(screen.getByText("No puedes restablecer tu propio inicio en dos pasos, y aquí no aparece otra persona con el rol de Administrador/a que pueda hacerlo.")).toBeInTheDocument();
      expect(within(ownRow()).getByRole("link", { name: "Generar códigos de recuperación" })).toBeInTheDocument();
      expect(ownRow()).toHaveTextContent("Aquí no aparece otra persona con el rol de Administrador/a. Si pierdes tu autenticador y no puedes usar un código de recuperación, nadie puede devolverte el acceso, ni siquiera el soporte de Union Ground. Guarda bien tus códigos.");
      expect(screen.getByRole("link", { name: "Agrega a una segunda persona como Administrador/a" })).toHaveAttribute("href", "/m/admin/access");
    });
});

// #12334: admin lists read their times on the organization's group clock,
// with the year and the zone named, never the browser's month and day.
describe("admin list times on the organization's clock", () => {
  const AT = "2027-01-01T05:30:00Z"; // Dec 31, 2026 in Los Angeles; Jan 1 in UTC and Eastern
  const zones = { released: true, organization: { timeZone: "America/Los_Angeles" }, chapters: [], units: [] };
  it.each([
    ["en", "Dec 31, 2026, 9:30 PM PST", "Dec 31, 2026, 10:00 PM PST"],
    ["es", "31 dic 2026, 9:30 p. m. PST", "31 dic 2026, 10:00 p. m. PST"],
  ])("shows %s governance, president review and attestation times with the zone", async (lang, at, expires) => {
    const seed = JSON.parse(JSON.stringify(fallbackData.adminDesk));
    seed.governance[0].createdAt = AT;
    seed.leadershipReviews[0].reviewedAt = AT;
    seed.compassAiGovernance = {
      ...seed.compassAiGovernance,
      attestations: [{ id: "att-1", status: "verified", gateway: seed.compassAiGovernance.gateway, model: seed.compassAiGovernance.model,
        evidenceRef: "TKT-509", expiresAt: "2027-01-01T06:00:00Z", attestedBy: "admin-1", actorName: "Ana Ruiz", createdAt: AT }],
    };
    renderAdmin(lang, { api: makeApi({ loadDesk: vi.fn().mockResolvedValue(seed) }), zones });
    const governanceCard = within(await waitFor(() => { const node = document.getElementById("admin-governance"); if (!node) throw new Error("no card"); return node; }));
    expect(governanceCard.getByText((text) => text.startsWith(at))).toBeInTheDocument();
    const reviews = screen.getByText(catalogue[lang]["admin.leadershipReviewsTitle"]).closest("article, section");
    expect(within(reviews).getByText(at)).toHaveClass("xus-atime");
    const log = document.querySelector(".xus-ai-log");
    expect(within(log).getByText(at)).toBeInTheDocument();
    expect(log).toHaveTextContent(expires);
  });
});

describe("admin overview directory first paint", () => {
  const data = { member: { initials: "AR", chapterName: "Harborview Care United", organizationRoles: ["admin"] } };

  function renderAdminWorkspace({ api, issueSignals = null }) {
    window.history.replaceState({}, "", "/m/admin");
    return render(
      <LanguageProvider lang="en">
        <WorkspacePages view="admin" hat="admin" location={window.location.href} navigate={vi.fn()}>
          <AdminView data={data} api={api} onNotice={vi.fn()} demo issueSignals={issueSignals} />
        </WorkspacePages>
      </LanguageProvider>,
    );
  }

  function campaignsLink() {
    return document.querySelector('a[href="/m/campaigns"], a[href^="/m/campaigns?"]');
  }

  it("lists /m/campaigns while loadDesk never resolves and keeps KPIs off the first paint", () => {
    const view = renderAdminWorkspace({ api: makeApi({ loadDesk: () => new Promise(() => {}) }) });
    expect(campaignsLink()).toBeTruthy();
    expect(view.container.querySelector(".pkpi-grid")).toBeNull();
    expect([...view.container.querySelectorAll(".workspace-page-menu select option")].map((option) => option.value))
      .not.toContain("/m/campaigns");
  });

  it("keeps the directory after the load-failed empty state without exposing desk KPIs", async () => {
    const view = renderAdminWorkspace({
      api: makeApi({ loadDesk: vi.fn().mockRejectedValue(new Error("Staff roster: denied")) }),
    });
    const error = await screen.findByText("Load failed");
    const directory = view.container.querySelector(".workspace-directory");
    const heading = view.container.querySelector("h1");
    expect(directory).toBeTruthy();
    expect(campaignsLink()).toBeTruthy();
    expect(view.container.querySelector(".pkpi-grid")).toBeNull();
    expect(heading.compareDocumentPosition(error) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(error.compareDocumentPosition(directory) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  // UX-UNIONGROUND-ADMIN-DESK-STAT-ROW-UNDER-HEADER-20261108: the numbers
  // lead, directly under the desk header. Needs your attention and Issue
  // intelligence follow them. The checklist stays between the numbers and
  // Needs your attention, and the section list still follows the desk's work.
  it("opens with the stat row under the header, then Needs your attention and Issue intelligence, then the section list", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: { enabled: false, digests: [], signals: [] }, error: null });
    const view = renderAdminWorkspace({ api: makeApi(), issueSignals: { client: { rpc }, scopeKey: "admin-a" } });
    const panel = await screen.findByTestId("issue-intelligence-panel");
    const header = view.container.querySelector("h1");
    const numbers = view.container.querySelector(".ug-desk-figures");
    const attention = view.container.querySelector(".admin-attention");
    const checklist = view.container.querySelector('[aria-label="Getting started"]');
    const directory = view.container.querySelector(".workspace-directory");
    const body = view.container.querySelector(".xus-body");
    expect(numbers).toBeTruthy();
    // #13183: the overview is the admin's Home board. The numbers are its
    // first card, and nothing visible comes before the board.
    expect(body.querySelector(".home-board > [data-home-card]").contains(numbers)).toBe(true);
    expect([...body.children].find((node) => !node.matches(".sr-only")).contains(numbers)).toBe(true);
    expect(header.compareDocumentPosition(numbers) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(numbers.compareDocumentPosition(attention) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(checklist.compareDocumentPosition(attention) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(numbers.compareDocumentPosition(checklist) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(attention.compareDocumentPosition(panel) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(panel.compareDocumentPosition(directory) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

// Union Ground has no points economy: the admin rewards card (claims
// queue, fulfillment advance, shipping evidence, reasoned grant and revoke)
// and the reward-economy editor are gone, even when a desk still carries a
// legacy reward queue and the member snapshot still lists reward items.
describe("admin view without a reward economy", () => {
  const legacyQueue = [
    { id: "legacy-grant-1", memberName: "Darnell Brooks", itemKey: "union-swag", labelEn: "Picket-Tested thermos", labelEs: "Termo", fulfillment: "ship", status: "claimed", source: "member_claim", reason: null, note: null, createdLabel: "Jul 27" },
    { id: "legacy-grant-2", memberName: "Maria Fonseca", itemKey: "minutes-name", labelEn: "Name in the Minutes", labelEs: "Tu nombre en el acta", fulfillment: "event", status: "claimed", source: "member_claim", reason: null, note: null, createdLabel: "Jul 27" },
  ];
  const legacyItems = [{ key: "union-swag", labelEn: "Picket-Tested thermos", labelEs: "Termo", points: 400, fulfillment: "ship" }];

  for (const lang of ["en", "es"]) {
    it(`renders no reward queue, grant, revoke, shipping, or economy controls in ${lang}`, async () => {
      const desk = JSON.parse(JSON.stringify(fallbackData.adminDesk));
      desk.rewardQueue = legacyQueue;
      const grantReward = vi.fn();
      const revokeReward = vi.fn();
      const advanceFulfillment = vi.fn();
      renderAdmin(lang, {
        api: makeApi({ loadDesk: vi.fn().mockResolvedValue(desk), grantReward, revokeReward, advanceFulfillment }),
        data: { member: { initials: "AR", chapterName: "Harborview Care United", organizationRoles: ["admin"] }, rewardItems: legacyItems },
      });
      await screen.findAllByText("Alex Rivera");
      expect(document.getElementById("admin-rewards")).toBeNull();
      expect(document.getElementById("admin-reward-economy")).toBeNull();
      expect(document.querySelector('a[href="#admin-rewards"], a[href="#admin-reward-economy"]')).toBeNull();
      for (const label of ["Picket-Tested thermos", "Name in the Minutes", "Termo", "Tu nombre en el acta"]) {
        expect(screen.queryByText(label)).toBeNull();
      }
      for (const key of ["admin.rewardsTitle", "admin.grantReward", "admin.rewardsUnavailable"]) {
        const copy = t(lang, key);
        if (copy && copy !== key) expect(screen.queryByText(copy)).toBeNull();
      }
      expect(screen.queryByRole("button", { name: /^(Mark shipped|Mark delivered|Confirm shipped|Acknowledge contribution|Revoke)$/ })).toBeNull();
      expect(screen.queryByLabelText("Carrier")).toBeNull();
      expect(screen.queryByLabelText("Tracking number")).toBeNull();
      expect(screen.queryByLabelText("Contributions")).toBeNull();
      expect(screen.queryByLabelText("Contributions")).toBeNull();
      expect(grantReward).not.toHaveBeenCalled();
      expect(revokeReward).not.toHaveBeenCalled();
      expect(advanceFulfillment).not.toHaveBeenCalled();
    });
  }
});

describe("admin MFA reset and legal hold management", () => {
  it("refuses self-reset in the UI and requires confirmation for another staff member", async () => {
    const seed = JSON.parse(JSON.stringify(fallbackData.adminDesk));
    const self = seed.mfa.staff[0];
    const other = seed.mfa.staff[1];
    const api = makeApi({ loadDesk: vi.fn().mockResolvedValue(seed), resetMfa: vi.fn().mockResolvedValue({ removed: 1, audited: true, notified: true }) });
    renderAdmin("en", { api, data: { member: { id: self.userId, organizationRoles: ["admin"] } } });
    const card = await screen.findByText("Two-step sign-in status");
    const section = card.closest("article");
    expect(within(section).getByText(/You can't reset your own/)).toBeInTheDocument();
    const otherRow = within(section).getByText(other.fullName).closest(".xus-row");
    fireEvent.click(within(otherRow).getByRole("button"));
    expect(api.resetMfa).not.toHaveBeenCalled();
    const dialog = screen.getByRole("dialog", { name: "Reset two-step sign-in" });
    fireEvent.click(within(dialog).getByRole("button", { name: /Confirm two-step sign-in reset for/ }));
    await waitFor(() => expect(api.resetMfa).toHaveBeenCalledWith(other.userId));
  });
  it.each([
    ["en", "Two-step sign-in status", "Reset two-step sign-in", /Confirm two-step sign-in reset for/,
      "Two-step sign-in was removed. We added a notice in the app asking the worker to set it up again."],
    ["es", "Estado del inicio en dos pasos", "Restablecer el inicio en dos pasos", /Confirmar el restablecimiento del inicio en dos pasos para/,
      "Se quitó el inicio en dos pasos. Dejamos un aviso en la aplicación para pedirle al trabajador que lo configure de nuevo."],
  ])("reports the in-app notice after a reset in %s", async (lang, title, dialogName, confirmation, message) => {
    const seed = structuredClone(fallbackData.adminDesk);
    const [self, other] = seed.mfa.staff;
    const api = makeApi({
      loadDesk: vi.fn().mockResolvedValue(seed),
      resetMfa: vi.fn().mockResolvedValue({ removed: 1, audited: true, notified: true }),
    });
    const { onNotice } = renderAdmin(lang, { api, data: { member: { id: self.userId, organizationRoles: ["admin"] } } });
    const card = (await screen.findByText(title)).closest("article");
    const row = within(card).getByText(other.fullName).closest(".xus-row");
    fireEvent.click(within(row).getByRole("button"));
    const dialog = screen.getByRole("dialog", { name: dialogName });
    fireEvent.click(within(dialog).getByRole("button", { name: confirmation }));
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith(message));
  });

  it("opens hold controls from the admin conversation search without changing staff hats", async () => {
    const api = makeApi({
      listLegalHolds: vi.fn().mockResolvedValue([]),
      loadHoldConversations: vi.fn().mockResolvedValue({ rows: [{ id: "conv-42", memberName: "Renata Cole", title: "Scheduling" }], nextCursor: null }),
      loadLegalHold: vi.fn().mockResolvedValue({ held: false, canManage: true }),
      placeLegalHold: vi.fn().mockResolvedValue({ held: true }),
    });
    renderAdmin("en", { api });
    fireEvent.click(await screen.findByRole("button", { name: "Search conversations" }));
    fireEvent.click(await screen.findByRole("button", { name: "Manage legal hold" }));
    const dialog = screen.getByRole("dialog", { name: "Renata Cole" });
    fireEvent.click(await within(dialog).findByRole("button", { name: "Place legal hold" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Place hold" }));
    await waitFor(() => expect(api.placeLegalHold).toHaveBeenCalledWith("conv-42", "litigation"));
  });
});

describe("admin preservation-order card", () => {
  const HOLD_ROW = {
    conversationId: "conv-7",
    conversationTitle: "Shift changes",
    memberName: "Renata Cole",
    memberInitials: "RC",
    reasonCode: "litigation",
    placedAt: "2026-03-04T12:00:00.000Z",
  };

  function holdApi(overrides = {}) {
    return makeApi({
      listLegalHolds: vi.fn().mockResolvedValue([HOLD_ROW]),
      releaseLegalHold: vi.fn().mockResolvedValue({ released: true }),
      ...overrides,
    });
  }

  function holdCard() {
    return document.querySelector("#admin-legal-holds");
  }

  it("lists an active preservation order with its reason and the date it was placed", async () => {
    renderAdmin("en", { api: holdApi() });
    const card = await waitFor(() => {
      const found = holdCard();
      expect(within(found).getByText("Renata Cole")).toBeInTheDocument();
      return found;
    });
    expect(within(card).getByText("RC")).toBeInTheDocument();
    expect(within(card).getByText("Conversation: Shift changes")).toBeInTheDocument();
    // The reason is translated, not the raw `litigation` slug, and the date is
    // rendered in the reader's locale.
    expect(within(card).getByText(/^Litigation · since /)).toBeInTheDocument();
    expect(within(card).queryByText("No conversation is under legal hold.")).toBeNull();
  });

  it.each([
    ["en", "Litigation · since Jan 4, 2026, 7:17 PM PST"],
    ["es", "Litigio · desde 4 ene 2026, 7:17 p. m. PST"],
  ])("lists the placement instant in the organization clock (%s)", async (lang, expected) => {
    const zones = normalizeGroupTimeZones({ released: true, organization: { timeZone: "America/Los_Angeles" } });
    const listLegalHolds = vi.fn().mockResolvedValue([{ ...HOLD_ROW, placedAt: "2026-01-05T03:17:43Z" }]);
    renderAdmin(lang, { zones, api: holdApi({ listLegalHolds }) });
    expect(await screen.findByText(expected)).toBeVisible();
  });

  it.each([
    ["en", "Litigation · since Jul 19, 2026, 10:05 PM EDT", "Litigation · Time unavailable"],
    ["es", "Litigio · desde 19 jul 2026, 10:05 p. m. EDT", "Litigio · Hora no disponible"],
  ])("shows the placement time and zone or a clear fallback in %s", async (lang, placedLabel, unavailable) => {
    renderAdmin(lang, { api: holdApi({
      listLegalHolds: vi.fn().mockResolvedValue([
        { ...HOLD_ROW, placedAt: "2026-07-20T02:05:47.000Z" },
        { ...HOLD_ROW, conversationId: "conv-missing", memberName: "Missing date", placedAt: null },
        { ...HOLD_ROW, conversationId: "conv-invalid", memberName: "Invalid date", placedAt: "not-a-date" },
      ]),
    }) });
    await waitFor(() => expect(within(holdCard()).getByText("Renata Cole")).toBeInTheDocument());
    expect(within(holdCard()).getByText(placedLabel)).toBeInTheDocument();
    expect(within(holdCard()).getAllByText(unavailable)).toHaveLength(2);
  });

  it("releases a hold only after the confirmation is accepted, and reloads the list", async () => {
    const api = holdApi();
    const { onNotice } = renderAdmin("en", { api });
    const release = await screen.findByRole("button", { name: "Release the legal hold on Renata Cole" });

    // Cancelling the confirmation leaves the hold in place: releasing a
    // preservation order is the one action here that lets messages expire.
    fireEvent.click(release);
    const cancelled = screen.getByRole("group", { name: "Release the legal hold on Renata Cole" });
    fireEvent.click(within(cancelled).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("group", { name: "Release the legal hold on Renata Cole" })).toBeNull();
    expect(api.releaseLegalHold).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Release the legal hold on Renata Cole" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm releasing the legal hold on Renata Cole" }));
    await waitFor(() => expect(api.releaseLegalHold).toHaveBeenCalledWith("conv-7"));
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith("Legal hold released."));
    // The card re-reads rather than dropping the row locally, so what an admin
    // sees afterwards is the server's answer.
    await waitFor(() => expect(api.listLegalHolds).toHaveBeenCalledTimes(2));
  });

  // Ledger 894: the opener disables itself while its confirmation is open, so
  // focus moves to the safe choice (Cancel) and returns to the opener when the
  // confirmation is cancelled, instead of falling to the page.
  it("moves focus into the release confirmation and back to its opener on cancel", async () => {
    renderAdmin("en", { api: holdApi() });
    const opener = await screen.findByRole("button", { name: "Release the legal hold on Renata Cole" });
    opener.focus();
    fireEvent.click(opener);
    const group = screen.getByRole("group", { name: "Release the legal hold on Renata Cole" });
    expect(within(group).getByRole("button", { name: "Cancel" })).toHaveFocus();
    expect(opener).toBeEnabled();
    fireEvent.click(within(group).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(opener).toHaveFocus());
  });

  it("reports a release that changed nothing as news rather than success", async () => {
    const api = holdApi({ releaseLegalHold: vi.fn().mockResolvedValue({ released: false }) });
    const { onNotice } = renderAdmin("en", { api });
    fireEvent.click(await screen.findByRole("button", { name: "Release the legal hold on Renata Cole" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm releasing the legal hold on Renata Cole" }));
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith(
      "No change — that conversation was no longer under a legal hold.",
    ));
  });

  it("names a hold whose member cannot be resolved instead of rendering a blank row", async () => {
    const api = holdApi({
      listLegalHolds: vi.fn().mockResolvedValue([{ ...HOLD_ROW, memberName: "", placedAt: null }]),
    });
    renderAdmin("en", { api });
    const label = await screen.findByRole("button", { name: "Release the legal hold on Preserved conversation" });
    expect(label).toBeInTheDocument();
    expect(within(holdCard()).getByText("Preserved conversation")).toBeInTheDocument();
  });

  it("says the preservation orders could not be loaded and retries on demand", async () => {
    const listLegalHolds = vi.fn()
      .mockRejectedValueOnce(new Error("rpc down"))
      .mockResolvedValue([HOLD_ROW]);
    renderAdmin("en", { api: holdApi({ listLegalHolds }) });
    const card = await waitFor(() => {
      const found = holdCard();
      expect(within(found).getByText("Preservation orders could not be loaded.")).toBeInTheDocument();
      return found;
    });
    fireEvent.click(within(card).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(within(holdCard()).getByText("Renata Cole")).toBeInTheDocument());
    expect(within(holdCard()).queryByText("Preservation orders could not be loaded.")).toBeNull();
  });

  it("says so plainly when no conversation is held", async () => {
    renderAdmin("en", { api: holdApi({ listLegalHolds: vi.fn().mockResolvedValue([]) }) });
    await waitFor(() => expect(
      within(holdCard()).getByText("No conversation is under legal hold."),
    ).toBeInTheDocument());
  });

  it("searches conversations, pages through the matches, and closes the hold dialog again", async () => {
    const loadHoldConversations = vi.fn()
      .mockResolvedValueOnce({ rows: [{ id: "conv-1", memberName: "Renata Cole", title: "Scheduling" }], nextCursor: 25 })
      .mockResolvedValueOnce({ rows: [{ id: "conv-2", memberName: "Ana Diaz", title: "Overtime" }], nextCursor: null });
    const api = holdApi({
      listLegalHolds: vi.fn().mockResolvedValue([]),
      loadHoldConversations,
      loadLegalHold: vi.fn().mockResolvedValue({ held: false, canManage: true }),
    });
    renderAdmin("en", { api });
    fireEvent.change(await screen.findByLabelText("Find a conversation"), { target: { value: " cole " } });
    fireEvent.click(screen.getByRole("button", { name: "Search conversations" }));
    await screen.findByText("Scheduling");
    expect(loadHoldConversations).toHaveBeenCalledWith({ search: "cole", cursor: null });

    fireEvent.click(screen.getByRole("button", { name: "Next conversations" }));
    await screen.findByText("Overtime");
    expect(loadHoldConversations).toHaveBeenLastCalledWith({ search: "cole", cursor: 25 });

    fireEvent.click(screen.getByRole("button", { name: "Manage legal hold" }));
    const dialog = await screen.findByRole("dialog", { name: "Ana Diaz" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    fireEvent.transitionEnd(document.querySelector(".dialog-backdrop"));
    await waitFor(() => expect(document.querySelector(".dialog-backdrop")).toBeNull());
  });

  it("reports a failed conversation search on the card instead of an empty result", async () => {
    const api = holdApi({
      listLegalHolds: vi.fn().mockResolvedValue([]),
      loadHoldConversations: vi.fn().mockRejectedValue(new Error("rpc down")),
    });
    renderAdmin("en", { api });
    fireEvent.click(await screen.findByRole("button", { name: "Search conversations" }));
    await waitFor(() => expect(within(holdCard()).getByRole("alert")).toHaveTextContent(
      "Preservation orders could not be loaded.",
    ));
  });


  it("keeps the conversation search button focused while the search runs", async () => {
    const api = holdApi({
      listLegalHolds: vi.fn().mockResolvedValue([]),
      loadHoldConversations: vi.fn().mockResolvedValue({ rows: [{ id: "conv-1", memberName: "Renata Cole", title: "Scheduling" }], nextCursor: null }),
    });
    renderAdmin("en", { api });
    fireEvent.change(await screen.findByLabelText("Find a conversation"), { target: { value: "cole" } });
    await expectHeldWriteFocus(api.loadHoldConversations, screen.getByRole("button", { name: "Search conversations" }));
    await screen.findByText("Scheduling");
    expect(api.loadHoldConversations).toHaveBeenCalledTimes(1);
  });
});

describe("admin MFA reset confirmation dialog", () => {
  it("abandons an MFA reset when the confirmation dialog is dismissed", async () => {
    const seed = JSON.parse(JSON.stringify(fallbackData.adminDesk));
    const other = seed.mfa.staff[1];
    const api = makeApi({ loadDesk: vi.fn().mockResolvedValue(seed), resetMfa: vi.fn() });
    renderAdmin("en", { api, data: { member: { id: seed.mfa.staff[0].userId, organizationRoles: ["admin"] } } });
    const section = (await screen.findByText("Two-step sign-in status")).closest("article");
    const row = within(section).getByText(other.fullName).closest(".xus-row");

    fireEvent.click(within(row).getByRole("button"));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Reset two-step sign-in" })).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Reset two-step sign-in" })).toBeNull());

    // The dialog's own close control is the same abandonment, and neither one
    // touches the endpoint.
    fireEvent.click(within(row).getByRole("button"));
    const reopened = await screen.findByRole("dialog", { name: "Reset two-step sign-in" });
    fireEvent.click(within(reopened).getByRole("button", { name: "Close" }));
    // The close guard runs off a microtask, so the exit only starts once it has
    // allowed the close; the surface leaves the DOM after its transition ends.
    await waitFor(() => expect(document.querySelector(".dialog-backdrop")).toHaveAttribute("data-state", "closing"));
    fireEvent.transitionEnd(document.querySelector(".dialog-backdrop"));
    await waitFor(() => expect(document.querySelector(".dialog-backdrop")).toBeNull());
    expect(api.resetMfa).not.toHaveBeenCalled();
  });
});

// REQ-UG-UNION-CATALOG-SETUP-REVIEW-PREFILL-20260925: the setup review is
// its own admin page, and the overview carries the setup banner while the
// organization has at most one chapter.
describe("admin organization setup", () => {
  const data = { member: { initials: "AR", chapterName: "Harborview Care United", organizationRoles: ["admin"], organizationId: "a1b2c3d4-0000-4000-8000-000000000001" } };

  function renderAt(path, desk) {
    window.history.replaceState({}, "", path);
    const api = makeApi({ loadDesk: vi.fn().mockResolvedValue(desk) });
    render(
      <LanguageProvider lang="en">
        <WorkspacePages view="admin" hat="admin" location={window.location.href} navigate={vi.fn()}>
          <AdminView data={data} api={api} onNotice={vi.fn()} demo />
        </WorkspacePages>
      </LanguageProvider>,
    );
    return api;
  }

  afterEach(() => {
    window.history.replaceState({}, "", "/");
    window.localStorage.clear();
  });

  it("mounts the setup review page at /m/admin/setup-review, sending nothing in the demo", async () => {
    renderAt("/m/admin/setup-review", JSON.parse(JSON.stringify(fallbackData.adminDesk)));
    expect(await screen.findByRole("heading", { name: "Set up your organization", level: 2 })).toBeInTheDocument();
    expect(screen.getAllByText("Setting up from public records isn't available in the demo.").length).toBeGreaterThan(0);
    expect(screen.queryByText("Where does your organization belong?")).toBeNull();
  });

  it("shows the setup banner on the overview only while the organization has one campaign", async () => {
    const desk = JSON.parse(JSON.stringify(fallbackData.adminDesk));
    desk.organization.chapters = desk.organization.chapters.slice(0, 1);
    renderAt("/m/admin", desk);
    expect(await screen.findByRole("link", { name: "Start setup" })).toHaveAttribute("href", "/m/admin/setup-review");
  });

  it("hides the banner for a populated organization", async () => {
    renderAt("/m/admin", JSON.parse(JSON.stringify(fallbackData.adminDesk)));
    await screen.findAllByText("Meetings held");
    expect(screen.queryByRole("link", { name: "Start setup" })).toBeNull();
  });
});

// Lane uc-3a-web: the organization verification request, the vouch list and
// the platform verifier's queue are admin pages. The demo sends nothing; the
// verifier queue reaches the claim review route only through the api.
describe("admin union catalog verification pages", () => {
  const data = { member: { initials: "AR", chapterName: "Harborview Care United", organizationRoles: ["admin"], organizationId: "a1b2c3d4-0000-4000-8000-000000000001" } };

  function renderAt(path, { lang = "en", demo = false, sampleLive = false, apiOverrides = {}, navigate = vi.fn() } = {}) {
    window.history.replaceState({}, "", path);
    const api = makeApi({ loadDesk: vi.fn().mockResolvedValue(JSON.parse(JSON.stringify(fallbackData.adminDesk))), ...apiOverrides });
    render(
      <LanguageProvider lang={lang}>
        <WorkspacePages view="admin" hat="admin" location={window.location.href} navigate={navigate}>
          <AdminView data={data} api={api} onNotice={vi.fn()} demo={demo} sampleLive={sampleLive} />
        </WorkspacePages>
      </LanguageProvider>,
    );
    return api;
  }

  afterEach(() => {
    window.history.replaceState({}, "", "/");
  });

  it("mounts People waiting at /m/admin/people-waiting through api.requestIntakeReview", async () => {
    const requestIntakeReview = vi.fn().mockRejectedValue({ status: 403, error: "not-permitted", reason: null });
    renderAt("/m/admin/people-waiting", { demo: false, apiOverrides: { requestIntakeReview } });
    expect(await screen.findByText("This page is for Union Ground's intake reviewers.")).toBeInTheDocument();
    expect(requestIntakeReview).toHaveBeenCalledWith("summary", {});
  });
});

describe("admin view MFA reset while it runs", () => {
  const maria = { userId: "10000000-0000-4000-8000-000000000001", fullName: "Maria Fonseca", initials: "MF", memberSince: 2024, chapterName: "Harborview Care United", roles: [] };
  const NAME = "Maria Fonseca — With the campaign since 2024 · Harborview Care United — Worker ID ending 000001";
  async function openConfirmation(api) {
    const { onNotice } = renderAdmin("en", { api });
    await screen.findAllByText("Alex Rivera");
    fireEvent.change(screen.getByRole("searchbox", { name: "Search workers by name (min 2 characters)" }), { target: { value: "Maria" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    fireEvent.click(await screen.findByRole("button", { name: `Reset two-step sign-in for ${NAME}` }));
    const confirmation = screen.getByRole("dialog", { name: "Reset two-step sign-in" });
    return { confirmation, onNotice, remove: within(confirmation).getByRole("button", { name: `Confirm two-step sign-in reset for ${NAME}` }) };
  }

  it("explains the session effect when reset finds no two-step methods", async () => {
    const api = makeApi({ searchMembers: vi.fn().mockResolvedValue([maria]), resetMfa: vi.fn().mockResolvedValue({ removed: 0, notified: true, staleSessionsBlocked: true }) });
    const { confirmation, remove, onNotice } = await openConfirmation(api);
    expect(within(confirmation).getByText(/blocks their existing sign-in sessions/)).toBeVisible();
    fireEvent.click(remove);
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith("No two-step methods were removed. Existing sign-in sessions were blocked."));
  });

  it("keeps Confirm reset focused and pending while the reset runs, with Cancel pending too", async () => {
    const api = makeApi({ searchMembers: vi.fn().mockResolvedValue([maria]), resetMfa: vi.fn().mockResolvedValue({ removed: 1, notified: true }) });
    const { confirmation, remove } = await openConfirmation(api);
    await expectHeldWriteFocus(api.resetMfa, remove, () => {
      fireEvent.click(remove);
      const cancel = within(confirmation).getByRole("button", { name: "Cancel" });
      expect(cancel).toBeEnabled();
      expect(cancel).toHaveAttribute("aria-disabled", "true");
    });
    expect(api.resetMfa).toHaveBeenCalledOnce();
  });

  it("resets once when Confirm reset is activated twice in one tick", async () => {
    const api = makeApi({ searchMembers: vi.fn().mockResolvedValue([maria]), resetMfa: vi.fn().mockResolvedValue({ removed: 1, notified: true }) });
    const { remove } = await openConfirmation(api);
    await expectOneWriteFromOneTick(api.resetMfa, [() => fireEvent.click(remove), () => fireEvent.click(remove)]);
  });

  it("resets again from an immediate press after a reset that throws at once", async () => {
    const api = makeApi({ searchMembers: vi.fn().mockResolvedValue([maria]), resetMfa: vi.fn().mockResolvedValue({ removed: 1, notified: true }) });
    const { remove } = await openConfirmation(api);
    await expectReadyRetryAfterThrowAtOnce(api.resetMfa, remove);
  });
});

describe("admin rewards card", () => {
const dataWithItems = { member: { initials: "AR" }, rewardItems: fallbackData.rewardItems };
  it.each([
    ["en", "2 invitations could not be delivered", "7 invitations are waiting to be accepted", "Next"],
    ["es", "2 invitaciones no se pudieron entregar", "7 invitaciones esperan ser aceptadas", "Siguiente"],
  ])("opens the matching invitation statuses first from Admin attention (%s)", async (lang, failedLink, pendingLink, next) => {
    const expiry = new Date(Date.now() + 86400000).toISOString();
    const rows = (status, count) => Array.from({ length: count }, (_, index) => ({
      id: `${status}-${index}`,
      fullName: `${status} fixture ${index}`,
      normalizedEmail: `${status}-${index}@example.test`,
      status,
      expiresAt: expiry,
      locale: lang,
    }));
    const accepted = rows("accepted", 6);
    const pending = rows("pending", 7);
    const failed = rows("delivery_failed", 2);
    const desk = {
      ...fallbackData.adminDesk,
      invitations: {
        chapter: { id: "chapter-1", name: "Tamarack" },
        items: [...accepted, ...pending, ...failed],
      },
    };
    const api = makeApi({ loadDesk: vi.fn().mockResolvedValue(desk) });
    const navigate = vi.fn();
    const tree = () => (
      <LanguageProvider lang={lang}>
        <WorkspacePages view="admin" hat="admin" location={window.location.href} navigate={navigate} menu={false}>
          <AdminView data={dataWithItems} api={api} onNotice={vi.fn()} demo sampleLive />
        </WorkspacePages>
      </LanguageProvider>
    );
    window.history.replaceState({}, "", "/m/admin");
    const view = render(tree());
    const show = (path) => {
      window.history.replaceState({}, "", path);
      view.rerender(tree());
    };
    const follow = async (name) => {
      const link = await screen.findByRole("link", { name });
      fireEvent.click(link);
      const href = link.getAttribute("href");
      expect(navigate.mock.lastCall.slice(0, 2)).toEqual(["admin", href]);
      show(href);
    };
    const card = () => within(document.getElementById("admin-invitations"));
    const names = () => card().getAllByText(/^(accepted|pending|delivery_failed) fixture/).map((node) => node.textContent);

    await follow(failedLink);
    expect(names()).toEqual([...failed, ...accepted.slice(0, 4)].map((row) => row.fullName));
    fireEvent.click(card().getByRole("button", { name: next }));
    expect(names()).toContain(accepted[5].fullName);

    show("/m/admin");
    await follow(pendingLink);
    expect(names()).toEqual(pending.slice(0, 6).map((row) => row.fullName));
    fireEvent.click(card().getByRole("button", { name: next }));
    expect(names()).toContain(pending[6].fullName);

    show("/m/admin");
    await follow(failedLink);
    expect(names().slice(0, 2)).toEqual(failed.map((row) => row.fullName));
  });
});
