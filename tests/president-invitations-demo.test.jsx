// BUG-UG-DEMO-PRESIDENT-INVITE-PAGE-BLANK-20261124 (#9775): on the
// demo, President > Invite a worker showed its heading and nothing else,
// because the app gave the card no api on SAMPLE and the card then rendered
// nothing. The demo now reads the chapter's invitations and shows the notice
// Admin shows; its own page says when the read fails instead of going blank.
import { readFileSync } from "node:fs";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PresidentInvitations } from "../src/components/PresidentInvitations.jsx";
import { WorkspacePages } from "../src/components/WorkspacePages.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t as translate } from "../src/lib/i18n.js";
import { loadMemberInvitations } from "../src/lib/memberApi.js";

const alder = { id: "tv-alder-falls", name: "Alder Falls Residential", grantsAccess: false };
const pendingRow = { id: "33333333-3333-4333-8333-333333333333", fullName: "Rosa Delgado", normalizedEmail: "rosa.delgado@example.test", chapterId: alder.id, chapterName: alder.name, status: "pending", expiresLabel: "Nov 25 · 9:00 PM" };

beforeEach(() => { window.history.replaceState({}, "", "/m/vp/invitations"); });
afterEach(() => { cleanup(); window.history.replaceState({}, "", "/"); });

function renderPage(api, { lang = "en", location = "/m/vp/invitations" } = {}) {
  window.history.replaceState({}, "", location);
  return render(<LanguageProvider lang={lang}>
    <WorkspacePages view="vp" hat="vp" location={location} navigate={vi.fn()} menu={false}>
      <PresidentInvitations api={api} />
    </WorkspacePages>
  </LanguageProvider>);
}

