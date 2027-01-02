import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AdminView, invitationTargetChapterId } from "../src/views/AdminView.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";
import { AdminInvitationError } from "../src/lib/adminInvitationApi.js";
import { expectHeldWriteFocus } from "./helpers/busyWriteFocus.js";

// A SpokenMessage that says something now (#17086).
const SPOKEN = (_text, node) => node.matches('[aria-live="polite"][aria-atomic="true"]:not(:empty)');

function deskWith(invitations) {
  if (invitations?.chapter && !Array.isArray(invitations.chapters)) invitations = { ...invitations, chapters: [{ ...invitations.chapter, grantsAccess: true }] };
  return { ...JSON.parse(JSON.stringify(fallbackData.adminDesk)), invitations };
}

function renderAdmin(invitations, overrides = {}, lang = "en") {
  const api = {
    loadDesk: vi.fn().mockResolvedValue(deskWith(invitations)),
    listChapterUnits: vi.fn().mockResolvedValue([{ id: "11111111-2222-4333-8444-555555555555", chapterId: invitations?.chapter?.id ?? "ma-dcf", chapterName: invitations?.chapter?.name ?? "North County Transit Workers", name: "Fictional unit", kind: "unit" }]),
    grantRole: vi.fn(), revokeRole: vi.fn(), searchMembers: vi.fn(),
    createEvent: vi.fn(), updateEvent: vi.fn(), resetMfa: vi.fn(),
    grantReward: vi.fn(), revokeReward: vi.fn(), advanceFulfillment: vi.fn(),
    inviteMember: vi.fn().mockResolvedValue({ accepted: true }),
    resendInvitation: vi.fn().mockResolvedValue({ accepted: true }),
    revokeInvitation: vi.fn().mockResolvedValue({ accepted: true }),
    ...overrides,
  };
  const onNotice = vi.fn();
  render(
    <LanguageProvider lang={lang}>
      <AdminView data={{ member: { initials: "AR" }, rewardItems: [] }} api={api} onNotice={onNotice} />
    </LanguageProvider>,
  );
  return { api, onNotice };
}

