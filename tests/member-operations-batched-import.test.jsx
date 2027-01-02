// #9508: a roster import larger than the server's 500-row batch goes up batch
// by batch from one file, with one summary. One upload attempt keeps the
// file, type, mapping and one key per batch, so a retry after a lost reply is
// replayed by the server instead of adding the batch twice.
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemberOperations } from "../src/features/memberOperations/MemberOperations.jsx";
import { createMemberOperationsAdapter } from "../src/features/memberOperations/adapter.js";
import { importBatchFilename, parseMemberOperationsCsv } from "../src/features/memberOperations/csv.js";
import { parseRosterInvitations } from "../src/features/memberOperations/rosterInvitations.js";
import { memberOperationsImportText } from "../src/lib/i18n/memberOperationsImport.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";

const actor = {
  userId: "11111111-1111-4111-8111-111111111111",
  selectedOrganizationId: "22222222-2222-4222-8222-222222222222",
  membershipStatus: "active",
  selectedHat: "admin",
  organizationRoles: ["admin"],
  mfaSatisfied: true,
};
const workspace = { state: "ready", organizationId: actor.selectedOrganizationId, deliveryConfigured: false, directory: { items: [], nextCursor: null }, campaigns: [], imports: [] };
const roster = (count, prefix = "member") => `email,department\n${Array.from({ length: count }, (_, index) => `${prefix}${index + 1}@example.test,Nursing`).join("\n")}`;

afterEach(() => vi.unstubAllGlobals());

// A server that, like stage_member_operations_import, stores one batch per
// idempotency key and replays that batch for a repeated key.
function stagingServer(failures = {}, existing = []) {
  const byKey = new Map();
  let release = null;
  let lookupReady = true;
  const discarded = new Set();
  let calls = 0;
  const stage = async (args) => {
    calls += 1;
    const failure = failures[calls];
    if (["held", "held-idless"].includes(failure)) await new Promise((resolve) => { release = resolve; });
    if (failure === "refused") return { data: null, error: { code: "22023", message: "invalid mapping" } };
    if (failure === "unavailable") return { data: null, error: { code: "PGRST000", message: "Database unavailable" } };
    if (failure === "unsent") return { data: null, error: { message: "Failed to fetch" } };
    if (!byKey.has(args.p_idempotency_key)) byKey.set(args.p_idempotency_key, { id: `batch-${byKey.size + 1}`, args });
    if (failure === "lost") return { data: null, error: { message: "Failed to fetch" } };
    if (failure === "bad-gateway") return { data: null, error: { code: "502", message: "Bad Gateway" } };
    if (failure === "gateway-timeout") return { data: null, error: { code: "504", message: "Gateway Timeout" } };
    if (["idless", "held-idless"].includes(failure)) return { data: { state: "uploaded" }, error: null };
    return { data: { id: byKey.get(args.p_idempotency_key).id }, error: null };
  };
  const lookup = ({ p_idempotency_key: key }) => {
    if (!lookupReady) return { data: null, error: { message: "Failed to fetch" } };
    const batch = byKey.get(key);
    return { data: batch ? { id: batch.id, state: discarded.has(batch.id) ? "discarded" : "uploaded", rowCount: batch.args.p_rows.length } : null, error: null };
  };
  const discard = async ({ p_batch_id: id }) => { discarded.add(id); return { data: { id, state: "discarded" }, error: null }; };
  const live = () => [...byKey.values()].filter(({ id }) => !discarded.has(id));
  const imports = () => [...existing, ...live().map(({ id, args }) => ({ id, kind: args.p_kind, state: "uploaded", filename: args.p_filename, validCount: 0, errorCount: 0, errors: [] }))];
  return { stage, lookup, discard, imports, discarded, setLookupReady: (value) => { lookupReady = value; }, release: () => release?.(), batches: () => live().map(({ args }) => [args.p_filename, args.p_rows.length, args.p_rows[0]?.email]) };
}