describe("the President's invitation page on the demo", () => {
  // #12775 (U04-177, U04-182): the page shows the invite form it is named
  // for, every field off and Send saying why, and does not repeat the hero's
  // title as a second heading.
  for (const [lang, subtitle, reason] of [
    ["en", "The demo doesn’t send invitations. The form shows what an invitation asks for, and the campaign’s invitations are below.", "The demo doesn’t send invitations."],
    ["es", "La demostración no envía invitaciones. El formulario muestra lo que pide una invitación, y las invitaciones de la campaña están abajo.", "La demostración no envía invitaciones."],
  ]) {
    it(`shows the invite form switched off and the chapter's invitations, with no resend or revoke (${lang})`, async () => {
      const inviteMember = vi.fn();
      const api = { load: vi.fn().mockResolvedValue({ chapter: alder, chapters: [alder], items: [pendingRow] }), sendingUnavailable: true, inviteMember };
      renderPage(api, { lang });
      const region = await screen.findByRole("region", { name: translate(lang, "admin.inviteTitle") });
      expect(within(region).getByText(subtitle)).toBeVisible();
      expect(within(region).queryByText(translate(lang, "vp.inviteSub"))).not.toBeInTheDocument();
      expect(within(region).queryByRole("heading")).not.toBeInTheDocument();
      expect(within(region).getByText("Rosa Delgado")).toBeVisible();
      const send = within(region).getByRole("button", { name: translate(lang, "admin.invitationSend") });
      expect(send).toHaveAttribute("aria-disabled", "true");
      expect(send).toHaveAccessibleDescription(reason);
      expect(within(region).getByLabelText(translate(lang, "admin.inviteEmail"))).toBeDisabled();
      expect(within(region).getByLabelText(translate(lang, "admin.inviteName"))).toBeDisabled();
      expect(within(region).getByLabelText(translate(lang, "admin.inviteLanguage"))).toBeDisabled();
      fireEvent.click(send);
      fireEvent.submit(send.closest("form"));
      expect(inviteMember).not.toHaveBeenCalled();
      expect(within(region).queryByRole("button", { name: translate(lang, "admin.invitationResend") })).not.toBeInTheDocument();
      expect(within(region).queryByRole("button", { name: translate(lang, "admin.invitationRevoke") })).not.toBeInTheDocument();
    });
  }

  it("keeps the section title on the President overview, where no hero names the card", async () => {
    renderPage({ load: vi.fn().mockResolvedValue({ chapter: alder, chapters: [alder], items: [pendingRow] }), sendingUnavailable: true }, { location: "/m/vp" });
    expect(await screen.findByText("Rosa Delgado")).toBeVisible();
    // #12882: the overview card is a summary.
    expect(screen.getByRole("heading", { name: "Invitations" })).toBeVisible();
  });

  // #12882:
  // the overview shows the three newest invitations and links to the
  // invitations page, where the form and the full list stay.
  it.each([
    ["en", "Invitations", "The three newest. The form and the full list open from the buttons below.", "Invite a worker", "See all invitations", "Pending"],
    ["es", "Invitaciones", "Las tres más recientes. El formulario y la lista completa se abren con los botones de abajo.", "Invitar a un trabajador", "Ver todas las invitaciones", "Pendiente"],
  ])("summarises the three newest invitations on the President overview (%s)", async (lang, title, sub, invite, seeAll, pending) => {
    const rows = ["Rosa Delgado", "Marcus Webb", "Lena Ortiz", "Dana Pruitt"].map((fullName, index) => ({
      ...pendingRow, id: `inv-${index}`, fullName, normalizedEmail: `person${index}@example.test`,
      status: index === 1 ? "accepted" : "pending",
    }));
    renderPage({ load: vi.fn().mockResolvedValue({ chapter: alder, chapters: [alder], items: rows }), sendingUnavailable: true }, { lang, location: "/m/vp" });
    const region = await screen.findByRole("region", { name: title });
    expect(within(region).getByRole("heading", { name: title })).toBeVisible();
    expect(within(region).getByText(sub)).toBeVisible();
    expect([...region.querySelectorAll(".xus-name")].map((node) => node.textContent)).toEqual(["Rosa Delgado", "Marcus Webb", "Lena Ortiz"]);
    expect(within(region).getAllByText(pending)).toHaveLength(2);
    expect(within(region).queryByRole("button", { name: translate(lang, "admin.invitationSend") })).not.toBeInTheDocument();
    expect(within(region).queryByRole("navigation")).not.toBeInTheDocument();
    expect(within(region).getByRole("link", { name: invite })).toHaveAttribute("href", "/m/vp/invitations");
    expect(within(region).getByRole("link", { name: seeAll })).toHaveAttribute("href", "/m/vp/invitations");
  });

  it("opens the invitations page in the app from the overview summary, keeping the worn hat", async () => {
    const navigate = vi.fn();
    window.history.replaceState({}, "", "/m/vp");
    render(<LanguageProvider lang="en">
      <WorkspacePages view="vp" hat="vp" location="/m/vp" navigate={navigate} menu={false}>
        <PresidentInvitations api={{ load: vi.fn().mockResolvedValue({ chapter: alder, chapters: [alder], items: [pendingRow] }), sendingUnavailable: true }} />
      </WorkspacePages>
    </LanguageProvider>);
    const region = await screen.findByRole("region", { name: "Invitations" });
    const link = within(region).getByRole("link", { name: "See all invitations" });
    expect(fireEvent.click(link)).toBe(false);
    expect(navigate).toHaveBeenCalledWith("vp", "/m/vp/invitations", null, { replace: false });
  });

  it("says when the chapter has no invitations yet on the overview summary", async () => {
    renderPage({ load: vi.fn().mockResolvedValue({ chapter: alder, chapters: [alder], items: [] }), sendingUnavailable: true }, { location: "/m/vp" });
    const region = await screen.findByRole("region", { name: "Invitations" });
    expect(within(region).getByText(translate("en", "admin.invitationsEmpty"))).toBeVisible();
    expect(within(region).getByRole("link", { name: "See all invitations" })).toHaveAttribute("href", "/m/vp/invitations");
  });

  it("says at once that the demo does not send invitations, before the read answers and when it lists no chapter", async () => {
    let answer;
    const load = vi.fn(() => new Promise((resolve) => { answer = resolve; }));
    renderPage({ load, sendingUnavailable: true });
    const region = screen.getByRole("region", { name: "Invite a worker" });
    expect(within(region).getByText(translate("en", "vp.inviteDemoSub"))).toBeVisible();
    // #12886 (U04-178, U04-183): the subtitle is the one demo sentence; the
    // separate notice card that read as an empty input is gone.
    expect(within(region).queryByText("This demo does not send invitations.")).toBeNull();
    await act(async () => { answer({ chapter: null, chapters: [], items: [] }); });
    const after = screen.getByRole("region", { name: "Invite a worker" });
    expect(within(after).getByText(translate("en", "vp.inviteDemoSub"))).toBeVisible();
    expect(within(after).queryByText("This demo does not send invitations.")).toBeNull();
    expect(screen.queryByRole("button", { name: "Send invitation" })).not.toBeInTheDocument();
  });

  it("keeps the demo sentence above a failed read and its Try again", async () => {
    renderPage({ load: vi.fn().mockRejectedValue(new Error("network")), sendingUnavailable: true }, { lang: "es" });
    const region = await screen.findByRole("region", { name: "Invitar a un trabajador" });
    expect(within(region).getByText(translate("es", "vp.inviteDemoSub"))).toBeVisible();
    expect(within(region).queryByText("En esta demostración no se pueden enviar invitaciones.")).toBeNull();
    expect(await within(region).findByRole("alert")).toHaveTextContent(translate("es", "admin.invitationsUnavailable"));
    expect(within(region).getByRole("button", { name: translate("es", "app.tryAgain") })).toBeInTheDocument();
  });

  it("is given a read-only invitation api on SAMPLE, not none", () => {
    const app = readFileSync("src/App.jsx", "utf8");
    const start = app.indexOf("const presidentInvitationApi = useMemo(");
    const wiring = app.slice(start, app.indexOf("}), [fixtureDemo, sampleLive, lang]);", start));
    expect(wiring).not.toMatch(/fixtureDemo \|\| sampleLive \? null|fixtureDemo \? null/);
    // #11178: load takes the history limit the card asks for (50, then 100).
    // #15250: kept to the chapters the President presides over.
    expect(wiring).toMatch(/sampleLive \? \{\s*load: async \(options\) => presidentInvitationsScope\(await loadMemberInvitations\(supabase, lang, options\)\),\s*sendingUnavailable: true,\s*\}/);
  });
});

