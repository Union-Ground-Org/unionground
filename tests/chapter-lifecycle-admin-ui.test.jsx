import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  ChapterBindingCard,
  ChapterMembershipCard,
  HandshakeDocumentsCard,
  membershipRefusal,
  provenOutcome,
} from "../src/components/ChapterLifecycleAdmin.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";
import { loadChapterLifecycleAdmin } from "../src/lib/chapterLifecycleApi.js";
import { expectHeldWriteFocus } from "./helpers/busyWriteFocus.js";
import { afterRenderingUpdate, enableFocusFixup } from "./helpers/focusFixup.js";
import { expectRefusedEveryWay } from "./helpers/blockedPress.js";

const ORGANIZATION_SCOPE = {
  scope: "organization",
  chapterId: null,
  canCreateChapter: true,
  chapters: [
    { id: "wor", name: "Harborview Care United", region: "Central" },
    { id: "bos", name: "Eastgate Dispatch", region: "Metro" },
  ],
};

const CHAPTER_SCOPE = { ...ORGANIZATION_SCOPE, scope: "chapter", chapterId: "wor" };

function lifecycle(overrides = {}) {
  return {
    chapterId: "wor",
    binding: null,
    connections: [],
    handshakes: [],
    documents: [],
    events: [],
    sharedDocuments: [],
    latestHealth: null,
    ...overrides,
  };
}

function makeApi(overrides = {}) {
  return {
    searchUnionOrganizations: vi.fn().mockResolvedValue([
      { id: "harrow-412", name: "Harrow Bay Local 412", city: "Millbrook", state: "MA", affiliation: "Harrow" },
    ]),
    requestChapterBinding: vi.fn().mockResolvedValue({ requested: true, chapterId: "wor" }),
    requestConnectionSetup: vi.fn().mockResolvedValue({ status: "configuring" }),
    verifyConnectionSetup: vi.fn().mockResolvedValue({ status: "active" }),
    shareHandshakeDocument: vi.fn().mockResolvedValue({ shared: true }),
    grantChapterMembership: vi.fn().mockResolvedValue({ active: true }),
    revokeChapterMembership: vi.fn().mockResolvedValue({ active: false }),
    setChapterRole: vi.fn().mockResolvedValue({ enabled: true }),
    loadMemberDirectory: vi.fn().mockResolvedValue({ items: [], nextCursor: null }),
    ...overrides,
  };
}

function mountBinding({ organization = ORGANIZATION_SCOPE, data = lifecycle(), api = makeApi(), lang = "en", railChapter = null, reload = vi.fn().mockResolvedValue(undefined) } = {}) {
  const onNotice = vi.fn();
  render(<LanguageProvider lang={lang}>
    <ChapterBindingCard lifecycle={data} railChapter={railChapter} organization={organization} api={api} reload={reload} onNotice={onNotice} />
  </LanguageProvider>);
  return { api, onNotice, reload };
}