async function open(lang, csv, server = stagingServer(), name = "roster.csv") {
  let next = 0;
  vi.stubGlobal("crypto", { randomUUID: () => `00000000-0000-4000-8000-${String(++next).padStart(12, "0")}` });
  const client = { rpc: vi.fn(async (rpcName, args) => {
    if (rpcName === "stage_member_operations_import") return server.stage(args);
    if (rpcName === "get_member_operations_import_batch_for_key") return server.lookup(args);
    if (rpcName === "list_member_import_batches" && server.listOlder) return { data: server.listOlder(), error: null };
    if (rpcName === "archive_member_operations_import") return server.discard(args);
    return { data: rpcName === "get_member_operations_workspace" ? { ...workspace, imports: server.imports(), importsNextCursor: server.cursor } : { updated: true }, error: null };
  }) };
  const onNotice = vi.fn();
  const { container } = render(<LanguageProvider lang={lang}><MemberOperations actor={actor} client={client} onNotice={onNotice} /></LanguageProvider>);
  fireEvent.click(await screen.findByRole("button", { name: t(lang, "memberOperations.tab.imports") }));
  const input = container.querySelector('input[type="file"]');
  const choose = (text, fileName = name) => {
    const file = new File([text], fileName, { type: "text/csv" });
    Object.defineProperty(file, "text", { value: async () => text });
    fireEvent.change(input, { target: { files: [file] } });
  };
  choose(csv);
  const staged = () => client.rpc.mock.calls.filter(([rpcName]) => rpcName === "stage_member_operations_import").map(([, args]) => args);
  const discards = () => client.rpc.mock.calls.filter(([rpcName]) => rpcName === "archive_member_operations_import").map(([, args]) => args.p_batch_id);
  return { client, onNotice, staged, discards, input, choose, server };
}

const stageButton = (lang, count) => screen.findByRole("button", { name: t(lang, count === 1 ? "memberOperations.imports.stage.one" : "memberOperations.imports.stage.many", { count }) });
const retryButton = (lang) => screen.findByRole("button", { name: t(lang, "memberOperations.imports.stageRetry") });