describe("admin member invitations", () => {
  it("creates a same-chapter invitation without any password field", async () => {
    const { api, onNotice } = renderAdmin({ chapter: { id: "ma-dcf", name: "North County Transit Workers" }, items: [] });
    const card = (await screen.findByRole("heading", { name: "Invite a worker" })).closest("article");
    expect(within(card).queryByLabelText(/password/i)).not.toBeInTheDocument();
    expect(within(card).getByLabelText("Campaign")).toBeDisabled();

    fireEvent.change(within(card).getByLabelText("Full name"), { target: { value: "Rosa Delgado" } });
    fireEvent.change(within(card).getByLabelText("Email address"), { target: { value: "rosa@example.org" } });
    fireEvent.change(within(card).getByLabelText("Starting access"), { target: { value: "steward" } });
    await within(card).findByRole("option", { name: /Fictional unit/ });
    fireEvent.change(within(card).getByLabelText("Unit"), { target: { value: "11111111-2222-4333-8444-555555555555" } });
    // REQ-UNIONGROUND-STAFF-ROLE-PAUSE-AND-RESTORE-CLARITY-20261030 (finding 25).
    expect(within(card).getByLabelText("Starting access")).toHaveAccessibleDescription(/^Committee member: represents workers and works their issues\. Starting access is the role/);
    fireEvent.change(within(card).getByLabelText("Invitation language"), { target: { value: "es" } });
    fireEvent.click(within(card).getByRole("button", { name: "Send invitation" }));

    await waitFor(() => expect(api.inviteMember).toHaveBeenCalledWith({
      fullName: "Rosa Delgado",
      email: "rosa@example.org",
      chapterId: "ma-dcf",
      initialRole: "steward",
      unitId: "11111111-2222-4333-8444-555555555555",
      locale: "es",
      formerMember: false,
    }));
    expect(onNotice).toHaveBeenCalledWith("If that address is eligible, its invitation is on the way.");
    expect(within(card).getByText(SPOKEN)).toHaveTextContent("If that address is eligible");
  });

  // REQ-UNIONGROUND-STALE-OR-CONTRADICTORY-STATE-AFTER-SAVE-20261030: the sent
  // row shows from the invitation list's own re-read, even while the whole
  // admin desk is still reloading, and only that new row turns the generic
  // confirmation into "sent".
  it("shows the sent row right away and says it was sent, without waiting for the desk reload", async () => {
    const chapter = { id: "ma-dcf", name: "North County Transit Workers" };
    const own = { id: "own", fullName: "Ruthie Calloway", normalizedEmail: "ruthie@example.org", chapterId: "ma-dcf", initialRole: null, locale: "en", status: "accepted", deliveryVersion: 1, expiresLabel: "Oct 30 · 6:06 AM" };
    const sent = { id: "new", fullName: "Owen Brandvold", normalizedEmail: "owen@example.org", chapterId: "ma-dcf", initialRole: "coordinator", locale: "en", status: "pending", deliveryVersion: 1, expiresLabel: "Oct 30 · 6:33 AM" };
    const loadDesk = vi.fn().mockResolvedValueOnce(deskWith({ chapter, items: [own] })).mockReturnValue(new Promise(() => {}));
    const loadInvitations = vi.fn().mockResolvedValue({ chapter, chapters: null, items: [sent, own] });
    const { onNotice } = renderAdmin(null, { loadDesk, loadInvitations });
    const card = (await screen.findByRole("heading", { name: "Invite a worker" })).closest("article");
    expect(within(card).queryByText("Owen Brandvold")).not.toBeInTheDocument();
    fireEvent.change(within(card).getByLabelText("Full name"), { target: { value: "Owen Brandvold" } });
    fireEvent.change(within(card).getByLabelText("Email address"), { target: { value: " Owen@Example.org " } });
    fireEvent.click(within(card).getByRole("button", { name: "Send invitation" }));
    expect(await within(card).findByText("Owen Brandvold")).toBeInTheDocument();
    expect(within(card).getByText(SPOKEN)).toHaveTextContent("Invitation sent to owen@example.org. It is listed below as Pending.");
    expect(onNotice).toHaveBeenCalledWith("Invitation sent to owen@example.org. It is listed below as Pending.");
    expect(loadDesk).toHaveBeenCalledTimes(2);
  });

  it("never lets a resend's slower list read overwrite the revoke that followed it", async () => {
    const chapter = { id: "ma-dcf", name: "North County Transit Workers" };
    const row = { id: "9c6f596a-e8ae-4a8a-95c7-9f620671047e", fullName: "Rosa Delgado", normalizedEmail: "rosa@example.org", chapterId: "ma-dcf", initialRole: null, locale: "en", status: "pending", deliveryVersion: 1, expiresLabel: "Oct 30 · 6:33 AM" };
    let finishResendRead;
    const loadInvitations = vi.fn()
      .mockReturnValueOnce(new Promise((resolve) => { finishResendRead = resolve; }))
      .mockResolvedValueOnce({ chapter, chapters: null, items: [{ ...row, status: "revoked" }] });
    const loadDesk = vi.fn().mockResolvedValueOnce(deskWith({ chapter, items: [row] })).mockReturnValue(new Promise(() => {}));
    const { api } = renderAdmin(null, { loadDesk, loadInvitations });
    const card = (await screen.findByRole("heading", { name: "Invite a worker" })).closest("article");
    fireEvent.click(within(card).getByRole("button", { name: "Resend" }));
    await waitFor(() => expect(within(card).getByRole("button", { name: "Revoke invitation" })).toBeEnabled());
    fireEvent.click(within(card).getByRole("button", { name: "Revoke invitation" }));
    fireEvent.click(within(within(card).getByRole("group", { name: "Revoke the invitation for Rosa Delgado?" })).getByRole("button", { name: "Yes, revoke" }));
    await waitFor(() => expect(api.revokeInvitation).toHaveBeenCalledWith(row.id));
    await waitFor(() => expect(within(card).getAllByText(/Revoked/).length).toBeGreaterThan(0));
    await act(async () => { finishResendRead({ chapter, chapters: null, items: [row] }); });
    expect(within(card).getAllByText(/Revoked/).length).toBeGreaterThan(0);
    expect(within(card).queryByRole("button", { name: "Resend" })).not.toBeInTheDocument();
  });

  it("keeps the eligibility wording when no new row appears for the address", async () => {
    const chapter = { id: "ma-dcf", name: "North County Transit Workers" };
    const existing = { id: "old", fullName: "Rosa Delgado", normalizedEmail: "rosa@example.org", chapterId: "ma-dcf", initialRole: null, locale: "en", status: "pending", deliveryVersion: 1, expiresLabel: "Oct 30 · 6:33 AM" };
    const loadInvitations = vi.fn().mockResolvedValue({ chapter, chapters: null, items: [existing] });
    const { onNotice } = renderAdmin({ chapter, items: [existing] }, { loadInvitations });
    const card = (await screen.findByRole("heading", { name: "Invite a worker" })).closest("article");
    fireEvent.change(within(card).getByLabelText("Full name"), { target: { value: "Rosa Delgado" } });
    fireEvent.change(within(card).getByLabelText("Email address"), { target: { value: "rosa@example.org" } });
    fireEvent.click(within(card).getByRole("button", { name: "Send invitation" }));
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith("If that address is eligible, its invitation is on the way."));
    expect(onNotice).not.toHaveBeenCalledWith(expect.stringContaining("Invitation sent"));
    expect(loadInvitations).toHaveBeenCalledTimes(1);
  });

  // REQ-UNIONGROUND-OFFICER-ROLES-VP-TREASURER-SECRETARY-20261006: President
  // can be chosen when inviting, for this chapter only.
  it("offers President as starting access and says it covers this campaign only", async () => {
    const { api } = renderAdmin({ chapter: { id: "ma-dcf", name: "North County Transit Workers" }, chapters: [{ id: "ma-dcf", name: "North County Transit Workers", grantsAccess: true }], items: [] });
    const card = (await screen.findByRole("heading", { name: "Invite a worker" })).closest("article");
    const access = within(card).getByLabelText("Starting access");
    expect([...access.options].map((option) => option.textContent)).toEqual(["Worker", "Committee", "Organizer", "Campaign lead", "Advisor", "Campaign chair", "Admin", "Secretary", "Records only", "Treasurer"]);
    // #14659: no Regional rep starting access; an Advisor or Admin gives a region.
    expect([...access.options].map((option) => option.value)).not.toContain("regional_rep");
    expect([...access.options].map((option) => option.value)).toContain("admin");
    expect(within(card).queryByText(/Campaign chair access applies to this campaign only/)).not.toBeInTheDocument();

    fireEvent.change(within(card).getByLabelText("Full name"), { target: { value: "Teo Vance" } });
    fireEvent.change(within(card).getByLabelText("Email address"), { target: { value: "teo@example.org" } });
    fireEvent.change(access, { target: { value: "vp" } });
    expect(within(card).getByText(/Campaign chair access applies to this campaign only/)).toBeInTheDocument();
    fireEvent.click(within(card).getByRole("button", { name: "Send invitation" }));
    await waitFor(() => expect(api.inviteMember).toHaveBeenCalledWith(expect.objectContaining({ initialRole: "vp", chapterId: "ma-dcf", formerMember: false })));
  });

  // #4119: create_member_invitation refuses President in
  // a chapter the admin only presides over, so the form does not offer it there.
  it("offers President only for a campaign this admin administers", async () => {
    const { api } = renderAdmin({
      chapter: { id: "ma-dcf", name: "North County Transit Workers" },
      chapters: [{ id: "ma-dcf", name: "North County Transit Workers", grantsAccess: true }, { id: "ma-hhs", name: "HHS Chapter", grantsAccess: false }],
      items: [],
    });
    const card = (await screen.findByRole("heading", { name: "Invite a worker" })).closest("article");
    const access = within(card).getByLabelText("Starting access");
    fireEvent.change(access, { target: { value: "vp" } });
    expect(within(card).getByText(/Campaign chair access applies to this campaign only/)).toBeInTheDocument();

    fireEvent.change(within(card).getByLabelText("Campaign"), { target: { value: "ma-hhs" } });
    expect([...access.options].map((option) => option.value)).toEqual([""]);
    expect(access).toHaveValue("");
    expect(within(card).queryByText(/Campaign chair access applies to this campaign only/)).not.toBeInTheDocument();
    fireEvent.change(within(card).getByLabelText("Full name"), { target: { value: "Teo Vance" } });
    fireEvent.change(within(card).getByLabelText("Email address"), { target: { value: "teo@example.org" } });
    fireEvent.click(within(card).getByRole("button", { name: "Send invitation" }));
    await waitFor(() => expect(api.inviteMember).toHaveBeenCalledWith(expect.objectContaining({ chapterId: "ma-hhs", initialRole: null })));

    fireEvent.change(within(card).getByLabelText("Campaign"), { target: { value: "ma-dcf" } });
    expect([...access.options].map((option) => option.value)).toContain("vp");
  });

  // UX-UNIONGROUND-ROSTER-IMPORT-TAKES-DAYS-20261018:
  // the CSV roster import is administrator-only, so it offers only the
  // chapters this admin administers and is absent when there are none.
  it("offers the CSV roster import only for chapters this admin administers", async () => {
    renderAdmin({
      chapter: { id: "ma-dcf", name: "North County Transit Workers" },
      chapters: [{ id: "ma-dcf", name: "North County Transit Workers", grantsAccess: true }, { id: "ma-hhs", name: "HHS Chapter", grantsAccess: false }],
      items: [],
    });
    const roster = await screen.findByLabelText("Campaign for CSV invitations");
    expect([...roster.options].map((option) => option.value)).toEqual(["ma-dcf"]);
    const link = screen.getByRole("link", { name: "Have a list? Invite a whole roster from a CSV file." });
    expect(link).toHaveAttribute("href", "/m/admin/roster-import");
    link.focus();
    expect(link).toHaveFocus();
  });

  it("hides the CSV roster import from a President who administers no campaign", async () => {
    renderAdmin({
      chapter: { id: "ma-hhs", name: "HHS Chapter" },
      chapters: [{ id: "ma-hhs", name: "HHS Chapter", grantsAccess: false }],
      items: [],
    });
    await screen.findByRole("heading", { name: "Invite a worker" });
    expect(screen.queryByLabelText("Campaign for CSV invitations")).toBeNull();
  });

  it("keeps failed reads distinct from an empty invitation list", async () => {
    renderAdmin(null);
    expect(await screen.findByText("Invitations could not be loaded.")).toBeInTheDocument();
    expect(screen.queryByText("No invitations yet.")).not.toBeInTheDocument();
  });

  it("keeps Send invitation focused while the invitation is sent, and sends it once", async () => {
    const { api } = renderAdmin({ chapter: { id: "ma-dcf", name: "North County Transit Workers" }, items: [] });
    const card = (await screen.findByRole("heading", { name: "Invite a worker" })).closest("article");
    fireEvent.change(within(card).getByLabelText("Full name"), { target: { value: "Rosa Delgado" } });
    fireEvent.change(within(card).getByLabelText("Email address"), { target: { value: "rosa@example.org" } });
    await expectHeldWriteFocus(api.inviteMember, within(card).getByRole("button", { name: "Send invitation" }));
    await waitFor(() => expect(api.inviteMember).toHaveBeenCalledTimes(1));
  });

  it("keeps Resend focused while the invitation is reissued, and reissues it once", async () => {
    const invitation = {
      id: "9c6f596a-e8ae-4a8a-95c7-9f620671047e", normalizedEmail: "rosa@example.org", fullName: "Rosa Delgado",
      initialRole: null, locale: "es", status: "pending", deliveryVersion: 1,
      createdLabel: "Aug 12 · 2:00 PM", expiresLabel: "Aug 12 · 2:15 PM",
    };
    const chapter = { id: "tamarack-north", name: "Tamarack North" };
    const { api } = renderAdmin({ chapter, items: [invitation] }, { loadInvitations: vi.fn().mockResolvedValue({ chapter, items: [invitation] }) });
    const card = (await screen.findByRole("heading", { name: "Invite a worker" })).closest("article");
    await expectHeldWriteFocus(api.resendInvitation, within(card).getByRole("button", { name: "Resend" }));
    await waitFor(() => expect(api.resendInvitation).toHaveBeenCalledWith(invitation.id));
    expect(api.resendInvitation).toHaveBeenCalledTimes(1);
  });

  it("resends and confirm-revokes a pending invitation", async () => {
    const invitation = {
      id: "9c6f596a-e8ae-4a8a-95c7-9f620671047e",
      normalizedEmail: "rosa@example.org",
      fullName: "Rosa Delgado",
      initialRole: null,
      locale: "es",
      status: "pending",
      deliveryVersion: 1,
      createdLabel: "Aug 12 · 2:00 PM",
      expiresLabel: "Aug 12 · 2:15 PM",
    };
    const chapter = { id: "tamarack-north", name: "Tamarack North" };
    const loadInvitations = vi.fn()
      .mockResolvedValueOnce({ chapter, items: [invitation] })
      .mockResolvedValueOnce({ chapter, items: [{ ...invitation, status: "revoked" }] });
    const { api, onNotice } = renderAdmin({ chapter, items: [invitation] }, { loadInvitations });
    const card = (await screen.findByRole("heading", { name: "Invite a worker" })).closest("article");
    fireEvent.click(within(card).getByRole("button", { name: "Resend" }));
    await waitFor(() => expect(api.resendInvitation).toHaveBeenCalledWith(invitation.id));
    await waitFor(() => expect(within(card).getByRole("button", { name: "Revoke invitation" })).toBeEnabled());
    // The list does not show a new row, so the page claims no more than it knows (#15826).
    expect(within(card).getByText(SPOKEN)).toHaveTextContent("If that address is eligible, its invitation is on the way.");
    expect(onNotice).toHaveBeenCalledWith("If that address is eligible, its invitation is on the way.");

    fireEvent.click(within(card).getByRole("button", { name: "Revoke invitation" }));
    const confirmation = await waitFor(() =>
      within(card).getByRole("group", { name: "Revoke the invitation for Rosa Delgado?" }),
    );
    fireEvent.click(within(confirmation).getByRole("button", { name: "Yes, revoke" }));
    await waitFor(() => expect(api.revokeInvitation).toHaveBeenCalledWith(invitation.id));
    await within(card).findByText("Revoked", { selector: ".xus-chip" });
    expect(within(card).getByText(SPOKEN)).toHaveTextContent("The invitation was revoked.");
    expect(within(card).queryByText(/on the way/)).not.toBeInTheDocument();
    expect(onNotice).toHaveBeenCalledWith("The invitation was revoked.");
    expect(within(card).queryByRole("button", { name: "Resend" })).not.toBeInTheDocument();
  });

  it("clears the earlier send result and never claims success when revoke is refused", async () => {
    const chapter = { id: "tamarack-north", name: "Tamarack North" };
    const invitation = { id: "tamarack-invite", fullName: "Tamarack Invitee", normalizedEmail: "invitee@example.invalid", status: "pending", locale: "en" };
    const { api, onNotice } = renderAdmin({ chapter, items: [invitation] }, {
      revokeInvitation: vi.fn().mockRejectedValue(new AdminInvitationError("not-permitted", 403)),
    });
    const card = (await screen.findByRole("heading", { name: "Invite a worker" })).closest("article");
    fireEvent.click(within(card).getByRole("button", { name: "Resend" }));
    await within(card).findByText("If that address is eligible, its invitation is on the way.");
    fireEvent.click(within(card).getByRole("button", { name: "Revoke invitation" }));
    fireEvent.click(within(card).getByRole("button", { name: "Yes, revoke" }));
    await within(card).findByRole("alert");
    expect(api.revokeInvitation).toHaveBeenCalledWith(invitation.id);
    expect(within(card).queryByText(SPOKEN)).not.toBeInTheDocument();
    expect(within(card).getByText("Pending", { selector: ".xus-chip" })).toBeInTheDocument();
    expect(onNotice).not.toHaveBeenCalledWith("The invitation was revoked.");
  });

  describe.each(["en", "es"])("Admin revoke feedback in %s", (lang) => {
    const chapter = { id: "tamarack-north", name: "Tamarack North" };
    const invitation = { id: "tamarack-invite", fullName: "Tamarack Invitee", normalizedEmail: "invitee@example.invalid", chapterId: chapter.id, status: "pending", locale: "en" };
    const initial = { chapter, items: [invitation] };
    async function revoke() {
      const card = (await screen.findByRole("heading", { name: t(lang, "admin.inviteTitle") })).closest("article");
      fireEvent.click(within(card).getByRole("button", { name: t(lang, "admin.invitationRevoke") }));
      fireEvent.click(within(card).getByRole("button", { name: t(lang, "admin.invitationRevokeYes") }));
      return within(card);
    }

    it.each(["unchanged", "missing", "unreadable"])("says unconfirmed if the reread is %s", async (scenario) => {
      const loadInvitations = vi.fn();
      if (scenario === "unreadable") loadInvitations.mockRejectedValue(new TypeError("lost response"));
      else loadInvitations.mockResolvedValue({ chapter, items: scenario === "missing" ? [] : [invitation] });
      const { onNotice } = renderAdmin(initial, { loadInvitations }, lang);
      const card = await revoke();
      expect(await card.findByRole("alert")).toHaveTextContent(t(lang, "admin.invitationRevokeUnconfirmed"));
      expect(onNotice).not.toHaveBeenCalled();
    });

    it("waits for a revoked row before saying it was revoked", async () => {
      let finish;
      const loadInvitations = vi.fn().mockReturnValue(new Promise((resolve) => { finish = resolve; }));
      const { onNotice } = renderAdmin(initial, { loadInvitations }, lang);
      const card = await revoke();
      await waitFor(() => expect(loadInvitations).toHaveBeenCalledTimes(1));
      expect(onNotice).not.toHaveBeenCalled();
      await act(async () => { finish({ chapter, items: [{ ...invitation, status: "revoked" }] }); });
      expect(await card.findByText(SPOKEN)).toHaveTextContent(t(lang, "admin.invitationRevoked"));
      expect(onNotice).toHaveBeenCalledWith(t(lang, "admin.invitationRevoked"));
    });

    it("names a definite revoke refusal without starting a reread", async () => {
      const loadInvitations = vi.fn();
      const { onNotice } = renderAdmin(initial, { loadInvitations,
        revokeInvitation: vi.fn().mockRejectedValue(new AdminInvitationError("not-permitted", 403)) }, lang);
      const card = await revoke();
      expect(await card.findByRole("alert")).toHaveTextContent(t(lang, "admin.invitationRevokeNotPermitted"));
      expect(loadInvitations).not.toHaveBeenCalled();
      expect(onNotice).not.toHaveBeenCalled();
    });
  });

  // BUG-UNIONGROUND-ADMIN-INVITATIONS-503-THEN-202-20261003: two 503s then a
  // 202 left the admin unsure whether the invitation went out. A busy answer
  // now says so, says a retry is safe, and keeps the form for one more press.
  it("says a busy failure is safe to retry and keeps the form for the retry", async () => {
    const inviteMember = vi.fn()
      .mockRejectedValueOnce(new AdminInvitationError("service-unavailable", 503))
      .mockResolvedValueOnce({ accepted: true });
    const { onNotice } = renderAdmin({ chapter: { id: "ma-dcf", name: "North County Transit Workers" }, items: [] }, { inviteMember });
    const card = (await screen.findByRole("heading", { name: "Invite a worker" })).closest("article");
    fireEvent.change(within(card).getByLabelText("Full name"), { target: { value: "Keisha Monroe" } });
    fireEvent.change(within(card).getByLabelText("Email address"), { target: { value: "keisha@example.org" } });
    fireEvent.click(within(card).getByRole("button", { name: "Send invitation" }));
    expect(await within(card).findByRole("alert")).toHaveTextContent("Union Ground is busy, so the invitation did not go through. Press it again in a moment. Sending again is safe: the worker will never have two working invitations.");
    expect(within(card).getByLabelText("Email address")).toHaveValue("keisha@example.org");
    fireEvent.click(within(card).getByRole("button", { name: "Send invitation" }));
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith("If that address is eligible, its invitation is on the way."));
    expect(within(card).queryByRole("alert")).toBeNull();
    expect(inviteMember).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["en", "Invite a worker", "Full name", "Email address", "Send invitation", null,
      /^No invitation was sent because the sending limit has been reached\. Wait before trying again\.$/u],
    ["es", "Invitar a un trabajador", "Nombre completo", "Correo electrónico", "Enviar invitación", null,
      /^No se envió la invitación porque se alcanzó el límite de envíos\. Espera antes de volver a intentarlo\.$/u],
    ["en", "Invite a worker", "Full name", "Email address", "Send invitation", "2027-06-01T17:00:00Z",
      /The invitation limit has been reached\. You can send another after .*10:00 AM PDT/u],
  ])("names an officer invitation limit and keeps the draft in %s (%s, %s, %s, %s, %s)", async (
    lang, heading, nameLabel, emailLabel, sendLabel, retryAt, expected,
  ) => {
    const inviteMember = vi.fn().mockRejectedValue(new AdminInvitationError("rate-limited", 429, { retryAt }));
    const { onNotice } = renderAdmin({
      chapter: { id: "ma-dcf", name: "Example campaign", timeZone: "America/Los_Angeles" }, items: [],
    }, { inviteMember }, lang);
    const card = (await screen.findByRole("heading", { name: heading })).closest("article");
    const name = within(card).getByLabelText(nameLabel);
    const email = within(card).getByLabelText(emailLabel);
    fireEvent.change(name, { target: { value: "Keisha Monroe" } });
    fireEvent.change(email, { target: { value: "keisha@example.org" } });
    fireEvent.click(within(card).getByRole("button", { name: sendLabel }));

    const alert = await within(card).findByRole("alert");
    expect(card.querySelector("form")).toContainElement(alert);
    expect(alert).toHaveTextContent(expected);
    expect(name).toHaveValue("Keisha Monroe");
    expect(email).toHaveValue("keisha@example.org");
    expect(onNotice).not.toHaveBeenCalled();
    expect(inviteMember).toHaveBeenCalledTimes(1);
  });

  it("does not claim an unconfirmed send failed, and does not invite a second send", async () => {
    renderAdmin({ chapter: { id: "ma-dcf", name: "North County Transit Workers" }, items: [] }, { inviteMember: vi.fn().mockRejectedValue(new AdminInvitationError("delivery-status-unavailable", 503)) });
    const card = (await screen.findByRole("heading", { name: "Invite a worker" })).closest("article");
    fireEvent.change(within(card).getByLabelText("Full name"), { target: { value: "Grant Whitfield" } });
    fireEvent.change(within(card).getByLabelText("Email address"), { target: { value: "grant@example.org" } });
    fireEvent.click(within(card).getByRole("button", { name: "Send invitation" }));
    const alert = await within(card).findByRole("alert");
    expect(alert).toHaveTextContent("Union Ground could not confirm whether the invitation email went out. Check the invitation list in a minute before sending it again.");
    expect(alert).not.toHaveTextContent(/did not go through|safe/);
  });

  it("says the same for a dropped connection, in Spanish too", async () => {
    renderAdmin({ chapter: { id: "ma-dcf", name: "Campaña DCF" }, items: [] }, { inviteMember: vi.fn().mockRejectedValue(new TypeError("Load failed")) }, "es");
    const card = (await screen.findByRole("heading", { name: "Invitar a un trabajador" })).closest("article");
    fireEvent.change(within(card).getByLabelText("Nombre completo"), { target: { value: "Tomás Echeverría" } });
    fireEvent.change(within(card).getByLabelText("Correo electrónico"), { target: { value: "tomas@example.org" } });
    fireEvent.click(within(card).getByRole("button", { name: "Enviar invitación" }));
    // The reply was lost, so the invitation may have gone out (#15804).
    expect(await within(card).findByRole("alert")).toHaveTextContent("Union Ground no pudo confirmar si salió el correo de invitación");
    expect(within(card).queryByText("Load failed")).toBeNull();
  });

  it("shows a stable inline error and bilingual labels", async () => {
    const failing = vi.fn().mockRejectedValue(new Error("provider_internal_payload"));
    renderAdmin({ chapter: { id: "ma-dcf", name: "Campaña DCF" }, items: [] }, { inviteMember: failing }, "es");
    const card = (await screen.findByRole("heading", { name: "Invitar a un trabajador" })).closest("article");
    fireEvent.change(within(card).getByLabelText("Nombre completo"), { target: { value: "Rosa Delgado" } });
    fireEvent.change(within(card).getByLabelText("Correo electrónico"), { target: { value: "rosa@example.org" } });
    fireEvent.click(within(card).getByRole("button", { name: "Enviar invitación" }));
    expect(await within(card).findByRole("alert")).toHaveTextContent("No se pudo procesar la invitación");
    expect(within(card).queryByText("provider_internal_payload")).not.toBeInTheDocument();
  });
});