describe("the President overview on the demo (#9465)", () => {
  it.each([
    ["en", { code: "", message: "TypeError: Failed to fetch" }, "Invitations could not be loaded.", "Try again", "Dec 31, 2098, 9:30 PM EST"],
    ["es", { code: "57014", message: "canceling statement due to statement timeout" }, "No se pudieron cargar las invitaciones.", "Reintentar", "31 dic 2098, 9:30 p. m. EST"],
  ])("recovers the list after a failed read and shows the held-zone date (%s)", async (lang, error, notice, retryLabel, date) => {
    const invitation = { ...pendingRow, expiresAt: "2099-01-01T02:30:00Z" };
    const rpc = vi.fn().mockResolvedValueOnce({ data: null, error })
      .mockResolvedValueOnce({ data: { chapter: alder, chapters: [alder], items: [invitation] }, error: null })
      .mockResolvedValueOnce({ data: { released: false }, error: null });
    // The dated status line is on the invitations page; the overview shows a summary (#12882).
    renderPage({ load: () => loadMemberInvitations({ rpc }, lang), sendingUnavailable: true }, { lang, location: "/m/vp/invitations" });

    expect(await screen.findByRole("alert")).toHaveTextContent(notice);
    expect(screen.queryByText("Rosa Delgado")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: retryLabel }));

    const member = await screen.findByText("Rosa Delgado");
    const card = within(member.closest("section"));
    expect(card.getByText((text) => text.includes(date))).toBeVisible();
    expect(card.queryByRole("alert")).not.toBeInTheDocument();
    expect(card.getByRole("button", { name: translate(lang, "admin.invitationSend") })).toHaveAttribute("aria-disabled", "true");
    expect(rpc.mock.calls).toEqual([
      ["get_member_invitations", { p_limit: 50 }],
      ["get_member_invitations", { p_limit: 50 }],
      ["get_group_time_zones"],
    ]);
  });

  it.each([
    { code: "42501", message: "admin role required" },
    { code: "PGRST202", message: "Could not find the function in the schema cache" },
    { code: "42883", message: "function does not exist" },
  ])("still hides the overview card for $code", async (error) => {
    const rpc = vi.fn().mockResolvedValue({ data: null, error });
    renderPage({ load: () => loadMemberInvitations({ rpc }), sendingUnavailable: true }, { location: "/m/vp" });

    await act(async () => {});
    expect(rpc).toHaveBeenCalledExactlyOnceWith("get_member_invitations", { p_limit: 50 });
    expect(screen.queryByRole("region", { name: "Invite a worker" })).not.toBeInTheDocument();
  });

  it("still hides an explicit forbidden overview read", async () => {
    const load = vi.fn().mockRejectedValue(Object.assign(new Error("Forbidden"), { status: 403 }));
    renderPage({ load, sendingUnavailable: true }, { location: "/m/vp" });

    await act(async () => {});
    expect(load).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("region", { name: "Invite a worker" })).not.toBeInTheDocument();
  });
});