describe.each([
  ["en", "1,200", "700"],
  ["es", "1200", "700"],
])("batched roster import (%s)", (lang, twelveHundred, sevenHundred) => {
  const text = (key, vars) => memberOperationsImportText(lang, key, vars);
  it("uploads 1,200 rows as three server batches, one key each, and reports one summary", async () => {
    const server = stagingServer();
    const { onNotice, staged } = await open(lang, roster(1200), server);
    fireEvent.click(await stageButton(lang, twelveHundred));
    await waitFor(() => expect(onNotice).toHaveBeenCalledTimes(1));
    expect(server.batches()).toEqual([
      ["roster.csv [1-500]", 500, "member1@example.test"], ["roster.csv [501-1000]", 500, "member501@example.test"], ["roster.csv [1001-1200]", 200, "member1001@example.test"],
    ]);
    expect(new Set(staged().map((args) => args.p_idempotency_key)).size).toBe(3);
    expect(onNotice).toHaveBeenCalledWith(text("stagedBatches", { count: twelveHundred, batches: "3" }));
  });
  it.each(["lost", "idless"])("confirms a %s reply by key before sending the next batch", async (reply) => {
    const server = stagingServer({ 2: reply });
    const { client, onNotice, staged } = await open(lang, roster(1200), server);
    fireEvent.click(await stageButton(lang, twelveHundred));
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith(text("stagedBatches", { count: twelveHundred, batches: "3" })));
    expect(staged().map((args) => args.p_idempotency_key)).toEqual([
      "00000000-0000-4000-8000-000000000001", "00000000-0000-4000-8000-000000000002", "00000000-0000-4000-8000-000000000003",
    ]);
    const calls = client.rpc.mock.calls.filter(([name]) => /(?:stage_member_operations_import|get_member_operations_import_batch_for_key)/.test(name));
    expect(calls.map(([name, args]) => [name, args.p_idempotency_key])).toEqual([
      ["stage_member_operations_import", staged()[0].p_idempotency_key],
      ["stage_member_operations_import", staged()[1].p_idempotency_key],
      ["get_member_operations_import_batch_for_key", staged()[1].p_idempotency_key],
      ["stage_member_operations_import", staged()[2].p_idempotency_key],
    ]);
  });
  it("keeps the batch unconfirmed after a gateway timeout and looks up the same key on retry", async () => {
    const server = stagingServer({ 2: "gateway-timeout" });
    const { client, onNotice, staged } = await open(lang, roster(1200), server);
    fireEvent.click(await stageButton(lang, twelveHundred));
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith(text("stagedPartial", {
      done: "500", count: twelveHundred, reason: t(lang, "memberOperations.imports.stageUnconfirmed"),
    })));
    expect(screen.queryByRole("button", { name: text("startOver") })).toBeNull();
    const stageKey = staged()[1].p_idempotency_key;
    expect(staged()).toHaveLength(2);

    fireEvent.click(await retryButton(lang));
    await waitFor(() => expect(onNotice).toHaveBeenLastCalledWith(text("stagedBatches", { count: twelveHundred, batches: "3" })));
    expect(client.rpc.mock.calls.filter(([name]) => name === "get_member_operations_import_batch_for_key")).toEqual([
      ["get_member_operations_import_batch_for_key", { p_idempotency_key: stageKey }],
    ]);
    expect(staged()).toHaveLength(3);
    expect(new Set(staged().map((batch) => batch.p_idempotency_key)).size).toBe(3);
  });
  it("names the confirmed progress even when the first batch fails", async () => {
    const { onNotice } = await open(lang, roster(1200), stagingServer({ 1: "refused" }));
    fireEvent.click(await stageButton(lang, twelveHundred));
    await waitFor(() => expect(onNotice).toHaveBeenCalledTimes(1));
    const [before] = text("stagedPartial", { done: "0", count: twelveHundred, reason: "\u0000" }).split("\u0000");
    expect(onNotice.mock.calls[0][0].startsWith(before)).toBe(true);
  });
  it("keeps the started file's rows, type and columns when another file is chosen, and keeps confirmed batches on Start over", async () => {
    const server = stagingServer({ 2: "refused" });
    const { onNotice, staged, input, choose } = await open(lang, roster(1200), server);
    fireEvent.click(await stageButton(lang, twelveHundred));
    await waitFor(() => expect(onNotice).toHaveBeenCalledTimes(1));
    expect(input).toBeDisabled();
    expect(screen.getByLabelText(t(lang, "memberOperations.imports.type"))).toBeDisabled();
    expect(screen.getByText(text("attemptLocked", { filename: "roster.csv" }), { exact: false })).toBeInTheDocument();
    choose(roster(900, "other"), "other.csv");
    fireEvent.click(await stageButton(lang, sevenHundred));
    await waitFor(() => expect(onNotice).toHaveBeenCalledTimes(2));
    expect(staged().slice(2).map((args) => [args.p_filename, args.p_rows[0].email])).toEqual([
      ["roster.csv [501-1000]", "member501@example.test"], ["roster.csv [1001-1200]", "member1001@example.test"],
    ]);
    choose(roster(3, "fresh"), "fresh.csv");
    expect(await stageButton(lang, "3")).toBeInTheDocument();
  });
  it("keeps confirmed batches in the list when the admin starts over after a refused batch", async () => {
    const { onNotice, discards } = await open(lang, roster(1200), stagingServer({ 2: "refused" }));
    fireEvent.click(await stageButton(lang, twelveHundred));
    await waitFor(() => expect(onNotice).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: text("startOver") }));
    expect(onNotice).toHaveBeenLastCalledWith(text("keptBatches"));
    expect(discards()).toEqual([]);
    const kept = (await screen.findByRole("heading", { name: "roster.csv [1-500]" })).closest("article");
    expect(within(kept).getByRole("button", { name: t(lang, "memberOperations.imports.archive") })).not.toHaveAttribute("aria-disabled");
  });
  it("preserves the unresolved batch key when the admin leaves and returns to Imports", async () => {
    const server = stagingServer({ 2: "lost" });
    server.setLookupReady(false);
    const { onNotice, staged } = await open(lang, roster(1200), server);
    fireEvent.click(await stageButton(lang, twelveHundred));
    await waitFor(() => expect(onNotice).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: t(lang, "memberOperations.tab.directory") }));
    expect(onNotice).toHaveBeenLastCalledWith(text("attemptPaused", { filename: "roster.csv", done: "500", count: twelveHundred }));
    fireEvent.click(await screen.findByRole("button", { name: t(lang, "memberOperations.tab.imports") }));
    expect(document.querySelector('input[type="file"]')).toBeDisabled();
    server.setLookupReady(true);
    fireEvent.click(await retryButton(lang));
    await waitFor(() => expect(onNotice).toHaveBeenLastCalledWith(text("stagedBatches", { count: twelveHundred, batches: "3" })));
    expect(staged()).toHaveLength(3);
    expect(new Set(staged().map((batch) => batch.p_idempotency_key)).size).toBe(3);
  });
  it("holds the confirmed batch and explains a possibly unconfirmed batch while lookup is unavailable", async () => {
    const older = { id: "old-1", kind: "member", state: "validated", filename: "roster.csv [1-500]", validCount: 500, errorCount: 0, errors: [] };
    const server = stagingServer({ 2: "lost" }, [older]);
    server.setLookupReady(false);
    const { onNotice, discards } = await open(lang, roster(1200), server);
    await screen.findByRole("heading", { name: "roster.csv [1-500]" });
    fireEvent.click(await stageButton(lang, twelveHundred));
    await waitFor(() => expect(onNotice).toHaveBeenCalledTimes(1));
    // The list reloads after the stop; wait for the attempt's own card beside the older one.
    await waitFor(() => expect(screen.getAllByRole("heading", { name: "roster.csv [1-500]" })).toHaveLength(2));
    const cards = screen.getAllByRole("heading", { name: "roster.csv [1-500]" });
    const [olderCard, ownCard] = cards.map((heading) => heading.closest("article"));
    const unconfirmed = (await screen.findByRole("heading", { name: "roster.csv [501-1000]" })).closest("article");
    const discardName = t(lang, "memberOperations.imports.archive");
    const heldText = t(lang, "memberOperations.imports.stageBatchHeld");
    const discard = within(ownCard).getByRole("button", { name: discardName });
    expect(discard).toHaveAttribute("aria-disabled", "true");
    expect(discard).toHaveAccessibleDescription(heldText);
    expect(within(unconfirmed).queryByRole("button", { name: discardName })).toBeNull();
    expect(within(unconfirmed).getByText(heldText)).toBeVisible();
    expect(discards()).toEqual([]);
    expect(within(olderCard).getByRole("button", { name: t(lang, "memberOperations.imports.commit") })).not.toHaveAttribute("aria-disabled");
  });
  it("offers no Start over while a batch is unconfirmed, and says to upload again to finish", async () => {
    const server = stagingServer({ 2: "lost" });
    server.setLookupReady(false);
    const { onNotice } = await open(lang, roster(1200), server);
    fireEvent.click(await stageButton(lang, twelveHundred));
    await waitFor(() => expect(onNotice).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("button", { name: text("startOver") })).toBeNull();
    expect(screen.getByText(text("attemptUncertain", { filename: "roster.csv" }))).toBeInTheDocument();
    server.setLookupReady(true);
    fireEvent.click(await retryButton(lang));
    await waitFor(() => expect(onNotice).toHaveBeenCalledTimes(2));
    expect(screen.queryByText(text("attemptUncertain", { filename: "roster.csv" }))).toBeNull();
  });
  it("sends no later batch when the admin leaves Imports and comes back before a reply arrives", async () => {
    const server = stagingServer({ 2: "held-idless" });
    const { onNotice, staged } = await open(lang, roster(1200), server);
    fireEvent.click(await stageButton(lang, twelveHundred));
    await waitFor(() => expect(staged()).toHaveLength(2));
    fireEvent.click(screen.getByRole("button", { name: t(lang, "memberOperations.tab.directory") }));
    fireEvent.click(await screen.findByRole("button", { name: t(lang, "memberOperations.tab.imports") }));
    await act(async () => { server.release(); });
    expect(await screen.findByRole("heading", { name: "roster.csv [501-1000]" })).toBeVisible();
    expect(await stageButton(lang, "200")).toBeEnabled();
    expect(staged()).toHaveLength(2);
    expect(onNotice).not.toHaveBeenCalledWith(text("stagedBatches", { count: twelveHundred, batches: "3" }));
    expect(onNotice).toHaveBeenCalledWith(text("attemptPaused", { filename: "roster.csv", done: "500", count: twelveHundred }));
    expect(document.querySelector('input[type="file"]')).toBeDisabled();
  });
  it("keeps a lost batch unknown when the server is unavailable on retry, so Start over stays hidden", async () => {
    const { onNotice } = await open(lang, roster(1200), stagingServer({ 2: "unsent", 3: "unavailable" }));
    fireEvent.click(await stageButton(lang, twelveHundred));
    await waitFor(() => expect(onNotice).toHaveBeenCalledTimes(1));
    fireEvent.click(await retryButton(lang));
    await waitFor(() => expect(onNotice).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole("button", { name: text("startOver") })).toBeNull();
    expect(screen.getByText(text("attemptUncertain", { filename: "roster.csv" }))).toBeInTheDocument();
  });
  it("keeps the looked-up batch on an older page held and releases unrelated rows once confirmed", async () => {
    const later = { id: "later", filename: "another-upload.csv", kind: "member", state: "uploaded", errors: [] };
    const server = stagingServer({ 2: "idless", 3: "refused" });
    const imports = server.imports;
    server.cursor = { id: "page-edge", createdAt: "2026-11-30T12:00:00Z" };
    server.imports = () => imports().slice(0, 1);
    server.listOlder = () => ({ items: [...imports().slice(1), later], nextCursor: null });
    server.setLookupReady(false);
    const { onNotice, staged } = await open(lang, roster(1200), server);
    fireEvent.click(await stageButton(lang, twelveHundred));
    await waitFor(() => expect(onNotice).toHaveBeenCalledTimes(1));
    const loadOlder = async () => {
      const button = await screen.findByRole("button", { name: t(lang, "memberOperations.imports.loadOlder") });
      await waitFor(() => expect(button).toBeEnabled());
      fireEvent.click(button);
    };
    const recoveredCard = async () => (await screen.findByRole("heading", { name: "roster.csv [501-1000]" })).closest("article");
    const discardName = t(lang, "memberOperations.imports.archive");
    await loadOlder();
    expect(within(await recoveredCard()).queryByRole("button", { name: discardName })).toBeNull();

    server.setLookupReady(true);
    fireEvent.click(await retryButton(lang));
    await waitFor(() => expect(onNotice).toHaveBeenCalledTimes(2));
    expect(staged()).toHaveLength(3);
    expect(onNotice.mock.lastCall[0]).toBe(text("stagedPartial", { done: lang === "en" ? "1,000" : "1000", count: twelveHundred, reason: t(lang, "memberOperations.errors.checkValues") }));
    await loadOlder();
    const recovered = within(await recoveredCard()).getByRole("button", { name: discardName });
    expect(recovered).toHaveAttribute("aria-disabled", "true");
    expect(recovered).toHaveAccessibleDescription(text("attemptBatchHeld"));
    const unrelated = screen.getByRole("heading", { name: later.filename }).closest("article");
    expect(within(unrelated).getByRole("button", { name: discardName })).toBeEnabled();
  });
  it("stops the upload and reports only confirmed rows if a looked-up batch is already gone", async () => {
    const server = stagingServer({ 2: "lost" });
    server.setLookupReady(false);
    const { onNotice, staged } = await open(lang, roster(1200), server);
    fireEvent.click(await stageButton(lang, twelveHundred));
    await waitFor(() => expect(onNotice).toHaveBeenCalledTimes(1));
    server.discarded.add("batch-2");
    server.setLookupReady(true);
    fireEvent.click(await retryButton(lang));
    await waitFor(() => expect(onNotice).toHaveBeenLastCalledWith(text("stagedGone", { done: "500", count: twelveHundred })));
    expect(staged()).toHaveLength(2);
    expect(document.querySelector('input[type="file"]')).toBeEnabled();
  });
  it("does not count a batch discarded after a 502 hid its successful upload", async () => {
    const server = stagingServer({ 2: "bad-gateway" });
    const { client, onNotice, staged, input } = await open(lang, roster(1200), server);
    fireEvent.click(await stageButton(lang, twelveHundred));
    const unconfirmed = (await screen.findByRole("heading", { name: "roster.csv [501-1000]" })).closest("article");
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith(text("stagedPartial", {
      done: "500", count: twelveHundred, reason: t(lang, "memberOperations.imports.stageUnconfirmed"),
    })));
    expect(within(unconfirmed).queryByRole("button", { name: t(lang, "memberOperations.imports.archive") })).toBeNull();
    expect(within(unconfirmed).getByText(t(lang, "memberOperations.imports.stageBatchHeld"))).toBeVisible();

    // Another admin can discard the batch while this tab is waiting to retry.
    await server.discard({ p_batch_id: "batch-2" });
    fireEvent.click(await retryButton(lang));

    await waitFor(() => expect(onNotice).toHaveBeenLastCalledWith(text("stagedGone", { done: "500", count: twelveHundred })));
    expect(client.rpc.mock.calls.filter(([name]) => name === "get_member_operations_import_batch_for_key")).toEqual([
      ["get_member_operations_import_batch_for_key", { p_idempotency_key: staged()[1].p_idempotency_key }],
    ]);
    expect(staged()).toHaveLength(2);
    expect(server.batches().map(([, count]) => count)).toEqual([500]);
    expect(input).toBeEnabled();
  });
  it("ignores a file read that a change of import type superseded", async () => {
    let resolveText;
    vi.stubGlobal("crypto", { randomUUID: () => "00000000-0000-4000-8000-000000000001" });
    const client = { rpc: vi.fn(async () => ({ data: workspace, error: null })) };
    const { container } = render(<LanguageProvider lang={lang}><MemberOperations actor={actor} client={client} onNotice={vi.fn()} /></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: t(lang, "memberOperations.tab.imports") }));
    const file = new File(["x"], "late.csv", { type: "text/csv" });
    Object.defineProperty(file, "text", { value: () => new Promise((resolve) => { resolveText = resolve; }) });
    fireEvent.change(container.querySelector('input[type="file"]'), { target: { files: [file] } });
    fireEvent.change(screen.getByLabelText(t(lang, "memberOperations.imports.type")), { target: { value: "grievance" } });
    await act(async () => { resolveText(roster(3)); });
    expect(screen.queryByText(t(lang, "memberOperations.imports.rowsReady.many", { count: 3 }))).toBeNull();
    expect(screen.getByText(text("hint", { max: lang === "en" ? "6,000" : "6000", batch: "500" }))).toBeInTheDocument();
  });
  it("starts over on request and then reads a new file from its first row", async () => {
    const { onNotice, staged, input, choose } = await open(lang, roster(1200), stagingServer({ 1: "refused" }));
    fireEvent.click(await stageButton(lang, twelveHundred));
    await waitFor(() => expect(onNotice).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: text("startOver") }));
    expect(input).not.toBeDisabled();
    await waitFor(() => expect(input).toHaveFocus());
    expect(screen.getByRole("button", { name: t(lang, "memberOperations.imports.stage.none") })).toBeDisabled();
    choose(roster(2, "fresh"), "fresh.csv");
    fireEvent.click(await stageButton(lang, "2"));
    await waitFor(() => expect(onNotice).toHaveBeenCalledTimes(2));
    expect(staged().at(-1)).toMatchObject({ p_filename: "fresh.csv", p_rows: [{ email: "fresh1@example.test", department: "Nursing" }, { email: "fresh2@example.test", department: "Nursing" }] });
  });
  it("states the 6,000-row import limit before and after it is passed", async () => {
    const { staged } = await open(lang, roster(6001));
    const max = lang === "en" ? "6,000" : "6000";
    expect(await screen.findByText(text("tooManyRows", { count: lang === "en" ? "6,001" : "6001", max }))).toBeInTheDocument();
    expect(screen.getByText(text("maxRows", { max, batch: "500" }))).toBeInTheDocument();
    expect(staged()).toEqual([]);
  });
});

