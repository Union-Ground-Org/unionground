// REQ-UNIONGROUND-DELETE-ARCHIVES-REMAINING-PATHS-20261204 (Refs #12411):
// the analytics layout studio archives a layout instead of removing it, lists
// archived layouts on demand and restores one. A refused or failed archive,
// list or restore says why in place and keeps what was typed, and a list that
// could not load is never shown as an empty archive.
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AnalyticsStudioPanel } from "../src/features/analytics/ui/AnalyticsParityPanels.jsx";
import { analyticsLayoutRefusal, createAnalyticsCoreAdapter } from "../src/features/analytics/adapter.js";
import { ANALYTICS_REQUESTED_RPCS } from "../src/features/analytics/contract.js";
import { createAnalyticsArchivedLayoutLister, createAnalyticsLayoutRestorer, MI1_ANALYTICS_DATABASE_DEPENDENCIES } from "../src/lib/mi1AnalyticsWiring.js";
import { catalogue } from "../src/lib/i18n.js";
import { USTED_MARKERS } from "./i18nRegisterMarkers.js";

const ORG = "11111111-1111-4111-8111-111111111111";
const KEY = "22222222-2222-4222-8222-222222222222";
const ARCHIVED_ID = "33333333-3333-4333-8333-333333333333";
const spec = (title) => ({ datasetId: "organization:chapter-health", chartType: "bar", title });
const workspace = {
  state: "ready",
  chapters: [],
  chapterHealth: [],
  datasets: [{ id: "organization:chapter-health", label: "Chapter health", rows: [{ label: "North", value: 72 }] }],
  layouts: [{ id: "layout-live", organizationId: ORG, name: "Live briefing", scope: "personal", chapterId: null, spec: spec("Live briefing"), canEdit: true }],
};
const archivedLayout = (id = ARCHIVED_ID, name = "Old briefing") => ({
  id, organizationId: ORG, name, scope: "personal", chapterId: null, spec: spec(name), canEdit: true,
  updatedAt: "2026-12-01T10:00:00.000Z", archivedAt: "2026-12-05T10:00:00.000Z",
});
const page = (layouts, more = null) => ({
  ok: true,
  page: { organizationId: ORG, layouts, hasMore: Boolean(more), nextBefore: more?.before ?? null, nextBeforeId: more?.beforeId ?? null },
});
const en = (key) => catalogue.en[`analytics.layoutArchive.${key}`];
const es = (key) => catalogue.es[`analytics.layoutArchive.${key}`];

afterEach(() => vi.unstubAllGlobals());

function renderStudio(props = {}, lang = "en") {
  vi.stubGlobal("crypto", { randomUUID: () => KEY });
  return render(<AnalyticsStudioPanel workspace={workspace} lang={lang} onSaveLayout={vi.fn(async () => ({ ok: true }))} {...props} />);
}

