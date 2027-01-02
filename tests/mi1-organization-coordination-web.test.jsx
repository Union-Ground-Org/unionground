// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { flushSync } from "react-dom";
import { describe, expect, it, vi } from "vitest";
import { createOrganizationCoordinationAdapter } from "../src/features/coordination/adapter.js";
import {
  canManageCoordination,
  canPerformCoordinationIntent,
  coordinationScopeIsAuthoritative,
  normalizeCoordinationActor,
  normalizeCoordinationMessagePage,
  normalizeCoordinationSnapshot,
  visibleCoordinationTabs,
} from "../src/features/coordination/authorization.js";
import { WorkspacePages } from "../src/components/WorkspacePages.jsx";
import { KeptDraftsProvider, useKeeper } from "../src/lib/keptDrafts.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { WorkspaceThemeContext } from "../src/lib/workspaceTheme.js";
import { catalogue, dateTimeFormat, t as translate } from "../src/lib/i18n.js";
import { OrganizationCoordinationView } from "../src/views/OrganizationCoordinationView.jsx";
import { OrganizationCoordinationDesk } from "../src/features/coordination/ui/OrganizationCoordinationDesk.jsx";
import { CoordinationWorkflowPanels } from "../src/features/coordination/ui/CoordinationWorkflowPanels.jsx";
import { mountStylesheets } from "./helpers/appStylesheet.js";
import { BusyTestHost, expectHeldWriteFocus } from "./helpers/busyWriteFocus.js";
import { expectRefusedEveryWay } from "./helpers/blockedPress.js";
import {
  COORDINATION_EXPORT_FORMATS,
  COORDINATION_EXTENSION_FIELDS,
  COORDINATION_EXTENSIONS_RETRYABLE_STATES,
  COORDINATION_MUTATION_EXTENSION_TOUCH,
  COORDINATION_RPCS,
  EMPTY_COORDINATION_EXTENSIONS,
  EMPTY_COORDINATION_SNAPSHOT,
} from "../src/features/coordination/contract.js";
import {
  buildCoordinationActor,
  coordinationExtensionsScope,
  createWiredCoordinationAdapter,
  loadCoordinationSessionScope,
  mergeCoordinationScope,
  MI1_COORDINATION_DATABASE_DEPENDENCIES,
  useCoordinationActor,
  useCoordinationDirectoryExtensions,
} from "../src/lib/mi1CoordinationWiring.js";

// The page-level loading and unavailable states a ready page must not show.
const READY_UNAVAILABLE_SURFACES = "div.oi-state, .coord-state, .coord-state-copy:not(.coord-desk .coord-state-copy), .member-support-state";

// A SpokenMessage that says something now (#17086).
const SPOKEN = (_text, node) => node.matches('[aria-live="polite"][aria-atomic="true"]:not(:empty)');

// A member of an organization the SERVER has confirmed for this session:
// sessionScope "resolved" is what mergeCoordinationScope stamps once
// get_my_chapter_memberships has answered, and the deferred directory request —
// whose RPC resolves its own organization server-side and writes a
// 'directory_viewed' row for it — is reachable in that state only.
const member = buildCoordinationActor({
  userId: "user-1",
  organizationId: "org-1",
  membershipStatus: "active",
  selectedHat: "member",
  mfaSatisfied: true,
  sessionScope: "resolved",
});

const staff = buildCoordinationActor({
  ...member,
  selectedHat: "coordinator",
  organizationRoles: ["coordinator"],
});

const chapterStaff = buildCoordinationActor({
  ...staff,
  chapterId: "wor",
});

const snapshot = {
  state: "ready",
  organizationId: "org-1",
  staff: true,
  records: [{ id: "mission-1", kind: "mission", title: "Shared mission", status: "active", visibility: "members" }],
  // The inert database projection may still carry per-mission points rows.
  // Union Ground ranks no one, so nothing below may ever render them.
  leaderboards: [{ missionId: "mission-1", title: "Shared mission", rows: [{ alias: "Member A13F", points: 20, status: "active" }] }],
  messages: [],
  resources: [],
  exportRuns: [],
  outreach: [],
};

it("counts the loaded coordination records on the selected Fern section", () => {
  render(<LanguageProvider lang="en"><WorkspaceThemeContext.Provider value="union-ground">
    <OrganizationCoordinationDesk actor={staff} model={snapshot} status="ready" />
  </WorkspaceThemeContext.Provider></LanguageProvider>);
  const panel = screen.getByRole("tabpanel");
  expect(within(panel).getByText("Records shown").closest(".coord-fern-records")).toHaveTextContent("1 record");
  fireEvent.click(screen.getByRole("tab", { name: translate("en", "coordination.tab.network") }));
  const network = screen.getByRole("tabpanel");
  expect(within(network).getByText("0 records")).toBeVisible();
  expect(network.querySelector(".coord-fern-records")).toBeNull();
});

async function waitForOperable(button) {
  // A same-scope reload can leave the control mounted while it blocks presses.
  await waitFor(() => {
    expect(button).toBeInTheDocument();
    expect(button).toBeEnabled();
    expect(button).not.toHaveAttribute("aria-busy", "true");
    expect(button).not.toHaveAttribute("aria-disabled", "true");
  });
}

async function submitWhenReady(button) {
  await waitForOperable(button);
  fireEvent.click(button);
}

const memberSearchResults = {
  items: [
    { userId: "member-1", name: "Elena García", chapterName: "North" },
    { userId: "member-2", name: "Elena García", chapterName: "South" },
  ],
  hasMore: false,
};

async function selectPickerMember(form, id, lang = "en") {
  const label = (key) => translate(lang, `coordination.memberPicker.${key}`);
  fireEvent.change(form.getByLabelText(label("name")), { target: { value: "García" } });
  fireEvent.click(form.getByRole("button", { name: label("search") }));
  const picker = await form.findByLabelText(label("member"));
  expect(within(picker).getByRole("option", { name: "Elena García · South" })).toBeVisible();
  fireEvent.change(picker, { target: { value: id } });
  return picker;
}

it.each(["en", "es"])("lets a confirmed chapterless Admin record outreach in %s", async (lang) => {
  const actor = buildCoordinationActor({ ...staff, selectedHat: "admin", organizationRoles: ["admin"] });
  const label = (key) => translate(lang, `coordination.${key}`);
  const options = "get_chapterless_coordination_outreach_options";
  const write = vi.fn()
    .mockResolvedValueOnce({ error: { code: "22023", message: "member unavailable" } })
    .mockResolvedValueOnce({ data: { recorded: true } });
  const rpc = vi.fn(async (name, args) => {
    if (name === "get_my_chapter_memberships") {
      return { data: [{ selected: true, organizationId: "org-1", chapterId: null, organizationRoles: ["admin"] }] };
    }
    if (name === options && args.p_member_query === "García") return { data: memberSearchResults };
    if (name === options) return { data: { campaigns: [{ id: "campaign-1", title: "Campaign" }], nextCampaignId: null } };
    if (name === COORDINATION_RPCS.outreach) return write(args);
    if (name === COORDINATION_RPCS.snapshot) return { data: { state: "empty", organizationId: null, records: [] } };
    return { data: {} };
  });
  render(<LanguageProvider lang={lang}><OrganizationCoordinationView actor={actor} client={{ rpc }} /></LanguageProvider>);
  const save = await screen.findByRole("button", { name: label("outreachRecord") });
  const form = within(save.closest("form"));
  const campaign = form.getByLabelText(label("outreachCampaign"));
  fireEvent.change(campaign, { target: { value: "campaign-1" } });
  const member = await selectPickerMember(form, "member-2", lang);
  const note = form.getByLabelText(label("outreachNote"));
  fireEvent.change(note, { target: { value: "Outreach note" } });
  await submitWhenReady(save);
  expect(await form.findByText(label("noticeRecordUnavailable"))).toBeVisible();
  expect(campaign).toHaveValue("campaign-1");
  expect(member).toHaveValue("member-2");
  expect(note).toHaveValue("Outreach note");
  await submitWhenReady(save);
  expect(await form.findByText(label("noticeOutreachRecorded"))).toBeVisible();
  expect(note).toHaveValue("");
  expect(rpc).toHaveBeenCalledWith(options, { p_organization_id: "org-1", p_member_query: "García" });
  expect(write).toHaveBeenCalledWith(expect.objectContaining({ p_campaign_id: "campaign-1", p_target_user_id: "member-2", p_note: "Outreach note" }));
  expect(screen.queryByRole("button", { name: label("panel.addMember") })).not.toBeInTheDocument();
  expect(screen.queryByRole("tab", { name: label("tab.chapter") })).not.toBeInTheDocument();
});

it("waits for confirmed scope and distinguishes a failed campaign read from an empty list", async () => {
  const actor = buildCoordinationActor({ ...staff, selectedHat: "admin", organizationRoles: ["admin"] });
  const options = "get_chapterless_coordination_outreach_options";
  let resolveScope;
  const scope = new Promise((resolve) => { resolveScope = resolve; });
  const read = vi.fn().mockResolvedValueOnce({ error: { code: "PGRST202" } })
    .mockResolvedValueOnce({ data: null })
    .mockResolvedValueOnce({ data: { campaigns: [], nextCampaignId: null } });
  const rpc = vi.fn(async (name, args) => {
    if (name === "get_my_chapter_memberships") return scope;
    if (name === options) return read(args);
    if (name === COORDINATION_RPCS.snapshot) return { data: { state: "empty" } };
    return { data: {} };
  });
  render(<LanguageProvider lang="en"><OrganizationCoordinationView actor={actor} client={{ rpc }} /></LanguageProvider>);
  expect(read).not.toHaveBeenCalled();
  await act(async () => resolveScope({ data: [{
    selected: true, organizationId: "org-1", chapterId: null, organizationRoles: ["admin"],
  }] }));
  expect(await screen.findByText(translate("en", "coordination.outreachCampaignsFailed"))).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: translate("en", "coordination.stateRetry") }));
  expect(await screen.findByText(translate("en", "coordination.outreachCampaignsFailed"))).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: translate("en", "coordination.stateRetry") }));
  expect(await screen.findByText(translate("en", "coordination.outreachCampaignsEmpty"))).toBeVisible();
  expect(read).toHaveBeenCalledTimes(3);
  expect(screen.queryByRole("button", { name: translate("en", "coordination.outreachRecord") })).not.toBeInTheDocument();
});

it("can confirm Coordination scope when a retry answers the still-pending discovery", async () => {
  let finishDiscovery;
  const discovery = new Promise((resolve) => { finishDiscovery = resolve; });
  const confirmed = { data: [{
    selected: true, organizationId: "org-1", chapterId: null, organizationRoles: ["admin"],
  }] };
  const client = { rpc: vi.fn().mockReturnValueOnce(discovery).mockResolvedValue(confirmed) };
  const actor = { ...staff, selectedHat: "admin", organizationRoles: ["admin"] };
  function ScopeProbe() {
    const { actor: current, retryScope } = useCoordinationActor(client, actor);
    return <button onClick={() => void retryScope()}>{current.sessionScope}</button>;
  }
  render(<ScopeProbe />);
  fireEvent.click(screen.getByRole("button", { name: "pending" }));
  expect(await screen.findByRole("button", { name: "resolved" })).toBeVisible();
  await act(async () => finishDiscovery(confirmed));
});

it("refuses an unconfirmed chapterless Admin before reading outreach choices", async () => {
  const rpc = vi.fn();
  const adapter = createOrganizationCoordinationAdapter({ rpc });
  const actor = buildCoordinationActor({
    ...staff, selectedHat: "admin", organizationRoles: ["admin"], sessionScope: "unconfirmed",
  });
  await expect(adapter.loadChapterlessOutreachCampaigns(actor)).rejects.toMatchObject({ code: "42501" });
  await expect(adapter.searchMembers(actor, "García")).rejects.toMatchObject({ code: "42501" });
  expect(rpc).not.toHaveBeenCalled();
});

it("loads more eligible campaigns without reselecting a campaign, and discards a superseded Admin's page", async () => {
  const actor = buildCoordinationActor({ ...staff, selectedHat: "admin", organizationRoles: ["admin"] });
  const options = "get_chapterless_coordination_outreach_options";
  const label = (key) => translate("en", `coordination.${key}`);
  let finishObsoletePage;
  const obsoletePage = new Promise((resolve) => { finishObsoletePage = resolve; });
  const rpc = vi.fn(async (name, args) => {
    if (name === "get_my_chapter_memberships") return { data: [{
      selected: true, organizationId: "org-1", chapterId: null, organizationRoles: ["admin"],
    }] };
    if (name === options && args.p_after_id === "first") {
      return { data: { campaigns: [{ id: "second", title: "Second campaign" }], nextCampaignId: "second" } };
    }
    if (name === options && args.p_after_id === "second") return obsoletePage;
    if (name === options) return { data: { campaigns: [{ id: "first", title: "First campaign" }], nextCampaignId: "first" } };
    return { data: {} };
  });
  const client = { rpc };
  const view = (current, backend) => <LanguageProvider lang="en">
    <OrganizationCoordinationView actor={current} client={backend} />
  </LanguageProvider>;
  const { rerender } = render(view(actor, client));
  const campaign = await screen.findByLabelText(label("outreachCampaign"));
  fireEvent.change(campaign, { target: { value: "first" } });
  fireEvent.click(screen.getByRole("button", { name: label("outreachCampaignsMore") }));
  expect(await screen.findByRole("option", { name: "Second campaign" })).toBeVisible();
  expect(campaign).toHaveValue("first");
  fireEvent.click(screen.getByRole("button", { name: label("outreachCampaignsMore") }));
  await waitFor(() => expect(rpc).toHaveBeenCalledWith(options, { p_organization_id: "org-1", p_after_id: "second" }));

  const other = { rpc: vi.fn(async (name) => {
    if (name === "get_my_chapter_memberships") return { data: [{
      selected: true, organizationId: "org-2", chapterId: null, organizationRoles: ["admin"],
    }] };
    if (name === options) return { data: { campaigns: [{ id: "other", title: "Other campaign" }] } };
    return { data: {} };
  }) };
  rerender(view({ ...actor, userId: "user-2", selectedOrganizationId: "org-2" }, other));
  expect(await screen.findByRole("option", { name: "Other campaign" })).toBeVisible();
  await act(async () => finishObsoletePage({ data: { campaigns: [{ id: "obsolete", title: "Obsolete campaign" }] } }));
  expect(screen.queryByRole("option", { name: /first|second|obsolete/i })).not.toBeInTheDocument();
});

it.each(["en", "es"])("lets an Advisor find and assign a coalition member in %s", async (lang) => {
  const actor = buildCoordinationActor({ ...staff, selectedHat: "advisor", organizationRoles: ["advisor"] });
  const records = [
    { id: "coalition-1", kind: "coalition", title: "Coalition", status: "active", organizationId: "org-1" },
    { id: "committee-1", kind: "committee", title: "Committee", status: "active", organizationId: "org-1" },
  ];
  const lookup = vi.fn()
    .mockRejectedValueOnce(new Error("network offline"))
    .mockResolvedValueOnce({ items: [], hasMore: false })
    .mockResolvedValueOnce(memberSearchResults);
  const rpc = vi.fn(async (name, args) => {
    if (name === "get_my_chapter_memberships") return { data: [{ selected: true, organizationId: "org-1", organizationRoles: ["advisor"] }] };
    if (name === COORDINATION_RPCS.snapshot) return { data: { ...snapshot, records } };
    if (name === COORDINATION_RPCS.searchMembers) return { data: await lookup(args) };
    if (name === COORDINATION_RPCS.assignParticipant) return { data: { saved: true } };
    return { data: {} };
  });
  const label = (key) => translate(lang, `coordination.${key}`);
  render(<LanguageProvider lang={lang}><OrganizationCoordinationView actor={actor} client={{ rpc }} /></LanguageProvider>);
  fireEvent.click(await screen.findByRole("tab", { name: label("tab.coalitions") }));
  const save = await screen.findByRole("button", { name: label("panel.addMember") });
  const form = within(save.closest("form"));
  const work = form.getByLabelText(label("panel.workRecord"));
  expect(within(work).queryByRole("option", { name: "Coalition" })).not.toBeInTheDocument();
  fireEvent.change(work, { target: { value: "committee-1" } });
  expect(save).toHaveAttribute("aria-disabled", "true");
  expect(lookup).not.toHaveBeenCalled();
  fireEvent.submit(save.closest("form"));
  expect(rpc.mock.calls.some(([name]) => name === COORDINATION_RPCS.assignParticipant)).toBe(false);
  const query = form.getByLabelText(label("memberPicker.name"));
  const search = form.getByRole("button", { name: label("memberPicker.search") });
  fireEvent.change(query, { target: { value: "García" } });
  fireEvent.keyDown(query, { key: "Enter" });
  expect(await form.findByText(label("memberPicker.error"))).toBeVisible();
  fireEvent.click(search);
  expect(await form.findByText(label("memberPicker.empty"))).toBeVisible();
  await selectPickerMember(form, "member-2", lang);
  expect(lookup).toHaveBeenLastCalledWith({ p_organization_id: "org-1", p_query: "García" });
  await submitWhenReady(save);
  expect(await form.findByText(label("noticeMemberSelectionSaved"))).toBeVisible();
  expect(rpc).toHaveBeenCalledWith(COORDINATION_RPCS.assignParticipant, expect.objectContaining({
    p_record_id: "committee-1", p_user_id: "member-2", p_role: "committee_member",
  }));
});

it("ignores search results superseded by a new name without losing the newer selection", async () => {
  let settle;
  const pending = new Promise(resolve => { settle = resolve; });
  const onSearchMembers = vi.fn().mockReturnValueOnce(pending).mockResolvedValueOnce(memberSearchResults);
  const records = [{ id: "committee-1", kind: "committee", title: "Committee", status: "active", organizationId: "org-1" }];
  render(<LanguageProvider lang="en"><CoordinationWorkflowPanels tab="coalitions" actor={staff}
    model={{ ...snapshot, records }} actions={{ onSearchMembers }} /></LanguageProvider>);
  const query = screen.getByLabelText("Worker name");
  fireEvent.change(query, { target: { value: "Old name" } });
  fireEvent.click(screen.getByRole("button", { name: "Search workers" }));
  expect(screen.getByText("Searching workers…")).toBeVisible();
  const picker = await selectPickerMember(screen, "member-2");
  await act(async () => settle({ items: [{ userId: "old", name: "Old name" }], hasMore: false }));
  expect(picker).toHaveValue("member-2");
  expect(within(picker).queryByRole("option", { name: "Old name" })).not.toBeInTheDocument();
});

describe("coordination form feedback (#9466)", () => {
  it.each(["en", "es"])("places a refused join next to the affected record (%s)", async (lang) => {
    const join = vi.fn().mockRejectedValue({ code: "42501", message: "internal policy denial" });
    const load = vi.fn(async () => snapshot);
    render(<LanguageProvider lang={lang}><OrganizationCoordinationView actor={staff} api={{ load, join }} /></LanguageProvider>);
    const card = (await screen.findByRole("heading", { name: "Shared mission" })).closest("article");
    const button = within(card).getByRole("button", { name: translate(lang, "coordination.cardJoin") });
    await submitWhenReady(button);
    expect(await within(card).findByRole("alert")).toHaveTextContent(translate(lang, "rpcError.notPermitted"));
    expect(join).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("internal policy denial")).not.toBeInTheDocument();
  });

  it.each([
    { chapter: "wor", keepsRefusal: true, scope: "the same authority" },
    { chapter: "bos", keepsRefusal: false, scope: "a different campaign" },
  ])("handles a pending Join refusal when membership resolves to $scope", async ({ chapter, keepsRefusal }) => {
    let resolveMemberships;
    const memberships = new Promise(resolve => { resolveMemberships = resolve; });
    let resolveJoin;
    const join = new Promise(resolve => { resolveJoin = resolve; });
    const rpc = vi.fn(async (name) => {
      if (name === "get_my_chapter_memberships") return memberships;
      if (name === COORDINATION_RPCS.snapshot) return { data: snapshot, error: null };
      if (name === COORDINATION_RPCS.messagesPage) return { data: { messages: [], nextCursor: null }, error: null };
      if (name === COORDINATION_RPCS.join) return join;
      return { data: [], error: null };
    });
    render(<LanguageProvider lang="en"><OrganizationCoordinationView actor={chapterStaff} client={{ rpc }} /></LanguageProvider>);
    const card = (await screen.findByRole("heading", { name: "Shared mission" })).closest("article");
    const button = within(card).getByRole("button", { name: translate("en", "coordination.cardJoin") });
    await submitWhenReady(button);
    expect(rpc).toHaveBeenCalledWith(COORDINATION_RPCS.join, expect.objectContaining({ p_record_id: "mission-1" }));

    await act(async () => resolveMemberships(membershipsFor("org-1", chapter)));
    expect(rpc.mock.calls.filter(([name]) => name === COORDINATION_RPCS.snapshot)).toHaveLength(2);
    await act(async () => resolveJoin({ data: null, error: { code: "42501", message: "internal policy denial" } }));

    const currentCard = screen.getByRole("heading", { name: "Shared mission" }).closest("article");
    expect(within(currentCard).getByRole("button", { name: translate("en", "coordination.cardJoin") })).not.toHaveAttribute("aria-busy");
    if (keepsRefusal) {
      expect(within(currentCard).getByRole("alert")).toHaveTextContent(translate("en", "rpcError.notPermitted"));
    } else {
      expect(within(currentCard).queryByRole("alert")).not.toBeInTheDocument();
    }
  });

  const model = {
    ...snapshot,
    records: [...snapshot.records,
      { id: "network-1", kind: "network_link", title: "Partner network", organizationId: "org-1", partnerOrganizationId: "org-2", status: "active" },
      { id: "conversation-1", kind: "network_conversation", title: "Planning", status: "active" },
      { id: "campaign-1", kind: "mobilization_campaign", title: "Outreach", status: "active" },
    ],
  };
  const cases = [
    { action: "create", button: "creatorCreate", field: "creatorTitleField", success: "noticeCreated", failure: "rpcError.notPermitted", error: { code: "42501" } },
    { action: "message", tab: "network", button: "messageSend", field: "messageBody", selection: ["messageConversation", "conversation-1"], success: "noticeMessageSent", failure: "coordination.noticeRecordUnavailable", error: { code: "22023", message: "coordination conversation unavailable" } },
    { action: "outreach", tab: "mobilize", button: "outreachRecord", field: "outreachNote", selection: ["outreachCampaign", "campaign-1"], success: "noticeOutreachRecorded", failure: "coordination.noticeRecordUnavailable", error: { code: "22023", message: "member unavailable" } },
    { action: "setPermission", tab: "network", button: "panel.grantPermission", field: "panel.partnerOrganizationId", selection: ["panel.acceptedNetwork", "network-1"], success: "noticePermissionSaved", failure: "coordination.noticeRecordUnavailable", error: { code: "22023", message: "active organization network unavailable" }, keepDraft: true },
    { action: "resource", tab: "network", button: "panel.submitResource", field: "panel.title", selection: ["panel.network", "network-1"], success: "noticeResourceSubmitted", failure: "coordination.noticeMfaRequired", error: { code: "42501", message: "mfa required" }, keepDraft: true },
  ];

  async function waitForMountReload(load, button) {
    await waitFor(() => {
      expect(load).toHaveBeenCalledTimes(2);
      // Page forms can still be disabled for validation until a page is selected.
      expect(button).not.toHaveAttribute("aria-busy", "true");
    });
  }

  it.each(["en", "es"].flatMap((lang) => cases.map((entry) => ({ ...entry, lang }))))(
    "keeps the $lang $action save result in its own form", async (entry) => {
      const { lang } = entry;
      const t = (key) => translate(lang, "coordination." + key);
      const write = vi.fn().mockRejectedValueOnce(entry.error).mockResolvedValueOnce({ ok: true });
      const api = { load: vi.fn(async () => model), searchMembers: vi.fn().mockResolvedValue(memberSearchResults), [entry.action]: write };
      render(<LanguageProvider lang={lang}><OrganizationCoordinationView actor={staff} api={api} /></LanguageProvider>);
      if (entry.tab) fireEvent.click(await screen.findByRole("tab", { name: t("tab." + entry.tab) }));
      const button = await screen.findByRole("button", { name: t(entry.button), exact: true });
      await waitForMountReload(api.load, button);
      const form = within(button.closest("form"));
      if (entry.selection) fireEvent.change(form.getByLabelText(t(entry.selection[0])), { target: { value: entry.selection[1] } });
      const picker = entry.action === "outreach" ? await selectPickerMember(form, "member-2", lang) : null;
      const field = form.getByLabelText(t(entry.field));
      fireEvent.change(field, { target: { value: "Fictional draft" } });
      await submitWhenReady(button);
      const failure = await form.findByText(translate(lang, entry.failure));
      expect(failure.closest('[role="status"]')).toBeInTheDocument();
      expect(field).toHaveValue("Fictional draft");
      if (picker) expect(picker).toHaveValue("member-2");
      expect(screen.getAllByText(failure.textContent)).toHaveLength(1);
      fireEvent.change(field, { target: { value: "Corrected draft" } });
      expect(failure).not.toBeInTheDocument();
      await submitWhenReady(button);
      const success = await form.findByText(t(entry.success));
      expect(success.closest('[role="status"]')).toBeInTheDocument();
      expect(screen.getAllByText(success.textContent)).toHaveLength(1);
      expect(field).toHaveValue(entry.keepDraft ? "Corrected draft" : "");
      expect(write).toHaveBeenCalledTimes(2);
      if (picker) {
        expect(write).toHaveBeenLastCalledWith(expect.objectContaining({ userId: staff.userId }), expect.objectContaining({ targetUserId: "member-2" }));
        expect(picker).toHaveValue("");
      }
    },
  );

  async function openNetworkProfile(lang, api) {
    const label = (key) => translate(lang, `coordination.${key}`);
    const client = { rpc: async (method) => method === "get_my_chapter_memberships" ? membershipsFor("org-1") : { data: null, error: null } };
    render(<LanguageProvider lang={lang}><OrganizationCoordinationView actor={staff} api={api} client={client} /></LanguageProvider>);
    fireEvent.click(await screen.findByRole("tab", { name: label("tab.network") }));
    await submitWhenReady(await screen.findByRole("button", { name: label("directoryRequestAction") }));
    const save = await screen.findByRole("button", { name: label("panel.saveProfile") });
    const form = save.closest("form");
    return { save, form, name: within(form).getByLabelText(label("panel.displayName")) };
  }

  const savedNetworkProfile = {
    organizationId: "org-1", displayName: "Tamarack Local", summary: "Shared support",
    visibility: "private", contactMode: "disabled", updatedAt: "2026-11-24T15:00:00Z",
  };
  const networkProfileDenial = { code: "42501", message: "organization directory role required" };

  it.each(["en", "es"])("keeps network profile feedback beside Save profile in %s", async (lang) => {
    const load = vi.fn(async () => snapshot);
    const loadDirectoryExtensions = vi.fn(async () => readyExtensions({ directory: [savedNetworkProfile] }));
    const saveProfile = vi.fn().mockRejectedValueOnce(networkProfileDenial).mockImplementationOnce(async () => {
      loadDirectoryExtensions.mockResolvedValue(readyExtensions({
        directory: [{ ...savedNetworkProfile, displayName: "Updated local", updatedAt: "2026-11-25T15:00:00Z" }],
      }));
      return { saved: true };
    });
    const { save, form, name } = await openNetworkProfile(lang, { load, loadDirectoryExtensions, saveProfile });

    fireEvent.change(name, { target: { value: "Updated local" } });
    await submitWhenReady(save);

    const message = translate(lang, "rpcError.notPermitted");
    const failure = await within(form).findByText(message);
    expect(save.nextElementSibling).toContainElement(failure);
    expect(failure.closest('[role="status"]')).toBeInTheDocument();
    expect(screen.getAllByText(message)).toHaveLength(1);
    expect(name).toHaveValue("Updated local");
    expect(saveProfile).toHaveBeenCalledExactlyOnceWith(expect.anything(), {
      displayName: "Updated local", summary: "Shared support", visibility: "private",
      contactMode: "disabled", parentOrganizationId: null,
      expectedUpdatedAt: "2026-11-24T15:00:00Z",
    });

    await submitWhenReady(save);
    await waitFor(() => expect(form).not.toBeInTheDocument());
    const updatedSave = screen.getByRole("button", { name: translate(lang, "coordination.panel.saveProfile") });
    const updatedForm = updatedSave.closest("form");
    const receiptText = translate(lang, "coordination.noticeProfileSaved");
    const receipt = await within(updatedForm.parentElement).findByText(receiptText);
    expect(receipt.closest('[aria-live="polite"]')).toBe(updatedForm.nextElementSibling);
    expect(screen.getAllByText(receiptText)).toHaveLength(1);
    const refreshedName = within(updatedForm).getByLabelText(translate(lang, "coordination.panel.displayName"));
    expect(refreshedName).toHaveValue("Updated local");
    fireEvent.change(refreshedName, { target: { value: "Next draft" } });
    expect(screen.queryByText(receiptText)).not.toBeInTheDocument();
  });

  it.each(["en", "es"])("refuses an older network profile save, keeps typed text, shows what is saved now, and saves against the refreshed version in %s (#16269)", async (lang) => {
    const colleagueProfile = {
      organizationId: "org-1",
      displayName: "Colleague Local",
      summary: "Colleague updated summary",
      visibility: "directory",
      contactMode: "coordinator_routed",
      parentOrganizationId: "org-parent",
      updatedAt: "2026-11-25T16:00:00Z",
    };
    const load = vi.fn(async () => snapshot);
    const loadDirectoryExtensions = vi.fn()
      .mockResolvedValueOnce(readyExtensions({ directory: [savedNetworkProfile] }))
      .mockResolvedValueOnce(readyExtensions({ directory: [colleagueProfile] }))
      .mockResolvedValueOnce(readyExtensions({
        directory: [{ ...colleagueProfile, displayName: "Merged local", summary: "My kept summary", updatedAt: "2026-11-25T17:00:00Z" }],
      }));
    const saveProfile = vi.fn()
      .mockRejectedValueOnce({ code: "23000", message: "network profile changed since load" })
      .mockResolvedValueOnce({ saved: true, updatedAt: "2026-11-25T17:00:00Z" });
    const { save, form, name } = await openNetworkProfile(lang, { load, loadDirectoryExtensions, saveProfile });
    const summaryField = within(form).getByLabelText(translate(lang, "coordination.panel.summary"));

    fireEvent.change(name, { target: { value: "Merged local" } });
    fireEvent.change(summaryField, { target: { value: "My kept summary" } });
    await submitWhenReady(save);

    const refusal = translate(lang, "coordination.noticeNetworkProfileChanged");
    expect(await within(form).findByText(refusal)).toBeInTheDocument();
    // Typed text stays in the form (form did not remount and wipe edits).
    expect(name).toHaveValue("Merged local");
    expect(summaryField).toHaveValue("My kept summary");
    // What is saved now is shown clearly alongside the form.
    const savedNow = screen.getByRole("region", { name: translate(lang, "coordination.panel.profileSavedNowTitle") });
    expect(within(savedNow).getByText("Colleague Local")).toBeInTheDocument();
    expect(within(savedNow).getByText("Colleague updated summary")).toBeInTheDocument();
    expect(within(savedNow).getByText(translate(lang, "coordination.panel.visibilityDirectory"))).toBeInTheDocument();
    expect(within(savedNow).getByText(translate(lang, "coordination.panel.contactCoordinatorRouted"))).toBeInTheDocument();
    expect(within(savedNow).getByText("org-parent")).toBeInTheDocument();

    // Pressing Save profile again sends the refreshed updatedAt and succeeds.
    await submitWhenReady(save);
    expect(saveProfile).toHaveBeenNthCalledWith(1, expect.anything(), expect.objectContaining({
      displayName: "Merged local",
      summary: "My kept summary",
      expectedUpdatedAt: "2026-11-24T15:00:00Z",
    }));
    expect(saveProfile).toHaveBeenNthCalledWith(2, expect.anything(), expect.objectContaining({
      displayName: "Merged local",
      summary: "My kept summary",
      expectedUpdatedAt: "2026-11-25T16:00:00Z",
    }));
    await waitFor(() => expect(screen.queryByRole("region", { name: translate(lang, "coordination.panel.profileSavedNowTitle") })).not.toBeInTheDocument());
    expect(await screen.findByText(translate(lang, "coordination.noticeProfileSaved"))).toBeInTheDocument();
  });

  it("says honestly when the refreshed profile cannot be loaded on conflict and still keeps typed text (#16269)", async () => {
    const load = vi.fn(async () => snapshot);
    const loadDirectoryExtensions = vi.fn()
      .mockResolvedValueOnce(readyExtensions({ directory: [savedNetworkProfile] }))
      .mockResolvedValueOnce({ ...readyExtensions(), state: "error" });
    const saveProfile = vi.fn().mockRejectedValueOnce({ code: "23000", message: "network profile changed since load" });
    const { save, form, name } = await openNetworkProfile("en", { load, loadDirectoryExtensions, saveProfile });

    fireEvent.change(name, { target: { value: "Kept local" } });
    await submitWhenReady(save);

    expect(await within(form).findByText(translate("en", "coordination.noticeNetworkProfileChangedUnloaded"))).toBeInTheDocument();
    expect(name).toHaveValue("Kept local");
    expect(screen.queryByRole("region", { name: translate("en", "coordination.panel.profileSavedNowTitle") })).not.toBeInTheDocument();
  });

  it.each(["en", "es"])("does not call a person's own lost-answer save somebody else's change in %s (#16269)", async (lang) => {
    const ownSavedProfile = {
      ...savedNetworkProfile,
      displayName: "First save",
      updatedAt: "2026-11-25T15:30:00Z",
    };
    const load = vi.fn(async () => snapshot);
    const loadDirectoryExtensions = vi.fn()
      .mockResolvedValueOnce(readyExtensions({ directory: [savedNetworkProfile] }))
      .mockResolvedValueOnce(readyExtensions({ directory: [ownSavedProfile] }))
      .mockResolvedValueOnce(readyExtensions({ directory: [{ ...ownSavedProfile, displayName: "Second edit", updatedAt: "2026-11-25T15:31:00Z" }] }));
    const saveProfile = vi.fn()
      // First save commits server-side, then the answer is lost on the wire.
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      // User typed more and submitted against old version; server refuses 23000.
      .mockRejectedValueOnce({ code: "23000", message: "network profile changed since load" })
      // User submits again against the refreshed version from their own earlier save.
      .mockResolvedValueOnce({ saved: true, updatedAt: "2026-11-25T15:31:00Z" });
    const { save, form, name } = await openNetworkProfile(lang, { load, loadDirectoryExtensions, saveProfile });

    fireEvent.change(name, { target: { value: "First save" } });
    await submitWhenReady(save);
    expect(await within(form).findByText(translate(lang, "coordination.noticeSaveFailed"))).toBeInTheDocument();

    fireEvent.change(name, { target: { value: "Second edit" } });
    await submitWhenReady(save);

    expect(await within(form).findByText(translate(lang, "leave.ownSave"))).toBeInTheDocument();
    expect(screen.queryByText(translate(lang, "coordination.noticeNetworkProfileChanged"))).not.toBeInTheDocument();
    expect(name).toHaveValue("Second edit");

    await submitWhenReady(save);
    expect(saveProfile).toHaveBeenNthCalledWith(3, expect.anything(), expect.objectContaining({
      displayName: "Second edit",
      expectedUpdatedAt: "2026-11-25T15:30:00Z",
    }));
    expect(await screen.findByText(translate(lang, "coordination.noticeProfileSaved"))).toBeInTheDocument();
  });

  it("sends p_expected_updated_at in adapter.saveProfile and falls back to the 5-argument call only when the 6-argument RPC is absent (#16269)", async () => {
    const rpc = vi.fn()
      .mockResolvedValueOnce({ data: null, error: { code: "PGRST202", message: "Could not find the function" } })
      .mockResolvedValueOnce({ data: { saved: true }, error: null })
      .mockResolvedValueOnce({ data: null, error: { code: "23000", message: "network profile changed since load" } });
    const adapter = createOrganizationCoordinationAdapter({ rpc });
    const input = {
      displayName: "Network",
      summary: "Neighbor",
      visibility: "directory",
      contactMode: "coordinator_routed",
      parentOrganizationId: "org-parent",
      expectedUpdatedAt: "2026-11-24T15:00:00Z",
    };

    await expect(adapter.saveProfile(staff, input)).resolves.toEqual({ saved: true });
    expect(rpc).toHaveBeenNthCalledWith(1, "upsert_organization_network_profile", {
      p_display_name: "Network",
      p_summary: "Neighbor",
      p_visibility: "directory",
      p_contact_mode: "coordinator_routed",
      p_parent_organization_id: "org-parent",
      p_expected_updated_at: "2026-11-24T15:00:00Z",
    });
    expect(rpc).toHaveBeenNthCalledWith(2, "upsert_organization_network_profile", {
      p_display_name: "Network",
      p_summary: "Neighbor",
      p_visibility: "directory",
      p_contact_mode: "coordinator_routed",
      p_parent_organization_id: "org-parent",
    });

    await expect(adapter.saveProfile(staff, input)).rejects.toMatchObject({
      code: "23000",
      message: "network profile changed since load",
    });
    expect(rpc).toHaveBeenCalledTimes(3);
  });

  it("keeps the submitting form mounted through a post-conflict save under KeptDraftsProvider with untouched fields and one post-save refresh (#16269)", async () => {
    const colleagueProfile = {
      organizationId: "org-1",
      displayName: "Colleague Local",
      summary: "Colleague summary",
      visibility: "directory",
      contactMode: "coordinator_routed",
      updatedAt: "2026-11-25T16:00:00Z",
    };
    const finalProfile = {
      ...savedNetworkProfile,
      summary: "My kept summary",
      updatedAt: "2026-11-25T17:00:00Z",
    };
    const postSaveRefresh = Promise.withResolvers();
    const load = vi.fn(async () => snapshot);
    const loadDirectoryExtensions = vi.fn()
      .mockResolvedValueOnce(readyExtensions({ directory: [savedNetworkProfile] }))
      .mockResolvedValueOnce(readyExtensions({ directory: [colleagueProfile] }))
      .mockReturnValueOnce(postSaveRefresh.promise);
    const saveProfile = vi.fn()
      .mockRejectedValueOnce({ code: "23000", message: "network profile changed since load" })
      .mockResolvedValueOnce({ saved: true, updatedAt: finalProfile.updatedAt });
    const client = { rpc: async (method) => method === "get_my_chapter_memberships" ? membershipsFor("org-1") : { data: null, error: null } };
    const api = { load, loadDirectoryExtensions, saveProfile };
    function KeptHost() {
      const keeper = useKeeper("org-1");
      return <LanguageProvider lang="en"><KeptDraftsProvider keeper={keeper}><OrganizationCoordinationView actor={staff} api={api} client={client} /></KeptDraftsProvider></LanguageProvider>;
    }
    render(<KeptHost />);
    fireEvent.click(await screen.findByRole("tab", { name: translate("en", "coordination.tab.network") }));
    await submitWhenReady(await screen.findByRole("button", { name: translate("en", "coordination.directoryRequestAction") }));
    const save = await screen.findByRole("button", { name: translate("en", "coordination.panel.saveProfile") });
    const form = save.closest("form");
    const nameField = within(form).getByLabelText(translate("en", "coordination.panel.displayName"));
    const summaryField = within(form).getByLabelText(translate("en", "coordination.panel.summary"));
    const visibilityField = within(form).getByLabelText(translate("en", "coordination.panel.visibility"));

    // User edits ONLY Summary, leaving Display name and Visibility untouched.
    fireEvent.change(summaryField, { target: { value: "My kept summary" } });
    await submitWhenReady(save);
    expect(await within(form).findByText(translate("en", "coordination.noticeNetworkProfileChanged"))).toBeInTheDocument();

    // Second save succeeds; while post-save refresh is still pending, the form
    // must NOT remount onto colleagueProfile (v2) and flash colleague values.
    await submitWhenReady(save);
    await waitFor(() => expect(saveProfile).toHaveBeenCalledTimes(2));
    expect(nameField).toHaveValue("Tamarack Local");
    expect(visibilityField).toHaveValue("private");
    expect(summaryField).toHaveValue("My kept summary");

    await act(async () => { postSaveRefresh.resolve(readyExtensions({ directory: [finalProfile] })); });
    await waitFor(() => expect(form).not.toBeInTheDocument());

    const refreshedForm = screen.getByRole("button", { name: translate("en", "coordination.panel.saveProfile") }).closest("form");
    expect(within(refreshedForm).getByLabelText(translate("en", "coordination.panel.displayName"))).toHaveValue("Tamarack Local");
    expect(within(refreshedForm).getByLabelText(translate("en", "coordination.panel.summary"))).toHaveValue("My kept summary");
    expect(within(refreshedForm).getByLabelText(translate("en", "coordination.panel.visibility"))).toHaveValue("private");
    expect(screen.queryByText(translate("en", "leave.ownSave"))).not.toBeInTheDocument();
    expect(screen.getByText(translate("en", "coordination.noticeProfileSaved"))).toBeInTheDocument();
    // Initial load (1) + conflict refresh (2) + single post-save refresh (3); no departed-form double refresh.
    expect(loadDirectoryExtensions).toHaveBeenCalledTimes(3);
  });

  it("keeps expectedUpdatedAt pinned to the last shown version when an unrelated refresh runs under a failed-refresh conflict (#16269)", async () => {
    const colleagueProfile = {
      organizationId: "org-1",
      displayName: "Colleague Local",
      summary: "Colleague summary",
      visibility: "directory",
      contactMode: "coordinator_routed",
      updatedAt: "2026-11-25T16:00:00Z",
    };
    const networkSnapshot = {
      ...snapshot,
      records: [{
        id: "link-1", kind: "network_link", title: "Partner link", summary: "", status: "active",
        visibility: "staff", organizationId: "org-1", partnerOrganizationId: "org-2",
        createdAt: "2026-11-24T12:00:00Z", updatedAt: "2026-11-24T12:00:00Z",
      }],
    };
    const load = vi.fn(async () => networkSnapshot);
    const loadDirectoryExtensions = vi.fn()
      .mockResolvedValueOnce(readyExtensions({ directory: [savedNetworkProfile] }))
      // Conflict refresh fails so user has NEVER seen colleagueProfile.
      .mockResolvedValueOnce({ ...readyExtensions(), state: "error" })
      // Unrelated setPermission refresh succeeds and delivers colleagueProfile into state.
      .mockResolvedValueOnce(readyExtensions({ directory: [colleagueProfile] }))
      // Next profile conflict refresh delivers colleagueProfile visibly.
      .mockResolvedValueOnce(readyExtensions({ directory: [colleagueProfile] }));
    const saveProfile = vi.fn()
      .mockRejectedValueOnce({ code: "23000", message: "network profile changed since load" })
      .mockRejectedValueOnce({ code: "23000", message: "network profile changed since load" });
    const setPermission = vi.fn(async () => ({ saved: true }));
    const { save, form, name } = await openNetworkProfile("en", { load, loadDirectoryExtensions, saveProfile, setPermission });

    fireEvent.change(name, { target: { value: "My edit" } });
    await submitWhenReady(save);
    expect(await within(form).findByText(translate("en", "coordination.noticeNetworkProfileChangedUnloaded"))).toBeInTheDocument();

    // Grant permission triggers refreshExtensions, silently loading colleagueProfile into extensions.
    const grantButton = screen.getByRole("button", { name: translate("en", "coordination.panel.grantPermission") });
    const permForm = grantButton.closest("form");
    fireEvent.change(within(permForm).getByLabelText(translate("en", "coordination.panel.acceptedNetwork")), { target: { value: "link-1" } });
    fireEvent.change(within(permForm).getByLabelText(translate("en", "coordination.panel.partnerOrganizationId")), { target: { value: "org-2" } });
    await submitWhenReady(grantButton);
    await waitFor(() => expect(loadDirectoryExtensions).toHaveBeenCalledTimes(3));

    // Pressing Save profile must still send v1 (not unseen colleague v2) so the server refuses and shows Saved profile now.
    await submitWhenReady(save);
    expect(saveProfile).toHaveBeenNthCalledWith(2, expect.anything(), expect.objectContaining({
      displayName: "My edit",
      expectedUpdatedAt: savedNetworkProfile.updatedAt,
    }));
    expect(await within(form).findByText(translate("en", "coordination.noticeNetworkProfileChanged"))).toBeInTheDocument();
    expect(screen.getByRole("region", { name: translate("en", "coordination.panel.profileSavedNowTitle") })).toHaveTextContent("Colleague Local");
  });

  it("uses the server's returned updatedAt on the next save when the post-save directory refresh fails (#16269)", async () => {
    const load = vi.fn(async () => snapshot);
    const loadDirectoryExtensions = vi.fn()
      .mockResolvedValueOnce(readyExtensions({ directory: [savedNetworkProfile] }))
      // Post-save refresh after v2 fails, so profile prop stays on v1.
      .mockResolvedValueOnce({ ...readyExtensions(), state: "error" })
      .mockResolvedValueOnce(readyExtensions({ directory: [{ ...savedNetworkProfile, displayName: "Typo fixed", updatedAt: "2026-11-25T16:05:00Z" }] }));
    const saveProfile = vi.fn()
      .mockResolvedValueOnce({ saved: true, updatedAt: "2026-11-25T16:00:00Z" })
      .mockResolvedValueOnce({ saved: true, updatedAt: "2026-11-25T16:05:00Z" });
    const { save, name } = await openNetworkProfile("en", { load, loadDirectoryExtensions, saveProfile });

    fireEvent.change(name, { target: { value: "Typo drft" } });
    await submitWhenReady(save);
    expect(await screen.findByText(translate("en", "coordination.noticeProfileSaved"))).toBeInTheDocument();

    fireEvent.change(name, { target: { value: "Typo fixed" } });
    await submitWhenReady(save);
    expect(saveProfile).toHaveBeenNthCalledWith(2, expect.anything(), expect.objectContaining({
      displayName: "Typo fixed",
      expectedUpdatedAt: "2026-11-25T16:00:00Z",
    }));
  });

  it("remembers a lost-answer save across a tab switch under KeptDraftsProvider (#16269)", async () => {
    const ownSavedProfile = {
      ...savedNetworkProfile,
      displayName: "First save",
      updatedAt: "2026-11-25T15:30:00Z",
    };
    const load = vi.fn(async () => snapshot);
    const loadDirectoryExtensions = vi.fn()
      .mockResolvedValueOnce(readyExtensions({ directory: [savedNetworkProfile] }))
      .mockResolvedValueOnce(readyExtensions({ directory: [ownSavedProfile] }));
    const saveProfile = vi.fn()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockRejectedValueOnce({ code: "23000", message: "network profile changed since load" });
    const client = { rpc: async (method) => method === "get_my_chapter_memberships" ? membershipsFor("org-1") : { data: null, error: null } };
    const api = { load, loadDirectoryExtensions, saveProfile };
    function KeptHost() {
      const keeper = useKeeper("org-1");
      return <LanguageProvider lang="en"><KeptDraftsProvider keeper={keeper}><OrganizationCoordinationView actor={staff} api={api} client={client} /></KeptDraftsProvider></LanguageProvider>;
    }
    render(<KeptHost />);
    fireEvent.click(await screen.findByRole("tab", { name: translate("en", "coordination.tab.network") }));
    await submitWhenReady(await screen.findByRole("button", { name: translate("en", "coordination.directoryRequestAction") }));
    const save1 = await screen.findByRole("button", { name: translate("en", "coordination.panel.saveProfile") });
    fireEvent.change(within(save1.closest("form")).getByLabelText(translate("en", "coordination.panel.displayName")), { target: { value: "First save" } });
    await submitWhenReady(save1);
    await waitFor(() => expect(saveProfile).toHaveBeenCalledTimes(1));
    await within(save1.closest("form")).findByText(translate("en", "coordination.noticeSaveFailed"));

    // Switch away to Missions and back to Network so NetworkProfileEditor unmounts and remounts.
    fireEvent.click(screen.getByRole("tab", { name: translate("en", "coordination.tab.missions") }));
    fireEvent.click(screen.getByRole("tab", { name: translate("en", "coordination.tab.network") }));
    const save2 = await screen.findByRole("button", { name: translate("en", "coordination.panel.saveProfile") });
    const form2 = save2.closest("form");
    const name2 = within(form2).getByLabelText(translate("en", "coordination.panel.displayName"));
    expect(name2).toHaveValue("First save");

    fireEvent.change(name2, { target: { value: "Second edit" } });
    await submitWhenReady(save2);

    expect(await within(form2).findByText(translate("en", "leave.ownSave"))).toBeInTheDocument();
    expect(screen.queryByText(translate("en", "coordination.noticeNetworkProfileChanged"))).not.toBeInTheDocument();
    expect(name2).toHaveValue("Second edit");
  });

  it.each(["leave Network", "continue editing"])("uses one desk notice if they %s before profile success", async (action) => {
    const pending = Promise.withResolvers();
    const saveProfile = vi.fn().mockReturnValue(pending.promise);
    const api = {
      load: vi.fn(async () => snapshot),
      loadDirectoryExtensions: vi.fn(async () => readyExtensions({ directory: [savedNetworkProfile] })),
      saveProfile,
    };
    const { save, form, name } = await openNetworkProfile("en", api);
    await submitWhenReady(save);
    expect(saveProfile).toHaveBeenCalledTimes(1);
    if (action === "leave Network") {
      fireEvent.click(screen.getByRole("tab", { name: "Missions" }));
      expect(form).not.toBeInTheDocument();
    } else {
      fireEvent.change(name, { target: { value: "Newer draft" } });
    }

    await act(async () => { pending.resolve({ saved: true }); });
    const notices = screen.getAllByText(translate("en", "coordination.noticeProfileSaved"));
    expect(notices).toHaveLength(1);
    expect(notices[0]).toHaveClass("coord-notice");
    if (action === "continue editing") expect(name).toHaveValue("Newer draft");
  });

  it.each(["leave Network", "continue editing"])("uses one desk notice if they %s before profile refusal", async (action) => {
    const pending = Promise.withResolvers();
    const saveProfile = vi.fn().mockReturnValue(pending.promise);
    const api = {
      load: vi.fn(async () => snapshot),
      loadDirectoryExtensions: vi.fn(async () => readyExtensions({ directory: [savedNetworkProfile] })),
      saveProfile,
    };
    const { save, form, name } = await openNetworkProfile("en", api);
    await submitWhenReady(save);
    expect(saveProfile).toHaveBeenCalledTimes(1);
    if (action === "leave Network") {
      fireEvent.click(screen.getByRole("tab", { name: "Missions" }));
      expect(form).not.toBeInTheDocument();
    } else {
      fireEvent.change(name, { target: { value: "Newer draft" } });
      expect(name).toHaveValue("Newer draft");
    }

    await act(async () => { pending.reject(networkProfileDenial); });

    const messages = screen.getAllByText(translate("en", "rpcError.notPermitted"));
    expect(messages).toHaveLength(1);
    expect(messages[0]).toHaveClass("coord-notice");
    if (action !== "leave Network") expect(name).toHaveValue("Newer draft");
  });

  const incomingResource = { id: "training-request", title: "Training request", kind: "request", status: "requested", toOrganizationId: "org-1" };
  const coalitionDecision = { id: "training-vote", title: "Joint training plan", status: "open", approvals: 1, requiredApprovals: 2 };
  const coalitionInvitation = { recordId: "fair-workweek", title: "Fair Workweek Table", kind: "coalition", role: "member" };
  const responseCases = [
    {
      tab: "network", title: incomingResource.title, method: "respondResource",
      labels: ["panel.accept", "panel.decline"], payloads: [[incomingResource.id, true], [incomingResource.id, false]],
      error: { code: "42501", message: "organization resource role required" },
      successes: ["noticeResourceAccepted", "noticeResourceDeclined"],
    },
    {
      tab: "coalitions", title: coalitionDecision.title, method: "voteCoalitionDecision",
      labels: ["panel.approveDecision", "panel.rejectDecision"],
      payloads: [[{ decisionId: coalitionDecision.id, vote: "approve" }], [{ decisionId: coalitionDecision.id, vote: "reject" }]],
      error: { code: "42501", message: "coalition vote role required" },
      successes: ["noticeCoalitionVoteSaved", "noticeCoalitionVoteSaved"],
    },
    {
      tab: "coalitions", title: coalitionInvitation.title, method: "respondParticipant",
      labels: ["panel.accept", "panel.decline"], payloads: [[coalitionInvitation.recordId, true], [coalitionInvitation.recordId, false]],
      error: { code: "42501", message: "organization invitation role required" },
      successes: ["noticeInvitationAccepted", "noticeInvitationDeclined"],
      extensions: { invitations: [coalitionInvitation] },
    },
  ];

  async function openCoordinationResponse(lang, entry, write, choice = 0) {
    const label = (key, params) => translate(lang, `coordination.${key}`, params);
    const client = { rpc: async (method) => method === "get_my_chapter_memberships" ? membershipsFor("org-1") : { data: null, error: null } };
    const api = {
      load: vi.fn(async () => ({ ...snapshot, resources: [entry.resource ?? incomingResource], coalitionDecisions: [coalitionDecision] })),
      [entry.method]: write,
      ...(entry.extensions && { loadDirectoryExtensions: vi.fn(async () => readyExtensions(entry.extensions)) }),
    };
    render(<LanguageProvider lang={lang}><OrganizationCoordinationView actor={staff} api={api} client={client} /></LanguageProvider>);
    fireEvent.click(await screen.findByRole("tab", { name: label(`tab.${entry.tab}`) }));
    if (entry.extensions) await submitWhenReady(await screen.findByRole("button", { name: label("directoryRequestAction") }));
    const row = (await screen.findByText(entry.title, { exact: true })).closest("article");
    const button = within(row).getByRole("button", { name: label(entry.labels[choice], { title: entry.title }) });
    return { row, button, api };
  }

  it.each(responseCases.flatMap((entry) => ["en", "es"].map((lang, choice) => ({ ...entry, lang, choice }))))(
    "shows a refused $method on the action's row in $lang",
    async (entry) => {
      const { lang, choice } = entry;
      const write = vi.fn().mockRejectedValueOnce(entry.error).mockResolvedValueOnce({ ok: true });
      const { row, button, api } = await openCoordinationResponse(lang, entry, write, choice);
      await waitForOperable(button);
      const initialReads = api.load.mock.calls.length;

      fireEvent.click(button);

      const message = translate(lang, "rpcError.notPermitted");
      const failure = await within(row).findByRole("alert");
      expect(failure).toHaveTextContent(message);
      expect(failure.previousElementSibling).toContainElement(button);
      expect(screen.getAllByText(message)).toHaveLength(1);
      expect(write).toHaveBeenCalledExactlyOnceWith(expect.anything(), ...entry.payloads[choice]);
      expect(api.load).toHaveBeenCalledTimes(initialReads);

      if (entry.method === "respondParticipant") {
        api.loadDirectoryExtensions.mockResolvedValue(readyExtensions({ invitations: [] }));
      }
      await submitWhenReady(button);
      const success = translate(lang, `coordination.${entry.successes[choice]}`);
      const receipt = await within(row).findByText(success);
      expect(receipt.closest('[aria-live="polite"]')).toBeInTheDocument();
      expect(screen.getAllByText(success)).toHaveLength(1);
      if (entry.method === "respondParticipant") {
        await waitFor(() => expect(api.loadDirectoryExtensions).toHaveBeenCalledTimes(2));
        expect(row).toBeInTheDocument();
        expect(row).toContainElement(receipt);
        expect(button).not.toBeInTheDocument();
      }
      expect(within(row).queryByRole("alert")).not.toBeInTheDocument();
    },
  );

  it("keeps the resource receipt on the row after accepting a shared document", async () => {
    const resource = { ...incomingResource, kind: "share", status: "available" };
    const entry = { ...responseCases.find(({ method }) => method === "respondResource"), resource };
    const pending = Promise.withResolvers();
    const write = vi.fn().mockReturnValue(pending.promise);
    const { row, button, api } = await openCoordinationResponse("en", entry, write);
    await submitWhenReady(button);
    expect(write).toHaveBeenCalledExactlyOnceWith(expect.anything(), ...entry.payloads[0]);

    api.load.mockResolvedValue({ ...snapshot, resources: [{ ...resource, status: "accepted" }] });
    await act(async () => { pending.resolve({ status: "accepted" }); });

    expect(button).not.toBeInTheDocument();
    expect(within(row).getByRole("button", { name: translate("en", "coordination.panel.openSharedDocument") })).toBeEnabled();
    const success = translate("en", "coordination.noticeResourceAccepted");
    expect(within(row).getByText(success).closest('[aria-live="polite"]')).toBeInTheDocument();
    expect(screen.getAllByText(success)).toHaveLength(1);
  });

  it("uses the desk notice once when a resource response succeeds after leaving Network", async () => {
    const entry = responseCases.find(({ method }) => method === "respondResource");
    const pending = Promise.withResolvers();
    const { row, button } = await openCoordinationResponse("en", entry, vi.fn().mockReturnValue(pending.promise));
    await submitWhenReady(button);
    fireEvent.click(screen.getByRole("tab", { name: "Missions" }));
    expect(row).not.toBeInTheDocument();

    await act(async () => { pending.resolve({ status: "accepted" }); });
    const notices = screen.getAllByText(translate("en", "coordination.noticeResourceAccepted"));
    expect(notices).toHaveLength(1);
    expect(notices[0]).toHaveClass("coord-notice");
  });

  it("keeps the vote receipt on the decision when the vote closes it", async () => {
    const entry = responseCases.find(({ method }) => method === "voteCoalitionDecision");
    const pending = Promise.withResolvers();
    const write = vi.fn().mockReturnValue(pending.promise);
    const { row, button, api } = await openCoordinationResponse("en", entry, write);
    await submitWhenReady(button);
    expect(write).toHaveBeenCalledExactlyOnceWith(expect.anything(), ...entry.payloads[0]);

    api.load.mockResolvedValue({
      ...snapshot, coalitionDecisions: [{ ...coalitionDecision, status: "approved", approvals: 2 }],
    });
    await act(async () => { pending.resolve({ status: "approved" }); });

    await waitFor(() => expect(button).not.toBeInTheDocument());
    expect(row).toHaveTextContent("Approved");
    const success = translate("en", "coordination.noticeCoalitionVoteSaved");
    expect(within(row).getByText(success).closest('[aria-live="polite"]')).toBeInTheDocument();
    expect(screen.getAllByText(success)).toHaveLength(1);
  });

  it("uses the desk notice once when the vote succeeds after leaving Coalitions", async () => {
    const entry = responseCases.find(({ method }) => method === "voteCoalitionDecision");
    const pending = Promise.withResolvers();
    const write = vi.fn().mockReturnValue(pending.promise);
    const { row, button } = await openCoordinationResponse("en", entry, write);
    await submitWhenReady(button);
    fireEvent.click(screen.getByRole("tab", { name: "Missions" }));
    expect(row).not.toBeInTheDocument();

    await act(async () => { pending.resolve({ status: "open" }); });
    const notices = screen.getAllByText(translate("en", "coordination.noticeCoalitionVoteSaved"));
    expect(notices).toHaveLength(1);
    expect(notices[0]).toHaveClass("coord-notice");
  });

  it.each(["en", "es"])("names an unavailable coalition invitation beside its actions in %s", async (lang) => {
    const entry = responseCases.find(({ method }) => method === "respondParticipant");
    const write = vi.fn().mockRejectedValue({ code: "22023", message: "coordination invitation unavailable" });
    const { row, button } = await openCoordinationResponse(lang, entry, write);
    await submitWhenReady(button);

    const message = translate(lang, "coordination.noticeRecordUnavailable");
    expect(await within(row).findByRole("alert")).toHaveTextContent(message);
    expect(screen.getAllByText(message)).toHaveLength(1);
  });

  it("uses the desk notice once when an invitation reply succeeds after leaving Coalitions", async () => {
    const entry = responseCases.find(({ method }) => method === "respondParticipant");
    const pending = Promise.withResolvers();
    const { row, button, api } = await openCoordinationResponse("en", entry, vi.fn().mockReturnValue(pending.promise));
    await submitWhenReady(button);
    fireEvent.click(screen.getByRole("tab", { name: "Missions" }));
    expect(row).not.toBeInTheDocument();
    api.loadDirectoryExtensions.mockResolvedValue(readyExtensions({ invitations: [] }));

    await act(async () => { pending.resolve({ status: "active" }); });
    const notices = screen.getAllByText(translate("en", "coordination.noticeInvitationAccepted"));
    expect(notices).toHaveLength(1);
    expect(notices[0]).toHaveClass("coord-notice");
  });

  it.each(responseCases)("uses the desk notice once when $method is refused after leaving the tab", async (entry) => {
    const pending = Promise.withResolvers();
    const write = vi.fn().mockReturnValue(pending.promise);
    const { row, button } = await openCoordinationResponse("en", entry, write);
    await submitWhenReady(button);
    expect(write).toHaveBeenCalledExactlyOnceWith(expect.anything(), ...entry.payloads[0]);
    fireEvent.click(screen.getByRole("tab", { name: "Missions" }));
    expect(row).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: translate("en", `coordination.tab.${entry.tab}`) }));
    const reopenedRow = (await screen.findByText(entry.title, { exact: true })).closest("article");

    await act(async () => { pending.reject(entry.error); });

    const messages = screen.getAllByText(translate("en", "rpcError.notPermitted"));
    expect(messages).toHaveLength(1);
    expect(messages[0]).toHaveClass("coord-notice");
    expect(within(reopenedRow).queryByRole("alert")).not.toBeInTheDocument();
  });

  const profileRefusals = [
    { state: "missing", error: { code: "42501", message: "internal policy denial" }, refusal: (lang) => translate(lang, "rpcError.notPermitted") },
    {
      state: "ready",
      error: { code: "23000", message: "chapter profile changed since load" },
      refusal: (lang) => lang === "es"
        ? "El perfil de la campaña cambió desde que lo abriste. Copia tus cambios, vuelve a cargar la página e inténtalo de nuevo."
        : "The campaign profile changed after you opened it. Copy your edits, reload the page, and try again.",
    },
    {
      state: "ready",
      error: { code: "22023", message: "chapter profile unavailable" },
      refusal: (lang) => lang === "es"
        ? "El perfil de la campaña no está disponible. Vuelve a cargar la página y revisa la campaña antes de intentarlo de nuevo."
        : "The campaign profile is unavailable. Reload the page and check the campaign before trying again.",
    },
  ];
  it.each(["en", "es"].flatMap((lang) => profileRefusals.map((entry) => ({ ...entry, lang }))))(
    "shows refusal $error.code beside chapter profile Save in $lang",
    async ({ lang, state, error, refusal }) => {
      const t = (key) => translate(lang, "coordination." + key);
      const initialStamp = "2026-11-24T15:00:00Z";
      const profile = {
        titleEn: "Harborview", titleEs: "Harborview",
        bodyEn: "English profile", bodyEs: "Perfil en español",
        published: true, updatedAt: initialStamp,
      };
      const micrositeEditor = { state, chapterCode: "wor", profile: state === "ready" ? profile : null };
      const load = vi.fn(async () => ({ ...model, micrositeEditor }));
      const saveChapterProfile = vi.fn()
        .mockRejectedValueOnce(error)
        .mockImplementationOnce(async () => {
          load.mockResolvedValue({
            ...model,
            micrositeEditor: {
              ...micrositeEditor, state: "ready",
              profile: { ...profile, titleEn: "Updated campaign", updatedAt: "2026-11-25T15:00:00Z" },
            },
          });
          return { ok: true };
        });
      render(<LanguageProvider lang={lang}><OrganizationCoordinationView actor={chapterStaff} api={{ load, saveChapterProfile }} /></LanguageProvider>);
      fireEvent.click(await screen.findByRole("tab", { name: t("tab.chapter") }));
      if (state === "ready") fireEvent.click(screen.getByText(t("panel.editChapterProfile")));
      const button = screen.getByRole("button", { name: t("panel.saveChapterProfile") });
      await waitForMountReload(load, button);
      const form = button.closest("form");
      const title = within(form).getByLabelText(t("panel.englishTitle"));
      fireEvent.change(title, { target: { value: "Updated campaign" } });
      if (state === "missing") {
        for (const [key, value] of [["spanishTitle", profile.titleEs], ["englishSummary", profile.bodyEn], ["spanishSummary", profile.bodyEs]]) {
          fireEvent.change(within(form).getByLabelText(t("panel." + key)), { target: { value } });
        }
        fireEvent.click(within(form).getByLabelText(t("panel.publishChapterProfile")));
      }
      await submitWhenReady(button);

      const message = refusal(lang);
      expect(await within(form).findByRole("status")).toHaveTextContent(message);
      expect(button.nextElementSibling).toHaveTextContent(message);
      expect(screen.getAllByText(message)).toHaveLength(1);
      expect(screen.queryByText(error.message, { exact: true })).not.toBeInTheDocument();
      expect(title).toHaveValue("Updated campaign");
      expect(saveChapterProfile).toHaveBeenCalledExactlyOnceWith(expect.anything(), expect.objectContaining({
        chapterCode: "wor", titleEn: "Updated campaign", published: true,
        expectedUpdatedAt: state === "ready" ? initialStamp : null,
        expectedMissing: state === "missing",
      }));

      await submitWhenReady(button);
      await waitFor(() => expect(form).not.toBeInTheDocument());
      expect(saveChapterProfile).toHaveBeenCalledTimes(2);
      expect(screen.getByText(t("noticeChapterProfileSaved"))).toBeInTheDocument();
      expect(screen.queryByText(message)).not.toBeInTheDocument();
    },
  );

  it("confirms a created record while its desk refresh is pending", async () => {
    let finishRefresh;
    const load = vi.fn(async () => model);
    const api = { load, create: vi.fn(async () => {
      load.mockImplementationOnce(() => new Promise((resolve) => { finishRefresh = resolve; }));
      return { ok: true };
    }) };
    render(<OrganizationCoordinationView actor={staff} api={api} />);
    const button = await screen.findByRole("button", { name: "Create", exact: true });
    const form = within(button.closest("form"));
    fireEvent.change(form.getByLabelText("Title"), { target: { value: "Fictional draft" } });
    await submitWhenReady(button);
    expect(await form.findByText("Coordination record created.")).toBeInTheDocument();
    expect(button).toHaveTextContent("Create");
    expect(button).toHaveAttribute("aria-disabled", "true");
    await act(async () => { finishRefresh(model); });
    expect(button).not.toHaveAttribute("aria-disabled", "true");
  });

  it("explains a refused coverage window beside Create and keeps the typed window", async () => {
    const api = {
      load: async () => model,
      create: async () => { throw { code: "23514", message: "coverage schedule window unavailable" }; },
    };
    render(<OrganizationCoordinationView actor={chapterStaff} api={api} />);
    fireEvent.click(await screen.findByRole("tab", { name: "Campaign" }));
    const form = within(screen.getByRole("button", { name: "Create", exact: true }).closest("form"));
    for (const [label, value] of [
      ["Workflow", "coverage_schedule"], ["Title", "Tuesday coverage"], ["Campaign ID", "wor-2"],
      ["Committee member ID", "member-1"], ["Day (0–6)", "2"], ["Start time", "10:00"], ["End time", "18:00"],
    ]) fireEvent.change(form.getByLabelText(label), { target: { value } });
    await submitWhenReady(form.getByRole("button", { name: "Create" }));
    expect(await form.findByText("Check that the start and end times form a valid window and that the time zone is valid.")).toBeVisible();
    expect(form.getByLabelText("Campaign ID")).toHaveValue("wor-2");
    expect(form.getByLabelText("Start time")).toHaveValue("10:00");
    expect(form.getByLabelText("End time")).toHaveValue("18:00");
  });


  it("keeps the messages on screen when loading older messages fails", async () => {
    const api = {
      load: async () => ({
        ...model,
        messages: [{ id: "message-1", conversationId: "conversation-1", body: "Current partner update", senderOrganizationId: "org-2", createdAt: "2026-08-01T12:00:00Z" }],
        nextMessagesCursor: { createdAt: "2026-08-01T12:00:00Z", id: "message-1" },
      }),
      loadMoreMessages: async () => { throw new Error("Message history unavailable"); },
    };
    render(<OrganizationCoordinationView actor={staff} api={api} />);
    fireEvent.click(await screen.findByRole("tab", { name: "Network" }));
    await submitWhenReady(await screen.findByRole("button", { name: "Load older messages" }));
    expect(await screen.findByText("Older partner messages could not be loaded.")).toBeVisible();
    expect(screen.getByText("Current partner update")).toBeVisible();
    expect(screen.getByRole("button", { name: "Load older messages" })).toBeEnabled();
  });

  it.each([
    ["Attach document", "Take over page", "attachPublicPageDocument", "noticePublicDocumentAttached"],
    ["Take over page", "Attach document", "takeOverPublicPage", "noticePublicPageOwnershipUpdated"],
  ])("keeps the page for %s independent while the write and refresh run", async (buttonLabel, otherLabel, action, confirmationKey) => {
    const confirmation = translate("en", `coordination.${confirmationKey}`);
    const admin = buildCoordinationActor({ ...chapterStaff, selectedHat: "admin", organizationRoles: ["admin"] });
    const chapter = {
      ...model,
      micrositeEditor: {
        state: "ready",
        chapterCode: "wor",
        sections: [{ slug: "help", titleEn: "Help" }],
        pages: [
          { sectionSlug: "help", slug: "hours", titleEn: "Office hours" },
          { sectionSlug: "help", slug: "contact", titleEn: "Contact" },
        ],
      },
    };
    let finishWrite;
    let finishRefresh;
    const write = vi.fn(() => new Promise((resolve) => { finishWrite = resolve; }));
    const load = vi.fn(async () => chapter);
    render(<OrganizationCoordinationView actor={admin} api={{ load, [action]: write }} />);
    fireEvent.click(await screen.findByRole("tab", { name: "Campaign" }));
    const button = screen.getByRole("button", { name: buttonLabel });
    await waitForMountReload(load, button);
    const form = button.closest("form");
    const otherForm = screen.getByRole("button", { name: otherLabel }).closest("form");
    const page = within(form).getByLabelText("Page");
    const otherPage = within(otherForm).getByLabelText("Page");
    fireEvent.change(page, { target: { value: "help/hours" } });
    fireEvent.change(otherPage, { target: { value: "help/hours" } });
    fireEvent.change(screen.getByLabelText("Published document ID"), { target: { value: "document-1" } });
    fireEvent.change(screen.getByLabelText("Public label"), { target: { value: "Office guide" } });
    fireEvent.change(screen.getByLabelText("Audited reason"), { target: { value: "Ownership handoff" } });
    await submitWhenReady(button);
    expect(write).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ sectionSlug: "help", pageSlug: "hours" }));

    fireEvent.change(otherPage, { target: { value: "help/contact" } });
    expect(page).toHaveValue("help/hours");
    expect(otherPage).toHaveValue("help/contact");

    load.mockImplementationOnce(() => new Promise((resolve) => { finishRefresh = resolve; }));
    await act(async () => { finishWrite({ ok: true }); });
    expect(within(form).getByText(confirmation)).toBeInTheDocument();
    expect(within(otherForm).queryByText(confirmation)).not.toBeInTheDocument();
    expect(button).toHaveAttribute("aria-disabled", "true");
    await act(async () => {
      finishRefresh({
        ...chapter,
        micrositeEditor: {
          ...chapter.micrositeEditor,
          pages: chapter.micrositeEditor.pages.map((entry) => ({ ...entry, updatedAt: "2026-11-24T15:00:00Z" })),
        },
      });
    });
    expect(screen.getByRole("button", { name: buttonLabel }).closest("form")).toBe(form);
    expect(screen.getByRole("button", { name: otherLabel }).closest("form")).toBe(otherForm);
    expect(within(form).getByText(confirmation)).toBeInTheDocument();
  });
});

// The deferred projection as the adapter returns it once a member asks for it.
// Panels read these 11 fields from `extensions`, never from the mount model,
// so a test that puts directory or badge rows on `model` alone proves nothing.
function readyExtensions(overrides = {}) {
  return { ...EMPTY_COORDINATION_EXTENSIONS, state: "ready", organizationId: "org-1", ...overrides };
}

// The staff actor the route controller receives as a prop, before
// get_my_chapter_memberships has answered. The desk mounts and is usable from it.
const VIEW_ACTOR = Object.freeze({
  userId: "user-1",
  organizationId: "org-1",
  membershipStatus: "active",
  selectedHat: "coordinator",
  organizationRoles: Object.freeze(["coordinator"]),
  mfaSatisfied: true,
});

const SHOW_DIRECTORY = "Show partner directory and activity";

// The membership answer the desk needs before it may issue the writing projection.
function membershipsFor(organizationId, chapterId = null) {
  return { data: [{ selected: true, organizationId, chapterId, organizationRoles: ["coordinator"], chapterRoles: [] }], error: null };
}

// The reviewed passive reads of the coordination desk: none of them writes a
// row. Anything else a mount issues (a write, or the extensions projection,
// which records a directory_viewed access event) is refused.
const REVIEWED_READ_RPCS = new Set([
  "get_my_chapter_memberships",
  "get_member_organization_configuration",
  COORDINATION_RPCS.snapshot,
  COORDINATION_RPCS.recordsPage,
  COORDINATION_RPCS.messagesPage,
  COORDINATION_RPCS.networkAccessEvents,
  COORDINATION_RPCS.coalitionDecisions,
  COORDINATION_RPCS.micrositeEditor,
  COORDINATION_RPCS.sharedDocument,
  COORDINATION_RPCS.exportPayload,
]);
function classifyRpc(name) {
  return REVIEWED_READ_RPCS.has(name) ? "read" : "block";
}

describe("MI1 organization coordination web boundary", () => {
  it("requires an explicitly selected authorized staff hat plus MFA for management", () => {
    expect(canManageCoordination(member)).toBe(false);
    expect(canManageCoordination({ ...staff, selectedHat: "member" })).toBe(false);
    expect(canManageCoordination({ ...staff, mfaSatisfied: false })).toBe(false);
    expect(canManageCoordination(staff)).toBe(true);
    expect(visibleCoordinationTabs(member).map((tab) => tab.id)).toEqual(["missions", "network", "chapter"]);
    expect(visibleCoordinationTabs(staff).map((tab) => tab.id)).toEqual(["missions", "network", "coalitions", "operations", "chapter", "mobilize"]);
  });

  it("rejects a snapshot for a different selected organization", () => {
    expect(normalizeCoordinationSnapshot({ ...snapshot, organizationId: "org-2" }, member).state).toBe("unauthorized");
  });

  it("normalizes empty actors and derives a bounded message cursor", () => {
    expect(normalizeCoordinationActor()).toMatchObject({
      userId: null,
      selectedOrganizationId: null,
      selectedHat: "member",
      chapterRoles: [],
    });
    expect(normalizeCoordinationSnapshot(null, member)).toMatchObject({ state: "empty" });
    const messages = Array.from({ length: 30 }, (_, index) => ({
      id: `message-${index}`,
      createdAt: `2026-08-${String(30 - index).padStart(2, "0")}T12:00:00Z`,
    }));
    expect(normalizeCoordinationMessagePage({ messages })).toMatchObject({
      nextMessagesCursor: { id: "message-29", createdAt: "2026-08-01T12:00:00Z" },
    });
    expect(normalizeCoordinationMessagePage({ messages: [], nextCursor: { id: "message-x", createdAt: "2026-07-01T12:00:00Z" } })).toMatchObject({
      nextMessagesCursor: { id: "message-x", createdAt: "2026-07-01T12:00:00Z" },
    });
  });

  it("never sends a caller-selected organization id to backed RPCs", async () => {
    const rpc = vi.fn(async (name, args) => ({
      data: name === "get_organization_coordination_snapshot"
        ? snapshot
        : name === "get_organization_coordination_extensions"
          ? { state: "ready", organizationId: "org-1", directory: [], badges: [] }
          : { ok: true, args },
      error: null,
    }));
    const adapter = createOrganizationCoordinationAdapter({ rpc });
    await expect(adapter.load(member)).resolves.toMatchObject({ state: "ready", organizationId: "org-1" });
    await adapter.loadDirectoryExtensions(member);
    await adapter.create(staff, { kind: "mission", title: "A mission" });
    expect(rpc).toHaveBeenNthCalledWith(1, "get_organization_coordination_snapshot", undefined);
    // RPC #2 used to be get_organization_coordination_extensions. The mount now
    // stops at the read-only message page; the extensions projection is reached
    // only through loadDirectoryExtensions, called above on its own.
    expect(rpc).toHaveBeenNthCalledWith(2, "list_organization_coordination_messages", {
      p_before_created_at: null,
      p_before_id: null,
      p_limit: 30,
    });
    expect(rpc).toHaveBeenNthCalledWith(3, "get_organization_coordination_extensions", undefined);
    const createCall = rpc.mock.calls.find(([name]) => name === "create_organization_coordination_record");
    expect(createCall).toBeTruthy();
    expect(createCall[1]).not.toHaveProperty("p_organization_id");
    expect(createCall[1]).not.toHaveProperty("organizationId");
  });

  it("uses the selected membership RPC as the authoritative session scope", async () => {
    const rpc = vi.fn(async () => ({ data: [{ selected: true, organizationId: "org-2", chapterId: "chapter-2", organizationRoles: ["admin"], chapterRoles: [] }], error: null }));
    const scope = await loadCoordinationSessionScope({ rpc });
    expect(scope).toEqual({ unavailable: false, organizationId: "org-2", chapterId: "chapter-2", organizationRoles: ["admin"], chapterRoles: [] });
    expect(mergeCoordinationScope(member, scope)).toMatchObject({ selectedOrganizationId: "org-2", membershipStatus: "active" });
  });

  it("keeps session-scope discovery fail closed across unavailable client paths", async () => {
    await expect(loadCoordinationSessionScope(null)).resolves.toEqual({ unavailable: true });
    await expect(loadCoordinationSessionScope({ rpc: vi.fn(async () => ({ data: null, error: new Error("denied") })) })).resolves.toEqual({ unavailable: true });
    await expect(loadCoordinationSessionScope({ rpc: vi.fn(async () => { throw new Error("offline"); }) })).resolves.toEqual({ unavailable: true });
    await expect(loadCoordinationSessionScope({ rpc: vi.fn(async () => ({ data: {}, error: null })) })).resolves.toEqual({
      unavailable: false,
      organizationId: null,
      chapterId: null,
      organizationRoles: [],
      chapterRoles: [],
    });
    // Authority is never inherited, and never invented. With no scope the actor is
    // the one the route mounted with, so it is "pending"; with a discovery that
    // could not answer it is "unconfirmed", NOT a fall back to the prop — a fall
    // back is exactly the unverified organization the deferred directory RPC would
    // have written its 'directory_viewed' row against. Only the server's own answer
    // is "resolved", and only that state may reach the writing projection.
    expect(mergeCoordinationScope(member)).toEqual({ ...member, sessionScope: "pending" });
    expect(mergeCoordinationScope(member, { unavailable: true })).toEqual({ ...member, sessionScope: "unconfirmed" });
    expect(coordinationScopeIsAuthoritative(mergeCoordinationScope(member))).toBe(false);
    expect(coordinationScopeIsAuthoritative(mergeCoordinationScope(member, { unavailable: true }))).toBe(false);
    expect(coordinationScopeIsAuthoritative(mergeCoordinationScope(member, {
      unavailable: false, organizationId: "org-1", chapterId: null, organizationRoles: [], chapterRoles: [],
    }))).toBe(true);
    expect(mergeCoordinationScope(member, { unavailable: false, organizationId: null })).toMatchObject({ membershipStatus: "inactive" });
    expect(createWiredCoordinationAdapter({ rpc: vi.fn() }).requestedRpcs).toBeTruthy();
  });

  it("loads staff completion surfaces in parallel without accepting organization scope", async () => {
    const rpc = vi.fn(async (name, args) => ({
      data: name === "get_organization_coordination_snapshot"
        ? snapshot
        : name === "get_public_chapter_microsite_editor"
          ? { state: "ready", chapterCode: "wor", sections: [], pages: [], attachments: [], takeovers: [] }
          : name === "list_organization_coordination_messages"
            ? { messages: [], nextCursor: null }
            : name === "list_organization_network_access_events" || name === "get_organization_coalition_decisions"
            ? []
            : { state: "ready", organizationId: "org-1" },
      error: null,
      args,
    }));
    const adapter = createOrganizationCoordinationAdapter({ rpc });
    await expect(adapter.load(chapterStaff)).resolves.toMatchObject({
      state: "ready",
      organizationId: "org-1",
      micrositeEditor: { state: "ready", chapterCode: "wor" },
    });
    // Five, not six: the writing extensions projection left the mount.
    expect(rpc).toHaveBeenCalledTimes(5);
    expect(rpc.mock.calls.map(([name]) => name)).not.toContain(COORDINATION_RPCS.extensions);
    expect(rpc).toHaveBeenCalledWith("list_organization_coordination_messages", {
      p_before_created_at: null,
      p_before_id: null,
      p_limit: 30,
    });
    expect(rpc).toHaveBeenCalledWith("list_organization_network_access_events", { p_limit: 50 });
    expect(rpc).toHaveBeenCalledWith("get_public_chapter_microsite_editor", { p_chapter_code: "wor" });
    for (const [, args] of rpc.mock.calls) {
      expect(args || {}).not.toHaveProperty("p_organization_id");
    }
  });

  it("loads older coordination work with an opaque keyset cursor", async () => {
    const rpc = vi.fn(async (name, args) => ({
      data: name === "list_organization_coordination_records"
        ? {
            records: [{ id: "mission-older", kind: "mission", title: "Older mission", status: "completed", visibility: "members", updatedAt: "2026-01-01T00:00:00Z" }],
            nextCursor: null,
          }
        : null,
      error: null,
      args,
    }));
    const adapter = createOrganizationCoordinationAdapter({ rpc });
    await expect(adapter.loadMore(member, { updatedAt: "2026-02-01T00:00:00Z", id: "mission-1" })).resolves.toEqual({
      records: [expect.objectContaining({ id: "mission-older" })],
      nextRecordsCursor: null,
    });
    expect(rpc).toHaveBeenCalledWith("list_organization_coordination_records", {
      p_before_updated_at: "2026-02-01T00:00:00Z",
      p_before_id: "mission-1",
      p_limit: 50,
    });
    expect(rpc.mock.calls[0][1]).not.toHaveProperty("p_organization_id");
  });

  it("pages message history independently and loads only bounded export payloads", async () => {
    const rpc = vi.fn(async (name, args) => ({
      data: name === "list_organization_coordination_messages"
        ? {
            messages: [{ id: "message-older", conversationId: "conversation-1", body: "Older update", createdAt: "2026-01-01T00:00:00Z" }],
            nextCursor: null,
          }
        : { fileName: "coordination.csv", mimeType: "text/csv", content: "id,title\nrecord-1,Mission" },
      error: null,
      args,
    }));
    const adapter = createOrganizationCoordinationAdapter({ rpc });
    await expect(adapter.loadMoreMessages(member, { createdAt: "2026-02-01T00:00:00Z", id: "message-1" })).resolves.toEqual({
      messages: [expect.objectContaining({ id: "message-older" })],
      nextMessagesCursor: null,
    });
    await expect(adapter.loadExportPayload(staff, "run-1")).resolves.toMatchObject({ fileName: "coordination.csv" });
    expect(rpc).toHaveBeenNthCalledWith(1, "list_organization_coordination_messages", {
      p_before_created_at: "2026-02-01T00:00:00Z",
      p_before_id: "message-1",
      p_limit: 30,
    });
    expect(rpc).toHaveBeenNthCalledWith(2, "get_organization_coordination_export_payload", { p_run_id: "run-1" });
  });

  it("maps every backed coordination intent to its bounded RPC contract", async () => {
    const rpc = vi.fn(async (name, args) => ({ data: { ok: true, name, args }, error: null }));
    const adapter = createOrganizationCoordinationAdapter({ rpc });
    const intents = [
      ["create", [staff, { kind: "mission", title: "Mission", summary: "Brief", visibility: "members", partnerOrganizationId: "org-2", parentId: "parent-1", chapterId: "wor", config: { targetPoints: 100 }, idempotencyKey: "intent-1" }], "create_organization_coordination_record"],
      ["join", [member, "record-1", "captain", { source: "test" }], "join_organization_coordination_record"],
      ["transition", [member, "record-1", "complete_objective", { config: { note: "done" }, points: 20 }], "transition_organization_coordination_record"],
      ["respond", [staff, "record-1", true], "respond_organization_coordination_invitation"],
      ["message", [member, "conversation-1", "Bounded update"], "send_organization_coordination_message"],
      ["resource", [staff, { recordId: "network-1", kind: "share", title: "Guide", documentId: "document-1" }], "share_organization_coordination_resource"],
      ["runExport", [staff, "schedule-1", "json"], "run_organization_coordination_export"],
      ["loadExportPayload", [staff, "run-1"], "get_organization_coordination_export_payload"],
      ["outreach", [staff, { campaignId: "campaign-1", targetUserId: "member-1", disposition: "reached", note: "Follow up" }], "record_organization_coordination_outreach"],
      ["saveProfile", [staff, { displayName: "Network", summary: "Neighbor", visibility: "directory", contactMode: "coordinator_routed", parentOrganizationId: "org-parent" }], "upsert_organization_network_profile"],
      ["setPermission", [staff, { networkRecordId: "network-1", granteeOrganizationId: "org-2", capability: "message", enabled: true }], "set_organization_network_permission"],
      ["inviteOrganization", [staff, { recordId: "coalition-1", organizationId: "org-2", role: "approver" }], "invite_organization_coordination_participant"],
      ["respondParticipant", [staff, "coalition-1", false], "respond_organization_coordination_participant"],
      ["respondResource", [staff, "resource-1", true], "respond_organization_coordination_resource"],
      ["loadSharedDocument", [staff, "resource-1"], "get_organization_coordination_shared_document"],
      ["assignParticipant", [staff, { recordId: "committee-1", userId: "member-1", role: "committee_member", active: false }], "assign_organization_coordination_participant"],
      ["proposeCoalitionDecision", [staff, { campaignId: "campaign-1", subjectRecordId: "work-1", title: "Approve", rationale: "Quorum", action: "pause_work", requiredApprovals: 2 }], "propose_organization_coalition_decision"],
      ["voteCoalitionDecision", [staff, { decisionId: "decision-1", vote: "approve", comment: "Ready" }], "vote_organization_coalition_decision"],
      ["reviewMergeMatch", [staff, { planId: "plan-1", sourceUserId: "member-1", targetUserId: "member-2", decision: "approved" }], "review_organization_merge_match"],
      ["executeMerge", [staff, { planId: "plan-1", sourceOrganizationId: "org-1", targetOrganizationId: "org-2" }], "execute_organization_merge_plan"],
      ["saveChapterProfile", [staff, { chapterCode: "wor", titleEn: "Harborview", titleEs: "Harborview", bodyEn: "English profile", bodyEs: "Perfil español", published: true }], "upsert_public_chapter_profile"],
      ["saveMicrositeSection", [staff, { chapterCode: "wor", slug: "help", titleEn: "Help", titleEs: "Ayuda", bodyEn: "English", bodyEs: "Español", sortOrder: 2, published: true }], "upsert_public_chapter_microsite_section"],
      ["saveMicrositePage", [staff, { chapterCode: "wor", sectionSlug: "help", slug: "hours", titleEn: "Hours", titleEs: "Horario", bodyEn: "English", bodyEs: "Español", sortOrder: 3, published: true }], "upsert_public_chapter_microsite_page"],
      ["attachPublicPageDocument", [staff, { chapterCode: "wor", sectionSlug: "help", pageSlug: "hours", documentId: "document-1", label: "Guide" }], "attach_public_chapter_page_document"],
      ["takeOverPublicPage", [staff, { chapterCode: "wor", sectionSlug: "help", pageSlug: "hours", reason: "Ownership change" }], "take_over_public_chapter_page"],
      ["recommendCoverage", [member, "wor", "2026-08-28T12:00:00.000Z"], "recommend_organization_coverage"],
    ];
    for (const [method, args, expectedRpc] of intents) {
      await expect(adapter[method](...args)).resolves.toMatchObject({ ok: true, name: expectedRpc });
    }
    expect(rpc).toHaveBeenCalledTimes(intents.length);
    for (const [, args] of rpc.mock.calls) expect(args || {}).not.toHaveProperty("organizationId");
  });

  it("normalizes adapter failures and rejects unauthorized local intents before RPC", async () => {
    for (const [error, state] of [
      [{ code: "PGRST202", message: "missing" }, "unavailable"],
      [{ code: "42883", message: "missing" }, "unavailable"],
      [{ code: "42501", message: "mfa required" }, "mfa_required"],
      [{ code: "42501", message: "denied" }, "unauthorized"],
      [new Error("network"), "error"],
    ]) {
      const adapter = createOrganizationCoordinationAdapter({ rpc: vi.fn(async () => ({ data: null, error })) });
      await expect(adapter.load(member)).resolves.toMatchObject({ state });
    }
    await expect(createOrganizationCoordinationAdapter(null).load(member)).resolves.toMatchObject({ state: "unavailable" });
    const adapter = createOrganizationCoordinationAdapter({ rpc: vi.fn() });
    await expect(adapter.loadMore({}, { id: "x", updatedAt: "now" })).rejects.toMatchObject({ code: "42501" });
    await expect(adapter.loadMore(member, null)).resolves.toEqual({ records: [], nextRecordsCursor: null });
    await expect(adapter.create(member, {})).rejects.toMatchObject({ code: "42501" });
    await expect(adapter.join({}, "x")).rejects.toMatchObject({ code: "42501" });
    await expect(adapter.transition({}, "x", "activate")).rejects.toMatchObject({ code: "42501" });
    await expect(adapter.load({})).resolves.toMatchObject({ state: "empty" });
    for (const [method, args] of [
      ["respond", ["record-1", true]], ["resource", [{}]], ["runExport", ["schedule-1"]],
      ["loadExportPayload", ["run-1"]],
      ["outreach", [{}]], ["saveProfile", [{}]], ["setPermission", [{}]],
      ["inviteOrganization", [{}]], ["respondParticipant", ["record-1", true]],
      ["respondResource", ["resource-1", true]], ["loadSharedDocument", ["resource-1"]],
      ["assignParticipant", [{}]], ["proposeCoalitionDecision", [{}]],
      ["voteCoalitionDecision", [{}]], ["reviewMergeMatch", [{}]], ["executeMerge", [{}]],
      ["saveChapterProfile", [{}]],
      ["saveMicrositeSection", [{}]],
      ["saveMicrositePage", [{}]], ["attachPublicPageDocument", [{}]], ["takeOverPublicPage", [{}]],
    ]) await expect(adapter[method](member, ...args)).rejects.toMatchObject({ code: "42501" });
  });

  it("applies safe defaults for optional adapter payloads", async () => {
    const rpc = vi.fn(async () => ({ data: null, error: null }));
    const adapter = createOrganizationCoordinationAdapter({ rpc });
    await adapter.create(staff, { kind: "mission", title: "Mission" });
    await adapter.join(member, "record-1");
    await adapter.transition(member, "record-1", "activate");
    await adapter.respond(staff, "record-1", 0);
    await adapter.resource(staff, { recordId: "network-1", kind: "request", title: "Guide" });
    await adapter.runExport(staff, "schedule-1");
    await adapter.outreach(staff, { campaignId: "campaign-1", targetUserId: "member-1", disposition: "attempted" });
    await adapter.saveProfile(staff, { displayName: "Network" });
    await adapter.setPermission(staff, {});
    await adapter.inviteOrganization(staff, {});
    await adapter.respondParticipant(staff, "record-1", 0);
    await adapter.respondResource(staff, "resource-1", 0);
    await adapter.assignParticipant(staff, {});
    await adapter.proposeCoalitionDecision(staff, {});
    await adapter.voteCoalitionDecision(staff, {});
    await adapter.saveChapterProfile(staff, {});
    await adapter.saveMicrositeSection(staff, {});
    await adapter.saveMicrositePage(staff, {});
    await adapter.recommendCoverage(member, "wor");
    expect(rpc).toHaveBeenCalledTimes(19);
    expect(rpc.mock.calls.at(-1)[1].p_at).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it("mounts read-only: every RPC the desk issues on view is one the acceptance ledger reads", async () => {
    const rpc = vi.fn(async (name, args) => ({
      data: name === COORDINATION_RPCS.snapshot
        ? snapshot
        : name === COORDINATION_RPCS.messagesPage
          ? { messages: [], nextCursor: null }
          : name === COORDINATION_RPCS.micrositeEditor
            ? { state: "ready", chapterCode: "wor", sections: [], pages: [], attachments: [], takeovers: [] }
            : [],
      error: null,
      args,
    }));
    const adapter = createOrganizationCoordinationAdapter({ rpc });
    await expect(adapter.load(chapterStaff)).resolves.toMatchObject({ state: "ready", organizationId: "org-1" });
    const issued = rpc.mock.calls.map(([name]) => name);
    // The mount surface is exactly the read snapshot set it always had, minus the
    // one projection whose SQL INSERTs a 'directory_viewed' access-event row.
    expect(issued).toEqual([...MI1_COORDINATION_DATABASE_DEPENDENCIES.mountRpcs]);
    expect(issued).not.toContain(COORDINATION_RPCS.extensions);
    for (const [name, args] of rpc.mock.calls) expect(classifyRpc(name, args), name).toBe("read");
    // And the deferred one is still the request the runner refuses, which is why
    // it may never be reached by a mount.
    expect(MI1_COORDINATION_DATABASE_DEPENDENCIES.explicitRpcs).toEqual([COORDINATION_RPCS.extensions, COORDINATION_RPCS.searchMembers]);
    expect(classifyRpc(COORDINATION_RPCS.extensions, {})).toBe("block");
  });

  it("loads the deferred projection once per explicit request and normalizes its 11 fields", async () => {
    const rpc = vi.fn(async () => ({
      data: {
        state: "ready",
        organizationId: "org-1",
        directory: [{ organizationId: "org-2", displayName: "Harbor Network", contactMode: "coordinator_routed" }],
        badges: [{ missionId: "mission-1", alias: "Member A", badge: "bronze" }],
        permissions: null,
      },
      error: null,
    }));
    const adapter = createOrganizationCoordinationAdapter({ rpc });
    const extensions = await adapter.loadDirectoryExtensions(member);
    expect(rpc).toHaveBeenCalledExactlyOnceWith(COORDINATION_RPCS.extensions, undefined);
    expect(extensions.state).toBe("ready");
    expect(extensions.directory).toHaveLength(1);
    for (const field of COORDINATION_EXTENSION_FIELDS) expect(Array.isArray(extensions[field]), field).toBe(true);
    // A projection for another organization, an unreadable actor and a refused
    // call are all answered without merging anything into the desk. An actor who
    // cannot read this organization is refused rather than reported as "empty":
    // no call was made, so claiming the projection loaded would be a lie.
    await expect(adapter.loadDirectoryExtensions({})).resolves.toMatchObject({ state: "unauthorized", directory: [] });
    const foreign = createOrganizationCoordinationAdapter({ rpc: vi.fn(async () => ({ data: { state: "ready", organizationId: "org-2" }, error: null })) });
    await expect(foreign.loadDirectoryExtensions(member)).resolves.toMatchObject({ state: "unauthorized" });
    const denied = createOrganizationCoordinationAdapter({ rpc: vi.fn(async () => ({ data: null, error: Object.assign(new Error("mfa required"), { code: "42501" }) })) });
    await expect(denied.loadDirectoryExtensions(member)).resolves.toMatchObject({ state: "mfa_required" });
  });

  it("keeps the idle request control inside the ready desk body on every tab, in English and Spanish", () => {
    const { container, rerender } = render(<OrganizationCoordinationDesk actor={staff} model={snapshot} status="ready" onShowDirectoryExtensions={() => {}} />);
    for (const tab of visibleCoordinationTabs(staff)) {
      fireEvent.click(screen.getByRole("tab", { name: tab.id === "chapter" ? "Campaign" : tab.label }));
      const control = screen.getByRole("button", { name: "Show partner directory and activity" });
      // Inside the ready .coord-desk body, so the runner's whole-page
      // unavailable selectors cannot match it, and the page keeps its own h1.
      expect(container.querySelector(".coord-desk")).toContainElement(control);
      expect(control.closest("[data-coordination-extensions='idle']")).toBeTruthy();
      expect(container.querySelectorAll(".coord-state, .coord-state-copy:not(.coord-desk .coord-state-copy)")).toHaveLength(0);
      expect(screen.getAllByRole("heading", { level: 1 }).map((heading) => heading.textContent)).toEqual(["Coordination and network"]);
      expect(screen.getAllByRole("tab")).toHaveLength(visibleCoordinationTabs(staff).length);
      // It is the idle state, never the "nobody opted in" empty state.
      expect(screen.queryByText(/opted into directory visibility/)).not.toBeInTheDocument();
    }
    rerender(<LanguageProvider lang="es"><OrganizationCoordinationDesk actor={staff} model={snapshot} status="ready" onShowDirectoryExtensions={() => {}} /></LanguageProvider>);
    expect(screen.getByRole("button", { name: "Mostrar el directorio de organizaciones aliadas y la actividad" })).toBeVisible();
  });

  it("loads the partner directory on one explicit click and keeps it across tab switches", async () => {
    const calls = [];
    const rpc = vi.fn(async (name, args) => {
      calls.push({ name, args });
      if (name === "get_my_chapter_memberships") {
        return { data: [{ selected: true, organizationId: "org-1", chapterId: null, organizationRoles: ["coordinator"], chapterRoles: [] }], error: null };
      }
      if (name === COORDINATION_RPCS.snapshot) return { data: snapshot, error: null };
      if (name === COORDINATION_RPCS.messagesPage) return { data: { messages: [], nextCursor: null }, error: null };
      if (name === COORDINATION_RPCS.extensions) {
        return { data: {
          state: "ready",
          organizationId: "org-1",
          directory: [{ organizationId: "org-2", displayName: "Harbor Network", summary: "Neighbor", contactMode: "coordinator_routed" }],
          badges: [{ missionId: "mission-1", alias: "Member A", badge: "bronze" }],
        }, error: null };
      }
      return { data: [], error: null };
    });
    const extensionCalls = () => calls.filter((call) => call.name === COORDINATION_RPCS.extensions).length;
    render(<OrganizationCoordinationView actor={{
      userId: "user-1", organizationId: "org-1", membershipStatus: "active",
      selectedHat: "coordinator", organizationRoles: ["coordinator"], mfaSatisfied: true,
    }} client={{ rpc }} />);
    const showDirectory = await screen.findByRole("button", { name: "Show partner directory and activity" });
    expect(screen.getByRole("heading", { level: 1, name: "Coordination and network" })).toBeVisible();
    expect(extensionCalls()).toBe(0);
    for (const { name, args } of calls) expect(classifyRpc(name, args), name).toBe("read");

    await submitWhenReady(showDirectory);
    await waitFor(() => expect(screen.getByRole("heading", { name: "Mission badges" })).toBeVisible());
    expect(extensionCalls()).toBe(1);

    fireEvent.click(screen.getByRole("tab", { name: "Network" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "Organization directory" })).toBeVisible());
    expect(screen.getByText("Harbor Network")).toBeVisible();
    fireEvent.click(screen.getByRole("tab", { name: "Coalitions" }));
    fireEvent.click(screen.getByRole("tab", { name: "Missions" }));
    expect(screen.getByRole("heading", { name: "Mission badges" })).toBeVisible();
    // One click, one audit row: no tab switch asks the writing projection again.
    expect(extensionCalls()).toBe(1);
    expect(screen.queryByRole("button", { name: "Show partner directory and activity" })).not.toBeInTheDocument();
  });

  it("reopens the explicit request only for a failure that provably never executed", async () => {
    // PGRST202 is PostgREST answering from its schema cache: the function is never
    // called, so no 'directory_viewed' row can exist and one more press is honest.
    const rpc = vi.fn(async (name) => {
      if (name === "get_my_chapter_memberships") return membershipsFor("org-1");
      if (name === COORDINATION_RPCS.snapshot) return { data: snapshot, error: null };
      if (name === COORDINATION_RPCS.messagesPage) return { data: { messages: [], nextCursor: null }, error: null };
      if (name === COORDINATION_RPCS.extensions) {
        return { data: null, error: Object.assign(new Error("could not find the function"), { code: "PGRST202" }) };
      }
      return { data: [], error: null };
    });
    render(<OrganizationCoordinationView actor={VIEW_ACTOR} client={{ rpc }} />);
    expect(screen.getByRole("heading", { level: 1, name: "Coordination and network" })).toBeVisible();
    await submitWhenReady(await screen.findByRole("button", { name: SHOW_DIRECTORY }));
    await waitFor(() => expect(screen.getByText(/temporarily unavailable\. Nothing was recorded/)).toBeVisible());
    await submitWhenReady(screen.getByRole("button", { name: SHOW_DIRECTORY }));
    await waitFor(() => expect(rpc.mock.calls.filter(([name]) => name === COORDINATION_RPCS.extensions)).toHaveLength(2));
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  });

  it("keeps an ambiguous deferred directory failure latched with no second activation", async () => {
    // The audit insert may already have committed when a generic failure comes
    // back — a dropped connection, a 5xx, a fault raised inside the function body.
    // The RPC carries no idempotency key, so a retry would write a SECOND
    // 'directory_viewed' row for one visit while the copy claimed nothing was
    // recorded. The latch therefore stays closed and the desk asks for a reload.
    expect(COORDINATION_EXTENSIONS_RETRYABLE_STATES).toEqual(["unavailable"]);
    const rpc = vi.fn(async (name) => {
      if (name === "get_my_chapter_memberships") return membershipsFor("org-1");
      if (name === COORDINATION_RPCS.snapshot) return { data: snapshot, error: null };
      if (name === COORDINATION_RPCS.messagesPage) return { data: { messages: [], nextCursor: null }, error: null };
      if (name === COORDINATION_RPCS.extensions) return { data: null, error: Object.assign(new Error("fetch failed"), { code: "500" }) };
      return { data: [], error: null };
    });
    const extensionCalls = () => rpc.mock.calls.filter(([name]) => name === COORDINATION_RPCS.extensions).length;
    const { container } = render(<OrganizationCoordinationView actor={VIEW_ACTOR} client={{ rpc }} />);
    await submitWhenReady(await screen.findByRole("button", { name: SHOW_DIRECTORY }));
    await waitFor(() => expect(screen.getByText("We could not confirm the result; reload the page to try again.")).toBeVisible());
    expect(screen.getByRole("heading", { level: 3, name: "Partner directory result not confirmed" })).toBeVisible();
    // No control to press, and nothing can re-issue it programmatically either:
    // the panel and the wiring latch read the same contract list.
    expect(screen.queryByRole("button", { name: SHOW_DIRECTORY })).not.toBeInTheDocument();
    expect(extensionCalls()).toBe(1);
    // Still a body panel inside the desk, never a refused whole-page surface.
    expect(container.querySelectorAll(".coord-state, .coord-state-copy")).toHaveLength(0);
    // A tab switch re-renders the whole surface and still offers no second press.
    fireEvent.click(screen.getByRole("tab", { name: "Network" }));
    expect(screen.queryByRole("button", { name: SHOW_DIRECTORY })).not.toBeInTheDocument();
    expect(extensionCalls()).toBe(1);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  });

  it("gives each deferred-load failure its own copy and a retry only where one can succeed", async () => {
    // adapter.loadDirectoryExtensions routes every rejection through errorState(),
    // which yields four distinct states — so a surface that only special-cased
    // "error" showed the idle invitation for three real failures and re-offered a
    // control whose next press re-issues the RPC that writes the audit row.
    const reachable = [
      // Pre-execution by construction: PostgREST answers PGRST202 from its schema
      // cache without calling the function, so the audit row cannot exist.
      { error: Object.assign(new Error("could not find the function"), { code: "PGRST202" }), state: "unavailable" },
      { error: Object.assign(new Error("mfa required"), { code: "42501" }), state: "mfa_required" },
      { error: Object.assign(new Error("organization membership required"), { code: "42501" }), state: "unauthorized" },
      { error: Object.assign(new Error("unexpected"), { code: "XX000" }), state: "error" },
      // Ambiguous, and deliberately NOT "unavailable": 42883 and a "does not
      // exist" message can be raised by something the function body itself called,
      // after the 'directory_viewed' insert committed. Only the code PostgREST
      // decides before execution may be treated as provably-not-run.
      { error: Object.assign(new Error("function private.missing() does not exist"), { code: "42883" }), state: "error" },
      { error: Object.assign(new Error("network request failed"), {}), state: "error" },
    ];
    for (const { error, state } of reachable) {
      const adapter = createOrganizationCoordinationAdapter({ rpc: vi.fn(async () => ({ data: null, error })) });
      await expect(adapter.loadDirectoryExtensions(member)).resolves.toMatchObject({ state, directory: [] });
    }

    const onShow = vi.fn();
    const surfaces = [
      // The generic failure is ambiguous, so it states that and keeps no retry.
      { state: "error", title: "Partner directory result not confirmed", body: /could not confirm the result; reload the page/, retry: false },
      { state: "unavailable", title: "Partner directory temporarily unavailable", body: /temporarily unavailable\. Nothing was recorded/, retry: true },
      { state: "mfa_required", title: "Complete two-step sign-in", body: /security check/, retry: false },
      { state: "unauthorized", title: "Directory access stays scoped", body: /not available to the current session/, retry: false },
    ];
    for (const surface of surfaces) {
      const { container, unmount } = render(<CoordinationWorkflowPanels
        tab="missions"
        actor={staff}
        model={snapshot}
        extensions={{ ...EMPTY_COORDINATION_EXTENSIONS, state: surface.state }}
        busy={false}
        onShowDirectoryExtensions={onShow}
        actions={{}}
      />);
      const panel = container.querySelector(`[data-coordination-extensions='${surface.state}']`);
      expect(panel, surface.state).toBeTruthy();
      expect(within(panel).getByRole("heading", { level: 3 }), surface.state).toHaveTextContent(surface.title);
      expect(within(panel).getByText(surface.body), surface.state).toBeVisible();
      // The idle invitation may never stand in for a failure.
      expect(within(panel).queryByText(/Union Ground records that it showed you/), surface.state).not.toBeInTheDocument();
      expect(Boolean(within(panel).queryByRole("button", { name: SHOW_DIRECTORY })), surface.state).toBe(surface.retry);
      // Still a body panel inside the desk, never a refused whole-page surface.
      expect(container.querySelectorAll(".coord-state, .coord-state-copy"), surface.state).toHaveLength(0);
      unmount();
    }
    expect(onShow).not.toHaveBeenCalled();

    const staleSurface = render(<CoordinationWorkflowPanels
      tab="missions"
      actor={staff}
      model={snapshot}
      extensions={readyExtensions({ stale: true, badges: [{ missionId: "mission-1", alias: "Member A", badge: "bronze" }] })}
      busy={false}
      onShowDirectoryExtensions={onShow}
      actions={{}}
    />);
    expect(screen.getByText(/Directory may be out of date; reload to refresh/)).toBeVisible();
    expect(screen.queryByRole("button", { name: SHOW_DIRECTORY })).not.toBeInTheDocument();
    expect(staleSurface.container.querySelector("[data-coordination-extensions='ready']").querySelector("button")).toBeNull();
    staleSurface.unmount();
  });

  it("announces the request in place and keeps focus in the panel when a refusal removes the control", () => {
    // The refusals are the only outcomes that delete the control, and the press
    // that earned one left focus on it. Without a focus anchor the browser drops
    // focus to <body>: a keyboard or screen-reader operator is thrown out of the
    // desk at the exact moment the panel is explaining why their request failed.
    for (const [state, title] of [
      ["mfa_required", "Complete two-step sign-in"],
      ["unauthorized", "Directory access stays scoped"],
    ]) {
      const panels = (extensionsState) => <CoordinationWorkflowPanels
        tab="missions"
        actor={staff}
        model={snapshot}
        extensions={{ ...EMPTY_COORDINATION_EXTENSIONS, state: extensionsState }}
        busy={false}
        onShowDirectoryExtensions={() => {}}
        actions={{}}
      />;
      const { container, rerender, unmount } = render(panels("idle"));
      const panel = () => container.querySelector("[data-coordination-extensions]");
      // One panel carries idle, loading and the outcome, so it has to be a live
      // region: the state changes in place and never replaces the page.
      expect(panel(), state).toHaveAttribute("role", "status");
      const idleAnnouncement = panel().textContent;
      const control = screen.getByRole("button", { name: SHOW_DIRECTORY });
      control.focus();
      expect(document.activeElement, state).toBe(control);

      rerender(panels("loading"));
      const loadingControl = screen.getByRole("button", { name: /Loading the partner directory/ });
      // Inert, never `disabled`: a real browser blurs a focused element the moment
      // it is disabled, so the operator who just pressed this would be dropped on
      // <body> mid-load. It stays the same focused node and says why it will not
      // act, which is what aria-disabled plus aria-busy are for.
      expect(loadingControl, state).toBe(control);
      expect(loadingControl, state).not.toBeDisabled();
      expect(loadingControl, state).not.toHaveAttribute("disabled");
      expect(loadingControl, state).toHaveAttribute("aria-disabled", "true");
      expect(loadingControl, state).toHaveAttribute("aria-busy", "true");
      expect(document.activeElement, state).toBe(loadingControl);
      expect(panel().textContent, state).not.toBe(idleAnnouncement);

      rerender(panels(state));
      expect(screen.queryByRole("button", { name: SHOW_DIRECTORY }), state).not.toBeInTheDocument();
      expect(document.activeElement, state).not.toBe(document.body);
      expect(panel(), state).toContainElement(document.activeElement);
      // The anchor is the heading that states the outcome, and it stays out of
      // the tab order so it is a landing place and not a new stop.
      const heading = within(panel()).getByRole("heading", { level: 3 });
      expect(document.activeElement, state).toBe(heading);
      expect(heading, state).toHaveTextContent(title);
      expect(heading, state).toHaveAttribute("tabindex", "-1");
      expect(panel().textContent, state).not.toBe(idleAnnouncement);
      unmount();
    }
  });

  it("keeps the request control focusable and focused across a load outcome, the way a browser runs it", async () => {
    // The browser sequence the component test above cannot stage: jsdom does not
    // blur a focused element when it becomes disabled, but every real browser
    // does. `disabled` on the in-flight control therefore dropped the operator who
    // had just pressed it onto <body>, and for the outcome that KEEPS the control —
    // unavailable — nothing brought them back: the heading anchor only fires on the
    // transition that REMOVES the control, and `offersControl` never changes on
    // that path. The control is inert in place instead, so the focused node is the
    // same node from press to outcome; where the outcome removes the control, focus
    // lands on the anchor in the same panel.
    for (const { outcome, error, title, body, keepsControl } of [
      {
        outcome: "unavailable",
        error: Object.assign(new Error("could not find the function"), { code: "PGRST202" }),
        title: "Partner directory temporarily unavailable",
        body: /temporarily unavailable\. Nothing was recorded/,
        keepsControl: true,
      },
      {
        outcome: "error",
        error: Object.assign(new Error("unexpected"), { code: "XX000" }),
        title: "Partner directory result not confirmed",
        body: /could not confirm the result; reload the page/,
        keepsControl: false,
      },
    ]) {
      let releaseDirectory;
      const held = new Promise((resolve) => { releaseDirectory = resolve; });
      const calls = [];
      const client = {
        rpc: vi.fn(async (name) => {
          calls.push(name);
          if (name === "get_my_chapter_memberships") {
            return { data: [{ selected: true, organizationId: "org-1", chapterId: null, organizationRoles: ["coordinator"], chapterRoles: [] }], error: null };
          }
          if (name === COORDINATION_RPCS.snapshot) return { data: snapshot, error: null };
          if (name === COORDINATION_RPCS.messagesPage) return { data: { messages: [], nextCursor: null }, error: null };
          if (name === COORDINATION_RPCS.extensions) return held;
          return { data: [], error: null };
        }),
      };
      const countOf = (name) => calls.filter((call) => call === name).length;
      const { container, unmount } = render(<OrganizationCoordinationView actor={VIEW_ACTOR} client={client} />);
      // Not activatable until get_my_chapter_memberships has answered.
      await waitFor(() => expect(screen.getByRole("button", { name: SHOW_DIRECTORY })).not.toHaveAttribute("aria-disabled"));
      const panel = () => container.querySelector("[data-coordination-extensions]");
      const control = screen.getByRole("button", { name: SHOW_DIRECTORY });
      control.focus();
      expect(document.activeElement, outcome).toBe(control);

      fireEvent.click(control);
      await waitFor(() => expect(countOf(COORDINATION_RPCS.extensions)).toBe(1));

      // Same node, still in the tab order, still focused, and honest about why it
      // will not act. `disabled` is the attribute that would have moved focus, so
      // its absence is the assertion that matters.
      const loading = screen.getByRole("button", { name: /Loading the partner directory/ });
      expect(loading, outcome).toBe(control);
      expect(loading, outcome).not.toHaveAttribute("disabled");
      expect(loading, outcome).not.toBeDisabled();
      expect(loading, outcome).toHaveAttribute("aria-disabled", "true");
      expect(loading, outcome).toHaveAttribute("aria-busy", "true");
      expect(loading.tabIndex, outcome).toBe(0);
      expect(document.activeElement, outcome).toBe(loading);

      // Focusable is not pressable: a second activation while the RPC is open must
      // issue no second get_organization_coordination_extensions, because that RPC
      // writes a 'directory_viewed' audit row.
      fireEvent.click(loading);
      expect(countOf(COORDINATION_RPCS.extensions), outcome).toBe(1);

      await act(async () => {
        releaseDirectory({ data: null, error });
        await held;
      });

      // The outcome is stated and focus never left the panel at any point in the
      // sequence, whether the outcome kept the control or removed it.
      await waitFor(() => expect(within(panel()).getByRole("heading", { level: 3 })).toHaveTextContent(title));
      expect(within(panel()).getByText(body), outcome).toBeVisible();
      expect(panel(), outcome).toHaveAttribute("data-coordination-extensions", outcome);
      expect(document.activeElement, outcome).not.toBe(document.body);
      expect(panel(), outcome).toContainElement(document.activeElement);
      const retry = screen.queryByRole("button", { name: SHOW_DIRECTORY });
      expect(Boolean(retry), outcome).toBe(keepsControl);
      if (keepsControl) {
        // The same node, pressable again, because this failure provably never ran.
        expect(retry, outcome).toBe(control);
        expect(document.activeElement, outcome).toBe(retry);
        expect(retry, outcome).not.toHaveAttribute("aria-disabled");
        expect(retry, outcome).not.toHaveAttribute("aria-busy");
      } else {
        // The ambiguous outcome removes the control, so the focused node left the
        // document: focus lands on the heading that explains why.
        expect(document.activeElement, outcome).toBe(within(panel()).getByRole("heading", { level: 3 }));
        expect(document.activeElement, outcome).toHaveAttribute("tabindex", "-1");
      }
      expect(countOf(COORDINATION_RPCS.extensions), outcome).toBe(1);
      unmount();
    }
  });

  it("keeps the desk and the focused request control mounted, and says a write is in flight, when session-scope discovery answers under them", async () => {
    // The CI failure behind
    // BUG-UG-MI1-ORGANIZATION-COORDINATION-WEB-CI-LOAD-FLAKE-20260915, staged
    // deterministically instead of raced. The desk mounts and is usable from the
    // actor the route was mounted with, so an operator can already be reading it —
    // and standing on its request control — while get_my_chapter_memberships is
    // still open. useCoordinationActor replaces the scoped actor with that answer,
    // which rebuilds OrganizationCoordinationView's load callback and re-invokes
    // it; when the reload re-entered the page-level "loading" status it took
    // OrganizationCoordinationDesk's `status === "loading"` early return and
    // unmounted the entire ready desk under the operator — the focused control
    // left the document and the browser dropped focus on <body>. A refresh for the
    // scope already on screen must keep it there, and must still say a write is in
    // flight, because suppressing the loading card also suppressed the only answer
    // a press of an in-desk retry used to get.
    let releaseMemberships;
    const held = new Promise((resolve) => { releaseMemberships = resolve; });
    let releaseRefresh;
    const heldRefresh = new Promise((resolve) => { releaseRefresh = resolve; });
    let answered = false;
    const calls = [];
    const client = {
      rpc: vi.fn(async (name) => {
        calls.push(name);
        if (name === "get_my_chapter_memberships") return held;
        // The mount loads answer at once; the reload the discovery answer triggers
        // is held open so the refresh window itself can be asserted.
        if (name === COORDINATION_RPCS.snapshot) return answered ? heldRefresh : { data: snapshot, error: null };
        if (name === COORDINATION_RPCS.messagesPage) return { data: { messages: [], nextCursor: null }, error: null };
        return { data: [], error: null };
      }),
    };
    const countOf = (name) => calls.filter((call) => call === name).length;
    const { container } = render(<OrganizationCoordinationView actor={VIEW_ACTOR} client={client} />);
    const control = await screen.findByRole("button", { name: SHOW_DIRECTORY });
    const desk = container.querySelector(".coord-desk");
    const title = screen.getByRole("heading", { level: 1 });
    const scopePanel = () => container.querySelector("[data-coordination-scope]");
    // Inert until the discovery answers, focusable the whole time — the operator
    // can be standing on it before the answer lands.
    expect(control).toHaveAttribute("aria-disabled", "true");
    expect(scopePanel()).toHaveAttribute("data-coordination-scope", "pending");
    control.focus();
    expect(document.activeElement).toBe(control);
    const loadsBeforeAnswer = countOf(COORDINATION_RPCS.snapshot);

    answered = true;
    await act(async () => {
      releaseMemberships(membershipsFor("org-1"));
      await held;
    });
    // The answer really does reload the desk under the authority it just earned —
    // a repair that kept the control by not reloading at all would fail here.
    await waitFor(() => expect(countOf(COORDINATION_RPCS.snapshot)).toBeGreaterThan(loadsBeforeAnswer));
    await act(async () => {});

    // Mid-refresh: nothing was torn down. The focused node is the same node, in
    // the same desk, and it still holds focus while the reload is open.
    expect(control.isConnected, "the desk must not unmount under the operator").toBe(true);
    expect(container.querySelector(".coord-desk"), "same desk section").toBe(desk);
    expect(screen.getByRole("button", { name: SHOW_DIRECTORY }), "same control node").toBe(control);
    expect(document.activeElement, "focus never leaves the control").toBe(control);
    // The session scope is resolved, so the control is inert for exactly one
    // reason — the desk-wide write this refresh raised. Inert, never `disabled`:
    // the attribute that would move focus in a real browser stays absent.
    expect(scopePanel()).toHaveAttribute("data-coordination-scope", "resolved");
    expect(control, "a suppressed refresh still says a write is in flight").toHaveAttribute("aria-disabled", "true");
    expect(control).not.toHaveAttribute("disabled");
    expect(control).not.toBeDisabled();

    await act(async () => {
      releaseRefresh({ data: snapshot, error: null });
      await heldRefresh;
    });
    await waitFor(() => expect(screen.getByRole("button", { name: SHOW_DIRECTORY })).not.toHaveAttribute("aria-disabled"));

    // Settled: the write flag is down, the control is pressable, and it is still
    // the same node in the same desk, still focused. Nothing moved.
    expect(screen.getByRole("button", { name: SHOW_DIRECTORY })).toBe(control);
    expect(control.isConnected).toBe(true);
    expect(document.activeElement).toBe(control);
    expect(container.querySelector(".coord-desk")).toBe(desk);
    expect(screen.getByRole("heading", { level: 1 })).toBe(title);
  });

  it("blanks the desk instead of painting one organization's records under another organization's actor", async () => {
    // The other half of the rule above, and the reason the kept desk is keyed on
    // the scope rather than on readiness. mergeCoordinationScope replaces the
    // actor's organizationId with the row get_my_chapter_memberships names as
    // selected, so the very same replacement that resolves the session can also be
    // an organization switch — a member of more than one organization, a stale
    // member projection, a re-authentication in the same tab. The desk derives its
    // tabs and its staff rights from the actor it is given while rendering
    // whatever model is in state, so keeping the previous organization's records
    // on screen for the round trip would render one tenant's data under another
    // tenant's authority. The page-level loading state is what makes that
    // impossible, and a reload for a different scope still takes it.
    const snapshotFor = (organizationId, recordTitle) => ({
      ...snapshot,
      organizationId,
      records: [{ id: `mission-${organizationId}`, kind: "mission", title: recordTitle, status: "active", visibility: "members" }],
      leaderboards: [],
    });
    let releaseMemberships;
    const held = new Promise((resolve) => { releaseMemberships = resolve; });
    let releaseSecondSnapshot;
    const heldSecondSnapshot = new Promise((resolve) => { releaseSecondSnapshot = resolve; });
    let answered = false;
    const calls = [];
    const client = {
      rpc: vi.fn(async (name) => {
        calls.push(name);
        if (name === "get_my_chapter_memberships") return held;
        if (name === COORDINATION_RPCS.snapshot) return answered ? heldSecondSnapshot : { data: snapshotFor("org-1", "Org one mission"), error: null };
        if (name === COORDINATION_RPCS.messagesPage) return { data: { messages: [], nextCursor: null }, error: null };
        return { data: [], error: null };
      }),
    };
    const countOf = (name) => calls.filter((call) => call === name).length;
    const { container } = render(<OrganizationCoordinationView actor={VIEW_ACTOR} client={client} />);
    await screen.findByText("Org one mission");
    expect(container.querySelector(".coord-desk")).not.toBeNull();
    const loadsBeforeAnswer = countOf(COORDINATION_RPCS.snapshot);

    // The server's answer names a DIFFERENT organization than the prop carried.
    answered = true;
    await act(async () => {
      releaseMemberships(membershipsFor("org-2"));
      await held;
    });
    await waitFor(() => expect(countOf(COORDINATION_RPCS.snapshot)).toBeGreaterThan(loadsBeforeAnswer));
    await act(async () => {});

    // For the whole org-2 round trip there is no desk content and no org-1
    // record: only the loading wait. #12799 keeps the desk's header and frame
    // in place during that wait, so the check is on the tabs and records.
    expect(container.querySelector(".coord-tabs")).toBeNull();
    expect(screen.queryByText("Org one mission")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Loading organization coordination");

    await act(async () => {
      releaseSecondSnapshot({ data: snapshotFor("org-2", "Org two mission"), error: null });
      await heldSecondSnapshot;
    });
    await waitFor(() => expect(screen.getByText("Org two mission")).toBeVisible());
    expect(screen.queryByText("Org one mission")).not.toBeInTheDocument();
  });

  it("coalesces the mount lifecycle and keeps a ready routed desk through a same-scope refresh failure", async () => {
    // BUG-UG-COORDINATION-READY-ROUTES-COLLAPSE-UNDER-REPEATED-MOUNT-REFRESHES-20260920.
    // A fresh mount used to fan out into three full read sets (pending, an equal
    // pending, resolved), and a same-scope refresh that timed out or failed
    // replaced a ready desk with the whole-page unavailable state, taking the
    // routed tab links with it. Mounted inside the routed coordination shell with
    // membership pending -> resolved, delayed required responses, an optional
    // staff projection failure, and then same-scope refresh failures.
    const priorUrl = window.location.href;
    window.history.replaceState({}, "", "/m/coordination/operations");
    let releaseMemberships;
    const memberships = new Promise((resolve) => { releaseMemberships = resolve; });
    const heldSnapshots = [];
    // "hold" delays the answer until the test releases it, "hang" never answers
    // (so the view's load deadline fires), "error" is a generic RPC failure,
    // "denied" is the server refusing this session.
    let snapshotMode = "hold";
    let failStaffProjection = true;
    const calls = [];
    const client = {
      rpc: vi.fn((name) => {
        calls.push(name);
        if (name === "get_my_chapter_memberships") return memberships;
        if (name === COORDINATION_RPCS.snapshot) {
          if (snapshotMode === "hang") return new Promise(() => {});
          if (snapshotMode === "error") return Promise.resolve({ data: null, error: { code: "XX000", message: "transient" } });
          if (snapshotMode === "denied") return Promise.resolve({ data: null, error: { code: "42501", message: "not a member" } });
          if (snapshotMode === "hold") return new Promise((resolve) => { heldSnapshots.push(() => resolve({ data: snapshot, error: null })); });
          return Promise.resolve({ data: snapshot, error: null });
        }
        if (name === COORDINATION_RPCS.messagesPage) return Promise.resolve({ data: { messages: [], nextCursor: null }, error: null });
        if (name === COORDINATION_RPCS.networkAccessEvents && failStaffProjection) {
          return Promise.resolve({ data: null, error: { code: "XX000", message: "projection down" } });
        }
        return Promise.resolve({ data: [], error: null });
      }),
    };
    const countOf = (name) => calls.filter((call) => call === name).length;
    function Shell() {
      const [location, setLocation] = useState(() => window.location.href);
      return <WorkspacePages view="coordination" hat="admin" location={location} navigate={(_view, path, _state, options = {}) => {
        window.history[options.replace ? "replaceState" : "pushState"]({}, "", path);
        setLocation(window.location.href);
      }}>
        <OrganizationCoordinationView actor={VIEW_ACTOR} client={client} loadDeadlineMs={1_500} />
      </WorkspacePages>;
    }
    const expectReadyRoutedDesk = (container) => {
      expect(container.querySelector(".coord-desk"), "the ready desk stays mounted").not.toBeNull();
      expect(container.querySelectorAll(READY_UNAVAILABLE_SURFACES), "no whole-page loading/unavailable state").toHaveLength(0);
      const tabHrefs = [...container.querySelectorAll('.coord-tabs a[role="tab"]')].map((link) => link.getAttribute("href"));
      expect(tabHrefs).toEqual(expect.arrayContaining([
        "/m/coordination/missions",
        "/m/coordination/coalitions",
        "/m/coordination/operations",
      ]));
      expect(screen.getByRole("tab", { name: "Operations" })).toHaveAttribute("aria-selected", "true");
    };
    try {
      const { container } = render(<Shell />);
      // Mount window: exactly one read set while membership is still pending.
      await waitFor(() => expect(heldSnapshots).toHaveLength(1));
      await act(async () => {});
      expect(countOf(COORDINATION_RPCS.snapshot)).toBe(1);
      expect(countOf(COORDINATION_RPCS.messagesPage)).toBe(1);
      await act(async () => { heldSnapshots.shift()(); });
      await waitFor(() => expect(container.querySelector(".coord-desk")).not.toBeNull());
      // The optional staff projection failure is only the in-desk degraded notice.
      expect(container.querySelector(".coord-notice--degraded")).not.toBeNull();
      expectReadyRoutedDesk(container);

      // Authoritative resolution reloads exactly once, and the desk stays up
      // while that delayed reload is open.
      await act(async () => { releaseMemberships(membershipsFor("org-1")); });
      await waitFor(() => expect(heldSnapshots).toHaveLength(1));
      await act(async () => {});
      expect(countOf(COORDINATION_RPCS.snapshot)).toBe(2);
      expect(countOf(COORDINATION_RPCS.messagesPage)).toBe(2);
      expectReadyRoutedDesk(container);
      await act(async () => { heldSnapshots.shift()(); });
      await act(async () => {});
      expectReadyRoutedDesk(container);

      // Tab navigation is routing, not a reload.
      fireEvent.click(screen.getByRole("tab", { name: "Missions" }));
      await waitFor(() => expect(window.location.pathname).toBe("/m/coordination/missions"));
      fireEvent.click(screen.getByRole("tab", { name: "Operations" }));
      await waitFor(() => expect(window.location.pathname).toBe("/m/coordination/operations"));
      expect(countOf(COORDINATION_RPCS.snapshot)).toBe(2);

      // A later same-scope refresh (the shipped retry on the degraded notice)
      // whose required snapshot never answers hits the load deadline: the desk,
      // its tabs and its links stay, marked stale with a retry.
      snapshotMode = "hang";
      fireEvent.click(screen.getByRole("button", { name: "Load the staff additions again" }));
      // Longer than loadDeadlineMs above, also where waitFor gives up after 1 s (no CI).
      await waitFor(() => expect(screen.getByRole("button", { name: "Refresh the desk" })).toBeVisible(), { timeout: 6_000 });
      expect(screen.getByText(/could not be refreshed just now/)).toBeVisible();
      expect(countOf(COORDINATION_RPCS.snapshot)).toBe(3);
      expectReadyRoutedDesk(container);

      // A generic failure on the retry is still transient for the same scope.
      snapshotMode = "error";
      fireEvent.click(screen.getByRole("button", { name: "Refresh the desk" }));
      await waitFor(() => expect(countOf(COORDINATION_RPCS.snapshot)).toBe(4));
      await act(async () => {});
      expect(screen.getByRole("button", { name: "Refresh the desk" })).toBeVisible();
      expectReadyRoutedDesk(container);

      // A successful refresh clears the stale state.
      snapshotMode = "ok";
      fireEvent.click(screen.getByRole("button", { name: "Refresh the desk" }));
      await waitFor(() => expect(screen.queryByRole("button", { name: "Refresh the desk" })).not.toBeInTheDocument());
      expectReadyRoutedDesk(container);

      // The server refusing this session is not transient: it still fails closed.
      snapshotMode = "denied";
      fireEvent.click(screen.getByRole("button", { name: "Load the staff additions again" }));
      await waitFor(() => expect(container.querySelector(".coord-desk")).toBeNull());
      expect(screen.getByText("Coordination stays scoped")).toBeVisible();
    } finally { window.history.replaceState({}, "", priorUrl); }
  });

  it("moves focus to the acknowledgement when a successful response removes the control", () => {
    // The two SUCCESSFUL outcomes replace the request component instead of keeping
    // it, so its own focus-transfer effect cannot run: the focused control left the
    // document and the browser dropped focus on <body>, stranding a keyboard or
    // screen-reader operator at the exact moment their request succeeded. The
    // acknowledgement line is the anchor for both, and it stays a live region.
    for (const { state, extensions, copy } of [
      {
        state: "ready",
        extensions: readyExtensions({ badges: [{ missionId: "mission-1", alias: "Member A", badge: "bronze" }] }),
        copy: "The partner directory and activity loaded.",
      },
      { state: "empty", extensions: { ...EMPTY_COORDINATION_EXTENSIONS, state: "empty" }, copy: /Nothing to show yet/ },
    ]) {
      const panels = (value) => <CoordinationWorkflowPanels
        tab="missions"
        actor={staff}
        model={snapshot}
        extensions={value}
        busy={false}
        onShowDirectoryExtensions={() => {}}
        actions={{}}
      />;
      const { container, rerender, unmount } = render(panels({ ...EMPTY_COORDINATION_EXTENSIONS, state: "idle" }));
      const control = screen.getByRole("button", { name: SHOW_DIRECTORY });
      control.focus();
      rerender(panels({ ...EMPTY_COORDINATION_EXTENSIONS, state: "loading" }));
      // Inert in place, so the press keeps its focus while the RPC is open.
      expect(document.activeElement, state).toBe(control);

      rerender(panels(extensions));
      expect(screen.queryByRole("button", { name: SHOW_DIRECTORY }), state).not.toBeInTheDocument();
      const line = container.querySelector(`[data-coordination-extensions='${state}']`);
      expect(line, state).toHaveAttribute("role", "status");
      expect(line, state).toHaveAttribute("tabindex", "-1");
      expect(line, state).toHaveTextContent(copy);
      expect(document.activeElement, state).not.toBe(document.body);
      expect(document.activeElement, state).toBe(line);
      expect(line.className, state).toContain("coord-muted");
      unmount();
    }

    // And it is an anchor, not a focus thief: an operator who had already moved on
    // keeps their place, because focus is only taken when it is stranded.
    function Surface({ extensions }) {
      return <div>
        <button type="button">Elsewhere</button>
        <CoordinationWorkflowPanels tab="missions" actor={staff} model={snapshot} extensions={extensions} busy={false} onShowDirectoryExtensions={() => {}} actions={{}} />
      </div>;
    }
    const { rerender } = render(<Surface extensions={{ ...EMPTY_COORDINATION_EXTENSIONS, state: "loading" }} />);
    const elsewhere = screen.getByRole("button", { name: "Elsewhere" });
    elsewhere.focus();
    rerender(<Surface extensions={readyExtensions()} />);
    expect(document.activeElement).toBe(elsewhere);
  });

  it("acknowledges a ready projection that has nothing for the open tab", () => {
    const { container, rerender } = render(<CoordinationWorkflowPanels tab="chapter" actor={staff} model={snapshot} extensions={readyExtensions()} busy={false} onShowDirectoryExtensions={() => {}} actions={{}} />);
    // Proved on the chapter tab, which renders none of the projection's fields: a
    // ready load used to unmount the request panel and leave nothing behind, so
    // the operator could not tell whether their request had loaded at all.
    const line = container.querySelector("[data-coordination-extensions='ready']");
    expect(line).toHaveTextContent("Nothing to show yet");
    expect(line.className).toContain("coord-muted");
    expect(container.querySelectorAll(".coord-state, .coord-state-copy")).toHaveLength(0);
    expect(screen.queryByRole("button", { name: SHOW_DIRECTORY })).not.toBeInTheDocument();

    // A tab that does render a field of the projection says nothing extra.
    rerender(<CoordinationWorkflowPanels tab="missions" actor={staff} model={snapshot} extensions={readyExtensions({ badges: [{ missionId: "mission-1", alias: "Member A", badge: "bronze" }] })} busy={false} onShowDirectoryExtensions={() => {}} actions={{}} />);
    expect(screen.getByRole("heading", { name: "Mission badges" })).toBeVisible();
    expect(screen.queryByText(/Nothing to show yet/)).not.toBeInTheDocument();

    // An empty one acknowledges itself.
    rerender(<CoordinationWorkflowPanels tab="missions" actor={staff} model={snapshot} extensions={readyExtensions()} busy={false} onShowDirectoryExtensions={() => {}} actions={{}} />);
    expect(screen.getByText(/Nothing to show yet/)).toBeVisible();

    // The network tab's directory panel already states its own emptiness on a
    // ready load, so the acknowledgement must not double it.
    rerender(<CoordinationWorkflowPanels tab="network" actor={staff} model={snapshot} extensions={readyExtensions()} busy={false} onShowDirectoryExtensions={() => {}} actions={{}} />);
    expect(screen.getByText("No organizations have opted into directory visibility.")).toBeVisible();
    expect(screen.queryByText(/Nothing to show yet/)).not.toBeInTheDocument();

    // An answered-but-empty projection is an answer too: it acknowledges itself
    // and does not re-offer the writing request.
    rerender(<CoordinationWorkflowPanels tab="chapter" actor={staff} model={snapshot} extensions={{ ...EMPTY_COORDINATION_EXTENSIONS, state: "empty" }} busy={false} onShowDirectoryExtensions={() => {}} actions={{}} />);
    expect(container.querySelector("[data-coordination-extensions='empty']")).toHaveTextContent("Nothing to show yet");
    expect(screen.queryByRole("button", { name: SHOW_DIRECTORY })).not.toBeInTheDocument();
  });

  it("covers every coordination mutation intent with an explicit refresh decision", () => {
    const source = readFileSync(resolve(process.cwd(), "src/views/OrganizationCoordinationView.jsx"), "utf8");
    const callSites = [...source.matchAll(/\brun\("([A-Za-z]+)"/g)].map((match) => match[1]);
    expect(callSites.sort()).toEqual(Object.keys(COORDINATION_MUTATION_EXTENSION_TOUCH).sort());
    expect(new Set(callSites).size).toBe(callSites.length);
    for (const [intent, fields] of Object.entries(COORDINATION_MUTATION_EXTENSION_TOUCH)) {
      expect(Array.isArray(fields), intent).toBe(true);
      for (const field of fields) {
        expect(COORDINATION_EXTENSION_FIELDS, `${intent} -> ${field}`).toContain(field);
      }
    }
    // Outreach writes organization_coordination_outreach_events; the extensions
    // projection derives mobilizationProgress by counting those rows.
    expect(COORDINATION_MUTATION_EXTENSION_TOUCH.outreach).toEqual(["mobilizationProgress"]);
  });

  // DEBT-UG-COORDINATION-PAGE-ATTACHMENT-DEAD-WIRING-20260920. The desk used
  // to hand CoordinationWorkflowPanels an `onAttachPageDocument` and an
  // `onTakeOverPage` callback that no panel destructured and no rest spread
  // forwarded, so two adapter mutations, two contract RPCs and the
  // `pageAttachments` extension field they declared they touched were carried,
  // authorized and tested while no product surface could reach them. A rendering
  // test cannot see that: a prop nothing reads renders nothing either way, and a
  // panel that never receives it never throws. Only the source says whether the
  // wiring lands, so both ends are read and matched here.
  it("gives every panel callback a consuming panel and refuses an extension field no tab renders", () => {
    const deskSource = readFileSync(resolve(process.cwd(), "src/features/coordination/ui/OrganizationCoordinationDesk.jsx"), "utf8");
    const panelsSource = readFileSync(resolve(process.cwd(), "src/features/coordination/ui/CoordinationWorkflowPanels.jsx"), "utf8");

    const actionsBlock = deskSource.match(/actions=\{\{([\s\S]*?)\n\s*\}\}/);
    expect(actionsBlock, "actions object literal in OrganizationCoordinationDesk").not.toBeNull();
    const actionLines = actionsBlock[1].split("\n").map((line) => line.trim()).filter(Boolean);
    // Shorthand only, so this parse cannot silently miss a key a future edit adds.
    for (const line of actionLines) expect(line, "actions entry").toMatch(/^on[A-Za-z]+,$/);
    const actionKeys = actionLines.map((line) => line.slice(0, -1));
    expect(actionKeys.length).toBeGreaterThan(0);
    expect(new Set(actionKeys).size).toBe(actionKeys.length);

    // Every callback any panel component destructures out of its own props. The
    // panels take explicit prop lists and no rest spread, so a name missing here
    // is a name the `{...actions}` spread drops on the floor.
    const consumed = new Set();
    for (const [, params] of panelsSource.matchAll(/function\s+[A-Za-z]+\(\{([^}]*)\}\)\s*\{/g)) {
      for (const [, name] of params.matchAll(/(?:^|[\s,])(on[A-Za-z]+)\s*(?=[,=]|$)/gm)) consumed.add(name);
    }
    expect(consumed.size).toBeGreaterThan(0);
    for (const key of actionKeys) {
      expect([...consumed], `${key} reaches no panel`).toContain(key);
    }

    // The per-tab map of what the projection actually renders, read from the same
    // file, so "rendered by a tab" is the file's own answer and not a copy.
    const tabFieldsBlock = panelsSource.match(/const TAB_EXTENSION_FIELDS = Object\.freeze\(\{([\s\S]*?)\n\}\);/);
    expect(tabFieldsBlock, "TAB_EXTENSION_FIELDS in CoordinationWorkflowPanels").not.toBeNull();
    const renderedFields = new Set([...tabFieldsBlock[1].matchAll(/"([A-Za-z]+)"/g)].map((match) => match[1]));
    for (const field of renderedFields) expect(COORDINATION_EXTENSION_FIELDS, field).toContain(field);

    // pageAttachments is either rendered by a tab or declared nowhere: in the
    // field list, in any intent's touch list, in the empty projection the desk
    // merges, in the RPC map or on the adapter. Building the chapter surface
    // later satisfies the first branch and this test stops asking for the second.
    if (!renderedFields.has("pageAttachments")) {
      const adapter = createOrganizationCoordinationAdapter({ rpc: vi.fn() });
      expect(COORDINATION_EXTENSION_FIELDS).not.toContain("pageAttachments");
      expect(Object.values(COORDINATION_MUTATION_EXTENSION_TOUCH).flat()).not.toContain("pageAttachments");
      expect(EMPTY_COORDINATION_EXTENSIONS).not.toHaveProperty("pageAttachments");
      expect(Object.keys(COORDINATION_RPCS)).not.toContain("attachPageDocument");
      expect(Object.keys(COORDINATION_RPCS)).not.toContain("takeOverPage");
      expect(adapter.attachPageDocument).toBeUndefined();
      expect(adapter.takeOverPage).toBeUndefined();
    }
  });

  it("recovers an unconfirmed session scope from an in-app retry without writing an audit row", async () => {
    let memberships = 0;
    const rpc = vi.fn(async (name) => {
      if (name === "get_my_chapter_memberships") {
        memberships += 1;
        if (memberships === 1) return { data: null, error: new Error("offline") };
        return membershipsFor("org-1");
      }
      if (name === COORDINATION_RPCS.snapshot) return { data: snapshot, error: null };
      if (name === COORDINATION_RPCS.messagesPage) return { data: { messages: [], nextCursor: null }, error: null };
      if (name === COORDINATION_RPCS.extensions) {
        return { data: { state: "ready", organizationId: "org-1", badges: [{ missionId: "mission-1", alias: "Member A", badge: "bronze" }] }, error: null };
      }
      return { data: [], error: null };
    });
    const countOf = (name) => rpc.mock.calls.filter((call) => call[0] === name).length;
    const { container } = render(<OrganizationCoordinationView actor={VIEW_ACTOR} client={{ rpc }} />);
    await waitFor(() => expect(container.querySelector("[data-coordination-scope]")).toHaveAttribute("data-coordination-scope", "unconfirmed"));
    const directory = screen.getByRole("button", { name: SHOW_DIRECTORY });
    expect(directory).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByText(/Confirm the organization again, or reload the page/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Confirm the organization again" }));
    await waitFor(() => expect(container.querySelector("[data-coordination-scope]")).toHaveAttribute("data-coordination-scope", "resolved"));
    expect(countOf("get_my_chapter_memberships")).toBe(2);
    expect(countOf(COORDINATION_RPCS.extensions)).toBe(0);
    await waitFor(() => expect(screen.getByRole("button", { name: SHOW_DIRECTORY })).not.toHaveAttribute("aria-disabled"));
    expect(screen.queryByRole("button", { name: "Confirm the organization again" })).not.toBeInTheDocument();
  });

  it("keeps the scope retry fail closed when discovery fails again", async () => {
    const rpc = vi.fn(async (name) => {
      if (name === "get_my_chapter_memberships") return { data: null, error: new Error("offline") };
      if (name === COORDINATION_RPCS.snapshot) return { data: snapshot, error: null };
      if (name === COORDINATION_RPCS.messagesPage) return { data: { messages: [], nextCursor: null }, error: null };
      if (name === COORDINATION_RPCS.extensions) return { data: { state: "ready", organizationId: "org-1" }, error: null };
      return { data: [], error: null };
    });
    const countOf = (name) => rpc.mock.calls.filter((call) => call[0] === name).length;
    const { container } = render(<OrganizationCoordinationView actor={VIEW_ACTOR} client={{ rpc }} />);
    await waitFor(() => expect(container.querySelector("[data-coordination-scope]")).toHaveAttribute("data-coordination-scope", "unconfirmed"));
    fireEvent.click(screen.getByRole("button", { name: "Confirm the organization again" }));
    await waitFor(() => expect(countOf("get_my_chapter_memberships")).toBe(2));
    // The retry answers by REPLACING the scoped actor object, and the view's
    // load() is a useCallback over that actor: a scope change therefore re-runs
    // it, and its first statement is setStatus("loading"), which takes the
    // desk's early return. The panel carrying [data-coordination-scope] is
    // absent from the container for that window, which is exactly what this
    // line read on Main run 35035618936 (job 104605690671): `received value
    // must be an HTMLElement`, `Received has value: null`. The preceding wait
    // had already cleared, so its deadline was never the problem.
    //
    // Bounded at five seconds on the assertion that actually failed. It cannot
    // mask a scope that wrongly resolves: this client refuses
    // get_my_chapter_memberships on every call, so "unconfirmed" is the only
    // value the attribute can ever hold — and the two fail-closed assertions
    // below stay synchronous.
    await waitFor(() => expect(container.querySelector("[data-coordination-scope]"))
      .toHaveAttribute("data-coordination-scope", "unconfirmed"), { timeout: 5_000 });
    expect(screen.getByRole("button", { name: SHOW_DIRECTORY })).toHaveAttribute("aria-disabled", "true");
    expect(countOf(COORDINATION_RPCS.extensions)).toBe(0);
  });

  it("discards a scope retry whose actor was superseded while it was in flight", async () => {
    // retryScope used to complete with the actor captured at the press, with no
    // check that the actor or client was still the current run. A later
    // organization switch whose own discovery finished first was then overwritten,
    // which re-enabled the directory control under the obsolete organization.
    const seen = [];
    let api = null;
    function ActorProbe({ client: nextClient, actor }) {
      const hook = useCoordinationActor(nextClient, actor);
      seen.push({
        organizationId: hook.actor.selectedOrganizationId,
        sessionScope: hook.actor.sessionScope,
      });
      api = hook;
      return null;
    }
    const pending = [];
    let memberships = 0;
    const scopedClient = {
      rpc: vi.fn(async (name) => {
        if (name !== "get_my_chapter_memberships") return { data: null, error: null };
        memberships += 1;
        if (memberships === 1) return { data: null, error: new Error("offline") };
        let release;
        const held = new Promise((resolve) => { release = resolve; });
        pending.push({ held, release });
        return held;
      }),
    };
    const actorFor = (organizationId) => ({
      userId: "user-1",
      organizationId,
      membershipStatus: "active",
      selectedHat: "coordinator",
      organizationRoles: ["coordinator"],
      mfaSatisfied: true,
    });

    const { rerender } = render(<ActorProbe client={scopedClient} actor={actorFor("org-1")} />);
    await waitFor(() => expect(seen.at(-1).sessionScope).toBe("unconfirmed"));

    act(() => { void api.retryScope(); });
    await waitFor(() => expect(pending).toHaveLength(1));

    // Phase 1 — the newer discovery finishes first, then the stale retry lands.
    rerender(<ActorProbe client={scopedClient} actor={actorFor("org-2")} />);
    await waitFor(() => expect(pending).toHaveLength(2));
    await act(async () => {
      pending[1].release(membershipsFor("org-2"));
      await pending[1].held;
    });
    await waitFor(() => expect(seen.at(-1)).toMatchObject({ organizationId: "org-2", sessionScope: "resolved" }));

    await act(async () => {
      pending[0].release(membershipsFor("org-1"));
      await pending[0].held;
    });
    expect(seen.at(-1)).toMatchObject({ organizationId: "org-2", sessionScope: "resolved" });
    expect(seen.filter((entry) => entry.sessionScope === "resolved" && entry.organizationId === "org-1")).toHaveLength(0);

    // Phase 2 — the tight turn. A new retry is held, then org-3 is committed and
    // the stale answer is released on the next statement. The run identity is
    // established during render so this window cannot write the superseded
    // organization's resolved scope onto org-3.
    act(() => { void api.retryScope(); });
    await waitFor(() => expect(pending).toHaveLength(3));
    const afterOrgTwo = seen.length;
    flushSync(() => { rerender(<ActorProbe client={scopedClient} actor={actorFor("org-3")} />); });
    pending[2].release(membershipsFor("org-1"));
    await act(async () => { await pending[2].held; });
    expect(seen.slice(afterOrgTwo).some((entry) => entry.organizationId === "org-1")).toBe(false);
    expect(seen.filter((entry) => entry.sessionScope === "resolved" && entry.organizationId === "org-1")).toHaveLength(0);
  });

  it("speaks the unconfirmed scope retry in Spanish", () => {
    render(<LanguageProvider lang="es"><CoordinationWorkflowPanels
      tab="missions"
      actor={{ ...staff, sessionScope: "unconfirmed" }}
      model={snapshot}
      extensions={EMPTY_COORDINATION_EXTENSIONS}
      busy={false}
      onShowDirectoryExtensions={() => {}}
      onRetryScope={() => {}}
      actions={{}}
    /></LanguageProvider>);
    expect(screen.getByText(/Confirma la organización de nuevo, o vuelve a cargar la página/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Confirmar la organización de nuevo" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Mostrar el directorio de organizaciones aliadas y la actividad" })).toHaveAttribute("aria-disabled", "true");
  });

  it("speaks the directory staleness line in Spanish", () => {
    render(<LanguageProvider lang="es"><CoordinationWorkflowPanels
      tab="chapter"
      actor={staff}
      model={snapshot}
      extensions={readyExtensions({ stale: true })}
      busy={false}
      onShowDirectoryExtensions={() => {}}
      actions={{}}
    /></LanguageProvider>);
    expect(screen.getByText(/El directorio puede no estar actualizado/)).toBeVisible();
    expect(screen.queryByRole("button", { name: /Mostrar el directorio/ })).not.toBeInTheDocument();
  });

  it("speaks every deferred-projection outcome in Spanish", () => {
    for (const [state, text] of [
      ["idle", /En el directorio puedes ver organizaciones aliadas/],
      ["loading", /Cargando el directorio de organizaciones aliadas/],
      ["error", /No pudimos confirmar el resultado/],
      ["unavailable", /no están disponibles temporalmente/],
      ["mfa_required", /Completa el inicio de sesión en dos pasos/],
      ["unauthorized", /El acceso al directorio permanece limitado/],
      ["ready", /Todavía no hay nada que mostrar/],
      ["empty", /Todavía no hay nada que mostrar/],
    ]) {
      const { unmount } = render(<LanguageProvider lang="es"><CoordinationWorkflowPanels
        tab="chapter"
        actor={staff}
        model={snapshot}
        extensions={{ ...EMPTY_COORDINATION_EXTENSIONS, state }}
        busy={false}
        onShowDirectoryExtensions={() => {}}
        actions={{}}
      /></LanguageProvider>);
      expect(screen.getByText(text), state).toBeVisible();
      unmount();
    }
  });

  it("does not re-offer the deferred request when the backend refused it", async () => {
    const rpc = vi.fn(async (name) => {
      if (name === "get_my_chapter_memberships") {
        return { data: [{ selected: true, organizationId: "org-1", chapterId: null, organizationRoles: ["coordinator"], chapterRoles: [] }], error: null };
      }
      if (name === COORDINATION_RPCS.snapshot) return { data: snapshot, error: null };
      if (name === COORDINATION_RPCS.messagesPage) return { data: { messages: [], nextCursor: null }, error: null };
      if (name === COORDINATION_RPCS.extensions) return { data: null, error: Object.assign(new Error("mfa required"), { code: "42501" }) };
      return { data: [], error: null };
    });
    render(<OrganizationCoordinationView actor={VIEW_ACTOR} client={{ rpc }} />);
    await submitWhenReady(await screen.findByRole("button", { name: SHOW_DIRECTORY }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "Complete two-step sign-in" })).toBeVisible());
    // A refusal the same request would earn again: no retry control, and the
    // latch in the wiring stays closed, so nothing writes a second audit row.
    expect(screen.queryByRole("button", { name: SHOW_DIRECTORY })).not.toBeInTheDocument();
    expect(rpc.mock.calls.filter(([name]) => name === COORDINATION_RPCS.extensions)).toHaveLength(1);
    expect(screen.getAllByRole("heading", { level: 1 }).map((heading) => heading.textContent)).toEqual(["Coordination and network"]);
  });

  it("scopes the one-request latch to the organization and user, not the actor object", () => {
    const mounted = coordinationExtensionsScope(buildCoordinationActor(VIEW_ACTOR));
    // Session scope resolving a chapter is the same projection for the same user.
    expect(coordinationExtensionsScope(buildCoordinationActor({ ...VIEW_ACTOR, chapterId: "wor" }))).toBe(mounted);
    expect(coordinationExtensionsScope(mergeCoordinationScope(VIEW_ACTOR, {
      unavailable: false, organizationId: "org-1", chapterId: "wor", organizationRoles: ["coordinator"], chapterRoles: [],
    }))).toBe(mounted);
    // A different organization or a different user is not, and must reset.
    expect(coordinationExtensionsScope(buildCoordinationActor({ ...VIEW_ACTOR, organizationId: "org-2" }))).not.toBe(mounted);
    expect(coordinationExtensionsScope(buildCoordinationActor({ ...VIEW_ACTOR, userId: "user-2" }))).not.toBe(mounted);
  });

  it("refuses the deferred request until session scope is authoritative, then latches it across re-resolution", async () => {
    // get_organization_coordination_extensions takes no organization argument: it
    // resolves one from private.current_member_organization() and INSERTs a
    // 'directory_viewed' row for THAT organization before the answer can be
    // compared with the actor. So a press made while the desk still holds the
    // organization the route was MOUNTED with could record an audit row for a
    // different organization and only then be told "unauthorized". Until
    // get_my_chapter_memberships answers, the control is therefore explained and
    // inert, and the load path refuses: zero calls, nothing recorded.
    let resolveMemberships;
    const memberships = new Promise((resolve) => { resolveMemberships = resolve; });
    const calls = [];
    const rpc = vi.fn(async (name, args) => {
      calls.push({ name, args });
      // useCoordinationActor replaces the scoped actor object when this answers,
      // which is the second identity the latch used to reset on.
      if (name === "get_my_chapter_memberships") return memberships;
      if (name === COORDINATION_RPCS.snapshot) return { data: snapshot, error: null };
      if (name === COORDINATION_RPCS.messagesPage) return { data: { messages: [], nextCursor: null }, error: null };
      if (name === COORDINATION_RPCS.extensions) {
        return { data: { state: "ready", organizationId: "org-1", badges: [{ missionId: "mission-1", alias: "Member A", badge: "bronze" }] }, error: null };
      }
      return { data: [], error: null };
    });
    const countOf = (name) => calls.filter((call) => call.name === name).length;
    // One client object for both renders: a new client is a new adapter, which is a
    // different projection and is entitled to its own request.
    const client = { rpc };
    const { container, rerender } = render(<OrganizationCoordinationView actor={VIEW_ACTOR} client={client} />);
    // The desk mounts read-only from the actor prop, before memberships answered.
    await waitFor(() => expect(screen.getByRole("button", { name: SHOW_DIRECTORY })).toBeVisible());
    const pending = screen.getByRole("button", { name: SHOW_DIRECTORY });
    // Still focusable and still in the tab order — a disabled attribute would blur
    // the operator who reached it — but announced as unavailable, explained in the
    // same live-region panel, and it does not act.
    expect(pending).not.toHaveAttribute("disabled");
    expect(pending).toHaveAttribute("aria-disabled", "true");
    expect(pending.tabIndex).toBe(0);
    expect(container.querySelector("[data-coordination-scope]")).toHaveAttribute("data-coordination-scope", "pending");
    expect(screen.getByText(/Confirming which organization this session belongs to/)).toBeVisible();
    pending.focus();
    fireEvent.click(pending);
    fireEvent.click(pending);
    // One mount read set: the mount window's equal pending actor is coalesced
    // instead of issuing a second, identical load.
    await waitFor(() => expect(countOf(COORDINATION_RPCS.snapshot)).toBe(1));
    // The press wrote nothing and asked nothing: no audit row exists for an
    // organization this session has not been told it belongs to.
    expect(countOf(COORDINATION_RPCS.extensions)).toBe(0);
    expect(document.activeElement).toBe(pending);
    expect(countOf(COORDINATION_RPCS.micrositeEditor)).toBe(0);

    // Session scope lands. The control becomes pressable in place, and one press
    // issues exactly one call.
    await act(async () => { resolveMemberships(membershipsFor("org-1")); });
    expect(screen.getByText(/Use the directory to find partner organizations/)).toBeVisible();
    await submitWhenReady(await screen.findByRole("button", { name: SHOW_DIRECTORY }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "Mission badges" })).toBeVisible());
    expect(countOf(COORDINATION_RPCS.extensions)).toBe(1);

    // A new actor prop re-runs discovery: the scoped actor object is replaced twice
    // more and the whole read-only snapshot reloads for the resolved chapter — the
    // microsite-editor read is the proof it took effect, since it is only issued
    // once a chapter is known. Same organization, same user: the same projection,
    // so the one-request-per-visit latch must hold and the control must not return.
    rerender(<OrganizationCoordinationView actor={{ ...VIEW_ACTOR, chapterId: "wor" }} client={client} />);
    await waitFor(() => expect(countOf(COORDINATION_RPCS.micrositeEditor)).toBe(1));
    expect(screen.queryByRole("button", { name: SHOW_DIRECTORY })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Mission badges" })).toBeVisible();
    expect(countOf(COORDINATION_RPCS.extensions)).toBe(1);
  });

  it("drops a deferred directory response whose organization changed while it was in flight", async () => {
    // The latch's guard used to be "still mounted", and a scope change does not
    // unmount this desk. A get_organization_coordination_extensions call issued
    // for org-1 therefore resolved after the actor prop had already become org-2
    // and wrote org-1's directory rows onto org-2's desk, then latched them there
    // so org-2 was never offered its own request. The run identity is the fix.
    //
    // That identity is also established during render rather than in the reset
    // effect, so the comparison is synchronous with the scope change it guards.
    // Phase 2 below drives the switch and the stale answer as close together as
    // this harness can put them. It is an invariant pin, not a reproduction: React
    // flushes the new scope's passive effects ahead of the awaited promise's
    // continuation in every sequence available here, so phase 2 is also green
    // against an effect-maintained guard. Both phases do fail if the guard is
    // removed, which is what they are here to prevent.
    const pending = [];
    let organizationId = "org-1";
    const calls = [];
    const client = {
      rpc: vi.fn(async (name) => {
        calls.push(name);
        // Discovery confirms whatever organization the prop currently names, so the
        // prop is still the only scope this test moves — and every press below is
        // made against an authoritative scope, which is the only state the deferred
        // request is offered in at all.
        if (name === "get_my_chapter_memberships") return membershipsFor(organizationId);
        if (name === COORDINATION_RPCS.snapshot) return { data: { ...snapshot, organizationId }, error: null };
        if (name === COORDINATION_RPCS.messagesPage) return { data: { messages: [], nextCursor: null }, error: null };
        if (name === COORDINATION_RPCS.extensions) {
          let release;
          const held = new Promise((resolve) => { release = resolve; });
          pending.push({ held, release });
          return held;
        }
        return { data: [], error: null };
      }),
    };
    // The answer the superseded run would have written, tagged with the scope it
    // was actually issued for.
    const answerFor = (org) => ({
      data: {
        state: "ready",
        organizationId: org,
        badges: [{ missionId: "mission-1", alias: "Member A", badge: "bronze" }],
        directory: [{ organizationId: "org-9", displayName: "Harbor Network", contactMode: "coordinator_routed" }],
      },
      error: null,
    });
    const countOf = (name) => calls.filter((call) => call === name).length;
    const deskFor = (org) => <OrganizationCoordinationView actor={{ ...VIEW_ACTOR, organizationId: org }} client={client} />;
    const idlePanel = () => container.querySelector("[data-coordination-extensions='idle']");
    const { container, rerender } = render(deskFor("org-1"));
    await submitWhenReady(await screen.findByRole("button", { name: SHOW_DIRECTORY }));
    await waitFor(() => expect(countOf(COORDINATION_RPCS.extensions)).toBe(1));

    // Phase 1 — the loose window. The operator switches organizations while that
    // call is still open and the answer lands turns later. Same client, so the
    // adapter is untouched: only the scope moved.
    organizationId = "org-2";
    rerender(deskFor("org-2"));
    await waitForOperable(await screen.findByRole("button", { name: SHOW_DIRECTORY }));
    await waitFor(() => expect(idlePanel()).toBeTruthy());

    await act(async () => {
      pending[0].release(answerFor("org-1"));
      await pending[0].held;
    });

    // org-1's rows never reach org-2's desk, and org-2 still owns its own request:
    // the latch the stale answer would have closed was not org-1's to close.
    expect(screen.queryByRole("heading", { name: "Mission badges" })).not.toBeInTheDocument();
    expect(screen.queryByText("Harbor Network")).not.toBeInTheDocument();
    expect(idlePanel()).toBeTruthy();
    expect(screen.getByRole("button", { name: SHOW_DIRECTORY })).toBeVisible();
    // And no second writing RPC was issued behind the operator's back.
    expect(countOf(COORDINATION_RPCS.extensions)).toBe(1);

    // Phase 2 — the tight turn. org-2's own press is honoured, and then the switch
    // to org-3 and org-2's answer are put in the same turn: the org-3 render is
    // committed and the held RPC is released on the very next statement, so the
    // response resolves in the microtask immediately behind that commit.
    await submitWhenReady(await screen.findByRole("button", { name: SHOW_DIRECTORY }));
    await waitFor(() => expect(countOf(COORDINATION_RPCS.extensions)).toBe(2));
    organizationId = "org-3";
    // flushSync commits the org-3 render immediately but leaves its passive effects
    // queued, so releasing the held RPC on the next line puts org-2's answer in the
    // microtask right after that commit — before any effect for org-3 has run. This
    // is the window a macrotask guard cannot close.
    flushSync(() => { rerender(deskFor("org-3")); });
    pending[1].release(answerFor("org-2"));
    await act(async () => { await pending[1].held; });

    expect(screen.queryByRole("heading", { name: "Mission badges" })).not.toBeInTheDocument();
    expect(screen.queryByText("Harbor Network")).not.toBeInTheDocument();
    await waitFor(() => expect(idlePanel()).toBeTruthy());
    expect(screen.getByRole("button", { name: SHOW_DIRECTORY })).toBeVisible();
    expect(countOf(COORDINATION_RPCS.extensions)).toBe(2);

    // org-3's own press is honoured and is the only one the latch now holds.
    await submitWhenReady(await screen.findByRole("button", { name: SHOW_DIRECTORY }));
    await waitFor(() => expect(countOf(COORDINATION_RPCS.extensions)).toBe(3));
  });

  it("evaluates the deferred-response guard synchronously with the scope change, not one effect later", async () => {
    // The desk's DOM cannot show a superseded write at all: the reset effect for the
    // new scope lands right behind it and clears it, so the leak would be a flash
    // rather than a residue. What IS observable is every value the hook returned,
    // render by render, which is what this probe records from the render phase. The
    // assertion is the invariant the guard owes: no answer issued for org-1's scope
    // is ever rendered into org-2's projection, not even for the one render a reset
    // would have overwritten a tick later. The guard is evaluated synchronously in
    // the source so the invariant does not depend on effect-versus-microtask
    // ordering; this test cannot distinguish the two orderings, but it does fail if
    // the guard goes away.
    const seen = [];
    let api = null;
    function DirectoryProbe({ adapter, actor }) {
      const hook = useCoordinationDirectoryExtensions(adapter, actor);
      // Recorded in the render phase on purpose: an effect would only see the value
      // that survived, and the defect is about the one that did not.
      seen.push(hook.extensions);
      api = hook;
      return null;
    }

    let release;
    const held = new Promise((resolve) => { release = resolve; });
    const adapter = { loadDirectoryExtensions: vi.fn(() => held) };
    // Both authoritative: this test is about the response guard, not the scope gate.
    const orgOne = buildCoordinationActor({ ...VIEW_ACTOR, sessionScope: "resolved" });
    const orgTwo = buildCoordinationActor({ ...VIEW_ACTOR, organizationId: "org-2", sessionScope: "resolved" });
    expect(coordinationExtensionsScope(orgOne)).not.toBe(coordinationExtensionsScope(orgTwo));

    const { rerender } = render(<DirectoryProbe adapter={adapter} actor={orgOne} />);
    await act(async () => { api.loadExtensions(); });
    expect(adapter.loadDirectoryExtensions).toHaveBeenCalledTimes(1);
    expect(seen.at(-1).state).toBe("loading");

    // flushSync commits the org-2 render but leaves its passive effects queued, so
    // the release on the next line lands in the microtask immediately after that
    // commit — the window an effect-maintained guard is still one turn behind in.
    flushSync(() => { rerender(<DirectoryProbe adapter={adapter} actor={orgTwo} />); });
    release({
      ...EMPTY_COORDINATION_EXTENSIONS,
      state: "ready",
      organizationId: "org-1",
      badges: [{ missionId: "mission-1", alias: "Member A", badge: "bronze" }],
    });
    await act(async () => { await held; });

    // org-1's answer was never rendered onto org-2's projection, not even for the
    // render that a reset effect would have overwritten a tick later.
    expect(seen.filter((value) => value.state === "ready")).toHaveLength(0);
    expect(seen.some((value) => (value.badges || []).length > 0)).toBe(false);
    expect(seen.at(-1)).toEqual({ ...EMPTY_COORDINATION_EXTENSIONS });
    // And org-2's own request is still open to it: the stale answer closed no latch.
    await act(async () => { api.loadExtensions(); });
    expect(adapter.loadDirectoryExtensions).toHaveBeenCalledTimes(2);
  });

  it("returns the idle projection on the very first render under a new tenant scope", async () => {
    // The reset used to live in a passive effect, so a projection that had already
    // RESOLVED for org-1 was still in state when the actor became org-2: React
    // rendered and committed org-1's directory, invitations, badges and activity
    // under org-2's actor for at least one render — another tenant's data on screen
    // — and that render also reported state "ready", which suppressed org-2's own
    // request control. The stored projection now carries the scope it was loaded
    // for and the returned value is derived from it during render, so there is no
    // window to be one render behind in. This probe records the value render by
    // render, which is the only place the defect was ever observable.
    const seen = [];
    let api = null;
    function DirectoryProbe({ adapter, actor }) {
      const hook = useCoordinationDirectoryExtensions(adapter, actor);
      seen.push({ scope: coordinationExtensionsScope(actor), value: hook.extensions });
      api = hook;
      return null;
    }
    const loaded = {
      ...EMPTY_COORDINATION_EXTENSIONS,
      state: "ready",
      organizationId: "org-1",
      badges: [{ missionId: "mission-1", alias: "Member A", badge: "bronze" }],
      invitations: [{ recordId: "coalition-1", title: "Regional coalition" }],
    };
    const adapter = { loadDirectoryExtensions: vi.fn(async () => loaded) };
    const orgOne = buildCoordinationActor({ ...VIEW_ACTOR, sessionScope: "resolved" });
    const orgTwo = buildCoordinationActor({ ...VIEW_ACTOR, organizationId: "org-2", sessionScope: "resolved" });

    const { rerender } = render(<DirectoryProbe adapter={adapter} actor={orgOne} />);
    await act(async () => { await api.loadExtensions(); });
    expect(adapter.loadDirectoryExtensions).toHaveBeenCalledTimes(1);
    expect(seen.at(-1).value.state).toBe("ready");
    expect(seen.at(-1).value.badges).toHaveLength(1);

    const firstUnderOrgTwo = seen.length;
    rerender(<DirectoryProbe adapter={adapter} actor={orgTwo} />);
    // The FIRST render under org-2 — before any effect of that render has run.
    expect(seen[firstUnderOrgTwo].scope).toBe(coordinationExtensionsScope(orgTwo));
    expect(seen[firstUnderOrgTwo].value).toEqual({ ...EMPTY_COORDINATION_EXTENSIONS });
    // And every render under org-2 after it: org-1's rows never appear once, and
    // no render claims "ready", which is what re-offers org-2 its own request.
    for (const entry of seen.slice(firstUnderOrgTwo)) {
      expect(entry.scope).toBe(coordinationExtensionsScope(orgTwo));
      expect(entry.value.state).toBe("idle");
      expect(entry.value.badges).toHaveLength(0);
      expect(entry.value.invitations).toHaveLength(0);
    }
    // org-2's own request is open to it: nothing was latched on its behalf.
    await act(async () => { await api.loadExtensions(); });
    expect(adapter.loadDirectoryExtensions).toHaveBeenCalledTimes(2);
  });

  it("tells staff a coalition vote governs draft campaign work", () => {
    // A coalition_work_item card suppresses Activate and Complete on purpose
    // (record.kind === "coalition_work_item"), which used to leave the action
    // row empty with nothing said: staff read a draft campaign work item as
    // stalled or as a missing permission. The card now carries the reason, and
    // it must carry it on its own — the panel that explains the vote mounts
    // only when the organization already has an active or paused campaign.
    const records = [
      { id: "coalition-1", kind: "coalition", title: "Statewide coalition", status: "active", visibility: "participants", organizationId: "org-1" },
      { id: "campaign-1", parentId: "coalition-1", kind: "coalition_campaign", title: "Joint campaign", status: "active", visibility: "participants", organizationId: "org-1" },
      { id: "work-draft", parentId: "campaign-1", kind: "coalition_work_item", title: "Draft field action", status: "draft", visibility: "participants", organizationId: "org-1" },
      { id: "work-paused", parentId: "campaign-1", kind: "coalition_work_item", title: "Paused field action", status: "paused", visibility: "participants", organizationId: "org-1" },
      { id: "work-active", parentId: "campaign-1", kind: "coalition_work_item", title: "Active field action", status: "active", visibility: "participants", organizationId: "org-1" },
    ];
    render(<OrganizationCoordinationDesk actor={staff} model={{ ...snapshot, records, leaderboards: [] }} status="ready" />);
    fireEvent.click(screen.getByRole("tab", { name: "Coalitions" }));
    const panel = within(screen.getByRole("tabpanel"));
    const cardFor = (title) => panel.getByRole("heading", { level: 3, name: title }).closest("article");
    const explanation = /approval decision governs this campaign work/i;

    for (const title of ["Draft field action", "Paused field action"]) {
      const card = within(cardFor(title));
      expect(card.queryByRole("button", { name: "Activate" }), title).not.toBeInTheDocument();
      expect(card.queryByRole("button", { name: "Publish" }), title).not.toBeInTheDocument();
      expect(card.queryByRole("button", { name: "Complete" }), title).not.toBeInTheDocument();
      // and the card names where the decision is taken, not the form's fields.
      expect(card.getByText(explanation), title).toBeVisible();
    }
    // An active work item keeps the same rule: still no unilateral control.
    const activeCard = within(cardFor("Active field action"));
    expect(activeCard.queryByRole("button", { name: "Complete" })).not.toBeInTheDocument();
    // The campaign card of the same tab still offers its own staff control, so
    // the suppression above is the coalition-vote rule and not a dead action row.
    expect(within(cardFor("Joint campaign")).getByRole("button", { name: "Complete" })).toBeInTheDocument();
    // and the decision path the copy names is the one this tab mounts.
    expect(panel.getByRole("heading", { name: "Open an approval decision" })).toBeVisible();
  });

  it("keeps partner-owned transition controls hidden as a client-only honesty boundary", () => {
    // Coalition membership makes a partner org's coalition and coalition_campaign
    // readable to this org's staff (private.organization_coordination_can_read),
    // but this client-side guard is not the server authorization boundary. The
    // missing transition RPC ownership predicate is tracked by the separate SEC
    // record and its hosted-window repair; until then, the UI must stay honest.
    const partnerOwnedCoalition = { id: "coalition-a", kind: "coalition", title: "Partner coalition", status: "active", visibility: "participants", organizationId: "org-2" };
    const partnerOwnedCampaign = { id: "campaign-a", kind: "coalition_campaign", parentId: "coalition-a", title: "Partner campaign draft", status: "draft", visibility: "participants", organizationId: "org-2" };
    const ownCoalition = { id: "coalition-b", kind: "coalition", title: "Own coalition", status: "active", visibility: "participants", organizationId: "org-1" };
    const model = { ...snapshot, records: [partnerOwnedCoalition, partnerOwnedCampaign, ownCoalition] };
    render(<OrganizationCoordinationDesk actor={staff} model={model} status="ready" />);
    fireEvent.click(screen.getByRole("tab", { name: "Coalitions" }));
    const panel = within(screen.getByRole("tabpanel"));
    const partnerCoalitionCard = panel.getByRole("heading", { level: 3, name: "Partner coalition" }).closest("article");
    const partnerCampaignCard = panel.getByRole("heading", { level: 3, name: "Partner campaign draft" }).closest("article");
    const ownCard = panel.getByRole("heading", { level: 3, name: "Own coalition" }).closest("article");
    expect(within(partnerCoalitionCard).queryByRole("button", { name: "Complete" })).not.toBeInTheDocument();
    expect(within(partnerCampaignCard).queryByRole("button", { name: "Activate" })).not.toBeInTheDocument();
    expect(within(ownCard).getByRole("button", { name: "Complete" })).toBeInTheDocument();
    // invite_organization_coordination_participant requires owner/approver on the
    // coalition, so the Invite picker lists only this org's own coalitions.
    const inviteSelect = within(panel.getByRole("heading", { name: "Invite an organization" }).closest("section")).getByRole("combobox", { name: "Coalition" });
    expect(within(inviteSelect).queryByRole("option", { name: "Partner coalition" })).not.toBeInTheDocument();
    expect(within(inviteSelect).getByRole("option", { name: "Own coalition" })).toBeInTheDocument();
  });

  it("hides Invite an organization when only a partner-owned coalition is readable", () => {
    const partnerOwnedCoalition = { id: "coalition-a", kind: "coalition", title: "Partner coalition", status: "active", visibility: "participants", organizationId: "org-2" };
    render(<OrganizationCoordinationDesk actor={staff} model={{ ...snapshot, records: [partnerOwnedCoalition] }} status="ready" />);
    fireEvent.click(screen.getByRole("tab", { name: "Coalitions" }));
    const panel = within(screen.getByRole("tabpanel"));
    expect(panel.getByRole("heading", { level: 3, name: "Partner coalition" })).toBeInTheDocument();
    expect(panel.queryByRole("heading", { name: "Invite an organization" })).not.toBeInTheDocument();
  });

  it("offers Join only while a joinable record is active or invited", () => {
    // join_organization_coordination_record selects `where r.status in
    // ('active', 'invited')` and refuses every other status with "coordination
    // record unavailable" — a completed/closed/draft record must not offer Join.
    const records = [
      { id: "mission-draft", kind: "mission", title: "Draft drive", status: "draft", visibility: "members", organizationId: "org-1" },
      { id: "mission-active", kind: "mission", title: "Active drive", status: "active", visibility: "members", organizationId: "org-1" },
      { id: "mission-completed", kind: "mission", title: "Completed drive", status: "completed", visibility: "members", organizationId: "org-1" },
      { id: "mission-closed", kind: "mission", title: "Closed drive", status: "closed", visibility: "members", organizationId: "org-1" },
    ];
    render(<OrganizationCoordinationDesk actor={member} model={{ ...snapshot, records, leaderboards: [] }} status="ready" />);
    const cardFor = (title) => screen.getByRole("heading", { level: 3, name: title }).closest("article");
    expect(within(cardFor("Draft drive")).queryByRole("button", { name: "Join" })).not.toBeInTheDocument();
    expect(within(cardFor("Active drive")).getByRole("button", { name: "Join" })).toBeInTheDocument();
    expect(within(cardFor("Completed drive")).queryByRole("button", { name: "Join" })).not.toBeInTheDocument();
    expect(within(cardFor("Closed drive")).queryByRole("button", { name: "Join" })).not.toBeInTheDocument();
  });

  it("offers a network parent only while the link is active and its capability is granted", () => {
    // validate_organization_coordination_record_shape refuses a network child
    // whose parent link is not 'active' ("network work requires an active
    // network link"), and then refuses it again with 42501 unless the two
    // organizations hold the capability the kind needs — 'message' for a
    // conversation, 'resource_request' for a request. Both refusals land after
    // the operator has filled the whole form in, so neither parent is offered.
    const link = (id, title, status) => ({ id, kind: "network_link", title, status, visibility: "participants", organizationId: "org-1", partnerOrganizationId: "org-2" });
    const records = [
      link("link-message", "Message link", "active"),
      link("link-request", "Request link", "active"),
      link("link-revoked", "Revoked link", "active"),
      link("link-pending", "Pending link", "requested"),
    ];
    const extensions = readyExtensions({
      permissions: [
        { id: "grant-1", networkRecordId: "link-message", capability: "message", status: "active" },
        { id: "grant-2", networkRecordId: "link-request", capability: "resource_request", status: "active" },
        { id: "grant-3", networkRecordId: "link-revoked", capability: "message", status: "revoked" },
        { id: "grant-4", networkRecordId: "link-pending", capability: "message", status: "active" },
      ],
    });
    const model = { ...snapshot, records, leaderboards: [] };
    const creator = () => within(screen.getByLabelText("Create coordination work"));
    const parentOptions = () => within(creator().getByLabelText("Parent workspace")).getAllByRole("option").map((option) => option.textContent);
    const { rerender } = render(<OrganizationCoordinationDesk actor={staff} model={model} extensions={extensions} status="ready" />);
    fireEvent.click(screen.getByRole("tab", { name: "Network" }));

    fireEvent.change(creator().getByLabelText("Workflow"), { target: { value: "network_conversation" } });
    expect(parentOptions()).toEqual(["Choose a parent", "Message link"]);
    fireEvent.change(creator().getByLabelText("Parent workspace"), { target: { value: "link-message" } });
    // Changing the workflow strands that choice: the request kind needs its own
    // grant, so the conversation's parent is neither offered nor carried over.
    fireEvent.change(creator().getByLabelText("Workflow"), { target: { value: "network_request" } });
    expect(parentOptions()).toEqual(["Choose a parent", "Request link"]);
    expect(creator().getByLabelText("Parent workspace")).toHaveValue("");

    // Grants arrive only with the deferred projection, so an idle load is
    // unknown, not "no grants": every ACTIVE link stays offered, and the status
    // half of the guard — which the mount snapshot does answer — still holds.
    rerender(<OrganizationCoordinationDesk actor={staff} model={model} status="ready" />);
    fireEvent.change(creator().getByLabelText("Workflow"), { target: { value: "network_conversation" } });
    expect(parentOptions()).toEqual(["Choose a parent", "Message link", "Request link", "Revoked link"]);

    // A known answer with no eligible link says so instead of an empty required
    // select, in the reader's language.
    rerender(<OrganizationCoordinationDesk actor={staff} model={model} extensions={readyExtensions({ permissions: [] })} status="ready" />);
    fireEvent.change(creator().getByLabelText("Workflow"), { target: { value: "network_conversation" } });
    expect(creator().queryByLabelText("Parent workspace")).not.toBeInTheDocument();
    expect(creator().getByText(translate("en", "coordination.creatorNoNetworkParent"))).toBeVisible();
    expect(translate("es", "coordination.creatorNoNetworkParent")).not.toBe(translate("en", "coordination.creatorNoNetworkParent"));
  });

  it("renders an honest zero-organization state", () => {
    render(<OrganizationCoordinationDesk actor={{}} model={null} status="empty" />);
    expect(screen.getByRole("heading", { name: "No organization yet" })).toBeVisible();
    expect(screen.getByText(/starts empty/i)).toBeVisible();
  });

  it("keeps staff-only areas out of the member surface and exposes mission participation", () => {
    const onJoin = vi.fn();
    render(<OrganizationCoordinationDesk actor={member} model={snapshot} status="ready" onJoin={onJoin} />);
    expect(screen.queryByRole("tab", { name: "Coalitions" })).not.toBeInTheDocument();
    expect(screen.queryByText("Create backed coordination work")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Join" }));
    expect(onJoin).toHaveBeenCalledWith(expect.objectContaining({ id: "mission-1" }));
    // Mission participation is shown; a ranking of participants is not.
    expect(screen.queryByText("Member A13F")).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /leaderboard/i })).toBeNull();
  });

  // Union Ground has no mission
  // leaderboards. It has no points economy, and ranking workers by activity
  // would show management who the most active organizers are. The inert
  // snapshot RPC may still return per-mission rows; the client drops them and
  // no hat, tab or language renders a ranking.
  describe("no mission leaderboards", () => {
    const missionRows = (missionIndex, count) => Array.from({ length: count }, (_, index) => ({
      alias: `M${missionIndex}-${String(index + 1).padStart(3, "0")}`,
      points: 1000 - index,
      status: "active",
    }));
    const boards = Array.from({ length: 15 }, (_, index) => ({
      missionId: `mission-${index + 1}`,
      title: `Mission ${index + 1}`,
      status: index < 10 ? "active" : "completed",
      participantCount: index === 0 ? 340 : 12,
      rows: missionRows(index + 1, index === 0 ? 100 : 12),
    }));
    const model = { ...snapshot, leaderboards: boards };

    it.each([["staff", staff], ["member", member]])("renders no ranking on the Missions tab for a %s hat", (_label, actor) => {
      for (const lang of ["en", "es"]) {
        const { unmount } = render(<LanguageProvider lang={lang}><OrganizationCoordinationDesk actor={actor} model={model} status="ready" /></LanguageProvider>);
        expect(screen.getByText(lang === "es" ? "1 registro" : "1 record")).toBeVisible();
        expect(screen.queryByRole("region", { name: /Mission leaderboards|Clasificaciones de las misiones/ })).toBeNull();
        expect(screen.queryAllByRole("heading").filter((heading) => /leaderboard|Clasificaci[oó]n/i.test(heading.textContent))).toEqual([]);
        expect(screen.queryByRole("columnheader", { name: /Points|Puntos|Participant|Participante/ })).toBeNull();
        expect(screen.queryByText(/Completed missions|Misiones terminadas/)).toBeNull();
        expect(screen.queryByText("M1-001")).not.toBeInTheDocument();
        expect(document.querySelector(".coord-board, .coord-leaderboards, details.coord-board")).toBeNull();
        unmount();
      }
    });

    it("drops the projection's points rows from the client model", () => {
      const normalized = normalizeCoordinationSnapshot(model, staff);
      expect(normalized.state).toBe("ready");
      expect(normalized).not.toHaveProperty("leaderboards");
      expect(JSON.stringify(normalized)).not.toContain("M1-001");
      expect(EMPTY_COORDINATION_SNAPSHOT).not.toHaveProperty("leaderboards");
    });

    it("ships no leaderboard component, styles or copy", () => {
      expect(existsSync(resolve(process.cwd(), "src/features/coordination/ui/MissionLeaderboards.jsx"))).toBe(false);
      const desk = readFileSync(resolve(process.cwd(), "src/features/coordination/ui/OrganizationCoordinationDesk.jsx"), "utf8");
      expect(desk).not.toMatch(/MissionLeaderboards|leaderboards/);
      const css = readFileSync(resolve(process.cwd(), "src/features/coordination/ui/organizationCoordination.css"), "utf8");
      expect(css).not.toMatch(/coord-leaderboards|coord-board\b/);
      for (const lang of ["en", "es"]) {
        expect(Object.keys(catalogue[lang]).filter((key) => /leaderboard/i.test(key)), lang).toEqual([]);
      }
    });
  });

  it("keeps a member hat on the coordination desk from the /m/network alias", async () => {
    const priorUrl = window.location.href;
    window.history.replaceState({}, "", "/m/network?demo=1");
    function MemberDesk() {
      const [location, setLocation] = useState(() => window.location.href);
      return <WorkspacePages view="coordination" hat="member" location={location} navigate={(nextView, path, _, options = {}) => {
        expect(nextView).toBe("coordination");
        window.history[options.replace ? "replaceState" : "pushState"]({}, "", path);
        setLocation(window.location.href);
      }}>
        <OrganizationCoordinationDesk actor={member} model={snapshot} status="ready" />
      </WorkspacePages>;
    }
    try {
      render(<MemberDesk />);
      await waitFor(() => expect(window.location.pathname).toBe("/m/network"));
      expect(window.location.search).toBe("?demo=1");
      expect(screen.getByText(/· Worker view$/)).toBeVisible();
      expect(screen.getByRole("tab", { name: "Network" })).toHaveAttribute("aria-selected", "true");
      expect(screen.queryByRole("tab", { name: "Coalitions" })).not.toBeInTheDocument();
    } finally { window.history.replaceState({}, "", priorUrl); }
  });

  it("keeps one page heading when a focused coordination tab has no records", () => {
    const priorUrl = window.location.href;
    window.history.replaceState({}, "", "/m/coordination/missions");
    try {
      render(<WorkspacePages view="coordination" location="/m/coordination/missions" navigate={() => {}}>
        <OrganizationCoordinationDesk actor={staff} model={{ ...snapshot, records: [], leaderboards: [] }} status="ready" />
      </WorkspacePages>);
      expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
      expect(screen.getByRole("heading", { name: "Nothing in Missions yet", level: 2 })).toBeVisible();
    } finally { window.history.replaceState({}, "", priorUrl); }
  });

  it("exposes all explicit loading, recovery, security, and empty states", () => {
    const onRetry = vi.fn();
    const { rerender } = render(<OrganizationCoordinationDesk actor={staff} model={null} status="loading" />);
    const heading = screen.getByRole("heading", { level: 1, name: "Coordination and network" });
    const expectPageHeading = () => expect(screen.getAllByRole("heading", { level: 1 })).toEqual([heading]);
    expectPageHeading();
    expect(screen.getByRole("status")).toHaveTextContent("Loading organization coordination");
    rerender(<OrganizationCoordinationDesk actor={staff} model={null} status="error" onRetry={onRetry} />);
    expectPageHeading();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalledOnce();
    rerender(<OrganizationCoordinationDesk actor={staff} model={null} status="unavailable" />);
    expectPageHeading();
    expect(screen.getByRole("heading", { name: "Coordination is unavailable", level: 2 })).toBeVisible();
    rerender(<OrganizationCoordinationDesk actor={staff} model={null} status="mfa_required" />);
    expectPageHeading();
    expect(screen.getByRole("heading", { name: "Complete two-step sign-in", level: 2 })).toBeVisible();
    rerender(<OrganizationCoordinationDesk actor={staff} model={null} status="unauthorized" />);
    expectPageHeading();
    expect(screen.getByRole("heading", { name: "Coordination stays scoped", level: 2 })).toBeVisible();
    rerender(<OrganizationCoordinationDesk actor={staff} model={null} status="empty" />);
    expectPageHeading();
    expect(screen.getByRole("heading", { name: "No organization yet", level: 2 })).toBeVisible();
    rerender(<OrganizationCoordinationDesk actor={staff} model={{ state: "ready" }} status="ready" />);
    expectPageHeading();
    expect(screen.getByRole("heading", { name: "No organization yet", level: 2 })).toBeVisible();
    rerender(<OrganizationCoordinationDesk actor={staff} model={snapshot} status="ready" />);
    expectPageHeading();
  });

  it("speaks the whole desk header — loading line, eyebrow, title, intro and scope badge — in Spanish", () => {
    // Every string in the header block was an English literal on every
    // language, while the desk body around it was already translated
    // (UX-UG-WEB-COORDINATION-DESK-CHROME-ENGLISH-ONLY). The record's
    // verification line is "rendering the desk in Spanish shows no English
    // chrome literals", so each assertion below has an absence twin.
    const { rerender, unmount } = render(<LanguageProvider lang="es"><OrganizationCoordinationDesk actor={staff} model={null} status="loading" /></LanguageProvider>);
    const heading = screen.getByRole("heading", { level: 1, name: "Coordinación y red" });
    expect(screen.getByRole("status")).toHaveTextContent("Cargando la coordinación de la organización");
    rerender(<LanguageProvider lang="es"><OrganizationCoordinationDesk actor={staff} model={snapshot} status="ready" /></LanguageProvider>);
    expect(screen.getByText(/Coordina el trabajo colectivo/)).toBeVisible();
    expect(screen.getByRole("heading", { level: 1, name: "Coordinación y red" })).toBe(heading);
    expect(screen.getByText(/Las misiones, el trabajo con organizaciones aliadas/)).toBeVisible();
    // #12945 (U05-R2-5): the scope is part of the eyebrow line, not a pill.
    expect(screen.getByText("Coordina el trabajo colectivo · Controles del personal")).toBeVisible();
    expect(document.querySelector(".coord-scope")).toBeNull();
    expect(screen.queryByText("Coordination and network")).not.toBeInTheDocument();
    expect(screen.queryByText("Coordinate collective work")).not.toBeInTheDocument();
    expect(screen.queryByText(/share one authorized history/)).not.toBeInTheDocument();
    expect(screen.queryByText("Staff controls")).not.toBeInTheDocument();
    unmount();
    render(<LanguageProvider lang="es"><OrganizationCoordinationDesk actor={member} model={snapshot} status="ready" /></LanguageProvider>);
    expect(screen.getByRole("heading", { level: 1, name: "Coordinación y red" })).toBeVisible();
    expect(screen.getByText(/· Vista de trabajador$/)).toBeVisible();
    expect(screen.queryByText("Worker view")).not.toBeInTheDocument();
  });

  // #12945 (U01-R2-39): an override card names its window, and overrides read
  // in the order they apply.
  it("shows each coverage override's window and lists overrides earliest first", () => {
    const records = [
      { id: "override-late", kind: "coverage_override", title: "Late cover", status: "active", visibility: "staff",
        config: { startsAt: "2026-12-19T14:00:00Z", endsAt: "2026-12-19T22:00:00Z" } },
      { id: "override-soon", kind: "coverage_override", title: "Soon cover", status: "active", visibility: "staff",
        config: { startsAt: "2026-12-12T14:00:00Z", endsAt: "2026-12-12T22:00:00Z" } },
    ];
    const model = { ...snapshot, records, directory: [], resources: [], micrositeEditor: { state: "missing" } };
    render(<OrganizationCoordinationDesk actor={chapterStaff} model={model} status="ready" />);
    fireEvent.click(screen.getByRole("tab", { name: "Campaign" }));
    const titles = within(screen.getByRole("tabpanel")).getAllByRole("heading", { level: 3 }).map((heading) => heading.textContent);
    expect(titles.indexOf("Soon cover")).toBeLessThan(titles.indexOf("Late cover"));
    const windows = [...document.querySelectorAll(".coord-card__window")].map((line) => line.textContent);
    expect(windows).toHaveLength(2);
    expect(windows[0]).toMatch(/^Dec 12, 2026, \d{1,2}:\d{2}\s?[AP]M [A-Z]{2,5} – Dec 12, 2026, \d{1,2}:\d{2}\s?[AP]M [A-Z]{2,5}$/);
  });

  it("keeps the desk header out of hard-coded English", () => {
    // OrganizationCoordinationDesk.jsx is not in tests/i18n-coverage.test.jsx's
    // TRANSLATED_VIEWS, so nothing else in the repository stops the five header
    // strings from being written back as literals. Comments are stripped first,
    // the way that file does it, so a comment naming a retired literal is not
    // mistaken for one.
    const source = readFileSync(resolve(process.cwd(), "src/features/coordination/ui/OrganizationCoordinationDesk.jsx"), "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
    for (const literal of [
      "Loading organization coordination",
      "Coordination and network",
      "Coordinate collective work",
      "share one authorized history",
      "Staff controls",
      "Worker view",
    ]) {
      expect(source, literal).not.toContain(literal);
    }
  });

  // UX-UG-COORDINATION-DESK-BODY-ENGLISH-ONLY-20260920: below the Spanish
  // header the tabs, kind badges, card actions, creator and composers, record
  // count, empty-tab copy, paging, leaderboard and whole-page states were all
  // English literals. The workflow panels are a separate surface and are not
  // read here.
  describe("the desk body in Spanish", () => {
    const FORBIDDEN = [
      /\bMissions\b/, /\bNetwork\b/, /\bCampaign\b/, /\bJoin\b/, /\bActivate\b/, /\bComplete\b/,
      /Nothing in Missions yet/, /\brecords\b/, /Load older work/, /Coordination areas/, /Try again/,
      /Create backed coordination work/, /Send a participant message/, /Record outreach/, /leaderboard/,
    ];
    const esRecords = [
      { id: "mission-1", kind: "mission", title: "Misión compartida", status: "active", visibility: "members", organizationId: "org-1" },
      { id: "objective-1", parentId: "mission-1", kind: "mission_objective", title: "Meta", status: "draft", visibility: "members", organizationId: "org-1" },
      { id: "link-1", kind: "network_link", title: "Enlace", status: "active", visibility: "participants", organizationId: "org-1" },
      { id: "invite-1", kind: "network_link", title: "Invitación", status: "requested", visibility: "participants", organizationId: "org-2", partnerOrganizationId: "org-1" },
      { id: "conversation-1", parentId: "link-1", kind: "network_conversation", title: "Charla", status: "active", visibility: "participants" },
      { id: "export-1", kind: "network_export_schedule", title: "Exportación", status: "active", visibility: "staff", organizationId: "org-1" },
      { id: "page-1", kind: "microsite_page", title: "Página", status: "draft", visibility: "staff", organizationId: "org-1" },
      { id: "mobilize-1", kind: "mobilization_campaign", title: "Movilización", status: "paused", visibility: "staff", organizationId: "org-1" },
    ];
    const esModel = { ...snapshot, records: esRecords, leaderboards: [{ missionId: "mission-1", title: "Misión compartida", rows: [{ alias: "Miembro A13F", points: 20, status: "active" }] }], directory: [], resources: [], micrositeEditor: { state: "missing" }, nextRecordsCursor: { updatedAt: "2026-08-01", id: "mission-1" } };
    const deskText = () => [
      ...document.querySelectorAll(".coord-tabs, .coord-section-head, .coord-card, .coord-aside, .coord-form--compact, .coord-table-card, .coord-page-actions, .coord-state-copy"),
    ].map((node) => node.textContent).join(" | ");

    it("renders tabs, cards, creator, composers, count and paging in Spanish on every tab, and no leaderboard", () => {
      render(<LanguageProvider lang="es"><OrganizationCoordinationDesk actor={chapterStaff} model={esModel} status="ready" onLoadMore={vi.fn()} onOutreach={vi.fn(async () => true)} onMessage={vi.fn(async () => true)} /></LanguageProvider>);
      expect(screen.getByRole("tablist", { name: "Áreas de coordinación" })).toBeVisible();
      expect(screen.getByRole("complementary", { name: "Crear trabajo de coordinación" })).toBeVisible();
      // The creator is the side column that stays in view.
      expect(screen.getByRole("complementary", { name: "Crear trabajo de coordinación" })).toHaveClass("sticky-side-column");
      expect(screen.getByRole("complementary", { name: "Crear trabajo de coordinación" }).parentElement).toHaveAttribute("data-sticky-side-layout");
      expect(screen.getByText("2 registros")).toBeVisible();
      expect(screen.getByRole("button", { name: "Unirme" })).toBeVisible();
      expect(screen.getByRole("button", { name: "Cargar trabajo anterior" })).toBeVisible();
      // The model still carries a points row; no ranking renders in Spanish either.
      expect(screen.queryByRole("heading", { name: "Clasificación de Misión compartida" })).toBeNull();
      expect(screen.queryByRole("columnheader", { name: "Participante" })).toBeNull();
      expect(screen.queryByText("Miembro A13F")).not.toBeInTheDocument();
      expect(screen.getByText("Misión", { selector: ".coord-badge" })).toBeVisible();
      expect(screen.getByText("Activo", { selector: ".coord-status" })).toBeVisible();
      for (const [tab, check] of [
        ["Misiones", () => expect(screen.getByRole("button", { name: "Activar" })).toBeVisible()],
        ["Red", () => {
          expect(screen.getByRole("button", { name: "Aceptar" })).toBeVisible();
          expect(screen.getByRole("heading", { name: "Envía un mensaje a participantes" })).toBeVisible();
        }],
        ["Operaciones", () => expect(screen.getByRole("button", { name: "Ejecutar exportación" })).toBeVisible()],
        ["Campaña", () => expect(screen.getByRole("button", { name: "Publicar" })).toBeVisible()],
        ["Movilizar", () => {
          expect(screen.getByRole("heading", { name: "Registrar contacto" })).toBeVisible();
          expect(screen.getByRole("option", { name: "Seguimiento" })).toBeInTheDocument();
        }],
        ["Coaliciones", () => expect(screen.getByRole("heading", { name: "Todavía no hay contenido en Coaliciones", level: 2 })).toBeVisible()],
      ]) {
        fireEvent.click(screen.getByRole("tab", { name: tab }));
        check();
        expect(screen.getByRole("heading", { name: "Crea trabajo de coordinación registrado" })).toBeVisible();
        const text = deskText();
        for (const pattern of FORBIDDEN) expect(text, `${tab}: ${pattern}`).not.toMatch(pattern);
      }
      expect(screen.getByLabelText("Flujo de trabajo")).toBeVisible();
      expect(screen.getByText("Todavía no hay contenido en Coaliciones").closest(".coord-state-copy")).toHaveTextContent("Aquí se puede crear el primer registro.");
    });

    it("renders every whole-page state in Spanish, with a Spanish retry", () => {
      const onRetry = vi.fn();
      const esDesk = (props) => <LanguageProvider lang="es"><OrganizationCoordinationDesk actor={staff} model={null} {...props} /></LanguageProvider>;
      const { rerender } = render(esDesk({ status: "error", onRetry }));
      expect(screen.getByRole("heading", { name: "La coordinación no está disponible" })).toBeVisible();
      fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
      expect(onRetry).toHaveBeenCalledOnce();
      expect(deskText()).not.toMatch(/Try again|unavailable/);
      rerender(esDesk({ status: "unavailable" }));
      expect(screen.getByText("No se pudo cargar la información registrada de la organización.")).toBeVisible();
      rerender(esDesk({ status: "mfa_required" }));
      expect(screen.getByRole("heading", { name: "Completa el inicio de sesión en dos pasos" })).toBeVisible();
      expect(deskText()).not.toMatch(/two-step|security check/);
      rerender(esDesk({ status: "unauthorized" }));
      expect(screen.getByRole("heading", { name: "La coordinación tiene un alcance limitado" })).toBeVisible();
      expect(deskText()).not.toMatch(/stays scoped|current session/);
      rerender(esDesk({ status: "ready", model: { state: "ready" } }));
      expect(screen.getByRole("heading", { name: "Todavía no hay organización" })).toBeVisible();
      expect(deskText()).not.toMatch(/No organization yet|starts empty/);
    });

    it("keeps the English wording it rendered before the catalogue move", () => {
      render(<OrganizationCoordinationDesk actor={chapterStaff} model={esModel} status="ready" onLoadMore={vi.fn()} />);
      expect(screen.getByRole("tablist", { name: "Coordination areas" })).toBeVisible();
      expect(screen.getByRole("complementary", { name: "Create coordination work" })).toBeVisible();
      expect(screen.getByText("2 records")).toBeVisible();
      expect(screen.queryByRole("heading", { name: "Misión compartida leaderboard" })).toBeNull();
      expect(screen.getByText("Mission", { selector: ".coord-badge" })).toBeVisible();
      expect(screen.getByText("Active", { selector: ".coord-status" })).toBeVisible();
      expect(screen.getByRole("button", { name: "Load older work" })).toBeVisible();
      fireEvent.click(screen.getByRole("tab", { name: "Coalitions" }));
      expect(screen.getByRole("heading", { name: "Nothing in Coalitions yet", level: 2 })).toBeVisible();
      fireEvent.click(screen.getByRole("tab", { name: "Mobilize" }));
      expect(screen.getByRole("option", { name: "Follow up" })).toBeInTheDocument();
    });

    // BUG-UG-WEB-COORDINATION-STATUS-PILLS-OVERFLOW-CARDS-20261002:
    // in the two-up card grid the kind and status pills did not fit one line,
    // and the head did not wrap, so the kind pill folded inside itself and the
    // status pill ran past (or was clipped by) the card border on the network
    // and operations tabs.
    it("lets a card head wrap so each kind and status pill stays one line inside its card", () => {
      const unmountStyles = mountStylesheets("src/styles.css", "src/features/coordination/ui/organizationCoordination.css");
      try {
        render(<OrganizationCoordinationDesk actor={chapterStaff} model={esModel} status="ready" onLoadMore={vi.fn()} />);
        for (const tab of ["Missions", "Network", "Operations"]) {
          fireEvent.click(screen.getByRole("tab", { name: tab }));
          const heads = [...document.querySelectorAll(".coord-card__head")];
          expect(heads.length, tab).toBeGreaterThan(0);
          for (const head of heads) {
            expect(getComputedStyle(head).flexWrap, tab).toBe("wrap");
            const pills = [...head.querySelectorAll(":scope > .coord-badge, :scope > .coord-status")];
            expect(pills, tab).toHaveLength(2);
            for (const pill of pills) {
              expect(getComputedStyle(pill).whiteSpace).toBe("nowrap");
              expect(getComputedStyle(pill).maxWidth).toBe("100%");
            }
          }
        }
      } finally {
        unmountStyles();
      }
    });

    it("keeps the desk body out of hard-coded English", () => {
      const source = readFileSync(resolve(process.cwd(), "src/features/coordination/ui/OrganizationCoordinationDesk.jsx"), "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
      for (const literal of [
        "const LABELS", "Coordination is unavailable", "Complete two-step sign-in", "Coordination stays scoped",
        "No organization yet", "Coordination areas", "Create coordination work", "Create backed coordination work",
        "Load older work", " records<", "leaderboard<", "Send a participant message", "Record outreach",
        "Choose a parent", ">Join<", ">Complete<", ">Accept<", ">Decline<", "\"Try again\"", ">Try again<",
      ]) {
        expect(source, literal).not.toContain(literal);
      }
    });
  });

  // UX-UG-WEB-COORDINATION-WORKFLOW-PANELS-ENGLISH-ONLY-20260920: the working
  // body of every tab reads the catalogue, so a Spanish session sees no English
  // panel copy, and English copy may not come back as JSX literals.
  describe("the workflow panels in Spanish", () => {
    const admin = buildCoordinationActor({ ...staff, selectedHat: "admin", organizationRoles: ["admin"], chapterId: "wor" });
    const panelModel = {
      ...snapshot,
      records: [
        { id: "link-1", kind: "network_link", title: "Enlace", status: "active", visibility: "participants", organizationId: "org-1" },
        { id: "coalition-1", kind: "coalition", title: "Coalición norte", status: "active", visibility: "participants", organizationId: "org-1" },
        { id: "campaign-1", parentId: "coalition-1", kind: "coalition_campaign", title: "Campaña", status: "active", visibility: "participants", organizationId: "org-1" },
        { id: "plan-1", kind: "merger_plan", title: "Plan de fusión", status: "active", visibility: "staff", organizationId: "org-2", partnerOrganizationId: "org-1" },
      ],
      resources: [{ id: "resource-1", title: "Guía", kind: "share", status: "accepted", toOrganizationId: "org-2" }],
      messages: [{ id: "message-1", conversationId: "missing", body: "Hola", senderOrganizationId: "org-2", createdAt: "2026-08-01T12:00:00Z" }],
      nextMessagesCursor: { id: "message-1" },
      networkAccessEvents: [{ id: "event-1", action: null, outcome: "allowed", actorOrganizationId: "org-1", createdAt: "2026-08-01T12:00:00Z" }],
      coalitionDecisions: [{ id: "decision-1", title: "Decisión", status: "open", approvals: 1, requiredApprovals: 2, action: "authorize_work" }],
      exportRuns: [{ id: "run-1", format: "csv", status: "ready", rowCount: 4, deliveryMode: "internal_download" }],
      micrositeEditor: {
        state: "ready",
        chapterCode: "wor",
        profile: { titleEn: "Harborview", titleEs: "Harborview", bodyEn: "Hi", bodyEs: "Hola", published: false, updatedAt: "2026-08-01T12:00:00Z" },
        sections: [{ slug: "news", titleEn: "News" }],
        pages: [{ sectionSlug: "news", slug: "update", titleEn: "Update" }],
      },
    };
    const panelExtensions = readyExtensions({
      directory: [{ organizationId: "org-2", displayName: "Aliada", summary: "", contactMode: "disabled", parentOrganizationId: "org-9" }],
      permissions: ["resource_request", "resource_share"].map((capability) => ({ networkRecordId: "link-1", capability, status: "active" })),
      invitations: [{ recordId: "invite-1", title: "Invitación", kind: "coalition", role: "member" }],
      badges: [{ missionId: "mission-1", alias: "Miembro A", badge: "bronce" }],
      recentActivity: [{ recordId: "mission-1", createdAt: "2026-08-01", type: "joined", pointsDelta: 5 }, { recordId: "mission-1", createdAt: "2026-08-02", type: "noted" }],
      mergeJobs: [{ id: "job-1", status: "done", approvedMatchCount: 3 }],
      mobilizationProgress: [{ campaignId: "mob-1", title: "Marcha", reached: 5, committed: 3, attended: 2 }],
    });
    const renderTab = (tab, lang, model = panelModel, extensions = panelExtensions) => render(<LanguageProvider lang={lang}><CoordinationWorkflowPanels
      tab={tab}
      actor={admin}
      model={model}
      extensions={extensions}
      busy={false}
      pagingMessages={false}
      onShowDirectoryExtensions={() => {}}
      actions={{ onLoadMoreMessages: vi.fn(), onRecommendCoverage: vi.fn(async () => ({ state: "none" })) }}
    /></LanguageProvider>);

    // #12775 (U05-R2-11, U05-R2-14): the optional threshold showed a grey
    // "Majority" placeholder that read as a fixed value in a disabled box.
    it.each([
      ["en", "Approval threshold", "Leave blank for a majority."],
      ["es", "Umbral de aprobación", "Déjalo en blanco para usar la mayoría."],
    ])("says what a blank approval threshold means instead of a value-like placeholder (%s)", (lang, label, hint) => {
      renderTab("coalitions", lang, panelModel);
      const field = screen.getByLabelText(label, { selector: "input" });
      expect(field).not.toHaveAttribute("placeholder");
      expect(field).toBeEnabled();
      expect(field).toHaveAccessibleDescription(hint);
    });

    it.each([
      ["en", ["Open", "Approved", "Rejected", "Withdrawn", "Status unavailable"], ["Authorize work", "Pause work", "Complete work", "Authorize work", "Activity"], "1/2 approvals"],
      ["es", ["Abierta", "Aprobada", "Rechazada", "Retirada", "Estado no disponible"], ["Autorizar el trabajo", "Pausar el trabajo", "Completar el trabajo", "Autorizar el trabajo", "Actividad"], "1/2 aprobaciones"],
    ])("translates coalition decision status and action in %s", (lang, statuses, actions, approvals) => {
      const verbs = ["authorize_work", "pause_work", "complete_work", "authorize_work", "legacy_action"];
      const coalitionDecisions = ["open", "approved", "rejected", "withdrawn", "legacy_status"].map((status, i) => ({
        id: `decision-${i}`, title: `Decision fixture ${i}`, status, action: verbs[i], approvals: 1, requiredApprovals: 2,
      }));
      renderTab("coalitions", lang, { ...panelModel, coalitionDecisions });
      for (const [i, decision] of coalitionDecisions.entries()) {
        const row = within(screen.getByText(decision.title).closest("article"));
        // Record 12826 (U05-R2-9): the decision's status is a toned chip before its approvals.
        expect(row.getByText(statuses[i], { selector: ".sg-chip" })).toHaveClass(["sg-chip--info", "sg-chip--ok", "sg-chip--neutral", "sg-chip--neutral", "sg-chip--neutral"][i]);
        expect(row.getByText(statuses[i], { selector: ".sg-chip" }).parentElement).toHaveTextContent(`${statuses[i]} ${approvals} · ${actions[i]}`);
        expect(row.queryAllByRole("button")).toHaveLength(i === 0 ? 2 : 0);
      }
    });

    it("localizes every merge-job status in Spanish", () => {
      renderTab("operations", "es", {
        ...panelModel,
        records: [{ id: "plan-1", kind: "merger_plan", title: "Plan", status: "active", organizationId: "org-2", partnerOrganizationId: "org-1" }],
      }, readyExtensions({ mergeJobs: [
        { id: "job-1", status: "queued", approvedMatchCount: 3 },
        { id: "job-2", status: "running", approvedMatchCount: 4 },
        { id: "job-3", status: "completed", approvedMatchCount: 5 },
        { id: "job-4", status: "failed", approvedMatchCount: 0 },
      ] }));
      const panel = screen.getByRole("heading", { name: "Trabajos de correspondencia" }).closest("section");
      for (const label of ["En espera", "En curso", "Completado", "Fallido"]) expect(within(panel).getByText(label)).toBeVisible();
      for (const raw of ["queued", "running", "completed", "failed"]) expect(within(panel).queryByText(raw)).toBeNull();
    });

    // Panel titles, labels, options, placeholders and buttons named by the record.
    const ENGLISH = [
      "Organization directory", "No public summary", "Part of another organization", "Directory profile", "Display name", "Contact routing",
      "Routed through coordination", "Save profile", "Network permissions", "Grant permission", "Resource request", "Resource request or share",
      "Share authorized document", "Submit resource", "Resource inbox", "Open shared document", "Search messages",
      "Authorized conversation", "Load older messages", "Initiated here", "Invitations", "Invite an organization", "Send invitation",
      "Select a worker", "Add worker", "Open an approval decision", "Authorize work", "Approval threshold", "Leave blank for a majority.",
      "Coalition decisions", "approvals", "Approve Decisión", "Review an identity match", "Source worker ID", "Target worker ID",
      "Approve mapping", "Execute Plan de fusión", "Execute exact mapping plan", "Mapping jobs", "approved mappings", "Export runs",
      "rows", "Download export", "Current coverage", "Find available committee contact", "No committee member is covered at this time.",
      "Public campaign profile", "Section in the web address", "Publish page", "Public page attachments", "Administrative page takeover",
      "Audited reason", "Take over page", "Mission badges", "Recent mission activity", "points", "Recorded", "Mobilization progress",
      "reached", "attended",
    ];
    const pageText = (container) => [
      container.textContent,
      ...[...container.querySelectorAll("[placeholder]")].map((node) => node.getAttribute("placeholder")),
    ].join(" | ");

    // Every tab in turn, with the Chapter tab's coverage lookup answered.
    const renderAllTabs = async (lang) => {
      let text = "";
      for (const tab of ["missions", "network", "coalitions", "operations", "chapter", "mobilize"]) {
        const { container, unmount } = renderTab(tab, lang);
        if (tab === "chapter") {
          fireEvent.click(screen.getByRole("button", { name: translate(lang, "coordination.panel.findSteward") }));
          expect(await screen.findByText(translate(lang, "coordination.panel.coverageNone"))).toBeVisible();
        }
        text += pageText(container);
        unmount();
      }
      return text;
    };

    it("renders every tab's panel copy in Spanish and none of the English originals", async () => {
      const text = await renderAllTabs("es");
      for (const phrase of [
        "Directorio de organizaciones", "Parte de otra organización", "Nombre visible", "Enrutamiento de contacto",
        "Solicitud de recursos", "Compartir documento autorizado", "Conversación autorizada", "Cargar mensajes anteriores",
        "Invita a una organización", "Abre una decisión de aprobación", "Déjalo en blanco para usar la mayoría.", "1/2 aprobaciones", "Aprobar Decisión",
        "Revisa una coincidencia de identidad", "ID del trabajador de origen", "Ejecutar Plan de fusión", "3 correspondencias aprobadas",
        "4 filas", "Cobertura actual", "Apartado en la dirección web", "Publicar la página", "Toma administrativa de la página",
        "Motivo auditado", "Insignias de misiones", "5 puntos", "Registrado", "5 contactados · 3 comprometidos · 2 asistieron",
      ]) expect(text).toContain(phrase);
      for (const phrase of ENGLISH) expect(text).not.toContain(phrase);
      expect(text).not.toMatch(/coordination\.panel\./);
    });

    it("keeps the English render of the same panels", async () => {
      const text = await renderAllTabs("en");
      for (const phrase of ENGLISH) expect(text).toContain(phrase);
      expect(text).toContain("4 rows · In-app download");
    });

    it("keeps hard-coded English copy out of CoordinationWorkflowPanels.jsx", () => {
      const source = readFileSync(resolve(process.cwd(), "src/features/coordination/ui/CoordinationWorkflowPanels.jsx"), "utf8")
        .split("\n").filter((line) => !/^\s*\/\//.test(line)).join("\n");
      const offenders = [
        ...source.matchAll(/>\s*[A-Z][A-Za-z]+(?: [A-Za-z]+)*[.…]?\s*</g),
        ...source.matchAll(/\b(?:title|placeholder|aria-label)="[^"]*[A-Za-z]{2}[^"]*"/g),
        ...source.matchAll(/(?:\?|\|\||:)\s*"[A-Z][a-z]+ [a-z][^"]*"/g),
      ].map((match) => match[0]);
      expect(offenders).toEqual([]);
    });
  });

  it.each([
    ["en", [
      "Ask your organization Admin for the partner organization’s ID.",
      "Use the prefilled ID for your current campaign, or ask your organization Admin for the campaign ID.",
      "Ask the campaign contact who manages the active agreement for its ID.",
      "Ask your organization Admin for the committee member’s worker ID.",
      "Use 0 for Sunday, 1 for Monday, and so on through 6 for Saturday.",
      "Use 3–64 characters: lowercase letters, digits and dashes. Start and end with a letter or digit.",
    ]],
    ["es", [
      "Pide a quien sea Administrador/a de tu organización el ID de la organización aliada.",
      "Usa el ID que ya aparece para tu campaña actual o pide el ID de la campaña a quien sea Administrador/a de tu organización.",
      "Pide el ID a la persona de contacto de la campaña que gestiona el acuerdo activo.",
      "Pide a quien sea Administrador/a de tu organización el ID de trabajador de la persona que es miembro del comité.",
      "Usa 0 para domingo, 1 para lunes y así sucesivamente hasta 6 para sábado.",
      "Usa de 3 a 64 caracteres: letras minúsculas, dígitos y guiones. Empieza y termina con una letra o un dígito.",
    ]],
  ])("describes coordination IDs, weekdays and slugs before entry in %s", (lang, [partnerHint, chapterHint, handshakeHint, stewardHint, dayHint, slugHint]) => {
    const label = (key) => translate(lang, `coordination.${key}`);
    const model = {
      ...snapshot,
      micrositeEditor: { state: "ready", chapterCode: "wor", sections: [{ slug: "news", titleEn: "News", titleEs: "Noticias" }] },
    };
    render(<LanguageProvider lang={lang}><OrganizationCoordinationDesk actor={chapterStaff} model={model} status="ready" /></LanguageProvider>);
    const field = (key) => within(screen.getByLabelText(label("creatorLabel"))).getByLabelText(label(key));
    const choose = (value) => fireEvent.change(field("creatorWorkflow"), { target: { value } });

    fireEvent.click(screen.getByRole("tab", { name: label("tab.operations") }));
    choose("merger_plan");
    expect(field("creatorPartner")).toHaveAccessibleDescription(partnerHint);
    choose("handshake_workspace_item");
    expect(field("creatorChapter")).toHaveAccessibleDescription(chapterHint);
    expect(field("creatorHandshake")).toHaveAccessibleDescription(handshakeHint);

    fireEvent.click(screen.getByRole("tab", { name: label("tab.chapter") }));
    choose("coverage_schedule");
    expect(field("creatorSteward")).toHaveAccessibleDescription(stewardHint);
    expect(field("creatorDay")).toHaveAccessibleDescription(dayHint);
    for (const key of ["panel.sectionSlug", "panel.pageSlug"]) {
      const input = screen.getByLabelText(label(key));
      expect(input).toHaveAccessibleDescription(slugHint);
      expect(input).toHaveAttribute("title", slugHint);

      const slugPattern = new RegExp(`^(?:${input.pattern})$`, "v");
      expect(slugPattern.test("a-b")).toBe(true);
      expect(slugPattern.test("a".repeat(64))).toBe(true);
      expect(slugPattern.test("ab")).toBe(false);
      expect(slugPattern.test("a".repeat(65))).toBe(false);
    }
  });

  it.each([
    ["en", "Section in the web address", "Page in the web address"],
    ["es", "Apartado en la dirección web", "Página en la dirección web"],
  ])("names both public web address fields plainly in %s", (lang, section, page) => {
    const model = { ...snapshot, micrositeEditor: {
      state: "ready", chapterCode: "wor", sections: [{ slug: "news", titleEn: "News", titleEs: "Noticias" }],
    } };
    render(<LanguageProvider lang={lang}><CoordinationWorkflowPanels tab="chapter" actor={chapterStaff} model={model} busy={false} actions={{}} /></LanguageProvider>);
    expect(screen.getByLabelText(section)).toBeInTheDocument();
    expect(screen.getByLabelText(page)).toBeInTheDocument();
  });

  it("runs record actions, composers, and every specialized creator field", async () => {
    const asyncAction = () => vi.fn(async () => true);
    const actions = {
      onCreate: asyncAction(), onJoin: vi.fn(), onTransition: vi.fn(), onRespond: vi.fn(),
      onMessage: asyncAction(), onRunExport: vi.fn(), onOutreach: asyncAction(),
      onSearchMembers: vi.fn().mockResolvedValue(memberSearchResults),
      onSaveProfile: vi.fn(), onSetPermission: vi.fn(), onResource: vi.fn(),
      onRespondResource: vi.fn(), onOpenSharedDocument: asyncAction(),
      onInviteOrganization: vi.fn(), onRespondParticipant: vi.fn(), onAssignParticipant: vi.fn(),
      onProposeCoalitionDecision: vi.fn(), onVoteCoalitionDecision: vi.fn(),
      onReviewMergeMatch: vi.fn(), onExecuteMerge: vi.fn(),
      onSaveMicrositeSection: vi.fn(), onSaveMicrositePage: vi.fn(),
      onAttachPublicPageDocument: vi.fn(), onTakeOverPublicPage: vi.fn(), onRecommendCoverage: asyncAction(),
      onDownloadExport: vi.fn(), onLoadMoreMessages: vi.fn(),
    };
    const records = [
      { id: "mission-1", kind: "mission", title: "Mission", summary: "Shared work", status: "active", visibility: "members", organizationId: "org-1" },
      { id: "objective-1", parentId: "mission-1", kind: "mission_objective", title: "Objective", status: "draft", visibility: "members", config: { points: 15 } },
      { id: "network-1", kind: "network_link", title: "Network", status: "active", visibility: "participants" },
      { id: "network-invite", kind: "network_link", title: "Invitation", status: "requested", visibility: "participants", organizationId: "org-2", partnerOrganizationId: "org-1" },
      { id: "conversation-1", parentId: "network-1", kind: "network_conversation", title: "Conversation", status: "active", visibility: "participants" },
      { id: "request-1", parentId: "network-1", kind: "network_request", title: "Request", status: "draft", visibility: "participants" },
      { id: "export-1", kind: "network_export_schedule", title: "Export", status: "active", visibility: "staff" },
      { id: "coalition-1", kind: "coalition", title: "Coalition", status: "active", visibility: "participants" },
      { id: "campaign-1", parentId: "coalition-1", kind: "coalition_campaign", title: "Campaign", status: "active", visibility: "participants" },
      { id: "work-1", parentId: "campaign-1", kind: "coalition_work_item", title: "Joint work", status: "draft", visibility: "participants" },
      { id: "plan-1", kind: "merger_plan", title: "Mapping plan", status: "active", visibility: "staff", organizationId: "org-1", partnerOrganizationId: "org-2" },
      { id: "handshake-1", kind: "handshake_workspace_item", title: "Handshake", status: "draft", visibility: "staff" },
      { id: "coverage-1", kind: "coverage_schedule", title: "Coverage", status: "active", visibility: "staff" },
      { id: "override-1", kind: "coverage_override", title: "Override", status: "active", visibility: "staff" },
      { id: "committee-1", kind: "committee", title: "Committee", status: "active", visibility: "members" },
      { id: "mobilize-1", kind: "mobilization_campaign", title: "Turnout", status: "paused", visibility: "staff" },
      { id: "cohort-1", parentId: "mobilize-1", kind: "mobilization_cohort", title: "Cohort", status: "active", visibility: "staff" },
    ];
    const model = { ...snapshot, records, directory: [], resources: [], micrositeEditor: { state: "missing" }, nextRecordsCursor: { updatedAt: "2026-08-01", id: "mission-1" } };
    render(<OrganizationCoordinationDesk actor={chapterStaff} model={model} status="ready" notice="Saved" {...actions} />);
    expect(screen.getByText("Saved")).toBeVisible();
    const creator = () => within(screen.getByLabelText("Create coordination work"));

    fireEvent.click(screen.getByRole("button", { name: "Join" }));
    fireEvent.click(screen.getByRole("button", { name: "Complete" }));
    fireEvent.change(creator().getByLabelText("Workflow"), { target: { value: "mission_objective" } });
    fireEvent.change(creator().getByLabelText("Title"), { target: { value: "New objective" } });
    fireEvent.change(creator().getByLabelText("Details"), { target: { value: "Reach ten workers" } });
    fireEvent.change(creator().getByLabelText("Parent workspace"), { target: { value: "mission-1" } });
    await submitWhenReady(await creator().findByRole("button", { name: "Create" }));

    fireEvent.click(screen.getByRole("tab", { name: "Network" }));
    const networkPanel = within(screen.getByRole("tabpanel"));
    fireEvent.click(networkPanel.getByRole("button", { name: "Accept" }));
    fireEvent.click(networkPanel.getByRole("button", { name: "Decline" }));
    fireEvent.change(networkPanel.getByLabelText("Conversation"), { target: { value: "conversation-1" } });
    fireEvent.change(networkPanel.getByLabelText("Message"), { target: { value: "Planning update" } });
    fireEvent.click(networkPanel.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(actions.onMessage).toHaveBeenCalledWith("conversation-1", "Planning update", expect.any(Function)));
    fireEvent.change(creator().getByLabelText("Workflow"), { target: { value: "network_conversation" } });
    fireEvent.change(creator().getByLabelText("Parent workspace"), { target: { value: "network-1" } });
    fireEvent.change(creator().getByLabelText("Title"), { target: { value: "New conversation" } });
    await submitWhenReady(await creator().findByRole("button", { name: "Create" }));

    fireEvent.click(screen.getByRole("tab", { name: "Coalitions" }));
    fireEvent.change(creator().getByLabelText("Workflow"), { target: { value: "coalition_campaign" } });
    fireEvent.change(creator().getByLabelText("Parent workspace"), { target: { value: "coalition-1" } });
    fireEvent.change(creator().getByLabelText("Title"), { target: { value: "New campaign" } });
    await submitWhenReady(await creator().findByRole("button", { name: "Create" }));

    fireEvent.click(screen.getByRole("tab", { name: "Operations" }));
    fireEvent.click(within(screen.getByRole("tabpanel")).getByRole("button", { name: "Run export" }));
    fireEvent.change(creator().getByLabelText("Workflow"), { target: { value: "network_export_schedule" } });
    fireEvent.change(creator().getByLabelText("Cadence"), { target: { value: "monthly" } });
    fireEvent.change(creator().getByLabelText("Format"), { target: { value: "json" } });
    fireEvent.change(creator().getByLabelText("First run"), { target: { value: "2026-08-29T09:00" } });
    fireEvent.change(creator().getByLabelText("Title"), { target: { value: "Monthly export" } });
    await submitWhenReady(await creator().findByRole("button", { name: "Create" }));
    fireEvent.change(creator().getByLabelText("Workflow"), { target: { value: "handshake_workspace_item" } });
    fireEvent.change(creator().getByLabelText("Campaign ID"), { target: { value: "wor" } });
    fireEvent.change(creator().getByLabelText("Active handshake ID"), { target: { value: "handshake-record" } });
    fireEvent.change(creator().getByLabelText("Title"), { target: { value: "Handshake step" } });
    await submitWhenReady(await creator().findByRole("button", { name: "Create" }));
    fireEvent.change(creator().getByLabelText("Workflow"), { target: { value: "merger_plan" } });
    fireEvent.change(creator().getByLabelText("Partner organization ID"), { target: { value: "org-2" } });
    fireEvent.change(creator().getByLabelText("Title"), { target: { value: "Mapping plan" } });
    await submitWhenReady(await creator().findByRole("button", { name: "Create" }));

    fireEvent.click(screen.getByRole("tab", { name: "Campaign" }));
    fireEvent.change(creator().getByLabelText("Workflow"), { target: { value: "coverage_schedule" } });
    fireEvent.change(creator().getByLabelText("Committee member ID"), { target: { value: "member-1" } });
    fireEvent.change(creator().getByLabelText("Day (0–6)"), { target: { value: "2" } });
    fireEvent.change(creator().getByLabelText("Start time"), { target: { value: "10:00" } });
    fireEvent.change(creator().getByLabelText("End time"), { target: { value: "18:20" } });
    fireEvent.change(creator().getByLabelText("Title"), { target: { value: "Tuesday coverage" } });
    await submitWhenReady(await creator().findByRole("button", { name: "Create" }));
    fireEvent.change(creator().getByLabelText("Workflow"), { target: { value: "coverage_override" } });
    fireEvent.change(creator().getByLabelText("Starts"), { target: { value: "2026-08-29T09:00" } });
    fireEvent.change(creator().getByLabelText("Ends"), { target: { value: "2026-08-29T13:00" } });
    fireEvent.change(creator().getByLabelText("Title"), { target: { value: "Coverage exception" } });
    await submitWhenReady(await creator().findByRole("button", { name: "Create" }));

    fireEvent.click(screen.getByRole("tab", { name: "Mobilize" }));
    fireEvent.change(creator().getByLabelText("Workflow"), { target: { value: "mobilization_cohort" } });
    fireEvent.change(creator().getByLabelText("Parent workspace"), { target: { value: "mobilize-1" } });
    fireEvent.change(creator().getByLabelText("Title"), { target: { value: "New cohort" } });
    await submitWhenReady(await creator().findByRole("button", { name: "Create" }));
    fireEvent.change(screen.getByLabelText("Campaign"), { target: { value: "mobilize-1" } });
    await selectPickerMember(screen, "member-2");
    fireEvent.change(screen.getByLabelText("Disposition"), { target: { value: "committed" } });
    fireEvent.change(screen.getByLabelText("Private follow-up note"), { target: { value: "Confirmed" } });
    fireEvent.click(screen.getByRole("button", { name: "Record" }));
    await waitFor(() => expect(actions.onOutreach).toHaveBeenCalledWith(expect.objectContaining({ disposition: "committed" }), expect.any(Function)));
    expect(actions.onCreate.mock.calls.length).toBeGreaterThanOrEqual(7);
    expect(actions.onRunExport).toHaveBeenCalledWith(expect.objectContaining({ id: "export-1" }));
  });

  it.each(["en", "es"])("keeps a generic coordination invitation result on its card in %s", async (lang) => {
    const record = { id: "network-invite", kind: "network_link", title: "Invitation", status: "requested", visibility: "participants", organizationId: "org-2", partnerOrganizationId: "org-1" };
    const onRespond = vi.fn((_record, _accept, publish) => publish({ key: "coordination.noticeInvitationAccepted", ok: true }));
    render(<LanguageProvider lang={lang}><OrganizationCoordinationDesk actor={chapterStaff} model={{ ...snapshot, records: [record] }} status="ready" onRespond={onRespond} /></LanguageProvider>);
    fireEvent.click(screen.getByRole("tab", { name: translate(lang, "coordination.tab.network") }));
    fireEvent.click(screen.getByRole("button", { name: translate(lang, "coordination.cardAccept") }));
    await waitFor(() => expect(screen.getByText(translate(lang, "coordination.noticeInvitationAccepted"))).toBeVisible());
    expect(onRespond).toHaveBeenCalledWith(record, true, expect.any(Function));
  });

  it.each(["en", "es"])("keeps a declined coordination invitation result on its card in %s", async (lang) => {
    const record = { id: "network-invite", kind: "network_link", title: "Invitation", status: "requested", visibility: "participants", organizationId: "org-2", partnerOrganizationId: "org-1" };
    const onRespond = vi.fn((_record, _accept, publish) => publish({ key: "coordination.noticeInvitationDeclined", ok: true }));
    render(<LanguageProvider lang={lang}><OrganizationCoordinationDesk actor={chapterStaff} model={{ ...snapshot, records: [record] }} status="ready" onRespond={onRespond} /></LanguageProvider>);
    fireEvent.click(screen.getByRole("tab", { name: translate(lang, "coordination.tab.network") }));
    const card = screen.getByRole("heading", { level: 3, name: "Invitation" }).closest("article");
    fireEvent.click(within(card).getByRole("button", { name: translate(lang, "coordination.cardDecline") }));
    await waitFor(() => expect(within(card).getByText(SPOKEN)).toHaveTextContent(translate(lang, "coordination.noticeInvitationDeclined")));
    expect(screen.getAllByText(translate(lang, "coordination.noticeInvitationDeclined"))).toHaveLength(1);
    expect(onRespond).toHaveBeenCalledWith(record, false, expect.any(Function));
  });

  it.each(["en", "es"])("keeps a refused coordination invitation outcome on its card in %s", async (lang) => {
    const record = { id: "network-invite", kind: "network_link", title: "Invitation", status: "requested", visibility: "participants", organizationId: "org-2", partnerOrganizationId: "org-1" };
    const onRespond = vi.fn((_record, _accept, publish) => publish({ key: "rpcError.notPermitted", ok: false }));
    render(<LanguageProvider lang={lang}><OrganizationCoordinationDesk actor={chapterStaff} model={{ ...snapshot, records: [record] }} status="ready" onRespond={onRespond} /></LanguageProvider>);
    fireEvent.click(screen.getByRole("tab", { name: translate(lang, "coordination.tab.network") }));
    const card = screen.getByRole("heading", { level: 3, name: "Invitation" }).closest("article");
    fireEvent.click(within(card).getByRole("button", { name: translate(lang, "coordination.cardDecline") }));
    const failure = await within(card).findByRole("alert");
    expect(failure).toHaveTextContent(translate(lang, "rpcError.notPermitted"));
    expect(screen.getAllByText(translate(lang, "rpcError.notPermitted"))).toHaveLength(1);
    expect(onRespond).toHaveBeenCalledWith(record, false, expect.any(Function));
  });

  it("lets a member complete an objective with its bounded point value", () => {
    const onTransition = vi.fn();
    render(<OrganizationCoordinationDesk
      actor={member}
      model={{
        ...snapshot,
        staff: false,
        records: [{
          id: "objective-1",
          kind: "mission_objective",
          title: "Objective",
          status: "active",
          visibility: "members",
          config: { points: 25 },
        }],
        leaderboards: [],
      }}
      status="ready"
      onTransition={onTransition}
    />);
    fireEvent.click(screen.getByRole("button", { name: "Complete objective" }));
    expect(onTransition).toHaveBeenCalledWith(expect.objectContaining({ id: "objective-1" }), "complete_objective", { points: 25 });
  });

  it("regression: every staff hat completes only its own mission objective and keeps activation controls", () => {
    for (const hat of ["steward", "coordinator", "advisor", "admin", "vp"]) {
      const onTransition = vi.fn();
      const actor = buildCoordinationActor({
        ...member,
        selectedHat: hat,
        organizationRoles: [hat],
      });
      const records = [
        { id: "objective-active", kind: "mission_objective", title: "Active objective", status: "active", visibility: "members", organizationId: "org-1", config: { points: 40 } },
        { id: "objective-draft", kind: "mission_objective", title: "Draft objective", status: "draft", visibility: "members", organizationId: "org-1" },
        { id: "objective-paused", kind: "mission_objective", title: "Paused objective", status: "paused", visibility: "members", organizationId: "org-1" },
        { id: "mission-active", kind: "mission", title: "Active mission", status: "active", visibility: "members", organizationId: "org-1" },
      ];
      const { unmount } = render(<OrganizationCoordinationDesk
        actor={actor}
        model={{ ...snapshot, records, leaderboards: [] }}
        status="ready"
        onTransition={onTransition}
      />);
      const cardFor = (title) => screen.getByRole("heading", { level: 3, name: title }).closest("article");
      const activeObjective = within(cardFor("Active objective"));

      expect(activeObjective.queryByRole("button", { name: "Complete", exact: true }), hat).not.toBeInTheDocument();
      fireEvent.click(activeObjective.getByRole("button", { name: "Complete objective" }));
      expect(onTransition, hat).toHaveBeenCalledWith(
        expect.objectContaining({ id: "objective-active", status: "active" }),
        "complete_objective",
        { points: 40 },
      );
      expect(within(cardFor("Draft objective")).getByRole("button", { name: "Activate" }), hat).toBeVisible();
      expect(within(cardFor("Paused objective")).getByRole("button", { name: "Activate" }), hat).toBeVisible();
      expect(within(cardFor("Active mission")).getByRole("button", { name: "Complete", exact: true }), hat).toBeVisible();
      unmount();
    }
  });

  it("explains that a staff objective needs mission participation beside the objective", async () => {
    const objectiveSnapshot = {
      ...snapshot,
      records: [{
        id: "objective-1",
        parentId: "mission-1",
        kind: "mission_objective",
        title: "Objective",
        status: "active",
        visibility: "members",
        organizationId: "org-1",
        config: { points: 25 },
      }],
      leaderboards: [],
    };
    const rpc = vi.fn(async (name) => {
      if (name === "get_my_chapter_memberships") return membershipsFor("org-1");
      if (name === COORDINATION_RPCS.snapshot) return { data: objectiveSnapshot, error: null };
      if (name === COORDINATION_RPCS.messagesPage) return { data: { messages: [], nextCursor: null }, error: null };
      if (name === COORDINATION_RPCS.transition) {
        return { data: null, error: Object.assign(new Error("mission participation required"), { code: "42501" }) };
      }
      return { data: [], error: null };
    });
    render(<OrganizationCoordinationView actor={VIEW_ACTOR} client={{ rpc }} />);
    const control = await screen.findByRole("button", { name: "Complete objective" });
    await submitWhenReady(control);
    expect(await within(control.closest("article")).findByRole("alert")).toHaveTextContent("Join the mission before completing its objectives.");
    expect(rpc.mock.calls.filter(([name]) => name === COORDINATION_RPCS.transition)).toHaveLength(1);
  });

  it("shows a completed staff objective as text after reload and a fresh mount", async () => {
    let completedByCaller = false;
    const objectiveSnapshot = () => ({
      ...snapshot,
      records: [{
        id: "objective-1",
        parentId: "mission-1",
        kind: "mission_objective",
        title: "Objective",
        status: "active",
        visibility: "members",
        organizationId: "org-1",
        config: { points: 25 },
        completedByCaller,
      }],
      leaderboards: [],
    });
    const rpc = vi.fn(async (name) => {
      if (name === "get_my_chapter_memberships") return membershipsFor("org-1");
      if (name === COORDINATION_RPCS.snapshot) return { data: objectiveSnapshot(), error: null };
      if (name === COORDINATION_RPCS.messagesPage) return { data: { messages: [], nextCursor: null }, error: null };
      if (name === COORDINATION_RPCS.transition) {
        completedByCaller = true;
        return { data: { transitioned: true, recordId: "objective-1", status: "active", pointsAwarded: 25 }, error: null };
      }
      return { data: [], error: null };
    });
    const first = render(<OrganizationCoordinationView actor={VIEW_ACTOR} client={{ rpc }} />);
    await submitWhenReady(await screen.findByRole("button", { name: "Complete objective" }));

    expect(await screen.findByText("Objective completed")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Objective completed" })).not.toBeInTheDocument();
    expect(screen.getByText("Objective completed.")).toHaveAttribute("aria-live", "polite");
    expect(rpc.mock.calls.filter(([name]) => name === COORDINATION_RPCS.transition)).toHaveLength(1);
    expect(screen.queryByText("Coordination status updated.")).not.toBeInTheDocument();

    first.unmount();
    render(<OrganizationCoordinationView actor={VIEW_ACTOR} client={{ rpc }} />);
    expect(await screen.findByText("Objective completed")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Objective completed" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Complete objective" })).not.toBeInTheDocument();
    expect(rpc.mock.calls.filter(([name]) => name === COORDINATION_RPCS.transition)).toHaveLength(1);
  });

  it("handles an already-completed objective response without announcing a status update", async () => {
    const objectiveSnapshot = {
      ...snapshot,
      records: [{
        id: "objective-1",
        parentId: "mission-1",
        kind: "mission_objective",
        title: "Objective",
        status: "active",
        visibility: "members",
        organizationId: "org-1",
        config: { points: 25 },
      }],
      leaderboards: [],
    };
    const rpc = vi.fn(async (name) => {
      if (name === "get_my_chapter_memberships") return membershipsFor("org-1");
      if (name === COORDINATION_RPCS.snapshot) return { data: objectiveSnapshot, error: null };
      if (name === COORDINATION_RPCS.messagesPage) return { data: { messages: [], nextCursor: null }, error: null };
      if (name === COORDINATION_RPCS.transition) {
        return { data: { transitioned: false, alreadyCompleted: true, recordId: "objective-1", status: "active", pointsAwarded: 0 }, error: null };
      }
      return { data: [], error: null };
    });
    render(<OrganizationCoordinationView actor={VIEW_ACTOR} client={{ rpc }} />);
    await submitWhenReady(await screen.findByRole("button", { name: "Complete objective" }));

    expect(await screen.findByText("Objective completed")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Objective completed" })).not.toBeInTheDocument();
    expect(screen.getByText("Objective was already completed.")).toHaveAttribute("aria-live", "polite");
    expect(screen.queryByText("Coordination status updated.")).not.toBeInTheDocument();
  });

  it("localizes the objective action and the completed status in Spanish", () => {
    const objective = { id: "objective-1", kind: "mission_objective", title: "Objetivo", status: "active", visibility: "members", organizationId: "org-1", config: { points: 25 } };
    render(<LanguageProvider lang="es"><OrganizationCoordinationDesk
      actor={staff}
      model={{
        ...snapshot,
        records: [objective, { ...objective, id: "objective-2", title: "Otro objetivo", completedByCaller: true }],
        leaderboards: [],
      }}
      status="ready"
      onTransition={vi.fn()}
    /></LanguageProvider>);
    expect(screen.getByRole("button", { name: "Completar objetivo" })).toBeVisible();
    expect(screen.getByText("Objetivo completado")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Objetivo completado" })).not.toBeInTheDocument();
  });

  it("provides the complete keyboard model promised by its tab roles", () => {
    render(<OrganizationCoordinationDesk actor={staff} model={snapshot} status="ready" />);
    const missions = screen.getByRole("tab", { name: "Missions" });
    const network = screen.getByRole("tab", { name: "Network" });
    missions.focus();
    fireEvent.keyDown(missions, { key: "ArrowRight" });
    expect(network).toHaveFocus();
    expect(network).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(network, { key: "End" });
    expect(screen.getByRole("tab", { name: "Mobilize" })).toHaveFocus();
    expect(screen.getByRole("tabpanel")).toHaveAccessibleName("Mobilize");
  });

  it("offers a stable load-more control only while a records cursor remains", () => {
    const onLoadMore = vi.fn();
    render(<OrganizationCoordinationDesk actor={staff} model={{ ...snapshot, nextRecordsCursor: { updatedAt: "2026-01-01T00:00:00Z", id: "mission-1" } }} status="ready" onLoadMore={onLoadMore} />);
    fireEvent.click(screen.getByRole("button", { name: "Load older work" }));
    expect(onLoadMore).toHaveBeenCalledOnce();
  });

  it("collects the partner organization for a staff coalition invitation", () => {
    const onCreate = vi.fn(async () => null);
    render(<OrganizationCoordinationDesk actor={staff} model={snapshot} status="ready" onCreate={onCreate} />);
    fireEvent.click(screen.getByRole("tab", { name: "Coalitions" }));
    fireEvent.change(screen.getByLabelText("Workflow"), { target: { value: "coalition" } });
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Statewide coalition" } });
    fireEvent.change(screen.getByLabelText("Partner organization ID"), { target: { value: "org-2" } });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    expect(onCreate).toHaveBeenCalledWith(expect.objectContaining({
      kind: "coalition",
      partnerOrganizationId: "org-2",
    }), expect.any(Function));
  });

  it("keeps an invitation unsent when its selected coalition is no longer available", () => {
    const onInviteOrganization = vi.fn();
    const actions = { onInviteOrganization };
    const coalitions = [
      { id: "local-1", kind: "coalition", organizationId: "org-1", status: "active", title: "First coalition" },
      { id: "local-2", kind: "coalition", organizationId: "org-1", status: "active", title: "Second coalition" },
    ];
    const view = render(<CoordinationWorkflowPanels tab="coalitions" actor={staff} model={{ ...snapshot, records: coalitions }} actions={actions} />);
    const button = screen.getByRole("button", { name: "Send invitation" });
    const form = within(button.closest("form"));
    fireEvent.change(form.getByLabelText("Coalition"), { target: { value: "local-1" } });
    fireEvent.change(form.getByLabelText("Organization ID"), { target: { value: "org-2" } });
    view.rerender(<CoordinationWorkflowPanels tab="coalitions" actor={staff} model={{ ...snapshot, records: [coalitions[1]] }} actions={actions} />);
    expect(form.getByLabelText("Coalition")).toHaveValue("");
    fireEvent.submit(button.closest("form"));
    expect(form.getByLabelText("Organization ID")).toHaveValue("org-2");
    expect(form.getByRole("status")).toBeEmptyDOMElement();
    expect(onInviteOrganization).not.toHaveBeenCalled();
  });

  it("opens an explicit coalition approval decision for a campaign work item", () => {
    const onProposeCoalitionDecision = vi.fn();
    const model = {
      ...snapshot,
      records: [
        { id: "campaign-1", kind: "coalition_campaign", title: "Shared campaign", status: "active", visibility: "participants" },
        { id: "work-1", parentId: "campaign-1", kind: "coalition_work_item", title: "Joint field action", status: "draft", visibility: "participants" },
      ],
      coalitionDecisions: [],
    };
    render(<OrganizationCoordinationDesk actor={staff} model={model} status="ready" onProposeCoalitionDecision={onProposeCoalitionDecision} />);
    fireEvent.click(screen.getByRole("tab", { name: "Coalitions" }));
    fireEvent.change(screen.getByLabelText("Decision campaign"), { target: { value: "campaign-1" } });
    fireEvent.change(screen.getByLabelText("Work item"), { target: { value: "work-1" } });
    fireEvent.change(screen.getByLabelText("Decision title"), { target: { value: "Authorize field action" } });
    fireEvent.change(screen.getByLabelText("Approval threshold"), { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: "Open decision" }));
    expect(onProposeCoalitionDecision).toHaveBeenCalledWith(expect.objectContaining({
      campaignId: "campaign-1",
      subjectRecordId: "work-1",
      title: "Authorize field action",
      requiredApprovals: 2,
    }), expect.any(Function));
  });

  //  W7-21: Open decision names what it waits for.
  it.each(["en", "es"])("names why Open decision is held (%s)", (lang) => {
    const tr = (key) => translate(lang, `coordination.${key}`);
    const onPropose = vi.fn();
    const model = { ...snapshot, records: [{ id: "c-1", kind: "coalition_campaign", title: "Shared", status: "active" }], coalitionDecisions: [] };
    render(<LanguageProvider lang={lang}><OrganizationCoordinationDesk actor={staff} model={model} status="ready" onProposeCoalitionDecision={onPropose} /></LanguageProvider>);
    fireEvent.click(screen.getByRole("tab", { name: tr("tab.coalitions") }));
    const open = screen.getByRole("button", { name: tr("panel.openDecision") });
    const reason = () => open.getAttribute("aria-describedby").split(" ").map((id) => document.getElementById(id)?.textContent).join(" ");
    expect(open).toHaveAttribute("aria-disabled", "true");
    expect(reason()).toContain(tr("panel.openDecisionNeedsCampaign"));
    fireEvent.change(screen.getByLabelText(tr("panel.decisionCampaign")), { target: { value: "c-1" } });
    expectRefusedEveryWay(open, tr("panel.openDecisionNeedsWork"), () => onPropose.mock.calls.length > 0);
    cleanup();
    const ready = { ...model, records: [...model.records, { id: "w-1", parentId: "c-1", kind: "coalition_work_item", title: "Field action", status: "draft" }] };
    render(<LanguageProvider lang={lang}><OrganizationCoordinationDesk actor={staff} model={ready} status="ready" onProposeCoalitionDecision={onPropose} /></LanguageProvider>);
    fireEvent.click(screen.getByRole("tab", { name: tr("tab.coalitions") }));
    fireEvent.change(screen.getByLabelText(tr("panel.decisionCampaign")), { target: { value: "c-1" } });
    const free = screen.getByRole("button", { name: tr("panel.openDecision") });
    expect(free).not.toHaveAttribute("aria-disabled");
    expect(free.getAttribute("aria-describedby")).toBeNull();
  });

  it("edits the real public chapter hierarchy and exposes public attachment controls", () => {
    const onSaveMicrositeSection = vi.fn();
    const onAttachPublicPageDocument = vi.fn();
    const model = {
      ...snapshot,
      micrositeEditor: {
        state: "ready",
        chapterCode: "wor",
        sections: [{ slug: "member-help", titleEn: "worker help" }],
        pages: [{ sectionSlug: "member-help", slug: "office-hours", titleEn: "Office hours" }],
        attachments: [],
        takeovers: [],
      },
    };
    render(<OrganizationCoordinationDesk actor={chapterStaff} model={model} status="ready" onSaveMicrositeSection={onSaveMicrositeSection} onAttachPublicPageDocument={onAttachPublicPageDocument} />);
    fireEvent.click(screen.getByRole("tab", { name: "Campaign" }));
    fireEvent.click(screen.getByText("Manage sections and pages"));
    fireEvent.change(screen.getAllByLabelText("Section in the web address")[0], { target: { value: "new-section" } });
    fireEvent.change(screen.getAllByLabelText("English title")[0], { target: { value: "New section" } });
    fireEvent.change(screen.getAllByLabelText("Spanish title")[0], { target: { value: "Nueva sección" } });
    fireEvent.change(screen.getByLabelText("English summary"), { target: { value: "Public information" } });
    fireEvent.change(screen.getByLabelText("Spanish summary"), { target: { value: "Información pública" } });
    fireEvent.click(screen.getByRole("button", { name: "Save section" }));
    expect(onSaveMicrositeSection).toHaveBeenCalledWith(expect.objectContaining({ chapterCode: "wor", slug: "new-section" }), expect.any(Function));
    expect(screen.getByRole("heading", { name: "Public page attachments" })).toBeVisible();
  });

  it.each([
    ["en", "Routed through coordination", "Disabled"],
    ["es", "A través de coordinación", "Desactivado"],
  ])("labels directory contact routing in %s", (lang, routed, disabled) => {
    const directory = [
      { organizationId: "org-2", displayName: "Harbor Network", contactMode: "coordinator_routed" },
      { organizationId: "org-3", displayName: "Valley Council", contactMode: "disabled" },
    ];
    render(<LanguageProvider lang={lang}><CoordinationWorkflowPanels
      tab="network" actor={staff} model={snapshot} extensions={readyExtensions({ directory })} busy={false} actions={{}}
    /></LanguageProvider>);
    const row = (name) => within(screen.getByText(name).closest("article"));
    expect(row("Harbor Network").getByText(routed)).toBeVisible();
    expect(row("Valley Council").getByText(disabled)).toBeVisible();
  });

  // #9529: an unfamiliar saved kind, status, activity, role or contact routing
  // reads as a plain unavailable label, and a partner's parent is named, never
  // printed as a machine token or database id.
  it.each([
    ["en", { status: "Status unavailable", activity: "Activity type unavailable", contact: "Contact routing unavailable", parent: "Part of Harbor Network", unlisted: "Part of another organization", invited: "Invited", load: "Your organization's coordination information could not be loaded." }],
    ["es", { status: "Estado no disponible", activity: "Tipo de actividad no disponible", contact: "Enrutamiento de contacto no disponible", parent: "Parte de Harbor Network", unlisted: "Parte de otra organización", invited: "Invitado", load: "No se pudo cargar la información registrada de la organización." }],
  ])("shows readable unavailable labels across the Coordination desk in %s", (lang, labels) => {
    const records = [
      { id: "mission-1", kind: "mission", title: "Shared mission", status: "active", visibility: "members", organizationId: "org-1" },
      { id: "legacy-1", kind: "mission", title: "Imported item", status: "legacy_status", visibility: "members", organizationId: "org-1" },
    ];
    const desk = render(<LanguageProvider lang={lang}><OrganizationCoordinationDesk actor={staff} model={{ ...snapshot, records }} status="ready" /></LanguageProvider>);
    const card = within(screen.getByRole("heading", { name: "Imported item" }).closest("article"));
    expect(card.getByText(labels.status)).toBeVisible();
    expect(document.body.textContent).not.toMatch(/legacy/);
    desk.unmount();

    const directory = [
      { organizationId: "org-2", displayName: "Harbor Network", contactMode: "legacy_mode" },
      { organizationId: "org-3", displayName: "Valley Council", contactMode: "disabled", parentOrganizationId: "org-2" },
      { organizationId: "org-4", displayName: "River Local", contactMode: "disabled", parentOrganizationId: "org-unlisted" },
    ];
    const network = render(<LanguageProvider lang={lang}><CoordinationWorkflowPanels
      tab="network" actor={staff} model={snapshot} extensions={readyExtensions({ directory })} busy={false} actions={{}}
    /></LanguageProvider>);
    const row = (name) => within(screen.getByText(name).closest("article"));
    expect(row("Harbor Network").getByText(labels.contact)).toBeVisible();
    expect(row("Valley Council").getByText(new RegExp(labels.parent))).toBeVisible();
    expect(row("River Local").getByText(new RegExp(labels.unlisted))).toBeVisible();
    expect(document.body.textContent).not.toMatch(/legacy|org-2|org-unlisted/);
    network.unmount();

    const recentActivity = [{ recordId: "mission-1", createdAt: "2026-08-28", type: "legacy_event", toStatus: "legacy_status" }];
    const missions = render(<LanguageProvider lang={lang}><CoordinationWorkflowPanels
      tab="missions" actor={staff} model={snapshot} extensions={readyExtensions({ recentActivity })} busy={false} actions={{}}
    /></LanguageProvider>);
    expect(within(screen.getByText(labels.activity).closest("article")).getByText(labels.status)).toBeVisible();
    missions.unmount();

    const operations = render(<LanguageProvider lang={lang}><CoordinationWorkflowPanels
      tab="operations" actor={staff} model={{ ...snapshot, staff: true }} extensions={readyExtensions({ mergeJobs: [{ id: "job-1", status: "legacy_status", approvedMatchCount: 2 }] })} busy={false} actions={{}}
    /></LanguageProvider>);
    expect(screen.getByText(labels.status)).toBeVisible();
    operations.unmount();

    render(<LanguageProvider lang={lang}><OrganizationCoordinationDesk actor={staff} model={snapshot} status="error" /></LanguageProvider>);
    expect(screen.getByText(labels.load)).toBeVisible();
    expect(document.body.textContent).not.toMatch(/snapshot/);
  });

  it("operates the directory, permission, and resource panels end to end", async () => {
    const actions = Object.fromEntries([
      "onSaveProfile", "onSetPermission", "onResource", "onRespondResource",
      "onLoadMoreMessages",
    ].map((name) => [name, vi.fn()]));
    actions.onOpenSharedDocument = vi.fn()
      .mockResolvedValueOnce({ title: "Shared guide", summary: "Public summary", body: "Authorized body" })
      .mockRejectedValueOnce(new Error("The share is no longer available"));
    const extensions = readyExtensions({
      directory: [{ organizationId: "org-2", displayName: "Harbor Network", summary: "Neighbor", contactMode: "coordinator_routed", parentOrganizationId: "org-parent" }],
      // The share this form submits is refused without the grant behind it, so
      // the loaded projection carries the one the panel offers it for.
      permissions: [{ id: "grant-1", networkRecordId: "network-1", grantorOrganizationId: "org-1", granteeOrganizationId: "org-2", capability: "resource_share", status: "active" }],
    });
    const model = {
      ...snapshot,
      records: [
        { id: "network-1", kind: "network_link", title: "Accepted link", status: "active" },
        { id: "conversation-1", kind: "network_conversation", title: "Partner planning", status: "active" },
      ],
      messages: [
        { id: "message-2", conversationId: "conversation-1", body: "Second planning update", senderOrganizationId: "org-1", createdAt: "2026-08-02T12:00:00Z" },
        { id: "message-1", conversationId: "conversation-1", body: "First planning update", senderOrganizationId: "org-2", createdAt: "2026-08-01T12:00:00Z" },
      ],
      nextMessagesCursor: { createdAt: "2026-08-01T12:00:00Z", id: "message-1" },
      networkAccessEvents: [{ id: "event-1", action: "permission_granted", outcome: "success", actorOrganizationId: "org-2", createdAt: "2026-08-01T11:00:00Z" }],
      resources: [
        { id: "request-1", title: "Training request", kind: "request", status: "requested", toOrganizationId: "org-1" },
        { id: "share-1", title: "Shared guide", kind: "share", status: "accepted", toOrganizationId: "org-1" },
      ],
    };
    render(<CoordinationWorkflowPanels tab="network" actor={staff} model={model} extensions={extensions} busy={false} actions={actions} />);
    // The loaded projection replaces the request control; the directory panel is
    // present because the projection answered, not because the page mounted.
    expect(screen.queryByRole("button", { name: "Show partner directory and activity" })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Organization directory" })).toBeVisible();
    fireEvent.change(screen.getByLabelText("Display name"), { target: { value: "Regional Network" } });
    fireEvent.change(screen.getByLabelText("Summary"), { target: { value: "Shared support" } });
    fireEvent.change(screen.getByLabelText("Visibility"), { target: { value: "directory" } });
    fireEvent.change(screen.getByLabelText("Contact routing"), { target: { value: "coordinator_routed" } });
    fireEvent.change(screen.getByLabelText("Accepted parent organization ID"), { target: { value: "org-parent" } });
    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
    fireEvent.change(screen.getByLabelText("Accepted network"), { target: { value: "network-1" } });
    fireEvent.change(screen.getByLabelText("Partner organization ID"), { target: { value: "org-2" } });
    fireEvent.change(screen.getByLabelText("Capability"), { target: { value: "resource_share" } });
    fireEvent.click(screen.getByRole("button", { name: "Grant permission" }));
    fireEvent.change(screen.getByLabelText("Network"), { target: { value: "network-1" } });
    fireEvent.change(screen.getByLabelText("Type"), { target: { value: "share" } });
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Safety guide" } });
    fireEvent.change(screen.getByLabelText("Campaign document ID"), { target: { value: "document-1" } });
    fireEvent.click(screen.getByRole("button", { name: "Submit resource" }));
    fireEvent.click(screen.getByRole("button", { name: "Accept" }));
    fireEvent.click(screen.getByRole("button", { name: "Decline" }));
    fireEvent.click(screen.getByRole("button", { name: "Open shared document" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "Shared guide" })).toBeVisible());
    fireEvent.click(screen.getByRole("button", { name: "Open shared document" }));
    await waitFor(() => expect(screen.queryByText("Authorized body")).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Open shared document" })).toBeEnabled();
    expect(screen.getByText(/Part of another organization/)).toBeVisible();
    expect(screen.queryByText(/org-parent/)).toBeNull();
    expect(screen.getByRole("heading", { name: "Network oversight activity" })).toBeVisible();
    expect(screen.getByText("First planning update")).toBeVisible();
    fireEvent.change(screen.getByLabelText("Search messages"), { target: { value: "second" } });
    expect(screen.queryByText("First planning update")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Load older messages" }));
    expect(actions.onLoadMoreMessages).toHaveBeenCalledOnce();
    expect(actions.onSaveProfile.mock.calls[0][0]).toMatchObject({ visibility: "directory", parentOrganizationId: "org-parent" });
    expect(actions.onSetPermission).toHaveBeenCalledWith(expect.objectContaining({ capability: "resource_share" }), expect.any(Function));
    expect(actions.onResource).toHaveBeenCalledWith(expect.objectContaining({ kind: "share", documentId: "document-1" }), expect.any(Function));
    expect(actions.onRespondResource).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["en", SHOW_DIRECTORY, "When you open it, Union Ground records that it showed you entries for other organizations you have permission to see."],
    ["es", "Mostrar el directorio de organizaciones aliadas y la actividad", "Al abrirlo, Union Ground registra que te mostró fichas de otras organizaciones que tienes permiso para ver."],
  ])("explains what the directory records before a member opens it (%s)", (lang, action, notice) => {
    const onShow = vi.fn();
    render(<LanguageProvider lang={lang}><CoordinationWorkflowPanels tab="network" actor={member} model={snapshot} busy={false} onShowDirectoryExtensions={onShow} actions={{}} /></LanguageProvider>);
    const panel = within(screen.getByRole("button", { name: action }).closest("section"));
    expect(panel.getByText(notice, { exact: false })).toBeVisible();
    expect(onShow).not.toHaveBeenCalled();
    fireEvent.click(panel.getByRole("button", { name: action }));
    expect(onShow).toHaveBeenCalledOnce();
  });

  // BUG-UG-WEB-DIRECTORY-PROFILE-FORM-OVERWRITES-SAVED-20261003. The
  // profile form opened blank, Private and Disabled, and the save sends every
  // field, so changing one field silently reset the rest of the saved profile.
  it("opens the directory profile form on the saved profile and keeps untouched fields on save", () => {
    const onSaveProfile = vi.fn();
    const saved = { organizationId: "org-1", displayName: "Tamarack Local", summary: "Hospital workers", visibility: "directory", contactMode: "coordinator_routed", parentOrganizationId: "org-parent", updatedAt: "2026-10-02T12:00:00Z" };
    const actions = { onSaveProfile };
    const { rerender } = render(<CoordinationWorkflowPanels tab="network" actor={staff} model={snapshot} onShowDirectoryExtensions={vi.fn()} busy={false} actions={actions} />);
    // Before the projection answers there is nothing to seed from, so no form
    // is offered that could overwrite the saved profile; the hint points at the
    // request control that is on screen.
    expect(screen.queryByRole("button", { name: "Save profile" })).not.toBeInTheDocument();
    expect(screen.getByText(/open your saved profile for editing/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Show partner directory and activity" })).toBeVisible();
    // A refused or unconfirmed load removes that control, so the hint must not
    // point at it.
    for (const state of ["mfa_required", "unauthorized", "error"]) {
      rerender(<CoordinationWorkflowPanels tab="network" actor={staff} model={snapshot} extensions={{ ...EMPTY_COORDINATION_EXTENSIONS, state }} onShowDirectoryExtensions={vi.fn()} busy={false} actions={actions} />);
      expect(screen.queryByRole("button", { name: "Show partner directory and activity" })).not.toBeInTheDocument();
      expect(screen.queryByText(/open your saved profile for editing/)).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Save profile" })).not.toBeInTheDocument();
    }
    rerender(<CoordinationWorkflowPanels tab="network" actor={staff} model={snapshot} extensions={readyExtensions({ directory: [saved, { organizationId: "org-2", displayName: "Harbor Network", contactMode: "disabled" }] })} busy={false} actions={actions} />);
    expect(screen.getByLabelText("Display name")).toHaveValue("Tamarack Local");
    expect(screen.getByLabelText("Summary")).toHaveValue("Hospital workers");
    expect(screen.getByLabelText("Visibility")).toHaveValue("directory");
    expect(screen.getByLabelText("Contact routing")).toHaveValue("coordinator_routed");
    expect(screen.getByLabelText("Accepted parent organization ID")).toHaveValue("org-parent");
    fireEvent.change(screen.getByLabelText("Summary"), { target: { value: "Hospital and clinic workers" } });
    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
    expect(onSaveProfile.mock.calls[0][0]).toEqual({ displayName: "Tamarack Local", summary: "Hospital and clinic workers", visibility: "directory", contactMode: "coordinator_routed", parentOrganizationId: "org-parent", expectedUpdatedAt: "2026-10-02T12:00:00Z" });
    // A refreshed projection after the save re-seeds the form from the new row.
    rerender(<CoordinationWorkflowPanels tab="network" actor={staff} model={snapshot} extensions={readyExtensions({ directory: [{ ...saved, visibility: "partners", updatedAt: "2026-10-02T13:00:00Z" }] })} busy={false} actions={actions} />);
    expect(screen.getByLabelText("Visibility")).toHaveValue("partners");
  });

  it.each([
    ["en", "Network oversight activity", "Access allowed · Initiated here", "Access denied · Received here", "Access allowed · Received here", "Activity",
      ["Directory viewed", "Contact requested", "Message sent", "Resource requested", "Resource shared", "Oversight activity viewed", "Permission changed"]],
    ["es", "Actividad de supervisión de la red", "Acceso permitido · Iniciado aquí", "Acceso denegado · Recibido aquí", "Acceso permitido · Recibido aquí", "Actividad",
      ["Consulta del directorio", "Solicitud de contacto", "Envío de mensaje", "Solicitud de recurso", "Recurso compartido", "Consulta de la actividad de supervisión", "Cambio de permisos"]],
  ])("localizes Network oversight rows in %s", (lang, heading, allowed, denied, legacy, fallback, labels) => {
    const codes = ["directory_viewed", "contact_requested", "message_sent", "resource_requested", "resource_shared", "oversight_viewed", "permission_changed"];
    const createdAt = "2026-12-31T23:30:45Z";
    const networkAccessEvents = [
      ...codes.map((action, index) => ({
        id: action, action, outcome: index === 1 ? "denied" : "allowed",
        actorOrganizationId: index === 1 ? "org-2" : "org-1", createdAt,
      })),
      { id: "legacy", action: "permission_granted", outcome: "success", actorOrganizationId: "org-2", createdAt },
      { id: "missing-action", outcome: "allowed", actorOrganizationId: "org-1", createdAt },
    ];
    render(
      <LanguageProvider lang={lang}>
        <CoordinationWorkflowPanels tab="network" actor={staff} model={{ ...snapshot, networkAccessEvents }} extensions={readyExtensions()} busy={false} actions={{}} />
      </LanguageProvider>,
    );

    const panel = within(screen.getByRole("heading", { name: heading }).closest("section"));
    for (const [index, label] of labels.entries()) {
      const row = within(panel.getAllByText(label)[0].closest("article"));
      expect(row.getByText(index === 1 ? denied : allowed)).toBeVisible();
    }
    const legacyAction = lang === "es" ? "Cambio de permisos" : "Permission changed";
    const legacyRow = panel.getAllByText(legacyAction).map((node) => node.closest("article"))
      .find((row) => row?.textContent.includes(lang === "es" ? "Recibido aquí" : "Received here"));
    expect(within(legacyRow).getByText(legacy)).toBeVisible();
    expect(within(panel.getByText(fallback).closest("article")).getByText(allowed)).toBeVisible();
  });

  it("localizes legacy Network oversight tokens in Spanish", () => {
    const networkAccessEvents = [
      { id: "legacy", action: "permission_granted", outcome: "success", actorOrganizationId: "org-2", createdAt: "2026-08-01T12:00:00Z" },
      { id: "missing-action", outcome: "allowed", actorOrganizationId: "org-1", createdAt: "2026-08-01T12:00:00Z" },
    ];
    render(
      <LanguageProvider lang="es">
        <CoordinationWorkflowPanels tab="network" actor={staff} model={{ ...snapshot, networkAccessEvents }} extensions={readyExtensions()} busy={false} actions={{}} />
      </LanguageProvider>,
    );
    const panel = within(screen.getByRole("heading", { name: "Actividad de supervisión de la red" }).closest("section"));
    const legacy = panel.getByText("Cambio de permisos").closest("article");
    expect(within(legacy).getByText("Acceso permitido · Recibido aquí")).toBeVisible();
    expect(panel.queryByText("permission granted")).toBeNull();
    expect(panel.queryByText("success · Recibido aquí")).toBeNull();
    expect(panel.getByText("Actividad").closest("article")).toBeTruthy();
  });

  // UX-UG-COORDINATION-PARTNER-TIMESTAMPS-RAW-ISO-AND-UNTRANSLATED-20260920.
  // The Network tab interpolated the stored ISO-8601 createdAt straight into the
  // partner message and oversight rows, and picked the sender label and both
  // panel titles from English literals, so a Spanish reader got English copy and
  // every reader got a machine timestamp.
  it("formats Network tab stamps in the group zone and reads its message and oversight copy from the catalogue", () => {
    const createdAt = "2026-12-31T23:30:45Z";
    const model = {
      ...snapshot,
      records: [{ id: "conversation-1", kind: "network_conversation", title: "Partner planning", status: "active" }],
      messages: [
        { id: "message-1", conversationId: "conversation-1", body: "Planning update", senderOrganizationId: "org-1", createdAt },
        { id: "message-2", conversationId: "conversation-1", body: "Partner reply", senderOrganizationId: "org-2", createdAt },
      ],
      networkAccessEvents: [{ id: "event-1", action: "permission_granted", outcome: "success", actorOrganizationId: "org-2", createdAt }],
    };
    for (const [lang, stamp] of [["es", "31 dic 2026, 6:30 p. m. EST"], ["en", "Dec 31, 2026, 6:30 PM EST"]]) {
      const view = render(
        <LanguageProvider lang={lang}>
          <CoordinationWorkflowPanels tab="network" actor={staff} model={model} extensions={readyExtensions()} busy={false} actions={{}} />
        </LanguageProvider>,
      );
      const rendered = view.container.textContent;
      expect(screen.getByRole("heading", { name: translate(lang, "coordination.networkMessagesTitle") }), lang).toBeVisible();
      expect(screen.getByRole("heading", { name: translate(lang, "coordination.networkOversightTitle") }), lang).toBeVisible();
      expect.soft(rendered, lang).toContain(`${translate(lang, "coordination.networkMessageSenderSelf")} · ${stamp}`);
      expect.soft(rendered, lang).toContain(`${translate(lang, "coordination.networkMessageSenderPartner")} · ${stamp}`);
      // Two messages and one oversight event, each stamped; and nothing on the
      // page still reads as ISO-8601.
      expect.soft(rendered.split(stamp).length - 1, lang).toBe(3);
      expect(rendered, lang).not.toMatch(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/);
      view.unmount();
    }
    // The Spanish render is genuinely Spanish, and the English wording is the
    // wording the panel shipped with.
    for (const key of [
      "coordination.networkMessagesTitle", "coordination.networkOversightTitle",
      "coordination.networkMessageSenderSelf", "coordination.networkMessageSenderPartner",
    ]) {
      expect(translate("es", key), key).not.toBe(translate("en", key));
    }
    expect(translate("en", "coordination.networkMessagesTitle")).toBe("Partner message history");
    expect(translate("en", "coordination.networkOversightTitle")).toBe("Network oversight activity");
    expect(translate("en", "coordination.networkMessageSenderSelf")).toBe("Your organization");
    expect(translate("en", "coordination.networkMessageSenderPartner")).toBe("Partner organization");
  });

  it.each([
    ["en", "Resource inbox", ["Request", "Shared document", "Type unavailable"], ["Requested", "Available", "Accepted", "Declined", "Revoked", "Status unavailable"]],
    ["es", "Bandeja de recursos", ["Solicitud", "Documento compartido", "Tipo no disponible"], ["Pendiente", "Disponible", "Se aceptó", "Se rechazó", "Se revocó", "Estado no disponible"]],
  ])("labels network resource kinds and statuses in %s", (lang, heading, kinds, statuses) => {
    const resources = ["requested", "available", "accepted", "declined", "revoked", "legacy_status"].map((status, i) => ({
      id: `resource-${i}`, title: `Resource fixture ${i}`, status, toOrganizationId: staff.selectedOrganizationId,
      kind: i === 5 ? "legacy_kind" : i === 0 || i === 3 ? "request" : "share",
    }));
    render(<LanguageProvider lang={lang}><CoordinationWorkflowPanels
      tab="network" actor={staff} model={{ ...snapshot, staff: true, resources }} extensions={readyExtensions()} busy={false} actions={{}}
    /></LanguageProvider>);
    const panel = within(screen.getByRole("heading", { name: heading }).closest("section"));
    for (const [i, resource] of resources.entries()) {
      const row = within(panel.getByText(resource.title).closest("article"));
      const kind = kinds[i === 5 ? 2 : i === 0 || i === 3 ? 0 : 1];
      // Record 12826 (U03-130): the kind stays a word; the status is a toned chip after it.
      expect(row.getByText(statuses[i], { selector: ".sg-chip" })).toHaveClass(["sg-chip--due", "sg-chip--info", "sg-chip--ok", "sg-chip--neutral", "sg-chip--neutral", "sg-chip--neutral"][i]);
      expect(row.getByText(statuses[i], { selector: ".sg-chip" }).parentElement).toHaveTextContent(`${kind} ${statuses[i]}`);
      expect(row.queryAllByRole("button")).toHaveLength([2, 2, 1, 0, 0, 0][i]);
    }
  });

  it("offers a resource type only for the links whose grant admits it", () => {
    // validate_organization_coordination_resource_permission demands
    // 'resource_share' for a share and 'resource_request' for a request, so a
    // link that carries one does not carry the other, and a link that carries
    // neither cannot take a resource row at all.
    const onResource = vi.fn();
    const records = [
      { id: "link-request", kind: "network_link", title: "Request link", status: "active" },
      { id: "link-share", kind: "network_link", title: "Share link", status: "active" },
      { id: "link-message", kind: "network_link", title: "Message link", status: "active" },
    ];
    const model = { ...snapshot, records };
    const permissions = [
      { id: "grant-1", networkRecordId: "link-request", capability: "resource_request", status: "active" },
      { id: "grant-2", networkRecordId: "link-share", capability: "resource_share", status: "active" },
      { id: "grant-3", networkRecordId: "link-message", capability: "message", status: "active" },
    ];
    const panels = (extensions) => <CoordinationWorkflowPanels tab="network" actor={staff} model={model} extensions={extensions} busy={false} actions={{ onResource }} />;
    const optionsOf = (label) => within(screen.getByLabelText(label)).getAllByRole("option").map((option) => option.textContent);
    const { rerender } = render(panels(readyExtensions({ permissions })));
    expect(optionsOf("Type")).toEqual(["Request", "Share authorized document"]);
    expect(optionsOf("Network")).toEqual(["Choose a link", "Request link"]);
    fireEvent.change(screen.getByLabelText("Network"), { target: { value: "link-request" } });
    fireEvent.change(screen.getByLabelText("Type"), { target: { value: "share" } });
    expect(optionsOf("Network")).toEqual(["Choose a link", "Share link"]);
    // The request link is not carried into the share write it cannot take.
    expect(screen.getByLabelText("Network")).toHaveValue("");

    // A network with no resource grant at all is not offered the form, while
    // the panel that grants the capability stays.
    rerender(panels(readyExtensions({ permissions: [permissions[2]] })));
    expect(screen.queryByRole("heading", { name: "Resource request or share" })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Network permissions" })).toBeVisible();

    // Unknown grants never hide a link: until the deferred projection answers,
    // every active link stays offered for both types.
    rerender(panels(EMPTY_COORDINATION_EXTENSIONS));
    expect(optionsOf("Type")).toEqual(["Request", "Share authorized document"]);
    expect(optionsOf("Network")).toEqual(["Choose a link", "Request link", "Share link", "Message link"]);
    expect(onResource).not.toHaveBeenCalled();
  });

  it.each([
    ["en", "Invitations", ["Coalition", "Network link", "Coalition campaign", "Committee", "Merger plan", "Type unavailable"], ["Worker", "Partner", "Approver", "Observer", "Owner", "Role unavailable"]],
    ["es", "Invitaciones", ["Coalición", "Vínculo de red", "Campaña de coalición", "Comité", "Plan de fusión", "Tipo no disponible"], ["Trabajador", "Asociada", "Con permiso para aprobar", "Observadora", "Titular", "Rol no disponible"]],
  ])("labels coalition invitation kinds and roles in %s", (lang, heading, kinds, roles) => {
    const roleCodes = ["member", "partner", "approver", "observer", "owner", "legacy_role"];
    const invitations = ["coalition", "network_link", "coalition_campaign", "committee", "merger_plan", "legacy_kind"].map((kind, i) => ({
      recordId: `fixture-${i}`, title: `Invite fixture ${i}`, kind, role: roleCodes[i],
    }));
    render(<LanguageProvider lang={lang}><CoordinationWorkflowPanels
      tab="coalitions" actor={staff} model={snapshot} extensions={readyExtensions({ invitations })} busy={false} actions={{}}
    /></LanguageProvider>);
    const panel = within(screen.getByRole("heading", { name: heading }).closest("section"));
    for (const [i, invitation] of invitations.entries()) {
      const row = within(panel.getByText(invitation.title).closest("article"));
      expect(row.getByText(`${kinds[i]} · ${roles[i]}`)).toBeVisible();
      expect(row.getAllByRole("button")).toHaveLength(2);
    }
  });

  it("offers coalition invitations and outreach only to the hats their RPCs admit", async () => {
    const invitations = [{ recordId: "coalition-1", title: "Statewide coalition", kind: "coalition", role: "approver" }];
    const model = {
      ...snapshot,
      staff: true,
      records: [
        { id: "coalition-1", kind: "coalition", title: "Statewide coalition", status: "active", organizationId: "org-1" },
        { id: "campaign-1", kind: "mobilization_campaign", title: "Door knock", status: "active" },
      ],
    };
    const hats = { steward: [false, true], advisor: [false, false], coordinator: [true, true], admin: [true, true], vp: [true, true] };
    for (const [hat, [invite, outreach]] of Object.entries(hats)) {
      const actor = buildCoordinationActor({ ...member, selectedHat: hat, organizationRoles: [hat] });
      expect(canPerformCoordinationIntent(actor, "inviteOrganization"), hat).toBe(invite);
      expect(canPerformCoordinationIntent(actor, "respondParticipant"), hat).toBe(invite);
      expect(canPerformCoordinationIntent(actor, "outreach"), hat).toBe(outreach);
      const { unmount } = render(<CoordinationWorkflowPanels tab="coalitions" actor={actor} model={model} extensions={readyExtensions({ invitations })} busy={false} actions={{}} />);
      const invitationPanel = screen.getByRole("heading", { name: "Invitations" }).closest("section");
      expect(invitationPanel, hat).toBeVisible();
      expect(within(invitationPanel).getByText("Statewide coalition"), hat).toBeVisible();
      expect(within(invitationPanel).getByText("Coalition · Approver"), hat).toBeVisible();
      expect(screen.queryByRole("button", { name: "Accept" }) !== null, hat).toBe(invite);
      expect(screen.queryByRole("button", { name: "Decline" }) !== null, hat).toBe(invite);
      expect(screen.queryByRole("button", { name: "Send invitation" }) !== null, hat).toBe(invite);
      unmount();
      const desk = render(<OrganizationCoordinationDesk actor={actor} model={model} status="ready" />);
      fireEvent.click(screen.getByRole("tab", { name: "Mobilize" }));
      expect(screen.queryByRole("button", { name: "Record" }) !== null, hat).toBe(outreach);
      desk.unmount();
      const adapter = createOrganizationCoordinationAdapter({ rpc: vi.fn().mockResolvedValue({ data: {}, error: null }) });
      const calls = [["inviteOrganization", [{}], invite], ["respondParticipant", ["coalition-1", true], invite], ["outreach", [{}], outreach]];
      for (const [method, args, allowed] of calls) {
        const result = adapter[method](actor, ...args);
        if (allowed) await expect(result).resolves.toBeDefined();
        else await expect(result).rejects.toMatchObject({ code: "42501" });
      }
    }
  });

  it.each([
    ["en", "Export runs", "rows", ["Ready", "Expired", "Queued", "Running", "Failed", "Delivered", "Not configured", "Skipped", "Status unavailable"], ["In-app download", "Email link", "SFTP", "Delivery method unavailable"], "Format unavailable", "Dataset unavailable", "Coordination records"],
    ["es", "Exportaciones", "filas", ["Lista", "Vencida", "En cola", "En curso", "Fallida", "Entregada", "Sin configurar", "Omitida", "Estado no disponible"], ["Descarga en la aplicación", "Enlace por correo", "SFTP", "Método de entrega no disponible"], "Formato no disponible", "Conjunto de datos no disponible", "Registros de coordinación"],
  ])("labels known, unfamiliar and missing export run metadata in %s", (lang, heading, rows, statuses, deliveryLabels, formatUnavailable, datasetUnavailable, defaultDataset) => {
    const statusCodes = ["ready", "expired", "queued", "running", "failed", "delivered", "not_configured", "skipped", "legacy_status"];
    const modeIndex = [0, 0, 1, 2, 0, 1, 2, 1, 3];
    const modes = ["internal_download", "email_unset", "sftp_unset", "legacy_delivery"];
    const exportRuns = statusCodes.map((status, i) => ({
      id: `run-${i}`, format: i === 8 ? "legacy_format" : "csv", status, rowCount: i + 1, deliveryMode: modes[modeIndex[i]],
      dataset: i === 8 ? "legacy_dataset" : undefined,
    }));
    exportRuns.push({ id: "missing", format: null, status: "not_configured", deliveryMode: null, rowCount: 0 });
    const admin = buildCoordinationActor({ ...staff, selectedHat: "admin", organizationRoles: ["admin"] });
    render(<LanguageProvider lang={lang}><CoordinationWorkflowPanels
      tab="operations" actor={admin} model={{ ...snapshot, exportRuns }} extensions={readyExtensions()} busy={false} actions={{}}
    /></LanguageProvider>);
    const cards = within(screen.getByRole("heading", { name: heading }).closest("section")).getAllByRole("article");
    expect(cards).toHaveLength(exportRuns.length);
    for (const [i, card] of cards.slice(0, statusCodes.length).entries()) {
      const row = within(card);
      expect(row.getByText(`${i === 8 ? formatUnavailable : "CSV"} · ${statuses[i]}`)).toBeVisible();
      expect(row.getByText(`${i + 1} ${rows} · ${deliveryLabels[modeIndex[i]]}`)).toBeVisible();
      expect(row.queryAllByRole("button")).toHaveLength([0, 5, 6].includes(i) ? 2 : 0);
    }
    expect(within(cards[8]).getByText(datasetUnavailable)).toBeVisible();
    const missing = within(cards.at(-1));
    expect(missing.getByText(`${formatUnavailable} · ${statuses[6]}`)).toBeVisible();
    expect(missing.getByText(`0 ${rows} · ${deliveryLabels[3]}`)).toBeVisible();
    expect(missing.getByText(defaultDataset)).toBeVisible();
    expect(missing.queryByRole("button")).not.toBeInTheDocument();
  });

  it("offers export, profile, and permission controls only to the hats their RPCs admit", async () => {
    // canManageCoordination admits steward and advisor, but run_organization_coordination_export,
    // get_organization_coordination_export_payload, upsert_organization_network_profile and
    // set_organization_network_permission each narrow to coordinator/admin/vp. The desk must not
    // render those four controls to a hat the server always refuses, and the adapter must refuse a
    // hand-built call the same way. (BUG-UG-COORDINATION-STEWARD-ADVISOR-WRITE-ACCESS-20260920)
    const schedule = { id: "export-1", kind: "network_export_schedule", title: "Weekly export", status: "active", visibility: "staff", config: { format: "json" } };
    const model = {
      ...snapshot,
      staff: true,
      records: [
        schedule,
        { id: "network-1", kind: "network_link", title: "Accepted link", status: "active" },
        { id: "campaign-1", kind: "mobilization_campaign", title: "Door knock", status: "active" },
      ],
      exportRuns: [{ id: "run-1", format: "json", status: "ready", rowCount: 4, deliveryMode: "internal_download" }],
    };
    const CONTROL = /^(Run export|Download export|Save profile|Grant permission)$/;
    const hats = { steward: false, advisor: false, coordinator: true, admin: true, vp: true };
    for (const [hat, admitted] of Object.entries(hats)) {
      const actor = buildCoordinationActor({ ...member, selectedHat: hat, organizationRoles: [hat] });
      for (const intent of ["runExport", "downloadExport", "saveProfile", "setPermission"]) {
        expect(canPerformCoordinationIntent(actor, intent), `${hat}:${intent}`).toBe(admitted);
      }
      const { unmount } = render(<OrganizationCoordinationDesk actor={actor} model={model} status="ready" />);
      fireEvent.click(screen.getByRole("tab", { name: "Operations" }));
      const panel = within(screen.getByRole("tabpanel"));
      // The schedule card itself stays on the desk for every staff hat; only the
      // export control on it narrows.
      expect(panel.getByRole("heading", { name: "Weekly export" }), hat).toBeVisible();
      expect(panel.queryAllByRole("button", { name: CONTROL }).length > 0, hat).toBe(admitted);
      if (admitted) expect(panel.getByRole("button", { name: "Run export" }), hat).toBeVisible();
      fireEvent.click(screen.getByRole("tab", { name: "Network" }));
      expect(screen.queryAllByRole("button", { name: CONTROL }).length > 0, hat).toBe(admitted);
      fireEvent.click(screen.getByRole("tab", { name: "Mobilize" }));
      // The outreach composer is the control a steward hat keeps, proving the rest
      // of the desk authorized for the hat is unchanged.
      if (hat === "steward") expect(screen.getByRole("button", { name: "Record" })).toBeVisible();
      unmount();
      const adapter = createOrganizationCoordinationAdapter({ rpc: vi.fn().mockResolvedValue({ data: {}, error: null }) });
      const calls = [
        ["runExport", ["export-1", "json"]],
        ["loadExportPayload", ["run-1"]],
        ["saveProfile", [{ displayName: "Network" }]],
        ["setPermission", [{ networkRecordId: "network-1" }]],
      ];
      for (const [method, args] of calls) {
        const result = adapter[method](actor, ...args);
        if (admitted) await expect(result).resolves.toBeDefined();
        else await expect(result).rejects.toMatchObject({ code: "42501" });
      }
    }
    // The coordinator's Run export press sends the schedule's stored json format,
    // not the csv default, and an unknown format never leaves the client.
    const rpc = vi.fn(async (name, args) => ({ data: { ok: true, name, args }, error: null }));
    const adapter = createOrganizationCoordinationAdapter({ rpc });
    await adapter.runExport(staff, "export-1", "json");
    expect(rpc).toHaveBeenCalledWith("run_organization_coordination_export", expect.objectContaining({ p_format: "json" }));
    await expect(adapter.runExport(staff, "export-1", "xml")).rejects.toMatchObject({ code: "22023" });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(COORDINATION_EXPORT_FORMATS).toEqual(["csv", "json"]);
  });

  it("operates coalition membership, decisions, merger reviews, and execution", async () => {
    const actions = Object.fromEntries([
      "onInviteOrganization", "onRespondParticipant", "onAssignParticipant",
      "onProposeCoalitionDecision", "onVoteCoalitionDecision", "onReviewMergeMatch", "onExecuteMerge",
      "onDownloadExport",
    ].map((name) => [name, vi.fn()]));
    actions.onSearchMembers = vi.fn().mockResolvedValue(memberSearchResults);
    const extensions = readyExtensions({
      invitations: [{ recordId: "coalition-1", title: "Statewide coalition", kind: "coalition", role: "approver" }],
    });
    const model = {
      ...snapshot,
      records: [
        { id: "coalition-1", kind: "coalition", title: "Statewide coalition", status: "active", organizationId: "org-1" },
        { id: "campaign-1", kind: "coalition_campaign", title: "Joint campaign", status: "active" },
        { id: "work-1", parentId: "campaign-1", kind: "coalition_work_item", title: "Field action", status: "draft" },
        { id: "committee-1", kind: "committee", title: "Safety committee", status: "active" },
      ],
      coalitionDecisions: [{ id: "decision-1", title: "Authorize field action", rationale: "Shared scope", action: "authorize_work", status: "open", approvals: 1, requiredApprovals: 2 }],
    };
    const { rerender } = render(<CoordinationWorkflowPanels tab="coalitions" actor={staff} model={model} extensions={extensions} busy={false} actions={actions} />);
    fireEvent.click(screen.getByRole("button", { name: "Accept" }));
    fireEvent.click(screen.getByRole("button", { name: "Decline" }));
    fireEvent.change(screen.getByLabelText("Coalition"), { target: { value: "coalition-1" } });
    fireEvent.change(screen.getByLabelText("Organization ID"), { target: { value: "org-2" } });
    fireEvent.click(screen.getByRole("button", { name: "Send invitation" }));
    fireEvent.change(screen.getByLabelText("Work record"), { target: { value: "committee-1" } });
    await selectPickerMember(screen, "member-1");
    fireEvent.click(screen.getByRole("button", { name: "Add worker" }));
    fireEvent.change(screen.getByLabelText("Decision campaign"), { target: { value: "campaign-1" } });
    fireEvent.change(screen.getByLabelText("Work item"), { target: { value: "work-1" } });
    fireEvent.change(screen.getByLabelText("Decision title"), { target: { value: "Authorize work" } });
    fireEvent.change(screen.getByLabelText("Action"), { target: { value: "pause_work" } });
    fireEvent.change(screen.getByLabelText("Approval threshold"), { target: { value: "2" } });
    fireEvent.change(screen.getByLabelText("Rationale"), { target: { value: "Two partners must approve" } });
    fireEvent.click(screen.getByRole("button", { name: "Open decision" }));
    fireEvent.click(screen.getByRole("button", { name: "Approve Authorize field action" }));
    fireEvent.click(screen.getByRole("button", { name: "Reject Authorize field action" }));
    expect(actions.onAssignParticipant).toHaveBeenCalledWith(expect.objectContaining({ role: "committee_member" }), expect.any(Function));
    expect(actions.onVoteCoalitionDecision).toHaveBeenCalledTimes(2);

    const operations = {
      ...model,
      records: [{ id: "plan-1", kind: "merger_plan", title: "Reviewed plan", status: "active", organizationId: "org-2", partnerOrganizationId: "org-1" }],
      exportRuns: [{ id: "run-1", format: "csv", status: "ready", rowCount: 20, deliveryMode: "internal_download" }],
    };
    const operationsExtensions = readyExtensions({ mergeJobs: [{ id: "job-1", status: "queued", approvedMatchCount: 3 }] });
    const admin = buildCoordinationActor({ ...staff, selectedHat: "admin", organizationRoles: ["admin"] });
    rerender(<CoordinationWorkflowPanels tab="operations" actor={admin} model={operations} extensions={operationsExtensions} busy={false} actions={actions} />);
    fireEvent.change(screen.getByLabelText("Accepted plan"), { target: { value: "plan-1" } });
    fireEvent.change(screen.getByLabelText("Source worker ID"), { target: { value: "member-1" } });
    fireEvent.change(screen.getByLabelText("Target worker ID"), { target: { value: "member-2" } });
    fireEvent.change(screen.getByLabelText("Decision"), { target: { value: "rejected" } });
    fireEvent.click(screen.getByRole("button", { name: "Save review" }));
    fireEvent.click(screen.getByRole("button", { name: "Execute exact mapping plan" }));
    fireEvent.click(screen.getByRole("button", { name: "Download export" }));
    expect(actions.onReviewMergeMatch).toHaveBeenCalledWith(expect.objectContaining({ decision: "rejected" }), expect.any(Function));
    expect(actions.onExecuteMerge).toHaveBeenCalledWith(expect.objectContaining({ sourceOrganizationId: "org-2", targetOrganizationId: "org-1" }));
    expect(actions.onDownloadExport).toHaveBeenCalledWith("run-1");
  });

  it.each([
    ["en", "worker help", "Office hours"],
    ["es", "Ayuda para trabajadores", "Horario de atención"],
  ])("shows the chapter editor's section and page choices in %s", (lang, sectionTitle, pageTitle) => {
    const admin = buildCoordinationActor({ ...chapterStaff, selectedHat: "admin", organizationRoles: ["admin"] });
    const model = {
      ...snapshot,
      micrositeEditor: {
        state: "ready", chapterCode: "wor",
        sections: [
          { slug: "help", titleEn: "worker help", titleEs: "Ayuda para trabajadores" },
          { slug: "archive", titleEn: "Archive" },
        ],
        pages: [
          { sectionSlug: "help", slug: "hours", titleEn: "Office hours", titleEs: "Horario de atención" },
          { sectionSlug: "archive", slug: "notices", titleEn: "Past notices" },
        ],
      },
    };
    render(<LanguageProvider lang={lang}><CoordinationWorkflowPanels tab="chapter" actor={admin} model={model} busy={false} actions={{}} /></LanguageProvider>);
    fireEvent.click(screen.getByText(translate(lang, "coordination.panel.manageSections")));
    expect(screen.getByRole("option", { name: sectionTitle })).toHaveValue("help");
    expect(screen.getByRole("option", { name: "Archive" })).toHaveValue("archive");
    expect(screen.getAllByRole("option", { name: pageTitle }).map((option) => option.value)).toEqual(["help/hours", "help/hours"]);
    expect(screen.getAllByRole("option", { name: "Past notices" }).map((option) => option.value)).toEqual(["archive/notices", "archive/notices"]);
  });

  it("operates chapter hierarchy, attachments, takeover, and coverage states", async () => {
    const actions = Object.fromEntries([
      "onSaveChapterProfile", "onSaveMicrositeSection", "onSaveMicrositePage", "onAttachPublicPageDocument", "onTakeOverPublicPage",
    ].map((name) => [name, vi.fn()]));
    actions.onRecommendCoverage = vi.fn()
      .mockResolvedValueOnce({ state: "covered", recommendedUserId: "member-1" })
      .mockResolvedValueOnce({ state: "uncovered" });
    const admin = buildCoordinationActor({ ...chapterStaff, selectedHat: "admin", organizationRoles: ["admin"] });
    const model = {
      ...snapshot,
      micrositeEditor: {
        state: "ready", chapterCode: "wor",
        sections: [{ slug: "help", titleEn: "Help" }],
        pages: [{ sectionSlug: "help", slug: "hours", titleEn: "Hours" }],
        attachments: [{ id: "attachment-1", label: "Guide", sectionSlug: "help", pageSlug: "hours" }],
      },
    };
    const { rerender } = render(<CoordinationWorkflowPanels tab="chapter" actor={admin} model={model} busy={false} actions={actions} />);
    fireEvent.click(screen.getByRole("button", { name: "Find available committee contact" }));
    await waitFor(() => expect(screen.getByText("A committee member is covered at this time.")).toBeVisible());
    expect(document.body.innerHTML).not.toContain("member-1");
    fireEvent.click(screen.getByText("Manage sections and pages"));
    for (const [label, value] of [
      ["Section in the web address", "new-section"], ["English title", "Help"], ["Spanish title", "Ayuda"],
      ["English summary", "Public help"], ["Spanish summary", "Ayuda pública"],
    ]) fireEvent.change(screen.getAllByLabelText(label)[0], { target: { value } });
    fireEvent.click(screen.getByLabelText("Publish section"));
    fireEvent.click(screen.getByRole("button", { name: "Save section" }));
    fireEvent.change(screen.getByLabelText("Section", { selector: "select" }), { target: { value: "help" } });
    fireEvent.change(screen.getByLabelText("Page in the web address"), { target: { value: "new-page" } });
    const englishTitles = screen.getAllByLabelText("English title");
    const spanishTitles = screen.getAllByLabelText("Spanish title");
    fireEvent.change(englishTitles[1], { target: { value: "New page" } });
    fireEvent.change(spanishTitles[1], { target: { value: "Nueva página" } });
    fireEvent.change(screen.getByLabelText("English body"), { target: { value: "English body" } });
    fireEvent.change(screen.getByLabelText("Spanish body"), { target: { value: "Texto español" } });
    fireEvent.click(screen.getByLabelText("Publish page"));
    fireEvent.click(screen.getByRole("button", { name: "Save page" }));
    // A guard, not a regression test: with no page chosen, a
    // submitted attachment or takeover form sends nothing, on Main and here; it
    // keeps the forms' own no-page return covered.
    fireEvent.submit(screen.getByRole("button", { name: "Attach document" }).closest("form"));
    fireEvent.submit(screen.getByRole("button", { name: "Take over page" }).closest("form"));
    expect(actions.onAttachPublicPageDocument).not.toHaveBeenCalled();
    expect(actions.onTakeOverPublicPage).not.toHaveBeenCalled();
    const pageSelects = screen.getAllByLabelText("Page", { selector: "select" });
    fireEvent.change(pageSelects[0], { target: { value: "help/hours" } });
    fireEvent.change(screen.getByLabelText("Published document ID"), { target: { value: "document-1" } });
    fireEvent.change(screen.getByLabelText("Public label"), { target: { value: "Office guide" } });
    fireEvent.click(screen.getByRole("button", { name: "Attach document" }));
    fireEvent.change(pageSelects[1], { target: { value: "help/hours" } });
    fireEvent.change(screen.getByLabelText("Audited reason"), { target: { value: "Ownership handoff" } });
    fireEvent.click(screen.getByRole("button", { name: "Take over page" }));
    expect(actions.onSaveMicrositePage).toHaveBeenCalledWith(expect.objectContaining({ published: true }), expect.any(Function));
    expect(actions.onAttachPublicPageDocument).toHaveBeenCalledWith(expect.objectContaining({ pageSlug: "hours" }), expect.any(Function));
    expect(actions.onTakeOverPublicPage).toHaveBeenCalledWith(expect.objectContaining({ reason: "Ownership handoff" }), expect.any(Function));

    rerender(<CoordinationWorkflowPanels tab="chapter" actor={admin} model={{ ...model, micrositeEditor: { state: "missing" } }} busy={false} actions={actions} />);
    // The editor no longer dead-ends on the missing profile: the panel now carries
    // the working create-and-publish control itself, bound to the caller's chapter.
    expect(screen.getByRole("heading", { name: "Public campaign profile" })).toBeVisible();
    expect(screen.queryByText(/Create and publish the campaign/)).not.toBeInTheDocument();
    for (const [label, value] of [
      ["English title", "Harborview Care United"], ["Spanish title", "Harborview Care United"],
      ["English summary", "Public campaign profile."], ["Spanish summary", "Perfil público de la campaña."],
    ]) fireEvent.change(screen.getAllByLabelText(label)[0], { target: { value } });
    fireEvent.click(screen.getByLabelText("Publish campaign profile"));
    fireEvent.click(screen.getByRole("button", { name: "Save campaign profile" }));
    expect(actions.onSaveChapterProfile).toHaveBeenCalledWith(expect.objectContaining({ chapterCode: "wor", published: true }), expect.any(Function));
    fireEvent.click(screen.getByRole("button", { name: "Find available committee contact" }));
    await waitFor(() => expect(screen.getByText("No committee member is covered at this time.")).toBeVisible());
  });

  it("reports a coverage refusal on the Chapter tab without a raw identifier or an unhandled rejection", async () => {
    const recommendedUserId = "7f3c2a91-6b0e-4d54-9c18-2e0a1b4d8f33";
    const unhandled = [];
    const onProcess = (reason) => { unhandled.push(reason); };
    process.on("unhandledRejection", onProcess);
    try {
      const memberWithChapter = buildCoordinationActor({ ...member, chapterId: "wor" });
      const actions = {
        onRecommendCoverage: vi.fn()
          .mockRejectedValueOnce(new Error("chapter coverage unavailable"))
          .mockResolvedValueOnce({ state: "covered", recommendedUserId }),
      };
      render(<CoordinationWorkflowPanels tab="chapter" actor={memberWithChapter} model={snapshot} busy={false} actions={actions} />);
      fireEvent.click(screen.getByRole("button", { name: "Find available committee contact" }));
      await waitFor(() => expect(screen.getByText("Coverage could not be checked. Try again.")).toHaveAttribute("aria-live", "polite"));
      expect(document.body.innerHTML).not.toContain("chapter coverage unavailable");
      fireEvent.click(screen.getByRole("button", { name: "Find available committee contact" }));
      await waitFor(() => expect(screen.getByText("A committee member is covered at this time.")).toBeVisible());
      expect(document.body.innerHTML).not.toContain(recommendedUserId);
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(unhandled).toHaveLength(0);
    } finally {
      process.off("unhandledRejection", onProcess);
    }
  });

  it("shows no create-profile control or instruction to a hat that cannot publish", () => {
    // UX-UG-HALF-DONE-THE-MICROSITE-HIERARCHY-EDITOR-DEAD-ENDS-AT-PUBLIC-CHAPTER-PROFILE-20260921
    // regression: no role sees a 'Create and publish…' instruction without an
    // adjacent working control. A member hat mounts the same missing editor and
    // must see neither the sentence nor the staff-only form.
    const actions = { onSaveChapterProfile: vi.fn() };
    const model = { ...snapshot, staff: false, micrositeEditor: { state: "missing" } };
    render(<CoordinationWorkflowPanels tab="chapter" actor={member} model={model} busy={false} actions={actions} />);
    expect(screen.queryByRole("button", { name: "Save campaign profile" })).not.toBeInTheDocument();
    expect(screen.queryByText(/Create and publish the campaign/)).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Public campaign profile" })).not.toBeInTheDocument();
    expect(actions.onSaveChapterProfile).not.toHaveBeenCalled();
  });

  it("keeps the profile editable and publishable after a draft save in the ready state", () => {
    // UX-UG-HALF-DONE-THE-MICROSITE-HIERARCHY-EDITOR-DEAD-ENDS-AT-PUBLIC-CHAPTER-PROFILE-20260921
    // Regression: saving the create form with the publish
    // checkbox unchecked saved a draft and flipped the editor to ready, where no
    // edit/publish control existed — the profile was stuck unpublished. The ready
    // state must carry the same form, prefilled from the projection's profile.
    // Label queries use [0] because the ready hierarchy panel still mounts the
    // empty section form with the same English/Spanish title and summary labels.
    const onSaveChapterProfile = vi.fn();
    const profile = {
      titleEn: "Harborview Care United", titleEs: "Harborview Care United",
      bodyEn: "Draft profile body", bodyEs: "Cuerpo del borrador",
      published: false, updatedAt: "2026-09-21T12:00:00.000Z",
    };
    const model = {
      ...snapshot,
      staff: true,
      micrositeEditor: { state: "ready", chapterCode: "wor", profile, sections: [], pages: [], attachments: [], takeovers: [] },
    };
    render(<CoordinationWorkflowPanels tab="chapter" actor={chapterStaff} model={model} busy={false} actions={{ onSaveChapterProfile }} />);
    expect(screen.getByText(/unpublished draft/)).toBeVisible();
    expect(screen.getAllByLabelText("English title")[0]).toHaveValue("Harborview Care United");
    expect(screen.getAllByLabelText("Spanish title")[0]).toHaveValue("Harborview Care United");
    expect(screen.getAllByLabelText("English summary")[0]).toHaveValue("Draft profile body");
    expect(screen.getAllByLabelText("Spanish summary")[0]).toHaveValue("Cuerpo del borrador");
    const publish = screen.getByLabelText("Publish campaign profile");
    expect(publish).not.toBeChecked();
    fireEvent.click(publish);
    fireEvent.click(screen.getByRole("button", { name: "Save campaign profile" }));
    expect(onSaveChapterProfile).toHaveBeenCalledWith(expect.objectContaining({
      chapterCode: "wor", titleEn: "Harborview Care United", bodyEn: "Draft profile body", published: true,
      expectedUpdatedAt: "2026-09-21T12:00:00.000Z", expectedMissing: false,
    }), expect.any(Function));
  });

  it("arms the expected profile version on edits so a stale second-editor save is refused", async () => {
    // Two staff load the same profile at T0; the
    // first save must not be silently overwritten by the second editor's stale
    // T0 form. The ready-state form must submit the updatedAt the editor
    // projected at load, and the adapter must forward it as the RPC's
    // p_expected_updated_at guard; the create (missing) state has no projected
    // profile and therefore expects no version.
    const onSaveChapterProfile = vi.fn();
    const profile = {
      titleEn: "Harborview Care United", titleEs: "Harborview Care United",
      bodyEn: "Published body", bodyEs: "Cuerpo publicado",
      published: true, updatedAt: "2026-09-21T13:00:00.000Z",
    };
    const model = {
      ...snapshot,
      staff: true,
      micrositeEditor: { state: "ready", chapterCode: "wor", profile, sections: [], pages: [], attachments: [], takeovers: [] },
    };
    render(<CoordinationWorkflowPanels tab="chapter" actor={chapterStaff} model={model} busy={false} actions={{ onSaveChapterProfile }} />);
    fireEvent.click(screen.getByRole("button", { name: "Save campaign profile" }));
    expect(onSaveChapterProfile).toHaveBeenCalledWith(expect.objectContaining({
      chapterCode: "wor", expectedUpdatedAt: "2026-09-21T13:00:00.000Z",
    }), expect.any(Function));
    const rpc = vi.fn(async (name, args) => ({ data: { ok: true, name, args }, error: null }));
    const adapter = createOrganizationCoordinationAdapter({ rpc });
    await adapter.saveChapterProfile(chapterStaff, {
      chapterCode: "wor", titleEn: "Harborview Care United", titleEs: "Harborview Care United",
      bodyEn: "New copy", bodyEs: "Nuevo texto", published: true,
      expectedUpdatedAt: "2026-09-21T13:00:00.000Z",
    });
    expect(rpc).toHaveBeenCalledWith("upsert_public_chapter_profile", expect.objectContaining({
      p_chapter_code: "wor", p_expected_updated_at: "2026-09-21T13:00:00.000Z", p_expected_missing: false,
    }));
    await adapter.saveChapterProfile(chapterStaff, {
      chapterCode: "wor", titleEn: "Harborview Care United", titleEs: "Harborview Care United",
      bodyEn: "First create", bodyEs: "Primera creación", published: false,
      expectedMissing: true,
    });
    expect(rpc).toHaveBeenLastCalledWith("upsert_public_chapter_profile", expect.objectContaining({
      p_expected_updated_at: null, p_expected_missing: true,
    }));
  });

  it("offers the create form with no expected version while the profile is missing", () => {
    const onSaveChapterProfile = vi.fn();
    const model = {
      ...snapshot,
      staff: true,
      micrositeEditor: { state: "missing", chapterCode: "wor", sections: [], pages: [], attachments: [], takeovers: [] },
    };
    render(<CoordinationWorkflowPanels tab="chapter" actor={chapterStaff} model={model} busy={false} actions={{ onSaveChapterProfile }} />);
    fireEvent.change(screen.getByLabelText("English title"), { target: { value: "Harborview" } });
    fireEvent.change(screen.getByLabelText("Spanish title"), { target: { value: "Harborview" } });
    fireEvent.change(screen.getByLabelText("English summary"), { target: { value: "English profile" } });
    fireEvent.change(screen.getByLabelText("Spanish summary"), { target: { value: "Perfil español" } });
    fireEvent.click(screen.getByRole("button", { name: "Save campaign profile" }));
    expect(onSaveChapterProfile).toHaveBeenCalledWith(expect.objectContaining({
      chapterCode: "wor", published: false, expectedUpdatedAt: null, expectedMissing: true,
    }), expect.any(Function));
  });

  it("keeps the ready editor profile through adapter snapshot normalization", async () => {
    // get_public_chapter_microsite_editor returns
    // profile, but normalizeCoordinationSnapshot dropped it, so the ready-state
    // edit/publish panel never rendered after a draft save.
    const profile = {
      titleEn: "Harborview Care United", titleEs: "Harborview Care United",
      bodyEn: "Draft profile body", bodyEs: "Cuerpo del borrador",
      published: false, updatedAt: "2026-09-21T12:00:00.000Z",
    };
    const rpc = vi.fn(async (name) => ({
      data: name === "get_organization_coordination_snapshot"
        ? snapshot
        : name === "get_public_chapter_microsite_editor"
          ? { state: "ready", chapterCode: "wor", profile, sections: [], pages: [], attachments: [], takeovers: [] }
          : name === "list_organization_coordination_messages"
            ? { messages: [], nextCursor: null }
            : name === "list_organization_network_access_events" || name === "get_organization_coalition_decisions"
              ? []
              : { state: "ready", organizationId: "org-1" },
      error: null,
    }));
    const adapter = createOrganizationCoordinationAdapter({ rpc });
    const loaded = await adapter.load(chapterStaff);
    expect(loaded.micrositeEditor.profile).toEqual(profile);
    const onSaveChapterProfile = vi.fn();
    render(<CoordinationWorkflowPanels tab="chapter" actor={chapterStaff} model={loaded} busy={false} actions={{ onSaveChapterProfile }} />);
    expect(screen.getByText(/unpublished draft/)).toBeVisible();
    expect(screen.getAllByLabelText("English title")[0]).toHaveValue("Harborview Care United");
  });

  it("does not offer profile save when organization staff have no chapter assignment", () => {
    const onSaveChapterProfile = vi.fn();
    const model = { ...snapshot, staff: true, micrositeEditor: { state: "missing" } };
    render(<CoordinationWorkflowPanels tab="chapter" actor={staff} model={model} busy={false} actions={{ onSaveChapterProfile }} />);
    expect(screen.getByText(/Select or assign a campaign/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Save campaign profile" })).not.toBeInTheDocument();
    expect(onSaveChapterProfile).not.toHaveBeenCalled();
  });

  it("resets unsaved profile copy when staff switch from one missing chapter to another", () => {
    const onSaveChapterProfile = vi.fn();
    const missing = (chapterCode) => ({
      ...snapshot,
      staff: true,
      micrositeEditor: { state: "missing", chapterCode, sections: [], pages: [], attachments: [], takeovers: [] },
    });
    const actorA = buildCoordinationActor({ ...chapterStaff, chapterId: "wor" });
    const actorB = buildCoordinationActor({ ...chapterStaff, chapterId: "bos" });
    const { rerender } = render(
      <CoordinationWorkflowPanels tab="chapter" actor={actorA} model={missing("wor")} busy={false} actions={{ onSaveChapterProfile }} />,
    );
    fireEvent.change(screen.getByLabelText("English title"), { target: { value: "Harborview draft" } });
    expect(screen.getByLabelText("English title")).toHaveValue("Harborview draft");
    rerender(
      <CoordinationWorkflowPanels tab="chapter" actor={actorB} model={missing("bos")} busy={false} actions={{ onSaveChapterProfile }} />,
    );
    expect(screen.getByLabelText("English title")).toHaveValue("");
    fireEvent.change(screen.getByLabelText("English title"), { target: { value: "Boston draft" } });
    fireEvent.change(screen.getByLabelText("Spanish title"), { target: { value: "Boston draft" } });
    fireEvent.change(screen.getByLabelText("English summary"), { target: { value: "Summary" } });
    fireEvent.change(screen.getByLabelText("Spanish summary"), { target: { value: "Resumen" } });
    fireEvent.click(screen.getByRole("button", { name: "Save campaign profile" }));
    expect(onSaveChapterProfile).toHaveBeenCalledWith(expect.objectContaining({
      chapterCode: "bos", titleEn: "Boston draft",
    }), expect.any(Function));
  });

  it("offers no profile write while the microsite editor projection is degraded", () => {
    // When get_public_chapter_microsite_editor
    // fails, adapter.load() substitutes the empty 'missing' editor, which is
    // indistinguishable from a real missing profile except through
    // degradedProjections. The blank create form then let a submit overwrite an
    // existing profile whose copy could not be read, so a degraded editor must
    // render retry-only copy with no profile write control.
    const onSaveChapterProfile = vi.fn();
    const model = {
      ...snapshot,
      staff: true,
      degradedProjections: ["micrositeEditor"],
      micrositeEditor: { state: "missing", chapterCode: "wor", sections: [], pages: [], attachments: [], takeovers: [] },
    };
    render(<CoordinationWorkflowPanels tab="chapter" actor={chapterStaff} model={model} busy={false} actions={{ onSaveChapterProfile }} />);
    expect(screen.getByText(/could not be loaded/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Save campaign profile" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Publish campaign profile")).not.toBeInTheDocument();
    expect(onSaveChapterProfile).not.toHaveBeenCalled();
  });

  it("shows the published profile status and prefilled publish checkbox in the ready state", () => {
    const onSaveChapterProfile = vi.fn();
    const model = {
      ...snapshot,
      staff: true,
      micrositeEditor: {
        state: "ready", chapterCode: "wor",
        profile: {
          titleEn: "Harborview Care United", titleEs: "Harborview Care United",
          bodyEn: "Published body", bodyEs: "Cuerpo publicado",
          published: true, updatedAt: "2026-09-21T13:00:00.000Z",
        },
        sections: [], pages: [], attachments: [], takeovers: [],
      },
    };
    render(<CoordinationWorkflowPanels tab="chapter" actor={chapterStaff} model={model} busy={false} actions={{ onSaveChapterProfile }} />);
    expect(screen.getByText(/is published on the public microsite/)).toBeVisible();
    expect(screen.getByLabelText("Publish campaign profile")).toBeChecked();
    expect(screen.getAllByLabelText("English summary")[0]).toHaveValue("Published body");
  });

  it.each([
    ["en", "Mission badges", ["Bronze", "Silver", "Gold"]],
    ["es", "Insignias de misiones", ["Bronce", "Plata", "Oro"]],
  ])("uses localized mission badge tiers in %s", (lang, heading, labels) => {
    const badges = [
      { missionId: "mission-1", alias: "Member A", badge: "bronze" },
      { missionId: "mission-2", alias: "Member B", badge: "silver" },
      { missionId: "mission-3", alias: "Member C", badge: "gold" },
      { missionId: "mission-4", alias: "Member D", badge: "legacy" },
    ];
    render(
      <LanguageProvider lang={lang}>
        <CoordinationWorkflowPanels tab="missions" actor={member} model={snapshot} extensions={readyExtensions({ badges })} busy={false} actions={{}} />
      </LanguageProvider>,
    );
    const panel = within(screen.getByRole("heading", { name: heading }).closest("section"));
    for (const [index, { alias, badge }] of badges.entries()) {
      expect(within(panel.getByText(alias).closest("article")).getByText(labels[index] ?? badge)).toBeVisible();
    }
  });

  it.each([
    ["en", "Recent mission activity", "Objective completed", "Participant joined", "Active", "10 points", "Recorded", "Activity type unavailable"],
    ["es", "Actividad reciente de misiones", "Objetivo completado", "Participante incorporado", "Activo", "10 puntos", "Registrado", "Tipo de actividad no disponible"],
  ])("labels recent mission activity in %s", (lang, heading, objective, joined, active, points, recorded, unknown) => {
    const recentActivity = [
      { recordId: "mission-1", createdAt: "2026-08-28", type: "complete_objective", pointsDelta: 10 },
      { recordId: "mission-2", createdAt: "2026-08-27", type: "participant_joined", toStatus: "active" },
      { recordId: "mission-3", createdAt: "2026-08-26", type: "legacy_event" },
    ];
    render(<LanguageProvider lang={lang}><CoordinationWorkflowPanels
      tab="missions" actor={staff} model={snapshot} extensions={readyExtensions({ recentActivity })} busy={false} actions={{}}
    /></LanguageProvider>);
    const panel = within(screen.getByRole("heading", { name: heading }).closest("section"));
    const row = (label) => within(panel.getByText(label).closest("article"));
    expect(row(objective).getByText(points)).toBeVisible();
    expect(row(joined).getByText(active)).toBeVisible();
    expect(row(unknown).getByText(recorded)).toBeVisible();
    expect(panel.queryByText(/legacy/)).toBeNull();
  });

  it("renders mission activity, mobilization progress, and unsupported panel states", () => {
    const model = { ...snapshot };
    const extensions = readyExtensions({
      badges: [{ missionId: "mission-1", alias: "Member A", badge: "bronze" }],
      recentActivity: [{ recordId: "mission-1", createdAt: "2026-08-28", type: "points_awarded", pointsDelta: 10 }, { recordId: "mission-2", createdAt: "2026-08-27", type: "status_changed", toStatus: "active" }],
      mobilizationProgress: [{ campaignId: "campaign-1", title: "Turnout", reached: 8, committed: 4, attended: 2 }],
    });
    const { rerender } = render(<CoordinationWorkflowPanels tab="missions" actor={staff} model={model} extensions={extensions} busy={false} actions={{}} />);
    expect(screen.getByRole("heading", { name: "Mission badges" })).toBeVisible();
    rerender(<CoordinationWorkflowPanels tab="mobilize" actor={staff} model={model} extensions={extensions} busy={false} actions={{}} />);
    expect(screen.getByText(/8 reached/)).toBeVisible();
    rerender(<CoordinationWorkflowPanels tab="unknown" actor={staff} model={model} extensions={extensions} busy={false} actions={{}} />);
    expect(screen.queryByRole("heading")).not.toBeInTheDocument();
  });

  it("enters coverage windows as clock times with the storage timezone named on screen", async () => {
    const onCreate = vi.fn(async () => true);
    const model = { ...snapshot, records: [], directory: [], resources: [], micrositeEditor: { state: "missing" } };
    render(<OrganizationCoordinationDesk actor={chapterStaff} model={model} status="ready" onCreate={onCreate} />);
    fireEvent.click(screen.getByRole("tab", { name: "Campaign" }));
    const creator = within(screen.getByLabelText("Create coordination work"));
    fireEvent.change(creator.getByLabelText("Workflow"), { target: { value: "coverage_schedule" } });

    // (a) the window is entered as a time of day, not a count of minutes.
    const start = creator.getByLabelText("Start time");
    const end = creator.getByLabelText("End time");
    expect(start).toHaveAttribute("type", "time");
    expect(end).toHaveAttribute("type", "time");
    expect(creator.queryByLabelText("Start minute")).not.toBeInTheDocument();
    expect(creator.queryByLabelText("End minute")).not.toBeInTheDocument();

    // (b) the form names, on screen, the zone the submit will stamp.
    const timezoneLabel = "Timezone the window is stored and evaluated in";
    expect(creator.getByLabelText(timezoneLabel)).toHaveValue("America/New_York");
    // Record 12881 (U05-R2-18): the note names the zone as a place.
    expect(screen.getByText(/stored and evaluated in New York — Eastern Time/)).toBeVisible();

    fireEvent.change(creator.getByLabelText("Committee member ID"), { target: { value: "member-1" } });
    fireEvent.change(creator.getByLabelText("Day (0–6)"), { target: { value: "2" } });
    fireEvent.change(start, { target: { value: "10:00" } });
    fireEvent.change(end, { target: { value: "18:20" } });
    fireEvent.change(creator.getByLabelText("Title"), { target: { value: "Tuesday coverage" } });
    fireEvent.click(creator.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(onCreate).toHaveBeenCalledTimes(1));

    // (c) 10:00–18:20 stores startMinute 600 / endMinute 1100 in the named zone.
    expect(onCreate).toHaveBeenLastCalledWith(expect.objectContaining({
      kind: "coverage_schedule",
      config: expect.objectContaining({
        stewardUserId: "member-1",
        dayOfWeek: 2,
        startMinute: 600,
        endMinute: 1100,
        timezone: "America/New_York",
      }),
    }), expect.any(Function));

    // (d) an end-of-day window still submits as endMinute 1440.
    fireEvent.click(creator.getByLabelText("Window ends at the end of the day (24:00)"));
    expect(end).toBeDisabled();
    fireEvent.change(creator.getByLabelText("Title"), { target: { value: "Tuesday coverage" } });
    fireEvent.click(creator.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(onCreate).toHaveBeenCalledTimes(2));
    expect(onCreate).toHaveBeenLastCalledWith(expect.objectContaining({
      config: expect.objectContaining({ startMinute: 600, endMinute: 1440, timezone: "America/New_York" }),
    }), expect.any(Function));

    fireEvent.click(creator.getByLabelText("Window ends at the end of the day (24:00)"));
    expect(end).not.toBeDisabled();
    fireEvent.change(end, { target: { value: "00:00" } });
    fireEvent.change(creator.getByLabelText("Title"), { target: { value: "Tuesday coverage" } });
    fireEvent.click(creator.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(onCreate).toHaveBeenCalledTimes(3));
    expect(onCreate).toHaveBeenLastCalledWith(expect.objectContaining({
      config: expect.objectContaining({ startMinute: 600, endMinute: 1440, timezone: "America/New_York" }),
    }), expect.any(Function));

    // (e) changing the timezone field changes the stamped config.timezone.
    fireEvent.change(creator.getByLabelText(timezoneLabel), { target: { value: "America/Chicago" } });
    fireEvent.change(creator.getByLabelText("Title"), { target: { value: "Tuesday coverage" } });
    fireEvent.click(creator.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(onCreate).toHaveBeenCalledTimes(4));
    expect(onCreate).toHaveBeenLastCalledWith(expect.objectContaining({
      config: expect.objectContaining({ startMinute: 600, endMinute: 1440, timezone: "America/Chicago" }),
    }), expect.any(Function));
    expect(screen.getByText(/stored and evaluated in Chicago — Central Time/)).toBeVisible();
  });
});

// The desk's write controls stay focusable while the desk-wide
// write runs (the browser focus fixup would otherwise send focus to the page),
// read as unavailable, and refuse a second activation.
describe("coordination controls keep focus while the desk's write runs", () => {
  const ownCoalition = { id: "coalition-b", kind: "coalition", title: "Own coalition", status: "active", visibility: "participants", organizationId: "org-1" };

  it("keeps a record card's Complete focused while its transition runs, and runs it once", async () => {
    const write = vi.fn(async () => true);
    render(<BusyTestHost>{(pending, run) => (
      <OrganizationCoordinationDesk actor={staff} model={{ ...snapshot, records: [ownCoalition] }} status="ready" busy={pending}
        onTransition={(...args) => run(() => write(...args))} />
    )}</BusyTestHost>);
    fireEvent.click(screen.getByRole("tab", { name: "Coalitions" }));
    const card = screen.getByRole("heading", { level: 3, name: "Own coalition" }).closest("article");
    await expectHeldWriteFocus(write, within(card).getByRole("button", { name: "Complete" }));
    expect(write).toHaveBeenCalledTimes(1);
  });

  it("keeps Send invitation focused while the invitation is sent, and sends it once", async () => {
    const write = vi.fn(async () => true);
    render(<BusyTestHost>{(pending, run) => (
      <OrganizationCoordinationDesk actor={staff} model={{ ...snapshot, records: [ownCoalition] }} status="ready" busy={pending}
        onInviteOrganization={(input) => run(() => write(input))} />
    )}</BusyTestHost>);
    fireEvent.click(screen.getByRole("tab", { name: "Coalitions" }));
    const invite = screen.getByRole("heading", { name: "Invite an organization" }).closest("section");
    fireEvent.change(within(invite).getByRole("combobox", { name: "Coalition" }), { target: { value: "coalition-b" } });
    fireEvent.change(within(invite).getByLabelText("Organization ID"), { target: { value: "org-2" } });
    await expectHeldWriteFocus(write, within(invite).getByRole("button", { name: "Send invitation" }));
    expect(write).toHaveBeenCalledTimes(1);
  });
});

//  (carved from): Load older work and Load older messages were natively
// disabled while their own page read ran, so a keyboard user who pressed one
// lost focus to the page. Both are pending buttons now.
describe("coordination load-more buttons keep focus while their own read runs", () => {
  it("keeps focus on Load older work while the next page loads, and a second press loads nothing", async () => {
    const loadMore = vi.fn(async () => {});
    render(<LanguageProvider lang="en"><BusyTestHost>{(pending, run) => (
      <OrganizationCoordinationDesk actor={staff} model={{ ...snapshot, nextRecordsCursor: { id: "mission-1", createdAt: "2026-08-01T12:00:00Z" } }} status="ready" paging={pending} onLoadMore={() => run(loadMore)} />
    )}</BusyTestHost></LanguageProvider>);
    await expectHeldWriteFocus(loadMore, await screen.findByRole("button", { name: translate("en", "coordination.loadOlder") }));
  });

  it("keeps focus on Load older messages while the next page loads, and a second press loads nothing", async () => {
    const loadMoreMessages = vi.fn(async () => {});
    const model = {
      ...snapshot,
      messages: [{ id: "message-1", conversationId: "mission-1", body: "A fictional coordination note.", createdAt: "2026-08-02T12:00:00Z" }],
      nextMessagesCursor: { id: "message-1", createdAt: "2026-08-02T12:00:00Z" },
    };
    render(<LanguageProvider lang="en"><BusyTestHost>{(pending, run) => (
      <OrganizationCoordinationDesk actor={staff} model={model} status="ready" pagingMessages={pending} onLoadMore={vi.fn()} onLoadMoreMessages={() => run(loadMoreMessages)} />
    )}</BusyTestHost></LanguageProvider>);
    fireEvent.click(await screen.findByRole("tab", { name: "Network" }));
    await expectHeldWriteFocus(loadMoreMessages, await screen.findByRole("button", { name: translate("en", "coordination.panel.loadOlderMessages") }));
  });
});
