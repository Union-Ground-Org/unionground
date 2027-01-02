// #9468: a held staff desk button names its unmet rule and announces it on a press.
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TaskCheckoffPanel } from "../src/views/TaskCheckoffPanel.jsx";
import { NominationsManager } from "../src/features/elections/NominationsManager.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";
import { CaseworkHubPanel } from "../src/components/CaseworkHubPanel.jsx";
import { bulkCaseStatusHoldText } from "../src/lib/i18n/bulkCaseStatus.js";
import { AnalyticsStudioPanel } from "../src/features/analytics/ui/AnalyticsParityPanels.jsx";
import { DemoVoiceStudio } from "../src/components/DemoVoiceStudio.jsx";
import { ConnectedRecordActions } from "../src/features/connectedWorkflows/ConnectedRecordActions.jsx";
import { connectedWorkflowsT } from "../src/lib/i18n/connectedWorkflows.js";
import { expectRefusedEveryWay } from "./helpers/blockedPress.js";

const described = (node) => (node.getAttribute("aria-describedby") || "").split(" ").map((id) => document.getElementById(id)?.textContent).join(" ");
const inLang = (lang, node) => render(<LanguageProvider lang={lang}>{node}</LanguageProvider>);
afterEach(() => vi.restoreAllMocks());

it.each([
  ["en", "This ballot is no longer available as a draft here. Reopen Campaigns to check it."],
  ["es", "Esta votación ya no está disponible aquí como borrador. Vuelve a abrir Campañas para revisarla."],
])("explains a nominations period refused for an unavailable draft (%s, #9462)", async (lang, message) => {
  const rpc = vi.fn(async (name) => name === "set_ballot_nominations_period"
    ? { data: null, error: { code: "22023", message: "campaign not found" } }
    : { data: { nominationsCloseAt: null, nominations: [] }, error: null });
  const { container } = inLang(lang, <NominationsManager client={{ rpc }} campaign={{ id: "ballot-1" }} />);
  const details = container.querySelector("details");
  await act(async () => {
    const toggled = new Promise((resolve) => details.addEventListener("toggle", resolve, { once: true }));
    details.open = true;
    await toggled;
  });
  const closes = screen.getByLabelText(t(lang, "nominations.periodCloses"));
  fireEvent.change(closes, { target: { value: "2099-06-01T12:00" } });
  fireEvent.click(screen.getByRole("button", { name: t(lang, "nominations.savePeriod") }));
  const notice = await screen.findByText(message);
  expect(notice).toHaveAttribute("aria-live", "polite");
  expect(closes).toHaveValue("2099-06-01T12:00");
  expect(rpc).toHaveBeenCalledWith("set_ballot_nominations_period", expect.objectContaining({ p_ballot_id: "ballot-1" }));
});

it.each([
  ["en", "Nominations period saved. Nominations could not be loaded."],
  ["es", "Periodo de nominaciones guardado. No se pudieron cargar las nominaciones."],
])("confirms the period save even when the nominations reread fails (%s)", async (lang, outcome) => {
  const rpc = vi.fn()
    .mockResolvedValueOnce({ data: { nominationsCloseAt: null, nominations: [] }, error: null })
    .mockResolvedValueOnce({ data: { saved: true }, error: null })
    .mockResolvedValueOnce({ data: null, error: { message: "offline" } });
  const { container } = inLang(lang, <NominationsManager client={{ rpc }} campaign={{ id: "ballot-1" }} />);
  const details = container.querySelector("details");
  await act(async () => {
    const toggled = new Promise((resolve) => details.addEventListener("toggle", resolve, { once: true }));
    details.open = true;
    await toggled;
  });
  const closes = screen.getByLabelText(t(lang, "nominations.periodCloses"));
  fireEvent.change(closes, { target: { value: "2099-06-01T12:00" } });
  fireEvent.click(screen.getByRole("button", { name: t(lang, "nominations.savePeriod") }));
  expect(await screen.findByText(outcome)).toHaveAttribute("aria-live", "polite");
  expect(closes).toHaveValue("2099-06-01T12:00");
  expect(rpc.mock.calls.map(([name]) => name)).toEqual([
    "get_ballot_nominations", "set_ballot_nominations_period", "get_ballot_nominations",
  ]);
});

