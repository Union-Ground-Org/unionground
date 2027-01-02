import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemberOperations } from "../src/features/memberOperations/MemberOperations.jsx";
import { MEMBER_OPERATIONS_RPCS } from "../src/features/memberOperations/contract.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { EvidenceUploadPracticeContext } from "../src/lib/evidenceUploadPractice.js";
import { expectRefusedEveryWay } from "./helpers/blockedPress.js";
import { expectHeldWriteFocus } from "./helpers/busyWriteFocus.js";
import { demoDocumentPracticeCases } from "./helpers/demoDocumentPractice.js";
import { t } from "../src/lib/i18n.js";

const actor = {
  userId: "11111111-1111-4111-8111-111111111111",
  selectedOrganizationId: "22222222-2222-4222-8222-222222222222",
  membershipStatus: "active",
  selectedHat: "admin",
  organizationRoles: ["admin"],
  mfaSatisfied: true,
};

const workspace = {
  state: "ready",
  organizationId: actor.selectedOrganizationId,
  deliveryConfigured: false,
  directory: {
    items: [{
      userId: "33333333-3333-4333-8333-333333333333",
      fullName: "Avery Brooks",
      initials: "AB",
      chapterId: "bos",
      chapterName: "Boston",
      version: 2,
      profile: { department: "Nursing" },
    }],
    nextCursor: null,
  },
  campaigns: [{
    id: "44444444-4444-4444-8444-444444444444",
    name: "First week",
    state: "active",
    steps: [{ id: "55555555-5555-4555-8555-555555555555", position: 0, delayDays: 0, locale: "en", subject: "Welcome", body: "Welcome aboard", active: true }],
    enrollments: [{
      id: "66666666-6666-4666-8666-666666666666",
      memberUserId: "33333333-3333-4333-8333-333333333333",
      memberName: "Avery Brooks",
      state: "active",
      nextStepPosition: 1,
      deliveries: [{ id: "77777777-7777-4777-8777-777777777777", state: "failed", attemptCount: 1, errorCode: "provider_unset" }],
    }],
  }],
  imports: [],
};

// TEST-UG-MEMBER-OPERATIONS-FIRST-PAGE-CI-FOLLOWUP-20260909: CI run 34385276623
// lost the first next-page assertion with only the retained DOM (first row and an
// enabled "Load next page" button) as evidence. The timeline below records every
// directory RPC (exact cursor arguments, settlement time and outcome), every
// workspace load and every notice, so a future failure names its boundary
// (RPC never issued, RPC rejected and caught, RPC resolved but the appended page
// never rendered) instead of leaving it to inference. It changes no timeout.
function pagingTimeline(rpcOverride) {
  const origin = performance.now();
  const at = () => Math.round((performance.now() - origin) * 10) / 10;
  const timeline = { rpc: [], notices: [], marks: {} };
  const rpc = async (name, args) => {
    const entry = { name, calledAt: at(), settledAt: null, outcome: "pending" };
    if (name === "get_member_operations_directory") {
      entry.cursor = { p_query: args?.p_query ?? null, p_after_name: args?.p_after_name ?? null, p_after_id: args?.p_after_id ?? null, p_limit: args?.p_limit ?? null };
    }
    timeline.rpc.push(entry);
    try {
      const result = await rpcOverride(name, args);
      entry.settledAt = at();
      entry.outcome = result?.error ? `error:${result.error.message}` : "resolved";
      return result;
    } catch (error) {
      entry.settledAt = at();
      entry.outcome = `rejected:${error?.message || error}`;
      throw error;
    }
  };
  const onNotice = vi.fn((message) => { timeline.notices.push({ message: String(message), at: at() }); });
  const mark = (label) => { timeline.marks[label] = at(); };
  const snapshot = () => ({
    ...timeline,
    now: at(),
    directoryRows: document.querySelectorAll(".member-operations-row").length,
    nextPageButton: Boolean(screen.queryByRole("button", { name: "Load next page" })),
    workspaceLoads: timeline.rpc.filter((entry) => entry.name === "get_member_operations_workspace").length,
    directoryCalls: timeline.rpc.filter((entry) => entry.name === "get_member_operations_directory"),
  });
  return { rpc, onNotice, mark, snapshot };
}

// Runs an unchanged Testing Library lookup; on failure it rethrows with the
// paging timeline attached so the retained CI log distinguishes the boundary.
async function findWithPagingDiagnostics(lookup, recorder, label) {
  try {
    return await lookup();
  } catch (error) {
    const diagnosis = recorder.snapshot();
    const detail = [
      `${label}: paging diagnostics`,
      `workspace loads: ${diagnosis.workspaceLoads}`,
      `directory RPC calls: ${JSON.stringify(diagnosis.directoryCalls)}`,
      `notices: ${JSON.stringify(diagnosis.notices)}`,
      `marks: ${JSON.stringify(diagnosis.marks)} now: ${diagnosis.now}ms`,
      `rendered directory rows: ${diagnosis.directoryRows}; Load next page button present: ${diagnosis.nextPageButton}`,
    ].join("\n");
    const wrapped = new Error(`${error.message}\n\n${detail}`);
    wrapped.cause = error;
    wrapped.pagingDiagnosis = diagnosis;
    throw wrapped;
  }
}

// BUG-UG-CI-MEMBER-OPERATIONS-TEST-READS-THE-EDITOR-BEFORE-IT-OPENS-20261125
// (#10015): since #9972 the directory row reads "Version 2" too, so a wait for
// that text is met before the member editor has opened, and the next read of
// an editor field fails by timing. Open the editor and wait for the opened
// editor itself (its Job title field); read the version inside it.
const EDITOR_EMPTY = "Select a worker to review or update the operational record.";
async function openEditor(name) {
  fireEvent.click(screen.getByRole("button", { name }));
  const editor = (await screen.findByLabelText("Job title")).closest("form");
  expect(within(editor).getByText("Selected worker")).toBeInTheDocument();
  return editor;
}

function rpcCalls(client, name) {
  return client.rpc.mock.calls.filter((call) => call[0] === name);
}

function renderOperations(overrides = {}, snapshot = workspace, rpcOverride = null, session = null, onNotice = vi.fn()) {
  const client = {
    rpc: vi.fn(rpcOverride || (async (name) => ({
      data: name === "get_member_operations_workspace" ? snapshot : { updated: true },
      error: null,
    }))),
  };
  const rendered = render(<MemberOperations actor={{ ...actor, ...overrides }} client={client} session={session} onNotice={onNotice} />);
  return { ...rendered, client, onNotice };
}