describe.each(["en", "es"])("a change of organization mid-import (%s)", (lang) => {
  const text = (key, vars) => memberOperationsImportText(lang, key, vars);
  async function mount(server) {
    let next = 0;
    let organizationId = actor.selectedOrganizationId;
    vi.stubGlobal("crypto", { randomUUID: () => `00000000-0000-4000-8000-${String(++next).padStart(12, "0")}` });
    const client = { rpc: vi.fn(async (rpcName, args) => (rpcName === "stage_member_operations_import" ? server.stage(args) : { data: rpcName === "get_member_operations_workspace" ? { ...workspace, organizationId, imports: [] } : { updated: true }, error: null })) };
    const onNotice = vi.fn();
    const view = (who) => <LanguageProvider lang={lang}><MemberOperations actor={who} client={client} onNotice={onNotice} /></LanguageProvider>;
    const { container, rerender, unmount } = render(view(actor));
    fireEvent.click(await screen.findByRole("button", { name: t(lang, "memberOperations.tab.imports") }));
    const csv = roster(1200);
    const file = new File([csv], "roster.csv", { type: "text/csv" });
    Object.defineProperty(file, "text", { value: async () => csv });
    fireEvent.change(container.querySelector('input[type="file"]'), { target: { files: [file] } });
    const staged = () => client.rpc.mock.calls.filter(([rpcName]) => rpcName === "stage_member_operations_import").map(([, args]) => args);
    const other = { ...actor, selectedOrganizationId: "33333333-3333-4333-8333-333333333333" };
    const switchTo = (who) => {
      organizationId = who.selectedOrganizationId;
      rerender(view(who));
    };
    return { onNotice, staged, unmount, switchOrganization: () => switchTo(other), switchBack: () => switchTo(actor) };
  }
  it("drops the chosen file's rows, so Upload cannot send them to the new organization", async () => {
    const { staged, switchOrganization } = await mount(stagingServer());
    expect(await stageButton(lang, lang === "en" ? "1,200" : "1200")).toBeInTheDocument();
    switchOrganization();
    const upload = await screen.findByRole("button", { name: t(lang, "memberOperations.imports.stage.none") });
    expect(upload).toBeDisabled();
    fireEvent.submit(upload.closest("form"));
    expect(staged()).toEqual([]);
  });
  it("sends no later batch after the identity changes away and back, or Member operations closes", async () => {
    for (const close of ["away-and-back", "unmount"]) {
      const server = stagingServer({ 2: "held" });
      const { staged, onNotice, switchOrganization, switchBack, unmount } = await mount(server);
      fireEvent.click(await stageButton(lang, lang === "en" ? "1,200" : "1200"));
      await waitFor(() => expect(staged()).toHaveLength(2));
      if (close === "unmount") unmount(); else { switchOrganization(); switchBack(); }
      await act(async () => { server.release(); });
      await act(async () => {});
      expect(staged(), close).toHaveLength(2);
      expect(onNotice).not.toHaveBeenCalledWith(text("stagedBatches", { count: lang === "en" ? "1,200" : "1200", batches: "3" }));
      if (close !== "unmount") unmount();
    }
  });
  it("stops a running upload before its next batch and reports nothing for it", async () => {
    const server = stagingServer({ 2: "held" });
    const { onNotice, staged, switchOrganization } = await mount(server);
    fireEvent.click(await stageButton(lang, lang === "en" ? "1,200" : "1200"));
    await waitFor(() => expect(staged()).toHaveLength(2));
    switchOrganization();
    await act(async () => { server.release(); });
    await act(async () => {});
    expect(staged()).toHaveLength(2);
    expect(onNotice).not.toHaveBeenCalledWith(text("stagedBatches", { count: lang === "en" ? "1,200" : "1200", batches: "3" }));
    expect(screen.queryByText(text("attemptLocked", { filename: "roster.csv" }), { exact: false })).toBeNull();
  });
});