it.each([
  ["en", "This ballot no longer takes nominations. Nominations could not be loaded."],
  ["es", "Esta votación ya no recibe nominaciones. No se pudieron cargar las nominaciones."],
])("confirms the period removal even when the nominations reread fails (%s)", async (lang, outcome) => {
  const rpc = vi.fn()
    .mockResolvedValueOnce({ data: { nominationsCloseAt: "2099-06-01T12:00:00Z", nominations: [] }, error: null })
    .mockResolvedValueOnce({ data: { saved: true }, error: null })
    .mockResolvedValueOnce({ data: null, error: { message: "offline" } });
  const { container } = inLang(lang, <NominationsManager client={{ rpc }} campaign={{ id: "ballot-1" }} />);
  const details = container.querySelector("details");
  await act(async () => {
    const toggled = new Promise((resolve) => details.addEventListener("toggle", resolve, { once: true }));
    details.open = true;
    await toggled;
  });
  const name = t(lang, "nominations.removePeriod");
  fireEvent.click(screen.getByRole("button", { name }));
  expect(await screen.findByText(outcome)).toHaveAttribute("aria-live", "polite");
  expect(rpc.mock.calls).toEqual([
    ["get_ballot_nominations", { p_ballot_id: "ballot-1" }],
    ["set_ballot_nominations_period", { p_ballot_id: "ballot-1", p_close_at: null }],
    ["get_ballot_nominations", { p_ballot_id: "ballot-1" }],
  ]);
  expect(screen.queryByRole("button", { name })).toBeNull();
});

it.each([
  ["en", "Loading nominations…", "No nominations yet."],
  ["es", "Cargando nominaciones…", "Todavía no hay nominaciones."],
])("shows nominations loading on first open and reopen (%s)", async (lang, loading, empty) => {
  let finishRead;
  const rpc = vi.fn(() => new Promise((resolve) => { finishRead = resolve; }));
  const { container } = inLang(lang, <NominationsManager client={{ rpc }} campaign={{ id: "ballot-1" }} />);
  const details = container.querySelector("details");
  const toggle = (open) => act(async () => {
    const completed = new Promise((resolve) => details.addEventListener("toggle", resolve, { once: true }));
    details.open = open;
    await completed;
  });
  const finish = () => act(async () => {
    finishRead({ data: { nominationsCloseAt: null, nominations: [] }, error: null });
  });
  expect(container.querySelector('[role="status"]')).toHaveTextContent(loading);
  await toggle(true);
  expect(screen.getByRole("status")).toHaveTextContent(loading);
  expect(screen.queryByText(empty)).toBeNull();
  await finish();
  expect(screen.getByText(empty)).toBeVisible();
  await toggle(false);
  const reopened = new Promise((resolve) => details.addEventListener("toggle", resolve, { once: true }));
  fireEvent.click(details.querySelector("summary"));
  expect(screen.getByRole("status")).toHaveTextContent(loading);
  expect(screen.queryByText(empty)).toBeNull();
  await act(async () => { await reopened; });
  expect(screen.getByRole("status")).toHaveTextContent(loading);
  expect(screen.queryByText(empty)).toBeNull();
  await finish();
  expect(screen.getByText(empty)).toBeVisible();
});