describe("member operations UI", () => {
  // A row names the roles its member holds by their titles.
  it.each([
    ["en", "Campaign chair, Committee"],
    ["es", "Presidencia de campaña, Comité"],
  ])("names each held role on the directory row (%s)", async (lang, titles) => {
    const snapshot = { ...workspace, directory: { items: [{ ...workspace.directory.items[0], roles: ["steward", "member", "vp"] }], nextCursor: null } };
    const client = { rpc: vi.fn().mockResolvedValue({ data: snapshot, error: null }) };
    render(<LanguageProvider lang={lang}><MemberOperations actor={actor} client={client} onNotice={vi.fn()} /></LanguageProvider>);
    expect(await screen.findByText(titles)).toHaveClass("member-operations-row__sub");
  });

  it("names the same roles, in the same order, on a searched row the server sent unfiltered", async () => {
    const searched = { items: [{ ...workspace.directory.items[0], roles: ["secretary", "steward", "vp"] }], nextCursor: null };
    renderOperations({}, workspace, async (name) => ({
      data: name === "get_member_operations_workspace" ? workspace : name === MEMBER_OPERATIONS_RPCS.directory ? searched : { updated: true },
      error: null,
    }));
    const search = await screen.findByRole("searchbox", { name: "Search workers" });
    fireEvent.change(search, { target: { value: "Avery" } });
    fireEvent.submit(search.closest("form"));
    expect(await screen.findByText("Campaign chair, Committee")).toHaveClass("member-operations-row__sub");
  });

  it.each([
    ["en", "Update selected", "Select at least one worker to update.", "Select Avery Brooks", "Update 1"],
    ["es", "Actualizar seleccionados", "Selecciona al menos un trabajador para actualizar.", "Seleccionar a Avery Brooks", "Actualizar 1"],
  ])("explains why the bulk update needs a member selection (%s)", async (lang, label, reason, selectMember, updateOne) => {
    const client = { rpc: vi.fn().mockResolvedValue({ data: workspace, error: null }) };
    render(<LanguageProvider lang={lang}><MemberOperations actor={actor} client={client} onNotice={vi.fn()} /></LanguageProvider>);

    const update = await screen.findByRole("button", { name: label });
    expect(update).toHaveAccessibleDescription(reason);
    expect(update.nextElementSibling).toBeVisible();
    expectRefusedEveryWay(update, reason, () => rpcCalls(client, MEMBER_OPERATIONS_RPCS.bulkUpdateProfiles).length > 0);

    const checkbox = screen.getByRole("checkbox", { name: selectMember });
    fireEvent.click(checkbox);
    expect(update).toHaveAccessibleName(updateOne);
    expect(update).not.toHaveAttribute("aria-disabled");
    expect(update).not.toHaveAccessibleDescription();

    fireEvent.click(checkbox);
    expect(update).toHaveAccessibleDescription(reason);
  });

  it.each([
    ["en", "Row 4, Hire date: Use a valid, unambiguous hire date or YYYY-MM-DD.", "Row 5, Email: No active worker matches this row.", "Row 6, Column: Details unavailable.", "Leave a hire date cell blank to keep the worker’s saved date."],
    ["es", "Fila 4, Fecha de contratación: Usa una fecha de contratación válida y sin ambigüedad o el formato YYYY-MM-DD.", "Fila 5, Correo: Ningún trabajador activo coincide con esta fila.", "Fila 6, Columna: Detalles no disponibles.", "Deja vacía la celda de fecha de contratación para conservar la fecha guardada del trabajador."],
  ])("explains blank hire dates and import errors without exposing column keys (%s)", async (lang, dateError, missingMember, unknownField, blankHint) => {
    const imports = [{
      id: "import-1", filename: "roster.csv", kind: "member", state: "failed", errorCount: 3,
      errors: [
        { rowNumber: 4, field: "hire_date", code: "ambiguous_or_invalid_date", message: "Use YYYY-MM-DD." },
        { rowNumber: 5, field: "email", code: "member_not_found", message: "No member account uses this email address yet." },
        { rowNumber: 6, field: "future_column", code: "future_error", message: "future_error_lookup_failed" },
      ],
    }];
    const client = { rpc: vi.fn().mockResolvedValue({ data: { ...workspace, imports }, error: null }) };
    const { container } = render(<LanguageProvider lang={lang}><MemberOperations actor={actor} client={client} onNotice={vi.fn()} /></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: t(lang, "memberOperations.tab.imports") }));
    expect(await screen.findByText(dateError)).toBeVisible();
    expect(screen.getByText((content) => content.endsWith(blankHint))).toBeVisible();
    expect(screen.getByText(missingMember)).toBeVisible();
    expect(screen.getByText(unknownField)).toBeVisible();
    expect(container.textContent).not.toMatch(/hire_date|future_column|future_error_lookup_failed/);
  });

  it.each([
    ["en", "Discarded", "Row 2, Worker ID: Enter the full worker ID in five groups separated by hyphens (8-4-4-4-12 characters).", "Enter en for English or es for Spanish.", "Use no more than 4000 characters."],
    ["es", "Descartado", "Fila 2, ID de trabajador: Escribe el ID completo del trabajador en cinco grupos separados por guiones (8-4-4-4-12 caracteres).", "Escribe en para inglés o es para español.", "Usa como máximo 4000 caracteres."],
  ])("names a discarded import and explains a malformed member ID in %s", async (lang, discarded, invalidMemberId, languageError, lengthError) => {
    const imports = [{
      id: "discarded-batch", filename: "old-roster.csv", kind: "member", state: "discarded", validCount: 0, errorCount: 0, errors: [],
    }, {
      id: "failed-batch", filename: "new-roster.csv", kind: "member", state: "failed", validCount: 0, errorCount: 3,
      errors: [
        { rowNumber: 2, field: "member_id", code: "invalid_uuid", message: "Worker ID must be a UUID" },
        { rowNumber: 3, field: "preferred_language", code: "invalid_language", message: "Preferred language must be en or es" },
        { rowNumber: 4, field: "administrative_notes", code: "too_long", message: "Administrative notes are limited to 4,000 characters" },
      ],
    }];
    const client = { rpc: vi.fn().mockResolvedValue({ data: { ...workspace, imports }, error: null }) };
    render(<LanguageProvider lang={lang}><MemberOperations actor={actor} client={client} /></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: t(lang, "memberOperations.tab.imports") }));
    const discardedCard = within((await screen.findByRole("heading", { name: "old-roster.csv" })).closest("article"));
    expect(discardedCard.getByText(discarded)).toBeVisible();
    expect(discardedCard.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.getByText(invalidMemberId)).toBeVisible();
    expect(screen.getByText(text => text.endsWith(languageError))).toBeVisible();
    expect(screen.getByText(text => text.endsWith(lengthError))).toBeVisible();
    expect(screen.queryByText("Worker ID must be a UUID")).not.toBeInTheDocument();
  });

  it.each([
    ["en", "Unavailable", "Paused"],
    ["es", "No disponible", "En pausa"],
  ])("shows readable states on welcome and import history (%s)", async (lang, unavailable, paused) => {
    const [campaign] = workspace.campaigns;
    const [enrollment] = campaign.enrollments;
    const campaigns = [
      { ...campaign, state: "paused", enrollments: [{ ...enrollment, state: "future_enrollment", deliveries: [{ ...enrollment.deliveries[0], state: "future_delivery" }] }] },
      { ...campaign, id: "55555555-5555-4555-8555-555555555555", name: "Later campaign", state: "future_campaign", enrollments: [] },
    ];
    const imports = [{ id: "import-1", filename: "roster.csv", kind: "future_kind", state: "future_batch", validCount: 0, errorCount: 0, errors: [] }];
    const client = { rpc: vi.fn().mockResolvedValue({ data: { ...workspace, campaigns, imports }, error: null }) };
    const { container } = render(<LanguageProvider lang={lang}><MemberOperations actor={actor} client={client} onNotice={vi.fn()} /></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: t(lang, "memberOperations.tab.welcome") }));
    const [manage] = await screen.findAllByRole("button", { name: t(lang, "memberOperations.welcome.manage") });
    fireEvent.click(manage);
    expect(screen.getByText(paused, { selector: ".member-operations-status" })).toBeVisible();
    expect(screen.getAllByText(unavailable)).toHaveLength(3);
    expect(container).not.toHaveTextContent(/future_/);
    fireEvent.click(screen.getByRole("button", { name: t(lang, "memberOperations.tab.imports") }));
    expect(await screen.findByText("roster.csv")).toBeVisible();
    expect(screen.getByText(unavailable)).toBeVisible();
    expect(screen.getByText(new RegExp(`^${unavailable} ·`))).toBeVisible();
    expect(container).not.toHaveTextContent(/future_/);
  });

  it.each([
    ["en", "42501", "admin role and MFA required", "This change requires Admin access and two-step sign-in."],
    ["en", "42501", "mfa required", "Sign in and complete the second verification step to continue."],
    ["es", "42501", "MFA required", "Inicia sesión y completa el segundo paso de verificación para continuar."],
    ["es", "22023", "invalid welcome campaign", "Revisa los datos del formulario antes de guardar."],
  ])("explains a refused welcome campaign save without displaying its server reply (%s)", async (lang, code, raw, message) => {
    const client = { rpc: vi.fn(async (name) => name === "get_member_operations_workspace"
      ? { data: workspace, error: null } : { data: null, error: { code, message: raw } }) };
    const onNotice = vi.fn();
    render(<LanguageProvider lang={lang}><MemberOperations actor={actor} client={client} onNotice={onNotice} /></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: t(lang, "memberOperations.tab.welcome") }));
    const input = screen.getByLabelText(t(lang, "memberOperations.welcome.campaignName"));
    const form = within(input.closest("form"));
    fireEvent.change(input, { target: { value: "Draft welcome" } });
    fireEvent.click(screen.getByRole("button", { name: t(lang, "memberOperations.welcome.create") }));
    expect(await form.findByRole("alert")).toHaveTextContent(message);
    expect(form.queryByText(raw)).not.toBeInTheDocument();
    expect(onNotice).not.toHaveBeenCalled();
    expect(input).toHaveValue("Draft welcome");
  });

  it.each([
    ["en", "Enter a campaign name.", "Enter at least 2 characters to search."],
    ["es", "Ingresa un nombre para la campaña.", "Ingresa al menos 2 caracteres para buscar."],
  ])("explains why welcome campaign creation and member search are held (%s)", async (lang, nameReason, searchReason) => {
    const client = { rpc: vi.fn(async (name) => ({
      data: name === "get_member_operations_workspace" ? workspace : { items: [] },
      error: null,
    })) };
    render(<LanguageProvider lang={lang}><MemberOperations actor={actor} client={client} onNotice={vi.fn()} /></LanguageProvider>);
    const copy = (key) => t(lang, `memberOperations.welcome.${key}`);
    fireEvent.click(await screen.findByRole("button", { name: t(lang, "memberOperations.tab.welcome") }));

    const name = screen.getByLabelText(copy("campaignName"));
    const create = screen.getByRole("button", { name: copy("create") });
    fireEvent.change(name, { target: { value: "   " } });
    expect(create).toHaveAccessibleDescription(nameReason);
    expect(create.nextElementSibling).toBeVisible();
    expectRefusedEveryWay(create, nameReason, () => rpcCalls(client, "save_welcome_campaign").length > 0);
    fireEvent.change(name, { target: { value: "New chapter welcome" } });
    expect(create).not.toHaveAttribute("aria-disabled");
    expect(create).not.toHaveAccessibleDescription();

    fireEvent.click(screen.getByRole("button", { name: copy("manage") }));
    const query = screen.getByRole("searchbox", { name: copy("findMember") });
    const search = screen.getByRole("button", { name: copy("searchMembers") });
    const searches = () => rpcCalls(client, "get_member_operations_directory");
    const previousSearchCount = searches().length;
    fireEvent.change(query, { target: { value: " A " } });
    expect(search).toHaveAccessibleDescription(searchReason);
    expect(search.nextElementSibling).toBeVisible();
    expectRefusedEveryWay(search, searchReason, () => searches().length > previousSearchCount);
    fireEvent.change(query, { target: { value: " AB " } });
    expect(search).not.toHaveAttribute("aria-disabled");
    expect(search).not.toHaveAccessibleDescription();
    fireEvent.click(search);
    await waitFor(() => expect(searches().slice(previousSearchCount)).toEqual([
      ["get_member_operations_directory", expect.objectContaining({ p_query: "AB" })],
    ]));
  });

  it.each([
    ["en", "Welcome", "Manage campaign", "Enroll", "Enroll worker", "Activate this campaign to enroll workers.", "Choose a worker to enroll.", "Archived campaigns cannot enroll workers."],
    ["es", "Bienvenida", "Administrar campaña", "Inscribir", "Inscribir trabajador", "Activa esta campaña para inscribir a trabajadores.", "Elige a un trabajador para inscribirlo.", "Las campañas archivadas no pueden inscribir a trabajadores."],
  ])("explains blocked welcome enrollment in %s", async (lang, tab, manage, enroll, memberLabel, inactive, missing, archivedReason) => {
    const active = workspace.campaigns[0];
    const archived = { ...active, id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", name: "Earlier campaign", state: "archived" };
    const firstMember = workspace.directory.items[0];
    const selectedMember = { ...firstMember, userId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", fullName: "Jordan Lee" };
    const snapshot = { ...workspace, campaigns: [archived, { ...active, state: "draft" }], directory: { ...workspace.directory, items: [firstMember, selectedMember] } };
    const client = { rpc: vi.fn(async (name) => ({
      data: name === "get_member_operations_workspace" ? snapshot : { updated: true },
      error: null,
    })) };
    const writes = () => rpcCalls(client, MEMBER_OPERATIONS_RPCS.enrollWelcome);
    render(<LanguageProvider lang={lang}><MemberOperations actor={actor} client={client} onNotice={vi.fn()} /></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: tab, exact: true }));
    const archivedCard = within((await screen.findByRole("heading", { name: archived.name })).closest("article"));
    fireEvent.click(archivedCard.getByRole("button", { name: manage }));
    fireEvent.change(archivedCard.getByLabelText(memberLabel), { target: { value: selectedMember.userId } });
    const archivedEnroll = archivedCard.getByRole("button", { name: enroll, exact: true });
    expect(archivedEnroll).toHaveAccessibleDescription(archivedReason);
    expectRefusedEveryWay(archivedEnroll, archivedReason, () => writes().length > 0);

    const draftCard = within(screen.getByRole("heading", { name: active.name }).closest("article"));
    fireEvent.click(draftCard.getByRole("button", { name: manage }));
    const button = draftCard.getByRole("button", { name: enroll, exact: true });
    fireEvent.change(draftCard.getByLabelText(memberLabel), { target: { value: selectedMember.userId } });
    expect(button).toHaveAccessibleDescription(inactive);
    expect(button.nextElementSibling).toBeVisible();
    expectRefusedEveryWay(button, inactive, () => writes().length > 0);

    snapshot.campaigns = [archived, active];
    fireEvent.click(draftCard.getByRole("button", { name: lang === "es" ? "Activar campaña" : "Activate campaign", exact: true }));
    await waitFor(() => expect(button).not.toHaveAttribute("aria-disabled"));
    fireEvent.change(draftCard.getByLabelText(memberLabel), { target: { value: "" } });
    expect(button).toHaveAccessibleDescription(missing);
    expectRefusedEveryWay(button, missing, () => writes().length > 0);
    fireEvent.change(draftCard.getByLabelText(memberLabel), { target: { value: selectedMember.userId } });
    fireEvent.click(button);
    await waitFor(() => expect(writes()).toEqual([[MEMBER_OPERATIONS_RPCS.enrollWelcome, {
      p_campaign_id: active.id,
      p_member_user_id: selectedMember.userId,
      p_idempotency_key: expect.any(String),
    }]]));
  });

  beforeEach(() => {
    vi.stubGlobal("confirm", vi.fn(() => true));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });
  it("keeps the entire surface behind the explicit Admin plus MFA boundary", async () => {
    const { client } = renderOperations({ mfaSatisfied: false });
    expect(await screen.findByText("Complete two-step sign-in to open protected worker records.")).toBeInTheDocument();
    expect(client.rpc).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Welcome" })).not.toBeInTheDocument();
  });


  it.each([
    ["en", "1 attempt · The mailbox was unavailable", "0 attempts · The worker unsubscribed", "2 attempts"],
    ["es", "1 intento · El buzón no estaba disponible", "0 intentos · El trabajador canceló la suscripción", "2 intentos"],
  ])("explains welcome delivery history without printing codes (%s)", async (lang, unavailable, unsubscribed, other) => {
    const [campaign] = workspace.campaigns;
    const [enrollment] = campaign.enrollments;
    const [delivery] = enrollment.deliveries;
    const deliveries = [
      { ...delivery, errorCode: "mailbox_unavailable" },
      { ...delivery, id: "delivery-2", state: "suppressed", attemptCount: 0, errorCode: "recipient_unsubscribed" },
      { ...delivery, id: "delivery-3", attemptCount: 2, errorCode: "future_delivery_code" },
    ];
    const campaigns = [{ ...campaign, enrollments: [{ ...enrollment, deliveries }] }];
    const client = { rpc: vi.fn().mockResolvedValue({ data: { ...workspace, campaigns }, error: null }) };
    render(<LanguageProvider lang={lang}><MemberOperations actor={actor} client={client} onNotice={vi.fn()} /></LanguageProvider>);
    const copy = (key) => t(lang, `memberOperations.welcome.${key}`);
    fireEvent.click(await screen.findByRole("button", { name: t(lang, "memberOperations.tab.welcome") }));
    fireEvent.click(screen.getByRole("button", { name: copy("manage") }));
    const history = await screen.findByRole("list", { name: t(lang, "memberOperations.welcome.deliveryHistory", { name: enrollment.memberName }) });
    expect(within(history).getByText(unavailable)).toBeVisible();
    expect(within(history).getByText(unsubscribed)).toBeVisible();
    expect(within(history).getByText(other)).toBeVisible();
    expect(history.textContent).not.toMatch(/mailbox_unavailable|recipient_unsubscribed|future_delivery_code/);
  });

  it("operates campaign lifecycle, enrollment state, and bounded outbox history", async () => {
    vi.stubGlobal("crypto", { randomUUID: () => "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" });
    const { client } = renderOperations();
    await screen.findByRole("heading", { name: "Worker directory" });
    fireEvent.click(screen.getByRole("button", { name: "Welcome" }));
    expect(screen.getByText(/Sending email is optional; it is currently not set up/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Manage campaign" }));
    expect(within(screen.getByRole("list", { name: "Delivery history for Avery Brooks" })).getByText("1 attempt")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Pause campaign" }));
    await waitFor(() => expect(client.rpc).toHaveBeenCalledWith("save_welcome_campaign", expect.objectContaining({
      p_campaign_id: workspace.campaigns[0].id,
      p_name: "First week",
      p_state: "paused",
      p_idempotency_key: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    })));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(client.rpc).toHaveBeenCalledWith("transition_member_welcome_enrollment", expect.objectContaining({
      p_enrollment_id: workspace.campaigns[0].enrollments[0].id,
      p_state: "cancelled",
    })));
  });

  it("explains incomplete CSV mappings and prevents staging them", async () => {
    const { container } = renderOperations();
    await screen.findByRole("heading", { name: "Worker directory" });
    fireEvent.click(screen.getByRole("button", { name: "Imports" }));
    const input = container.querySelector('input[type="file"]');
    const file = new File(["department,location\nNursing,Boston"], "members.csv", { type: "text/csv" });
    Object.defineProperty(file, "text", { value: vi.fn().mockResolvedValue("department,location\nNursing,Boston") });
    fireEvent.change(input, { target: { files: [file] } });
    expect(await screen.findByText("Map a column to Worker ID or Email so existing workers can be found.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Upload 1 row for checking" })).toBeDisabled();
  });

  it("refuses an over-wide CSV before any member data can be staged", async () => {
    const { container, client } = renderOperations();
    await screen.findByRole("heading", { name: "Worker directory" });
    fireEvent.click(screen.getByRole("button", { name: "Imports" }));
    const source = "email,department\nmember@example.test,Finance,Payroll";
    const file = new File([source], "members.csv", { type: "text/csv" });
    Object.defineProperty(file, "text", { value: vi.fn().mockResolvedValue(source) });
    fireEvent.change(container.querySelector('input[type="file"]'), { target: { files: [file] } });
    expect(await screen.findByText("Every CSV column needs a header. Name the column or remove the extra field, then choose the file again.")).toBeInTheDocument();
    const stage = screen.getByRole("button", { name: "Upload rows for checking" });
    expect(stage).toBeDisabled();
    fireEvent.click(stage);
    expect(client.rpc.mock.calls.some(([name]) => name === "stage_member_operations_import")).toBe(false);
  });

  it("searches, pages, edits, cancels, and bulk-updates member records", async () => {
    vi.stubGlobal("crypto", { randomUUID: () => "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" });
    const paged = {
      ...workspace,
      directory: { ...workspace.directory, nextCursor: { name: "Avery Brooks", id: workspace.directory.items[0].userId } },
    };
    const second = { ...workspace.directory.items[0], userId: "88888888-8888-4888-8888-888888888888", fullName: "Jordan Lee", version: 0 };
    const recorder = pagingTimeline(async (name, args) => {
      if (name === "get_member_operations_workspace") return { data: paged, error: null };
      if (name === "get_member_operations_directory") return { data: args.p_after_id ? { items: [second], nextCursor: null } : workspace.directory, error: null };
      if (name === "get_member_operational_profile") return { data: { ...workspace.directory.items[0], profile: { department: "Nursing", preferredLanguage: "en", administrativeNotes: "Initial" } }, error: null };
      return { data: { updated: true }, error: null };
    });
    const { client } = renderOperations({}, paged, recorder.rpc, null, recorder.onNotice);
    await screen.findByRole("heading", { name: "Worker directory" });
    recorder.mark("heading-visible");
    fireEvent.click(screen.getByRole("button", { name: "Load next page" }));
    recorder.mark("next-page-clicked");
    // Unchanged lookup and 1000 ms budget; only the failure message gains the timeline.
    expect(await findWithPagingDiagnostics(() => screen.findByText("Jordan Lee"), recorder, "first next page")).toBeInTheDocument();
    const nextPageCall = recorder.snapshot().directoryCalls.at(-1);
    expect(nextPageCall.cursor).toEqual({ p_query: null, p_after_name: "Avery Brooks", p_after_id: workspace.directory.items[0].userId, p_limit: 25 });
    expect(nextPageCall.outcome).toBe("resolved");
    expect(recorder.snapshot().workspaceLoads).toBe(1);
    expect(recorder.onNotice).not.toHaveBeenCalled();

    const search = screen.getByPlaceholderText("Search by worker name");
    fireEvent.change(search, { target: { value: "A" } });
    expect(screen.getByRole("button", { name: "Search" })).toHaveAttribute("aria-disabled", "true");
    fireEvent.change(search, { target: { value: "Avery" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    await waitFor(() => expect(client.rpc).toHaveBeenCalledWith("get_member_operations_directory", expect.objectContaining({ p_query: "Avery" })));

    const editor = await openEditor(/Avery Brooks/);
    expect(within(editor).getByText("Version 2")).toBeInTheDocument();
    expect(within(editor).getByLabelText("Job title")).toHaveAttribute("maxlength", "160");
    expect(screen.getByLabelText("Department")).toHaveAttribute("maxlength", "160");
    expect(screen.getByLabelText("Participation classification")).toHaveAttribute("maxlength", "120");
    fireEvent.change(screen.getByLabelText("Worker number"), { target: { value: "M-42" } });
    fireEvent.change(screen.getByLabelText("Job title"), { target: { value: "Nurse" } });
    fireEvent.change(screen.getByLabelText("Department"), { target: { value: "Care" } });
    fireEvent.change(screen.getByLabelText("Work location"), { target: { value: "Boston" } });
    fireEvent.change(screen.getByLabelText("Hire date"), { target: { value: "2024-01-02" } });
    fireEvent.change(screen.getByLabelText("Participation classification"), { target: { value: "Active" } });
    fireEvent.change(screen.getByLabelText("Preferred language"), { target: { value: "es" } });
    fireEvent.change(screen.getByLabelText("Administrative notes"), { target: { value: "Updated" } });
    fireEvent.click(screen.getByRole("button", { name: "Save worker record" }));
    await waitFor(() => expect(client.rpc).toHaveBeenCalledWith("save_member_operational_profile", expect.objectContaining({
      p_member_user_id: workspace.directory.items[0].userId,
      p_expected_version: 2,
      p_fields: expect.objectContaining({ memberNumber: "M-42", preferredLanguage: "es", administrativeNotes: "Updated" }),
    })));

    // A saved record closes the editor; wait for that before opening it again,
    // so the next wait cannot be met by the editor that is about to close.
    expect(await screen.findByText(EDITOR_EMPTY)).toBeInTheDocument();
    const reopened = await openEditor(/Avery Brooks/);
    expect(within(reopened).getByText("Version 2")).toBeInTheDocument();
    fireEvent.click(within(reopened).getByRole("button", { name: "Cancel" }));
    expect(screen.getByText(EDITOR_EMPTY)).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("Select Avery Brooks"));
    const bulk = screen.getByText("Bulk update selected workers").closest("form");
    fireEvent.change(within(bulk).getByLabelText("Field"), { target: { value: "workLocation" } });
    fireEvent.change(within(bulk).getByLabelText("New value"), { target: { value: "Cambridge" } });
    fireEvent.click(within(bulk).getByRole("button", { name: "Update 1" }));
    await waitFor(() => expect(client.rpc).toHaveBeenCalledWith("bulk_update_member_operational_profiles", expect.objectContaining({
      p_member_user_ids: [workspace.directory.items[0].userId], p_field: "workLocation", p_value: "Cambridge",
    })));
    fireEvent.change(within(bulk).getByLabelText("Field"), { target: { value: "preferredLanguage" } });
    expect(within(bulk).getByLabelText("New value").tagName).toBe("SELECT");
    expect(within(bulk).getByRole("option", { name: "English" })).toHaveValue("en");
  });

  it.each([
    ["en", "Search workers", "Search", "Enter at least 2 characters to search."],
    ["es", "Buscar trabajadores", "Buscar", "Ingresa al menos 2 caracteres para buscar."],
  ])("explains the directory search minimum beside Search (%s)", async (lang, label, action, reason) => {
    const client = { rpc: vi.fn(async (name) => ({
      data: name === "get_member_operations_workspace" ? workspace : workspace.directory,
      error: null,
    })) };
    render(<LanguageProvider lang={lang}><MemberOperations actor={actor} client={client} onNotice={vi.fn()} /></LanguageProvider>);

    const input = await screen.findByRole("searchbox", { name: label });
    const button = within(input.closest("form")).getByRole("button", { name: action });
    const searches = () => rpcCalls(client, "get_member_operations_directory");
    expect(button).not.toHaveAttribute("aria-disabled");
    expect(button).not.toHaveAccessibleDescription();

    fireEvent.change(input, { target: { value: " A " } });
    expect(button).toHaveAccessibleDescription(reason);
    expect(button.nextElementSibling).toBeVisible();
    expectRefusedEveryWay(button, reason, () => searches().length > 0);

    fireEvent.change(input, { target: { value: " Av " } });
    expect(button).not.toHaveAttribute("aria-disabled");
    expect(button).not.toHaveAccessibleDescription();
    fireEvent.click(button);
    await waitFor(() => expect(searches()[0]).toEqual([
      "get_member_operations_directory", expect.objectContaining({ p_query: "Av" }),
    ]));

    fireEvent.change(input, { target: { value: "" } });
    fireEvent.click(button);
    await waitFor(() => expect(searches()[1]).toEqual([
      "get_member_operations_directory", expect.objectContaining({ p_query: null }),
    ]));
  });

  it("names the next-page boundary when the directory RPC is rejected and caught", async () => {
    const paged = {
      ...workspace,
      directory: { ...workspace.directory, nextCursor: { name: "Avery Brooks", id: workspace.directory.items[0].userId } },
    };
    const recorder = pagingTimeline(async (name) => {
      if (name === "get_member_operations_workspace") return { data: paged, error: null };
      if (name === "get_member_operations_directory") return { data: null, error: new Error("Directory offline") };
      return { data: { updated: true }, error: null };
    });
    renderOperations({}, paged, recorder.rpc, null, recorder.onNotice);
    await screen.findByRole("heading", { name: "Worker directory" });
    fireEvent.click(screen.getByRole("button", { name: "Load next page" }));
    await waitFor(() => expect(recorder.onNotice).toHaveBeenCalledWith("The next worker page could not be loaded."));
    expect(document.querySelectorAll(".member-operations-directory .member-operations-row")).toHaveLength(1);
    // The detail pane is the side column that stays in view.
    expect(document.querySelector(".member-operations-directory")).toHaveAttribute("data-sticky-side-layout");
    expect(document.querySelector(".member-operations-directory > .member-operations-editor")).toHaveClass("sticky-side-column");
    expect(screen.getByRole("button", { name: "Load next page" })).toBeInTheDocument();
    // The lookup runs on the suite's normal asynchronous budget, not a 50ms window, so a
    // second directory row appended a few hundred milliseconds after the notice still fails.
    const failure = await findWithPagingDiagnostics(() => screen.findByText("Jordan Lee"), recorder, "rejected next page").catch((error) => error);
    expect(failure).toBeInstanceOf(Error);
    expect(failure.cause).toBeDefined();
    expect(failure.message).toContain("Unable to find an element with the text: Jordan Lee");
    // Only the serialised timeline values are asserted here; the helper's prose labels are
    // free to change, and the rows and the retry button are read from the DOM instead.
    expect(failure.message).toContain('"outcome":"error:Directory offline"');
    expect(failure.message).toContain('"p_after_name":"Avery Brooks"');
    expect(failure.message).toContain('"message":"The next worker page could not be loaded."');
    expect(failure.pagingDiagnosis.workspaceLoads).toBe(1);
    expect(screen.queryByText("Jordan Lee")).toBeNull();
    expect(document.querySelectorAll(".member-operations-directory .member-operations-row")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Load next page" })).toBeInTheDocument();
  });

  it("names the next-page boundary when the directory RPC never settles", async () => {
    const paged = {
      ...workspace,
      directory: { ...workspace.directory, nextCursor: { name: "Avery Brooks", id: workspace.directory.items[0].userId } },
    };
    let release;
    const pending = new Promise((resolve) => { release = resolve; });
    const recorder = pagingTimeline(async (name) => {
      if (name === "get_member_operations_workspace") return { data: paged, error: null };
      if (name === "get_member_operations_directory") return pending;
      return { data: { updated: true }, error: null };
    });
    renderOperations({}, paged, recorder.rpc, null, recorder.onNotice);
    await screen.findByRole("heading", { name: "Worker directory" });
    fireEvent.click(screen.getByRole("button", { name: "Load next page" }));
    const failure = await findWithPagingDiagnostics(() => screen.findByText("Jordan Lee", {}, { timeout: 50 }), recorder, "pending next page").catch((error) => error);
    expect(failure.message).toContain('"outcome":"pending"');
    expect(failure.message).toContain('"settledAt":null');
    expect(failure.message).toContain("notices: []");
    expect(recorder.onNotice).not.toHaveBeenCalled();
    release({ data: { items: [{ ...workspace.directory.items[0], userId: "88888888-8888-4888-8888-888888888888", fullName: "Jordan Lee", version: 0 }], nextCursor: null }, error: null });
    expect(await screen.findByText("Jordan Lee")).toBeInTheDocument();
    expect(recorder.snapshot().directoryCalls.at(-1).outcome).toBe("resolved");
    expect(recorder.snapshot().directoryRows).toBe(2);
    expect(recorder.snapshot().nextPageButton).toBe(false);
  });

  it("reports directory search, profile, and pagination failures without losing the workspace", async () => {
    const paged = {
      ...workspace,
      directory: { ...workspace.directory, nextCursor: { name: "Avery Brooks", id: workspace.directory.items[0].userId } },
    };
    const { onNotice } = renderOperations({}, paged, async (name) => {
      if (name === "get_member_operations_workspace") return { data: paged, error: null };
      if (name === "get_member_operations_directory") return { data: null, error: new Error("Directory offline") };
      if (name === "get_member_operational_profile") return { data: null, error: new Error("Profile offline") };
      return { data: { updated: true }, error: null };
    });
    await screen.findByRole("heading", { name: "Worker directory" });
    fireEvent.change(screen.getByPlaceholderText("Search by worker name"), { target: { value: "Avery" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith("Worker search could not be completed."));
    onNotice.mockClear();
    fireEvent.click(screen.getByRole("button", { name: /Avery Brooks/ }));
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith("The worker record could not be loaded."));
    onNotice.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Load next page" }));
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith("The next worker page could not be loaded."));
    expect(screen.getByRole("heading", { name: "Worker directory" })).toBeInTheDocument();
  });

  it("creates and manages campaign steps, enrollments, queue state, and lifecycle actions", async () => {
    vi.stubGlobal("crypto", { randomUUID: () => "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" });
    const expanded = {
      ...workspace,
      deliveryConfigured: true,
      campaigns: [
        { ...workspace.campaigns[0], enrollments: [
          ...workspace.campaigns[0].enrollments,
          { ...workspace.campaigns[0].enrollments[0], id: "99999999-9999-4999-8999-999999999999", memberName: "Jordan Lee", state: "paused", deliveries: [] },
        ] },
        { ...workspace.campaigns[0], id: "aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa", name: "Second week", state: "paused", steps: [], enrollments: [] },
      ],
    };
    const { client } = renderOperations({}, expanded);
    await screen.findByRole("heading", { name: "Worker directory" });
    fireEvent.click(screen.getByRole("button", { name: "Welcome" }));
    expect(screen.getByText(/Sending email is optional; it is currently configured/i)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Campaign name"), { target: { value: "New member sequence" } });
    fireEvent.change(screen.getByLabelText("State"), { target: { value: "active" } });
    fireEvent.click(screen.getByRole("button", { name: "Create campaign" }));
    await waitFor(() => expect(client.rpc).toHaveBeenCalledWith("save_welcome_campaign", expect.objectContaining({ p_campaign_id: null, p_name: "New member sequence", p_state: "active" })));
    fireEvent.click(screen.getByRole("button", { name: "Queue due messages" }));
    await waitFor(() => expect(client.rpc).toHaveBeenCalledWith("queue_due_welcome_messages", expect.any(Object)));

    fireEvent.click(screen.getAllByRole("button", { name: "Manage campaign" })[0]);
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(screen.getByLabelText("Subject")).toHaveValue("Welcome");
    fireEvent.change(screen.getByLabelText("Subject"), { target: { value: "Updated welcome" } });
    fireEvent.click(screen.getByRole("button", { name: "Save step" }));
    await waitFor(() => expect(client.rpc).toHaveBeenCalledWith("save_welcome_campaign_step", expect.objectContaining({
      p_step_id: workspace.campaigns[0].steps[0].id,
      p_subject: "Updated welcome",
      p_active: true,
    })));
    fireEvent.click(screen.getByRole("button", { name: "Deactivate" }));
    await waitFor(() => expect(client.rpc).toHaveBeenCalledWith("save_welcome_campaign_step", expect.objectContaining({
      p_step_id: workspace.campaigns[0].steps[0].id,
      p_active: false,
    })));
    fireEvent.change(screen.getByLabelText("Position"), { target: { value: "3" } });
    fireEvent.change(screen.getByLabelText("Delay in days"), { target: { value: "14" } });
    fireEvent.change(screen.getByLabelText("Language"), { target: { value: "es" } });
    fireEvent.change(screen.getByLabelText("Subject"), { target: { value: "Follow up" } });
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "How is everything going?" } });
    fireEvent.click(screen.getByRole("button", { name: "Add step" }));
    await waitFor(() => expect(client.rpc).toHaveBeenCalledWith("save_welcome_campaign_step", expect.objectContaining({ p_position: 3, p_delay_days: 14, p_locale: "es" })));
    fireEvent.change(screen.getByLabelText("Enroll worker"), { target: { value: workspace.directory.items[0].userId } });
    fireEvent.click(screen.getByRole("button", { name: "Enroll" }));
    await waitFor(() => expect(client.rpc).toHaveBeenCalledWith("enroll_member_in_welcome_campaign", expect.objectContaining({ p_member_user_id: workspace.directory.items[0].userId })));
    fireEvent.click(screen.getByRole("button", { name: "Resume" }));
    await waitFor(() => expect(client.rpc).toHaveBeenCalledWith("transition_member_welcome_enrollment", expect.objectContaining({ p_state: "active" })));
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    await waitFor(() => expect(client.rpc).toHaveBeenCalledWith("transition_member_welcome_enrollment", expect.objectContaining({ p_state: "paused" })));
    fireEvent.click(screen.getAllByRole("button", { name: "Activate campaign" })[0]);
    await waitFor(() => expect(client.rpc).toHaveBeenCalledWith("save_welcome_campaign", expect.objectContaining({ p_state: "active" })));
    fireEvent.click(screen.getAllByRole("button", { name: "Archive campaign" })[0]);
    await waitFor(() => expect(client.rpc).toHaveBeenCalledWith("save_welcome_campaign", expect.objectContaining({ p_state: "archived" })));
  });

  it("stages valid CSV data and operates every import batch state", async () => {
    vi.stubGlobal("crypto", { randomUUID: () => "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" });
    const imports = [
      { id: "batch-uploaded", kind: "member", state: "uploaded", filename: "uploaded.csv", validCount: 0, errorCount: 0, errors: [] },
      { id: "batch-validated", kind: "member", state: "validated", filename: "validated.csv", validCount: 1, errorCount: 0, errors: [] },
      { id: "batch-failed", kind: "grievance", state: "failed", filename: "failed.csv", validCount: 0, errorCount: 1, errors: [{ rowNumber: 2, field: "email", code: "member_not_found", message: "Member was not found" }] },
      { id: "batch-committed", kind: "member", state: "committed", filename: "committed.csv", validCount: 1, errorCount: 0, errors: [] },
    ];
    const { container, client } = renderOperations({}, { ...workspace, imports }, async (name) => ({
      data: name === MEMBER_OPERATIONS_RPCS.workspace ? { ...workspace, imports }
        : name === MEMBER_OPERATIONS_RPCS.stageImport ? { id: "batch-new", state: "uploaded" }
        : name === MEMBER_OPERATIONS_RPCS.commitImport ? { state: "committed" } : { updated: true },
      error: null,
    }));
    await screen.findByRole("heading", { name: "Worker directory" });
    fireEvent.click(screen.getByRole("button", { name: "Imports" }));
    const input = container.querySelector('input[type="file"]');
    const file = new File(["email,department\navery@example.test,Nursing"], "members.csv", { type: "text/csv" });
    Object.defineProperty(file, "text", { value: vi.fn().mockResolvedValue("email,department\navery@example.test,Nursing") });
    fireEvent.change(input, { target: { files: [file] } });
    expect(await screen.findByText("1 row ready to upload and check.")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("department"), { target: { value: "work_location" } });
    fireEvent.click(screen.getByRole("button", { name: "Upload 1 row for checking" }));
    await waitFor(() => expect(client.rpc).toHaveBeenCalledWith("stage_member_operations_import", expect.objectContaining({
      p_kind: "member", p_filename: "members.csv", p_rows: [{ email: "avery@example.test", work_location: "Nursing" }],
    })));
    fireEvent.click(screen.getAllByRole("button", { name: "Validate" })[0]);
    await waitFor(() => expect(client.rpc).toHaveBeenCalledWith("validate_member_operations_import", expect.objectContaining({ p_batch_id: "batch-uploaded" })));
    await waitFor(() => expect(screen.getByRole("button", { name: "Commit all rows" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Commit all rows" }));
    await waitFor(() => expect(client.rpc).toHaveBeenCalledWith("commit_member_operations_import", expect.objectContaining({ p_batch_id: "batch-validated" })));
    const discard = screen.getAllByRole("button", { name: "Archive" })[0];
    await waitFor(() => expect(discard).toBeEnabled());
    window.confirm.mockReturnValueOnce(false);
    fireEvent.click(discard);
    expect(window.confirm).toHaveBeenCalledWith(t("en", "memberOperations.imports.archiveConfirm", { filename: "uploaded.csv" }));
    expect(client.rpc.mock.calls.map(([name]) => name)).not.toContain("archive_member_operations_import");
    fireEvent.click(discard);
    await waitFor(() => {
      expect(client.rpc).toHaveBeenCalledWith("archive_member_operations_import", expect.objectContaining({ p_batch_id: "batch-uploaded" }));
    });
    expect(screen.getByText(/Row 2, Email: No active worker matches this row/)).toBeInTheDocument();
  });

  it.each([["en", "Archive", "Archived imports", "Restore"], ["es", "Archivar", "Importaciones archivadas", "Restaurar"]])(
    "restores a staged batch for validation without importing its rows (%s)", async (lang, archive, archived, restore) => {
      const batch = { id: "import-1", filename: "roster.csv", kind: "member", state: "validated", validCount: 1, errorCount: 0, errors: [] };
      const archivedAt = "2026-12-03T18:10:00Z";
      let state = "validated";
      const client = { rpc: vi.fn(async (name) => {
        if (name === "get_member_operations_workspace") return { data: { ...workspace, imports: state === "archived" ? [] : [{ ...batch, state }] } };
        if (name === "archive_member_operations_import") { state = "archived"; return { data: { id: batch.id, state } }; }
        if (name === "list_archived_member_operations_imports") return { data: { items: state === "archived" ? [{ id: batch.id, filename: batch.filename, kind: batch.kind, rowCount: 1, archivedAt }] : [] } };
        if (name === "restore_member_operations_import") { state = "uploaded"; return { data: { id: batch.id, state } }; }
        throw new Error(`Unexpected RPC: ${name}`);
      }) };
      render(<LanguageProvider lang={lang}><MemberOperations actor={actor} client={client} /></LanguageProvider>);
      fireEvent.click(await screen.findByRole("button", { name: t(lang, "memberOperations.tab.imports") }));
      fireEvent.click(screen.getByRole("button", { name: archive }));
      await waitFor(() => expect(screen.queryByRole("heading", { name: batch.filename })).toBeNull());
      fireEvent.click(screen.getByRole("button", { name: archived }));
      const card = (await screen.findByRole("heading", { name: batch.filename })).closest("article");
      fireEvent.click(within(card).getByRole("button", { name: restore }));
      await waitFor(() => expect(client.rpc).toHaveBeenCalledWith("restore_member_operations_import", expect.objectContaining({
        p_batch_id: batch.id, p_expected_archived_at: archivedAt,
      })));
      await waitFor(() => expect(within(screen.getByRole("heading", { name: batch.filename }).closest("article"))
        .getByRole("button", { name: t(lang, "memberOperations.imports.validate") })).toBeVisible());
      expect(screen.queryByRole("button", { name: t(lang, "memberOperations.imports.commit") })).toBeNull();
      expect(client.rpc.mock.calls.map(([name]) => name)).not.toContain("commit_member_operations_import");
    },
  );

  // Ledger 1582: a restore whose answer is lost may still have run, so the
  // Imports list is read again then, and again on Back to imports.
  it("reads the Imports list again after a restore whose answer was lost, and on Back to imports (ledger 1582)", async () => {
    const batch = { id: "import-lost", filename: "lost.csv", kind: "member", validCount: 0, errorCount: 0, errors: [] };
    const archivedAt = "2026-12-03T18:10:00Z";
    let state = "archived";
    let workspaceReads = 0;
    const onNotice = vi.fn();
    const client = { rpc: vi.fn(async (name) => {
      if (name === "get_member_operations_workspace") {
        workspaceReads += 1;
        return { data: { ...workspace, imports: state === "archived" ? [] : [{ ...batch, state }] } };
      }
      if (name === "list_archived_member_operations_imports") {
        return { data: { items: state === "archived" ? [{ id: batch.id, filename: batch.filename, kind: batch.kind, rowCount: 1, archivedAt }] : [] } };
      }
      // The server restores the batch, but the answer never arrives.
      if (name === "restore_member_operations_import") { state = "uploaded"; throw new TypeError("Failed to fetch"); }
      throw new Error(`Unexpected RPC: ${name}`);
    }) };
    render(<MemberOperations actor={actor} client={client} onNotice={onNotice} />);
    const tr = (key) => t("en", `memberOperations.${key}`);
    fireEvent.click(await screen.findByRole("button", { name: tr("tab.imports") }));
    fireEvent.click(screen.getByRole("button", { name: tr("imports.archiveHeading") }));
    const card = (await screen.findByRole("heading", { name: batch.filename })).closest("article");
    const readsBefore = workspaceReads;
    fireEvent.click(within(card).getByRole("button", { name: tr("imports.restore") }));
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith(tr("imports.restoreUnconfirmed")));
    await waitFor(() => expect(workspaceReads).toBeGreaterThan(readsBefore));
    const readsAfterRestore = workspaceReads;
    fireEvent.click(screen.getByRole("button", { name: tr("imports.backToImports") }));
    await waitFor(() => expect(workspaceReads).toBeGreaterThan(readsAfterRestore));
    expect(await screen.findByRole("heading", { name: batch.filename })).toBeVisible();
    expect(within(screen.getByRole("heading", { name: batch.filename }).closest("article"))
      .getByRole("button", { name: tr("imports.validate") })).toBeVisible();
  });

  it("retries a failed archive read and recovers when another admin restores a batch first", async () => {
    const cursor = { id: "recent", archivedAt: "2026-12-03T16:00:00Z" };
    const recent = { ...cursor, filename: "recent.csv", kind: "member" };
    const older = { id: "older", archivedAt: "2026-12-02T16:00:00Z", filename: "older.csv", kind: "grievance" };
    let failRead = true;
    let olderPresent = true;
    const onNotice = vi.fn();
    const client = { rpc: vi.fn(async (name, args) => {
      if (name === "get_member_operations_workspace") return { data: workspace };
      if (name === "list_archived_member_operations_imports") {
        if (failRead) { failRead = false; return { error: { code: "PGRST202" } }; }
        return { data: args.p_before_id ? { items: olderPresent ? [older] : [] }
          : { items: [recent], nextCursor: olderPresent ? cursor : null } };
      }
      if (name === "restore_member_operations_import") {
        olderPresent = false;
        return { error: { code: "55000", message: "archived batch is unavailable or changed" } };
      }
      throw new Error(`Unexpected RPC: ${name}`);
    }) };
    render(<MemberOperations actor={actor} client={client} onNotice={onNotice} />);
    const tr = (key) => t("en", `memberOperations.${key}`);
    fireEvent.click(await screen.findByRole("button", { name: tr("tab.imports") }));
    fireEvent.click(screen.getByRole("button", { name: tr("imports.archiveHeading") }));
    expect(await screen.findByRole("alert")).toHaveTextContent(tr("imports.archiveLoadFailed"));
    fireEvent.click(screen.getByRole("button", { name: tr("state.tryAgain") }));
    fireEvent.click(await screen.findByRole("button", { name: tr("imports.loadOlder") }));
    expect(await screen.findByText(older.filename)).toBeVisible();
    expect(client.rpc).toHaveBeenCalledWith("list_archived_member_operations_imports", {
      p_before_archived_at: cursor.archivedAt, p_before_id: cursor.id,
    });
    fireEvent.click(screen.getByRole("button", { name: tr("imports.newestArchived") }));
    fireEvent.click(await screen.findByRole("button", { name: tr("imports.loadOlder") }));
    fireEvent.click(await screen.findByRole("button", { name: tr("imports.restore") }));
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith(tr("imports.restoreChanged")));
    expect(await screen.findByText(recent.filename)).toBeVisible();
    expect(screen.queryByText(older.filename)).toBeNull();
  });

  it.each(demoDocumentPracticeCases)("practices staging, validating and committing CSV in %s", async (lang, notice) => {
    const imports = [
      { id: "uploaded", kind: "member", state: "uploaded", filename: "uploaded.csv", validCount: 0, errorCount: 0, errors: [] },
      { id: "validated", kind: "grievance", state: "validated", filename: "validated.csv", validCount: 1, errorCount: 0, errors: [] },
    ];
    const client = { rpc: vi.fn(async () => ({ data: { ...workspace, imports }, error: null })) };
    const { container } = render(<LanguageProvider lang={lang}><EvidenceUploadPracticeContext.Provider value="visitor:admin">
      <MemberOperations actor={actor} client={client} />
    </EvidenceUploadPracticeContext.Provider></LanguageProvider>);
    const tr = (key, vars) => t(lang, `memberOperations.${key}`, vars);
    fireEvent.click(await screen.findByRole("button", { name: tr("tab.imports") }));
    const csv = "email,department\navery@example.test,Nursing";
    const file = new File([csv], "members.csv", { type: "text/csv" });
    Object.defineProperty(file, "text", { value: async () => csv });
    fireEvent.change(container.querySelector('input[type="file"]'), { target: { files: [file] } });
    const stage = await screen.findByRole("button", { name: tr("imports.stage.one", { count: 1 }) });
    fireEvent.click(stage);
    expect(await within(stage.closest("form")).findByText(notice)).toHaveAttribute("aria-live", "polite");
    for (const [filename, action] of [["uploaded.csv", "validate"], ["validated.csv", "commit"]]) {
      const batch = within(screen.getByRole("heading", { name: filename }).closest("article"));
      fireEvent.click(batch.getByRole("button", { name: tr(`imports.${action}`) }));
      expect(await batch.findByText(notice)).toHaveAttribute("aria-live", "polite");
    }
    expect(client.rpc.mock.calls.map(([name]) => name)).toEqual(["get_member_operations_workspace"]);
  });

  it.each([
    ["en", "Practice only. This import is still in the list."],
    ["es", "Solo para practicar. Esta importación sigue en la lista."],
  ])("keeps a demo import in the list when practicing Archive in %s", async (lang, notice) => {
    const batch = { id: "failed", kind: "member", state: "failed", filename: "roster.csv", validCount: 0, errorCount: 1, errors: [] };
    const client = { rpc: vi.fn(async () => ({ data: { ...workspace, imports: [batch] }, error: null })) };
    render(<LanguageProvider lang={lang}><EvidenceUploadPracticeContext.Provider value="visitor:admin">
      <MemberOperations actor={actor} client={client} />
    </EvidenceUploadPracticeContext.Provider></LanguageProvider>);
    const tr = (key) => t(lang, `memberOperations.${key}`);
    fireEvent.click(await screen.findByRole("button", { name: tr("tab.imports") }));
    const card = within(screen.getByRole("heading", { name: batch.filename }).closest("article"));
    fireEvent.click(card.getByRole("button", { name: tr("imports.archive") }));
    expect(client.rpc.mock.calls.map(([name]) => name)).toEqual(["get_member_operations_workspace"]);
    expect(window.confirm).not.toHaveBeenCalled();
    expect(card.getByText(tr("imports.batchState.failed"))).toBeVisible();
    expect(card.getByText(notice)).toHaveAttribute("aria-live", "polite");
  });

  it("reloads revalidation errors before reporting a rejected import commit", async () => {
    const validated = { id: "batch-revalidated", kind: "member", state: "validated", filename: "members.csv", validCount: 1, errorCount: 0, errors: [] };
    const rejected = { ...validated, state: "failed", validCount: 0, errorCount: 1, errors: [{ rowNumber: 2, field: "member_id", code: "member_not_found", message: "Member is no longer active" }] };
    let workspaceLoads = 0;
    const rpc = async (name) => {
      if (name === "get_member_operations_workspace") {
        workspaceLoads += 1;
        return { data: { ...workspace, imports: workspaceLoads === 1 ? [validated] : [rejected] }, error: null };
      }
      if (name === "commit_member_operations_import") {
        return { data: { state: "validated", committed: false, reason: "revalidation_failed" }, error: null };
      }
      return { data: { updated: true }, error: null };
    };
    const { client, onNotice } = renderOperations({}, { ...workspace, imports: [validated] }, rpc);
    await screen.findByRole("heading", { name: "Worker directory" });
    fireEvent.click(screen.getByRole("button", { name: "Imports" }));
    fireEvent.click(screen.getByRole("button", { name: "Commit all rows" }));
    await waitFor(() => expect(client.rpc).toHaveBeenCalledTimes(3));
    expect(await screen.findByText(/Row 2, Worker ID: No active worker matches this row/)).toBeInTheDocument();
    expect(onNotice).toHaveBeenCalledWith("Revalidation found changes. Review the row errors before committing.");
    expect(onNotice).not.toHaveBeenCalledWith("All rows imported.");
  });

  it("keeps paged directory results across an unrelated re-render with an equal actor", async () => {
    const paged = {
      ...workspace,
      directory: { ...workspace.directory, nextCursor: { name: "Avery Brooks", id: workspace.directory.items[0].userId } },
    };
    const second = { ...workspace.directory.items[0], userId: "88888888-8888-4888-8888-888888888888", fullName: "Jordan Lee", version: 0 };
    const recorder = pagingTimeline(async (name, args) => {
      if (name === "get_member_operations_workspace") return { data: paged, error: null };
      if (name === "get_member_operations_directory") return { data: args.p_after_id ? { items: [second], nextCursor: null } : workspace.directory, error: null };
      if (name === "get_member_operational_profile") return { data: { ...workspace.directory.items[0], profile: { department: "Nursing" } }, error: null };
      return { data: { updated: true }, error: null };
    });
    const client = { rpc: vi.fn(recorder.rpc) };
    const { rerender } = render(
      <MemberOperations actor={{ ...actor }} client={client} session={null} onNotice={recorder.onNotice} />,
    );
    await screen.findByRole("heading", { name: "Worker directory" });
    fireEvent.click(screen.getByRole("button", { name: "Load next page" }));
    expect(await screen.findByText("Jordan Lee")).toBeInTheDocument();
    const editor = await openEditor(/Avery Brooks/);
    expect(within(editor).getByText("Version 2")).toBeInTheDocument();
    expect(recorder.snapshot().workspaceLoads).toBe(1);

    rerender(
      <MemberOperations
        actor={{ ...actor, organizationRoles: [...actor.organizationRoles] }}
        client={client}
        session={{}}
        onNotice={recorder.onNotice}
      />,
    );
    await Promise.resolve();
    expect(recorder.snapshot().workspaceLoads).toBe(1);
    expect(screen.getByText("Jordan Lee")).toBeInTheDocument();
    // #9966: the list chip reads "Version 2" too, so the check is scoped to
    // the selected-member detail, which the list chip cannot satisfy.
    expect(within(screen.getByText("Selected worker").closest(".member-operations-heading")).getByText("Version 2")).toBeInTheDocument();

    rerender(
      <MemberOperations
        actor={{ ...actor, userId: "99999999-9999-4999-8999-999999999999" }}
        client={client}
        session={null}
        onNotice={recorder.onNotice}
      />,
    );
    await waitFor(() => expect(recorder.snapshot().workspaceLoads).toBe(2));
  });

  it("surfaces unavailable and mutation failures without reporting success", async () => {
    const unavailable = renderOperations({}, workspace, async (name) => name === "get_member_operations_workspace"
      ? { data: null, error: { code: "PGRST202", message: "missing" } }
      : { data: null, error: null });
    expect(await screen.findByText("Worker operations is not connected in this environment.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(unavailable.client.rpc).toHaveBeenCalledTimes(2));
    unavailable.unmount();

    const failed = renderOperations({}, workspace, async (name) => name === "get_member_operations_workspace"
      ? { data: workspace, error: null }
      // A refusal carries a code; an error without one is no answer (#15804).
      : { data: null, error: { code: "55000", message: "Write refused" } });
    await screen.findByRole("heading", { name: "Worker directory" });
    fireEvent.click(screen.getByRole("button", { name: "Welcome" }));
    fireEvent.click(screen.getByRole("button", { name: "Queue due messages" }));
    await waitFor(() => expect(failed.onNotice).toHaveBeenCalledWith("That change could not be saved."));
  });

  it("reports configured and temporarily unavailable delivery status from the authenticated endpoint", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true,
      json: vi.fn().mockResolvedValue({ configured: true }),
    }));
    const configured = renderOperations({}, workspace, null, { access_token: "test-access-token" });
    fireEvent.click(await screen.findByRole("button", { name: "Welcome" }));
    expect(await screen.findByText(/Sending email is optional; it is currently configured/i)).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledWith("/api/engagement-delivery?status=1", {
      headers: { Authorization: "Bearer test-access-token" },
    });
    configured.unmount();

    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    renderOperations({}, workspace, null, { access_token: "test-access-token" });
    fireEvent.click(await screen.findByRole("button", { name: "Welcome" }));
    expect(await screen.findByText(/Sending email is optional; it is currently not confirmed/i)).toBeInTheDocument();
  });
});

