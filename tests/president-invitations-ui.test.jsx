// BUG-UG-CHAPTER-PRESIDENT-CANNOT-INVITE-20261003: the President
// plane's invitation card invites plain members into the chapters the database
// lists for this President, never offers starting access, and hides itself when
// the reader refuses.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PresidentInvitations, presidentInvitationChapterId } from "../src/components/PresidentInvitations.jsx";
import { AdminInvitationError } from "../src/lib/adminInvitationApi.js";
import { t } from "../src/lib/i18n.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { expectHeldWriteFocus } from "./helpers/busyWriteFocus.js";

// A SpokenMessage that says something now (#17086).
const SPOKEN = (_text, node) => node.matches('[aria-live="polite"][aria-atomic="true"]:not(:empty)');

afterEach(cleanup);

const hhs = { id: "hb-hhs", name: "HHS Chapter", grantsAccess: false };
const transit = { id: "hb-transit", name: "Transit Chapter", grantsAccess: false };

function renderCard(invitations, overrides = {}, lang = "en") {
  const api = {
    load: vi.fn().mockResolvedValue(invitations),
    inviteMember: vi.fn().mockResolvedValue({ accepted: true }),
    resendInvitation: vi.fn().mockResolvedValue({ accepted: true }),
    revokeInvitation: vi.fn().mockResolvedValue({ accepted: true }),
    ...overrides,
  };
  const view = render(<LanguageProvider lang={lang}><PresidentInvitations api={api} /></LanguageProvider>);
  return { api, view };
}