describe("import batch limits", () => {
  it("says where the rest are when Start over keeps more batches than the list's first page", async () => {
    const { onNotice } = await open("en", roster(6000), stagingServer({ 12: "refused" }));
    fireEvent.click(await stageButton("en", "6,000"));
    await waitFor(() => expect(onNotice).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: memberOperationsImportText("en", "startOver") }));
    expect(onNotice).toHaveBeenLastCalledWith(memberOperationsImportText("en", "keptBatchesMore"));
  });
  it("says where the rest are when a file needs more batches than the list's first page", async () => {
    const { onNotice } = await open("en", roster(6000));
    fireEvent.click(await stageButton("en", "6,000"));
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith(memberOperationsImportText("en", "stagedBatchesMore", { count: "6,000", batches: "12", shown: "10" })));
  });
  it("keeps a single batch of 500 rows under the file's own name and one key", async () => {
    const { onNotice, staged } = await open("en", roster(500));
    fireEvent.click(await stageButton("en", "500"));
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith(t("en", "memberOperations.imports.staged")));
    expect(staged().map((args) => [args.p_filename, args.p_idempotency_key])).toEqual([["roster.csv", "00000000-0000-4000-8000-000000000001"]]);
  });
  it("batches records, skipping blank lines and keeping a quoted multiline cell in its row", () => {
    const lines = ["email,department"];
    for (let index = 1; index <= 501; index++) lines.push(index === 500 ? `member500@example.test,"Night\nshift"` : `member${index}@example.test,Nursing`, ...(index % 100 === 0 ? [""] : []));
    const { rows } = parseMemberOperationsCsv(lines.join("\n"), { maxRows: 6000 });
    expect(rows).toHaveLength(501);
    expect(rows[499]).toEqual({ email: "member500@example.test", department: "Night\nshift" });
    expect(rows.slice(500)).toEqual([{ email: "member501@example.test", department: "Nursing" }]);
  });
  it("keeps a batch name within the server's 240 characters", () => {
    const name = importBatchFilename(`${"a".repeat(300)}.csv`, 5501, 6000);
    expect(name).toHaveLength(240);
    expect(name.endsWith(" [5501-6000]")).toBe(true);
  });
  it("sends a caller's key, and a fresh key otherwise", async () => {
    const rpc = vi.fn(async () => ({ data: { id: "batch" }, error: null }));
    const adapter = createMemberOperationsAdapter({ rpc }, { randomUUID: () => "fresh-key" });
    await adapter.stageImport(actor, { kind: "member", filename: "a.csv", mapping: {}, rows: [{}], idempotencyKey: "kept-key" });
    await adapter.stageImport(actor, { kind: "member", filename: "a.csv", mapping: {}, rows: [{}] });
    expect(rpc.mock.calls.map(([, args]) => args.p_idempotency_key)).toEqual(["kept-key", "fresh-key"]);
  });
  it("leaves the roster invitation file at 500 rows", () => {
    expect(() => parseRosterInvitations(roster(501))).toThrow("500 rows");
    expect(parseMemberOperationsCsv(roster(6000), { maxRows: 6000 }).rows).toHaveLength(6000);
  });
  it.each([["en", "Row 501, Email"], ["es", "Fila 501, Correo"]])("shows a later batch's server row 1 as the row of the whole file (%s)", async (lang, expected) => {
    const imports = [{ id: "b2", filename: "roster.csv [501-1000]", kind: "member", state: "failed", validCount: 499, errorCount: 1, errors: [{ rowNumber: 1, field: "email", code: "member_not_found", message: "No member." }] }];
    const client = { rpc: vi.fn(async () => ({ data: { ...workspace, imports }, error: null })) };
    render(<LanguageProvider lang={lang}><MemberOperations actor={actor} client={client} /></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: t(lang, "memberOperations.tab.imports") }));
    const card = (await screen.findByRole("heading", { name: "roster.csv [501-1000]" })).closest("article");
    expect(within(card).getByText(new RegExp(`^${expected}:`))).toBeInTheDocument();
  });
  it("tells a single-batch upload with an unavailable lookup to check and retry once", async () => {
    const server = stagingServer({ 1: "lost" });
    server.setLookupReady(false);
    const { onNotice } = await open("en", roster(3), server);
    fireEvent.click(await stageButton("en", "3"));
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith(t("en", "memberOperations.imports.stageUnconfirmed")));
    expect(onNotice).toHaveBeenCalledTimes(1);
  });
  it("has Spanish for every new import message", () => {
    for (const key of ["maxRows", "hint", "tooManyRows", "stagedBatches", "stagedBatchesMore", "stagedPartial", "stagedGone", "attemptLocked", "startOver", "attemptUncertain", "keptBatches", "keptBatchesMore", "attemptBatchHeld", "attemptPaused"]) {
      expect(memberOperationsImportText("es", key)).not.toBe(memberOperationsImportText("en", key));
    }
  });
});