// UX-UG-MEMBER-OPERATIONS-SHOWS-RAW-STATES-AND-ENGINEER-NOTES-20261125
// (#9966, A-21 of #9529): "v2" chips, "Post-provisioning communication",
// "Campaign state remains truthful without a provider.", lowercase states and
// "1 errors". Fictional workspace only.
describe("member operations in plain words (#9966)", () => {
  it.each([
    ["en", { directory: "Worker directory", version: "Version 2", welcome: "Welcome", eyebrow: "Messages to new workers", note: /Without an email service, each campaign still shows what happened to each message/,
      manage: "Manage campaign", active: "Active", stepMeta: /· Position 0 · Active$/, failed: "Failed", imports: "Imports",
      batchLine: "Grievances · 0 valid · 1 error", imported: "Imported", option: "Work location",
      banned: /\bv2\b|Post-provisioning|remains truthful|\b1 errors\b|\bleased\b|\bsuppressed\b/ }],
    ["es", { directory: "Directorio de trabajadores", version: "Versión 2", welcome: "Bienvenida", eyebrow: "Mensajes a nuevos trabajadores", note: /Sin un servicio de correo, cada campaña sigue mostrando lo que pasó con cada mensaje/,
      manage: "Administrar campaña", active: "Activa", stepMeta: /· Posición 0 · Activo$/, failed: "Fallido", imports: "Importaciones",
      batchLine: "Quejas · 0 válidas · 1 error", imported: "Importado", option: "Lugar de trabajo",
      banned: /\bv2\b|aprovisionamiento|sigue siendo veraz|\bsuprimido\b|\b1 errores\b/ }],
  ])("names versions, states, counts and the welcome notes plainly (%s)", async (lang, expected) => {
    const imports = [
      { id: "batch-failed", kind: "grievance", state: "failed", filename: "failed.csv", validCount: 0, errorCount: 1, errors: [] },
      { id: "batch-committed", kind: "member", state: "committed", filename: "committed.csv", validCount: 1, errorCount: 0, errors: [] },
    ];
    const client = { rpc: vi.fn(async (name) => ({ data: name === "get_member_operations_workspace" ? { ...workspace, imports } : { updated: true }, error: null })) };
    const { container } = render(<LanguageProvider lang={lang}><MemberOperations actor={actor} client={client} onNotice={vi.fn()} /></LanguageProvider>);
    await screen.findByRole("heading", { name: expected.directory });
    // The list chip itself (a status pill), not the selected-member detail.
    expect([...container.querySelectorAll(".member-operations-status")].map((node) => node.textContent)).toContain(expected.version);
    expect(container.textContent).not.toMatch(expected.banned);

    fireEvent.click(screen.getByRole("button", { name: expected.welcome }));
    expect(screen.getByText(expected.eyebrow)).toBeInTheDocument();
    expect(screen.getByText(expected.note)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: expected.manage }));
    expect(screen.getAllByText(expected.active).length).toBeGreaterThan(0);
    expect(screen.getByText(expected.stepMeta)).toBeInTheDocument();
    expect(screen.getAllByText(expected.failed).length).toBeGreaterThan(0);
    expect(container.textContent).not.toMatch(expected.banned);

    fireEvent.click(screen.getByRole("button", { name: expected.imports }));
    expect(screen.getByText(expected.batchLine)).toBeInTheDocument();
    expect(screen.getByText(expected.imported)).toBeInTheDocument();
    const input = container.querySelector('input[type="file"]');
    const file = new File(["email,department\navery@example.test,Nursing"], "members.csv", { type: "text/csv" });
    Object.defineProperty(file, "text", { value: vi.fn().mockResolvedValue("email,department\navery@example.test,Nursing") });
    fireEvent.change(input, { target: { files: [file] } });
    const mapping = await screen.findByLabelText("department");
    expect(Array.from(mapping.options, (option) => option.textContent)).toContain(expected.option);
    expect(container.textContent).not.toMatch(expected.banned);
    // Every status pill starts with a capital letter, never a raw key.
    const pills = [...container.querySelectorAll(".member-operations-status")].map((node) => node.textContent);
    expect(pills.length).toBeGreaterThan(0);
    expect(pills.filter((text) => !/^\p{Lu}/u.test(text))).toEqual([]);
  });
});