// BUG-UNIONGROUND-ACCEPTED-INVITATIONS-SHOW-EXPIRY-20261102: the expiry shows
// only while an invitation is pending; accepted and revoked rows show when that
// happened, and only when the list returned the time.
describe("admin invitation list times", () => {
  it.each([
    ["en", "Dec 31, 2025, 10:30 PM PST"],
    ["es", "31 dic 2025, 10:30 p. m. PST"],
  ])("shows the prior-year status date in the invited chapter's zone (%s)", async (lang, status) => {
    const target = { id: "western", name: "Western Chapter", timeZone: "America/Los_Angeles" };
    const chapter = { id: target.id, name: target.name };
    renderAdmin({ chapter, chapters: [target], items: [{
      id: "older", fullName: "Prior Invitee", normalizedEmail: "prior@example.test", status: "accepted",
      chapterId: target.id, createdAt: "2025-12-30T20:00:00Z", acceptedAt: "2026-01-01T06:30:00Z",
      expiresAt: "2026-01-05T06:30:00Z", acceptedLabel: "Wed, Dec 31 · 10:30 PM PST",
    }] }, {}, lang);
    const row = (await screen.findByText("Prior Invitee")).closest(".xus-row");
    expect(within(row).getByText(status)).toBeVisible();
    expect(row).not.toHaveTextContent(/Jan 5|5 ene/);
  });

  it.each([
    ["en", "Dec 31, 2025, 9:30 PM EST"],
    ["es", "31 dic 2025, 9:30 p. m. EST"],
  ])("labels the Eastern fallback when the invitation and chapter omit a zone (%s)", async (lang, status) => {
    renderAdmin({ chapter: { id: "no-zone", name: "Example Chapter" }, items: [{
      id: "older-no-zone", fullName: "Unzoned Invitee", normalizedEmail: "no-zone@example.test", status: "accepted",
      chapterId: "no-zone", acceptedAt: "2026-01-01T02:30:00Z", acceptedLabel: "Jan 1 at 2:30 AM",
    }] }, {}, lang);
    const row = (await screen.findByText("Unzoned Invitee")).closest(".xus-row");
    expect(within(row).getByText(status)).toBeVisible();
  });

  const row = (id, status, fields = {}) => ({
    id, fullName: `Invitee ${id}`, normalizedEmail: `${id}@example.org`, chapterId: "ma-dcf", initialRole: null, locale: "en",
    status, deliveryVersion: 1, expiresAt: "2099-01-01T00:00:00Z", expiresLabel: "Thu, Jan 1 · 12:00 AM UTC", acceptedLabel: "", revokedLabel: "", ...fields,
  });
  const rows = [
    row("pending", "pending"),
    row("accepted", "accepted", { expiresAt: "2026-11-02T16:23:00Z", expiresLabel: "Mon, Nov 2 · 4:23 PM UTC", acceptedLabel: "Mon, Nov 2 · 4:14 PM UTC" }),
    row("revoked", "revoked", { expiresAt: "2026-11-02T16:23:00Z", expiresLabel: "Mon, Nov 2 · 4:23 PM UTC", revokedLabel: "Mon, Nov 2 · 4:20 PM UTC" }),
    row("untimed", "revoked", { expiresAt: "2026-11-02T16:23:00Z", expiresLabel: "Mon, Nov 2 · 4:23 PM UTC" }),
    row("expired", "expired", { expiresAt: "2026-10-01T00:00:00Z", expiresLabel: "Wed, Oct 1 · 12:00 AM UTC" }),
    // Read while live; its link has lapsed since.
    row("lapsed", "pending", { expiresAt: "2026-10-01T00:00:00Z", expiresLabel: "Wed, Oct 1 · 12:00 AM UTC" }),
  ];

  async function rowLines(lang = "en") {
    renderAdmin({ chapter: { id: "ma-dcf", name: "North County Transit Workers", timeZone: "UTC" }, items: rows }, {}, lang);
    await screen.findByText("Invitee lapsed");
    return Object.fromEntries(rows.map(({ id }) => {
      const line = screen.getByText(`${id}@example.org`).closest(".xus-rowmain");
      const chip = line.querySelector(".xus-chip");
      return [id, { status: line.querySelectorAll(".xus-meta")[1]?.textContent ?? "", chip: chip.textContent, tone: [...chip.classList].find((name) => /^sg-chip--(ok|due|danger|info|neutral)$/u.test(name)) }];
    }));
  }

  it("shows the expiry while pending or expired and the accepted or revoked time otherwise, with its zone", async () => {
    expect(await rowLines()).toEqual({
      // #12826 (U02-57): the status shows once, as a toned chip; the line gives only its dates.
      pending: { status: "Expires Jan 1, 2099, 12:00 AM UTC", chip: "Pending", tone: "sg-chip--due" },
      accepted: { status: "Mon, Nov 2 · 4:14 PM UTC", chip: "Accepted", tone: "sg-chip--ok" },
      revoked: { status: "Mon, Nov 2 · 4:20 PM UTC", chip: "Revoked", tone: "sg-chip--neutral" },
      untimed: { status: "", chip: "Revoked", tone: "sg-chip--neutral" },
      // #15826: an expired row says when its link stopped working.
      expired: { status: "The link stopped working Oct 1, 2026, 12:00 AM UTC", chip: "Expired", tone: "sg-chip--danger" },
      lapsed: { status: "The link stopped working Oct 1, 2026, 12:00 AM UTC", chip: "Expired", tone: "sg-chip--danger" },
    });
  });

  it("says the same in Spanish", async () => {
    const lines = await rowLines("es");
    expect(lines.pending).toMatchObject({ status: "Vence 1 ene 2099, 12:00 a. m. UTC", chip: "Pendiente" });
    expect(lines.accepted).toMatchObject({ status: "Mon, Nov 2 · 4:14 PM UTC", chip: "Aceptada" });
    expect(lines.revoked).toMatchObject({ status: "Mon, Nov 2 · 4:20 PM UTC", chip: "Revocada" });
    expect(lines.lapsed).toMatchObject({ status: "El enlace dejó de funcionar: 1 oct 2026, 12:00 a. m. UTC", chip: "Vencida" });
  });
});