describe("President invitation card", () => {
  it.each([
    ["en", "Revoked", "Dec 31, 2025, 10:30 PM PST"],
    ["es", "Revocada", "31 dic 2025, 10:30 p. m. PST"],
  ])("shows the prior-year status date in the chapter's zone (%s)", async (lang, chip, status) => {
    const chapter = { ...hhs, timeZone: "America/Los_Angeles" };
    renderCard({ chapter, chapters: [chapter], items: [{
      id: "older", fullName: "Prior Invitee", normalizedEmail: "prior@example.test", status: "revoked",
      chapterId: chapter.id, createdAt: "2025-12-30T20:00:00Z", revokedAt: "2026-01-01T06:30:00Z",
      expiresAt: "2026-01-05T06:30:00Z", revokedLabel: "Wed, Dec 31 · 10:30 PM PST",
    }] }, {}, lang);
    const row = (await screen.findByText("Prior Invitee")).closest(".xus-row");
    expect(within(row).getByText(status)).toBeVisible();
    // #12826: the status is a chip; the line under the email gives only its date.
    expect(row.querySelector(".sg-chip")).toHaveTextContent(chip);
    expect(row).not.toHaveTextContent(/Jan 5|5 ene/);
  });

  // #15592: the database sends an empty address once the person deleted their account.
  it.each([["en", "Deleted account"], ["es", "Cuenta eliminada"]])("names a deleted account's invitations in the reader's language, each on its own, with no address (%s)", async (lang, name) => {
    const row = (id, createdAt) => ({ id, fullName: "Deleted account", normalizedEmail: "", status: "accepted", chapterId: hhs.id, createdAt, acceptedAt: createdAt });
    renderCard({ chapter: hhs, chapters: [hhs], items: [row("first", "2026-11-02T12:00:00Z"), row("second", "2026-11-05T12:00:00Z")] }, {}, lang);
    const names = await screen.findAllByText(name);
    expect(names).toHaveLength(2);
    for (const item of names) expect(item.closest(".xus-row").textContent).not.toMatch(/@|invalid/);
  });

  // #15601: a year after it ended, an invitation nobody accepted has no name and no address.
  it.each([["en", "Name removed", "Expired"], ["es", "Nombre eliminado", "Vencida"]])("keeps how an old invitation ended once its name is removed, with nothing to send again (%s)", async (lang, name, status) => {
    renderCard({ chapter: hhs, chapters: [hhs], items: [{ id: "old", fullName: "Name removed", normalizedEmail: "", status: "expired", chapterId: hhs.id, createdAt: "2025-11-02T12:00:00Z", expiresAt: "2025-11-02T12:15:00Z" }] }, {}, lang);
    const row = (await screen.findByText(name)).closest(".xus-row");
    expect(row.querySelector("[data-status]")).toHaveAttribute("data-status", "expired");
    expect(row.querySelector("[data-status]")).toHaveTextContent(status);
    expect(within(row).queryAllByRole("button")).toEqual([]);
    expect(row.textContent).not.toContain("@");
  });

  // #15826: the list is read again after a send; when that fails too, the page
  // still says what became of the send.
  it.each([
    ["a failed send", { resendInvitation: vi.fn().mockRejectedValue(new TypeError("Failed to fetch")) }, "alert", "admin.invitationUnconfirmed"],
    ["a sent one", {}, null, "admin.invitationAccepted"],
  ])("keeps the sentence about %s when the list cannot be read afterwards", async (_name, overrides, role, key) => {
    const list = { chapter: hhs, chapters: [hhs], items: [{ id: "i1", fullName: "Dana Wu", normalizedEmail: "dana@example.test", status: "pending", chapterId: hhs.id, createdAt: "2099-01-01T12:00:00Z", expiresAt: "2099-01-01T12:15:00Z" }] };
    const load = vi.fn().mockResolvedValueOnce(list).mockRejectedValue(new TypeError("Failed to fetch"));
    renderCard(list, { load, ...overrides });
    fireEvent.click(await screen.findByRole("button", { name: t("en", "admin.invitationResend") }));
    expect(await screen.findByRole("button", { name: t("en", "app.tryAgain") })).toBeVisible();
    expect((role ? screen.getAllByRole(role) : screen.getAllByText(SPOKEN)).map((element) => element.textContent)).toContain(t("en", key));
  });

  it("shows nothing when the database does not list a chapter for this President", async () => {
    const refused = renderCard(null, { load: vi.fn().mockRejectedValue(new Error("admin role required")) });
    // Only the card's empty, visually hidden status line stays in the page
    // (BUG-UG-PRESIDENT-INVITATIONS-LIST-HOLDS-OTHER-CHAPTERS-20261125).
    const onlyEmptyStatus = (container) => {
      expect(container.children).toHaveLength(1);
      expect(container.firstChild).toHaveAttribute("aria-live", "polite");
      expect(container.firstChild).toHaveTextContent(/^$/);
    };
    await waitFor(() => expect(refused.api.load).toHaveBeenCalled());
    onlyEmptyStatus(refused.view.container);
    cleanup();
    const empty = renderCard({ chapter: hhs, chapters: [], items: [] });
    await waitFor(() => expect(empty.api.load).toHaveBeenCalled());
    onlyEmptyStatus(empty.view.container);
  });

  it("invites a plain member into the President's only chapter, with no starting access offered", async () => {
    const { api } = renderCard({ chapter: hhs, chapters: [hhs], items: [] });
    const card = await screen.findByRole("region", { name: "Invite a worker" });
    expect(within(card).queryByLabelText("Starting access")).not.toBeInTheDocument();
    expect(within(card).getByLabelText("Campaign")).toBeDisabled();
    expect(within(card).getByLabelText("Campaign")).toHaveValue("HHS Chapter");
    fireEvent.change(within(card).getByLabelText("Full name"), { target: { value: "Nadia Okafor" } });
    fireEvent.change(within(card).getByLabelText("Email address"), { target: { value: "nadia@example.org" } });
    fireEvent.click(within(card).getByRole("button", { name: "Send invitation" }));
    await waitFor(() => expect(api.inviteMember).toHaveBeenCalledWith({
      fullName: "Nadia Okafor", email: "nadia@example.org", chapterId: "hb-hhs", initialRole: null, locale: "en", formerMember: false,
    }));
    await waitFor(() => expect(api.load).toHaveBeenCalledTimes(2));
  });

  it("lets a President of two chapters choose, and resend an invitation", async () => {
    const invitation = { id: "11111111-1111-4111-8111-111111111111", fullName: "Tomás Reyes", normalizedEmail: "tomas@example.org", chapterId: transit.id, chapterName: transit.name, status: "pending", expiresLabel: "Oct 4 · 9:00 PM" };
    const { api } = renderCard({ chapter: hhs, chapters: [hhs, transit], items: [invitation] });
    const card = await screen.findByRole("region", { name: "Invite a worker" });
    const picker = within(card).getByLabelText("Campaign");
    expect(picker.tagName).toBe("SELECT");
    fireEvent.change(picker, { target: { value: transit.id } });
    fireEvent.change(within(card).getByLabelText("Full name"), { target: { value: "Ana Ruiz" } });
    fireEvent.change(within(card).getByLabelText("Email address"), { target: { value: "ana@example.org" } });
    fireEvent.click(within(card).getByRole("button", { name: "Send invitation" }));
    await waitFor(() => expect(api.inviteMember).toHaveBeenCalledWith(expect.objectContaining({ chapterId: transit.id, initialRole: null })));
    expect(within(card).getByText(/9:00 PM · Transit Chapter/)).toBeInTheDocument();
    fireEvent.click(within(card).getByRole("button", { name: "Resend" }));
    await waitFor(() => expect(api.resendInvitation).toHaveBeenCalledWith(invitation.id));
  });

  it("revokes only after confirmation, can cancel, sends the chosen language, and reports a failed action", async () => {
    const invitation = { id: "22222222-2222-4222-8222-222222222222", fullName: "Lena Park", normalizedEmail: "lena@example.org", chapterId: hhs.id, chapterName: hhs.name, status: "pending", expiresLabel: "Oct 5 · 9:00 PM" };
    const { api } = renderCard({ chapter: hhs, chapters: [hhs], items: [invitation] }, {
      resendInvitation: vi.fn().mockRejectedValue(new Error("invitation not permitted")),
    });
    const card = await screen.findByRole("region", { name: "Invite a worker" });

    fireEvent.click(within(card).getByRole("button", { name: "Revoke invitation" }));
    const confirm = within(card).getByRole("group", { name: /Lena Park/ });
    fireEvent.click(within(confirm).getByRole("button", { name: "Cancel" }));
    expect(within(card).queryByRole("group", { name: /Lena Park/ })).not.toBeInTheDocument();
    expect(api.revokeInvitation).not.toHaveBeenCalled();

    fireEvent.click(within(card).getByRole("button", { name: "Revoke invitation" }));
    fireEvent.click(within(within(card).getByRole("group", { name: /Lena Park/ })).getByRole("button", { name: "Yes, revoke" }));
    await waitFor(() => expect(api.revokeInvitation).toHaveBeenCalledWith(invitation.id));
    await waitFor(() => expect(api.load).toHaveBeenCalledTimes(2));

    fireEvent.click(within(card).getByRole("button", { name: "Resend" }));
    expect(await within(card).findByRole("alert")).toHaveTextContent("The invitation could not be processed.");

    fireEvent.change(within(card).getByLabelText("Invitation language"), { target: { value: "es" } });
    fireEvent.change(within(card).getByLabelText("Full name"), { target: { value: "Lena Park" } });
    fireEvent.change(within(card).getByLabelText("Email address"), { target: { value: "lena@example.org" } });
    fireEvent.click(within(card).getByRole("button", { name: "Send invitation" }));
    await waitFor(() => expect(api.inviteMember).toHaveBeenCalledWith(expect.objectContaining({ locale: "es", initialRole: null })));
  });

  describe.each(["en", "es"])("revocation feedback in %s", (lang) => {
    const invitation = { id: "44444444-4444-4444-8444-444444444444", fullName: "Lena Park",
      normalizedEmail: "lena@example.org", chapterId: hhs.id, status: "pending" };
    const list = { chapter: hhs, chapters: [hhs], items: [invitation] };
    const unconfirmed = lang === "en"
      ? "We couldn't confirm whether the invitation was revoked. Reload the page to check its status before trying again."
      : "No pudimos confirmar si se revocó la invitación. Recarga la página para comprobar su estado antes de intentarlo de nuevo.";
    async function revoke() {
      const row = (await screen.findByText(invitation.fullName)).closest(".xus-row");
      fireEvent.click(within(row).getByRole("button", { name: t(lang, "admin.invitationRevoke") }));
      const confirm = within(row).getByRole("group", { name: /Lena Park/ });
      fireEvent.click(within(confirm).getByRole("button", { name: t(lang, "admin.invitationRevokeYes") }));
      return row;
    }

    it("confirms revocation next to the row only when the new read says it was revoked", async () => {
      const load = vi.fn().mockResolvedValueOnce(list).mockResolvedValueOnce({
        ...list, items: [{ ...invitation, status: "revoked" }],
      });
      const { api } = renderCard(list, { load }, lang);
      const row = await revoke();
      expect(await within(row).findByText(SPOKEN)).toHaveTextContent(lang === "en" ? "The invitation was revoked." : "La invitación fue revocada.");
      expect(screen.queryByText(t(lang, "admin.invitationAccepted"))).toBeNull();
      expect(api.revokeInvitation).toHaveBeenCalledExactlyOnceWith(invitation.id);
    });

    it.each(["still pending", "missing", "refresh failed"])("does not confirm an accepted revoke when the result is %s", async (result) => {
      const load = vi.fn().mockResolvedValueOnce(list);
      if (result === "refresh failed") load.mockRejectedValueOnce(new TypeError("Failed to fetch"));
      else load.mockResolvedValueOnce(result === "missing" ? { ...list, items: [] } : list);
      renderCard(list, { load }, lang);
      const row = await revoke();
      const alert = await (result === "still pending" ? within(row) : screen).findByText(unconfirmed);
      expect(alert).toHaveAttribute("role", "alert");
      expect(screen.queryByText(t(lang, "admin.invitationAccepted"))).toBeNull();
      expect(screen.queryByText(t(lang, "admin.invitationRevoked"))).toBeNull();
    });

    it.each([
      [403, "not-permitted", "You don't have permission to revoke this invitation.", "No tienes permiso para revocar esta invitación."],
      [401, "session-expired", "Sign in again to revoke this invitation.", "Vuelve a iniciar sesión para revocar esta invitación."],
      [429, "rate-limited", "Too many attempts to revoke invitations. Wait before trying again.", "Hubo demasiados intentos de revocar invitaciones. Espera antes de volver a intentarlo."],
      [503, "not-configured", "Revoking invitations is not available right now.", "En este momento no se pueden revocar invitaciones."],
      [400, "request-unavailable", "The invitation could not be revoked. Reload the page to check its status before trying again.",
        "No se pudo revocar la invitación. Recarga la página para comprobar su estado antes de intentarlo de nuevo."],
      [0, null, null, null],
    ])("explains a revoke failure beside the row (status %i)", async (status, code, english, spanish) => {
      const failure = status ? new AdminInvitationError(code, status) : new TypeError("Failed to fetch");
      const { api } = renderCard(list, { revokeInvitation: vi.fn().mockRejectedValueOnce(failure) }, lang);
      const row = await revoke();
      expect(await within(row).findByRole("alert")).toHaveTextContent((lang === "en" ? english : spanish) ?? unconfirmed);
      expect(api.load).toHaveBeenCalledTimes(1);
      expect(api.inviteMember).not.toHaveBeenCalled();
    });

    it("shows the server's retry time in the invitation chapter's zone after a 429", async () => {
      const chapter = { ...hhs, timeZone: "America/Los_Angeles" };
      const failure = new AdminInvitationError("rate-limited", 429, { retryAt: "2099-01-02T06:30:00Z" });
      const { api } = renderCard({ ...list, chapter, chapters: [chapter] }, {
        revokeInvitation: vi.fn().mockRejectedValueOnce(failure),
      }, lang);
      const row = await revoke();
      expect(await within(row).findByRole("alert")).toHaveTextContent(lang === "en"
        ? "Too many attempts to revoke invitations. Try again after Jan 1, 2099, 10:30 PM PST."
        : "Hubo demasiados intentos de revocar invitaciones. Vuelve a intentarlo después del 1 ene 2099, 10:30 p. m. PST.");
      expect(api.load).toHaveBeenCalledTimes(1);
      expect(api.revokeInvitation).toHaveBeenCalledExactlyOnceWith(invitation.id);
    });
  });

  // BUG-UG-ACCEPTED-INVITATIONS-SHOW-EXPIRY-20261102: the expiry shows
  // only while pending; accepted and revoked rows show when that happened, and
  // only when the list returned the time.
  it("shows the expiry while pending or expired and the accepted or revoked time otherwise, with its zone", async () => {
    const row = (id, status, fields = {}) => ({
      id, fullName: `Invitee ${id}`, normalizedEmail: `${id}@example.org`, chapterId: hhs.id, chapterName: hhs.name, status,
      expiresAt: "2099-01-01T00:00:00Z", timeZone: "UTC", expiresLabel: "Thu, Jan 1 · 12:00 AM UTC", acceptedLabel: "", revokedLabel: "", ...fields,
    });
    const rows = [
      row("pending", "pending"),
      row("accepted", "accepted", { expiresAt: "2026-11-02T16:23:00Z", expiresLabel: "Mon, Nov 2 · 4:23 PM UTC", acceptedLabel: "Mon, Nov 2 · 4:14 PM UTC" }),
      row("revoked", "revoked", { expiresAt: "2026-11-02T16:23:00Z", expiresLabel: "Mon, Nov 2 · 4:23 PM UTC", revokedLabel: "Mon, Nov 2 · 4:20 PM UTC" }),
      row("untimed", "revoked", { expiresAt: "2026-11-02T16:23:00Z", expiresLabel: "Mon, Nov 2 · 4:23 PM UTC" }),
      row("expired", "expired", { expiresAt: "2026-10-01T00:00:00Z", expiresLabel: "Wed, Oct 1 · 12:00 AM UTC" }),
      row("lapsed", "pending", { expiresAt: "2026-10-01T00:00:00Z", expiresLabel: "Wed, Oct 1 · 12:00 AM UTC" }),
    ];
    renderCard({ chapter: hhs, chapters: [hhs, transit], items: rows });
    const card = await screen.findByRole("region", { name: "Invite a worker" });
    // #12826 (U04-179): the status is a chip with its tone; the line gives only dates and the chapter.
    const rowOf = (id) => within(card).getByText(`${id}@example.org`).closest(".xus-rowmain");
    const line = (id) => rowOf(id).querySelectorAll(".xus-meta")[1].textContent;
    const chip = (id) => [rowOf(id).querySelector(".sg-chip").textContent, [...rowOf(id).querySelector(".sg-chip").classList].find((name) => /^sg-chip--(ok|due|danger|info|neutral)$/u.test(name))];
    expect(line("pending")).toBe("Expires Jan 1, 2099, 12:00 AM UTC · HHS Chapter");
    expect(line("accepted")).toBe("Mon, Nov 2 · 4:14 PM UTC · HHS Chapter");
    expect(line("revoked")).toBe("Mon, Nov 2 · 4:20 PM UTC · HHS Chapter");
    expect(line("untimed")).toBe("HHS Chapter");
    expect(line("expired")).toBe("The link stopped working Oct 1, 2026, 12:00 AM UTC · HHS Chapter");
    expect(line("lapsed")).toBe("The link stopped working Oct 1, 2026, 12:00 AM UTC · HHS Chapter");
    expect(chip("pending")).toEqual(["Pending", "sg-chip--due"]);
    expect(chip("accepted")).toEqual(["Accepted", "sg-chip--ok"]);
    expect(chip("revoked")).toEqual(["Revoked", "sg-chip--neutral"]);
    expect(chip("lapsed")).toEqual(["Expired", "sg-chip--danger"]);
    // Expired links stay resendable; accepted and revoked rows offer nothing.
    expect(within(card).getAllByRole("button", { name: "Resend" })).toHaveLength(1);
    expect(within(card).getAllByRole("button", { name: /^Send a new invitation to Invitee/u })).toHaveLength(2);
  });

  // REQ-UG-MEMBER-SENT-INVITATIONS-20261111 (#8171): a member-sent
  // invitation names the member who sent it; others say nothing about a sender.
  it("names the member who sent a member-sent invitation", async () => {
    const row = (id, fields = {}) => ({ id, fullName: `Invitee ${id}`, normalizedEmail: `${id}@example.org`, chapterId: hhs.id, chapterName: hhs.name, status: "pending",
      expiresAt: "2099-01-01T00:00:00Z", expiresLabel: "Thu, Jan 1 · 12:00 AM ET", ...fields });
    renderCard({ chapter: hhs, chapters: [hhs], items: [row("sent", { source: "member", sentByMemberName: "Sam Okafor" }), row("unnamed", { source: "member" }), row("admin", { source: "adhoc" })] });
    const card = await screen.findByRole("region", { name: "Invite a worker" });
    const metas = (id) => [...within(card).getByText(`${id}@example.org`).closest(".xus-rowmain").querySelectorAll(".xus-meta")].map((node) => node.textContent);
    expect(metas("sent")).toContain("Sent by worker Sam Okafor");
    expect(metas("unnamed")).toContain("Sent by a worker");
    expect(metas("admin").join(" ")).not.toMatch(/Sent by/u);
  });

  it("only ever targets a chapter the database listed", () => {
    expect(presidentInvitationChapterId({ chapters: [hhs, transit] }, transit.id)).toBe(transit.id);
    expect(presidentInvitationChapterId({ chapters: [hhs, transit] }, "other-org-chapter")).toBe(hhs.id);
    expect(presidentInvitationChapterId({ chapters: [] }, hhs.id)).toBeNull();
  });
});