it.each([
  ["en", "Nominations could not be loaded.", "No nominations yet."],
  ["es", "No se pudieron cargar las nominaciones.", "Todavía no hay nominaciones."],
])("reports a failed nominations reread without calling the cached empty list current (%s)", async (lang, error, empty) => {
  const rpc = vi.fn().mockResolvedValueOnce({ data: { nominationsCloseAt: null, nominations: [] }, error: null })
    .mockResolvedValueOnce({ data: null, error: { message: "offline" } });
  const { container } = inLang(lang, <NominationsManager client={{ rpc }} campaign={{ id: "ballot-1" }} />);
  const details = container.querySelector("details");
  const toggle = (open) => act(async () => {
    const completed = new Promise((resolve) => details.addEventListener("toggle", resolve, { once: true }));
    details.open = open;
    await completed;
  });
  await toggle(true);
  expect(screen.getByText(empty)).toBeVisible();
  await toggle(false);
  await toggle(true);
  expect(await screen.findByText(error)).toHaveAttribute("aria-live", "polite");
  expect(screen.queryByText(empty)).toBeNull();
  expect(screen.queryByRole("status")).toBeNull();
});

describe.each(["en", "es"])("check-off Create list, W6-9 (%s)", (lang) => {
  const tk = (key, vars) => t(lang, `taskCheckoff.${key}`, vars);
  async function openBuilder(members) {
    const client = { rpc: vi.fn(async (name) => ({ error: null, data: name === "get_task_checkoff_list" ? { enabled: true, list: null } : { members } })) };
    inLang(lang, <TaskCheckoffPanel client={client} taskId="task-1" memberId="s-1" />);
    fireEvent.click(await screen.findByRole("button", { name: tk("add") }));
    const created = () => client.rpc.mock.calls.some(([name]) => name === "create_task_checkoff_list");
    return { created, create: await screen.findByRole("button", { name: tk("create") }) };
  }
  const tick = (name) => fireEvent.click(screen.getByRole("checkbox", { name }));
  it("names missing members, stewards and per-member stewards in turn", async () => {
    const { created, create } = await openBuilder([{ id: "m-1", name: "Ana" }, { id: "m-2", name: "Luis" }, { id: "s-1", name: "Sam", steward: true }]);
    expectRefusedEveryWay(create, tk("blocked.members"), created);
    tick("Ana"); tick("Luis");
    expectRefusedEveryWay(create, tk("blocked.stewards"), created);
    fireEvent.click(screen.getByRole("radio", { name: tk("mode.manual") }));
    expectRefusedEveryWay(create, tk("blocked.manual", { names: "Ana, Luis" }), created);
  });
  it("points to the shared list when nobody holds a staff role, in split and manual modes", async () => {
    const { created, create } = await openBuilder([{ id: "m-1", name: "Ana" }]);
    tick("Ana");
    expectRefusedEveryWay(create, tk("blocked.noStewards"), created);
    fireEvent.click(screen.getByRole("radio", { name: tk("mode.manual") }));
    expect(described(create)).toContain(tk("blocked.noStewards"));
    expect(described(create)).not.toContain(tk("blocked.manual", { names: "Ana" }));
    fireEvent.click(screen.getByRole("radio", { name: tk("mode.shared") }));
    expect(create).not.toHaveAttribute("aria-disabled");
  });
  it("says the chapter has no members when the roster is empty", async () => {
    const { created, create } = await openBuilder([]);
    expectRefusedEveryWay(create, tk("noMembers"), created);
    expect(described(create)).not.toContain(tk("blocked.members"));
  });
});