describe("chapter lifecycle admin — union organization binding", () => {
  it.each([
    ["en", "Search organizations", "Enter at least 2 characters or a local number."],
    ["es", "Buscar organizaciones", "Ingresa al menos 2 caracteres o el número de un local."],
  ])("explains a refused organization search and still accepts a single-digit local (%s)", async (lang, label, reason) => {
    const { api } = mountBinding({ lang });
    const button = screen.getByRole("button", { name: label });
    const field = within(button.form).getByRole("searchbox");
    fireEvent.change(field, { target: { value: "A" } });
    expectRefusedEveryWay(button, reason, () => api.searchUnionOrganizations.mock.calls.length > 0);
    const previousAlert = within(button.form).getByRole("alert");
    fireEvent.submit(button.form);
    expect(within(button.form).getByRole("alert")).not.toBe(previousAlert);
    fireEvent.change(field, { target: { value: "7" } });
    expect(button).not.toHaveAttribute("aria-disabled");
    fireEvent.click(button);
    await waitFor(() => expect(api.searchUnionOrganizations).toHaveBeenCalledExactlyOnceWith("7"));
  });

  it("keeps a failed search beside the query and allows retry", async () => {
    const searchUnionOrganizations = vi.fn().mockResolvedValueOnce([]).mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce([]);
    mountBinding({ api: makeApi({ searchUnionOrganizations }) });
    const button = screen.getByRole("button", { name: "Search organizations" });
    const field = within(button.form).getByRole("searchbox");
    fireEvent.change(field, { target: { value: "Harbor" } });
    fireEvent.click(button);
    await waitFor(() => expect(button).not.toHaveAttribute("aria-busy"));
    fireEvent.click(button);
    expect(await within(button.form).findByRole("alert")).toHaveTextContent("Could not search organizations. Try again.");
    expect(field).toHaveValue("Harbor");
    fireEvent.click(button);
    await waitFor(() => expect(button).not.toHaveAttribute("aria-busy"));
    expect(within(button.form).queryByRole("alert")).toBeNull();
    expect(searchUnionOrganizations.mock.calls).toEqual([["Harbor"], ["Harbor"], ["Harbor"]]);
  });

  it("refuses to render partnership controls without a selected campaign", () => {
    mountBinding({ data: lifecycle({ chapterId: null }) });
    expect(screen.getByText("Your account isn't part of any campaign, so there are no campaign partnerships or connections to manage here.")).toBeInTheDocument();
    expect(screen.queryByRole("searchbox", { name: "Find the real union organization" })).toBeNull();
  });

  it("searches real organizations and requests exactly one binding review", async () => {
    const { api, onNotice, reload } = mountBinding();
    const search = screen.getByRole("searchbox", { name: "Find the real union organization" });
    fireEvent.change(search, { target: { value: "Harrow" } });
    fireEvent.submit(search.closest("form"));
    const choice = await screen.findByRole("radio", { name: /Harrow Bay Local 412/ });
    expect(api.searchUnionOrganizations).toHaveBeenCalledWith("Harrow");

    const request = screen.getByRole("button", { name: "Request binding review" });
    expect(request).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(choice);
    fireEvent.click(request);
    await waitFor(() => expect(api.requestChapterBinding).toHaveBeenCalledWith("harrow-412"));
    expect(api.requestChapterBinding).toHaveBeenCalledTimes(1);
    expect(onNotice).toHaveBeenCalledWith("Binding review requested.");
    expect(reload).toHaveBeenCalled();
  });

  it.each([
    ["en", "Search for an organization to link to this campaign.", "Choose an organization from the search results."],
    ["es", "Busca una organización para vincularla a esta campaña.", "Elige una organización de los resultados de búsqueda."],
  ])("explains the organization required to request a binding (%s)", async (lang, searchFirst, chooseOrganization) => {
    const { api } = mountBinding({ lang });
    const button = screen.getByRole("button", { name: t(lang, "admin.chapterLifecycle.requestBinding") });
    const acted = () => api.requestChapterBinding.mock.calls.length > 0;
    expect(button).toHaveAccessibleDescription(searchFirst);
    expectRefusedEveryWay(button, searchFirst, acted);
    const search = screen.getByRole("searchbox");
    fireEvent.change(search, { target: { value: "Harrow" } });
    fireEvent.submit(search.closest("form"));
    await screen.findByRole("radio", { name: /Harrow Bay Local 412/ });
    expect(button).toHaveAccessibleDescription(chooseOrganization);
    expectRefusedEveryWay(button, chooseOrganization, acted);
    // Direct submission belongs to the search form, even though this button
    // never submits it. Wait for the helper's search refresh before choosing.
    await waitFor(() => expect(button).not.toHaveAttribute("aria-busy"));
    fireEvent.click(screen.getByRole("radio", { name: /Harrow Bay Local 412/ }));
    expect(button).not.toHaveAttribute("aria-disabled");
    expect(button).not.toHaveAccessibleDescription();
  });

  it.each([
    ["en", "Your role does not allow this change, so nothing was changed."],
    ["es", "Tu rol no permite este cambio, así que no se cambió nada."],
  ])("explains a denied binding request beside its control (%s)", async (lang, reason) => {
    const api = makeApi({ requestChapterBinding: vi.fn().mockRejectedValue(Object.assign(new Error("admin role required"), { code: "42501" })) });
    const { onNotice, reload } = mountBinding({ api, lang });
    const search = screen.getByRole("searchbox", { name: t(lang, "admin.chapterLifecycle.orgSearch") });
    const form = search.closest("form");
    fireEvent.change(search, { target: { value: "Harrow" } });
    fireEvent.submit(form);
    const chosen = await screen.findByRole("radio", { name: /Harrow Bay Local 412/ });
    fireEvent.click(chosen);
    fireEvent.click(within(form).getByRole("button", { name: t(lang, "admin.chapterLifecycle.requestBinding") }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(reason);
    expect(form).toContainElement(alert);
    expect(chosen).toBeChecked();
    expect(onNotice).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  // An earlier access fix: a
  // chapter's own organization cannot vouch that it is a union office, so no
  // administrator, chapter-scoped or organization-wide, is offered the decision.
  it("offers no binding verification to any organization administrator, and says who confirms it", () => {
    const requested = lifecycle({
      binding: { chapter_id: "wor", union_org_id: "harrow-412", status: "requested", public_note: "", union_orgs: { name: "Harrow Bay Local 412" } },
    });
    for (const organization of [CHAPTER_SCOPE, ORGANIZATION_SCOPE]) {
      mountBinding({ data: requested, organization });
      expect(screen.getByText(/^Harrow Bay Local 412 · Link to this campaign: Requested/)).toBeInTheDocument();
      expect(screen.getByText(/Union Ground confirms that this campaign is the union office/)).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Verify binding" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Reject binding" })).toBeNull();
      expect(screen.queryByLabelText("Public review note")).toBeNull();
      cleanup();
    }
  });

  it.each([
    ["en", /Link to this campaign: Verified\. This status does not show whether the organization itself is verified\./],
    ["es", /Vínculo con esta campaña: Verificado\. Este estado no indica si la organización está verificada\./],
  ])("scopes verification to the chapter link and hides the request form (%s)", (lang, status) => {
    mountBinding({ lang, data: lifecycle({
      binding: { chapter_id: "wor", union_org_id: "test-partner", status: "verified", public_note: "Verified by the organization", union_orgs: { name: "Example Workers" } },
    }) });
    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(screen.getByText(status)).toBeVisible();
    expect(screen.getByText("Verified by the organization")).toBeInTheDocument();
  });

});

// BUG-UNIONGROUND-WEB-ADMIN-HANDSHAKE-IGNORES-RAIL-CHAPTER-20261002: the page
// acts for the server's selected chapter and reconciles it with the desktop
// chapter rail in view, never by trusting the rail.
describe("chapter lifecycle admin — which chapter the page acts for", () => {
  const WOR = { chapterId: "wor", name: "Harborview Care United", selected: false };
  const BOS = { chapterId: "bos", name: "Eastgate Dispatch", selected: false };
  const RAIL_WOR = { id: "wor", name: "Harborview Care United" };
  const RAIL_BOS = { id: "bos", name: "Eastgate Dispatch" };
  const switchApi = (switchMyChapter = vi.fn().mockResolvedValue({ chapterId: "bos" })) => makeApi({ switchMyChapter });

  it("explains a chapterless admin's page instead of asking for a campaign it cannot pick", () => {
    const api = switchApi();
    mountBinding({ data: lifecycle({ chapterId: null, memberships: [] }), railChapter: RAIL_WOR, api });
    expect(screen.getByText("Your account isn't part of any campaign, so there are no campaign partnerships or connections to manage here.")).toBeInTheDocument();
    expect(screen.getByText("The campaign list shows Harborview Care United for browsing. It doesn't add you to it or change which campaign you act for.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Manage / })).toBeNull();
    expect(screen.queryByRole("searchbox", { name: "Find the real union organization" })).toBeNull();
  });

  it("offers the account's own chapters, the rail's first, when no chapter is selected", () => {
    mountBinding({ data: lifecycle({ chapterId: null, memberships: [WOR, BOS] }), railChapter: RAIL_BOS, api: switchApi() });
    expect(screen.getByText("Your account has no campaign selected. Choose the campaign to manage:")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /^Manage / }).map((button) => button.textContent)).toEqual(["Manage Eastgate Dispatch", "Manage Harborview Care United"]);
    expect(screen.queryByRole("searchbox", { name: "Find the real union organization" })).toBeNull();
  });

  it("switches through the authorized path and re-reads the server's selection", async () => {
    const api = switchApi();
    const { onNotice, reload } = mountBinding({ data: lifecycle({ chapterId: null, memberships: [WOR, BOS] }), api });
    fireEvent.click(screen.getByRole("button", { name: "Manage Eastgate Dispatch" }));
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(api.switchMyChapter).toHaveBeenCalledWith("bos");
    expect(onNotice).toHaveBeenCalledWith("You're now managing Eastgate Dispatch.");
  });

  it("restores focus only after the successfully selected chapter is rendered", async () => {
    const api = switchApi();
    const onNotice = vi.fn();
    let finishReload;
    const reload = vi.fn(() => new Promise(resolve => { finishReload = resolve; }));
    const before = lifecycle({ chapterId: "wor", chapterName: "Harborview Care United", memberships: [{ ...WOR, selected: true }, BOS] });
    const card = data => <LanguageProvider lang="en"><ChapterBindingCard lifecycle={data} railChapter={RAIL_BOS}
      organization={ORGANIZATION_SCOPE} api={api} reload={reload} onNotice={onNotice} /></LanguageProvider>;
    const view = render(card(before));
    const control = screen.getByRole("button", { name: "Manage Eastgate Dispatch instead" });
    control.focus();
    fireEvent.click(control);
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    const target = document.getElementById("admin-chapter-handshake");
    expect(target).not.toHaveFocus();
    // The reload can settle before React commits the returned selection.
    await act(async () => { finishReload(); });
    expect(target).not.toHaveFocus();
    view.rerender(card(lifecycle({ chapterId: "bos", chapterName: "Eastgate Dispatch", memberships: [WOR, { ...BOS, selected: true }] })));
    await waitFor(() => expect(target).toHaveFocus());
    expect(screen.queryByRole("button", { name: "Manage Eastgate Dispatch instead" })).toBeNull();
    expect(target).toHaveTextContent("Changes on this page apply to Eastgate Dispatch.");
  });

  it("returns focus without claiming access was denied when a save or Cancel stopped the switch", async () => {
    const api = switchApi(vi.fn().mockRejectedValue({ stoppedForWrite: true }));
    const { onNotice, reload } = mountBinding({ data: lifecycle({ chapterId: "wor", chapterName: "Harborview Care United", memberships: [{ ...WOR, selected: true }, BOS] }), railChapter: RAIL_BOS, api });
    const control = screen.getByRole("button", { name: "Manage Eastgate Dispatch instead" });
    fireEvent.click(control);
    await waitFor(() => expect(control).toHaveFocus());
    expect(screen.queryByRole("alert")).toBeNull();
    expect(onNotice).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it("says a refused switch changed nothing, without a notice or a reload", async () => {
    const api = switchApi(vi.fn().mockRejectedValue(Object.assign(new Error("Switch campaign: foreign chapter switching denied"), { code: "42501" })));
    const { onNotice, reload } = mountBinding({ data: lifecycle({ chapterId: "wor", chapterName: "Harborview Care United", memberships: [{ ...WOR, selected: true }, BOS] }), railChapter: RAIL_BOS, api });
    const control = screen.getByRole("button", { name: "Manage Eastgate Dispatch instead" });
    control.focus();
    fireEvent.click(control);
    expect(await screen.findByRole("alert")).toHaveTextContent("That campaign isn't available to your account. Nothing was changed.");
    expect(onNotice).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
    expect(screen.getByText("The campaign list shows Eastgate Dispatch, but changes on this page apply to Harborview Care United.")).toBeInTheDocument();
    expect(control).toHaveFocus();
  });

  it("names the selected campaign, and never offers a rail chapter the account does not belong to", () => {
    mountBinding({ data: lifecycle({ chapterId: "wor", chapterName: "Harborview Care United", memberships: [{ ...WOR, selected: true }] }), railChapter: { id: "other-org", name: "Millbrook Dispatch" }, api: switchApi() });
    expect(screen.getByText("The campaign list shows Millbrook Dispatch, but your account isn't part of it. Changes on this page apply to Harborview Care United.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Manage / })).toBeNull();
    // The partnership controls stay on the server's chapter.
    expect(screen.getByRole("searchbox", { name: "Find the real union organization" })).toBeInTheDocument();
  });

  it("states the chapter plainly when the rail agrees, and when there is no rail", () => {
    mountBinding({ data: lifecycle({ chapterId: "wor", chapterName: "Harborview Care United", memberships: [{ ...WOR, selected: true }] }), railChapter: RAIL_WOR, api: switchApi() });
    expect(screen.getByText("Changes on this page apply to Harborview Care United.")).toBeInTheDocument();
    cleanup();
    mountBinding({ data: lifecycle({ chapterId: "wor", chapterName: "Harborview Care United", memberships: [{ ...WOR, selected: true }] }), api: switchApi() });
    expect(screen.getByText("Changes on this page apply to Harborview Care United.")).toBeInTheDocument();
  });

  // BUG-UNIONGROUND-CHAPTER-PARTNERSHIPS-DETAILS-UNAVAILABLE-20261003 (cause
  // shared with BUG-UNIONGROUND-WEB-CHAPTER-LIFECYCLE-QUERIES-MISSING-COLUMN-20261003):
  // the real loader, against a client that refuses an unknown column the way
  // Postgres does, loads a chapter with no partnership yet, and the page lists
  // the options and says why none exist instead of "aren't available".
  it("loads a campaign with no partnership yet and lists the options instead of saying details are unavailable", async () => {
    const reads = [];
    const client = {
      rpc: vi.fn().mockResolvedValue({ data: [{ chapterId: "wor", name: "Harborview Care United", selected: true }], error: null }),
      from: (table) => {
        let columns = "";
        const builder = {
          select: (value) => { columns = value; reads.push(table); return builder; },
          eq: () => builder,
          order: () => builder,
          limit: () => builder,
          then: (resolve) => resolve(table === "chapter_connection_readiness" && /\brequested_at\b/.test(columns)
            ? { data: null, error: { code: "42703", message: "column chapter_connection_readiness.requested_at does not exist" } }
            : { data: [], error: null }),
        };
        return builder;
      },
    };
    const data = await loadChapterLifecycleAdmin(client);
    expect(reads).toContain("chapter_connection_readiness");
    expect(data).toMatchObject({ chapterId: "wor", chapterName: "Harborview Care United", binding: null, connections: [] });
    mountBinding({ data });
    expect(screen.queryByText("Campaign partnership details aren't available right now.")).toBeNull();
    expect(screen.getByText("Changes on this page apply to Harborview Care United.")).toBeInTheDocument();
    expect(screen.getByText("No organization binding has been requested for the selected campaign.")).toBeInTheDocument();
    expect(screen.getByRole("searchbox", { name: "Find the real union organization" })).toBeInTheDocument();
    expect(screen.getByText("No optional connection setup has been requested.")).toBeInTheDocument();
  });

  it("says the details are unavailable when the lifecycle read failed, with no controls", () => {
    // BUG-UNIONGROUND-WEB-CHAPTER-LIFECYCLE-QUERIES-MISSING-COLUMN-20261003: a
    // failed read is its own state, never a chapter-selection prompt.
    mountBinding({ data: null, railChapter: RAIL_WOR, api: switchApi() });
    expect(screen.getByText("Campaign partnership details aren't available right now.")).toBeInTheDocument();
    expect(screen.queryByText(/No campaign selected|isn't a member of any campaign|Select an active campaign/i)).toBeNull();
    expect(screen.queryByRole("button", { name: /^Manage / })).toBeNull();
    expect(screen.queryByRole("searchbox", { name: "Find the real union organization" })).toBeNull();
  });

  it("speaks Spanish for the same states", () => {
    mountBinding({ data: lifecycle({ chapterId: null, memberships: [WOR] }), railChapter: RAIL_WOR, api: switchApi(), lang: "es" });
    expect(screen.getByText("Tu cuenta no tiene una campaña seleccionada. Elige la campaña que quieres administrar:")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Administrar Harborview Care United" })).toBeInTheDocument();
    expect(screen.queryByText(/admin\.chapterLifecycle\./)).toBeNull();
  });
});

describe("chapter lifecycle admin — connection setup", () => {
  it.each([
    ["en", "Unavailable", "Active"],
    ["es", "No disponible", "Activa"],
  ])("uses readable labels for known and unfamiliar connections (%s)", (lang, unavailable, active) => {
    mountBinding({ lang, data: lifecycle({
      binding: { status: "old_binding_state", union_orgs: { name: "Harbor Workers" } },
      connections: [
        { capability: "sms", status: "active", provider_label: "Harbor Text Service" },
        { capability: "old_calendar_type", status: "old_connection_state" },
      ],
    }) });

    const connections = screen.getByRole("region", { name: t(lang, "admin.chapterLifecycle.connectionsTitle") });
    // Record 12826 (U01-17): the connection's status is a toned chip before its provider.
    expect(within(connections).getByText(active, { selector: ".sg-chip" })).toHaveClass("sg-chip--ok");
    expect(within(connections).getByText(active, { selector: ".sg-chip" }).parentElement).toHaveTextContent(`${active} Harbor Text Service`);
    expect(within(connections).getAllByText(unavailable)).toHaveLength(2);
    expect(screen.getByText(new RegExp(`Harbor Workers.*${unavailable}`))).toBeVisible();
    expect(screen.queryByText(/old_calendar_type|old_connection_state|old_binding_state/)).not.toBeInTheDocument();
  });

  it("keeps the provider draft beside an unconfirmed request and offers retry", async () => {
    const api = makeApi({ requestConnectionSetup: vi.fn().mockRejectedValueOnce(new Error("internal driver detail")).mockResolvedValue({ status: "configuring" }) });
    const { onNotice } = mountBinding({ api });
    const provider = screen.getByLabelText("Provider label (optional)");
    const button = screen.getByRole("button", { name: "Request setup review" });
    fireEvent.change(provider, { target: { value: "Chapter provider" } });
    fireEvent.click(button);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Could not confirm the setup request. Refresh the campaign before trying again.");
    expect(button.nextElementSibling).toBe(alert);
    expect(provider).toHaveValue("Chapter provider");
    expect(onNotice).not.toHaveBeenCalled();
    fireEvent.click(button);
    await waitFor(() => expect(onNotice).toHaveBeenCalled());
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("explains a changed setup request beside the connection decision", async () => {
    const data = lifecycle({ connections: [{ capability: "sms", status: "configuring" }] });
    const api = makeApi({ verifyConnectionSetup: vi.fn().mockRejectedValue(new Error("request-changed")) });
    mountBinding({ data, api, lang: "es" });
    const button = screen.getByRole("button", { name: t("es", "admin.chapterLifecycle.mark.active") });
    fireEvent.click(button);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("La solicitud de configuración cambió. Actualiza la campaña antes de revisarla de nuevo.");
    expect(button.parentElement.nextElementSibling).toBe(alert);
  });

  it.each([
    ["session-expired", "en", "Sign in and complete the second verification step to continue."],
    ["unauthenticated", "es", "Inicia sesión y completa el segundo paso de verificación para continuar."],
    ["not-permitted", "es", "Tu rol no permite este cambio, así que no se cambió nada."],
  ])("explains the %s connection review refusal in %s", async (refusal, lang, reason) => {
    const data = lifecycle({ connections: [{ capability: "sms", status: "configuring" }] });
    const api = makeApi({ verifyConnectionSetup: vi.fn().mockRejectedValue(new Error(refusal)) });
    const { onNotice, reload } = mountBinding({ data, api, lang });
    const button = screen.getByRole("button", { name: t(lang, "admin.chapterLifecycle.mark.active") });
    fireEvent.click(button);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(reason);
    expect(button.parentElement.nextElementSibling).toBe(alert);
    expect(reload).not.toHaveBeenCalled();
    expect(onNotice).not.toHaveBeenCalled();
  });

  // #15535: the server answers with the stored row. An older screen can ask for
  // a connection an Admin has approved since; that answer is not a new request.
  it.each([
    ["en", "active", "This connection is already active. Nothing was changed."],
    ["es", "active", "Esta conexión ya está activa. No se cambió nada."],
    ["en", "configuring", "Connection setup review requested."],
  ])("says what a setup request found (%s, %s) and reads the status again", async (lang, status, notice) => {
    const api = makeApi({ requestConnectionSetup: vi.fn().mockResolvedValue({ capability: "sms", status }) });
    const { onNotice, reload } = mountBinding({ api, lang });
    fireEvent.click(screen.getByRole("button", { name: t(lang, "admin.chapterLifecycle.requestConnection") }));
    await waitFor(() => expect(reload).toHaveBeenCalledOnce());
    expect(onNotice.mock.calls).toEqual([[notice]]);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("requests setup for the chosen capability and marks a verified outcome", async () => {
    const data = lifecycle({
      connections: [{ capability: "sms", status: "configuring", provider_label: "Chapter Twilio", public_message: "Setup requested." }],
    });
    const { api } = mountBinding({ data });
    fireEvent.change(screen.getByLabelText("Connection type"), { target: { value: "calendar_google" } });
    fireEvent.change(screen.getByLabelText("Provider label (optional)"), { target: { value: " Chapter Google " } });
    fireEvent.click(screen.getByRole("button", { name: "Request setup review" }));
    await waitFor(() => expect(api.requestConnectionSetup).toHaveBeenCalledWith("calendar_google", " Chapter Google "));

    fireEvent.change(screen.getByLabelText("Public verification message"), { target: { value: "Chapter-owned sender confirmed" } });
    fireEvent.click(screen.getByRole("button", { name: "Mark active" }));
    await waitFor(() => expect(api.verifyConnectionSetup).toHaveBeenCalledWith({
      chapterId: "wor", capability: "sms", status: "active", publicMessage: "Chapter-owned sender confirmed",
    }));
  });

  // #12775 (U01-7): on an Active connection, "Mark active" was still the
  // filled primary, though it would change nothing.
  it.each([
    ["en", "Save message", ["Save message", "Mark error", "Mark disabled"]],
    ["es", "Guardar mensaje", null],
  ])("lets emphasis follow the connection's state (%s)", async (lang, save, labels) => {
    const data = lifecycle({ connections: [
      { capability: "sms", status: "active", provider_label: "Chapter Twilio", public_message: "Verified" },
      { capability: "calendar_google", status: "configuring", provider_label: "", public_message: "Setup requested." },
    ] });
    const { api } = mountBinding({ data, lang });
    const [activeRow, pendingRow] = screen.getAllByLabelText(t(lang, "admin.chapterLifecycle.verificationMessage")).map((field) => field.closest(".xus-form"));
    const activeButtons = within(activeRow).getAllByRole("button");
    if (labels) expect(activeButtons.map((button) => button.textContent)).toEqual(labels);
    expect(within(activeRow).queryByRole("button", { name: t(lang, "admin.chapterLifecycle.mark.active") })).toBeNull();
    for (const button of activeButtons) expect(button).not.toHaveClass("xus-btn--go");
    expect(within(pendingRow).getByRole("button", { name: t(lang, "admin.chapterLifecycle.mark.active") })).toHaveClass("xus-btn--go");
    // Saving the message keeps the status the connection already has.
    fireEvent.change(within(activeRow).getByLabelText(t(lang, "admin.chapterLifecycle.verificationMessage")), { target: { value: "Sender re-checked" } });
    fireEvent.click(within(activeRow).getByRole("button", { name: save }));
    await waitFor(() => expect(api.verifyConnectionSetup).toHaveBeenCalledWith({
      chapterId: "wor", capability: "sms", status: "active", publicMessage: "Sender re-checked",
    }));
  });

  it("keeps verification off the chapter-scoped admin's screen", () => {
    const data = lifecycle({
      connections: [{ capability: "sms", status: "configuring", provider_label: "", public_message: "Setup requested." }],
    });
    mountBinding({ data, organization: CHAPTER_SCOPE });
    expect(screen.getByRole("button", { name: "Request setup review" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Mark active" })).toBeNull();
    expect(screen.queryByLabelText("Public verification message")).toBeNull();
  });

  it("distinguishes a saved setup request from a failed refresh", async () => {
    const reload = vi.fn().mockRejectedValue(new Error("offline"));
    const { onNotice } = mountBinding({ reload });
    const button = screen.getByRole("button", { name: "Request setup review" });
    fireEvent.click(button);
    expect(await screen.findByRole("alert")).toHaveTextContent("The change was saved, but the campaign details could not be refreshed.");
    expect(onNotice).toHaveBeenCalledWith("Connection setup review requested.");
  });
});

describe("chapter lifecycle admin — handshake document exchange", () => {
  it.each([
    ["en", "There are no campaign partnerships yet.", "Add a campaign in Organization & campaigns"],
    ["es", "Todavía no hay alianzas entre campañas.", "Añadir una campaña en Organización y campañas"],
  ])("guides an admin of an empty organization on both partnership pages (%s)", async (lang, message, link) => {
    const organization = { ...ORGANIZATION_SCOPE, chapters: [] };
    const data = await loadChapterLifecycleAdmin({ rpc: vi.fn().mockResolvedValue({ data: [] }) });
    const api = makeApi();
    const reload = vi.fn();
    const onNotice = vi.fn();
    render(<LanguageProvider lang={lang}>
      <ChapterBindingCard lifecycle={data} organization={organization} api={api} reload={reload} onNotice={onNotice} />
      <HandshakeDocumentsCard lifecycle={data} organization={organization} api={api} reload={reload} onNotice={onNotice} />
    </LanguageProvider>);
    expect(screen.getAllByText(message)).toHaveLength(2);
    const links = screen.getAllByRole("link", { name: link });
    expect(links).toHaveLength(2);
    for (const setupLink of links) expect(setupLink).toHaveAttribute("href", "/m/admin/organization");
    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(screen.queryByRole("combobox")).toBeNull();
  });

  function mountDocuments(data, api = makeApi(), lang = "en") {
    const onNotice = vi.fn();
    const reload = vi.fn().mockResolvedValue(undefined);
    render(<LanguageProvider lang={lang}>
      <HandshakeDocumentsCard lifecycle={data} api={api} reload={reload} onNotice={onNotice} />
    </LanguageProvider>);
    return { api, onNotice, reload };
  }

  it.each([
    ["en", "Document name unavailable", "Unavailable", "Document shared"],
    ["es", "Nombre del documento no disponible", "No disponible", "Documento compartido"],
  ])("shows readable labels for missing document names and unknown activity (%s)", (lang, missingName, unavailable, shared) => {
    mountDocuments(lifecycle({
      sharedDocuments: [
        { handshake_id: "harbor", document_id: "guide", chapter_documents: [{ title: "Chapter guide" }] },
        { handshake_id: "harbor", document_id: "missing_document_id", chapter_documents: null },
      ],
      events: [
        { id: "old-event", transition: "older_share_action", chapter_handshakes: { title: "Harbor partnership" } },
        { id: "share-event", transition: "document_shared", to_status: "older_share_state" },
      ],
    }), makeApi(), lang);
    expect(screen.getByText("Chapter guide")).toBeVisible();
    expect(screen.getByText(missingName)).toBeVisible();
    expect(screen.getAllByText(unavailable).length).toBeGreaterThan(0);
    // Record 12826 (U01-23): the shared document's status is a chip after the transition.
    expect(screen.getByText(shared, { selector: ".xus-meta" })).toBeVisible();
    expect(screen.getByText(unavailable, { selector: ".sg-chip" })).toHaveClass("sg-chip--neutral");
    expect(screen.queryByText(/missing_document_id|older_share_action|older_share_state/)).not.toBeInTheDocument();
  });

  it.each([
    ["en", "This card shows up to 5 recent handshake updates, newest first.", "Handshake updates (5)"],
    ["es", "Esta tarjeta muestra hasta 5 novedades sobre los acuerdos, de la más reciente a la más antigua.", "Novedades de los acuerdos (5)"],
  ])("states the handshake activity limit above the rows (%s)", (lang, copy, heading) => {
    const events = Array.from({ length: 6 }, (_, index) => ({
      id: `update-${index + 1}`,
      transition: "requested",
      to_status: "requested",
      chapter_handshakes: { chapter_id: "wor", title: `Example agreement ${index + 1}` },
    }));
    mountDocuments(lifecycle({ events }), makeApi(), lang);
    const note = screen.getByText(copy);
    expect(note).toHaveAttribute("role", "status");
    // Record 12880 (U01-22): the list has a titled heading with its count;
    // the limit sentence is the caption under it.
    expect(screen.getByRole("heading", { level: 3, name: heading }).nextElementSibling).toBe(note);
    expect(note.compareDocumentPosition(screen.getByText("Example agreement 1")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText("Example agreement 5")).toBeInTheDocument();
    expect(screen.queryByText("Example agreement 6")).toBeNull();
  });

  it("states the limit before there are five updates", () => {
    const events = [{ id: "first", transition: "requested", to_status: "requested", chapter_handshakes: { title: "Example agreement" } }];
    mountDocuments(lifecycle({ events }));
    expect(screen.getByRole("status")).toHaveTextContent("This card shows up to 5 recent handshake updates, newest first.");
  });

  it.each([
    ["en", "Handshake declined", "Handshake requested", "Document shared", "Active", "Handshake partner name unavailable"],
    ["es", "Acuerdo rechazado", "Acuerdo solicitado", "Documento compartido", "Activa", "No se conoce el nombre de la otra parte del acuerdo"],
  ])("names the other party on history rows and gives the status once (%s)", async (lang, declined, requested, shared, active, unavailable) => {
    const events = [
      {
        id: "declined", transition: "declined", to_status: "declined",
        chapter_handshakes: {
          chapter_id: "harbor", receiving_chapter_id: "wor",
          requesting_chapter: { name: "Harbor Chapter" },
          receiving_chapter: { name: "Central Chapter" },
          union_orgs: { name: "Central Local" },
        },
      },
      {
        id: "requested", transition: "requested", to_status: "requested",
        chapter_handshakes: { chapter_id: "wor", receiving_chapter_id: null, union_orgs: { name: "Riverside Local" } },
      },
      {
        id: "shared", transition: "document_shared", to_status: "active",
        chapter_handshakes: {
          chapter_id: "wor", receiving_chapter_id: "pine",
          receiving_chapter: { name: "Pine Chapter" },
          union_orgs: { name: "Pine Local" },
        },
      },
      { id: "closed", transition: "closed", to_status: "closed", chapter_handshakes: null },
      {
        id: "hidden", transition: "accepted", to_status: "accepted",
        chapter_handshakes: {
          title: "Cross-organization training agreement",
          chapter_id: "outside", receiving_chapter_id: "wor",
          requesting_chapter: null,
          receiving_chapter: { name: "Central Chapter" },
          union_orgs: { name: "Central Local" },
        },
      },
    ];
    const client = {
      rpc: vi.fn().mockResolvedValue({ data: [{ chapterId: "wor", name: "Central Chapter", selected: true }], error: null }),
      from: (table) => {
        let columns = "";
        const builder = {
          select(value) { columns = value; return builder; },
          eq: () => builder,
          order: () => builder,
          limit: () => builder,
          then: (resolve) => resolve({
            data: table === "chapter_handshake_events"
              ? events.map(({ chapter_handshakes, ...event }) => columns.includes("requesting_chapter:chapters!")
                && columns.includes("receiving_chapter:chapters!") ? { ...event, chapter_handshakes } : event)
              : [],
            error: null,
          }),
        };
        return builder;
      },
    };
    mountDocuments(await loadChapterLifecycleAdmin(client), makeApi(), lang);

    expect(screen.getByText("Harbor Chapter").closest(".xus-row")).toHaveTextContent(new RegExp(`^Harbor Chapter${declined}$`));
    expect(screen.getByText("Riverside Local").closest(".xus-row")).toHaveTextContent(new RegExp(`^Riverside Local${requested}$`));
    expect(screen.getByText("Pine Chapter").closest(".xus-row")).toHaveTextContent(`Pine Chapter${shared}${active}`);
    expect(within(screen.getByText("Pine Chapter").closest(".xus-row")).getByText(active, { selector: ".sg-chip" })).toHaveClass("sg-chip--ok");
    expect(screen.getByText(unavailable)).toBeInTheDocument();
    expect(screen.getByText("Cross-organization training agreement")).toBeInTheDocument();
    expect(screen.queryByText("Central Local")).not.toBeInTheDocument();
  });

  it("offers only active docs-only handshakes", () => {
    mountDocuments(lifecycle({
      handshakes: [
        { id: "h-active", title: "Shared training library", status: "active", data_scope: "docs_only" },
        { id: "h-aggregate", title: "Aggregate benchmark", status: "active", data_scope: "aggregate_only" },
        { id: "h-requested", title: "Pending request", status: "requested", data_scope: "docs_only" },
      ],
      documents: [{ id: "doc-1", title: "Steward handbook" }],
    }));
    const options = within(screen.getByLabelText("Active document handshake")).getAllByRole("option");
    expect(options.map((option) => option.textContent)).toEqual(["Choose a handshake", "Shared training library"]);
  });

  it("shares a published document with a fresh idempotency key", async () => {
    const { api, onNotice } = mountDocuments(lifecycle({
      handshakes: [{ id: "h-active", title: "Shared training library", status: "active", data_scope: "docs_only" }],
      documents: [{ id: "doc-1", title: "Steward handbook" }],
    }));
    const submit = screen.getByRole("button", { name: "Share document" });
    expect(submit).toHaveAttribute("aria-disabled", "true");
    fireEvent.change(screen.getByLabelText("Active document handshake"), { target: { value: "h-active" } });
    fireEvent.change(screen.getByLabelText("Published campaign document"), { target: { value: "doc-1" } });
    fireEvent.click(submit);
    await waitFor(() => expect(api.shareHandshakeDocument).toHaveBeenCalledTimes(1));
    const [handshakeId, documentId, key] = api.shareHandshakeDocument.mock.calls[0];
    expect([handshakeId, documentId]).toEqual(["h-active", "doc-1"]);
    expect(key).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(onNotice).toHaveBeenCalledWith("Document shared through the active handshake.");
  });

  it.each([
    ["en", "Choose a handshake", "Choose a document"],
    ["es", "Elegir un acuerdo", "Elegir un documento"],
  ])("explains each missing choice for document sharing (%s)", (lang, handshakeReason, documentReason) => {
    const { api } = mountDocuments(lifecycle({
      handshakes: [{ id: "h-active", title: "Shared training library", status: "active", data_scope: "docs_only" }],
      documents: [{ id: "doc-1", title: "Steward handbook" }],
    }), makeApi(), lang);
    const copy = (key) => t(lang, `admin.chapterLifecycle.${key}`);
    const button = screen.getByRole("button", { name: copy("shareDocument") });
    const shared = () => api.shareHandshakeDocument.mock.calls.length > 0;
    expect(button).toHaveAccessibleDescription(handshakeReason);
    expectRefusedEveryWay(button, handshakeReason, shared);
    fireEvent.change(screen.getByLabelText(copy("activeHandshake")), { target: { value: "h-active" } });
    expect(button).toHaveAccessibleDescription(documentReason);
    expectRefusedEveryWay(button, documentReason, shared);
    fireEvent.change(screen.getByLabelText(copy("publishedDocument")), { target: { value: "doc-1" } });
    expect(button).not.toHaveAttribute("aria-disabled");
    expect(button).not.toHaveAccessibleDescription();
  });

  it("says when no published document is available to share", () => {
    mountDocuments(lifecycle({
      handshakes: [{ id: "h-active", title: "Shared training library", status: "active", data_scope: "docs_only" }],
    }));
    fireEvent.change(screen.getByLabelText("Active document handshake"), { target: { value: "h-active" } });
    expect(screen.getByRole("button", { name: "Share document" })).toHaveAccessibleDescription("No published campaign documents are available to share.");
  });

  it("says plainly when no active docs-only handshake exists", () => {
    mountDocuments(lifecycle({ handshakes: [], documents: [] }));
    expect(screen.getByText("No active handshake allows document sharing yet.")).toBeInTheDocument();
  });
});

describe("chapter lifecycle admin — multi-chapter membership", () => {
  const ANA = { userId: "00000000-0000-0000-0000-000000000001", fullName: "Ana Rivera", chapterId: "wor", chapterName: "Harborview Care United", roles: ["admin"] };
  const PEOPLE = [ANA];

  // The directory re-read after a write returns `rows` for the member's name.
  function directoryApi(rows = PEOPLE, overrides = {}) {
    return makeApi({
      loadMemberDirectory: vi.fn().mockResolvedValue({ items: rows, nextCursor: null }),
      ...overrides,
    });
  }

  function mountMembership(api = directoryApi(), lang = "en", organization = ORGANIZATION_SCOPE, directory = { items: PEOPLE, nextCursor: null }) {
    const onNotice = vi.fn();
    const reload = vi.fn().mockResolvedValue(undefined);
    render(<LanguageProvider lang={lang}>
      <ChapterMembershipCard
        directory={directory}
        organization={organization}
        api={api}
        reload={reload}
        onNotice={onNotice}
      />
    </LanguageProvider>);
    return { api, onNotice, reload };
  }

  function choose({ member = ANA.userId, chapter = "bos", role = null } = {}) {
    if (member) fireEvent.change(screen.getByLabelText("Worker"), { target: { value: member } });
    if (chapter) fireEvent.change(screen.getByLabelText("Campaign"), { target: { value: chapter } });
    if (role) fireEvent.change(screen.getByLabelText("Campaign role"), { target: { value: role } });
  }

  // The refusal note, once the confirm step it answers has closed.
  function refusalAlert() {
    return waitFor(() => {
      const note = screen.getAllByRole("alert").find((element) => element.classList.contains("xus-note--error"));
      expect(note).toBeTruthy();
      return note;
    });
  }

  function refusal(code, message) {
    return Object.assign(new Error(`Revoke chapter membership: ${message}`), { code });
  }

  it("lays the card out as three labelled steps with no preselected role", () => {
    mountMembership();
    expect(screen.getByRole("heading", { name: "1. Find the worker" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "2. Campaign participation" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "3. Roles in that campaign" })).toBeInTheDocument();
    expect(screen.getByText(/Nothing changes until you press a button in step 2 or 3/)).toBeInTheDocument();
    expect(screen.getByLabelText("Campaign role")).toHaveValue("");
  });

  it.each([
    ["en", "Choose a worker first.", "Choose a campaign first.", "Choose a role to grant or remove."],
    ["es", "Elige primero a un trabajador.", "Elige primero una campaña.", "Elige un rol para otorgarlo o quitarlo."],
  ])("explains missing choices before staff can change chapter membership or roles (%s)", (lang, memberReason, chapterReason, roleReason) => {
    const { api } = mountMembership(directoryApi(), lang);
    const copy = (key) => t(lang, `admin.chapterLifecycle.${key}`);
    const chapterStep = within(screen.getByRole("region", { name: copy("stepChapter") }));
    const roleStep = within(screen.getByRole("region", { name: copy("stepRole") }));
    const membershipActions = [chapterStep.getByRole("button", { name: copy("grantMembership") }), chapterStep.getByRole("button", { name: copy("revokeMembership") })];
    const roleActions = [roleStep.getByRole("button", { name: copy("grantRole") }), roleStep.getByRole("button", { name: copy("revokeRole") })];
    function expectBlocked(actions, step, reason) {
      expect(step.getAllByText(reason)).toHaveLength(actions.length);
      expect(step.queryByRole("alert")).toBeNull();
      for (const button of actions) {
        expect(button).toBeEnabled();
        expect(button).toHaveAttribute("aria-disabled", "true");
        expect(button).toHaveAccessibleDescription(reason);
        expect(button.nextElementSibling).toBeVisible();
      }
    }
    expectBlocked(membershipActions, chapterStep, memberReason);
    expectBlocked(roleActions, roleStep, memberReason);
    fireEvent.change(screen.getByLabelText(copy("member")), { target: { value: ANA.userId } });
    expectBlocked(membershipActions, chapterStep, chapterReason);
    expectBlocked(roleActions, roleStep, chapterReason);
    fireEvent.change(screen.getByLabelText(copy("chapter")), { target: { value: "bos" } });
    for (const button of membershipActions) {
      expect(button).toBeEnabled();
      expect(button).not.toHaveAccessibleDescription();
    }
    expectBlocked(roleActions, roleStep, roleReason);
    expect(api.grantChapterMembership).not.toHaveBeenCalled();
    expect(api.revokeChapterMembership).not.toHaveBeenCalled();
    expect(api.setChapterRole).not.toHaveBeenCalled();
  });

  // #12834 (U02-93, U02-97): a step whose two actions wait on the same thing
  // marks its row, so its sheet shows that reason once under both buttons
  // (both stay described by it); a row with no shared reason is unmarked.
  it("marks a step's actions as sharing one reason only while they do", () => {
    mountMembership();
    const chapterRow = () => screen.getByRole("button", { name: "Add to campaign" }).closest(".xus-btnrow");
    const roleRow = () => screen.getByRole("button", { name: "Grant role" }).closest(".xus-btnrow");
    expect(chapterRow()).toHaveClass("xus-btnrow--one-reason");
    expect(roleRow()).toHaveClass("xus-btnrow--one-reason");
    choose();
    expect(chapterRow()).not.toHaveClass("xus-btnrow--one-reason");
    expect(roleRow()).toHaveClass("xus-btnrow--one-reason");
    const css = readFileSync(resolve("src/components/ChapterLifecycleAdmin.css"), "utf8");
    expect(css).toContain(".xus-btnrow--one-reason > div:first-child > .busy-reason { grid-row: 2; grid-column: 1 / -1; margin-top: 0; }");
    expect(css).toContain(".xus-btnrow--one-reason > div + div > .busy-reason { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }");
  });

  it("names the person, the chapter and the current roles before any change", () => {
    mountMembership();
    choose({ chapter: null });
    expect(screen.getByRole("status")).toHaveTextContent("Home campaign: Harborview Care United · Current roles: Admin");
    expect(screen.getByRole("option", { name: "Harborview Care United (current campaign)" })).toBeInTheDocument();
    expect(screen.getByText(/A role applies only inside the campaign chosen in step 2/)).toBeInTheDocument();
  });

  it("announces only the reason for the blocked action pressed", () => {
    const { api } = mountMembership();
    choose({ chapter: "wor" });
    const grant = screen.getByRole("button", { name: "Add to campaign" });
    const removeRole = screen.getByRole("button", { name: "Remove role" });
    const grantReason = "Grant participation is off: Ana Rivera is already a worker of Harborview Care United.";
    const roleReason = "Choose a role to grant or remove.";
    expect(grant).toHaveAccessibleDescription(grantReason);
    expect(removeRole).toHaveAccessibleDescription(roleReason);
    for (const note of screen.getAllByText(roleReason)) {
      expect(note).not.toHaveAttribute("aria-live");
      expect(note).not.toHaveAttribute("role", "alert");
    }
    expect(screen.getByText(grantReason)).not.toHaveAttribute("aria-live");
    fireEvent.keyDown(grant, { key: "Enter" });
    const grantAlert = screen.getByRole("alert");
    expect(grantAlert).toHaveTextContent(grantReason);
    fireEvent.click(removeRole);
    expect(screen.getAllByRole("alert")).toEqual([grantAlert, document.getElementById(removeRole.getAttribute("aria-describedby"))]);
    expect(api.grantChapterMembership).not.toHaveBeenCalled();
    expect(api.setChapterRole).not.toHaveBeenCalled();
  });

  it("grants an additional chapter membership for the exact selected pair and re-reads the worker", async () => {
    const { api, onNotice, reload } = mountMembership();
    const grant = screen.getByRole("button", { name: "Add to campaign" });
    expect(grant).toHaveAttribute("aria-disabled", "true");
    choose();
    fireEvent.click(grant);
    await waitFor(() => expect(api.grantChapterMembership).toHaveBeenCalledWith(ANA.userId, "bos"));
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith("Additional campaign participation added."));
    expect(api.loadMemberDirectory).toHaveBeenCalledWith("Ana Rivera", null);
    expect(reload).toHaveBeenCalled();
  });

  it("turns Add to campaign off, with the reason, for a campaign the worker already holds", () => {
    mountMembership();
    choose({ chapter: "wor" });
    const grant = screen.getByRole("button", { name: "Add to campaign" });
    expect(grant).toHaveAttribute("aria-disabled", "true");
    expect(grant).toHaveAccessibleDescription("Grant participation is off: Ana Rivera is already a worker of Harborview Care United.");
    expect(screen.getByRole("button", { name: "Remove from campaign" })).toBeEnabled();
  });

  it("says before a revoke that a last chapter removes the worker from the organization but keeps the account", async () => {
    const { api } = mountMembership();
    choose({ chapter: "wor" });
    fireEvent.click(screen.getByRole("button", { name: "Remove from campaign" }));
    expect(api.revokeChapterMembership).not.toHaveBeenCalled();
    const confirm = screen.getByRole("alert");
    expect(confirm).toHaveTextContent("Remove Ana Rivera from Harborview Care United?");
    expect(confirm).toHaveTextContent("If this is their only campaign in the organization, this also removes them from the organization.");
    expect(confirm).toHaveTextContent("Their account is not deleted, and they can come back only through an invitation to return.");
    fireEvent.click(screen.getByRole("button", { name: "Confirm revoke" }));
    await waitFor(() => expect(api.revokeChapterMembership).toHaveBeenCalledWith(ANA.userId, "wor"));
  });

  it("shows a committed revoke whose answer was lost as a success once the re-read proves it", async () => {
    // A real revoke once committed on the server while the page said
    // it was refused. The answer is lost here; the member's re-read shows that
    // they left the directory, so the revoke landed.
    const api = directoryApi([], { revokeChapterMembership: vi.fn().mockRejectedValue(new TypeError("Failed to fetch")) });
    const { onNotice } = mountMembership(api);
    choose({ chapter: "wor" });
    fireEvent.click(screen.getByRole("button", { name: "Remove from campaign" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm revoke" }));
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith(
      "Ana Rivera no longer belongs to any campaign, so they were removed from the organization. Their account was not deleted; they can come back only through an invitation to return.",
    ));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText(/refused/)).toBeNull();
    expect(screen.queryByRole("option", { name: "Ana Rivera" })).toBeNull();
  });

  it("confirms a lost revoke answer from a changed home campaign", async () => {
    const moved = { ...ANA, chapterId: "bos", chapterName: "Eastgate Dispatch" };
    const api = directoryApi([moved], { revokeChapterMembership: vi.fn().mockRejectedValue(Object.assign(new Error("Request timed out"), { name: "TimeoutError" })) });
    const { onNotice } = mountMembership(api);
    choose({ chapter: "wor" });
    fireEvent.click(screen.getByRole("button", { name: "Remove from campaign" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm revoke" }));
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith("Campaign participation removed."));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("Home campaign: Eastgate Dispatch");
  });

  it("says a lost answer was not saved only when the re-read proves it, and unconfirmed otherwise", async () => {
    const lost = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
    mountMembership(directoryApi(PEOPLE, { revokeChapterMembership: lost }));
    choose({ chapter: "wor" });
    fireEvent.click(screen.getByRole("button", { name: "Remove from campaign" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm revoke" }));
    expect(await refusalAlert()).toHaveTextContent("a fresh check shows the change was not saved. Nothing changed; you can try again.");
    cleanup();

    const unreadable = directoryApi(PEOPLE, {
      revokeChapterMembership: lost,
      loadMemberDirectory: vi.fn().mockRejectedValue(new TypeError("Failed to fetch")),
    });
    mountMembership(unreadable);
    choose({ chapter: "bos" });
    fireEvent.click(screen.getByRole("button", { name: "Remove from campaign" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm revoke" }));
    const alert = await refusalAlert();
    expect(alert).toHaveTextContent("could not be confirmed either way. Search for Ana Rivera again to check before you try again.");
    expect(alert).not.toHaveTextContent(/refused/);
  });

  it.each([
    ["42501", "chapter outside admin scope", "The server refused this change because your session can't use organization-wide Admin access. Nothing changed. Sign in again with your password and two-step code, or ask"],
    ["22023", "membership unavailable", "Ana Rivera is not active in Eastgate Dispatch, so there was nothing to remove and no role to change there."],
    ["22023", "cannot remove the last organization admin", "Ana Rivera is the organization's last Admin, so removing them would leave no one to run it. Nothing changed."],
    ["22023", "membership target unavailable", "This change isn't available for Ana Rivera in Eastgate Dispatch: they may no longer be an active worker of the organization"],
  ])("names refusal %s %s with its own reason", async (code, message, expected) => {
    mountMembership(directoryApi(PEOPLE, { revokeChapterMembership: vi.fn().mockRejectedValue(refusal(code, message)) }));
    choose();
    fireEvent.click(screen.getByRole("button", { name: "Remove from campaign" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm revoke" }));
    const alert = await refusalAlert();
    expect(alert).toHaveTextContent(expected);
    expect(alert).not.toHaveTextContent("The membership change was refused or could not be confirmed.");
  });

  it("names role refusals: no active chapter membership and the session's own Admin role", async () => {
    const setChapterRole = vi.fn()
      .mockRejectedValueOnce(refusal("22023", "active chapter membership required"))
      .mockRejectedValueOnce(refusal("22023", "an admin cannot remove the active admin role from this session"));
    mountMembership(directoryApi(PEOPLE, { setChapterRole }));
    choose({ role: "coordinator" });
    fireEvent.click(screen.getByRole("button", { name: "Grant role" }));
    expect(await refusalAlert()).toHaveTextContent("Ana Rivera is not active in Eastgate Dispatch");
    fireEvent.change(screen.getByLabelText("Campaign role"), { target: { value: "admin" } });
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Remove role" }));
    expect(setChapterRole).not.toHaveBeenCalledWith(ANA.userId, "bos", "admin", false);
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Remove Admin in Eastgate Dispatch" }));
    expect(await refusalAlert()).toHaveTextContent("You can't remove the Admin role you are using right now. Nothing changed.");
  });

  it("clears a stale refusal when a new confirm opens or the selection changes", async () => {
    mountMembership(directoryApi(PEOPLE, { revokeChapterMembership: vi.fn().mockRejectedValue(refusal("42501", "chapter outside admin scope")) }));
    choose();
    fireEvent.click(screen.getByRole("button", { name: "Remove from campaign" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm revoke" }));
    expect(await refusalAlert()).toHaveTextContent("The server refused this change");
    fireEvent.click(screen.getByRole("button", { name: "Remove from campaign" }));
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(screen.getByRole("alert")).toHaveTextContent("Remove Ana Rivera from Eastgate Dispatch?");
    fireEvent.click(screen.getByRole("button", { name: "Confirm revoke" }));
    expect(await screen.findByText(/The server refused this change/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Campaign"), { target: { value: "wor" } });
    expect(screen.queryByText(/The server refused this change/)).toBeNull();
  });

  it("never grants Steward here, since a steward needs a unit (#7663)", () => {
    const { api } = mountMembership();
    choose({ role: "steward" });
    const grant = screen.getByRole("button", { name: "Grant role" });
    expect(grant).toHaveAttribute("aria-disabled", "true");
    expect(grant).toHaveAccessibleDescription("Grant role is off for Committee member: a committee member needs a unit, so grant it under Roles, units and committees.");
    expect(api.setChapterRole).not.toHaveBeenCalled();
  });

  it("turns role buttons off, with the reason, until a role is chosen and for a role not held", () => {
    mountMembership();
    choose();
    expect(screen.getByRole("button", { name: "Grant role" })).toHaveAccessibleDescription("Choose a role to grant or remove.");
    expect(screen.getByRole("button", { name: "Remove role" })).toHaveAttribute("aria-disabled", "true");
    fireEvent.change(screen.getByLabelText("Campaign role"), { target: { value: "coordinator" } });
    expect(screen.getByRole("button", { name: "Grant role" })).toBeEnabled();
    const remove = screen.getByRole("button", { name: "Remove role" });
    expect(remove).toHaveAttribute("aria-disabled", "true");
    expect(remove).toHaveAccessibleDescription("Remove role is off: Ana Rivera doesn't hold the Campaign lead role.");
  });

  it("scopes a role grant and removal to the named campaign", async () => {
    const withCoordinator = { ...ANA, roles: ["admin", "coordinator"] };
    const { api } = mountMembership(directoryApi([withCoordinator]));
    choose({ role: "coordinator" });
    fireEvent.click(screen.getByRole("button", { name: "Grant role" }));
    await waitFor(() => expect(api.setChapterRole).toHaveBeenCalledWith(ANA.userId, "bos", "coordinator", true));
    // A pending control stays enabled (record 8435): wait for its busy state to clear.
    await waitFor(() => { const control = screen.getByRole("button", { name: "Remove role" }); expect(control).toBeEnabled(); expect(control).not.toHaveAttribute("aria-disabled"); });
    fireEvent.click(screen.getByRole("button", { name: "Remove role" }));
    const dialog = screen.getByRole("dialog", { name: "Remove the Campaign lead role from Ana Rivera in Eastgate Dispatch?" });
    expect(dialog).toHaveTextContent("Ana Rivera loses the Campaign lead role in Eastgate Dispatch. Their participation in that campaign stays.");
    expect(api.setChapterRole).toHaveBeenCalledTimes(1);
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove Campaign lead in Eastgate Dispatch" }));
    await waitFor(() => expect(api.setChapterRole).toHaveBeenLastCalledWith(ANA.userId, "bos", "coordinator", false));
  });

  it.each([
    ["en", "Worker", "Campaign", "Campaign role", "Campaign chair", "Grant role"],
    ["es", "Trabajador", "Campaña", "Rol en la campaña", "Presidencia de campaña", "Otorgar rol"],
  ])("names the campaign lead grant in %s and preserves the steward role", async (lang, memberLabel, chapterLabel, roleLabel, leadLabel, grantLabel) => {
    const steward = { ...ANA, roles: ["steward"] };
    const granted = { ...steward, roles: ["steward", "vp"] };
    const api = directoryApi([granted]);
    mountMembership(api, lang, CHAPTER_SCOPE, { items: [steward], nextCursor: null });
    expect(screen.getByRole("option", { name: leadLabel })).toHaveValue("vp");
    fireEvent.change(screen.getByLabelText(memberLabel), { target: { value: ANA.userId } });
    fireEvent.change(screen.getByLabelText(chapterLabel), { target: { value: "wor" } });
    fireEvent.change(screen.getByLabelText(roleLabel), { target: { value: "vp" } });
    fireEvent.click(screen.getByRole("button", { name: grantLabel }));
    await waitFor(() => expect(api.setChapterRole).toHaveBeenCalledWith(ANA.userId, "wor", "vp", true));
    await waitFor(() => expect(screen.getByRole("button", { name: grantLabel })).toHaveAttribute("aria-disabled", "true"));
    expect(screen.getByRole("status")).toHaveTextContent(lang === "en" ? "Committee" : "Comité");
    expect(api.setChapterRole).toHaveBeenCalledTimes(1);
  });

  it("tells a session without organization-wide Admin access what it can change before any button", () => {
    mountMembership(directoryApi(), "en", CHAPTER_SCOPE);
    const notice = screen.getByRole("note");
    expect(notice).toHaveTextContent("Your current session can't pass the organization-wide Admin check, so you can change memberships and roles only in your selected campaign, Harborview Care United.");
    expect(within(notice).getByRole("link", { name: "Open security settings" })).toHaveAttribute("href", "/m/settings/security");
    expect(screen.getByRole("option", { name: "Eastgate Dispatch (outside your campaign)" })).toBeDisabled();
    choose({ chapter: "wor", role: "admin" });
    const grantRole = screen.getByRole("button", { name: "Grant role" });
    expect(grantRole).toHaveAttribute("aria-disabled", "true");
    expect(grantRole).toHaveAccessibleDescription("Grant role is off: Ana Rivera already holds the Admin role in Harborview Care United.");
  });

  it("confirms a lost grant answer only from a re-read that shows the campaign", async () => {
    const granted = { ...ANA, chapterId: "bos", chapterName: "Eastgate Dispatch" };
    const lost = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
    const { onNotice } = mountMembership(directoryApi([granted], { grantChapterMembership: lost }));
    choose();
    fireEvent.click(screen.getByRole("button", { name: "Add to campaign" }));
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith("Additional campaign participation added."));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says an unfinished member search failed, and Cancel closes a revoke confirm without a call", async () => {
    const api = directoryApi(PEOPLE, { loadMemberDirectory: vi.fn().mockRejectedValue(new TypeError("Failed to fetch")) });
    mountMembership(api);
    choose();
    fireEvent.click(screen.getByRole("button", { name: "Remove from campaign" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(api.revokeChapterMembership).not.toHaveBeenCalled();
    const search = screen.getByRole("searchbox", { name: "Find a worker by name" });
    fireEvent.change(search, { target: { value: "Ana" } });
    fireEvent.submit(search.closest("form"));
    expect(await screen.findByRole("alert")).toHaveTextContent("The worker search could not be completed. Try again.");
  });

  it("maps every server refusal and lost answer to one named outcome", () => {
    expect(membershipRefusal({ code: "42501", message: "admin role required" })).toBe("session");
    // #14933 line 1: any 42501 on removing a Regional rep grant shows the
    // whole rule, in the same words as the phones; the message is not read.
    const regionalRevoke = { kind: "role-revoke", role: "regional_rep" };
    expect(membershipRefusal({ code: "42501", message: "Set chapter role: organization role management required" }, regionalRevoke)).toBe("regionalRepManager");
    expect(membershipRefusal({ code: "42501", message: "Set chapter role: another active worker required" }, regionalRevoke)).toBe("regionalRepManager");
    expect(membershipRefusal({ code: "42501", message: "anything else" }, regionalRevoke)).toBe("regionalRepManager");
    expect(membershipRefusal({ code: "42501", message: "Set chapter role: organization role management required" })).toBe("session");
    expect(membershipRefusal({ code: "42501", message: "organization role management required" }, { kind: "role-revoke", role: "steward" })).toBe("session");
    expect(membershipRefusal({ code: "42501", message: "organization role management required" }, { kind: "role-grant", role: "regional_rep" })).toBe("session");
    expect(membershipRefusal({ code: "22023", message: "organization role management required" }, regionalRevoke)).toBe("unavailable");
    expect(t("en", "admin.chapterLifecycle.refusal.regionalRepManager")).toBe("Only an organization Admin or Advisor who is signed in with two-step verification can remove a Regional rep grant, and never their own. Nothing changed. If that is you, sign in again with two-step verification and try again; if not, ask another organization Admin or Advisor.");
    expect(t("es", "admin.chapterLifecycle.refusal.regionalRepManager")).toBe("Solo quien sea Administrador/a o Asesor/a de la organización y haya iniciado sesión con verificación en dos pasos puede quitar el rol de Representante regional, y nunca el suyo propio. Nada cambió. Si eres tú, vuelve a iniciar sesión con verificación en dos pasos e inténtalo otra vez; si no, pídeselo a otra persona que sea Administrador/a o Asesor/a de la organización.");
    expect(membershipRefusal({ code: "22023", message: "Revoke chapter membership: cannot remove the last organization admin" })).toBe("lastAdmin");
    expect(membershipRefusal({ code: "22023", message: "an admin cannot remove the active admin role from this session" })).toBe("ownAdminRole");
    expect(membershipRefusal({ code: "22023", message: "membership unavailable" })).toBe("notMember");
    expect(membershipRefusal({ code: "23514", message: "Revoke chapter membership: cannot remove the last chapter admin" })).toBe("lastChapterAdmin");
    expect(t("en", "admin.chapterLifecycle.refusal.lastChapterAdmin", { member: "Ana", chapter: "Boston" })).toBe("Ana is the last Admin of Boston, so removing them would leave the campaign with no Admin. Nothing changed. Make another worker of Boston an Admin first.");
    expect(t("es", "admin.chapterLifecycle.refusal.lastChapterAdmin", { member: "Ana", chapter: "Boston" })).toMatch(/^Ana es la última cuenta con el rol de Administrador\/a de Boston.*Primero haz que otro trabajador de Boston sea Administrador\/a\.$/u);
    expect(membershipRefusal({ code: "22023", message: "active chapter membership required" })).toBe("notMember");
    expect(membershipRefusal({ code: "22023", message: "membership target unavailable" })).toBe("unavailable");
    expect(membershipRefusal({ code: "22023", message: "unknown role" })).toBe("unavailable");
    expect(membershipRefusal({ code: "22023", message: "something new" })).toBe("unavailable");
    expect(membershipRefusal(new TypeError("Failed to fetch"))).toBe("unconfirmed");
    expect(membershipRefusal(new Error("Revoke chapter membership: invalid response"))).toBe("unconfirmed");
    expect(membershipRefusal(undefined)).toBe("unconfirmed");
  });

  it("proves a lost answer only from what the re-read row can show", () => {
    const row = (overrides = {}) => ({ row: { ...ANA, ...overrides }, complete: true });
    const revoke = { kind: "revoke", chapterId: "wor" };
    expect(provenOutcome(revoke, ANA, null, true)).toBeNull();
    expect(provenOutcome(revoke, ANA, { row: null, complete: true }, true)).toBe("applied");
    expect(provenOutcome(revoke, ANA, { row: null, complete: false }, true)).toBeNull();
    expect(provenOutcome(revoke, ANA, row(), true)).toBe("notApplied");
    expect(provenOutcome(revoke, ANA, row({ chapterId: "bos" }), true)).toBe("applied");
    expect(provenOutcome({ kind: "revoke", chapterId: "spr" }, ANA, row(), true)).toBeNull();

    const grant = { kind: "grant", chapterId: "bos" };
    expect(provenOutcome(grant, ANA, row({ chapterId: "bos" }), true)).toBe("applied");
    expect(provenOutcome(grant, ANA, row(), true)).toBeNull();
    expect(provenOutcome(grant, ANA, { row: null, complete: true }, true)).toBeNull();

    const roleGrant = { kind: "role-grant", chapterId: "bos", role: "steward" };
    expect(provenOutcome(roleGrant, ANA, { row: null, complete: true }, true)).toBeNull();
    expect(provenOutcome(roleGrant, ANA, row({ roles: undefined }), true)).toBeNull();
    expect(provenOutcome(roleGrant, ANA, row(), true)).toBe("notApplied");
    expect(provenOutcome(roleGrant, ANA, row({ roles: ["admin", "steward"] }), true)).toBe("applied");
    expect(provenOutcome(roleGrant, { ...ANA, roles: ["steward"] }, row({ roles: ["steward"] }), true)).toBeNull();
    expect(provenOutcome(roleGrant, { ...ANA, roles: ["steward"] }, row({ roles: ["steward"] }), false)).toBe("applied");

    const roleRevoke = { kind: "role-revoke", chapterId: "wor", role: "admin" };
    expect(provenOutcome(roleRevoke, ANA, row({ roles: [] }), true)).toBe("applied");
    expect(provenOutcome(roleRevoke, ANA, row(), true)).toBeNull();
    expect(provenOutcome(roleRevoke, ANA, row(), false)).toBe("notApplied");
  });

  it("searches the directory instead of trusting one preloaded page", async () => {
    const api = makeApi({
      loadMemberDirectory: vi.fn().mockResolvedValue({
        items: [{ userId: "00000000-0000-0000-0000-000000000002", fullName: "Darnell Brooks", chapterId: "bos", chapterName: "Eastgate Dispatch", roles: [] }],
        nextCursor: null,
      }),
    });
    mountMembership(api);
    const search = screen.getByRole("searchbox", { name: "Find a worker by name" });
    fireEvent.change(search, { target: { value: " Darnell " } });
    fireEvent.submit(search.closest("form"));
    await waitFor(() => expect(api.loadMemberDirectory).toHaveBeenCalledWith("Darnell", null));
    expect(await screen.findByRole("option", { name: "Darnell Brooks" })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "Ana Rivera" })).toBeNull();
  });

  describe("from the worker's exact chapter state", () => {
    const HOME = { chapterId: "wor", home: true, lastChapter: false, roles: ["admin"] };
    const SECOND = { chapterId: "bos", home: false, lastChapter: false, roles: [] };

    // The exact read answers `reads` in order, then keeps the last answer.
    function exactApi(reads, overrides = {}) {
      const loadMemberChapterMemberships = vi.fn();
      for (const chapters of reads) loadMemberChapterMemberships.mockResolvedValueOnce({ userId: ANA.userId, complete: true, chapters });
      loadMemberChapterMemberships.mockResolvedValue({ userId: ANA.userId, complete: true, chapters: reads.at(-1) });
      return directoryApi(PEOPLE, { loadMemberChapterMemberships, ...overrides });
    }

    // The confirm once its fresh re-read has answered (Confirm is off until then).
    async function freshConfirm() {
      // A pending control stays enabled (record 8435): wait for its busy state to clear.
      await waitFor(() => { const control = screen.getByRole("button", { name: "Confirm revoke" }); expect(control).toBeEnabled(); expect(control).not.toHaveAttribute("aria-disabled"); });
      return screen.getByRole("alert");
    }

    async function chooseExact(options) {
      choose(options);
      await waitFor(() => expect(screen.getByRole("option", { name: "Harborview Care United (home campaign)" })).toBeInTheDocument());
    }

    it("marks the home chapter and every chapter the worker holds", async () => {
      const { api } = mountMembership(exactApi([[HOME, SECOND]]));
      await chooseExact({ chapter: null });
      expect(api.loadMemberChapterMemberships).toHaveBeenCalledWith(ANA.userId);
      expect(screen.getByRole("option", { name: "Eastgate Dispatch (current campaign)" })).toBeInTheDocument();
    });

    it("turns Add to campaign off for a held chapter other than the located one", async () => {
      mountMembership(exactApi([[HOME, SECOND]]));
      await chooseExact({ chapter: "bos" });
      const grant = screen.getByRole("button", { name: "Add to campaign" });
      expect(grant).toHaveAttribute("aria-disabled", "true");
      expect(grant).toHaveAccessibleDescription("Grant participation is off: Ana Rivera is already a worker of Eastgate Dispatch.");
      expect(screen.getByRole("button", { name: "Remove from campaign" })).toBeEnabled();
    });

    it("turns Remove from campaign and both role buttons off for a campaign the worker does not hold", async () => {
      mountMembership(exactApi([[HOME]]));
      await chooseExact({ chapter: "bos", role: "steward" });
      const reason = "Ana Rivera has no participation in Eastgate Dispatch, so there is nothing to revoke and no role to change there. Grant participation first.";
      const revoke = screen.getByRole("button", { name: "Remove from campaign" });
      expect(revoke).toHaveAttribute("aria-disabled", "true");
      expect(revoke).toHaveAccessibleDescription(reason);
      expect(screen.getByRole("button", { name: "Add to campaign" })).toBeEnabled();
      for (const name of ["Grant role", "Remove role"]) {
        expect(screen.getByRole("button", { name })).toHaveAttribute("aria-disabled", "true");
        expect(screen.getByRole("button", { name })).toHaveAccessibleDescription(reason);
      }
    });

    it("turns Grant role off for a role held in the chosen chapter and Remove role off for one not held there", async () => {
      mountMembership(exactApi([[{ ...HOME, roles: ["admin", "steward"] }, SECOND]]));
      await chooseExact({ chapter: "wor", role: "steward" });
      const grantRole = screen.getByRole("button", { name: "Grant role" });
      expect(grantRole).toHaveAttribute("aria-disabled", "true");
      expect(grantRole).toHaveAccessibleDescription("Grant role is off: Ana Rivera already holds the Committee role in Harborview Care United.");
      expect(screen.getByRole("button", { name: "Remove role" })).toBeEnabled();

      // Roles held in one chapter do not count in another; there a Steward
      // grant is off only because a steward needs a unit (#7663).
      fireEvent.change(screen.getByLabelText("Campaign"), { target: { value: "bos" } });
      expect(screen.getByRole("button", { name: "Grant role" })).toHaveAttribute("aria-disabled", "true");
      expect(screen.getByRole("button", { name: "Grant role" })).toHaveAccessibleDescription("Grant role is off for Committee member: a committee member needs a unit, so grant it under Roles, units and committees.");
      const remove = screen.getByRole("button", { name: "Remove role" });
      expect(remove).toHaveAttribute("aria-disabled", "true");
      expect(remove).toHaveAccessibleDescription("Remove role is off: Ana Rivera doesn't hold the Committee role in Eastgate Dispatch.");
    });

    it("says unconditionally that revoking the last chapter removes the worker from the organization", async () => {
      mountMembership(exactApi([[{ ...HOME, lastChapter: true }]]));
      await chooseExact({ chapter: "wor" });
      fireEvent.click(screen.getByRole("button", { name: "Remove from campaign" }));
      const confirm = await freshConfirm();
      expect(confirm).toHaveTextContent("This is their last campaign in the organization, so this also removes them from the organization.");
      expect(confirm).toHaveTextContent("Their account is not deleted, and they can come back only through an invitation to return.");
      expect(confirm).not.toHaveTextContent(/If this is their only campaign/);
    });

    it("says the worker keeps another chapter for now, without promising it, when it is not their last", async () => {
      // A read before Confirm cannot bind the revoke, so the
      // non-last wording keeps the conditional organization warning.
      mountMembership(exactApi([[HOME, SECOND]]));
      await chooseExact({ chapter: "bos" });
      fireEvent.click(screen.getByRole("button", { name: "Remove from campaign" }));
      const confirm = await freshConfirm();
      expect(confirm).toHaveTextContent("Remove Ana Rivera from Eastgate Dispatch? Their roles in that campaign are removed too. Right now they also belong to another campaign. If that changes before this goes through, so that this is their only campaign, it also removes them from the organization. Their account is not deleted, and they can come back only through an invitation to return.");
      expect(confirm).not.toHaveTextContent(/stay as they are/);
      expect(confirm).not.toHaveTextContent(/This is their last campaign/);
    });

    it("re-reads the exact state after a write and after a lost answer", async () => {
      const lost = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
      const api = exactApi([[HOME], [HOME, SECOND], [HOME, SECOND], [HOME, SECOND], [HOME, SECOND]], { revokeChapterMembership: lost });
      const { onNotice } = mountMembership(api);
      await chooseExact({ chapter: "bos" });
      fireEvent.click(screen.getByRole("button", { name: "Add to campaign" }));
      await waitFor(() => expect(onNotice).toHaveBeenCalledWith("Additional campaign participation added."));
      expect(api.loadMemberChapterMemberships).toHaveBeenCalledTimes(2);
      expect(screen.getByRole("button", { name: "Add to campaign" })).toHaveAttribute("aria-disabled", "true");
      expect(screen.getByRole("button", { name: "Remove from campaign" })).toBeEnabled();

      fireEvent.click(screen.getByRole("button", { name: "Remove from campaign" }));
      await freshConfirm();
      expect(api.loadMemberChapterMemberships).toHaveBeenCalledTimes(3);
      fireEvent.click(screen.getByRole("button", { name: "Confirm revoke" }));
      await refusalAlert();
      // One read at Confirm, one after the lost answer.
      expect(api.loadMemberChapterMemberships).toHaveBeenCalledTimes(5);
    });

    it("refuses at Confirm when the worker's chapters changed after the confirm opened", async () => {
      // Boston was revoked by another admin between opening the
      // confirm and pressing Confirm, so Harborview became the last chapter.
      const api = exactApi([[HOME, SECOND], [HOME, SECOND], [{ ...HOME, lastChapter: true }]]);
      const { onNotice } = mountMembership(api);
      await chooseExact({ chapter: "wor" });
      fireEvent.click(screen.getByRole("button", { name: "Remove from campaign" }));
      expect(await freshConfirm()).toHaveTextContent("Right now they also belong to another campaign.");
      fireEvent.click(screen.getByRole("button", { name: "Confirm revoke" }));
      expect(await refusalAlert()).toHaveTextContent("Ana Rivera's campaigns changed after you opened the confirmation, so nothing was removed. Review their campaigns and confirm again.");
      expect(api.revokeChapterMembership).not.toHaveBeenCalled();
      expect(onNotice).not.toHaveBeenCalled();
      expect(api.loadMemberChapterMemberships).toHaveBeenCalledTimes(3);
      // Opening it again words it from the new state.
      fireEvent.click(screen.getByRole("button", { name: "Remove from campaign" }));
      expect(await freshConfirm()).toHaveTextContent("This is their last campaign in the organization");
    });

    it("revokes at Confirm only after the confirm-time read matches, and asks again when that read fails", async () => {
      let answerCheck;
      const loadMemberChapterMemberships = vi.fn()
        .mockResolvedValueOnce({ userId: ANA.userId, complete: true, chapters: [HOME, SECOND] })
        .mockResolvedValueOnce({ userId: ANA.userId, complete: true, chapters: [HOME, SECOND] })
        .mockReturnValueOnce(new Promise((resolve) => { answerCheck = resolve; }))
        .mockRejectedValueOnce(new TypeError("Failed to fetch"))
        .mockResolvedValue({ userId: ANA.userId, complete: true, chapters: [HOME] });
      const api = directoryApi(PEOPLE, { loadMemberChapterMemberships });
      mountMembership(api);
      await chooseExact({ chapter: "bos" });
      fireEvent.click(screen.getByRole("button", { name: "Remove from campaign" }));
      await freshConfirm();
      fireEvent.click(screen.getByRole("button", { name: "Confirm revoke" }));
      expect(screen.getByRole("button", { name: "Working…" })).toHaveAttribute("aria-disabled", "true");
      await act(async () => { answerCheck({ userId: ANA.userId, complete: true, chapters: [HOME, SECOND] }); });
      await waitFor(() => expect(api.revokeChapterMembership).toHaveBeenCalledWith(ANA.userId, "bos"));
      cleanup();

      // A failed confirm-time read: no revoke, the stronger wording, and a
      // second press goes through.
      const failing = vi.fn()
        .mockResolvedValueOnce({ userId: ANA.userId, complete: true, chapters: [HOME, SECOND] })
        .mockResolvedValueOnce({ userId: ANA.userId, complete: true, chapters: [HOME, SECOND] })
        .mockRejectedValueOnce(new TypeError("Failed to fetch"))
        .mockResolvedValue({ userId: ANA.userId, complete: true, chapters: [HOME] });
      const second = directoryApi(PEOPLE, { loadMemberChapterMemberships: failing });
      mountMembership(second);
      await chooseExact({ chapter: "bos" });
      fireEvent.click(screen.getByRole("button", { name: "Remove from campaign" }));
      await freshConfirm();
      fireEvent.click(screen.getByRole("button", { name: "Confirm revoke" }));
      await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Their current campaigns could not be confirmed, so this may also remove them from the organization."));
      expect(second.revokeChapterMembership).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: "Confirm revoke" }));
      await waitFor(() => expect(second.revokeChapterMembership).toHaveBeenCalledWith(ANA.userId, "bos"));
    });

    // Record 8435: Confirm's own confirm-time read keeps Confirm focused and
    // pending (it used to disable natively and drop focus to the page).
    it("keeps Confirm revoke focused and pending while its confirm-time read runs, and revokes once", async () => {
      enableFocusFixup();
      let answerCheck;
      const loadMemberChapterMemberships = vi.fn()
        .mockResolvedValueOnce({ userId: ANA.userId, complete: true, chapters: [HOME, SECOND] })
        .mockResolvedValueOnce({ userId: ANA.userId, complete: true, chapters: [HOME, SECOND] })
        .mockReturnValueOnce(new Promise((resolve) => { answerCheck = resolve; }))
        .mockResolvedValue({ userId: ANA.userId, complete: true, chapters: [HOME] });
      const api = directoryApi(PEOPLE, { loadMemberChapterMemberships });
      mountMembership(api);
      await chooseExact({ chapter: "bos" });
      fireEvent.click(screen.getByRole("button", { name: "Remove from campaign" }));
      await freshConfirm();
      const confirm = screen.getByRole("button", { name: "Confirm revoke" });
      confirm.focus();
      fireEvent.click(confirm);
      await act(async () => { await afterRenderingUpdate(); });
      expect(confirm).toHaveTextContent("Working…");
      expect(confirm).toBeEnabled();
      expect(confirm).toHaveAttribute("aria-disabled", "true");
      expect(confirm).toHaveFocus();
      fireEvent.click(confirm);
      expect(loadMemberChapterMemberships).toHaveBeenCalledTimes(3);
      await act(async () => { answerCheck({ userId: ANA.userId, complete: true, chapters: [HOME, SECOND] }); });
      await waitFor(() => expect(api.revokeChapterMembership).toHaveBeenCalledOnce());
      expect(api.revokeChapterMembership).toHaveBeenCalledWith(ANA.userId, "bos");
    });

    it("makes no revoke when Cancel is pressed while the Confirm-time read is still running", async () => {
      // The late answer used to start the revoke after Cancel.
      let answerCheck;
      const loadMemberChapterMemberships = vi.fn()
        .mockResolvedValueOnce({ userId: ANA.userId, complete: true, chapters: [HOME, SECOND] })
        .mockResolvedValueOnce({ userId: ANA.userId, complete: true, chapters: [HOME, SECOND] })
        .mockReturnValueOnce(new Promise((resolve) => { answerCheck = resolve; }))
        .mockResolvedValue({ userId: ANA.userId, complete: true, chapters: [HOME, SECOND] });
      const api = directoryApi(PEOPLE, { loadMemberChapterMemberships });
      const { onNotice } = mountMembership(api);
      await chooseExact({ chapter: "bos" });
      fireEvent.click(screen.getByRole("button", { name: "Remove from campaign" }));
      await freshConfirm();
      fireEvent.click(screen.getByRole("button", { name: "Confirm revoke" }));
      expect(screen.getByRole("button", { name: "Working…" })).toHaveAttribute("aria-disabled", "true");
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
      expect(screen.queryByRole("alert")).toBeNull();
      await act(async () => { answerCheck({ userId: ANA.userId, complete: true, chapters: [HOME, SECOND] }); });
      expect(api.revokeChapterMembership).not.toHaveBeenCalled();
      expect(onNotice).not.toHaveBeenCalled();
      expect(screen.queryByRole("alert")).toBeNull();
    });

    it("keeps a member chosen while a search was still running", async () => {
      // The search answer must not put back the member selected
      // when it started.
      const BEA = { userId: "00000000-0000-0000-0000-000000000003", fullName: "Bea Ortiz", chapterId: "wor", chapterName: "Harborview Care United", roles: [] };
      let answerSearch;
      const loadMemberChapterMemberships = vi.fn((id) => Promise.resolve({ userId: id, complete: true, chapters: [HOME] }));
      const api = makeApi({
        loadMemberDirectory: vi.fn(() => new Promise((resolve) => { answerSearch = resolve; })),
        loadMemberChapterMemberships,
      });
      render(<LanguageProvider lang="en">
        <ChapterMembershipCard directory={{ items: [ANA, BEA], nextCursor: null }} organization={ORGANIZATION_SCOPE} api={api} reload={vi.fn().mockResolvedValue(undefined)} onNotice={vi.fn()} />
      </LanguageProvider>);
      fireEvent.change(screen.getByLabelText("Worker"), { target: { value: ANA.userId } });
      fireEvent.submit(screen.getByRole("searchbox", { name: "Find a worker by name" }).closest("form"));
      fireEvent.change(screen.getByLabelText("Worker"), { target: { value: BEA.userId } });
      await act(async () => { answerSearch({ items: [ANA, BEA], nextCursor: null }); });
      expect(screen.getByLabelText("Worker")).toHaveValue(BEA.userId);
      await waitFor(() => expect(loadMemberChapterMemberships).toHaveBeenLastCalledWith(BEA.userId));
    });

    it("ignores an exact read that a newer choice of member has overtaken", async () => {
      let answerFirst;
      let answerLatest;
      const loadMemberChapterMemberships = vi.fn()
        .mockReturnValueOnce(new Promise((resolve) => { answerFirst = resolve; }))
        .mockReturnValueOnce(new Promise((resolve) => { answerLatest = resolve; }));
      mountMembership(directoryApi(PEOPLE, { loadMemberChapterMemberships }));
      choose({ chapter: "bos" });
      fireEvent.change(screen.getByLabelText("Worker"), { target: { value: "" } });
      fireEvent.change(screen.getByLabelText("Worker"), { target: { value: ANA.userId } });
      await act(async () => { answerFirst({ userId: ANA.userId, complete: true, chapters: [HOME, SECOND] }); });
      expect(screen.queryByRole("option", { name: "Harborview Care United (home campaign)" })).toBeNull();
      await act(async () => { answerLatest({ userId: ANA.userId, complete: true, chapters: [HOME] }); });
      expect(screen.getByRole("option", { name: "Harborview Care United (home campaign)" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Remove from campaign" })).toHaveAttribute("aria-disabled", "true");
    });

    it("words the revoke confirm from a fresh read, not the cached one, and keeps Confirm off until it answers", async () => {
      // Another admin removed Boston after the card's first read, so
      // Harborview has become Ana's last chapter.
      let answerFresh;
      const loadMemberChapterMemberships = vi.fn()
        .mockResolvedValueOnce({ userId: ANA.userId, complete: true, chapters: [HOME, SECOND] })
        .mockReturnValueOnce(new Promise((resolve) => { answerFresh = resolve; }));
      const { api } = mountMembership(directoryApi(PEOPLE, { loadMemberChapterMemberships }));
      await chooseExact({ chapter: "wor" });
      fireEvent.click(screen.getByRole("button", { name: "Remove from campaign" }));
      expect(screen.getByRole("alert")).toHaveTextContent("Checking Ana Rivera's current campaigns before you remove them from Harborview Care United…");
      expect(screen.getByRole("button", { name: "Confirm revoke" })).toHaveAttribute("aria-disabled", "true");
      await act(async () => { answerFresh({ userId: ANA.userId, complete: true, chapters: [{ ...HOME, lastChapter: true }] }); });
      const confirm = await freshConfirm();
      expect(confirm).toHaveTextContent("This is their last campaign in the organization, so this also removes them from the organization.");
      expect(confirm).not.toHaveTextContent(/other chapter memberships stay/);
      expect(loadMemberChapterMemberships).toHaveBeenCalledTimes(2);
      expect(api.revokeChapterMembership).not.toHaveBeenCalled();
    });

    it("keeps the stronger wording when the confirm's re-read fails, and closes it when the chapter is no longer held", async () => {
      const loadMemberChapterMemberships = vi.fn()
        .mockResolvedValueOnce({ userId: ANA.userId, complete: true, chapters: [HOME, SECOND] })
        .mockRejectedValueOnce(new TypeError("Failed to fetch"))
        .mockResolvedValueOnce({ userId: ANA.userId, complete: true, chapters: [HOME] });
      mountMembership(directoryApi(PEOPLE, { loadMemberChapterMemberships }));
      await chooseExact({ chapter: "bos" });
      fireEvent.click(screen.getByRole("button", { name: "Remove from campaign" }));
      const confirm = await freshConfirm();
      expect(confirm).toHaveTextContent("Their current campaigns could not be confirmed, so this may also remove them from the organization.");
      expect(confirm).not.toHaveTextContent(/other chapter memberships stay/);

      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
      fireEvent.click(screen.getByRole("button", { name: "Remove from campaign" }));
      await waitFor(() => expect(screen.queryByRole("button", { name: "Confirm revoke" })).toBeNull());
      expect(screen.getByRole("button", { name: "Remove from campaign" })).toHaveAttribute("aria-disabled", "true");
    });

    it("keeps the last read with a could-not-refresh note when a refresh fails", async () => {
      // A failed post-write refresh must not fall back to the
      // directory row and re-enable Grant for a chapter Ana already holds.
      const loadMemberChapterMemberships = vi.fn()
        .mockResolvedValueOnce({ userId: ANA.userId, complete: true, chapters: [HOME, SECOND] })
        .mockRejectedValue(new TypeError("Failed to fetch"));
      mountMembership(directoryApi(PEOPLE, { loadMemberChapterMemberships }));
      await chooseExact({ chapter: "bos", role: "coordinator" });
      fireEvent.click(screen.getByRole("button", { name: "Grant role" }));
      await waitFor(() => expect(screen.getByText("Ana Rivera's campaign memberships could not be refreshed. The buttons follow the last check; search for Ana Rivera again to refresh.")).toBeInTheDocument());
      expect(screen.getByRole("button", { name: "Add to campaign" })).toHaveAttribute("aria-disabled", "true");
      expect(screen.getByRole("option", { name: "Eastgate Dispatch (current campaign)" })).toBeInTheDocument();
    });

    it("drops a post-write refresh for a member who is no longer selected", async () => {
      // A's write and refresh finish after B is chosen.
      const BEA = { userId: "00000000-0000-0000-0000-000000000003", fullName: "Bea Ortiz", chapterId: "wor", chapterName: "Harborview Care United", roles: [] };
      let finishWrite;
      const loadMemberChapterMemberships = vi.fn((id) => Promise.resolve(id === BEA.userId
        ? { userId: id, complete: true, chapters: [{ ...HOME, roles: [] }, SECOND] }
        : { userId: id, complete: true, chapters: [HOME] }));
      const api = makeApi({
        loadMemberDirectory: vi.fn().mockResolvedValue({ items: [ANA, BEA], nextCursor: null }),
        setChapterRole: vi.fn(() => new Promise((resolve) => { finishWrite = resolve; })),
        loadMemberChapterMemberships,
      });
      const onNotice = vi.fn();
      render(<LanguageProvider lang="en">
        <ChapterMembershipCard directory={{ items: [ANA, BEA], nextCursor: null }} organization={ORGANIZATION_SCOPE} api={api} reload={vi.fn().mockResolvedValue(undefined)} onNotice={onNotice} />
      </LanguageProvider>);
      await chooseExact({ chapter: "wor", role: "coordinator" });
      fireEvent.click(screen.getByRole("button", { name: "Grant role" }));
      fireEvent.change(screen.getByLabelText("Worker"), { target: { value: BEA.userId } });
      fireEvent.change(screen.getByLabelText("Campaign"), { target: { value: "bos" } });
      await waitFor(() => expect(screen.getByRole("button", { name: "Add to campaign" })).toHaveAttribute("aria-disabled", "true"));
      await act(async () => { finishWrite({ enabled: true }); });
      await waitFor(() => expect(onNotice).toHaveBeenCalledWith("Campaign role granted."));
      expect(loadMemberChapterMemberships.mock.calls.filter(([id]) => id === ANA.userId)).toHaveLength(1);
      expect(screen.getByRole("button", { name: "Add to campaign" })).toHaveAttribute("aria-disabled", "true");
      expect(screen.getByRole("option", { name: "Eastgate Dispatch (current campaign)" })).toBeInTheDocument();
    });

    it("reads the chapters again when a search keeps the same member selected", async () => {
      const { api } = mountMembership(exactApi([[HOME], [HOME, SECOND]]));
      await chooseExact({ chapter: "bos" });
      expect(screen.getByRole("button", { name: "Add to campaign" })).toBeEnabled();
      const search = screen.getByRole("searchbox", { name: "Find a worker by name" });
      fireEvent.change(search, { target: { value: "Ana" } });
      fireEvent.submit(search.closest("form"));
      await waitFor(() => expect(screen.getByRole("button", { name: "Add to campaign" })).toHaveAttribute("aria-disabled", "true"));
      expect(api.loadMemberChapterMemberships).toHaveBeenCalledTimes(2);
    });

    it("speaks Spanish for the exact-state reasons and confirms", async () => {
      mountMembership(exactApi([[{ ...HOME, lastChapter: true }]]), "es");
      fireEvent.change(screen.getByLabelText("Trabajador"), { target: { value: ANA.userId } });
      fireEvent.change(screen.getByLabelText("Campaña"), { target: { value: "bos" } });
      expect(await screen.findByRole("option", { name: "Harborview Care United (campaña principal)" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Quitar de la campaña" })).toHaveAccessibleDescription(/no tiene participación en Eastgate Dispatch/);
      fireEvent.change(screen.getByLabelText("Campaña"), { target: { value: "wor" } });
      fireEvent.click(screen.getByRole("button", { name: "Quitar de la campaña" }));
      await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Es su última campaña en la organización"));
      expect(screen.queryByText(/admin\.chapterLifecycle\./)).toBeNull();
    });

    it("refuses at Confirm when the member's chapters changed after the confirm opened", async () => {
      // Boston was revoked by another admin between opening the
      // confirm and pressing Confirm, so Harborview became the last chapter.
      const api = exactApi([[HOME, SECOND], [HOME, SECOND], [{ ...HOME, lastChapter: true }]]);
      const { onNotice } = mountMembership(api);
      await chooseExact({ chapter: "wor" });
      fireEvent.click(screen.getByRole("button", { name: "Remove from campaign" }));
      expect(await freshConfirm()).toHaveTextContent("Right now they also belong to another campaign.");
      fireEvent.click(screen.getByRole("button", { name: "Confirm revoke" }));
      expect(await refusalAlert()).toHaveTextContent("Ana Rivera's campaigns changed after you opened the confirmation, so nothing was removed. Review their campaigns and confirm again.");
      expect(api.revokeChapterMembership).not.toHaveBeenCalled();
      expect(onNotice).not.toHaveBeenCalled();
      expect(api.loadMemberChapterMemberships).toHaveBeenCalledTimes(3);
      // Opening it again words it from the new state.
      fireEvent.click(screen.getByRole("button", { name: "Remove from campaign" }));
      expect(await freshConfirm()).toHaveTextContent("This is their last campaign in the organization");
    });

    it("falls back to the directory row when the exact read fails", async () => {
      const loadMemberChapterMemberships = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
      mountMembership(directoryApi(PEOPLE, { loadMemberChapterMemberships }));
      choose({ chapter: "bos" });
      await waitFor(() => expect(loadMemberChapterMemberships).toHaveBeenCalled());
      expect(screen.getByRole("button", { name: "Remove from campaign" })).toBeEnabled();
      expect(screen.getByRole("option", { name: "Harborview Care United (current campaign)" })).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Remove from campaign" }));
      // The confirm's own re-read fails too, so it keeps the stronger wording.
      await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Their current campaigns could not be confirmed, so this may also remove them from the organization."));
      expect(screen.getByRole("button", { name: "Confirm revoke" })).toBeEnabled();
    });
});

  it("carries the complete Spanish catalogue for the same controls and refusals", async () => {
    mountMembership(directoryApi(PEOPLE, { revokeChapterMembership: vi.fn().mockRejectedValue(refusal("22023", "cannot remove the last organization admin")) }), "es");
    expect(screen.getByRole("heading", { name: "Participación en varias campañas" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "2. Participación en la campaña" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Agregar a la campaña" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Quitar rol" })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Trabajador"), { target: { value: ANA.userId } });
    fireEvent.change(screen.getByLabelText("Campaña"), { target: { value: "wor" } });
    fireEvent.click(screen.getByRole("button", { name: "Quitar de la campaña" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Su cuenta no se elimina y solo puede volver con una invitación para volver.");
    fireEvent.click(screen.getByRole("button", { name: "Confirmar revocación" }));
    expect(await refusalAlert()).toHaveTextContent("Ana Rivera es la última cuenta con el rol de Administrador/a de la organización");
    expect(screen.queryByText(/admin\.chapterLifecycle\./)).toBeNull();
  });

  it.each([
    ["en", "cancel", "Worker", "Campaign", "Campaign role", "Remove role", "Remove the Campaign lead role from Ana Rivera in Eastgate Dispatch?", "Ana Rivera loses the Campaign lead role in Eastgate Dispatch. Their participation in that campaign stays.", "Cancel"],
    ["en", "escape", "Worker", "Campaign", "Campaign role", "Remove role", "Remove the Campaign lead role from Ana Rivera in Eastgate Dispatch?", "Ana Rivera loses the Campaign lead role in Eastgate Dispatch. Their participation in that campaign stays.", "Cancel"],
    ["es", "cancel", "Trabajador", "Campaña", "Rol en la campaña", "Quitar rol", "¿Quitar el rol Líder de campaña de Ana Rivera en Eastgate Dispatch?", "Ana Rivera pierde el rol Líder de campaña en Eastgate Dispatch. Su participación en esa campaña se mantiene.", "Cancelar"],
    ["es", "escape", "Trabajador", "Campaña", "Rol en la campaña", "Quitar rol", "¿Quitar el rol Líder de campaña de Ana Rivera en Eastgate Dispatch?", "Ana Rivera pierde el rol Líder de campaña en Eastgate Dispatch. Su participación en esa campaña se mantiene.", "Cancelar"],
  ])("leaves the chapter role in place and returns focus on %s %s", async (lang, dismissal, memberLabel, chapterLabel, roleLabel, removeLabel, title, effect, dismissLabel) => {
    const held = { ...ANA, roles: ["admin", "coordinator"] };
    const api = directoryApi([held]);
    mountMembership(api, lang, ORGANIZATION_SCOPE, { items: [held], nextCursor: null });
    fireEvent.change(screen.getByLabelText(memberLabel), { target: { value: ANA.userId } });
    fireEvent.change(screen.getByLabelText(chapterLabel), { target: { value: "bos" } });
    fireEvent.change(screen.getByLabelText(roleLabel), { target: { value: "coordinator" } });
    const opener = screen.getByRole("button", { name: removeLabel });
    expect(opener).toBeEnabled();
    opener.focus();
    fireEvent.click(opener);
    const dialog = screen.getByRole("dialog", { name: title });
    expect(dialog).toHaveTextContent(effect);
    expect(api.setChapterRole).not.toHaveBeenCalled();
    if (dismissal === "cancel") fireEvent.click(within(dialog).getByRole("button", { name: dismissLabel }));
    else fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(api.setChapterRole).not.toHaveBeenCalled();
    expect(opener).toHaveFocus();
    expect(opener).toBeEnabled();
  });
});

describe("chapter lifecycle writes keep focus while they run (#8435)", () => {
  it("keeps Request binding review focused while the request is sent, and sends it once", async () => {
    const { api } = mountBinding();
    const search = screen.getByRole("searchbox", { name: "Find the real union organization" });
    fireEvent.change(search, { target: { value: "Harrow" } });
    fireEvent.submit(search.closest("form"));
    fireEvent.click(await screen.findByRole("radio", { name: /Harrow Bay Local 412/ }));
    await expectHeldWriteFocus(api.requestChapterBinding, screen.getByRole("button", { name: "Request binding review" }));
    expect(api.requestChapterBinding).toHaveBeenCalledTimes(1);
  });
});

// #9508: the document-sharing card states its document list limits.
describe.each([
  ["en", "This card shows up to 5 recently shared documents, newest first.", "This list offers your campaign's 100 most recently updated published documents."],
  ["es", "Esta tarjeta muestra hasta 5 documentos compartidos recientemente, del más reciente al más antiguo.", "Esta lista ofrece los 100 documentos publicados de tu campaña actualizados más recientemente."],
])("chapter lifecycle admin — document list limits (%s)", (lang, sharedNote, choiceNote) => {
  const shared = (count) => Array.from({ length: count }, (_, index) => ({ handshake_id: "h-active", document_id: `doc-${index}`, shared_at: `2026-11-${String(28 - index).padStart(2, "0")}`, chapter_documents: { title: `Shared ${index}` } }));
  const published = (count) => Array.from({ length: count }, (_, index) => ({ id: `doc-${index}`, title: `Document ${index}` }));
  function mount(data) {
    render(<LanguageProvider lang={lang}><HandshakeDocumentsCard lifecycle={data} api={makeApi()} reload={vi.fn()} onNotice={vi.fn()} /></LanguageProvider>);
  }
  it("says the shared list shows the newest five and lists only five", () => {
    mount(lifecycle({ sharedDocuments: shared(7) }));
    expect(screen.getByText(sharedNote)).toBeInTheDocument();
    // Record 12880 (U01-22): the shared list is titled, with the count shown.
    const heading = screen.getByRole("heading", { level: 3, name: lang === "en" ? "Recently shared documents (5)" : "Documentos compartidos recientemente (5)" });
    expect(heading.nextElementSibling).toBe(screen.getByText(sharedNote));
    expect(screen.getByText("Shared 4")).toBeInTheDocument();
    expect(screen.queryByText("Shared 5")).not.toBeInTheDocument();
  });
  it("names the document picker's limit only when it is full", () => {
    mount(lifecycle({ documents: published(100) }));
    expect(screen.getByText(choiceNote)).toHaveAttribute("id", "admin-handshake-document-limit");
    expect(screen.getByRole("combobox", { description: choiceNote })).toBeInTheDocument();
  });
  it("adds neither note to a short or empty list", () => {
    mount(lifecycle({ documents: published(99), sharedDocuments: [] }));
    expect(screen.queryByText(sharedNote)).not.toBeInTheDocument();
    expect(screen.queryByText(choiceNote)).not.toBeInTheDocument();
  });
});

describe.each([
  ["en", "Active document handshake", "The options come from the 100 most recently updated partnerships you can access.", "No active document-sharing partnerships in this list."],
  ["es", "Acuerdo documental activo", "Las opciones se toman de los 100 acuerdos accesibles actualizados más recientemente.", "No hay acuerdos activos para compartir documentos en esta lista."],
])("chapter lifecycle admin — the partnership picker window (%s)", (lang, label, note, empty) => {
  it.each([99, 100])("describes the cap and scopes the empty state when %i partnerships are returned", (count) => {
    const handshakes = Array.from({ length: count }, (_, id) => ({ id, status: "closed", data_scope: "docs_only", title: `Partnership ${id}` }));
    render(<LanguageProvider lang={lang}><HandshakeDocumentsCard lifecycle={lifecycle({ handshakes })} api={makeApi()} reload={vi.fn()} onNotice={vi.fn()} /></LanguageProvider>);
    const picker = screen.getByRole("combobox", { name: label });
    expect(within(picker).getAllByRole("option")).toHaveLength(1);
    if (count === 100) {
      expect(picker).toHaveAccessibleDescription(note);
      expect(screen.getByText(empty)).toBeVisible();
    } else {
      expect(picker).not.toHaveAccessibleDescription();
      expect(screen.queryByText(empty)).not.toBeInTheDocument();
    }
  });
});