// BUG-UNIONGROUND-FOUNDER-INVITATION-ROW-SHOWS-MEMBER-20261102
describe("admin invitation list starting access", () => {
  const row = (id, fields = {}) => ({
    id, kind: "provision", fullName: `Invitee ${id}`, normalizedEmail: `${id}@example.org`, chapterId: "ma-dcf", initialRole: null, locale: "en",
    status: "accepted", deliveryVersion: 1, expiresAt: "2026-11-02T16:23:00Z", acceptedLabel: "Mon, Nov 2 · 4:14 PM UTC", ...fields,
  });
  const rows = [
    row("founder", { kind: "founder" }),
    row("member"),
    row("admin", { initialRole: "admin" }),
    row("former", { kind: "reactivation", status: "pending", expiresAt: "2099-01-01T00:00:00Z", acceptedLabel: "" }),
    // REQ-UNIONGROUND-MEMBER-SENT-INVITATIONS-20261111 (#8171): who sent it.
    row("sent", { source: "member", sentByMemberName: "Sam Okafor" }),
    row("unnamed", { source: "member", sentByMemberName: null }),
  ];

  async function rowChips(lang = "en") {
    renderAdmin({ chapter: { id: "ma-dcf", name: "North County Transit Workers" }, items: rows }, {}, lang);
    await screen.findByText("Invitee former");
    return Object.fromEntries(rows.map(({ id }) => {
      const line = screen.getByText(`${id}@example.org`).closest(".xus-rowmain");
      return [id, [...line.querySelectorAll(".xus-chip--note")].map((chip) => chip.textContent)];
    }));
  }

  it("labels a founder invitation Founder, never Member, and leaves the other rows as they were", async () => {
    expect(await rowChips()).toEqual({
      founder: ["Founder", "English"],
      member: ["Worker", "English"],
      admin: ["Admin", "English"],
      former: ["Former participant", "Worker", "English"],
      sent: ["Sent by worker Sam Okafor", "Worker", "English"],
      unnamed: ["Sent by a worker", "Worker", "English"],
    });
  });

  it("says the same in Spanish", async () => {
    const chips = await rowChips("es");
    expect(chips.founder[0]).toBe("Persona fundadora");
    expect(chips.member[0]).not.toBe(chips.founder[0]);
    expect(chips.sent[0]).toBe("Enviada por el trabajador Sam Okafor");
  });
});