describe.each(["en", "es"])("nominations as ballot choices, W5-3 (%s)", (lang) => {
  const seconded = (count) => Array.from({ length: count }, (_, index) => ({ id: `n-${index}`, nomineeName: `Nominee ${index}`, secondedAt: "2026-11-01" }));
  async function open(reads) {
    const rpc = vi.fn();
    for (const read of reads) rpc.mockImplementationOnce(async () => (read instanceof Error ? { data: null, error: read } : { data: { nominationsCloseAt: null, nominations: read }, error: null }));
    const onUseNominees = vi.fn();
    const { container } = inLang(lang, <NominationsManager client={{ rpc }} campaign={{ id: "ballot-1" }} onUseNominees={onUseNominees} />);
    const details = container.querySelector("details");
    // Open it once, as a browser does: setting `open` makes jsdom queue its own
    // toggle task. A second, synthetic toggle on top of it started a second read
    // whenever that task ran after the first read had rendered (a React
    // Scheduler pass already posted, as under shard load), so the button was
    // found mid-read, busy and without its reason.
    await act(async () => {
      const toggled = new Promise((resolve) => details.addEventListener("toggle", resolve, { once: true }));
      details.open = true;
      await toggled;
    });
    const count = reads[0].filter((row) => row.secondedAt).length;
    return { rpc, onUseNominees, container, use: await screen.findByRole("button", { name: t(lang, "nominations.useAsChoices", { count }) }) };
  }
  const notice = (container) => container.querySelector(".cam-live").textContent;
  it("names the two-choice minimum and refuses every press", async () => {
    const { onUseNominees, use } = await open([[...seconded(1), { id: "n-x", nomineeName: "Omar" }]]);
    expectRefusedEveryWay(use, t(lang, "nominations.tooFew", { count: 1, min: 2 }), () => onUseNominees.mock.calls.length > 0);
  });
  // #11586: a ballot holds up to 100 choices, the database's own cap.
  it("names the hundred-choice maximum beside the button instead of a silent native disable", async () => {
    const { onUseNominees, use } = await open([seconded(101)]);
    expectRefusedEveryWay(use, t(lang, "nominations.tooMany", { count: 101, max: 100 }), () => onUseNominees.mock.calls.length > 0);
  });
  it("keeps the load-failed notice, never a count, when the fresh read fails", async () => {
    const { onUseNominees, use, container } = await open([seconded(2), new Error("offline")]);
    fireEvent.click(use);
    await waitFor(() => expect(notice(container)).toBe(t(lang, "nominations.loadFailed")));
    expect(notice(container)).not.toContain(t(lang, "nominations.tooFew", { count: 0, min: 2 }));
    expect(onUseNominees).not.toHaveBeenCalled();
  });
  it("names the fresh count when the list shrank below two since it was shown", async () => {
    const { onUseNominees, use, container } = await open([seconded(2), seconded(1)]);
    fireEvent.click(use);
    await waitFor(() => expect(notice(container)).toBe(t(lang, "nominations.tooFew", { count: 1, min: 2 })));
    expect(onUseNominees).not.toHaveBeenCalled();
  });
  it("explains that saving needs a closing date and time", async () => {
    const { rpc } = await open([[]]);
    const save = screen.getByRole("button", { name: t(lang, "nominations.savePeriod") });
    const reason = lang === "es" ? "Ingresa la fecha y la hora de cierre de las nominaciones." : "Enter the date and time when nominations close.";
    expect(save).toHaveAccessibleDescription(reason);
    expect(save.nextElementSibling).toBeVisible();
    expectRefusedEveryWay(save, reason, () => rpc.mock.calls.some(([name]) => name === "set_ballot_nominations_period"));
    fireEvent.change(screen.getByLabelText(t(lang, "nominations.periodCloses")), { target: { value: "2099-06-01T12:00" } });
    expect(save).not.toHaveAttribute("aria-disabled");
    expect(save).not.toHaveAccessibleDescription();
  });
  it("explains that an empty nomination list cannot be downloaded", async () => {
    const { rpc } = await open([[]]);
    const download = screen.getByRole("button", { name: t(lang, "nominations.exportCsv") });
    const reason = lang === "es" ? "Todavía no hay nominaciones." : "No nominations yet.";
    expect(download).toHaveAccessibleDescription(reason);
    expect(download.nextElementSibling).toBeVisible();
    expectRefusedEveryWay(download, reason, () => rpc.mock.calls.some(([name]) => name === "export_ballot_nominations"));
    expect(screen.getAllByText(reason)).toHaveLength(1);
  });
});