describe("President invitations keep focus while they are sent (record 8435)", () => {
  it("keeps Send invitation focused while the invitation is sent, and sends it once", async () => {
    const { api } = renderCard({ chapter: hhs, chapters: [hhs], items: [] });
    const card = await screen.findByRole("region", { name: "Invite a worker" });
    fireEvent.change(within(card).getByLabelText("Full name"), { target: { value: "Nadia Okafor" } });
    fireEvent.change(within(card).getByLabelText("Email address"), { target: { value: "nadia@example.org" } });
    await expectHeldWriteFocus(api.inviteMember, within(card).getByRole("button", { name: "Send invitation" }));
    expect(api.inviteMember).toHaveBeenCalledTimes(1);
  });
});

// Record 8435: Resend and the confirmed revoke keep focus
// while their write runs and run once.
describe("President invitation actions keep focus while they run", () => {
  const invitation = { id: "33333333-3333-4333-8333-333333333333", fullName: "Tomás Reyes", normalizedEmail: "tomas@example.org", chapterId: hhs.id, chapterName: hhs.name, status: "pending", expiresLabel: "Oct 4 · 9:00 PM" };
  it("keeps Resend focused while the invitation is resent, and resends it once", async () => {
    const { api } = renderCard({ chapter: hhs, chapters: [hhs], items: [invitation] });
    const card = await screen.findByRole("region", { name: "Invite a worker" });
    await expectHeldWriteFocus(api.resendInvitation, within(card).getByRole("button", { name: "Resend" }));
    expect(api.resendInvitation).toHaveBeenCalledTimes(1);
  });
  // Confirming closes its own group, so focus leaves with it by design; while the
  // revoke runs, the card's pending Revoke refuses to open another confirm.
  it("revokes once and refuses another revoke while it runs", async () => {
    let release;
    const { api } = renderCard({ chapter: hhs, chapters: [hhs], items: [invitation] }, {
      revokeInvitation: vi.fn(() => new Promise((resolve) => { release = resolve; })),
    });
    const card = await screen.findByRole("region", { name: "Invite a worker" });
    fireEvent.click(within(card).getByRole("button", { name: "Revoke invitation" }));
    fireEvent.click(within(within(card).getByRole("group", { name: /Tomás Reyes/ })).getByRole("button", { name: "Yes, revoke" }));
    const revoke = within(card).getByRole("button", { name: "Revoke invitation" });
    expect(revoke).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(revoke);
    expect(within(card).queryByRole("group", { name: /Tomás Reyes/ })).not.toBeInTheDocument();
    expect(api.revokeInvitation).toHaveBeenCalledTimes(1);
    await act(async () => { release({ accepted: true }); });
  });

  // #15826: an open page says Expired at the moment the link stops working.
  it("turns to Expired while the page is open, with one press for a new one", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-24T14:00:00Z"), toFake: ["Date", "setTimeout", "clearTimeout"], shouldAdvanceTime: true });
    try {
      renderCard({ chapter: hhs, chapters: [hhs], items: [{ id: "one", fullName: "Rosa Delgado", normalizedEmail: "rosa@example.org", chapterId: hhs.id, chapterName: hhs.name, status: "pending", expiresAt: "2026-12-24T14:15:00Z", timeZone: "UTC" }] });
      expect(await screen.findByRole("button", { name: "Resend" })).toBeVisible();
      await act(async () => { await vi.advanceTimersByTimeAsync(15 * 60_000 + 500); });
      expect(screen.getByRole("button", { name: "Send a new invitation to Rosa Delgado" })).toBeVisible();
      expect(screen.getByText(/The link stopped working Dec 24, 2026, 2:15 PM UTC/u)).toBeVisible();
    } finally { vi.useRealTimers(); }
  });
});