describe("member operations destructive confirm gates", () => {
  const discardBatch = {
    id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    kind: "member",
    state: "validated",
    filename: "members.csv",
    validCount: 1,
    errorCount: 0,
    errors: [],
  };

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  async function openWelcome(snapshot = workspace) {
    const rendered = renderOperations({}, snapshot);
    await screen.findByRole("heading", { name: "Worker directory" });
    fireEvent.click(screen.getByRole("button", { name: "Welcome" }));
    return rendered;
  }

  async function openImports() {
    const rendered = renderOperations({}, { ...workspace, imports: [discardBatch] });
    await screen.findByRole("heading", { name: "Worker directory" });
    fireEvent.click(screen.getByRole("button", { name: "Imports" }));
    return rendered;
  }

  it("does not archive a campaign when confirm is declined", async () => {
    const confirm = vi.fn(() => false);
    vi.stubGlobal("confirm", confirm);
    const { client } = await openWelcome();
    fireEvent.click(screen.getByRole("button", { name: "Archive campaign" }));
    expect(confirm).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    expect(rpcCalls(client, MEMBER_OPERATIONS_RPCS.saveWelcomeCampaign)).toHaveLength(0);
  });

  it("does not cancel an enrollment when confirm is declined", async () => {
    const confirm = vi.fn(() => false);
    vi.stubGlobal("confirm", confirm);
    const { client } = await openWelcome();
    fireEvent.click(screen.getByRole("button", { name: "Manage campaign" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(confirm).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    expect(rpcCalls(client, MEMBER_OPERATIONS_RPCS.transitionWelcome)).toHaveLength(0);
  });

  it("does not discard an import when confirm is declined", async () => {
    const confirm = vi.fn(() => false);
    vi.stubGlobal("confirm", confirm);
    const { client } = await openImports();
    fireEvent.click(screen.getByRole("button", { name: "Archive" }));
    expect(confirm).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    expect(rpcCalls(client, MEMBER_OPERATIONS_RPCS.archiveImport)).toHaveLength(0);
  });

  it("archives a campaign after confirm is accepted with the expected message", async () => {
    const confirm = vi.fn(() => true);
    vi.stubGlobal("confirm", confirm);
    vi.stubGlobal("crypto", { randomUUID: () => "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" });
    const { client } = await openWelcome();
    fireEvent.click(screen.getByRole("button", { name: "Archive campaign" }));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm).toHaveBeenCalledWith(`Archive ${workspace.campaigns[0].name}? Existing delivery history remains available.`);
    await waitFor(() => {
      expect(rpcCalls(client, MEMBER_OPERATIONS_RPCS.saveWelcomeCampaign)).toHaveLength(1);
    });
    expect(client.rpc).toHaveBeenCalledWith(MEMBER_OPERATIONS_RPCS.saveWelcomeCampaign, expect.objectContaining({
      p_campaign_id: workspace.campaigns[0].id,
      p_name: workspace.campaigns[0].name,
      p_state: "archived",
      p_idempotency_key: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    }));
  });

  it("cancels an enrollment after confirm is accepted with the expected message", async () => {
    const confirm = vi.fn(() => true);
    vi.stubGlobal("confirm", confirm);
    vi.stubGlobal("crypto", { randomUUID: () => "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" });
    const { client } = await openWelcome();
    fireEvent.click(screen.getByRole("button", { name: "Manage campaign" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm).toHaveBeenCalledWith(`Cancel the welcome enrollment for ${workspace.campaigns[0].enrollments[0].memberName}?`);
    await waitFor(() => {
      expect(rpcCalls(client, MEMBER_OPERATIONS_RPCS.transitionWelcome)).toHaveLength(1);
    });
    expect(client.rpc).toHaveBeenCalledWith(MEMBER_OPERATIONS_RPCS.transitionWelcome, expect.objectContaining({
      p_enrollment_id: workspace.campaigns[0].enrollments[0].id,
      p_state: "cancelled",
      p_idempotency_key: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    }));
  });

  it("discards an import after confirm is accepted with the expected message", async () => {
    const confirm = vi.fn(() => true);
    vi.stubGlobal("confirm", confirm);
    vi.stubGlobal("crypto", { randomUUID: () => "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" });
    const { client } = await openImports();
    fireEvent.click(screen.getByRole("button", { name: "Archive" }));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm).toHaveBeenCalledWith("Archive members.csv? You can restore it and validate the rows again.");
    await waitFor(() => {
      expect(rpcCalls(client, MEMBER_OPERATIONS_RPCS.archiveImport)).toHaveLength(1);
    });
    expect(client.rpc).toHaveBeenCalledWith(MEMBER_OPERATIONS_RPCS.archiveImport, expect.objectContaining({
      p_batch_id: discardBatch.id,
      p_idempotency_key: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    }));
  });
});

describe("member operations import recovery (#11103)", () => {
  const key = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const batch = { id: "recovered-batch", kind: "member", state: "uploaded", filename: "members.csv", validCount: 1, errorCount: 0, errors: [] };
  const cursor = { createdAt: "2026-11-30T12:00:00Z", id: "page-edge" };
  const data = value => ({ data: value, error: null });

  async function start(lang, client, onNotice, current = actor) {
    const tree = (subject) => <LanguageProvider lang={lang}><MemberOperations actor={subject} client={client} onNotice={onNotice} /></LanguageProvider>;
    const rendered = render(tree(current));
    const imports = await screen.findByRole("button", { name: t(lang, "memberOperations.tab.imports") });
    fireEvent.click(imports);
    const file = new File(["email\navery@example.test"], "members.csv", { type: "text/csv" });
    Object.defineProperty(file, "text", { value: async () => "email\navery@example.test" });
    fireEvent.change(rendered.container.querySelector('input[type="file"]'), { target: { files: [file] } });
    const submit = await screen.findByRole("button", { name: t(lang, "memberOperations.imports.stage.one", { count: 1 }) });
    await waitFor(() => expect(submit).toBeEnabled());
    fireEvent.click(submit);
    return { ...rendered, tree };
  }

  beforeEach(() => vi.stubGlobal("crypto", { randomUUID: () => key }));
  afterEach(() => vi.unstubAllGlobals());

  it.each(["en", "es"])("finds an id-less reply after a tab change and holds its batch on older pages (%s)", async lang => {
    let found = false;
    const previous = { ...batch, id: "previous", filename: "previous.csv" };
    const older = { ...batch, id: "older", filename: "older.csv", createdAt: "2026-11-29T12:00:00Z" };
    const client = { rpc: vi.fn(async (name) => {
      if (name === MEMBER_OPERATIONS_RPCS.workspace) return data({ ...workspace, imports: found ? [batch, previous] : [previous], importsNextCursor: cursor });
      if (name === MEMBER_OPERATIONS_RPCS.stageImport) return data({ state: "uploaded" });
      if (name === MEMBER_OPERATIONS_RPCS.importBatches) return data({ items: [batch, older], nextCursor: null });
      if (name === MEMBER_OPERATIONS_RPCS.findImportBatch && found) return data({ id: batch.id, state: batch.state, rowCount: 1 });
      return { error: { message: "Failed to fetch" } };
    }) };
    const onNotice = vi.fn();
    await start(lang, client, onNotice);
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith(t(lang, "memberOperations.imports.stageUnconfirmed")));
    fireEvent.click(screen.getByRole("button", { name: t(lang, "memberOperations.tab.directory") }));
    fireEvent.click(screen.getByRole("button", { name: t(lang, "memberOperations.tab.imports") }));
    fireEvent.click(screen.getByRole("button", { name: t(lang, "memberOperations.imports.loadOlder") }));
    const held = (await screen.findByRole("heading", { name: batch.filename })).closest("article");
    expect(within(held).queryByRole("button", { name: t(lang, "memberOperations.imports.archive") })).toBeNull();
    expect(within(held).getByText(t(lang, "memberOperations.imports.stageBatchHeld"))).toBeVisible();
    for (const known of [previous, older]) {
      const prior = screen.getByRole("heading", { name: known.filename }).closest("article");
      expect(within(prior).getByRole("button", { name: t(lang, "memberOperations.imports.archive") })).toBeEnabled();
    }
    found = true;
    fireEvent.click(screen.getByRole("button", { name: t(lang, "memberOperations.imports.stageRetry") }));
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith(t(lang, "memberOperations.imports.staged")));
    expect(rpcCalls(client, MEMBER_OPERATIONS_RPCS.stageImport)).toHaveLength(1);
    expect(rpcCalls(client, MEMBER_OPERATIONS_RPCS.findImportBatch)).toEqual([
      [MEMBER_OPERATIONS_RPCS.findImportBatch, { p_idempotency_key: key }],
      [MEMBER_OPERATIONS_RPCS.findImportBatch, { p_idempotency_key: key }],
    ]);
    const recovered = screen.getByRole("heading", { name: batch.filename }).closest("article");
    expect(within(recovered).getByRole("button", { name: t(lang, "memberOperations.imports.archive") })).toBeEnabled();
  });

  it("retries the exact same upload key after a lost reply and no receipt", async () => {
    let staged = false;
    const client = { rpc: vi.fn(async (name) => {
      if (name === MEMBER_OPERATIONS_RPCS.workspace) return data({ ...workspace, imports: staged ? [batch] : [] });
      if (name === MEMBER_OPERATIONS_RPCS.findImportBatch) return data(staged ? { id: batch.id, state: batch.state } : null);
      if (rpcCalls(client, MEMBER_OPERATIONS_RPCS.stageImport).length === 1) throw new TypeError("Failed to fetch");
      staged = true;
      return data({ id: batch.id });
    }) };
    const onNotice = vi.fn();
    await start("en", client, onNotice);
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith(t("en", "memberOperations.imports.stageUnconfirmed")));
    fireEvent.click(screen.getByRole("button", { name: "Check and retry upload" }));
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith(t("en", "memberOperations.imports.staged")));
    const [first, second] = rpcCalls(client, MEMBER_OPERATIONS_RPCS.stageImport);
    expect(second).toEqual(first);
    expect(first[1].p_idempotency_key).toBe(key);
  });

  it.each([
    ["en", "absent", "memberOperations.errors.checkValues", false],
    ["es", "absent", "memberOperations.errors.checkValues", false],
    ["en", "present", "memberOperations.imports.staged", false],
    ["en", "unavailable", "memberOperations.imports.stageUnconfirmed", true],
  ])("checks for a receipt after a rejected retry (%s, %s)", async (lang, receipt, notice, held) => {
    const client = { rpc: vi.fn(async (name) => {
      if (name === MEMBER_OPERATIONS_RPCS.workspace) return data({ ...workspace, imports: [] });
      if (name === MEMBER_OPERATIONS_RPCS.findImportBatch) {
        if (rpcCalls(client, MEMBER_OPERATIONS_RPCS.stageImport).length < 2) return data(null);
        if (receipt === "unavailable") return { error: { message: "Failed to fetch" } };
        return data(receipt === "present" ? { id: batch.id, state: batch.state } : null);
      }
      if (rpcCalls(client, MEMBER_OPERATIONS_RPCS.stageImport).length === 1) throw new TypeError("Failed to fetch");
      return { error: { code: "22023", message: "import mapping is incomplete, duplicated, or unsupported" } };
    }) };
    const onNotice = vi.fn();
    const view = await start(lang, client, onNotice);
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith(t(lang, "memberOperations.imports.stageUnconfirmed")));
    onNotice.mockClear();
    fireEvent.click(screen.getByRole("button", { name: t(lang, "memberOperations.imports.stageRetry") }));

    await waitFor(() => expect(onNotice).toHaveBeenCalledWith(t(lang, notice)));
    expect(rpcCalls(client, MEMBER_OPERATIONS_RPCS.findImportBatch)).toHaveLength(3);
    const fileInput = view.container.querySelector('input[type="file"]');
    if (held) expect(fileInput).toBeDisabled();
    else expect(fileInput).toBeEnabled();
  });

  it.each(["en", "es"])("reports lost admin verification without discarding the unconfirmed attempt (%s)", async lang => {
    let verified = true;
    const client = { rpc: vi.fn(async (name) => {
      if (name === MEMBER_OPERATIONS_RPCS.workspace) return data({ ...workspace, imports: [] });
      if (name === MEMBER_OPERATIONS_RPCS.findImportBatch) {
        return verified ? data(null) : { error: { code: "42501", message: "admin role and MFA required" } };
      }
      throw new TypeError("Failed to fetch");
    }) };
    const onNotice = vi.fn();
    const view = await start(lang, client, onNotice);
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith(t(lang, "memberOperations.imports.stageUnconfirmed")));

    verified = false;
    fireEvent.click(screen.getByRole("button", { name: t(lang, "memberOperations.imports.stageRetry") }));

    await waitFor(() => expect(onNotice).toHaveBeenCalledWith(t(lang, "memberOperations.errors.adminVerification")));
    expect(view.container.querySelector('input[type="file"]')).toBeDisabled();
    expect(rpcCalls(client, MEMBER_OPERATIONS_RPCS.stageImport)).toHaveLength(1);
  });

  it("does not look up the previous organization's key after the organization changes", async () => {
    const next = { ...actor, selectedOrganizationId: "22222222-2222-4222-8222-222222222224" };
    let organizationId = actor.selectedOrganizationId;
    let finishStage;
    const reply = new Promise(resolve => { finishStage = resolve; });
    const client = { rpc: vi.fn(async (name) => {
      if (name === MEMBER_OPERATIONS_RPCS.workspace) return data({ ...workspace, organizationId });
      if (name === MEMBER_OPERATIONS_RPCS.stageImport) return reply;
      throw new Error("Unexpected call");
    }) };
    const onNotice = vi.fn();
    const view = await start("en", client, onNotice);
    await waitFor(() => expect(rpcCalls(client, MEMBER_OPERATIONS_RPCS.stageImport)).toHaveLength(1));
    organizationId = next.selectedOrganizationId;
    view.rerender(view.tree(next));
    await act(async () => finishStage(data({ state: "uploaded" })));
    expect(rpcCalls(client, MEMBER_OPERATIONS_RPCS.findImportBatch)).toHaveLength(0);
    expect(onNotice).not.toHaveBeenCalledWith(t("en", "memberOperations.imports.staged"));
    expect(screen.queryByRole("button", { name: "Check and retry upload" })).toBeNull();
  });
});