describe.each(["en", "es"])("Casework hub Update selected (%s)", (lang) => {
  const rows = [
    { id: "case-1", reference: "GRV-1", title: "Schedule case", status: "active", case_type: "Scheduling", step: "Intake", member: { full_name: "Member One" } },
    { id: "case-2", reference: "GRV-2", title: "Safety case", status: "resolved", case_type: "Safety", step: "Closed", member: { full_name: "Worker two" } },
  ];
  it("names the missing case, the mixed selection and the missing status in turn", async () => {
    const api = {
      loadCaseworkHub: vi.fn().mockResolvedValue({ workspaces: [], drafts: [], patterns: [] }),
      loadCaseworkHistory: vi.fn().mockResolvedValue({ rows, total: 2, page: 0, pageSize: 50 }),
      bulkUpdateCases: vi.fn(),
    };
    inLang(lang, <CaseworkHubPanel chapterId="ch-1" caseOptions={[]} api={api} />);
    await screen.findByText("Member One");
    const update = screen.getByRole("button", { name: lang === "en" ? "Update selected" : "Actualizar selección" });
    const acted = () => api.bulkUpdateCases.mock.calls.length > 0;
    expectRefusedEveryWay(update, bulkCaseStatusHoldText(lang, { selectedCount: 0 }), acted);
    fireEvent.click(screen.getByRole("checkbox", { name: /Member One/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: /Worker two/ }));
    expectRefusedEveryWay(update, t(lang, "caseBulk.mixedStatus"), acted);
    fireEvent.click(screen.getByRole("checkbox", { name: /Worker two/ }));
    expectRefusedEveryWay(update, bulkCaseStatusHoldText(lang, { selectedCount: 1, nextStatus: "" }), acted);
    fireEvent.change(screen.getByLabelText(lang === "en" ? "New status" : "Nuevo estado"), { target: { value: "resolved" } });
    expect(update).not.toHaveAttribute("aria-disabled");
  });
});

describe.each([
  ["en", "Save layout", "Layout name", "Sharing scope", "Campaign", ["Type a layout name to save this chart.", "No campaign is available to share this layout with. Choose another sharing scope.", "No dataset is available to chart yet."]],
  ["es", "Guardar diseño", "Nombre del diseño", "Alcance compartido", "Campaña", ["Escribe un nombre para el diseño y así guardar esta gráfica.", "No hay ninguna campaña con la que compartir este diseño. Elige otro alcance compartido.", "Todavía no hay un conjunto de datos para graficar."]],
])("Charts studio Save layout (%s)", (lang, saveLabel, nameLabel, scopeLabel, chapterScope, [needsName, needsChapter, needsDataset]) => {
  const dataset = { id: "chapter:north:health-trend", label: "North health trend", scope: "chapter", chapterId: "north", rows: [{ label: "August", value: 72 }] };
  const studio = (overrides) => ({ state: "ready", chapters: [], chapterHealth: [], datasets: [dataset], layouts: [], ...overrides });
  it("names a missing layout name, then a missing chapter, and saves nothing", () => {
    const onSaveLayout = vi.fn();
    inLang(lang, <AnalyticsStudioPanel workspace={studio()} lang={lang} onSaveLayout={onSaveLayout} />);
    const save = screen.getByRole("button", { name: saveLabel });
    const acted = () => onSaveLayout.mock.calls.length > 0;
    expectRefusedEveryWay(save, needsName, acted);
    fireEvent.change(screen.getByRole("textbox", { name: nameLabel }), { target: { value: "Briefing" } });
    expect(save).not.toHaveAttribute("aria-disabled");
    fireEvent.change(screen.getByRole("combobox", { name: scopeLabel }), { target: { value: "chapter" } });
    expect(screen.getByRole("combobox", { name: scopeLabel })).toHaveDisplayValue(chapterScope);
    expectRefusedEveryWay(save, needsChapter, acted);
  });
  it("says when there is no dataset to chart", () => {
    const onSaveLayout = vi.fn();
    inLang(lang, <AnalyticsStudioPanel workspace={studio({ datasets: [] })} lang={lang} onSaveLayout={onSaveLayout} />);
    expectRefusedEveryWay(screen.getByRole("button", { name: saveLabel }), needsDataset, () => onSaveLayout.mock.calls.length > 0);
  });
});