describe("the President's invitation page when the read fails", () => {
  it("says the invitations could not be loaded and tries again, instead of a blank page", async () => {
    const load = vi.fn()
      .mockRejectedValueOnce(new Error("network"))
      .mockResolvedValue({ chapter: alder, chapters: [alder], items: [] });
    renderPage({ load, inviteMember: vi.fn(), resendInvitation: vi.fn(), revokeInvitation: vi.fn() });
    const region = await screen.findByRole("region", { name: "Invite a worker" });
    expect(within(region).getByText(translate("en", "vp.inviteSub"))).toBeVisible();
    expect(within(region).getByRole("alert")).toHaveTextContent("Invitations could not be loaded.");
    fireEvent.click(within(region).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
    expect(await within(screen.getByRole("region", { name: "Invite a worker" })).findByRole("button", { name: "Send invitation" })).toBeVisible();
  });

  it("holds Try again while its read runs, so two presses start one read", async () => {
    const pending = [];
    const load = vi.fn(() => new Promise((resolve, reject) => { pending.push({ resolve, reject }); }));
    renderPage({ load, inviteMember: vi.fn(), resendInvitation: vi.fn(), revokeInvitation: vi.fn() });
    await act(async () => { pending[0].reject(new Error("network")); });
    const retry = await screen.findByRole("button", { name: "Try again" });
    fireEvent.click(retry);
    fireEvent.click(retry);
    expect(load).toHaveBeenCalledTimes(2);
    expect(retry).toHaveAttribute("aria-busy", "true");
    await act(async () => { pending[1].resolve({ chapter: alder, chapters: [alder], items: [pendingRow] }); });
    expect(await screen.findByRole("button", { name: "Send invitation" })).toBeVisible();
    expect(screen.getByText("Rosa Delgado")).toBeVisible();
  });

  it("lets only the newest read set the page: an older read answering late, as a list or a failure, is ignored", async () => {
    const reads = [];
    const makeApi = () => ({ load: vi.fn(() => new Promise((resolve, reject) => { reads.push({ resolve, reject }); })), sendingUnavailable: true });
    const view = renderPage(makeApi());
    const wrapPage = (api) => <LanguageProvider lang="en">
      <WorkspacePages view="vp" hat="vp" location="/m/vp/invitations" navigate={vi.fn()} menu={false}><PresidentInvitations api={api} /></WorkspacePages>
    </LanguageProvider>;
    view.rerender(wrapPage(makeApi()));
    view.rerender(wrapPage(makeApi()));
    expect(reads).toHaveLength(3);
    await act(async () => { reads[2].resolve({ chapter: alder, chapters: [alder], items: [pendingRow] }); });
    expect(await screen.findByText("Rosa Delgado")).toBeVisible();
    await act(async () => { reads[0].reject(new Error("late failure")); reads[1].resolve({ chapter: alder, chapters: [alder], items: [] }); });
    expect(screen.getByText("Rosa Delgado")).toBeVisible();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("renders nothing without an api, on its own page too", () => {
    const view = renderPage(null);
    expect(view.container.querySelector("#vp-invitations")).toBeNull();
  });

  it("still hides the card on the President overview when the read is refused", async () => {
    const load = vi.fn().mockRejectedValue(new Error("admin role required"));
    renderPage({ load }, { location: "/m/vp" });
    await waitFor(() => expect(load).toHaveBeenCalled());
    expect(screen.queryByRole("region", { name: "Invite a worker" })).not.toBeInTheDocument();
  });
});