describe("organization admin re-invitation of a former worker", () => {
  it("sends a former-member invitation without a name or starting access and labels the row", async () => {
    const reactivation = {
      id: "0f2f9c3e-6f7a-4c1b-9e6d-2a5b8c7d9e10",
      kind: "reactivation",
      normalizedEmail: "former@example.org",
      fullName: "Luis Ortega",
      initialRole: null,
      locale: "en",
      status: "pending",
      deliveryVersion: 1,
      createdLabel: "Sep 27 · 10:00 AM",
      expiresLabel: "Sep 27 · 10:15 AM",
    };
    const { api } = renderAdmin({ chapter: { id: "ma-dcf", name: "North County Transit Workers" }, items: [reactivation] });
    const card = (await screen.findByRole("heading", { name: "Invite a worker" })).closest("article");
    expect(within(card).getByText("Former participant")).toBeInTheDocument();

    fireEvent.change(within(card).getByLabelText("Full name"), { target: { value: "Should be cleared" } });
    fireEvent.change(within(card).getByLabelText("Starting access"), { target: { value: "steward" } });
    await within(card).findByRole("option", { name: /Fictional unit/ });
    fireEvent.change(within(card).getByLabelText("Unit"), { target: { value: "11111111-2222-4333-8444-555555555555" } });
    fireEvent.click(within(card).getByLabelText("This person took part in this organization before and still has an account"));
    expect(within(card).getByLabelText("Full name")).toBeDisabled();
    expect(within(card).getByLabelText("Starting access")).toBeDisabled();
    expect(within(card).getByText(/Organization Admins only/)).toBeInTheDocument();
    fireEvent.change(within(card).getByLabelText("Email address"), { target: { value: "former@example.org" } });
    fireEvent.click(within(card).getByRole("button", { name: "Send invitation" }));

    await waitFor(() => expect(api.inviteMember).toHaveBeenCalledWith({
      fullName: "",
      email: "former@example.org",
      chapterId: "ma-dcf",
      initialRole: null,
      locale: "en",
      formerMember: true,
    }));
    await waitFor(() => expect(within(card).getByLabelText("This person took part in this organization before and still has an account")).not.toBeChecked());
  });
});