describe.each(["en", "es"])("survey studio Save draft (%s)", (lang) => {
  afterEach(() => { try { window.localStorage.clear(); } catch { /* storage may be unavailable */ } });
  it("names the title and question rule and saves nothing until a title is typed", () => {
    inLang(lang, <DemoVoiceStudio lang={lang} />);
    fireEvent.click(screen.getByRole("button", { name: t(lang, "voiceDemo.newSurvey") }));
    const save = screen.getByRole("button", { name: t(lang, "voiceDemo.saveDraft") });
    const saved = () => screen.queryByText(t(lang, "voiceDemo.surveyDraftSavedToTheSample")) !== null;
    expectRefusedEveryWay(save, t(lang, "voiceDemo.saveDraftNeeds"), saved);
    fireEvent.change(screen.getByLabelText(t(lang, "voiceDemo.surveyTitle")), { target: { value: "  " } });
    // Spaces alone are not a title.
    expect(described(save)).toContain(t(lang, "voiceDemo.saveDraftNeeds"));
    fireEvent.click(save);
    expect(saved()).toBe(false);
    fireEvent.change(screen.getByLabelText(t(lang, "voiceDemo.surveyTitle")), { target: { value: "Scheduling pulse" } });
    expect(save).not.toHaveAttribute("aria-disabled");
  });
});

describe.each(["en", "es"])("record message Send (%s)", (lang) => {
  const label = (key) => connectedWorkflowsT(lang, `connectedWorkflows.actions.${key}`);
  it("names the missing recipient, then the missing message, and sends nothing", async () => {
    const reference = { kind: "task", id: "task-1" };
    const api = {
      context: vi.fn().mockResolvedValue({ available: true, reference, canMessage: true, canRemind: false, sourceLinks: [] }),
      recipients: vi.fn().mockResolvedValue({ items: [{ id: "person-1", label: "Alex" }], nextCursor: null }),
      send: vi.fn().mockResolvedValue({}),
    };
    inLang(lang, <ConnectedRecordActions reference={reference} api={api} />);
    fireEvent.click(await screen.findByRole("button", { name: label("actions") }));
    const message = await screen.findByRole("button", { name: label("message") });
    await waitFor(() => expect(message).not.toHaveAttribute("aria-disabled"));
    fireEvent.click(message);
    await screen.findByRole("checkbox", { name: "Alex" });
    const send = screen.getByRole("button", { name: label("send") });
    const sent = () => api.send.mock.calls.length > 0;
    expectRefusedEveryWay(send, label("sendNeedsRecipient"), sent);
    fireEvent.click(screen.getByRole("checkbox", { name: "Alex" }));
    expectRefusedEveryWay(send, label("sendNeedsBody"), sent);
    fireEvent.change(screen.getByRole("textbox", { name: label("messageBody") }), { target: { value: "   " } });
    expect(described(send)).toContain(label("sendNeedsBody"));
    fireEvent.change(screen.getByRole("textbox", { name: label("messageBody") }), { target: { value: "Please review this task." } });
    expect(send).not.toHaveAttribute("aria-disabled");
  });
});

// #9468: every reason added for the Casework hub, Charts studio,
// survey studio and record message composer has its own Spanish, not the
// English fallback.
describe("new held-button reasons have Spanish", () => {
  const pairs = [
    ...[{ selectedCount: 0 }, { selectedCount: 1, nextStatus: "" }].map((state) => [bulkCaseStatusHoldText("en", state), bulkCaseStatusHoldText("es", state)]),
    [t("en", "voiceDemo.saveDraftNeeds"), t("es", "voiceDemo.saveDraftNeeds")],
    ...["sendNeedsRecipient", "sendNeedsBody"].map((key) => [connectedWorkflowsT("en", `connectedWorkflows.actions.${key}`), connectedWorkflowsT("es", `connectedWorkflows.actions.${key}`)]),
  ];
  it.each(pairs)("%s", (english, spanish) => {
    expect(english).toMatch(/\.$/);
    expect(spanish).toBeTruthy();
    expect(spanish).not.toBe(english);
    expect(spanish).not.toMatch(/^(voiceDemo|connectedWorkflows)\./);
  });
});