describe("analytics layout archive in the layout studio", () => {
  it("archives instead of removing, and says why in place when the archive is refused, keeping the typed name", async () => {
    const onDeleteLayout = vi.fn().mockResolvedValueOnce({ ok: false, reason: "layout_not_authorized" })
      .mockResolvedValueOnce({ ok: false, reason: "layout_delete_failed" })
      .mockResolvedValue({ ok: true });
    renderStudio({ onDeleteLayout });
    expect(screen.queryByRole("button", { name: "Remove" })).toBeNull();
    fireEvent.change(screen.getByRole("textbox", { name: "Layout name" }), { target: { value: "Typed, not saved" } });
    const card = screen.getByRole("heading", { name: "Live briefing" }).closest("article");

    fireEvent.click(within(card).getByRole("button", { name: "Archive" }));
    expect(await within(card).findByRole("alert")).toHaveTextContent(en("archiveRefused"));
    expect(onDeleteLayout).toHaveBeenLastCalledWith({ id: "layout-live", idempotencyKey: KEY });
    expect(screen.getByRole("textbox", { name: "Layout name" })).toHaveValue("Typed, not saved");

    fireEvent.click(within(card).getByRole("button", { name: "Archive" }));
    expect(await within(card).findByRole("alert")).toHaveTextContent(en("archiveFailed"));

    fireEvent.click(within(card).getByRole("button", { name: "Archive" }));
    expect(await screen.findByText(en("archived"))).toHaveAttribute("aria-live", "polite");
    expect(within(card).queryByRole("alert")).toBeNull();
    expect(screen.getByRole("textbox", { name: "Layout name" })).toHaveValue("Typed, not saved");
  });

  it("loads the archive only when opened, and never shows a failed list as empty", async () => {
    const onListArchivedLayouts = vi.fn().mockResolvedValueOnce({ ok: false, reason: "layout_archive_list_failed" })
      .mockResolvedValueOnce(page([]))
      .mockResolvedValue(page([archivedLayout()]));
    renderStudio({ onDeleteLayout: vi.fn(), onListArchivedLayouts, onRestoreLayout: vi.fn() });
    expect(onListArchivedLayouts).not.toHaveBeenCalled();
    const toggle = screen.getByRole("button", { name: en("show") });
    expect(toggle).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(toggle);
    const archive = within(screen.getByRole("region", { name: en("title") }));
    expect(await archive.findByRole("alert")).toHaveTextContent(en("unavailable"));
    expect(archive.queryByText(en("empty"))).toBeNull();

    fireEvent.click(archive.getByRole("button", { name: en("tryAgain") }));
    expect(await archive.findByText(en("empty"))).toBeInTheDocument();
    expect(archive.queryByRole("alert")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: en("hide") }));
    expect(screen.queryByRole("region", { name: en("title") })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: en("show") }));
    expect(await screen.findByRole("heading", { name: "Old briefing" })).toBeInTheDocument();
    expect(onListArchivedLayouts).toHaveBeenCalledTimes(3);
    expect(onListArchivedLayouts).toHaveBeenLastCalledWith({});
  });

  it("restores with one key per intent, names each refusal under the layout, and drops it from the archive once restored", async () => {
    const onRestoreLayout = vi.fn().mockResolvedValueOnce({ ok: false, reason: "layout_limit_person" })
      .mockResolvedValueOnce({ ok: false, reason: "layout_sharing_role" })
      .mockResolvedValue({ ok: true });
    let next = 0;
    vi.stubGlobal("crypto", { randomUUID: () => `44444444-4444-4444-8444-00000000000${(next += 1)}` });
    render(<AnalyticsStudioPanel workspace={workspace} onSaveLayout={vi.fn()} onDeleteLayout={vi.fn()}
      onListArchivedLayouts={vi.fn(async () => page([archivedLayout()]))} onRestoreLayout={onRestoreLayout} />);
    fireEvent.change(screen.getByRole("textbox", { name: "Layout name" }), { target: { value: "Still typing" } });
    fireEvent.click(screen.getByRole("button", { name: en("show") }));
    const card = (await screen.findByRole("heading", { name: "Old briefing" })).closest("article");

    fireEvent.click(within(card).getByRole("button", { name: en("restore") }));
    expect(await within(card).findByRole("alert")).toHaveTextContent(en("restoreRefused.personLimit"));
    fireEvent.click(within(card).getByRole("button", { name: en("restore") }));
    expect(await within(card).findByRole("alert")).toHaveTextContent(en("restoreRefused.sharingRole"));
    fireEvent.click(within(card).getByRole("button", { name: en("restore") }));
    expect(await screen.findByText(en("restored"))).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("heading", { name: "Old briefing" })).toBeNull());

    const keys = onRestoreLayout.mock.calls.map(([input]) => input);
    expect(keys).toHaveLength(3);
    for (const input of keys) expect(input).toEqual({ id: ARCHIVED_ID, idempotencyKey: keys[0].idempotencyKey });
    expect(screen.getByRole("textbox", { name: "Layout name" })).toHaveValue("Still typing");
  });

  it("pages the archive and keeps the rows already shown when the next page fails", async () => {
    const cursor = { before: "2026-12-05T10:00:00.000Z", beforeId: ARCHIVED_ID };
    const onListArchivedLayouts = vi.fn().mockResolvedValueOnce(page([archivedLayout()], cursor))
      .mockResolvedValueOnce({ ok: false, reason: "layout_archive_list_failed" })
      .mockResolvedValue(page([archivedLayout("55555555-5555-4555-8555-555555555555", "Older briefing")]));
    renderStudio({ onDeleteLayout: vi.fn(), onListArchivedLayouts, onRestoreLayout: vi.fn() });
    fireEvent.click(screen.getByRole("button", { name: en("show") }));
    fireEvent.click(await screen.findByRole("button", { name: en("loadMore") }));
    expect(await screen.findByRole("alert")).toHaveTextContent(en("unavailable"));
    expect(screen.getByRole("heading", { name: "Old briefing" })).toBeInTheDocument();
    expect(onListArchivedLayouts).toHaveBeenLastCalledWith(cursor);
    fireEvent.click(screen.getByRole("button", { name: en("tryAgain") }));
    expect(await screen.findByRole("heading", { name: "Older briefing" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Old briefing" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: en("loadMore") })).toBeNull();
  });

  it("speaks Spanish in the tú register for every archive control and message", async () => {
    renderStudio({
      onDeleteLayout: vi.fn(async () => ({ ok: false, reason: "layout_not_authorized" })),
      onListArchivedLayouts: vi.fn(async () => page([archivedLayout()])),
      onRestoreLayout: vi.fn(async () => ({ ok: false, reason: "layout_chapter_unavailable" })),
    }, "es");
    fireEvent.click(screen.getByRole("button", { name: "Archivar" }));
    expect(await screen.findByText(es("archiveRefused"))).toHaveAttribute("role", "alert");
    fireEvent.click(screen.getByRole("button", { name: "Mostrar diseños archivados" }));
    expect(await screen.findByRole("heading", { name: "Diseños archivados" })).toBeInTheDocument();
    fireEvent.click(await screen.findByRole("button", { name: "Restaurar" }));
    expect(await screen.findByText(es("restoreRefused.chapterUnavailable"))).toHaveAttribute("role", "alert");

    const keys = Object.keys(catalogue.en).filter((key) => key.startsWith("analytics.layoutArchive."));
    expect(keys.length).toBe(25);
    for (const key of keys) {
      expect(catalogue.es[key], key).toBeTruthy();
      expect(catalogue.es[key], key).not.toBe(catalogue.en[key]);
      expect(catalogue.es[key], key).not.toMatch(USTED_MARKERS);
    }
  });
});

describe("analytics layout archive wiring", () => {
  it("names each server refusal by SQLSTATE and exact message, and falls back otherwise", () => {
    const refusal = (code, message) => analyticsLayoutRefusal({ code, message }, "fallback");
    expect(refusal("54000", "analytics layout limit reached: 50 per person per organization")).toBe("layout_limit_person");
    expect(refusal("54000", "analytics layout limit reached: 500 per organization")).toBe("layout_limit_organization");
    expect(refusal("42501", "organization sharing requires leadership role")).toBe("layout_sharing_role");
    expect(refusal("42501", "chapter is outside selected organization")).toBe("layout_chapter_unavailable");
    expect(refusal("22023", "analytics dataset is unavailable")).toBe("layout_dataset_unavailable");
    expect(refusal("22023", "chapter layout dataset does not match chapter")).toBe("layout_dataset_unavailable");
    expect(refusal("22023", "invalid analytics layout")).toBe("layout_invalid");
    expect(refusal("42501", "not authorized")).toBe("layout_not_authorized");
    expect(refusal("42501", "mfa required")).toBe("fallback");
    expect(analyticsLayoutRefusal(new Error("network"), "fallback")).toBe("fallback");
  });

  it("calls the list and restore RPCs with their arguments and refuses a malformed receipt", async () => {
    expect(ANALYTICS_REQUESTED_RPCS).toMatchObject({
      deleteLayout: "delete_organization_analytics_layout",
      listArchivedLayouts: "list_archived_organization_analytics_layouts",
      restoreLayout: "restore_organization_analytics_layout",
    });
    expect(MI1_ANALYTICS_DATABASE_DEPENDENCIES.rpcs).toEqual(expect.arrayContaining([
      "list_archived_organization_analytics_layouts", "restore_organization_analytics_layout",
    ]));
    const rpc = vi.fn()
      .mockResolvedValueOnce({ data: page([archivedLayout()]).page, error: null })
      .mockResolvedValueOnce({ data: { layouts: [archivedLayout()], hasMore: true }, error: null })
      .mockResolvedValueOnce({ data: { id: ARCHIVED_ID, restored: true }, error: null })
      .mockResolvedValueOnce({ data: { id: ARCHIVED_ID }, error: null })
      .mockResolvedValueOnce({ data: null, error: { code: "54000", message: "analytics layout limit reached: 500 per organization" } });
    const client = { rpc };
    const list = createAnalyticsArchivedLayoutLister(client);
    const restore = createAnalyticsLayoutRestorer(client);
    expect((await list()).layouts).toHaveLength(1);
    expect(rpc).toHaveBeenLastCalledWith("list_archived_organization_analytics_layouts", { p_before: null, p_before_id: null });
    await expect(list({ before: "2026-12-05T10:00:00.000Z", beforeId: ARCHIVED_ID })).rejects.toThrow("receipt invalid");
    expect(await restore({ id: ARCHIVED_ID, idempotencyKey: KEY })).toMatchObject({ restored: true });
    expect(rpc).toHaveBeenLastCalledWith("restore_organization_analytics_layout", { p_layout_id: ARCHIVED_ID, p_idempotency_key: KEY });
    await expect(restore({ id: ARCHIVED_ID, idempotencyKey: KEY })).rejects.toThrow("receipt invalid");

    const adapter = createAnalyticsCoreAdapter({ listArchivedLayouts: list, restoreLayout: restore });
    expect(await adapter.restoreLayout({ id: ARCHIVED_ID, idempotencyKey: KEY })).toEqual({ ok: false, reason: "layout_limit_organization" });
    expect(await createAnalyticsCoreAdapter().listArchivedLayouts({})).toEqual({ ok: false, reason: "layout_unwired" });
  });

  it("reports each unwired layout action, a listed page, and a named or fallback failure for delete and list", async () => {
    const unwired = createAnalyticsCoreAdapter();
    for (const action of ["saveLayout", "deleteLayout", "listArchivedLayouts", "restoreLayout"]) {
      expect(await unwired[action]({}), action).toEqual({ ok: false, reason: "layout_unwired" });
    }
    const archivePage = { layouts: [archivedLayout()], hasMore: false };
    const listed = createAnalyticsCoreAdapter({ listArchivedLayouts: vi.fn().mockResolvedValue(archivePage) });
    expect(await listed.listArchivedLayouts({})).toEqual({ ok: true, page: archivePage });
    const failing = createAnalyticsCoreAdapter({
      deleteLayout: vi.fn().mockRejectedValue({ code: "42501", message: "not authorized" }),
      listArchivedLayouts: vi.fn().mockRejectedValue({ code: "42501", message: { text: "not a string" } }),
    });
    expect(await failing.deleteLayout({ id: ARCHIVED_ID })).toEqual({ ok: false, reason: "layout_not_authorized" });
    expect(await failing.listArchivedLayouts({})).toEqual({ ok: false, reason: "layout_archive_list_failed" });
  });
});