// BUG-UNIONGROUND-INVITE-CHAPTER-LOCKED-TO-CURRENT-CHAPTER-20261003
describe("admin member invitations: choosing the invitee's campaign", () => {
  const local = { id: "hb-local", name: "Harrow Bay Local" };
  const hhs = { id: "hb-hhs", name: "HHS Chapter" };

  it("offers the chapters the database allows and sends the chosen one, without changing the selected campaign", async () => {
    const { api } = renderAdmin({
      chapter: local,
      chapters: [local, hhs],
      items: [{
        id: "11111111-1111-4111-8111-111111111111", fullName: "Nadia Okafor", normalizedEmail: "nadia@example.org",
        chapterId: hhs.id, chapterName: hhs.name, status: "pending", initialRole: null, locale: "en",
        expiresAt: "2026-10-04T12:00:00Z", createdAt: "2026-10-04T11:45:00Z",
      }],
    });
    const card = (await screen.findByRole("heading", { name: "Invite a worker" })).closest("article");
    const picker = within(card).getByLabelText("Campaign");
    expect(picker.tagName).toBe("SELECT");
    expect(picker).not.toBeDisabled();
    expect(picker).toHaveValue(local.id);
    expect(within(picker).getAllByRole("option").map((option) => option.textContent)).toEqual([local.name, hhs.name]);
    expect(within(card).getAllByText(hhs.name).length).toBeGreaterThan(1);

    fireEvent.change(picker, { target: { value: hhs.id } });
    fireEvent.change(within(card).getByLabelText("Full name"), { target: { value: "Tomás Reyes" } });
    fireEvent.change(within(card).getByLabelText("Email address"), { target: { value: "tomas@example.org" } });
    fireEvent.click(within(card).getByRole("button", { name: "Send invitation" }));

    await waitFor(() => expect(api.inviteMember).toHaveBeenCalledWith(expect.objectContaining({
      email: "tomas@example.org",
      chapterId: hhs.id,
    })));
  });

  it("keeps the chapter locked when the admin may invite into one chapter only", async () => {
    renderAdmin({ chapter: local, chapters: [local], items: [] });
    const card = (await screen.findByRole("heading", { name: "Invite a worker" })).closest("article");
    const field = within(card).getByLabelText("Campaign");
    expect(field.tagName).toBe("INPUT");
    expect(field).toBeDisabled();
    expect(field).toHaveValue(local.name);
  });

  it("falls back to the selected campaign for a pick the database did not list", () => {
    const invitations = { chapter: local, chapters: [local, hhs] };
    expect(invitationTargetChapterId(invitations, hhs.id)).toBe(hhs.id);
    expect(invitationTargetChapterId(invitations, "other-org-chapter")).toBe(local.id);
    expect(invitationTargetChapterId(invitations, "")).toBe(local.id);
    expect(invitationTargetChapterId({ chapter: local }, hhs.id)).toBe(local.id);
  });
});