describe("member operations controls keep focus while their writes run (#8435)", () => {
  const queueCalls = (client) => client.rpc.mock.calls.filter(([name]) => name === "queue_due_welcome_messages");

  it("keeps Queue due messages focused while the queue is written", async () => {
    vi.stubGlobal("crypto", { randomUUID: () => "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" });
    const { client } = renderOperations();
    await screen.findByRole("heading", { name: "Worker directory" });
    fireEvent.click(screen.getByRole("button", { name: "Welcome" }));
    await expectHeldWriteFocus(client.rpc, screen.getByRole("button", { name: "Queue due messages" }));
    await waitFor(() => expect(queueCalls(client)).toHaveLength(1));
    vi.unstubAllGlobals();
  });

  it("queues once when two activations land before the first one commits", async () => {
    vi.stubGlobal("crypto", { randomUUID: () => "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" });
    const { client } = renderOperations();
    await screen.findByRole("heading", { name: "Worker directory" });
    fireEvent.click(screen.getByRole("button", { name: "Welcome" }));
    const queue = screen.getByRole("button", { name: "Queue due messages" });
    // Both clicks arrive in one React batch, before `busy` commits, so only
    // commit()'s own lock can refuse the second.
    act(() => {
      queue.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      queue.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    await waitFor(() => expect(queueCalls(client)).toHaveLength(1));
    await waitFor(() => expect(queue).not.toHaveAttribute("aria-disabled"));
    expect(queueCalls(client)).toHaveLength(1);
    vi.unstubAllGlobals();
  });
});