// BUG-UNIONGROUND-INVITE-STARTING-ACCESS-NO-OFFICER-TITLES-20261003
describe("admin member invitations: how officers are represented", () => {
  const chapter = { id: "hb-hhs", name: "HHS Chapter" };
  const titled = (displayTitle) => ({ items: [{ userId: "u-1", fullName: "Nadia Okafor", initials: "NO", memberSince: null, chapterId: chapter.id, chapterName: chapter.name, roles: [], displayTitle }], nextCursor: null });

  it.each([
    ["en", "Titles such as Vice Chair, Treasurer or Secretary are display only and grant no access; Starting access is assigned separately. After the person joins, set their title in the worker directory."],
    ["es", "Los cargos como Vicepresidencia, Tesorería o Secretaría solo se muestran y no dan acceso; el acceso inicial se asigna por separado. Cuando la persona se una, asigna su cargo en el directorio de trabajadores."],
  ])("explains in the form that titles are display-only and set later in the directory (%s)", async (lang, note) => {
    const invitations = { chapter, items: [] };
    const { api } = renderAdmin(invitations, { loadDesk: vi.fn().mockResolvedValue({ ...deskWith(invitations), memberDirectory: titled(null) }) }, lang);
    const heading = lang === "es" ? "Invitar a un trabajador" : "Invite a worker";
    const card = (await screen.findByRole("heading", { name: heading })).closest("article");
    expect(within(card).getByText(note)).toBeInTheDocument();
    if (lang !== "en") return;
    // The explanation changes nothing about what the form sends.
    fireEvent.change(within(card).getByLabelText("Full name"), { target: { value: "Rosa Delgado" } });
    fireEvent.change(within(card).getByLabelText("Email address"), { target: { value: "rosa@example.org" } });
    fireEvent.change(within(card).getByLabelText("Starting access"), { target: { value: "steward" } });
    await within(card).findByRole("option", { name: /Fictional unit/ });
    fireEvent.change(within(card).getByLabelText("Unit"), { target: { value: "11111111-2222-4333-8444-555555555555" } });
    fireEvent.click(within(card).getByRole("button", { name: "Send invitation" }));
    await waitFor(() => expect(api.inviteMember).toHaveBeenCalledWith({
      fullName: "Rosa Delgado", email: "rosa@example.org", chapterId: chapter.id, initialRole: "steward", unitId: "11111111-2222-4333-8444-555555555555", locale: "en", formerMember: false,
    }));
  });

  it("refreshes the desk after a title save so the audit trail shows it", async () => {
    const invitations = { chapter, items: [] };
    const directory = { items: [{ ...titled(null).items[0], displayTitleEditable: true }], nextCursor: null };
    const { api } = renderAdmin(invitations, {
      loadDesk: vi.fn().mockResolvedValue({ ...deskWith(invitations), memberDirectory: directory }),
      setMemberDisplayTitle: vi.fn().mockResolvedValue({ updated: true, displayTitle: "Trustee" }),
    });
    fireEvent.click(await screen.findByRole("button", { name: "Set a title for Nadia Okafor" }));
    fireEvent.change(screen.getByLabelText(/^Title/), { target: { value: "Trustee" } });
    fireEvent.click(screen.getByRole("button", { name: "Save title" }));
    await waitFor(() => expect(api.setMemberDisplayTitle).toHaveBeenCalledWith("u-1", chapter.id, "Trustee"));
    await waitFor(() => expect(api.loadDesk).toHaveBeenCalledTimes(2));
  });

  it("says nothing about titles while the directory cannot carry them", async () => {
    const invitations = { chapter, items: [] };
    const { container } = { container: document.body };
    renderAdmin(invitations, { loadDesk: vi.fn().mockResolvedValue({ ...deskWith(invitations), memberDirectory: { items: [{ userId: "u-1", fullName: "Nadia Okafor", initials: "NO", chapterId: chapter.id, chapterName: chapter.name, roles: [] }], nextCursor: null } }) });
    await screen.findByRole("heading", { name: "Invite a worker" });
    expect(container.textContent).not.toContain("Officer titles");
    expect(screen.getByLabelText("Starting access")).toBeInTheDocument();
  });
});


// REQ-UNIONGROUND-SINGLE-INVITATION-LASTS-LONGER-THAN-15-MINUTES-20261224
// (#15826, decided December 24, 2026: the 15 minutes stay): the form says the
// time before sending, and one press sends an expired one again.
describe("a single invitation works for 15 minutes", () => {
  const chapter = { id: "ma-dcf", name: "North County Transit Workers", timeZone: "America/New_York" };
  const invited = (expiresAt) => ({ id: "inv-1", fullName: "Rosa Delgado", normalizedEmail: "rosa@example.org", chapterId: chapter.id, initialRole: "steward", locale: "es", status: "pending", expiresAt, timeZone: chapter.timeZone });

  it.each([["en", "Send invitation", "15 minutes"], ["es", "Enviar invitación", "15 minutos"]])("says so on the form and on Send (%s)", async (lang, send, time) => {
    renderAdmin({ chapter, items: [] }, {}, lang);
    const button = await screen.findByRole("button", { name: send });
    expect(button).toHaveAccessibleDescription(expect.stringContaining(time));
    expect(document.getElementById("admin-invite-lifetime")).toBeVisible();
  });

  it("turns to Expired while the page is open, and one press sends a new one", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-24T14:00:00Z"), toFake: ["Date", "setTimeout", "clearTimeout"], shouldAdvanceTime: true });
    try {
      const old = invited("2026-12-24T14:15:00Z");
      const { api } = renderAdmin({ chapter, items: [old] }, { loadInvitations: vi.fn().mockResolvedValue({ chapter, items: [{ ...old, id: "inv-2", expiresAt: "2026-12-24T14:30:30Z" }, { ...old, status: "superseded" }] }) });
      expect(await screen.findByText("Expires Dec 24, 2026, 9:15 AM EST")).toBeVisible();
      expect(screen.getByRole("button", { name: "Resend" })).toBeVisible();
      await act(async () => { await vi.advanceTimersByTimeAsync(15 * 60_000 + 500); });
      expect(screen.getByText("The link stopped working Dec 24, 2026, 9:15 AM EST")).toBeVisible();
      expect(screen.getByText("Expired", { selector: ".xus-chip" })).toBeVisible();
      fireEvent.click(screen.getByRole("button", { name: "Send a new invitation to Rosa Delgado" }));
      await waitFor(() => expect(api.resendInvitation).toHaveBeenCalledWith("inv-1"));
      expect(await screen.findByText(/^A new invitation was sent to Rosa Delgado/u)).toHaveAttribute("aria-live", "polite");
    } finally { vi.useRealTimers(); }
  });

  // The email service fails once: the row was replaced already, so the next
  // press must meet the new row, and nothing is called sent that was not.
  it("meets the new row after a send that failed, and says sent only when the list shows it", async () => {
    const old = { ...invited("2026-12-24T14:15:00Z"), status: "expired" };
    const failed = { ...old, id: "inv-2", status: "delivery_failed" };
    const loadInvitations = vi.fn().mockResolvedValueOnce({ chapter, items: [failed, { ...old, status: "superseded" }] })
      .mockResolvedValue({ chapter, items: [{ ...old, id: "inv-3", status: "accepted" }] });
    const resendInvitation = vi.fn().mockRejectedValueOnce(new AdminInvitationError("delivery-unavailable", 502)).mockResolvedValue({ accepted: true });
    const { api } = renderAdmin({ chapter, items: [old] }, { loadInvitations, resendInvitation });
    fireEvent.click(await screen.findByRole("button", { name: "Send a new invitation to Rosa Delgado" }));
    expect(await screen.findByText(/did not go through/u)).toHaveAttribute("role", "alert");
    fireEvent.click(await screen.findByRole("button", { name: "Resend" }));
    await waitFor(() => expect(api.resendInvitation).toHaveBeenLastCalledWith("inv-2"));
    await waitFor(() => expect(loadInvitations).toHaveBeenCalledTimes(2));
    await act(async () => {});
    expect(screen.queryByText(/^A new invitation was sent/u)).toBeNull();
  });
});
